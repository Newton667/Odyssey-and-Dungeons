// Unit test for server/initiative.js. Node's built-in runner, no extra deps:
//   node --test server/initiative.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  cleanInitiative, cleanBonus, cleanName, sortCombatants, advanceTurn, turnAfterRemoval,
  playerCombatants, npcNames, encounterView, cleanHp, cleanAc, cleanMonsterRef,
} = require('./initiative.js');

const c = (id, initiative, bonus = 0, order = 0, extra = {}) => ({ _id: id, name: id, kind: 'npc', initiative, bonus, order, ...extra });

test('cleanInitiative: numbers and numeric text are kept, blanks and junk become null', () => {
  assert.equal(cleanInitiative(17), 17);
  assert.equal(cleanInitiative('12'), 12);
  assert.equal(cleanInitiative(0), 0);
  assert.equal(cleanInitiative(-3), -3);
  assert.equal(cleanInitiative(14.7), 14);
  assert.equal(cleanInitiative(''), null);
  assert.equal(cleanInitiative(null), null);
  assert.equal(cleanInitiative(undefined), null);
  assert.equal(cleanInitiative('abc'), null);
  assert.equal(cleanInitiative(NaN), null);
  assert.equal(cleanInitiative(5000), 999);
  assert.equal(cleanInitiative(-5000), -99);
});

test('cleanBonus defaults to 0 and is clamped; cleanName trims and caps', () => {
  assert.equal(cleanBonus('3'), 3);
  assert.equal(cleanBonus(undefined), 0);
  assert.equal(cleanBonus('x'), 0);
  assert.equal(cleanBonus(500), 99);
  assert.equal(cleanName('  Goblin  '), 'Goblin');
  assert.equal(cleanName(42), '');
  assert.equal(cleanName('x'.repeat(200)).length, 60);
});

