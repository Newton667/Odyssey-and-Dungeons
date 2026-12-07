// Unit test for server/campaignServer/app.js: the app on the exposed port.
//   node --test server/campaignServer/app.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createCampaignServerApp } = require('./app.js');
const { createCampaignStore } = require('./store.js');
const { createAuthenticator, hashPassword, encodeKey } = require('./auth.js');
const { createFailureLimiter, createRequestLimiter } = require('./rateLimit.js');

const SID = 'a'.repeat(32);
const RIGHT = 'correct horse';

async function serve({ password = RIGHT, requestLimiter } = {}) {
  const store = createCampaignStore(fs.mkdtempSync(path.join(os.tmpdir(), 'ond-cs-app-')));
  await store.load();
  const record = hashPassword(password);
  const authenticator = createAuthenticator({ getRecord: () => record, limiter: createFailureLimiter() });
  const app = createCampaignServerApp({ store, authenticator, requestLimiter: requestLimiter || createRequestLimiter(), version: '9.9.9', serverId: SID });
  const server = http.createServer(app).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const close = () => new Promise(r => { server.closeAllConnections(); server.close(r); });
  return { store, base, port, close };
}

const get = (base, p, pw) => fetch(base + p, { headers: pw === undefined ? {} : { 'X-OND-Campaign-Key': encodeKey(pw) } });

/** A raw request (big bodies): resolves on the 'response' event; EPIPE/ECONNRESET on upload are ignored. */
function raw(port, { method = 'PUT', p = '/', headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers } });
    req.on('response', (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
      res.on('error', () => resolve({ status: res.statusCode, headers: res.headers, text: '' }));
    });
    req.on('error', (err) => { if (err.code !== 'EPIPE' && err.code !== 'ECONNRESET') reject(err); });
    req.end(body);
  });
}

test('campaign-server app', async (t) => {
  const { base, port, close, store } = await serve();
  t.after(close);

  await t.test('ping needs no key and names the server', async () => {
    const res = await get(base, '/api/campaign-server/ping');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.app, 'ond-campaign-server');
    assert.equal(body.protocol, 1);
    assert.equal(body.version, '9.9.9');
    assert.equal(body.serverId, SID);
    assert.equal(res.headers.get('x-ond-server-id'), SID);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    assert.equal(res.headers.get('x-powered-by'), null);
  });

  await t.test('campaigns: no key, wrong key, right key', async () => {
    const none = await get(base, '/api/campaigns');
    assert.equal(none.status, 401);
    assert.equal((await none.json()).code, 'no-password');
    assert.equal(none.headers.get('x-ond-server-id'), SID);
    assert.equal(none.headers.get('access-control-allow-origin'), null);
    assert.equal(none.headers.get('x-powered-by'), null);
    const wrong = await get(base, '/api/campaigns', 'wrong horse');
    assert.equal(wrong.status, 401);
    assert.equal((await wrong.json()).code, 'bad-password');
    const right = await get(base, '/api/campaigns', RIGHT);
    assert.equal(right.status, 200);
    assert.deepEqual(await right.json(), []);
  });

  await t.test('whoami with the right key', async () => {
    const res = await get(base, '/api/campaign-server/whoami', RIGHT);
    assert.deepEqual(await res.json(), { ok: true, serverId: SID });
  });

  await t.test('nothing else is mounted: JSON 404 without a code', async () => {
    for (const p of ['/api/characters', '/', '/api/check-update', '/uploads/x.png']) {
      const res = await get(base, p, RIGHT);
      assert.equal(res.status, 404, p);
      assert.match(res.headers.get('content-type'), /application\/json/);
      assert.deepEqual(await res.json(), { error: 'Not found' });
      assert.equal(res.headers.get('x-ond-server-id'), SID);
    }
  });

  await t.test('a 9 MB body with the right key → 413', async () => {
    const id = (await store.createCampaign(require('./model.js').newCampaign({ name: 'T' }, new Set())))._id;
    const body = JSON.stringify({ x: 'y'.repeat(9 * 1024 * 1024) });
    const r = await raw(port, { p: `/api/campaigns/${id}/sheets`, headers: { 'X-OND-Campaign-Key': encodeKey(RIGHT) }, body });
    assert.equal(r.status, 413);
    assert.deepEqual(JSON.parse(r.text), { error: 'Too large' });
  });

  await t.test('a 9 MB body with no key → 401 (auth before the parser)', async () => {
    const body = JSON.stringify({ x: 'y'.repeat(9 * 1024 * 1024) });
    const r = await raw(port, { p: '/api/campaigns/x/sheets', body });
    assert.equal(r.status, 401);
  });

  await t.test('malformed JSON with the right key → 400', async () => {
    const r = await raw(port, { method: 'POST', p: '/api/campaigns', headers: { 'X-OND-Campaign-Key': encodeKey(RIGHT) }, body: '{nope' });
    assert.equal(r.status, 400);
    assert.equal(JSON.parse(r.text).error.includes('nope'), false);
  });
});

test('a non-Latin-1 password works end to end', async (t) => {
  const { base, close } = await serve({ password: 'пароль-ok-1' });
  t.after(close);
  const res = await get(base, '/api/campaigns', 'пароль-ok-1');
  assert.equal(res.status, 200);
});

test('the request limiter answers 429 too-many-requests', async (t) => {
  const { base, close } = await serve({ requestLimiter: createRequestLimiter({ perMinute: 2 }) });
  t.after(close);
  await get(base, '/api/campaign-server/ping');
  await get(base, '/api/campaign-server/ping');
  const res = await get(base, '/api/campaign-server/ping');
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { code: 'too-many-requests', error: 'Too many requests from your address. Wait a minute.' });
  assert.ok(res.headers.get('retry-after'));
  assert.equal(res.headers.get('x-ond-server-id'), SID);
});
