// Unit test for server/campaignServer/model.js. Node's built-in runner, no extra deps:
//   node --test server/campaignServer/model.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  newId, newServerId, ID_RE, newCampaign, cleanEditable, newPlayer, newSession, newRoll, withId,
  HttpError, campaignNotFound, MAX_CAMPAIGNS, MAX_PLAYERS, MAX_SESSIONS, ROLL_LOG_MAX, LIVE_ROLLS,
} = require('./model.js');

const throwsStatus = (fn, status) => assert.throws(fn, (err) => err instanceof HttpError && err.status === status);

test('newId is 24 hex characters; newServerId is 32', () => {
  for (let i = 0; i < 20; i++) assert.equal(ID_RE.test(newId()), true);
  assert.match(newServerId(), /^[a-f0-9]{32}$/);
  assert.notEqual(newId(), newId());
});

test('caps have the planned values', () => {
  assert.equal(MAX_CAMPAIGNS, 50);
  assert.equal(MAX_PLAYERS, 50);
  assert.equal(MAX_SESSIONS, 1000);
  assert.equal(ROLL_LOG_MAX, 200);
  assert.equal(LIVE_ROLLS, 50);
});

test('newCampaign keeps only known fields, stamps ids and defaults', () => {
  const c = newCampaign({
    name: 'Test', rollLog: [{}], _id: 'x', encounter: { active: true }, bogus: 1,
    players: [{ playerName: ' DM ', role: 'dm' }],
  }, new Set());
  assert.deepEqual(c.rollLog, []);
  assert.match(c._id, ID_RE);
  assert.notEqual(c._id, 'x');
  assert.deepEqual(c.encounter, { active: false, round: 0, currentId: '', combatants: [], startedAt: null });
  assert.equal('bogus' in c, false);
  assert.equal(c.players[0].playerName, 'DM');
  assert.equal(c.players[0].role, 'dm');
  assert.match(c.players[0]._id, ID_RE);
  assert.ok(c.players[0].joinedAt);
  assert.equal(c.status, 'active');
  assert.deepEqual(c.sessions, []);
  assert.match(c.joinCode, /^[A-Z0-9]{6}$/);
  assert.ok(c.createdAt);
  assert.ok(c.updatedAt);
});

test('newCampaign rejects an empty name and a bad status', () => {
  throwsStatus(() => newCampaign({ name: '' }, new Set()), 400);
  throwsStatus(() => newCampaign({ name: '   ' }, new Set()), 400);
  throwsStatus(() => newCampaign({ name: 'X', status: 'bogus' }, new Set()), 400);
});

test('newCampaign never stores a name over 120 characters', () => {
  const c = newCampaign({ name: 'n'.repeat(200) }, new Set());
  assert.equal(c.name.length, 120);
});

test('newCampaign: a join code is never one already in use', () => {
  // A fake randomInt: the first six draws spell AAAAAA (taken), the next six BBBBBB.
  let calls = 0;
  const randomInt = () => (calls++ < 6 ? 0 : 1);
  const c = newCampaign({ name: 'X' }, new Set(['AAAAAA']), { randomInt });
  assert.equal(c.joinCode, 'BBBBBB');
});

test('newRoll: tag is free text, trimmed and cut to 20 characters', () => {
  assert.equal(newRoll({ tag: 'Short Rest' }).tag, 'Short Rest');
  assert.equal(newRoll({ tag: 'Level Up' }).tag, 'Level Up');
  assert.equal(newRoll({ tag: '  ADV  ' }).tag, 'ADV');
  const long = 'abcdefghij'.repeat(5);
  assert.equal(newRoll({ tag: long }).tag, long.slice(0, 20));
  assert.equal(newRoll({ tag: long }).tag.length, 20);
  assert.equal(newRoll({ tag: 5 }).tag, '');
  assert.equal(newRoll({ tag: null }).tag, '');
  assert.equal(newRoll({}).tag, '');
});

test('newRoll: numbers, timestamp and id', () => {
  assert.equal(newRoll({ total: 'abc' }).total, 0);
  assert.equal(newRoll({ total: 17 }).total, 17);
  assert.equal(Number.isNaN(Date.parse(newRoll({}).timestamp)), false);
  assert.match(newRoll({})._id, ID_RE);
  assert.equal(newRoll({ avatarUrl: 'data:image/png;base64,AAAA' }).avatarUrl, '');
  assert.equal(newRoll({ playerName: 'p'.repeat(100) }).playerName.length, 80);
});

test('newSession numbers the session and keeps xp finite and non-negative', () => {
  const s = newSession({ summary: 'x', xpAwarded: -5 }, 3);
  assert.equal(s.sessionNumber, 3);
  assert.equal(s.xpAwarded, 0);
  assert.equal(s.summary, 'x');
  assert.match(s._id, ID_RE);
  assert.equal(newSession({ xpAwarded: 'abc' }, 1).xpAwarded, 0);
  assert.equal(newSession({ xpAwarded: 250 }, 1).xpAwarded, 250);
});

test('cleanEditable keeps the whitelist only and validates status', () => {
  assert.deepEqual(cleanEditable({ name: 'N', rollLog: [], status: 'paused' }), { name: 'N', status: 'paused' });
  throwsStatus(() => cleanEditable({ status: 'bogus' }), 400);
  assert.equal(cleanEditable({ notes: 'x'.repeat(250000) }).notes.length, 200000);
});

test('newPlayer stamps an id and join time', () => {
  const p = newPlayer({ playerName: ' Pip ', characterId: 'local-1', characterName: 'Aria' });
  assert.equal(p.playerName, 'Pip');
  assert.equal(p.role, 'player');
  assert.equal(p.characterId, 'local-1');
  assert.match(p._id, ID_RE);
  assert.ok(p.joinedAt);
  throwsStatus(() => newPlayer({ playerName: '' }), 400);
});

test('withId adds an id only when missing', () => {
  assert.match(withId({ a: 1 })._id, ID_RE);
  assert.equal(withId({ _id: 'keep' })._id, 'keep');
});

test('campaignNotFound carries the one code that may clear a link', () => {
  const e = campaignNotFound();
  assert.equal(e.status, 404);
  assert.equal(e.message, 'Campaign not found');
  assert.equal(e.code, 'campaign-not-found');
  assert.equal(new HttpError(400, 'x').code, '');
});
