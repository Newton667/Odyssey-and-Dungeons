// Unit test for server/localOnly.js. Node's built-in runner, no extra deps:
//   node --test server/localOnly.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { isThisMachine, originAllowed, isLoopbackPeer, isLocalHostHeader, requireLocal } = require('./localOnly.js');

// `'ip' in o` (not a default parameter) so an explicit `ip: undefined` / `host: undefined` stays undefined.
const req = (o = {}) => {
  const ip = 'ip' in o ? o.ip : '127.0.0.1';
  const host = 'host' in o ? o.host : 'localhost:3012';
  const { origin, method = 'GET' } = o;
  return mk(ip, host, origin, method);
};
const mk = (ip, host, origin, method) => ({
  method,
  headers: { ...(host === undefined ? {} : { host }), ...(origin === undefined ? {} : { origin }) },
  socket: { remoteAddress: ip },
});
function run(r) {
  const out = { status: 200, body: undefined, passed: false };
  const res = {
    status(c) { out.status = c; return res; },
    json(b) { out.body = b; return res; },
  };
  requireLocal(r, res, () => { out.passed = true; });
  return out;
}
const interfaces = {
  lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
  wlan0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }, { address: 'fe80::1%wlan0', family: 'IPv6', internal: false }],
};

test('isLoopbackPeer', () => {
  for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.equal(isLoopbackPeer(req({ ip })), true, ip);
  for (const ip of ['192.168.1.20', '::ffff:192.168.1.20', '', undefined]) assert.equal(isLoopbackPeer(req({ ip })), false, String(ip));
});

test('isLocalHostHeader', () => {
  for (const host of ['localhost:3012', '127.0.0.1:3012', '[::1]:3012', 'localhost', 'LOCALHOST:3012']) assert.equal(isLocalHostHeader(req({ host })), true, host);
  for (const host of ['evil.example:3012', '192.168.1.20:3012', '', undefined, 'localhost.evil.example']) assert.equal(isLocalHostHeader(req({ host })), false, String(host));
});

test('isThisMachine', () => {
  assert.equal(isThisMachine('192.168.1.20', interfaces), true);
  assert.equal(isThisMachine('localhost', interfaces), true);
  assert.equal(isThisMachine('[fe80::1]', interfaces), true);
  assert.equal(isThisMachine('evil.example', interfaces), false);
});

test('originAllowed: no Origin, same host, or this machine', () => {
  assert.equal(originAllowed(req({ origin: undefined })), true);
  assert.equal(originAllowed(req({ host: 'myhost:3012', origin: 'http://myhost:3012' })), true);
  assert.equal(originAllowed(req({ origin: 'http://localhost:5173' })), true);
  assert.equal(originAllowed(req({ origin: 'http://evil.example' })), false);
  assert.equal(originAllowed(req({ origin: 'null' })), false);
});

test('requireLocal refuses anything that is not this computer', () => {
  const refused = { error: 'Only this computer can do that.' };
  let r = run(req({ ip: '192.168.1.20' }));
  assert.equal(r.status, 403);
  assert.deepEqual(r.body, refused);
  assert.equal(r.passed, false);

  r = run(req({ host: 'evil.example' }));
  assert.equal(r.status, 403);
  assert.equal(r.passed, false);

  r = run(req({ origin: 'http://evil.example', method: 'GET' }));
  assert.equal(r.status, 403);
  assert.deepEqual(r.body, refused);

  assert.equal(run(req({})).passed, true);
  assert.equal(run(req({ origin: 'http://localhost:3012' })).passed, true);
  assert.equal(run(req({ ip: '::1', host: '[::1]:3012', method: 'PUT' })).passed, true);
});
