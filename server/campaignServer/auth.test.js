// Unit test for server/campaignServer/auth.js. Node's built-in runner, no extra deps:
//   node --test server/campaignServer/auth.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  encodeKey, decodeKey, hashPassword, verifyPassword, validateNewPassword, clientKey, createAuthenticator,
} = require('./auth.js');
const { createFailureLimiter } = require('./rateLimit.js');

const RIGHT = 'correct horse';
const REC = hashPassword(RIGHT);
const timeout = (ms) => new Promise((_, reject) => setTimeout(() => reject(new Error('timed out')), ms).unref());

function clock() {
  const c = { t: 0 };
  c.now = () => c.t;
  return c;
}
const req = (pw, ip = '1.2.3.4') => ({
  headers: pw === undefined ? {} : { 'x-ond-campaign-key': encodeKey(pw) },
  socket: { remoteAddress: ip },
});

/** Drive the middleware once → { status, headers, body, passed }. Fails after 2 s instead of hanging. */
function run(mw, r) {
  return new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error('middleware never answered')), 2000).unref();
    const res = {
      statusCode: 200, headers: {}, body: undefined,
      status(c) { this.statusCode = c; return this; },
      set(k, v) { this.headers[k.toLowerCase()] = String(v); return this; },
      setHeader(k, v) { this.headers[k.toLowerCase()] = String(v); return this; },
      json(b) { this.body = b; resolve({ status: this.statusCode, headers: this.headers, body: b, passed: false }); return this; },
    };
    mw(r, res, () => resolve({ status: 200, headers: res.headers, body: undefined, passed: true }));
  });
}

/** A verify spy: compares against RIGHT (fast, no scrypt) after a tick. */
function fakeVerify() {
  const spy = async (pw) => { spy.calls.push(pw); await new Promise(r => setImmediate(r)); return pw === RIGHT; };
  spy.calls = [];
  return spy;
}
function spyLimiter(inner) {
  const l = {
    failCalls: 0, resetCalls: 0,
    fail(k) { l.failCalls++; return inner ? inner.fail(k) : undefined; },
    reset(k) { l.resetCalls++; return inner ? inner.reset(k) : undefined; },
    blockedFor(k) { return inner ? inner.blockedFor(k) : 0; },
  };
  return l;
}
function setup({ verify = fakeVerify(), limiter, maxWaiting, record = REC } = {}) {
  const c = clock();
  const lim = limiter || spyLimiter(createFailureLimiter({ now: c.now }));
  const auth = createAuthenticator({ getRecord: () => record, limiter: lim, now: c.now, verify, maxWaiting });
  return { c, lim, verify, auth, mw: auth.middleware };
}

test('hashPassword never contains the password; scrypt parameters recorded', () => {
  assert.equal(JSON.stringify(REC).includes(RIGHT), false);
  assert.equal(REC.algo, 'scrypt');
  assert.equal(REC.N, 16384);
  assert.equal(REC.r, 8);
  assert.equal(REC.p, 1);
  assert.ok(REC.salt && REC.hash);
});

test('verifyPassword: right, wrong, and a hash of another length', async () => {
  assert.equal(await verifyPassword(RIGHT, REC), true);
  assert.equal(await verifyPassword('wrong horse!', REC), false);
  assert.equal(await verifyPassword(RIGHT, { ...REC, hash: Buffer.from('short').toString('base64') }), false);
});

test('validateNewPassword: 8–200 characters, not only spaces', () => {
  assert.equal(validateNewPassword('short').ok, false);
  assert.equal(validateNewPassword('        ').ok, false);
  assert.equal(validateNewPassword(RIGHT).ok, true);
  assert.equal(validateNewPassword('x'.repeat(201)).ok, false);
  assert.equal(validateNewPassword(12345678).ok, false);
  assert.ok(validateNewPassword('short').error);
});

test('non-Latin-1 passwords travel as base64 and pass', async () => {
  const pw = 'пароль-ok-1';
  assert.equal(decodeKey(encodeKey(pw)), pw);
  assert.match(encodeKey(pw), /^[A-Za-z0-9+/=]+$/);
  const { mw } = setup({ verify: verifyPassword, record: hashPassword(pw) });
  const r = await run(mw, req(pw));
  assert.equal(r.passed, true);
});

test('an empty key counts as missing', async () => {
  assert.equal(decodeKey(''), '');
  const { mw, lim } = setup();
  const r = await run(mw, { headers: { 'x-ond-campaign-key': '' }, socket: { remoteAddress: '1.2.3.4' } });
  assert.equal(r.status, 401);
  assert.equal(r.body.code, 'no-password');
  assert.equal(lim.failCalls, 0);
});

