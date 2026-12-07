// Unit test for server/campaignServer/store.js. Node's built-in runner, no extra deps:
//   node --test server/campaignServer/store.test.js
// Every test works in its own temp folder; nothing touches server/data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createCampaignStore } = require('./store.js');
const { newCampaign, newId, newRoll } = require('./model.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ond-cs-store-'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const timeout = (ms, msg = 'deadlock') => new Promise((_, reject) => setTimeout(() => reject(new Error(msg)), ms).unref());
const sheetSet = (over = {}) => ({ characterId: 'c1', characterName: 'Pip', sheetJson: '{}', homebrewJson: '[]', summary: {}, ...over });

async function freshStore(opts) {
  const dir = tmp();
  const store = createCampaignStore(dir, opts);
  await store.load();
  const camp = await store.createCampaign(newCampaign({ name: 'Test', players: [{ playerName: 'Pip' }] }, new Set()));
  return { dir, store, id: camp._id };
}
const campFile = (dir, id) => path.join(dir, 'campaigns', `${id}.json`);

test('a mutate whose fn throws leaves the file byte-identical', async () => {
  const { dir, store, id } = await freshStore();
  const before = fs.readFileSync(campFile(dir, id));
  await assert.rejects(store.mutate(id, (d) => { d.notes = 'changed'; throw new Error('boom'); }), /boom/);
  assert.deepEqual(fs.readFileSync(campFile(dir, id)), before);
  assert.equal(store.getCampaign(id).notes, '');
});

test('a no-op mutate does not write', async () => {
  const { dir, store, id } = await freshStore();
  const m1 = fs.statSync(campFile(dir, id)).mtimeMs;
  const u1 = store.getCampaign(id).updatedAt;
  await sleep(25);
  await store.mutate(id, () => {});
  assert.equal(fs.statSync(campFile(dir, id)).mtimeMs, m1);
  assert.equal(store.getCampaign(id).updatedAt, u1);
});

test('50 concurrent mutates each pushing a roll keep all 50', async () => {
  const { dir, store, id } = await freshStore();
  await Promise.all(Array.from({ length: 50 }, (_, i) => store.mutate(id, (d) => { d.rollLog.push(newRoll({ label: `r${i}` })); })));
  assert.equal(store.getCampaign(id).rollLog.length, 50);
  const again = createCampaignStore(dir);
  await again.load();
  assert.equal(again.getCampaign(id).rollLog.length, 50);
});

test('nested work inside exclusive completes through tx', async () => {
  const { store, id } = await freshStore();
  const work = store.exclusive(async (tx) => {
    await tx.mutate(id, (d) => { d.notes = 'x'; });
    await tx.upsertSheet(id, 'Pip', sheetSet());
    await tx.deleteSheets(id, 'Pip');
    return 'done';
  });
  assert.equal(await Promise.race([work, timeout(1000)]), 'done');
  assert.equal(store.getCampaign(id).notes, 'x');
  assert.deepEqual(store.listSheets(id), []);
});

test('a public mutator inside exclusive rejects instead of deadlocking, and the lock is released', async () => {
  const { store, id } = await freshStore();
  const bad = store.exclusive(async () => store.mutate(id, () => {}));
  await assert.rejects(Promise.race([bad, timeout(1000)]), (err) => /use tx inside exclusive/.test(err.message));
  await Promise.race([store.mutate(id, (d) => { d.notes = 'y'; }), timeout(1000)]);
  assert.equal(store.getCampaign(id).notes, 'y');
});

test('no tmp file is left after writes', async () => {
  const { dir, store, id } = await freshStore();
  await store.mutate(id, (d) => { d.notes = 'a'; });
  await store.upsertSheet(id, 'Pip', sheetSet({ avatarUrl: 'data:image/png;base64,QUJD' }));
  assert.equal(fs.readdirSync(path.join(dir, 'campaigns')).some(n => /\.tmp-/.test(n)), false);
  assert.equal(fs.readdirSync(path.join(dir, 'sheets', id)).some(n => /\.tmp-/.test(n)), false);
});

test('load removes leftover tmp files and still loads the real campaign', async () => {
  const { dir, store, id } = await freshStore();
  await store.upsertSheet(id, 'Pip', sheetSet());
  const t1 = path.join(dir, 'campaigns', `${id}.json.tmp-123-abc`);
  const t2 = path.join(dir, 'sheets', id, 'x.json.tmp-1-z');
  fs.writeFileSync(t1, '{"half":');
  fs.writeFileSync(t2, '{"half":');
  const again = createCampaignStore(dir);
  await again.load();
  assert.equal(fs.existsSync(t1), false);
  assert.equal(fs.existsSync(t2), false);
  assert.equal(again.getCampaign(id).name, 'Test');
});

test('a reload returns the same data', async () => {
  const { dir, store, id } = await freshStore();
  await store.mutate(id, (d) => { d.notes = 'remember me'; });
  await store.upsertSheet(id, 'Pip', sheetSet());
  const again = createCampaignStore(dir);
  await again.load();
  assert.deepEqual(again.listCampaigns(), store.listCampaigns());
  assert.deepEqual(again.getCampaign(id), store.getCampaign(id));
  assert.deepEqual(again.listSheets(id), store.listSheets(id));
});

test('a corrupt campaign file is skipped and left untouched', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { dir, id } = await freshStore();
  const bad = newId();
  fs.writeFileSync(campFile(dir, bad), '{nope');
  const again = createCampaignStore(dir);
  await again.load();
  assert.equal(again.listCampaigns().some(c => c._id === bad), false);
  assert.equal(again.getCampaign(id).name, 'Test');
  assert.equal(fs.readFileSync(campFile(dir, bad), 'utf8'), '{nope');
});

