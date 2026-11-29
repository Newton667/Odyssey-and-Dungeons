// Connecting to MongoDB when the computer cannot look the database's address up.
//
// A `mongodb+srv://` connection string does not name the database servers. The driver finds them
// with two special DNS queries (SRV and TXT), which Node.js sends itself, straight to the
// computer's DNS server — bypassing the operating system's resolver that everything else uses.
// Plenty of home routers, VPNs and Windows setups refuse or drop those queries, and the connection
// then fails with
//     querySrv ECONNREFUSED _mongodb._tcp.cluster0.xxxxx.mongodb.net
// even though the internet, the database and the connection string are all fine.
//
// connectWithFallback tries, in order:
//   1. the string as given;
//   2. the same, with Node's DNS queries pointed at public DNS servers;
//   3. asking a public resolver over HTTPS for the server list and connecting with a plain
//      `mongodb://host1,host2,host3/…` string built from it (works even where DNS itself is blocked).
// Steps 2 and 3 only run after an address-lookup failure. A wrong password or a blocked IP address
// fails once, with its own message.
//
// Pure where it matters (tests: node --test server/mongoConnect.test.js).
const dns = require('dns');

const PUBLIC_DNS = ['1.1.1.1', '8.8.8.8', '1.0.0.1', '8.8.4.4'];
const DOH_ENDPOINTS = ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve'];
const SRV_URI = /^mongodb\+srv:\/\/(?:([^@/]*)@)?([^/?]+)(\/[^?]*)?(?:\?(.*))?$/;

/** Did the connection fail because the database's address could not be looked up? */
function isSrvLookupFailure(err) {
  if (!err) return false;
  if (err.syscall === 'querySrv' || err.syscall === 'queryTxt') return true;
  return /\bquery(Srv|Txt)\b/.test(String(err.message || ''));
}

/**
 * The plain `mongodb://` string equivalent to an SRV one, given the looked-up records.
 * `hosts`: [{ name, port }] (SRV); `txt`: option strings from the TXT record(s).
 * Credentials and database are copied verbatim; TLS is on unless the string says otherwise
 * (as the driver does for SRV); the string's own options win over the TXT record's.
 */
function buildStandardUri(srvUri, hosts, txt) {
  const m = typeof srvUri === 'string' ? srvUri.match(SRV_URI) : null;
  if (!m || !Array.isArray(hosts) || hosts.length === 0) return null;
  const [, userinfo, , pathPart, query] = m;
  const options = new Map([['tls', 'true']]);
  const add = (text) => {
    for (const pair of String(text || '').split('&')) {
      const i = pair.indexOf('=');
      if (i > 0) { options.delete(pair.slice(0, i)); options.set(pair.slice(0, i), pair.slice(i + 1)); }
    }
  };
  // `ssl` is an old name for `tls`; honour whichever the user wrote.
  for (const t of (Array.isArray(txt) ? txt : [])) add(t);
  if (/(^|&)(tls|ssl)=/.test(query || '')) options.delete('tls');
  add(query);
  const list = hosts.map(h => `${h.name}:${h.port}`).join(',');
  const opts = [...options].map(([k, v]) => `${k}=${v}`).join('&');
  return `mongodb://${userinfo !== undefined ? `${userinfo}@` : ''}${list}${pathPart || '/'}${opts ? `?${opts}` : ''}`;
}

/** Records of one type (33 = SRV, 16 = TXT) out of a DNS-over-HTTPS JSON reply. */
function parseDohAnswers(json, type) {
  const answers = json && Array.isArray(json.Answer) ? json.Answer.filter(a => a && a.type === type && typeof a.data === 'string') : [];
  if (type === 33) {
    return answers.map(a => {
      const parts = a.data.trim().split(/\s+/);          // "priority weight port target."
      return { name: String(parts[3] || '').replace(/\.$/, ''), port: Number(parts[2]) };
    }).filter(h => h.name && Number.isInteger(h.port) && h.port > 0);
  }
  return answers.map(a => a.data.replace(/"\s+"/g, '').replace(/^"|"$/g, ''));
}

