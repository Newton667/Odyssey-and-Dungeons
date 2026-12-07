// Unit test for server/campaignSheets.js. Node's built-in runner, no extra deps:
//   node --test server/campaignSheets.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanSheetUpload, cleanSummary, parseAvatar, cleanRollAvatar, MAX_SHEET_CHARS, MAX_AVATAR_CHARS, UPLOAD_PATH_RE } = require('./campaignSheets.js');

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const body = (over = {}) => ({
  playerName: 'Ann', characterId: 'local-1-abc', characterName: 'Aria',
  sheet: { name: 'Aria', level: 3 }, summary: { level: 3, currentHp: 20, maxHp: 24 },
  charUpdatedAt: '2026-11-29T10:00:00.000Z', avatarSig: '12:abc', ...over,
});

test('cleanSheetUpload: a normal upload passes and the sheet is stored as JSON text', () => {
  const r = cleanSheetUpload(body());
  assert.equal(r.ok, true);
  assert.equal(r.value.playerName, 'Ann');
  assert.equal(r.value.characterId, 'local-1-abc');
  assert.equal(r.value.characterName, 'Aria');
  assert.deepEqual(JSON.parse(r.value.sheetJson), { name: 'Aria', level: 3 });
  assert.equal(r.value.homebrewJson, '[]');
  assert.equal(r.value.avatarSig, '12:abc');
  assert.equal(r.value.avatarUrl, undefined); // not sent → keep whatever is stored
  assert.equal(r.value.charUpdatedAt, '2026-11-29T10:00:00.000Z');
});

test('cleanSheetUpload: the portrait never travels inside the sheet', () => {
  const r = cleanSheetUpload(body({ sheet: { name: 'Aria', avatarUrl: PNG } }));
  assert.equal(JSON.parse(r.value.sheetJson).avatarUrl, undefined);
});

test('cleanSheetUpload: keys with `.` and `$` survive because the sheet is text', () => {
  const sheet = { name: 'Aria', ammo: { 'Arrows, +1': 20 }, featureUses: { 'Mr. Fluff$': 1, '$x': 2 } };
  const r = cleanSheetUpload(body({ sheet }));
  assert.deepEqual(JSON.parse(r.value.sheetJson), sheet);
});

test('cleanSheetUpload: rejects missing names, bad ids and non-object sheets', () => {
  assert.equal(cleanSheetUpload(body({ playerName: '  ' })).ok, false);
  assert.equal(cleanSheetUpload(body({ playerName: 5 })).ok, false);
  assert.equal(cleanSheetUpload(body({ characterId: '../x' })).ok, false);
  assert.equal(cleanSheetUpload(body({ characterId: '' })).ok, false);
  assert.equal(cleanSheetUpload(body({ sheet: [1, 2] })).ok, false);
  assert.equal(cleanSheetUpload(body({ sheet: 'x' })).ok, false);
  assert.equal(cleanSheetUpload(null).ok, false);
});

test('cleanSheetUpload: character name falls back to the sheet name, then to a placeholder', () => {
  assert.equal(cleanSheetUpload(body({ characterName: '' })).value.characterName, 'Aria');
  assert.equal(cleanSheetUpload(body({ characterName: '', sheet: {} })).value.characterName, 'Unnamed');
});

test('cleanSheetUpload: an oversized sheet is refused', () => {
  const r = cleanSheetUpload(body({ sheet: { notes: 'x'.repeat(MAX_SHEET_CHARS + 10) } }));
  assert.equal(r.ok, false);
  assert.match(r.error, /too large/i);
});

test('cleanSheetUpload: homebrew keeps plain objects only, capped', () => {
  const hb = [{ name: 'Ember Blade', type: 'weapon' }, 'junk', null, [1]];
  assert.deepEqual(JSON.parse(cleanSheetUpload(body({ homebrew: hb })).value.homebrewJson), [{ name: 'Ember Blade', type: 'weapon' }]);
  const many = Array.from({ length: 500 }, (_, i) => ({ name: `i${i}` }));
  assert.equal(JSON.parse(cleanSheetUpload(body({ homebrew: many })).value.homebrewJson).length, 200);
});

