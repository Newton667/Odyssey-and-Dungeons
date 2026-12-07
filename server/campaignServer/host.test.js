// Unit test for server/campaignServer/host.js: start, stop and remember the campaign server.
//   node --test server/campaignServer/host.test.js
// Temp folders only — never the default server/data/campaign-server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { createCampaignHost, listenErrorBody } = require('./host.js');
const { encodeKey } = require('./auth.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ond-cs-host-'));
const RIGHT = 'correct horse';

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); });
    s.on('error', reject);
  });
}
function connect(port) {
  return new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1');
    sock.on('connect', () => { sock.destroy(); resolve('connected'); });
    sock.on('error', (err) => resolve(err.code));
  });
}
const rejectsWith = (p, check) => assert.rejects(p, (err) => { check(err); return true; });

test('campaign host', async (t) => {
  const dir = tmp();
  const P = await freePort();
  const host = createCampaignHost({ dir, version: '9.9.9' });
  const other = createCampaignHost({ dir: tmp(), version: '9.9.9' });
  t.after(async () => { await host.stop(); await other.stop(); });

  let firstId;
  await t.test('start with a password', async () => {
    firstId = await host.serverId();
    assert.match(firstId, /^[a-f0-9]{32}$/);
    const st = await host.start({ port: P, password: RIGHT });
    assert.equal(st.running, true);
    assert.equal(host.status().running, true);
    assert.equal(host.status().port, P);
    assert.equal(host.status().hasPassword, true);
    const keys = Object.keys(host.status());
    assert.equal(keys.includes('hash'), false);
    assert.equal(keys.includes('salt'), false);
    assert.equal(JSON.stringify(host.status()).includes('salt'), false);
  });

  await t.test('config.json holds the hash, never the password', () => {
    const text = fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
    assert.match(text, /"salt"/);
    assert.match(text, /"hash"/);
    assert.match(text, /"serverId"/);
    assert.equal(text.includes(RIGHT), false);
  });

  await t.test('starting again while running → 409 already-running', async () => {
    await rejectsWith(host.start({ port: P, password: RIGHT }), (err) => {
      assert.equal(err.status, 409);
      assert.equal(err.code, 'already-running');
    });
  });

  await t.test('timeouts are set on the running server', () => {
    const s = host.httpServer();
    assert.equal(s.headersTimeout, 10000);
    assert.equal(s.requestTimeout, 30000);
    assert.equal(s.maxConnections, 100);
  });

  await t.test('a second host on the same port → port-in-use', async () => {
    await rejectsWith(other.start({ port: P, password: RIGHT }), (err) => {
      assert.equal(err.code, 'port-in-use');
      assert.equal(err.message, `Port ${P} is already in use by another program. Pick another port.`);
    });
    assert.equal(other.status().running, false);
    assert.ok(other.status().error);
  });

  await t.test('a failed start puts the old password and port back', async () => {
    const otherDir = path.join(os.tmpdir(), `ond-cs-host-rb-${process.pid}-${Date.now()}`);
    fs.mkdirSync(otherDir);
    const h = createCampaignHost({ dir: otherDir, version: '9.9.9' });
    const free = await freePort();
    await h.start({ port: free, password: 'first pass 1' });
    await h.stop();
    const before = fs.readFileSync(path.join(otherDir, 'config.json'), 'utf8');
    await rejectsWith(h.start({ port: P, password: 'second pass 2' }), (err) => assert.equal(err.code, 'port-in-use'));
    assert.equal(fs.readFileSync(path.join(otherDir, 'config.json'), 'utf8'), before);
    await h.start({ port: free });
    const ok = await fetch(`http://127.0.0.1:${free}/api/campaigns`, { headers: { 'X-OND-Campaign-Key': encodeKey('first pass 1') } });
    assert.equal(ok.status, 200);
    await h.stop();
  });

  await t.test('two starts at once: one runs, the other is already-running', async () => {
    const h = createCampaignHost({ dir: tmp(), version: '9.9.9' });
    const free = await freePort();
    const results = await Promise.allSettled([h.start({ port: free, password: RIGHT }), h.start({ port: free, password: RIGHT })]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(results.find(r => r.status === 'rejected').reason.code, 'already-running');
    assert.equal(h.status().error, '');
    await h.stop();
  });

  await t.test('stop closes the port', async () => {
    await host.stop();
    assert.equal(host.status().running, false);
    assert.equal(await connect(P), 'ECONNREFUSED');
  });

  await t.test('restart without a password uses the saved one', async () => {
    await host.start({ port: P });
    const ping = await fetch(`http://127.0.0.1:${P}/api/campaign-server/ping`);
    assert.equal(ping.status, 200);
    assert.equal((await ping.json()).serverId, firstId);
    const list = await fetch(`http://127.0.0.1:${P}/api/campaigns`, { headers: { 'X-OND-Campaign-Key': encodeKey(RIGHT) } });
    assert.equal(list.status, 200);
  });

  await t.test('serverId never changes: restarts, new password, new host object', async () => {
    assert.equal(await host.serverId(), firstId);
    await host.stop();
    await host.start({ port: P, password: 'new horse 22' });
    assert.equal(await host.serverId(), firstId);
    const old = await fetch(`http://127.0.0.1:${P}/api/campaigns`, { headers: { 'X-OND-Campaign-Key': encodeKey(RIGHT) } });
    assert.equal(old.status, 401);
    const fresh = await fetch(`http://127.0.0.1:${P}/api/campaigns`, { headers: { 'X-OND-Campaign-Key': encodeKey('new horse 22') } });
    assert.equal(fresh.status, 200);
    await host.stop();
    const again = createCampaignHost({ dir, version: '9.9.9' });
    assert.equal(await again.serverId(), firstId);
  });
});

test('no password and none saved → 400 Choose a password.', async () => {
  const host = createCampaignHost({ dir: tmp(), version: '9.9.9' });
  await rejectsWith(host.start({ port: await freePort() }), (err) => {
    assert.equal(err.status, 400);
    assert.equal(err.message, 'Choose a password.');
  });
});

test('port validation', async () => {
  const host = createCampaignHost({ dir: tmp(), version: '9.9.9' });
  for (const port of [1023, 65536, 'abc', 3.5, Number(process.env.PORT || 3001)]) {
    await rejectsWith(host.start({ port, password: RIGHT }), (err) => assert.equal(err.status, 400, `port ${port}`));
  }
  assert.equal(host.status().running, false);
});

test('a too-short new password is refused', async () => {
  const host = createCampaignHost({ dir: tmp(), version: '9.9.9' });
  await rejectsWith(host.start({ port: await freePort(), password: 'short' }), (err) => assert.equal(err.status, 400));
});

test('listen errors: the texts', () => {
  const denied = listenErrorBody('EACCES', 3005);
  assert.equal(denied.code, 'port-denied');
  assert.match(denied.error, /Pick another port/);
  assert.ok(denied.error.includes('netsh interface ipv4 show excludedportrange protocol=tcp'));
  assert.ok(denied.error.includes('3005'));
  const inUse = listenErrorBody('EADDRINUSE', 3005);
  assert.equal(inUse.code, 'port-in-use');
  assert.equal(inUse.error, 'Port 3005 is already in use by another program. Pick another port.');
});

test('maybeAutoStart', async (t) => {
  await t.test('saved hash + autoStart → running on the saved port', async () => {
    const dir = tmp();
    const P = await freePort();
    const first = createCampaignHost({ dir, version: '9.9.9' });
    await first.start({ port: P, password: RIGHT, autoStart: true });
    await first.stop();
    const host = createCampaignHost({ dir, version: '9.9.9' });
    t.after(() => host.stop());
    await host.maybeAutoStart();
    assert.equal(host.status().running, true);
    assert.equal(host.status().port, P);
    assert.equal(host.status().autoStart, true);
  });

  await t.test('autoStart off → not running', async () => {
    const dir = tmp();
    const P = await freePort();
    const first = createCampaignHost({ dir, version: '9.9.9' });
    await first.start({ port: P, password: RIGHT, autoStart: false });
    await first.stop();
    const host = createCampaignHost({ dir, version: '9.9.9' });
    await host.maybeAutoStart();
    assert.equal(host.status().running, false);
  });

  await t.test('saved port taken → logs, does not throw', async (tt) => {
    const logged = [];
    tt.mock.method(console, 'error', (...a) => logged.push(a.join(' ')));
    tt.mock.method(console, 'log', (...a) => logged.push(a.join(' ')));
    const dir = tmp();
    const P = await freePort();
    const first = createCampaignHost({ dir, version: '9.9.9' });
    await first.start({ port: P, password: RIGHT, autoStart: true });
    // `first` keeps the port busy
    const host = createCampaignHost({ dir, version: '9.9.9' });
    await host.maybeAutoStart();
    await first.stop();
    assert.equal(host.status().running, false);
    assert.ok(host.status().error);
    assert.ok(logged.some(l => l.includes('Campaign server did not start:')), logged.join('\n'));
  });
});