test('clientKey: IPv4-mapped stripped, IPv6 grouped per /64', () => {
  const k = (a) => clientKey({ socket: { remoteAddress: a } });
  assert.equal(k('::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(k('1.2.3.4'), '1.2.3.4');
  assert.equal(k('2001:db8:1:2:aaaa::1'), k('2001:db8:1:2:bbbb::9'));
  assert.notEqual(k('2001:db8:1:2:aaaa::1'), k('2001:db8:1:3::1'));
  assert.ok(k('::1'));
  assert.equal(k('::1'), k('::1'));
});

test('no header → 401 no-password, not counted', async () => {
  const { mw, lim } = setup();
  const r = await run(mw, req(undefined));
  assert.equal(r.status, 401);
  assert.equal(r.body.code, 'no-password');
  assert.equal(lim.failCalls, 0);
});

test('five distinct wrong keys → 401 each, the 6th → 429 with Retry-After', async () => {
  const { mw } = setup();
  for (let i = 1; i <= 5; i++) {
    const r = await run(mw, req(`wrong-${i}`));
    assert.equal(r.status, 401);
    assert.equal(r.body.code, 'bad-password');
  }
  const r = await run(mw, req('wrong-6'));
  assert.equal(r.status, 429);
  assert.equal(r.body.code, 'too-many-attempts');
  assert.ok(r.body.retryAfter > 0);
  assert.ok(Number(r.headers['retry-after']) > 0);
});

test('the same wrong key 20× leaves the client unblocked and the right key then passes', async () => {
  const { mw, verify, lim } = setup();
  for (let i = 0; i < 20; i++) {
    const r = await run(mw, req('wrong-1'));
    assert.equal(r.status, 401);
    assert.equal(r.body.code, 'bad-password');
  }
  assert.equal(verify.calls.length, 1);
  assert.equal(lim.blockedFor('1.2.3.4'), 0);
  assert.equal((await run(mw, req(RIGHT))).passed, true);
});

test('a remembered wrong key is answered before the block check', async () => {
  const { mw, verify } = setup();
  for (let i = 1; i <= 5; i++) await run(mw, req(`wrong-${i}`));
  const before = verify.calls.length;
  const r = await run(mw, req('wrong-1'));
  assert.equal(r.status, 401);
  assert.equal(r.body.code, 'bad-password');
  assert.equal(verify.calls.length, before);
});

test('concurrent identical wrong keys share one verify and count once', async () => {
  const { mw, verify, lim } = setup();
  const results = await Promise.all(Array.from({ length: 5 }, () => run(mw, req('wrong-1'))));
  for (const r of results) assert.equal(r.status, 401);
  assert.equal(verify.calls.length, 1);
  assert.equal(lim.failCalls, 1);
});

test('after the block runs out the right key passes', async () => {
  const { mw, c } = setup();
  for (let i = 1; i <= 5; i++) await run(mw, req(`wrong-${i}`));
  assert.equal((await run(mw, req(RIGHT))).status, 429);
  c.t += 60001;
  assert.equal((await run(mw, req(RIGHT))).passed, true);
});

test('a cached right key skips verify and still resets the limiter', async () => {
  const { mw, verify, lim } = setup();
  assert.equal((await run(mw, req(RIGHT))).passed, true);
  assert.equal(lim.resetCalls, 1);
  assert.equal(verify.calls.length, 1);
  assert.equal((await run(mw, req(RIGHT))).passed, true);
  assert.equal(verify.calls.length, 1);
  assert.equal(lim.resetCalls, 2);
});

test('while blocked even the cached right key gets 429', async () => {
  const { mw } = setup();
  assert.equal((await run(mw, req(RIGHT))).passed, true);
  for (let i = 1; i <= 5; i++) await run(mw, req(`wrong-${i}`));
  assert.equal((await run(mw, req(RIGHT))).status, 429);
});

test('reset() forgets the cache and the failed memory', async () => {
  const { mw, verify, auth } = setup();
  await run(mw, req(RIGHT));
  await run(mw, req('wrong-1'));
  const n = verify.calls.length;
  auth.reset();
  assert.equal((await run(mw, req(RIGHT))).passed, true);
  assert.equal(verify.calls.length, n + 1);
  await run(mw, req('wrong-1'));
  assert.equal(verify.calls.length, n + 2);
  assert.equal(verify.calls[verify.calls.length - 1], 'wrong-1');
});

test('the failed memory holds 8 digests per client', async () => {
  const neverBlocks = spyLimiter(null);
  const { mw, verify } = setup({ limiter: neverBlocks });
  for (let i = 1; i <= 9; i++) await run(mw, req(`wrong-${i}`));
  const n = verify.calls.length;
  await run(mw, req('wrong-9'));
  assert.equal(verify.calls.length, n);       // still remembered
  await run(mw, req('wrong-1'));
  assert.equal(verify.calls.length, n + 1);   // evicted, verified again
});

test('the failed memory expires after an hour', async () => {
  const { mw, verify, c } = setup({ limiter: spyLimiter(null) });
  await run(mw, req('wrong-1'));
  await run(mw, req('wrong-1'));
  assert.equal(verify.calls.length, 1);
  c.t += 3600001;
  await run(mw, req('wrong-1'));
  assert.equal(verify.calls.length, 2);
});

test('no password configured → 503 not-ready', async () => {
  const { mw } = setup({ record: null });
  const r = await run(mw, req(RIGHT));
  assert.equal(r.status, 503);
  assert.equal(r.body.code, 'not-ready');
});

test('bounded scrypt queue: 2 running + 1 waiting, the next one is told busy', async () => {
  const hang = () => new Promise(() => {});
  const { mw } = setup({ verify: hang, maxWaiting: 1, limiter: spyLimiter(null) });
  for (const k of ['k1', 'k2', 'k3']) run(mw, req(k)).catch(() => {}); // these never answer
  const r = await Promise.race([run(mw, req('k4')), timeout(1000)]);
  assert.equal(r.status, 503);
  assert.equal(r.body.code, 'busy');
  assert.equal(r.headers['retry-after'], '1');
});
