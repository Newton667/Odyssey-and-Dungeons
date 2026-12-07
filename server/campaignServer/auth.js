// Password protection for the exposed campaign-server port.
//   node --test server/campaignServer/auth.test.js
//
// The password is stored on the host as a scrypt hash only. Players' servers send it in the
// `X-OND-Campaign-Key` header as base64 of its UTF-8 bytes (Node refuses header values outside
// Latin-1, so a raw "пароль" would never leave the player's machine).
//
// Lockout safety: after the host changes the password, every open poller on a player's machine
// keeps sending the old one. A repeat of a password this client already got wrong is answered at
// once (401, no scrypt, not counted), and identical attempts arriving together share one scrypt.
// Only DISTINCT wrong passwords count toward a block — otherwise stale pollers would lock the
// player out before they can type the new password.

const crypto = require('crypto');

const SCRYPT = { N: 16384, r: 8, p: 1 };
const KEY_LEN = 64;
const FAILED_PER_CLIENT = 8;
const FAILED_CLIENTS = 10000;
const FAILED_TTL_MS = 3600000;
const GATE = 2;

const encodeKey = (pw) => Buffer.from(String(pw), 'utf8').toString('base64');
const decodeKey = (header) => (typeof header === 'string' && header ? Buffer.from(header, 'base64').toString('utf8') : '');
const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest();

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, KEY_LEN, SCRYPT);
  return { algo: 'scrypt', salt: salt.toString('base64'), hash: hash.toString('base64'), ...SCRYPT };
}

function verifyPassword(pw, rec) {
  return new Promise((resolve) => {
    if (!rec || rec.algo !== 'scrypt' || typeof pw !== 'string') return resolve(false);
    const expected = Buffer.from(String(rec.hash || ''), 'base64');
    const params = { N: rec.N || SCRYPT.N, r: rec.r || SCRYPT.r, p: rec.p || SCRYPT.p, maxmem: 64 * 1024 * 1024 };
    crypto.scrypt(pw, Buffer.from(String(rec.salt || ''), 'base64'), KEY_LEN, params, (err, key) => {
      if (err || expected.length !== key.length) return resolve(false);
      resolve(crypto.timingSafeEqual(expected, key));
    });
  });
}

function validateNewPassword(pw) {
  if (typeof pw !== 'string') return { ok: false, error: 'Choose a password.' };
  if (!pw.trim()) return { ok: false, error: 'The password cannot be only spaces.' };
  if (pw.length < 8) return { ok: false, error: 'Use at least 8 characters for the password.' };
  if (pw.length > 200) return { ok: false, error: 'Use at most 200 characters for the password.' };
  return { ok: true, error: '' };
}

/** Expand an IPv6 address to its 8 hextets (no zone id). */
function expandIpv6(addr) {
  const a = addr.split('%')[0].toLowerCase();
  const [head, tail] = a.includes('::') ? a.split('::') : [a, null];
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const fill = tail === null ? [] : new Array(Math.max(0, 8 - h.length - t.length)).fill('0');
  return [...h, ...fill, ...t].map(x => (x || '0').replace(/^0+(?=.)/, ''));
}

/**
 * Who is asking, for every limiter: the TCP peer address (never X-Forwarded-For). IPv4 as-is;
 * IPv6 per /64, because one home connection usually gets a whole /64.
 */
function clientKey(req) {
  let addr = String((req && req.socket && req.socket.remoteAddress) || '');
  const mapped = addr.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) addr = mapped[1];
  if (!addr.includes(':')) return addr || 'unknown';
  return `${expandIpv6(addr).slice(0, 4).join(':')}::/64`;
}

/**
 * The auth middleware. Steps, in order:
 *  1. no key → 401 no-password (not counted)
 *  2. a key this client already got wrong → 401 bad-password (no scrypt, not counted)
 *  3. client blocked → 429 too-many-attempts
 *  4. no password set → 503 not-ready
 *  5. a verified key (digest cache) → limiter.reset, next()
 *  6. the same (client, key) already being checked → share that result
 *  7. scrypt behind a gate of 2 with a bounded queue (503 busy beyond it)
 */
