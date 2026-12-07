// Which campaign server this player's app talks to, and how a connection attempt failed.
//   node --test server/campaignConnection.test.js
//
// The connection { url, password } lives in a file on this computer
// (OND_CAMPAIGN_CONNECTION_FILE or server/data/campaign-connection.json, gitignored), not in the
// browser: the proxy must know the password for <img> portrait requests, which carry no headers.
// The password is stored in plain text, like a saved Wi-Fi password.
//
// `rejected` (memory only): the campaign server answered "wrong password" for the saved
// credentials, so the proxy stops forwarding until new ones are saved (see campaignProxy.js).
// `generation` makes sure a slow request that left with OLD credentials cannot mark freshly saved
// ones as rejected.

const fs = require('fs');
const path = require('path');
const express = require('express');
const { writeJsonAtomic } = require('./campaignServer/store');
const { encodeKey } = require('./campaignServer/auth');
const { normalizeServerUrl } = require('./netInfo');
const { PROTOCOL } = require('./campaignServer/app'); // one number for both ends

const DEFAULT_FILE = path.join(__dirname, 'data', 'campaign-connection.json');
const TEST_TIMEOUT_MS = 8000;

function createConnectionStore(file = process.env.OND_CAMPAIGN_CONNECTION_FILE || DEFAULT_FILE) {
  let cache;            // undefined = not read yet; null = none
  let gen = 0;
  let rejected = false;

  function get() {
    if (cache === undefined) {
      try {
        const v = JSON.parse(fs.readFileSync(file, 'utf8'));
        cache = v && typeof v.url === 'string' && typeof v.password === 'string' ? { url: v.url, password: v.password } : null;
      } catch (err) {
        if (err.code !== 'ENOENT') console.error(`Could not read ${file}: ${err.message}`);
        cache = null;
      }
    }
    return cache ? { ...cache } : null;
  }
  async function set({ url, password }) {
    gen++;
    rejected = false;
    cache = { url, password };
    await writeJsonAtomic(file, cache);
  }
  async function clear() {
    gen++;
    rejected = false;
    cache = null;
    await fs.promises.rm(file, { force: true });
  }
  return {
    get, set, clear,
    generation: () => gen,
    isRejected: () => rejected,
    markRejected: (g) => { if (g === gen) rejected = true; },
    clearRejected: () => { rejected = false; },
  };
}

const addrOf = (url) => String(url || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '');

/** A failed fetch to the campaign server → { status, code, error } with a sentence players can act on. */
function describeFetchError(err, url) {
  const addr = addrOf(url);
  const code = (err && err.cause && err.cause.code) || (err && err.code) || '';
  const name = (err && err.name) || '';
  if (code === 'ECONNREFUSED') {
    return { status: 502, code: 'refused', error: `${addr} refused the connection: the host's campaign server is not running, or the port is forwarded to the wrong computer.` };
  }
  if (code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT' || name === 'AbortError' || name === 'TimeoutError') {
    return { status: 504, code: 'timeout', error: `No answer from ${addr}. The port is probably not forwarded on the host's router, a firewall blocks it, or the host is offline.` };
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return { status: 502, code: 'bad-address', error: `The address ${addr} could not be found. Check it for typos.` };
  }
  if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
    return { status: 502, code: 'unreachable', error: `${addr} cannot be reached from this computer's network.` };
  }
  return { status: 502, code: 'unreachable', error: `Could not reach ${addr} (${code || name || 'unknown error'}).` };
}

async function readJson(res) {
  try { return await res.json(); } catch { return null; }
}

/**
 * The same path the proxy uses: ping (is it an OND campaign server, same protocol?) then whoami
 * with the password. → { ok: true, version, serverId } or { ok: false, code, error }.
 */
