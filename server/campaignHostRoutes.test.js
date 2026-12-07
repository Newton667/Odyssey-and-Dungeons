// Unit test for server/campaignHostRoutes.js: the loopback-only host-control endpoints.
//   node --test server/campaignHostRoutes.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createHostRouter } = require('./campaignHostRoutes.js');
const { HttpError } = require('./campaignServer/model.js');

function fakeHost() {
  const st = { running: false, port: 3005, hasPassword: false, autoStart: false, error: '' };
  return {
    starts: [],
    status: () => ({ ...st }),
    async start(body) {
      this.starts.push(body);
      if (body.port === 4444) throw new HttpError(409, 'Port 4444 is already in use by another program. Pick another port.', 'port-in-use');
      if (body.port === 5555) throw new Error('secret detail');
      st.running = true; st.port = Number(body.port); st.hasPassword = true;
      return { ...st };
    },
    async stop() { st.running = false; return { ...st }; },
  };
}
function fakeConnections() {
  return { saved: [], current: null, get() { return this.current; }, async set(c) { this.saved.push(c); this.current = c; } };
}

async function serve(opts) {
  const app = express();
  app.use(express.json());
  app.use('/api/campaign-host', createHostRouter(opts));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/campaign-host`;
  const call = async (method, p = '', body) => {
    const res = await fetch(base + p, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const t = await res.text();
    return { status: res.status, text: t, data: JSON.parse(t) };
  };
  return { call, close: () => new Promise(r => { server.closeAllConnections(); server.close(r); }) };
}

test('host-control endpoints', async (t) => {
  const host = fakeHost();
  const connections = fakeConnections();
  let lookupCalls = 0;
  let lookupResult = '203.0.113.7';
  const { call, close } = await serve({
    host, connections, version: '9.9.9', platform: 'linux',
    lanAddresses: () => [{ address: '192.168.1.20', iface: 'wlan0' }],
    lookupPublicIp: async () => { lookupCalls++; if (lookupResult instanceof Error) throw lookupResult; return lookupResult; },
  });
  t.after(close);

  await t.test('GET: status, addresses, platform, version — never the hash', async () => {
    const r = await call('GET');
    assert.equal(r.status, 200);
    assert.equal(r.data.version, '9.9.9');
    assert.equal(r.data.platform, 'linux');
    assert.deepEqual(r.data.addresses, [{ address: '192.168.1.20', iface: 'wlan0' }]);
    assert.equal(r.data.running, false);
    assert.equal(/hash|salt/.test(r.text), false);
    assert.equal(lookupCalls, 0);
  });

  await t.test('start with a typed password saves the host\'s own connection on 127.0.0.1', async () => {
    const r = await call('POST', '/start', { port: 3015, password: 'correct horse', autoStart: true });
    assert.equal(r.status, 200);
    assert.equal(r.data.running, true);
    assert.deepEqual(host.starts[0], { port: 3015, password: 'correct horse', autoStart: true });
    assert.deepEqual(connections.saved, [{ url: 'http://127.0.0.1:3015', password: 'correct horse' }]);
    assert.equal(r.text.includes('correct horse'), false);
  });

  await t.test('start without a password keeps the saved connection', async () => {
    await call('POST', '/stop');
    const r = await call('POST', '/start', { port: 3015 });
    assert.equal(r.status, 200);
    assert.equal(connections.saved.length, 1);
  });

  await t.test('start without a password on a NEW port moves the own connection, keeping the password', async () => {
    await call('POST', '/stop');
    const r = await call('POST', '/start', { port: 3016 });
    assert.equal(r.status, 200);
    assert.deepEqual(connections.saved.at(-1), { url: 'http://127.0.0.1:3016', password: 'correct horse' });
    await call('POST', '/stop');
    await call('POST', '/start', { port: 3015 });
    assert.deepEqual(connections.current, { url: 'http://127.0.0.1:3015', password: 'correct horse' });
    connections.saved.length = 1;
  });

  await t.test('start without a password never re-points a connection to a friend\'s server', async () => {
    await call('POST', '/stop');
    connections.current = { url: 'http://198.51.100.4:3005', password: 'friend pass' };
    await call('POST', '/start', { port: 3017 });
    assert.deepEqual(connections.current, { url: 'http://198.51.100.4:3005', password: 'friend pass' });
    assert.equal(connections.saved.length, 1);
    connections.current = { url: 'http://127.0.0.1:3015', password: 'correct horse' };
  });

  await t.test('start without a password never re-points another server reached through 127.0.0.1', async () => {
    await call('POST', '/stop');
    connections.current = { url: 'http://127.0.0.1:9999', password: 'other instance' };
    await call('POST', '/start', { port: 3018 });
    assert.deepEqual(connections.current, { url: 'http://127.0.0.1:9999', password: 'other instance' });
    assert.equal(connections.saved.length, 1);
    await call('POST', '/stop');
    await call('POST', '/start', { port: 3015 });
    connections.current = { url: 'http://127.0.0.1:3015', password: 'correct horse' };
  });

  await t.test('start errors keep their status and code', async () => {
    await call('POST', '/stop');
    const r = await call('POST', '/start', { port: 4444, password: 'correct horse' });
    assert.equal(r.status, 409);
    assert.deepEqual(r.data, { code: 'port-in-use', error: 'Port 4444 is already in use by another program. Pick another port.' });
    assert.equal(connections.saved.length, 1);
  });

  await t.test('an unexpected error is a generic 500', async (tt) => {
    tt.mock.method(console, 'error', () => {});
    const r = await call('POST', '/start', { port: 5555, password: 'correct horse' });
    assert.equal(r.status, 500);
    assert.equal(r.text.includes('secret detail'), false);
  });

  await t.test('stop answers the status', async () => {
    await call('POST', '/start', { port: 3015 });
    const r = await call('POST', '/stop');
    assert.equal(r.data.running, false);
  });

  await t.test('public-ip only on request; a failure is the page sentence', async () => {
    const ok = await call('GET', '/public-ip');
    assert.deepEqual(ok.data, { ip: '203.0.113.7' });
    assert.equal(lookupCalls, 1);
    lookupResult = new Error('Could not look up your public address. Search "what is my IP" in a browser instead.');
    const bad = await call('GET', '/public-ip');
    assert.equal(bad.status, 502);
    assert.deepEqual(bad.data, { error: 'Could not look up your public address. Search "what is my IP" in a browser instead.' });
  });
});
