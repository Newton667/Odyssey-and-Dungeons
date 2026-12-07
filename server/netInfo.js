// Network helpers for hosting and joining a campaign server. Pure (interfaces are injectable):
//   node --test server/netInfo.test.js

const os = require('os');

const isPrivate = (a) => /^10\./.test(a) || /^192\.168\./.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a);
// Virtual adapters (containers, VMs, VPNs) are listed after the real ones; their names stay visible.
const isVirtual = (iface) => /^(docker|br-|virbr|veth|vmnet|vboxnet|tailscale|zt|tun|tap|wg|utun|vEthernet)/i.test(iface);

/** This computer's IPv4 addresses a friend on the same network could use: private ranges first. */
function lanAddresses(interfaces = os.networkInterfaces()) {
  const out = [];
  for (const [iface, addrs] of Object.entries(interfaces || {})) {
    for (const a of addrs || []) {
      const v4 = a.family === 'IPv4' || a.family === 4;
      if (!v4 || a.internal || /^169\.254\./.test(a.address) || /^127\./.test(a.address)) continue;
      out.push({ address: a.address, iface });
    }
  }
  const rank = (x) => (isPrivate(x.address) ? 0 : 2) + (isVirtual(x.iface) ? 1 : 0);
  return out.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i).map(({ x }) => x);
}

/**
 * What a player typed as the host's address → { ok: true, url } or { ok: false, error }.
 * Accepts `1.2.3.4`, `1.2.3.4:3005`, `http://host:3005/`, `name.duckdns.org`, `[2001:db8::1]:3005`
 * and `https://…`. Adds `http://` and the default port; refuses other schemes, `user@`, paths and
 * queries.
 */
function normalizeServerUrl(input, defaultPort = 3005) {
  const bad = (error) => ({ ok: false, error });
  if (typeof input !== 'string' || !input.trim()) return bad('Enter the host\'s address, for example 1.2.3.4:3005.');
  let text = input.trim();
  const scheme = text.match(/^([a-z][a-z0-9+.-]*):\/\//i);
  if (!scheme) {
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)) return bad('Only http:// and https:// addresses work.');
    text = `http://${text}`;
  }
  let url;
  try { url = new URL(text); } catch { return bad('That does not look like an address. Use the form 1.2.3.4:3005.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return bad('Only http:// and https:// addresses work.');
  if (url.username || url.password) return bad('Leave out any name@ part; enter just the address and port.');
  if ((url.pathname && url.pathname !== '/') || url.search || url.hash) return bad('Enter just the address and port, with nothing after it.');
  if (!url.hostname) return bad('Enter the host\'s address, for example 1.2.3.4:3005.');
  // The URL parser drops a port that is the scheme's default (http://x:80 → http://x), so read
  // an explicit port from the text itself.
  const authority = text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0];
  const explicit = (authority.match(/(?:\]|^[^:]*):(\d+)$/) || [])[1];
  const port = explicit || (url.protocol === 'https:' ? '' : String(defaultPort));
  return { ok: true, url: `${url.protocol}//${url.hostname}${port ? `:${port}` : ''}` };
}

/** `ip:port`, with IPv6 in brackets. */
const formatHostAddress = (ip, port) => (String(ip).includes(':') ? `[${ip}]:${port}` : `${ip}:${port}`);

module.exports = { lanAddresses, normalizeServerUrl, formatHostAddress };
