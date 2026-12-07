// Unit test for server/campaignServer/routes.js: the campaign API on the JSON file store.
//   node --test server/campaignServer/routes.test.js
// A bare express app on port 0 with a temp-dir store; talks to it with the global fetch.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { createCampaignRouter } = require('./routes.js');
const { createCampaignStore } = require('./store.js');
const { ID_RE } = require('./model.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ond-cs-routes-'));
const UNKNOWN = '000000000000000000000000';
const PNG_B64 = 'iVBORw0KGgo=';

async function serve(store) {
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use('/api/campaigns', createCampaignRouter(store));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/campaigns`;
  const call = async (method, p, body) => {
    const res = await fetch(base + p, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const buf = Buffer.from(await res.arrayBuffer());
    let data = null;
    try { data = JSON.parse(buf.toString('utf8')); } catch { /* not json */ }
    return { status: res.status, headers: res.headers, data, buf };
  };
  const close = () => new Promise(r => { server.closeAllConnections(); server.close(r); });
  return { call, close, base };
}

async function fresh() {
  const store = createCampaignStore(tmp());
  await store.load();
  return { store, ...(await serve(store)) };
}

const sheetBody = (over = {}) => ({
  playerName: 'Pip', characterId: 'local-1-abc', characterName: 'Aria',
  sheet: { name: 'Aria', level: 3 }, summary: { level: 3, currentHp: 20, maxHp: 24, initiativeBonus: 2 },
  charUpdatedAt: '2026-11-29T10:00:00.000Z', avatarSig: 'S1', ...over,
});

test('campaign routes', async (t) => {
  const { store, call, close, base } = await fresh();
  t.after(close);

  let id; let joinCode;
  await t.test('create → list → get', async () => {
    const r = await call('POST', '/', { name: 'Test', dmName: 'DM', players: [{ playerName: 'DM', role: 'dm' }] });
    assert.equal(r.status, 201);
    id = r.data._id;
    assert.match(id, ID_RE);
    const list = await call('GET', '/');
    assert.equal(list.data.length, 1);
    assert.deepEqual(Object.keys(list.data[0]).sort(), ['_id', 'dmName', 'imageUrl', 'joinCode', 'name', 'players', 'sessions', 'setting', 'status']);
    const got = await call('GET', `/${id}`);
    assert.match(got.data.joinCode, /^[A-Z0-9]{6}$/);
    assert.match(got.data.players[0]._id, ID_RE);
    assert.deepEqual(got.data.rollLog, []);
    joinCode = got.data.joinCode;
  });

  await t.test('an empty name is refused', async () => {
    assert.equal((await call('POST', '/', { name: '' })).status, 400);
  });

  await t.test('PUT /:id edits whitelisted fields only', async () => {
    const r = await call('PUT', `/${id}`, { notes: 'hello', rollLog: [{ x: 1 }], joinCode: 'HACKED' });
    assert.equal(r.status, 200);
    assert.equal(r.data.notes, 'hello');
    assert.deepEqual(r.data.rollLog, []);
    assert.equal(r.data.joinCode, joinCode);
    assert.equal((await call('PUT', `/${id}`, { status: 'bogus' })).status, 400);
  });

  await t.test('join by a lower-case code; an unknown code says so', async () => {
    const r = await call('POST', '/join', { joinCode: joinCode.toLowerCase(), playerName: 'Pip' });
    assert.equal(r.status, 200);
    const pip = r.data.players.find(p => p.playerName === 'Pip');
    assert.match(pip._id, ID_RE);
    const bad = await call('POST', '/join', { joinCode: 'ZZZZZZ', playerName: 'Pip' });
    assert.equal(bad.status, 404);
    assert.deepEqual(bad.data, { error: 'Campaign not found. Check your join code.', code: 'bad-join-code' });
  });

  await t.test('live?after=<first roll> returns the rolls after it', async () => {
    const ids = [];
    for (let i = 0; i < 3; i++) ids.push((await call('POST', `/${id}/rolls`, { playerName: 'Pip', label: `r${i}`, total: i })).data.roll._id);
    const r = await call('GET', `/${id}/live?after=${ids[0]}`);
    assert.deepEqual(r.data.rolls.map(x => x._id), [ids[1], ids[2]]);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });

  await t.test('a roll keeps its free-text tag', async () => {
    const r = await call('POST', `/${id}/rolls`, { playerName: 'Pip', label: 'Hit Die', tag: 'Short Rest' });
    assert.equal(r.data.roll.tag, 'Short Rest');
    const got = await call('GET', `/${id}`);
    assert.equal(got.data.rollLog.find(x => x._id === r.data.roll._id).tag, 'Short Rest');
  });

  await t.test('sessions are numbered and get ids', async () => {
    await call('POST', `/${id}/sessions`, { summary: 'one' });
    const r = await call('POST', `/${id}/sessions`, { summary: 'two' });
    assert.equal(r.status, 201);
    assert.equal(r.data.sessions[0].sessionNumber, 1);
    assert.equal(r.data.sessions[1].sessionNumber, 2);
    for (const s of r.data.sessions) assert.match(s._id, ID_RE);
  });

  let sheetId;
  await t.test('sheets: refresh never links; link + avatar handshake', async () => {
    const refresh = await call('PUT', `/${id}/sheets`, sheetBody());
    assert.equal(refresh.status, 409);
    assert.deepEqual((await call('GET', `/${id}/sheets`)).data, []);
    assert.deepEqual(store.listSheets(id), []);

    const linked = await call('PUT', `/${id}/sheets`, sheetBody({ link: true }));
    assert.equal(linked.status, 200);
    assert.equal(linked.data.needAvatar, true);
    sheetId = linked.data.sheet._id;
    assert.match(sheetId, ID_RE);

    const withAvatar = await call('PUT', `/${id}/sheets`, sheetBody({ avatarUrl: `data:image/png;base64,${PNG_B64}` }));
    assert.equal(withAvatar.status, 200);
    assert.equal(withAvatar.data.needAvatar, false);
    assert.equal(withAvatar.data.sheet.hasAvatar, true);

    const again = await call('PUT', `/${id}/sheets`, sheetBody());
    assert.equal(again.data.needAvatar, false);

    const av = await call('GET', `/${id}/sheets/${sheetId}/avatar`);
    assert.equal(av.status, 200);
    assert.equal(av.headers.get('content-type'), 'image/png');
    assert.equal(av.headers.get('cache-control'), 'private, max-age=86400');
    assert.equal(av.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(av.buf, Buffer.from(PNG_B64, 'base64'));

    const camp = (await call('GET', `/${id}`)).data;
    assert.equal(camp.players.find(p => p.playerName === 'Pip').characterId, 'local-1-abc');
    const list = (await call('GET', `/${id}/sheets`)).data;
    assert.equal(list.length, 1);
    assert.equal(list[0].sheetJson, undefined);
  });

  await t.test('a web-link portrait redirects', async () => {
    await call('PUT', `/${id}/sheets`, sheetBody({ avatarUrl: 'https://example.com/a.png', avatarSig: 'S2' }));
    const res = await fetch(`${base}/${id}/sheets/${sheetId}/avatar`, { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'https://example.com/a.png');
    await call('PUT', `/${id}/sheets`, sheetBody({ avatarUrl: `data:image/png;base64,${PNG_B64}`, avatarSig: 'S1' }));
  });

  await t.test('a non-member cannot share', async () => {
    assert.equal((await call('PUT', `/${id}/sheets`, sheetBody({ playerName: 'Stranger', link: true }))).status, 403);
  });

  await t.test('ifNewer with the same updatedAt → unchanged', async () => {
    const full = await call('GET', `/${id}/sheets/${sheetId}`);
    assert.equal(full.status, 200);
    assert.equal(full.data.character.name, 'Aria');
    const r = await call('GET', `/${id}/sheets/${sheetId}?ifNewer=${encodeURIComponent(full.data.updatedAt)}`);
    assert.equal(r.data.unchanged, true);
  });

  let enc;
  await t.test('encounter: start gives every combatant an id; a stale next does nothing', async () => {
    // Link the DM too, so two players have characters.
    await call('PUT', `/${id}/sheets`, sheetBody({ playerName: 'DM', characterId: 'local-2-dm', characterName: 'Grim', link: true }));
    enc = (await call('POST', `/${id}/encounter/start`, {})).data;
    assert.equal(enc.active, true);
    assert.equal(enc.combatants.length, 2);
    for (const c of enc.combatants) assert.match(c._id, ID_RE);
    const stored = store.getCampaign(id).encounter.combatants;
    for (const c of stored) assert.match(c._id, ID_RE);
    const first = (await call('POST', `/${id}/encounter/next`, { from: '' })).data;
    assert.ok(first.currentId);
    const stale = (await call('POST', `/${id}/encounter/next`, { from: 'somebody-else' })).data;
    assert.equal(stale.currentId, first.currentId);
    enc = stale;
  });

  await t.test('npc combatants get ids', async () => {
    const r = (await call('POST', `/${id}/encounter/combatants`, { name: 'Goblin', count: 2, initiative: 30 })).data;
    const gobs = r.combatants.filter(c => c.kind === 'npc');
    assert.equal(gobs.length, 2);
    for (const g of gobs) assert.match(g._id, ID_RE);
    enc = r;
  });

  await t.test('removing the combatant whose turn it is passes the turn on', async () => {
    const current = enc.currentId;
    const r = await call('DELETE', `/${id}/encounter/combatants/${current}`);
    assert.equal(r.status, 200);
    assert.notEqual(r.data.currentId, current);
    assert.equal(r.data.combatants.some(c => c._id === current), false);
    enc = r.data;
  });

  await t.test('PATCH a combatant and the initiative endpoint', async () => {
    const target = enc.combatants[0];
    const r = await call('PATCH', `/${id}/encounter/combatants/${target._id}`, { initiative: 7 });
    assert.equal(r.data.combatants.find(c => c._id === target._id).initiative, 7);
    const miss = await call('PATCH', `/${id}/encounter/combatants/${'a'.repeat(24)}`, { initiative: 1 });
    assert.equal(miss.status, 404);
    assert.deepEqual(miss.data, { error: 'Combatant not found' });
  });

  await t.test('unlink removes the sheet and the link', async () => {
    const r = await call('POST', `/${id}/unlink`, { playerName: 'DM', characterId: 'local-2-dm' });
    assert.equal(r.status, 200);
    const dm = r.data.players.find(p => p.playerName === 'DM');
    assert.equal(dm.characterId, '');
    assert.equal(dm.characterName, '');
    assert.equal(store.findSheetByPlayer(id, 'DM'), null);
  });

  await t.test('leave or unlink without a playerName is refused and deletes no sheet', async () => {
    assert.ok(store.findSheetByPlayer(id, 'Pip'));
    for (const body of [{}, { playerName: '' }, { playerName: '   ' }, { playerName: 42 }]) {
      assert.equal((await call('POST', `/${id}/leave`, body)).status, 400);
      assert.equal((await call('POST', `/${id}/unlink`, body)).status, 400);
    }
    assert.ok(store.findSheetByPlayer(id, 'Pip'));
    assert.ok(store.getCampaign(id).players.some(p => p.playerName === 'Pip'));
  });

  await t.test('leave removes the player, their combatant and their sheet', async () => {
    const before = store.getCampaign(id).encounter.combatants;
    assert.ok(before.some(c => c.playerName === 'Pip'));
    const r = await call('POST', `/${id}/leave`, { playerName: 'Pip' });
    assert.equal(r.status, 200);
    assert.equal(r.data.players.some(p => p.playerName === 'Pip'), false);
    assert.equal(store.getCampaign(id).encounter.combatants.some(c => c.playerName === 'Pip'), false);
    assert.equal(store.findSheetByPlayer(id, 'Pip'), null);
  });

  await t.test('an unknown campaign answers campaign-not-found everywhere', async () => {
    const cases = [
      ['GET', `/${UNKNOWN}`], ['GET', `/${UNKNOWN}/encounter`], ['GET', `/${UNKNOWN}/live`],
      ['PUT', `/${UNKNOWN}/sheets`, sheetBody()], ['POST', `/${UNKNOWN}/rolls`, { label: 'x' }],
      ['GET', `/${UNKNOWN}/sheets`], ['POST', `/${UNKNOWN}/encounter/next`, {}], ['DELETE', `/${UNKNOWN}`],
    ];
    for (const [m, p, b] of cases) {
      const r = await call(m, p, b);
      assert.equal(r.status, 404, `${m} ${p}`);
      assert.deepEqual(r.data, { error: 'Campaign not found', code: 'campaign-not-found' }, `${m} ${p}`);
    }
  });

  await t.test('malformed ids', async () => {
    const r = await call('GET', '/zzz');
    assert.equal(r.status, 404);
    assert.deepEqual(r.data, { error: 'Campaign not found', code: 'campaign-not-found' });
    assert.equal((await call('GET', '/%2E%2E%2Fconfig')).status, 404);
    const sheet = await call('GET', `/${id}/sheets/${'b'.repeat(24)}`);
    assert.equal(sheet.status, 404);
    assert.deepEqual(sheet.data, { error: 'Shared sheet not found' });
    const badSheet = await call('GET', `/${id}/sheets/zzz`);
    assert.deepEqual(badSheet.data, { error: 'Shared sheet not found' });
    const cb = await call('DELETE', `/${id}/encounter/combatants/zzz`);
    assert.equal(cb.status, 404);
    assert.deepEqual(cb.data, { error: 'Combatant not found' });
    const player = await call('PATCH', `/${id}/player`, { playerName: 'Nobody', characterId: 'x' });
    assert.equal(player.status, 404);
    assert.deepEqual(player.data, { error: 'Player not found in campaign' });
  });

  await t.test('DELETE /:id removes the campaign', async () => {
    const r = await call('DELETE', `/${id}`);
    assert.equal(r.status, 200);
    assert.equal((await call('GET', `/${id}`)).status, 404);
  });
});

test('205 rolls keep the last 200', async (t) => {
  const { call, close } = await fresh();
  t.after(close);
  const id = (await call('POST', '/', { name: 'Rolls' })).data._id;
  for (let i = 0; i < 205; i++) await call('POST', `/${id}/rolls`, { label: `r${i}` });
  const log = (await call('GET', `/${id}`)).data.rollLog;
  assert.equal(log.length, 200);
  assert.equal(log[0].label, 'r5');
});

test('a 51st campaign is refused', async (t) => {
  const { call, close } = await fresh();
  t.after(close);
  for (let i = 0; i < 50; i++) assert.equal((await call('POST', '/', { name: `C${i}` })).status, 201);
  const r = await call('POST', '/', { name: 'One too many' });
  assert.equal(r.status, 409);
  assert.deepEqual(r.data, { error: 'Too many campaigns on this server.' });
});

test('an unexpected error is a generic 500', async (t) => {
  t.mock.method(console, 'error', () => {});
  const store = createCampaignStore(tmp());
  await store.load();
  const broken = { ...store, getCampaign: () => { throw new Error('secret detail'); } };
  const { call, close } = await serve(broken);
  t.after(close);
  const r = await call('GET', `/${UNKNOWN}`);
  assert.equal(r.status, 500);
  assert.deepEqual(r.data, { error: 'Server error' });
  assert.equal(r.buf.toString().includes('secret detail'), false);
});

test('encounter creatures carry hp, maxHp, ac and a monster reference — never monster data', async (t) => {
  const { call, close } = await fresh();
  t.after(close);
  const id = (await call('POST', '/', { name: 'Hp', dmName: 'DM', players: [{ playerName: 'DM', role: 'dm' }] })).data._id;
  await call('PUT', `/${id}/sheets`, sheetBody({ playerName: 'DM', characterId: 'local-2-dm', characterName: 'Grim', link: true }));
  await call('POST', `/${id}/encounter/start`, {});
  const npcs = (r) => r.data.combatants.filter(c => c.kind === 'npc');
  const byName = (r, n) => r.data.combatants.find(c => c.name === n);

  const r = await call('POST', `/${id}/encounter/combatants`, {
    name: 'Goblin', count: 3, initiative: 14, bonus: 2, hp: [5, 7, 9], ac: 15, monsterRef: { edition: '2014', key: 'goblin' },
  });
  assert.equal(r.status, 200);
  const gobs = ['Goblin 1', 'Goblin 2', 'Goblin 3'].map(n => byName(r, n));
  assert.deepEqual(gobs.map(g => g.hp), [5, 7, 9]);
  assert.deepEqual(gobs.map(g => g.maxHp), [5, 7, 9]);
  for (const g of gobs) {
    assert.equal(g.ac, 15);
    assert.equal(g.initiative, 14);
    assert.deepEqual(g.monsterRef, { edition: '2014', key: 'goblin' });
  }

  const two = await call('POST', `/${id}/encounter/combatants`, { name: 'Wolf', count: 2, hp: 7 });
  for (const n of ['Wolf 1', 'Wolf 2']) assert.deepEqual([byName(two, n).hp, byName(two, n).maxHp], [7, 7]);

  const short = await call('POST', `/${id}/encounter/combatants`, { name: 'Rat', count: 3, hp: [5] });
  assert.equal(byName(short, 'Rat 1').hp, 5);
  assert.equal('hp' in byName(short, 'Rat 2'), false);
  assert.equal('hp' in byName(short, 'Rat 3'), false);

  const long = await call('POST', `/${id}/encounter/combatants`, { name: 'Bat', count: 2, hp: [1, 2, 3, 4] });
  assert.deepEqual(['Bat 1', 'Bat 2'].map(n => byName(long, n).hp), [1, 2]);
  assert.equal(long.data.combatants.filter(c => c.name.startsWith('Bat')).length, 2);

  const badRef = await call('POST', `/${id}/encounter/combatants`, { name: 'Imp', monsterRef: { edition: 'mm', key: 'x' } });
  assert.equal('monsterRef' in byName(badRef, 'Imp'), false);

  const plain = await call('POST', `/${id}/encounter/combatants`, { name: 'Bandit' });
  assert.deepEqual(Object.keys(byName(plain, 'Bandit')).sort(), ['_id', 'bonus', 'initiative', 'kind', 'name', 'playerName']);

  const g1 = byName(r, 'Goblin 1');
  const p1 = await call('PATCH', `/${id}/encounter/combatants/${g1._id}`, { hp: 3 });
  assert.equal(byName(p1, 'Goblin 1').hp, 3);
  assert.equal(byName(p1, 'Goblin 1').maxHp, 5);
  const p2 = await call('PATCH', `/${id}/encounter/combatants/${g1._id}`, { ac: 200 });
  assert.equal(byName(p2, 'Goblin 1').ac, 99);

  const player = p2.data.combatants.find(c => c.kind === 'player');
  const p3 = await call('PATCH', `/${id}/encounter/combatants/${player._id}`, { hp: 5 });
  assert.equal('hp' in p3.data.combatants.find(c => c._id === player._id), false);
  assert.ok(npcs(p3).length >= 9);
});