test('bad ids never reach the filesystem', async () => {
  const dir = tmp();
  const calls = [];
  const spyFs = {
    promises: new Proxy(fs.promises, {
      get(target, key) {
        const v = target[key];
        if (typeof v !== 'function') return v;
        return (...args) => { calls.push(args.filter(a => typeof a === 'string')); return v.apply(target, args); };
      },
    }),
  };
  const store = createCampaignStore(dir, { fs: spyFs });
  await store.load();
  const camp = await store.createCampaign(newCampaign({ name: 'T' }, new Set()));
  const id = camp._id;
  const check = async (p) => { try { assert.equal(await p, null); } catch (err) { assert.ok(err instanceof Error); } };
  calls.length = 0;
  await check(store.getSheet(id, '../x'));
  await check(store.getSheet('../../etc', newId()));
  await check(store.getAvatar('../../etc', '../x'));
  assert.equal(store.getCampaign('ZZZ'), null);
  assert.equal(store.getCampaign('../../etc/passwd'), null);
  const root = path.resolve(dir);
  for (const args of calls) for (const p of args) {
    if (p.includes(path.sep)) assert.ok(path.resolve(p).startsWith(root + path.sep), `fs call outside the store: ${p}`);
  }
  assert.equal(calls.length, 0);
});

test('two quick upserts give strictly increasing updatedAt', async () => {
  const { store, id } = await freshStore();
  const a = await store.upsertSheet(id, 'Pip', sheetSet());
  const b = await store.upsertSheet(id, 'Pip', sheetSet({ characterName: 'Pip 2' }));
  assert.ok(b.updatedAt > a.updatedAt, `${b.updatedAt} should be after ${a.updatedAt}`);
  assert.equal(a._id, b._id);
});

test('mutate on a missing campaign rejects with campaign-not-found', async () => {
  const { store } = await freshStore();
  await assert.rejects(store.mutate('000000000000000000000000', () => {}), (err) => err.status === 404 && err.code === 'campaign-not-found');
});

test('a failed avatar write leaves the sheet record unchanged', async () => {
  const { dir, store, id } = await freshStore();
  const first = await store.upsertSheet(id, 'Pip', sheetSet({ avatarUrl: 'data:image/png;base64,QUFB', avatarSig: 'S1', hasAvatar: true }));
  const recFile = path.join(dir, 'sheets', id, `${first._id}.json`);
  const before = fs.readFileSync(recFile);
  const failing = (name) => (...args) => {
    if (args.some(a => typeof a === 'string' && a.includes('.avatar.txt'))) return Promise.reject(Object.assign(new Error('disk full'), { code: 'ENOSPC' }));
    return fs.promises[name](...args);
  };
  const badFs = { promises: new Proxy(fs.promises, { get: (t, k) => (typeof t[k] === 'function' ? failing(k) : t[k]) }) };
  const broken = createCampaignStore(dir, { fs: badFs });
  await broken.load();
  await assert.rejects(broken.upsertSheet(id, 'Pip', sheetSet({ avatarUrl: 'data:image/png;base64,QUJD', avatarSig: 'S2', hasAvatar: true })));
  assert.deepEqual(fs.readFileSync(recFile), before);
  assert.equal(JSON.parse(before).avatarSig, 'S1');
  assert.equal(await store.getAvatar(id, first._id), 'data:image/png;base64,QUFB');
});

