// Unit test for server/campaignProxy.js: each player's :3001 forwarding /api/campaigns.
//   node --test server/campaignProxy.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const { createCampaignProxy, timeoutFor } = require('./campaignProxy.js');
const { createConnectionStore } = require('./campaignConnection.js');
const { createCampaignServerApp } = require('./campaignServer/app.js');
const { createCampaignStore } = require('./campaignServer/store.js');
const { createAuthenticator, hashPassword, encodeKey } = require('./campaignServer/auth.js');
const { createFailureLimiter } = require('./campaignServer/rateLimit.js');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const CID = 'a'.repeat(24);
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

function fakeFetch(answer) {
  const f = async (url, opts = {}) => {
    f.calls.push({ url, opts });
    return typeof answer === 'function' ? answer(url, opts, f.calls.length) : answer;
  };
  f.calls = [];
  return f;
}

async function serveProxy({ fetchImpl, conn = { url: 'http://127.0.0.1:1', password: 'pw' }, uploadsDir = tmp('ond-up-') } = {}) {
  const connections = createConnectionStore(path.join(tmp('ond-pc-'), 'conn.json'));
  if (conn) await connections.set(conn);
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/campaigns', createCampaignProxy({ connections, uploadsDir, fetchImpl }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, redirect: 'manual', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const buf = Buffer.from(await res.arrayBuffer());
    let data = null;
    try { data = JSON.parse(buf.toString()); } catch { /* not json */ }
    return { status: res.status, headers: res.headers, data, buf };
  };
  return { call, connections, close: () => new Promise(r => { server.closeAllConnections(); server.close(r); }) };
}

test('a real campaign server behind the proxy, with a non-Latin-1 password', async (t) => {
  const store = createCampaignStore(tmp('ond-pcs-'));
  await store.load();
  const record = hashPassword('пароль-ok-1');
  const app = createCampaignServerApp({ store, authenticator: createAuthenticator({ getRecord: () => record, limiter: createFailureLimiter() }), version: '9.9.9', serverId: 'S'.repeat(32) });
  const upstream = http.createServer(app).listen(0, '127.0.0.1');
  await new Promise(r => upstream.once('listening', r));
  t.after(() => new Promise(r => { upstream.closeAllConnections(); upstream.close(r); }));
  const { call, close } = await serveProxy({ fetchImpl: fetch, conn: { url: `http://127.0.0.1:${upstream.address().port}`, password: 'пароль-ok-1' } });
  t.after(close);
  const r = await call('GET', '/api/campaigns');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, []);
  assert.equal(r.headers.get('x-ond-server-id'), 'S'.repeat(32));
});

test('the key header is base64 of the password', async (t) => {
  const f = fakeFetch(() => json(200, []));
  const { call, close } = await serveProxy({ fetchImpl: f, conn: { url: 'http://h:3005', password: 'пароль-ok-1' } });
  t.after(close);
  await call('GET', '/api/campaigns');
  assert.equal(f.calls[0].url, 'http://h:3005/api/campaigns');
  assert.equal(f.calls[0].opts.headers['X-OND-Campaign-Key'], encodeKey('пароль-ok-1'));
  assert.equal(f.calls[0].opts.redirect, 'manual');
  assert.ok(f.calls[0].opts.signal);
});

test('an /uploads/ portrait is inlined before it is forwarded', async (t) => {
  const uploadsDir = tmp('ond-up-');
  fs.writeFileSync(path.join(uploadsDir, 'x.png'), Buffer.from([1, 2, 3, 4]));
  const f = fakeFetch(() => json(200, { sheet: {}, needAvatar: false }));
  const { call, close } = await serveProxy({ fetchImpl: f, uploadsDir });
  t.after(close);
  await call('PUT', `/api/campaigns/${CID}/sheets`, { playerName: 'Pip', avatarUrl: '/uploads/x.png' });
  const sent = JSON.parse(f.calls[0].opts.body);
  assert.ok(sent.avatarUrl.startsWith('data:image/png;base64,'));
  assert.equal(sent.avatarUrl, `data:image/png;base64,${Buffer.from([1, 2, 3, 4]).toString('base64')}`);
  assert.equal(f.calls[0].opts.headers['Content-Type'], 'application/json');
});

test('no connection → 503 not-connected, nothing fetched, no server id', async (t) => {
  const f = fakeFetch(() => json(200, []));
  const { call, close } = await serveProxy({ fetchImpl: f, conn: null });
  t.after(close);
  const r = await call('GET', '/api/campaigns');
  assert.equal(r.status, 503);
  assert.equal(r.data.code, 'not-connected');
  assert.equal(f.calls.length, 0);
  assert.equal(r.headers.get('x-ond-server-id'), null);
});

test('after one upstream bad-password the fake fetch is not called again', async (t) => {
  const f = fakeFetch((url, opts, n) => (n === 1 ? json(401, { code: 'bad-password', error: 'Wrong password.' }, { 'X-OND-Server-Id': 'S1' }) : json(200, [])));
  const { call, connections, close } = await serveProxy({ fetchImpl: f });
  t.after(close);
  const first = await call('GET', '/api/campaigns');
  assert.equal(first.status, 401);
  assert.equal(first.data.code, 'bad-password');
  for (let i = 0; i < 3; i++) {
    const r = await call('GET', `/api/campaigns/${CID}/live`);
    assert.equal(r.status, 401);
    assert.equal(r.data.code, 'bad-password');
    assert.equal(r.headers.get('x-ond-server-id'), null);
  }
  assert.equal(f.calls.length, 1);
  await connections.set({ url: 'http://127.0.0.1:1', password: 'new' });
  const after = await call('GET', '/api/campaigns');
  assert.equal(after.status, 200);
  assert.equal(f.calls.length, 2);
});

