// node --test server/localMonsters.test.js
// The local Monster Manual import file is read on this computer only; the reader never throws.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readLocalMonsters } = require('./localMonsters.js');

const made = [];
const tempDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ond-local-monsters-test-')); made.push(d); return d; };
test.after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

test('a missing file → { present: false, entries: [] }', () => {
  const dir = tempDir();
  assert.deepEqual(readLocalMonsters(dir), { present: false, entries: [] });
  assert.deepEqual(readLocalMonsters(path.join(dir, 'no-such-folder')), { present: false, entries: [] });
});

test('a JSON array → { present: true, entries }', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'mm2014.json'), '[{ "name": "Lantern Moth" }]');
  const r = readLocalMonsters(dir);
  assert.equal(r.present, true);
  assert.equal(r.entries.length, 1);
  assert.equal(r.entries[0].name, 'Lantern Moth');
  assert.equal(r.error, undefined);
});

test('unreadable JSON → present, no entries, an error; never throws', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'mm2014.json'), '{ not json');
  const r = readLocalMonsters(dir);
  assert.equal(r.present, true);
  assert.deepEqual(r.entries, []);
  assert.ok(typeof r.error === 'string' && r.error.length > 0);
});

test('a JSON object instead of an array → no entries, an error', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'mm2014.json'), '{ "name": "Lantern Moth" }');
  const r = readLocalMonsters(dir);
  assert.deepEqual(r.entries, []);
  assert.ok(r.error);
});

test('OND_LOCAL_MONSTERS_DIR overrides the default folder', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'mm2014.json'), '[{ "name": "Lantern Moth" }, { "name": "Gravel Hound" }]');
  const before = process.env.OND_LOCAL_MONSTERS_DIR;
  process.env.OND_LOCAL_MONSTERS_DIR = dir;
  try {
    assert.equal(readLocalMonsters().entries.length, 2);
  } finally {
    if (before === undefined) delete process.env.OND_LOCAL_MONSTERS_DIR; else process.env.OND_LOCAL_MONSTERS_DIR = before;
  }
});