async function testConnection({ url, password }, fetchImpl = fetch) {
  const addr = addrOf(url);
  let ping;
  try {
    ping = await fetchImpl(`${url}/api/campaign-server/ping`, { redirect: 'manual', signal: AbortSignal.timeout(TEST_TIMEOUT_MS) });
  } catch (err) {
    const d = describeFetchError(err, url);
    return { ok: false, code: d.code, error: d.error };
  }
  const info = await readJson(ping);
  if (ping.status === 429 && info && info.code) return { ok: false, code: info.code, error: info.error || 'Too many requests. Wait a minute.' };
  if (!ping.ok || !info || info.app !== 'ond-campaign-server') {
    return { ok: false, code: 'not-ond', error: `Something answered at ${addr}, but it is not an OND campaign server. Check the address and the port.` };
  }
  if (info.protocol !== PROTOCOL) {
    return { ok: false, code: 'protocol', error: `The campaign server at ${addr} runs a different version of OND (${info.version || 'unknown'}). Everyone needs the same version.` };
  }
  let who;
  try {
    who = await fetchImpl(`${url}/api/campaign-server/whoami`, {
      redirect: 'manual',
      headers: { 'X-OND-Campaign-Key': encodeKey(password) },
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    });
  } catch (err) {
    const d = describeFetchError(err, url);
    return { ok: false, code: d.code, error: d.error };
  }
  const body = await readJson(who);
  if (who.ok && body && body.ok) return { ok: true, version: info.version || '', serverId: body.serverId || info.serverId || '' };
  if (who.status === 401) return { ok: false, code: 'bad-password', error: 'Wrong password.' };
  if (who.status === 429) {
    return { ok: false, code: (body && body.code) || 'too-many-attempts', error: (body && body.error) || 'Too many wrong passwords from this computer. Wait a minute and try again.' };
  }
  if (who.status === 503 && body && body.code === 'busy') return { ok: false, code: 'busy', error: body.error || 'The campaign server is busy. Try again in a moment.' };
  if (who.status === 503 && body && body.code === 'not-ready') return { ok: false, code: 'not-ready', error: body.error || 'The campaign server has no password set yet.' };
  return { ok: false, code: 'not-ond', error: `The campaign server at ${addr} gave an unexpected answer (${who.status}).` };
}

/**
 * The connection endpoints, mounted by server.js at /api/campaign-connection behind requireLocal:
 *   GET    → { configured, url, rejected } (never the password)
 *   PUT    { url, password, dryRun? } → test; save only when it passes and dryRun is not set
 *   POST /test → test the saved one (ignores `rejected`; clears it on success)
 *   DELETE → forget it
 */
function createConnectionRouter({ connections, testConnection: test = testConnection }) {
  const router = express.Router();
  const failed = (res, code, error) => res.status(400).json({ ok: false, code, error });

  router.get('/', (req, res) => {
    const c = connections.get();
    res.json({ configured: !!c, url: c ? c.url : '', rejected: !!c && connections.isRejected() });
  });

  router.put('/', async (req, res) => {
    try {
      const body = req.body || {};
      const norm = normalizeServerUrl(body.url);
      if (!norm.ok) return failed(res, 'bad-url', norm.error);
      if (typeof body.password !== 'string' || !body.password) return failed(res, 'no-password', 'Enter the password.');
      const r = await test({ url: norm.url, password: body.password });
      if (!r.ok) return failed(res, r.code, r.error);
      if (body.dryRun !== true) await connections.set({ url: norm.url, password: body.password });
      return res.json({ ok: true, url: norm.url, version: r.version || '', serverId: r.serverId || '' });
    } catch (err) {
      console.error('Saving the campaign connection failed:', err);
      return res.status(500).json({ ok: false, code: 'server-error', error: 'Could not save the connection on this computer.' });
    }
  });

  router.post('/test', async (req, res) => {
    try {
      const c = connections.get();
      if (!c) return failed(res, 'not-connected', 'Not connected to a campaign server.');
      const r = await test(c);
      if (!r.ok) return failed(res, r.code, r.error);
      connections.clearRejected();
      return res.json({ ok: true, url: c.url, version: r.version || '', serverId: r.serverId || '' });
    } catch (err) {
      console.error('Testing the campaign connection failed:', err);
      return res.status(500).json({ ok: false, code: 'server-error', error: 'Could not test the connection.' });
    }
  });

  router.delete('/', async (req, res) => {
    try {
      await connections.clear();
      res.json({ ok: true });
    } catch (err) {
      console.error('Forgetting the campaign connection failed:', err);
      res.status(500).json({ ok: false, code: 'server-error', error: 'Could not forget the connection.' });
    }
  });

  return router;
}

module.exports = { createConnectionStore, describeFetchError, testConnection, createConnectionRouter, DEFAULT_FILE };