test('getSheet reads the whole record; getAvatar the portrait; findSheetByPlayer the summary', async () => {
  const { store, id } = await freshStore();
  const s = await store.upsertSheet(id, 'Pip', sheetSet({ sheetJson: '{"name":"Pip"}', avatarUrl: 'data:image/png;base64,QUJD', avatarSig: 'S1', hasAvatar: true }));
  const full = await store.getSheet(id, s._id);
  assert.equal(full.sheetJson, '{"name":"Pip"}');
  assert.equal(full.avatarUrl, undefined);
  assert.equal(await store.getAvatar(id, s._id), 'data:image/png;base64,QUJD');
  assert.equal(store.findSheetByPlayer(id, 'Pip')._id, s._id);
  assert.equal(store.findSheetByPlayer(id, 'Nobody'), null);
  assert.equal(store.listSheets(id)[0].sheetJson, undefined);
  // An empty avatarUrl removes the portrait file
  await store.upsertSheet(id, 'Pip', sheetSet({ avatarUrl: '', avatarSig: 'S2', hasAvatar: false }));
  assert.equal(await store.getAvatar(id, s._id), '');
});

test('deleteCampaign removes the campaign file and its sheets folder', async () => {
  const { dir, store, id } = await freshStore();
  await store.upsertSheet(id, 'Pip', sheetSet());
  assert.equal(fs.existsSync(path.join(dir, 'sheets', id)), true);
  await store.deleteCampaign(id);
  assert.equal(fs.existsSync(campFile(dir, id)), false);
  assert.equal(fs.existsSync(path.join(dir, 'sheets', id)), false);
  assert.equal(store.getCampaign(id), null);
});

test('constructing a store creates nothing until load', () => {
  const dir = path.join(tmp(), 'not-yet');
  createCampaignStore(dir);
  assert.equal(fs.existsSync(dir), false);
});

test('a sheets folder that will not delete (Windows EBUSY) cannot bring a deleted campaign back', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { dir, store, id } = await freshStore();
  await store.upsertSheet(id, 'Pip', sheetSet());
  const sheetsDir = path.join(dir, 'sheets', id);
  const busy = (name) => (...args) => {
    if (name === 'rm' && args[0] === sheetsDir) return Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' }));
    return fs.promises[name](...args);
  };
  const busyFs = { promises: new Proxy(fs.promises, { get: (tg, k) => (typeof tg[k] === 'function' ? busy(k) : tg[k]) }) };
  const s2 = createCampaignStore(dir, { fs: busyFs });
  await s2.load();
  await s2.deleteCampaign(id);
  assert.equal(s2.getCampaign(id), null);
  await assert.rejects(s2.mutate(id, (d) => { d.name = 'back'; }), (err) => err.code === 'campaign-not-found');
  assert.equal(fs.existsSync(path.join(dir, `${id}.json`)) || fs.existsSync(path.join(dir, 'campaigns', `${id}.json`)), false);
  // the next load clears the left-over sheets
  const s3 = createCampaignStore(dir);
  await s3.load();
  assert.equal(fs.existsSync(sheetsDir), false);
  assert.equal(s3.findSheetByPlayer(id, 'Pip'), null);
});

test('an unreadable campaign file keeps its sheets (only a missing file makes them orphans)', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { dir, store, id } = await freshStore();
  await store.upsertSheet(id, 'Pip', sheetSet());
  fs.writeFileSync(path.join(dir, 'campaigns', `${id}.json`), '{corrupt');
  const s2 = createCampaignStore(dir);
  await s2.load();
  assert.equal(s2.getCampaign(id), null);
  assert.equal(fs.existsSync(path.join(dir, 'sheets', id)), true);
});
