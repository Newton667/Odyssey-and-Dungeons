// node --test scripts/monsters/convert-srd-monsters.test.mjs
// Small inline fixtures in the 5e-bits shape (SRD content, CC-BY-4.0). No Monster Manual text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  convertMonster, convertEdition, acFromEntries, usageFrom, spellListText,
  serializeMonsters, checkSha256, consistencyWarnings, SOURCE_FIXES,
} from './convert-srd-monsters.mjs';

const dmgType = (index) => ({ index, name: index[0].toUpperCase() + index.slice(1), url: `/api/2014/damage-types/${index}` });

const goblin = () => ({
  index: 'goblin', name: 'Goblin', size: 'Small', type: 'humanoid', subtype: 'goblinoid', alignment: 'neutral evil',
  armor_class: [{ type: 'armor', value: 15, armor: [{ index: 'leather-armor', name: 'Leather Armor' }, { index: 'shield', name: 'Shield' }] }],
  hit_points: 7, hit_dice: '2d6', hit_points_roll: '2d6', speed: { walk: '30 ft.' },
  strength: 8, dexterity: 14, constitution: 10, intelligence: 10, wisdom: 8, charisma: 8,
  proficiencies: [{ value: 6, proficiency: { index: 'skill-stealth', name: 'Skill: Stealth' } }],
  damage_vulnerabilities: [], damage_resistances: [], damage_immunities: [], condition_immunities: [],
  senses: { darkvision: '60 ft.', passive_perception: 9 }, languages: 'Common, Goblin',
  challenge_rating: 0.25, proficiency_bonus: 2, xp: 50,
  special_abilities: [{ name: 'Nimble Escape', desc: 'The goblin can take the Disengage or Hide action as a bonus action on each of its turns.' }],
  actions: [{
    name: 'Scimitar', desc: 'Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 5 (1d6 + 2) slashing damage.',
    attack_bonus: 4, damage: [{ damage_type: dmgType('slashing'), damage_dice: '1d6+2' }],
  }],
});

const opts2014 = { edition: '2014' };
const opts2024 = (initiativeByKey = {}) => ({ edition: '2024', initiativeByKey, baseSpellLevel: (n) => ({ fireball: 3, invisibility: 2, light: 0, 'detect magic': 1 })[n.toLowerCase()] });

test('Goblin converts to the OND schema', () => {
  const m = convertMonster(goblin(), opts2014);
  assert.equal(m.key, 'goblin');
  assert.equal(m.edition, '2014');
  assert.equal(m.source, 'SRD 5.1');
  assert.equal(m.ac, 15);
  assert.equal(m.acNote, 'leather armor, shield');
  assert.equal(m.hp, 7);
  assert.equal(m.hpFormula, '2d6');
  assert.equal(m.cr, 0.25);
  assert.equal(m.xp, 50);
  assert.equal(m.initiative, null);
  assert.equal(m.skills.stealth, 6);
  assert.equal(m.creatureType, 'humanoid');
  assert.equal(m.subtype, 'goblinoid');
  assert.equal(m.speed.walk, 30);
  assert.equal(m.abilities.dex, 14);
  assert.equal(m.passivePerception, 9);
  assert.equal(m.senses.darkvision, 60);
  assert.deepEqual(m.traits.map((t) => t.name), ['Nimble Escape']);
  assert.deepEqual(m.actions[0].damage, [{ dice: '1d6+2', type: 'slashing' }]);
  assert.equal(m.actions[0].attackBonus, 4);
});

test('AC: highest non-conditional entry; spells and conditions become notes', () => {
  const azer = acFromEntries([{ type: 'natural', value: 15 }, { type: 'armor', value: 17, armor: [{ name: 'Shield' }] }], '2014');
  assert.equal(azer.ac, 17);
  assert.equal(azer.acNote, 'natural armor, shield');
  const ankheg = acFromEntries([{ type: 'natural', value: 14 }, { type: 'condition', value: 11, condition: { name: 'Prone' } }], '2014');
  assert.equal(ankheg.ac, 14);
  assert.match(ankheg.acNote, /11 while prone/);
  const archmage = acFromEntries([{ type: 'dex', value: 12 }, { type: 'spell', value: 15, spell: { name: 'Mage Armor' } }], '2014');
  assert.equal(archmage.ac, 12);
  assert.match(archmage.acNote, /15 with mage armor/);
  const desc = acFromEntries([{ type: 'armor', value: 13, desc: 'armor scraps' }], '2014');
  assert.equal(desc.acNote, 'armor scraps');
  assert.deepEqual(acFromEntries([{ value: 19 }], '2024'), { ac: 19, acNote: '' });
});

test('size words are title-cased except "or"', () => {
  assert.equal(convertMonster({ ...goblin(), size: 'Medium or small' }, opts2014).size, 'Medium or Small');
});