test('sortCombatants: highest first, not-yet-rolled last, ties by bonus then by order added', () => {
  const list = [c('a', 12, 1, 0), c('b', null, 5, 1), c('c', 18, 0, 2), c('d', 12, 3, 3), c('e', 12, 3, 4), c('f', null, 0, 5)];
  assert.deepEqual(sortCombatants(list).map(x => x._id), ['c', 'd', 'e', 'a', 'b', 'f']);
  // input is not mutated
  assert.deepEqual(list.map(x => x._id), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(sortCombatants(null), []);
});

test('sortCombatants / encounterView: junk entries are dropped instead of throwing', () => {
  assert.deepEqual(sortCombatants([null, c('a', 3), undefined, 'x', c('b', 9)]).map(x => x._id), ['b', 'a']);
  assert.equal(encounterView({ active: true, round: 1, currentId: 'a', combatants: [null, c('a', 3)] }).combatants.length, 1);
  assert.deepEqual(advanceTurn({ round: 1, currentId: 'a', combatants: [null, c('a', 3), c('b', 9)] }, 1), { currentId: 'b', round: 2 });
});

test('sortCombatants: an initiative of 0 is a real roll, ahead of unrolled', () => {
  assert.deepEqual(sortCombatants([c('a', null), c('b', 0), c('c', -2)]).map(x => x._id), ['b', 'c', 'a']);
});

test('advanceTurn: first call starts round 1 at the top of the order', () => {
  const enc = { round: 0, currentId: '', combatants: [c('a', 5), c('b', 15)] };
  assert.deepEqual(advanceTurn(enc, 1), { currentId: 'b', round: 1 });
});

test('advanceTurn: forward wraps to the top and counts a new round', () => {
  const list = [c('a', 5), c('b', 15), c('m', 10)];
  assert.deepEqual(advanceTurn({ round: 1, currentId: 'b', combatants: list }, 1), { currentId: 'm', round: 1 });
  assert.deepEqual(advanceTurn({ round: 1, currentId: 'a', combatants: list }, 1), { currentId: 'b', round: 2 });
});

test('advanceTurn: backward wraps to the bottom of the previous round, never before round 1', () => {
  const list = [c('a', 5), c('b', 15), c('m', 10)];
  assert.deepEqual(advanceTurn({ round: 2, currentId: 'm', combatants: list }, -1), { currentId: 'b', round: 2 });
  assert.deepEqual(advanceTurn({ round: 2, currentId: 'b', combatants: list }, -1), { currentId: 'a', round: 1 });
  assert.deepEqual(advanceTurn({ round: 1, currentId: 'b', combatants: list }, -1), { currentId: 'b', round: 1 });
});

test('advanceTurn: nobody in the fight, or a current id that no longer exists', () => {
  assert.deepEqual(advanceTurn({ round: 3, currentId: 'x', combatants: [] }, 1), { currentId: '', round: 3 });
  // unknown current → restart from the top without counting a round
  assert.deepEqual(advanceTurn({ round: 3, currentId: 'gone', combatants: [c('a', 5), c('b', 15)] }, 1), { currentId: 'b', round: 3 });
});

test('advanceTurn compares ids as strings (ObjectId-like values)', () => {
  const oid = (s) => ({ toString: () => s });
  const list = [{ _id: oid('a'), initiative: 5, bonus: 0, order: 0 }, { _id: oid('b'), initiative: 15, bonus: 0, order: 1 }];
  assert.deepEqual(advanceTurn({ round: 1, currentId: 'b', combatants: list }, 1), { currentId: 'a', round: 1 });
});

test('turnAfterRemoval: removing someone else changes nothing', () => {
  const enc = { round: 2, currentId: 'b', combatants: [c('a', 5), c('b', 15), c('m', 10)] };
  assert.deepEqual(turnAfterRemoval(enc, 'm'), { currentId: 'b', round: 2 });
});

test('turnAfterRemoval: removing whoever is up passes the turn on', () => {
  const list = [c('a', 5), c('b', 15), c('m', 10)];
  assert.deepEqual(turnAfterRemoval({ round: 2, currentId: 'b', combatants: list }, 'b'), { currentId: 'm', round: 2 });
  // last in the order → top of the next round
  assert.deepEqual(turnAfterRemoval({ round: 2, currentId: 'a', combatants: list }, 'a'), { currentId: 'b', round: 3 });
  // the only combatant
  assert.deepEqual(turnAfterRemoval({ round: 2, currentId: 'a', combatants: [c('a', 5)] }, 'a'), { currentId: '', round: 2 });
  // before the first turn nothing is "up"
  assert.deepEqual(turnAfterRemoval({ round: 0, currentId: '', combatants: list }, 'a'), { currentId: '', round: 0 });
});

test('playerCombatants: one per member with a character (a DM without one is skipped), bonus from the shared sheet', () => {
  const players = [
    { playerName: 'Dana', role: 'dm', characterName: '' },
    { playerName: 'Ann', role: 'player', characterName: 'Aria' },
    { playerName: 'Bob', role: 'player', characterName: '' },
    { playerName: 'Cy', role: 'player', characterName: 'Cinder' },
    { playerName: 'Dm2', role: 'dm', characterName: 'Dmpc' },
  ];
  const sheets = [{ playerName: 'Ann', summary: { initiativeBonus: 3 } }, { playerName: 'Cy', summary: {} }];
  assert.deepEqual(playerCombatants(players, sheets), [
    { name: 'Aria', kind: 'player', playerName: 'Ann', initiative: null, bonus: 3, order: 0 },
    { name: 'Cinder', kind: 'player', playerName: 'Cy', initiative: null, bonus: 0, order: 1 },
    { name: 'Dmpc', kind: 'player', playerName: 'Dm2', initiative: null, bonus: 0, order: 2 },
  ]);
  assert.deepEqual(playerCombatants(undefined, undefined), []);
});

test('npcNames: one keeps its name, several are numbered, numbers continue past existing ones', () => {
  assert.deepEqual(npcNames('Ogre', 1, []), ['Ogre']);
  assert.deepEqual(npcNames('Goblin', 3, []), ['Goblin 1', 'Goblin 2', 'Goblin 3']);
  assert.deepEqual(npcNames('Goblin', 2, ['Goblin 1', 'Goblin 2', 'Aria']), ['Goblin 3', 'Goblin 4']);
  // a second lone Ogre must not share a name with the first
  assert.deepEqual(npcNames('Ogre', 1, ['Ogre']), ['Ogre 2']);
  assert.deepEqual(npcNames('Ogre', 1, ['Ogre', 'Ogre 2']), ['Ogre 3']);
  // count is clamped
  assert.equal(npcNames('Rat', 500, []).length, 20);
  assert.deepEqual(npcNames('Rat', 0, []), ['Rat']);
});

test('encounterView: sorted, plain, ids as strings; inactive or missing → empty', () => {
  const oid = (s) => ({ toString: () => s });
  const view = encounterView({
    active: true, round: 2, currentId: 'b',
    combatants: [
      { _id: oid('a'), name: 'A', kind: 'player', playerName: 'Ann', initiative: 5, bonus: 1, order: 0 },
      { _id: oid('b'), name: 'B', kind: 'npc', playerName: '', initiative: 15, bonus: 0, order: 1 },
    ],
  });
  assert.deepEqual(view, {
    active: true, round: 2, currentId: 'b',
    combatants: [
      { _id: 'b', name: 'B', kind: 'npc', playerName: '', initiative: 15, bonus: 0 },
      { _id: 'a', name: 'A', kind: 'player', playerName: 'Ann', initiative: 5, bonus: 1 },
    ],
  });
  assert.deepEqual(encounterView(undefined), { active: false, round: 0, currentId: '', combatants: [] });
  assert.deepEqual(encounterView({ active: false, round: 4, currentId: 'x', combatants: [c('a', 1)] }), { active: false, round: 0, currentId: '', combatants: [] });
});

test('cleanHp: blank/boolean/junk → null; whole number clamped to 0..9999', () => {
  for (const v of ['', null, undefined, true, NaN, 'abc']) assert.equal(cleanHp(v), null, String(v));
  assert.equal(cleanHp(0), 0);
  assert.equal(cleanHp('12'), 12);
  assert.equal(cleanHp(12.9), 12);
  assert.equal(cleanHp(-5), 0);
  assert.equal(cleanHp(9999), 9999);
  assert.equal(cleanHp(12000), 9999);
});

test('cleanAc: whole number clamped to 0..99', () => {
  assert.equal(cleanAc(''), null);
  assert.equal(cleanAc(0), 0);
  assert.equal(cleanAc(15.7), 15);
  assert.equal(cleanAc(99), 99);
  assert.equal(cleanAc(100), 99);
  assert.equal(cleanAc(-1), 0);
});

test('cleanMonsterRef: a pointer { edition, key } and nothing else', () => {
  assert.deepEqual(cleanMonsterRef({ edition: '2024', key: 'goblin-warrior', extra: 1 }), { edition: '2024', key: 'goblin-warrior' });
  assert.deepEqual(cleanMonsterRef({ edition: 'homebrew', key: '  hb-1  ' }), { edition: 'homebrew', key: 'hb-1' });
  assert.deepEqual(cleanMonsterRef({ edition: '2014', key: 'k'.repeat(80) }), { edition: '2014', key: 'k'.repeat(80) });
  assert.equal(cleanMonsterRef({ edition: '2014', key: 'k'.repeat(81) }), null);
  assert.equal(cleanMonsterRef({ edition: '2014', key: '   ' }), null);
  assert.equal(cleanMonsterRef({ edition: 'mm', key: 'x' }), null);
  assert.equal(cleanMonsterRef(null), null);
  assert.equal(cleanMonsterRef('goblin'), null);
});

test('cleanMonsterRef: a local Monster Manual import is referenced as mm2014 (key only)', () => {
  assert.deepEqual(cleanMonsterRef({ edition: 'mm2014', key: 'mm2014-x' }), { edition: 'mm2014', key: 'mm2014-x' });
});

test('encounterView: hp/maxHp/ac/monsterRef only when set (0 counts as set)', () => {
  const view = encounterView({
    active: true, round: 1, currentId: '',
    combatants: [
      c('a', 10),
      c('b', 9, 0, 1, { hp: 0 }),
      c('d', 8, 0, 2, { hp: 7, ac: 15, maxHp: 7, monsterRef: { edition: '2014', key: 'goblin' } }),
    ],
  });
  const [a, b, d] = view.combatants;
  assert.equal('hp' in a, false);
  assert.equal('ac' in a, false);
  assert.equal('monsterRef' in a, false);
  assert.equal(b.hp, 0);
  assert.deepEqual({ hp: d.hp, maxHp: d.maxHp, ac: d.ac, monsterRef: d.monsterRef }, { hp: 7, maxHp: 7, ac: 15, monsterRef: { edition: '2014', key: 'goblin' } });
});
