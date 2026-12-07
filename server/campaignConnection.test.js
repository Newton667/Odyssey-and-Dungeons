// Unit test for server/campaignConnection.js. Node's built-in runner, no extra deps:
//   node --test server/campaignConnection.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { createConnectionStore, describeFetchError, testConnection, createConnectionRouter } = require('./campaignConnection.js');
const { encodeKey } = require('./campaignServer/auth.js');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ond-conn-')), 'campaign-connection.json');
const URL_ = 'http://1.2.3.4:3005';
const undiciError = (code) => Object.assign(new TypeError('fetch failed'), { cause: { code } });
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

test('describeFetchError turns network failures into reasons', () => {
  const refused = describeFetchError(undiciError('ECONNREFUSED'), URL_);
  assert.equal(refused.status, 502);
  assert.equal(refused.code, 'refused');
  assert.ok(refused.error.includes('1.2.3.4:3005'));
  assert.deepEqual(pickSC(describeFetchError(undiciError('UND_ERR_CONNECT_TIMEOUT'), URL_)), [504, 'timeout']);
  assert.deepEqual(pickSC(describeFetchError(Object.assign(new Error('x'), { name: 'AbortError' }), URL_)), [504, 'timeout']);
  assert.deepEqual(pickSC(describeFetchError(Object.assign(new Error('x'), { name: 'TimeoutError' }), URL_)), [504, 'timeout']);
  assert.deepEqual(pickSC(describeFetchError(undiciError('ENOTFOUND'), URL_)), [502, 'bad-address']);
  assert.deepEqual(pickSC(describeFetchError(undiciError('EAI_AGAIN'), URL_)), [502, 'bad-address']);
  assert.deepEqual(pickSC(describeFetchError(undiciError('EHOSTUNREACH'), URL_)), [502, 'unreachable']);
  assert.deepEqual(pickSC(describeFetchError(undiciError('ENETUNREACH'), URL_)), [502, 'unreachable']);
  const other = describeFetchError(undiciError('EWHATEVER'), URL_);
  assert.deepEqual(pickSC(other), [502, 'unreachable']);
  assert.ok(other.error.includes('EWHATEVER'));
  for (const code of ['refused', 'timeout', 'bad-address', 'unreachable']) assert.ok(code);
});
function pickSC(r) { return [r.status, r.code]; }

test('testConnection maps a thrown fetch error through describeFetchError', async () => {
  const r = await testConnection({ url: URL_, password: 'x' }, async () => { throw undiciError('ECONNREFUSED'); });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'refused');
  assert.equal(r.error, describeFetchError(undiciError('ECONNREFUSED'), URL_).error);
});

function fakeServer({ ping = json(200, { app: 'ond-campaign-server', protocol: 1, version: '9.9.9', serverId: 'S1' }), whoami = json(200, { ok: true, serverId: 'S1' }) } = {}) {
  const calls = [];
  const f = async (url, opts = {}) => {
    calls.push({ url, opts });
    if (url.endsWith('/api/campaign-server/ping')) return typeof ping === 'function' ? ping() : ping.clone();
    if (url.endsWith('/api/campaign-server/whoami')) return typeof whoami === 'function' ? whoami() : whoami.clone();
    return json(404, { error: 'Not found' });
  };
  f.calls = calls;
  return f;
}

test('testConnection: not OND, other protocol, password answers, success', async () => {
  const conn = { url: URL_, password: 'пароль-ok-1' };
  assert.equal((await testConnection(conn, fakeServer({ ping: json(200, { app: 'something-else' }) }))).code, 'not-ond');
  assert.equal((await testConnection(conn, fakeServer({ ping: () => new Response('<html>', { status: 200, headers: { 'Content-Type': 'text/html' } }) }))).code, 'not-ond');
  assert.equal((await testConnection(conn, fakeServer({ ping: json(200, { app: 'ond-campaign-server', protocol: 2 }) }))).code, 'protocol');
  assert.equal((await testConnection(conn, fakeServer({ whoami: json(401, { code: 'bad-password', error: 'Wrong password.' }) }))).code, 'bad-password');
  assert.equal((await testConnection(conn, fakeServer({ whoami: json(429, { code: 'too-many-attempts', error: 'Too many wrong passwords.' }) }))).code, 'too-many-attempts');
  assert.equal((await testConnection(conn, fakeServer({ whoami: json(503, { code: 'busy', error: 'busy' }) }))).code, 'busy');
  const f = fakeServer();
  const ok = await testConnection(conn, f);
  assert.deepEqual(ok, { ok: true, version: '9.9.9', serverId: 'S1' });
  const who = f.calls.find(c => c.url.endsWith('/whoami'));
  assert.equal(who.opts.headers['X-OND-Campaign-Key'], encodeKey('пароль-ok-1'));
  for (const c of f.calls) assert.ok(c.opts.signal, 'every call has a timeout signal');
});