test('saving throw and skill proficiencies', () => {
  const m = convertMonster({
    ...goblin(),
    proficiencies: [
      { value: 4, proficiency: { name: 'Saving Throw: DEX' } },
      { value: 5, proficiency: { name: 'Skill: Sleight of Hand' } },
    ],
  }, opts2014);
  assert.equal(m.saves.dex, 4);
  assert.equal(m.skills['sleight of hand'], 5);
});

test('2014 XP that disagrees with the CR table is corrected (via xpMatchesCr)', () => {
  const log = [];
  assert.equal(convertMonster({ ...goblin(), name: 'Dretch', index: 'dretch', challenge_rating: 0.25, xp: 25 }, { ...opts2014, log }).xp, 50);
  assert.equal(convertMonster({ ...goblin(), challenge_rating: 1, xp: 100, proficiency_bonus: 2 }, { ...opts2014, log }).xp, 200);
  assert.equal(log.length, 2);
  assert.match(log[0], /Dretch.*25.*50/);
  // CR 0 accepts 0 or 10 — neither is "corrected".
  assert.equal(convertMonster({ ...goblin(), challenge_rating: 0, xp: 10 }, { ...opts2014, log }).xp, 10);
  assert.equal(convertMonster({ ...goblin(), challenge_rating: 0, xp: 0 }, { ...opts2014, log }).xp, 0);
  assert.equal(log.length, 2);
});

test('2024 keeps the printed XP (Archmage 8,000 at CR 12)', () => {
  const m = convertMonster({ ...goblin(), index: 'archmage', challenge_rating: 12, xp: 8000, proficiency_bonus: 4 }, opts2024({ archmage: 2 }));
  assert.equal(m.xp, 8000);
});

test('initiative: 2024 printed value, forms use their base; 2014 is null', () => {
  const red = { ...goblin(), index: 'adult-red-dragon', name: 'Adult Red Dragon', dexterity: 10 };
  assert.equal(convertMonster(red, opts2024({ 'adult-red-dragon': 12 })).initiative, 12);
  const wolf = { ...goblin(), index: 'werewolf-wolf', name: 'Werewolf, Wolf Form' };
  assert.equal(convertMonster(wolf, opts2024({ werewolf: 3 })).initiative, 3);
  assert.throws(() => convertEdition([{ ...goblin(), index: 'no-such' }], { ...opts2024({}), expectedCount: 1 }), /initiative/i);
  assert.equal(convertMonster(red, opts2014).initiative, null);
});

test('usage: recharge, per day, after a rest', () => {
  assert.deepEqual(usageFrom({ type: 'recharge on roll', dice: '1d6', min_value: 5 }), { kind: 'recharge', min: 5 });
  assert.deepEqual(usageFrom({ type: 'per day', times: 3 }), { kind: 'perDay', times: 3 });
  assert.deepEqual(usageFrom({ type: 'per day', times: 3, times_in_lair: 4 }), { kind: 'perDay', times: 3, timesInLair: 4 });
  assert.deepEqual(usageFrom({ type: 'recharge after rest', rest_types: ['short', 'long'] }), { kind: 'rest', rests: ['short', 'long'] });
  assert.equal(usageFrom(undefined), null);
});

test('a "choose" damage entry is skipped and the text kept', () => {
  const desc = 'Melee Weapon Attack: +9 to hit. Hit: 12 (2d6 + 5) slashing damage plus 3 (1d6) lightning or thunder damage (djinni\'s choice).';
  const m = convertMonster({
    ...goblin(),
    actions: [{
      name: 'Scimitar', desc, attack_bonus: 9,
      damage: [
        { damage_type: dmgType('slashing'), damage_dice: '2d6+5' },
        { choose: 1, type: 'damage', from: { option_set_type: 'options_array', options: [] } },
      ],
    }],
  }, opts2014);
  assert.deepEqual(m.actions[0].damage, [{ dice: '2d6+5', type: 'slashing' }]);
  assert.equal(m.actions[0].desc, desc);
});

test('save DCs become { ability, value, success }', () => {
  const m = convertMonster({
    ...goblin(),
    actions: [{ name: 'Fire Breath', desc: 'x', dc: { dc_type: { index: 'dex', name: 'DEX' }, dc_value: 21, success_type: 'half' }, usage: { type: 'recharge on roll', dice: '1d6', min_value: 5 } }],
  }, opts2014);
  assert.deepEqual(m.actions[0].dc, { ability: 'dex', value: 21, success: 'half' });
  assert.deepEqual(m.actions[0].usage, { kind: 'recharge', min: 5 });
});

