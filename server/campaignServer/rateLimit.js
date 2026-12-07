// Rate limits for the exposed campaign-server port. Injectable clock so they can be tested:
//   node --test server/campaignServer/rateLimit.test.js
// Keys are clientKey(req) strings (IPv4 address, or the IPv6 /64).

const MAX_ENTRIES = 10000;

/** Drop expired entries; if the map is still full, drop the oldest (insertion order). */
function makeRoom(map, isExpired, max) {
  if (map.size < max) return;
  for (const [k, v] of map) if (isExpired(v)) map.delete(k);
  while (map.size >= max) map.delete(map.keys().next().value);
}

/**
 * Wrong passwords per client. `max` failures inside `windowMs` block the client for `baseBlockMs`,
 * doubling for each block in a row up to `maxBlockMs`. reset() (a correct password) clears the
 * count and the block but keeps the strikes.
 */
function createFailureLimiter({
  max = 5, windowMs = 600000, baseBlockMs = 60000, maxBlockMs = 3600000, now = Date.now, maxEntries = MAX_ENTRIES,
} = {}) {
  const entries = new Map(); // key → { fails: [t], blockedUntil, strikes }
  // An entry is forgotten once it has no recent failure and its last block ended long ago (so a
  // repeat offender's doubling survives a short pause, but not forever).
  const expired = (e, t = now()) => e.fails.every(f => t - f >= windowMs) && t >= e.blockedUntil + maxBlockMs;

  function fail(key) {
    const t = now();
    let e = entries.get(key);
    if (e && expired(e, t)) { entries.delete(key); e = undefined; }
    if (!e) {
      makeRoom(entries, (x) => expired(x, t), maxEntries);
      e = { fails: [], blockedUntil: 0, strikes: 0 };
      entries.set(key, e);
    }
    e.fails = e.fails.filter(f => t - f < windowMs);
    e.fails.push(t);
    if (e.fails.length >= max) {
      e.strikes += 1;
      e.blockedUntil = t + Math.min(baseBlockMs * 2 ** (e.strikes - 1), maxBlockMs);
      e.fails = [];
    }
  }

  // A correct password clears the count and any block, but keeps the strike count: behind CGNAT
  // or in a shared household, a guesser on the same address as a real player must still see the
  // block double instead of starting over at one minute after every real login. Strikes are
  // forgotten with the entry (see `expired`).
  const reset = (key) => {
    const e = entries.get(key);
    if (!e) return;
    if (e.strikes === 0) { entries.delete(key); return; }
    e.fails = [];
    e.blockedUntil = Math.min(e.blockedUntil, now());
  };

  function blockedFor(key) {
    const e = entries.get(key);
    return e ? Math.max(0, e.blockedUntil - now()) : 0;
  }

  return { fail, reset, blockedFor, size: () => entries.size };
}

/** A coarse cap on every request: hit(key) → true when the key is over `perMinute`. */
function createRequestLimiter({ perMinute = 600, now = Date.now, maxEntries = MAX_ENTRIES } = {}) {
  const entries = new Map(); // key → { start, count }
  const expired = (e, t) => t - e.start >= 60000;

  function hit(key) {
    const t = now();
    let e = entries.get(key);
    if (!e || expired(e, t)) {
      if (e) entries.delete(key);
      makeRoom(entries, (x) => expired(x, t), maxEntries);
      e = { start: t, count: 0 };
      entries.set(key, e);
    }
    e.count += 1;
    return e.count > perMinute;
  }

  return { hit, size: () => entries.size };
}

module.exports = { createFailureLimiter, createRequestLimiter };