test('connection store: get/set/clear/generation', async () => {
  const file = tmpFile();
  const c = createConnectionStore(file);
  assert.equal(c.get(), null);
  const g0 = c.generation();
  await c.set({ url: URL_, password: 'pw' });
  assert.deepEqual(c.get(), { url: URL_, password: 'pw' });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { url: URL_, password: 'pw' });
  assert.equal(c.generation(), g0 + 1);
  // a new store on the same file reads it back
  assert.deepEqual(createConnectionStore(file).get(), { url: URL_, password: 'pw' });
  await c.clear();
  assert.equal(c.get(), null);
  assert.equal(fs.existsSync(file), false);
  assert.equal(c.generation(), g0 + 2);
});

test('connection store: a stale markRejected never marks new credentials', async () => {
  const c = createConnectionStore(tmpFile());
  await c.set({ url: URL_, password: 'old' });
  const g = c.generation();
  const pending = c.set({ url: URL_, password: 'new' });
  c.markRejected(g);
  assert.equal(c.isRejected(), false);
  await pending;
  c.markRejected(c.generation());
  assert.equal(c.isRejected(), true);
  await c.set({ url: URL_, password: 'newer' });
  assert.equal(c.isRejected(), false);
  c.markRejected(c.generation());
  c.clearRejected();
  assert.equal(c.isRejected(), false);
});

async function serveRouter(connections, testImpl) {
  const app = express();
  app.use(express.json());
  app.use('/api/campaign-connection', createConnectionRouter({ connections, testConnection: testImpl }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/campaign-connection`;
  const call = async (method, p = '', body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, text, data: JSON.parse(text) };
  };
  return { call, close: () => new Promise(r => { server.closeAllConnections(); server.close(r); }) };
}
function spyTest(result) {
  const f = async (conn) => { f.calls.push(conn); return typeof result === 'function' ? result(conn) : result; };
  f.calls = [];
  return f;
}

test('connection endpoints', async (t) => {
  const file = tmpFile();
  const connections = createConnectionStore(file);
  const passing = spyTest({ ok: true, version: '9.9.9', serverId: 'S1' });
  let impl = passing;
  const { call, close } = await serveRouter(connections, (conn) => impl(conn));
  t.after(close);

  await t.test('dryRun tests without saving', async () => {
    const r = await call('PUT', '', { url: '127.0.0.1:3015', password: 'x', dryRun: true });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.url, 'http://127.0.0.1:3015');
    assert.equal(fs.existsSync(file), false);
    assert.equal(connections.get(), null);
  });

  await t.test('dryRun leaves a saved, rejected connection alone', async () => {
    await connections.set({ url: 'http://9.9.9.9:3005', password: 'old' });
    connections.markRejected(connections.generation());
    const r = await call('PUT', '', { url: '127.0.0.1:3015', password: 'x', dryRun: true });
    assert.equal(r.data.ok, true);
    assert.equal(connections.isRejected(), true);
    assert.deepEqual(connections.get(), { url: 'http://9.9.9.9:3005', password: 'old' });
  });

  await t.test('without dryRun the connection is saved and rejected cleared', async () => {
    const r = await call('PUT', '', { url: '127.0.0.1:3015', password: 'x' });
    assert.equal(r.status, 200);
    assert.deepEqual(connections.get(), { url: 'http://127.0.0.1:3015', password: 'x' });
    assert.equal(connections.isRejected(), false);
  });

  await t.test('a failing test saves nothing', async () => {
    impl = spyTest({ ok: false, code: 'refused', error: '1.2.3.4:3005 refused the connection.' });
    const r = await call('PUT', '', { url: '1.2.3.4:3005', password: 'y' });
    assert.equal(r.status, 400);
    assert.deepEqual(r.data, { ok: false, code: 'refused', error: '1.2.3.4:3005 refused the connection.' });
    assert.deepEqual(connections.get(), { url: 'http://127.0.0.1:3015', password: 'x' });
    impl = passing;
  });

  await t.test('an invalid address is refused before any test', async () => {
    const spy = spyTest({ ok: true });
    impl = spy;
    const r = await call('PUT', '', { url: 'ftp://x', password: 'y' });
    assert.equal(r.status, 400);
    assert.equal(r.data.ok, false);
    assert.equal(spy.calls.length, 0);
    impl = passing;
  });

  await t.test('POST /test ignores rejected and clears it on success', async () => {
    connections.markRejected(connections.generation());
    const spy = spyTest({ ok: true, version: '9.9.9', serverId: 'S1' });
    impl = spy;
    const r = await call('POST', '/test');
    assert.equal(r.status, 200);
    assert.equal(spy.calls.length, 1);
    assert.equal(connections.isRejected(), false);
    impl = passing;
  });

  await t.test('GET never shows the password', async () => {
    const r = await call('GET');
    assert.deepEqual(Object.keys(r.data).sort(), ['configured', 'rejected', 'url']);
    assert.equal(r.data.configured, true);
    assert.equal(r.text.includes('"x"'), false);
  });

  await t.test('DELETE forgets the connection', async () => {
    const r = await call('DELETE');
    assert.equal(r.status, 200);
    assert.equal(connections.get(), null);
    assert.deepEqual((await call('GET')).data, { configured: false, url: '', rejected: false });
  });
});