test('legendaryUses: 3 for 2014 legendary creatures, null otherwise and for 2024', () => {
  const leg = [{ name: 'Detect', desc: 'The dragon makes a Wisdom (Perception) check.' }];
  assert.equal(convertMonster({ ...goblin(), legendary_actions: leg }, opts2014).legendaryUses, 3);
  assert.equal(convertMonster(goblin(), opts2014).legendaryUses, null);
  assert.equal(convertMonster({ ...goblin(), legendary_actions: leg }, opts2024({ goblin: 2 })).legendaryUses, null);
  assert.equal(convertMonster({ ...goblin(), legendary_actions: leg }, opts2014).legendaryActions[0].name, 'Detect');
});

test('2024 spell lists are written out, with "(level N version)" for upcast spells', () => {
  const spell = (name, level, usage) => ({ index: name.toLowerCase().replace(/ /g, '-'), name, level, usage });
  const mage = {
    ...goblin(), index: 'mage', name: 'Mage',
    actions: [{
      name: 'Spellcasting',
      desc: 'The mage casts one of the following spells, using Intelligence as the spellcasting ability (spell save DC 14):',
      spellcasting: {
        ability: { index: 'int' }, dc: 14,
        spells: [
          spell('Detect Magic', 1, { type: 'at will' }),
          spell('Light', 0, { type: 'at will' }),
          spell('Fireball', 4, { type: 'per day', times: 2 }),
          spell('Invisibility', 2, { type: 'per day', times: 2 }),
        ],
      },
    }],
  };
  const m = convertMonster(mage, opts2024({ mage: 2 }));
  const desc = m.actions[0].desc;
  assert.match(desc, /\nAt Will: Detect Magic, Light(\n|$)/);
  assert.ok(desc.includes('2/Day Each: Fireball (level 4 version), Invisibility'), desc);
  assert.deepEqual(spellListText(mage.actions[0].spellcasting.spells, opts2024().baseSpellLevel), [
    'At Will: Detect Magic, Light',
    '2/Day Each: Fireball (level 4 version), Invisibility',
  ]);
  // A desc that already names its spells is left alone.
  const named = { ...mage, actions: [{ name: 'Blink', desc: 'The mage casts Invisibility.', spellcasting: { spells: [spell('Invisibility', 2)] } }] };
  assert.equal(convertMonster(named, opts2024({ mage: 2 })).actions[0].desc, 'The mage casts Invisibility.');
});

test('serializeMonsters: one record per line, sorted by name', () => {
  const out = serializeMonsters([{ name: 'b' }, { name: 'A' }]);
  assert.ok(out.startsWith('[\n'));
  assert.ok(out.endsWith('\n]\n'));
  const lines = out.split('\n');
  assert.deepEqual(lines, ['[', '{"name":"A"},', '{"name":"b"}', ']', '']);
});

test('convertEdition checks the count and validates every record', () => {
  const ok = convertEdition([goblin()], { ...opts2014, expectedCount: 1 });
  assert.equal(ok.monsters.length, 1);
  assert.throws(() => convertEdition([goblin()], { ...opts2014, expectedCount: 2 }), /count/i);
  const broken = { ...goblin(), armor_class: [{ type: 'natural', value: 0 }] };
  assert.throws(() => convertEdition([broken], { ...opts2014, expectedCount: 1 }), /Goblin/);
});

test('checkSha256 refuses a mismatching download', () => {
  const text = 'hello';
  const good = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824';
  assert.doesNotThrow(() => checkSha256(text, good));
  assert.throws(() => checkSha256(text + '!', good), /sha256/i);
});

test('SOURCE_FIXES: pinned corrections are applied and logged', () => {
  const log = [];
  const bear = convertMonster({ ...goblin(), index: 'black-bear', name: 'Black Bear', proficiencies: [] }, { ...opts2014, log });
  assert.equal(bear.skills.perception, 3);
  const spider = convertMonster({ ...goblin(), index: 'spider', name: 'Spider', senses: { passive_perception: 12 } }, { ...opts2014, log });
  assert.equal(spider.passivePerception, 10);
  assert.ok(log.some((l) => l.startsWith('Skills corrected: Black Bear')));
  assert.ok(log.some((l) => l.startsWith('Passive Perception corrected: Spider')));
  assert.deepEqual(Object.keys(SOURCE_FIXES).sort(), ['2014', '2024']);
});

test('consistencyWarnings: passive Perception and saves', () => {
  const m = { abilities: { wis: 12, int: 6, dex: 10 }, skills: {}, passivePerception: 11, saves: { dex: 3 }, pb: 3 };
  assert.deepEqual(consistencyWarnings(m), []);
  assert.deepEqual(consistencyWarnings({ ...m, passivePerception: 13 }), ['passive Perception 13 is not 10 + 1']);
  assert.deepEqual(consistencyWarnings({ ...m, skills: { perception: 3 }, passivePerception: 13 }), []);
  assert.deepEqual(consistencyWarnings({ ...m, saves: { dex: 3, int: 2 } }), ['INT save 2 is not mod + PB (1)']);
});