function createAuthenticator({ getRecord, limiter, now = Date.now, verify = verifyPassword, maxWaiting = 32 }) {
  let verified = [];               // digests (Buffer) of the current password
  let generation = 0;              // bumped by reset(); a result from before it is not cached
  const failed = new Map();        // client → [{ d: hex, at }]
  const inflight = new Map();      // `${client}|${hex}` → Promise<boolean>
  let running = 0;
  const waiting = [];

  const send = (res, status, body, retryAfter) => {
    if (retryAfter !== undefined) res.set('Retry-After', String(retryAfter));
    return res.status(status).json(body);
  };
  const badPassword = (res) => send(res, 401, { code: 'bad-password', error: 'Wrong password.' });

  function failedList(client, t) {
    const list = failed.get(client);
    if (!list) return [];
    const fresh = list.filter(e => t - e.at < FAILED_TTL_MS);
    if (fresh.length) failed.set(client, fresh); else failed.delete(client);
    return fresh;
  }
  function rememberFailed(client, hex) {
    const t = now();
    const list = failedList(client, t).filter(e => e.d !== hex);
    list.push({ d: hex, at: t });
    while (list.length > FAILED_PER_CLIENT) list.shift();
    failed.delete(client); // re-insert so the map's order is "least recently failed first"
    while (failed.size >= FAILED_CLIENTS) failed.delete(failed.keys().next().value);
    failed.set(client, list);
  }
  const isCached = (d) => {
    let hit = false;
    for (const v of verified) if (crypto.timingSafeEqual(v, d)) hit = true;
    return hit;
  };

  function acquire() {
    if (running < GATE) { running++; return Promise.resolve(); }
    return new Promise((resolve) => waiting.push(resolve));
  }
  function release() {
    const next = waiting.shift();
    if (next) next(); else running--;
  }

  function middleware(req, res, next) {
    const pw = decodeKey(req.headers && req.headers['x-ond-campaign-key']);
    if (!pw) return send(res, 401, { code: 'no-password', error: 'This campaign server needs a password.' });
    const client = clientKey(req);
    const d = sha256(pw);
    const hex = d.toString('hex');
    if (failedList(client, now()).some(e => e.d === hex)) return badPassword(res);
    const blocked = limiter.blockedFor(client);
    if (blocked > 0) {
      const secs = Math.ceil(blocked / 1000);
      return send(res, 429, { code: 'too-many-attempts', error: `Too many wrong passwords. Try again in ${secs} seconds.`, retryAfter: secs }, secs);
    }
    const rec = getRecord();
    if (!rec) return send(res, 503, { code: 'not-ready', error: 'The campaign server has no password set yet.' });
    if (isCached(d)) {
      limiter.reset(client);
      return next();
    }

    const key = `${client}|${hex}`;
    const shared = inflight.get(key);
    if (shared) {
      shared.then((ok) => (ok ? next() : badPassword(res)), () => send(res, 500, { error: 'Server error' }));
      return undefined;
    }
    if (running >= GATE && waiting.length >= maxWaiting) {
      return send(res, 503, { code: 'busy', error: 'The campaign server is busy. Try again in a moment.' }, 1);
    }
    const gen = generation;
    const check = (async () => {
      await acquire();
      try { return !!(await verify(pw, rec)); } finally { release(); }
    })();
    inflight.set(key, check);
    check.then((ok) => {
      inflight.delete(key);
      if (ok) {
        limiter.reset(client);
        if (gen === generation) verified = [...verified, d].slice(-4);
        next();
      } else {
        limiter.fail(client);
        if (gen === generation) rememberFailed(client, hex);
        badPassword(res);
      }
    }, (err) => {
      inflight.delete(key);
      console.error('Campaign server: password check failed:', err && err.message);
      send(res, 500, { error: 'Server error' });
    });
    return undefined;
  }

  /** The password changed: forget every verified and every failed digest. */
  function reset() {
    generation++;
    verified = [];
    failed.clear();
  }

  return { middleware, reset };
}

module.exports = {
  encodeKey, decodeKey, hashPassword, verifyPassword, validateNewPassword, clientKey, createAuthenticator,
};