test('an upstream no-password does not mark the connection rejected', async (t) => {
  const f = fakeFetch(() => json(401, { code: 'no-password', error: 'This campaign server needs a password.' }));
  const { call, close } = await serveProxy({ fetchImpl: f });
  t.after(close);
  await call('GET', '/api/campaigns');
  await call('GET', '/api/campaigns');
  assert.equal(f.calls.length, 2);
});

test('content types: only JSON and raster images pass; always nosniff', async (t) => {
  let answer = () => new Response('<script>alert(1)</script>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  const f = fakeFetch((...a) => answer(...a));
  const { call, close } = await serveProxy({ fetchImpl: f });
  t.after(close);
  let r = await call('GET', '/api/campaigns');
  assert.equal(r.headers.get('content-type'), 'application/octet-stream');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  answer = () => new Response(Buffer.from([137, 80]), { status: 200, headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' } });
  r = await call('GET', `/api/campaigns/${CID}/sheets/${CID}/avatar`);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.equal(r.headers.get('cache-control'), 'private, max-age=86400');
  answer = () => new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  r = await call('GET', '/api/campaigns');
  assert.match(r.headers.get('content-type'), /^application\/json/);
  assert.deepEqual(r.data, []);
});

test('redirects: only absolute http(s) Locations pass', async (t) => {
  let answer = () => new Response(null, { status: 302, headers: { Location: 'javascript:alert(1)' } });
  const f = fakeFetch((...a) => answer(...a));
  const { call, close } = await serveProxy({ fetchImpl: f });
  t.after(close);
  let r = await call('GET', `/api/campaigns/${CID}/sheets/${CID}/avatar`);
  assert.equal(r.status, 502);
  assert.equal(r.data.code, 'bad-reply');
  assert.equal(r.headers.get('location'), null);
  answer = () => new Response(null, { status: 302, headers: { Location: 'https://example.com/a.png' } });
  r = await call('GET', `/api/campaigns/${CID}/sheets/${CID}/avatar`);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), 'https://example.com/a.png');
  assert.equal(f.calls[0].opts.redirect, 'manual');
});

test('replies over 16 MB are refused', async (t) => {
  let answer = () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Length': '20000000' } });
  const f = fakeFetch((...a) => answer(...a));
  const { call, close } = await serveProxy({ fetchImpl: f });
  t.after(close);
  let r = await call('GET', '/api/campaigns');
  assert.equal(r.status, 502);
  assert.equal(r.data.code, 'bad-reply');
  answer = () => {
    let sent = 0;
    const chunk = new Uint8Array(1024 * 1024);
    const stream = new ReadableStream({
      pull(controller) {
        if (sent++ >= 20) controller.close(); else controller.enqueue(chunk);
      },
    });
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  r = await call('GET', '/api/campaigns');
  assert.equal(r.status, 502);
  assert.equal(r.data.code, 'bad-reply');
});

test('Retry-After and X-OND-Server-Id pass through; never invented', async (t) => {
  let answer = () => json(429, { code: 'too-many-attempts', error: 'x', retryAfter: 30 }, { 'Retry-After': '30', 'X-OND-Server-Id': 'S1' });
  const f = fakeFetch((...a) => answer(...a));
  const { call, close } = await serveProxy({ fetchImpl: f });
  t.after(close);
  let r = await call('GET', '/api/campaigns');
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('retry-after'), '30');
  assert.equal(r.headers.get('x-ond-server-id'), 'S1');
  assert.equal(r.data.code, 'too-many-attempts');
  answer = () => json(200, []);
  r = await call('GET', '/api/campaigns');
  assert.equal(r.headers.get('x-ond-server-id'), null);
});

test('a refused connection → 502 refused, no server id', async (t) => {
  const f = fakeFetch(() => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); });
  const { call, close } = await serveProxy({ fetchImpl: f });
  t.after(close);
  const r = await call('GET', '/api/campaigns');
  assert.equal(r.status, 502);
  assert.equal(r.data.code, 'refused');
  assert.equal(r.headers.get('x-ond-server-id'), null);
});

test('timeouts: 30 s for sheet uploads, 10 s otherwise', () => {
  assert.equal(timeoutFor('PUT', `/${CID}/sheets`), 30000);
  assert.equal(timeoutFor('GET', '/'), 10000);
  assert.equal(timeoutFor('GET', `/${CID}/sheets`), 10000);
  assert.equal(timeoutFor('POST', `/${CID}/rolls`), 10000);
});

test('a JSON body is forwarded as JSON', async (t) => {
  const f = fakeFetch(() => json(200, { roll: {} }));
  const { call, close } = await serveProxy({ fetchImpl: f });
  t.after(close);
  await call('POST', `/api/campaigns/${CID}/rolls?x=1`, { label: 'Attack', total: 17 });
  assert.equal(f.calls[0].url, `http://127.0.0.1:1/api/campaigns/${CID}/rolls?x=1`);
  assert.equal(f.calls[0].opts.method, 'POST');
  assert.deepEqual(JSON.parse(f.calls[0].opts.body), { label: 'Attack', total: 17 });
  assert.equal(f.calls[0].opts.headers['Content-Type'], 'application/json');
  await call('GET', '/api/campaigns');
  assert.equal(f.calls[1].opts.body, undefined);
});