async function dohQuery(name, type) {
  for (const endpoint of DOH_ENDPOINTS) {
    try {
      const res = await fetch(`${endpoint}?name=${encodeURIComponent(name)}&type=${type}`, {
        headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(8000),
      });
      if (res.ok) return await res.json();
    } catch { /* try the next resolver */ }
  }
  return null;
}

/** Look an SRV connection string's servers up over HTTPS → { hosts, txt } or null. */
async function resolveOverHttps(srvUri) {
  const m = typeof srvUri === 'string' ? srvUri.match(SRV_URI) : null;
  if (!m || typeof fetch !== 'function') return null;
  const host = m[2];
  const hosts = parseDohAnswers(await dohQuery(`_mongodb._tcp.${host}`, 'SRV'), 33);
  if (hosts.length === 0) return null;
  const txt = parseDohAnswers(await dohQuery(host, 'TXT'), 16);
  return { hosts, txt };
}

/**
 * Run `connect(uri)` with the fallbacks described at the top of this file.
 * → { result, via: 'direct' | 'public-dns' | 'https-lookup' }; throws the last error.
 * `connect` must leave nothing half-open when it throws (it is called up to three times).
 */
async function connectWithFallback(uri, connect, deps = {}) {
  const getServers = deps.getServers || (() => dns.getServers());
  const setServers = deps.setServers || ((s) => dns.setServers(s));
  const lookup = deps.resolveOverHttps || resolveOverHttps;
  const log = deps.log || console.log;

  let firstError;
  try {
    return { result: await connect(uri), via: 'direct' };
  } catch (err) {
    if (!isSrvLookupFailure(err) || !SRV_URI.test(String(uri))) throw err;
    firstError = err;
  }

  log(`Database address lookup failed (${firstError.message}). Trying public DNS servers...`);
  let before = [];
  try { before = getServers(); } catch { /* unknown — nothing to restore */ }
  try {
    setServers(PUBLIC_DNS);
    const result = await connect(uri);
    return { result, via: 'public-dns' };   // keep them: the driver looks the address up again later
  } catch (err) {
    try { if (before.length) setServers(before); } catch { /* leave as is */ }
    if (!isSrvLookupFailure(err)) throw err;
  }

  log('Still no answer. Looking the address up over HTTPS...');
  const found = await lookup(uri).catch(() => null);
  const standard = found ? buildStandardUri(uri, found.hosts, found.txt) : null;
  if (!standard) throw firstError;
  return { result: await connect(standard), via: 'https-lookup' };
}

/**
 * An error message a player can act on. The three failures players actually hit are explained
 * (with the original text in brackets, for whoever helps them); anything else passes through.
 */
function friendlyError(err) {
  const message = String((err && err.message) || err || 'unknown error');
  if (isSrvLookupFailure(err)) {
    return `This computer could not look up the database's address, and the automatic workarounds did not help either. `
      + `The connection string is probably fine. Try: turning a VPN off, restarting the router, or setting this computer's DNS server to 1.1.1.1 or 8.8.8.8. `
      + `(${message})`;
  }
  // Atlas's own wording when the cluster refuses this computer's internet address.
  if (/isn't whitelisted|not whitelisted|IP whitelist|IP access list/i.test(message)) {
    return `The database does not accept connections from this computer's internet address. `
      + `The DM has to allow it in MongoDB Atlas: Security → Network Access → Add IP Address → Allow Access from Anywhere. `
      + `(${message})`;
  }
  if (/bad auth|authentication failed/i.test(message)) {
    return `The username or password in the connection string is wrong. Copy the whole string from the DM again. (${message})`;
  }
  return message;
}

module.exports = { PUBLIC_DNS, isSrvLookupFailure, buildStandardUri, parseDohAnswers, resolveOverHttps, connectWithFallback, friendlyError };