test('cleanSheetUpload: avatar — images and web links are kept, anything else is dropped', () => {
  assert.equal(cleanSheetUpload(body({ avatarUrl: PNG })).value.avatarUrl, PNG);
  assert.equal(cleanSheetUpload(body({ avatarUrl: 'https://example.com/a.png' })).value.avatarUrl, 'https://example.com/a.png');
  assert.equal(cleanSheetUpload(body({ avatarUrl: '' })).value.avatarUrl, '');
  assert.equal(cleanSheetUpload(body({ avatarUrl: 'javascript:alert(1)' })).value.avatarUrl, '');
  assert.equal(cleanSheetUpload(body({ avatarUrl: 'data:text/html;base64,PGI+' })).value.avatarUrl, '');
  assert.equal(cleanSheetUpload(body({ avatarUrl: 'data:image/svg+xml;base64,PHN2Zz4=' })).value.avatarUrl, '');
  assert.equal(cleanSheetUpload(body({ avatarUrl: PNG + 'A'.repeat(MAX_AVATAR_CHARS) })).value.avatarUrl, '');
  // a path on the uploader's own machine: their own proxy inlines it before it is sent, so the
  // campaign server never keeps (or serves) such a path
  assert.equal(cleanSheetUpload(body({ avatarUrl: '/uploads/1-a.png' })).value.avatarUrl, '');
});

test('UPLOAD_PATH_RE stays exported for the proxy', () => {
  assert.equal(UPLOAD_PATH_RE.test('/uploads/1-a.png'), true);
  assert.equal(UPLOAD_PATH_RE.test('/uploads/../x.png'), false);
});

test('cleanSummary: known fields only, numbers coerced, conditions as short strings', () => {
  assert.deepEqual(cleanSummary({
    race: 'Elf', classLabel: 'Wizard 3', level: '3', currentHp: 20, maxHp: 24, temporaryHp: 'x',
    armorClass: 13, initiativeBonus: 2, passivePerception: 12, speed: 30,
    conditions: ['Poisoned', 5, 'x'.repeat(100)], evil: { $where: 1 },
  }), {
    race: 'Elf', classLabel: 'Wizard 3', level: 3, currentHp: 20, maxHp: 24, temporaryHp: 0,
    armorClass: 13, initiativeBonus: 2, passivePerception: 12, speed: 30,
    conditions: ['Poisoned', 'x'.repeat(40)],
  });
  assert.deepEqual(cleanSummary(undefined), {
    race: '', classLabel: '', level: 0, currentHp: 0, maxHp: 0, temporaryHp: 0,
    armorClass: 0, initiativeBonus: 0, passivePerception: 0, speed: 0, conditions: [],
  });
});

test('parseAvatar: data image → bytes and type; link → redirect target; rest → null', () => {
  const a = parseAvatar(PNG);
  assert.equal(a.kind, 'data');
  assert.equal(a.mime, 'image/png');
  assert.ok(Buffer.isBuffer(a.buffer) && a.buffer.length > 0);
  assert.deepEqual(parseAvatar('https://example.com/a.png'), { kind: 'url', url: 'https://example.com/a.png' });
  assert.equal(parseAvatar(''), null);
  assert.equal(parseAvatar('/uploads/x.png'), null);
  assert.equal(parseAvatar('data:text/html;base64,PGI+'), null);
  assert.equal(parseAvatar(undefined), null);
});

test('cleanRollAvatar: a roll never carries an embedded image', () => {
  assert.equal(cleanRollAvatar(PNG), '');
  assert.equal(cleanRollAvatar('https://example.com/a.png'), 'https://example.com/a.png');
  assert.equal(cleanRollAvatar('/api/campaigns/abc/sheets/def/avatar?v=1'), '/api/campaigns/abc/sheets/def/avatar?v=1');
  assert.equal(cleanRollAvatar('x'.repeat(3000)), '');
  assert.equal(cleanRollAvatar(undefined), '');
});
