import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  CR_VALUES, crLabel, parseCr, XP_BY_CR, xpMatchesCr,
  hpAverage, initiativeModifier, usageLabel,
  normalizeMonster, validateMonster, canShareMonster,
  filterMonsters, sortMonsters,
  SRD_ATTRIBUTION, MONSTER_CHANGES_NOTE,
  getMonsterEditionPref, setMonsterEditionPref,
  formatModifier, formatInitiative, formatAbility, monstersForEdition,
  parseBonusList, formatBonusList, parseList, emptyMonsterForm, monsterToForm, formToMonster,
  customizeMonster, duplicateMonsterRecord, openEditor,
} from './monsters.js';
import { loadMonsters } from '../data/localDataService';
import { upsertHomebrewRecord, pruneToType } from './homebrew';

// The monster schema module is shared by the Monsters page, homebrew, the SRD
// converter and the plain-Node inbox check, so it must stay import-free.

const goblin = () => ({
  key: 'goblin', name: 'Goblin', edition: '2014', source: 'SRD 5.1',
  size: 'Small', creatureType: 'humanoid', subtype: 'goblinoid', alignment: 'neutral evil',
  ac: 15, acNote: 'leather armor, shield', hp: 7, hpFormula: '2d6',
  speed: { walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0, hover: false },
  abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 },
  initiative: null, saves: {}, skills: { stealth: 6 },
  vulnerabilities: [], resistances: [], immunities: [], conditionImmunities: [],
  senses: { darkvision: 60, blindsight: 0, tremorsense: 0, truesight: 0 },
  passivePerception: 9, languages: 'Common, Goblin',
  cr: 0.25, xp: 50, xpInLair: null, pb: 2,
  traits: [{ name: 'Nimble Escape', desc: 'The goblin can take the Disengage or Hide action as a bonus action on each of its turns.' }],
  actions: [{ name: 'Scimitar', desc: 'Melee Weapon Attack: +4 to hit.', attackBonus: 4, damage: [{ dice: '1d6+2', type: 'slashing' }] }],
  bonusActions: [], reactions: [], legendaryActions: [], legendaryUses: null,
  description: '', gear: '', forms: [],
});

describe('CR tables', () => {
  it('lists every CR from 0 to 30 with the fractions', () => {
    expect(CR_VALUES).toHaveLength(34);
    expect(CR_VALUES[0]).toBe(0);
    expect(CR_VALUES[1]).toBe(0.125);
    expect(CR_VALUES.at(-1)).toBe(30);
  });

  it('labels fractional CRs as fractions', () => {
    expect(crLabel(0)).toBe('0');
    expect(crLabel(0.125)).toBe('1/8');
    expect(crLabel(0.25)).toBe('1/4');
    expect(crLabel(0.5)).toBe('1/2');
    expect(crLabel(1)).toBe('1');
    expect(crLabel(30)).toBe('30');
  });

  it('parses fraction and whole-number CR text', () => {
    expect(parseCr('1/8')).toBe(0.125);
    expect(parseCr('1/2')).toBe(0.5);
    expect(parseCr('17')).toBe(17);
    expect(CR_VALUES.includes(parseCr('7/3'))).toBe(false);
  });

  it('maps CR to XP at the table boundaries', () => {
    expect(XP_BY_CR[0.125]).toBe(25);
    expect(XP_BY_CR[0.25]).toBe(50);
    expect(XP_BY_CR[1]).toBe(200);
    expect(XP_BY_CR[5]).toBe(1800);
    expect(XP_BY_CR[11]).toBe(7200);
    expect(XP_BY_CR[12]).toBe(8400);
    expect(XP_BY_CR[17]).toBe(18000);
    expect(XP_BY_CR[20]).toBe(25000);
    expect(XP_BY_CR[30]).toBe(155000);
  });

  it('xpMatchesCr accepts the table value, and 0 or 10 for CR 0', () => {
    expect(xpMatchesCr(0.25, 50)).toBe(true);
    expect(xpMatchesCr(0.25, 25)).toBe(false);
    expect(xpMatchesCr(0, 0)).toBe(true);
    expect(xpMatchesCr(0, 10)).toBe(true);
    expect(xpMatchesCr(0, 25)).toBe(false);
    expect(xpMatchesCr(12, 8000)).toBe(false);
  });
});

describe('hpAverage', () => {
  it('is floor(N*(M+1)/2) + K', () => {
    expect(hpAverage('2d6')).toBe(7);
    expect(hpAverage('7d10+21')).toBe(59);
    expect(hpAverage('19d12 + 133')).toBe(256);
    expect(hpAverage('d8')).toBe(4);
    expect(hpAverage('3d6-1')).toBe(9);
  });

  it('returns null for text that is not a dice formula', () => {
    expect(hpAverage('abc')).toBeNull();
    expect(hpAverage('')).toBeNull();
  });
});

describe('initiativeModifier', () => {
  it('uses the printed modifier when present (0 is a real value)', () => {
    expect(initiativeModifier({ abilities: { dex: 14 }, initiative: null })).toBe(2);
    expect(initiativeModifier({ abilities: { dex: 14 }, initiative: 12 })).toBe(12);
    expect(initiativeModifier({ abilities: { dex: 14 }, initiative: 0 })).toBe(0);
  });

  it('falls back to the DEX modifier, rounding down', () => {
    const dex = (d) => initiativeModifier({ abilities: { dex: d }, initiative: null });
    expect(dex(8)).toBe(-1);
    expect(dex(9)).toBe(-1);
    expect(dex(10)).toBe(0);
    expect(dex(11)).toBe(0);
    expect(dex(1)).toBe(-5);
    expect(dex(30)).toBe(10);
  });
});

describe('usageLabel', () => {
  it('formats recharge, per-day and rest usage', () => {
    expect(usageLabel({ kind: 'recharge', min: 5 })).toBe('Recharge 5–6');
    expect(usageLabel({ kind: 'recharge', min: 6 })).toBe('Recharge 6');
    expect(usageLabel({ kind: 'perDay', times: 3 })).toBe('3/Day');
    expect(usageLabel({ kind: 'rest', rests: ['short', 'long'] })).toBe('Recharges after a Short or Long Rest');
  });

  it('adds the lair count when a per-day use has one (SRD 5.2)', () => {
    expect(usageLabel({ kind: 'perDay', times: 3, timesInLair: 4 })).toBe('3/Day, or 4/Day in Lair');
    expect(normalizeMonster({ name: 'X', traits: [{ name: 'LR', desc: '', usage: { kind: 'perDay', times: 3, timesInLair: 4 } }] }).traits[0].usage)
      .toEqual({ kind: 'perDay', times: 3, timesInLair: 4 });
  });
});

describe('normalizeMonster', () => {
  it('returns null without a name, and never throws', () => {
    expect(normalizeMonster(null)).toBeNull();
    expect(normalizeMonster('x')).toBeNull();
    expect(normalizeMonster({})).toBeNull();
    expect(normalizeMonster({ name: '   ' })).toBeNull();
  });

  it('defaults a missing or unknown edition to "" (shown under both)', () => {
    expect(normalizeMonster({ name: 'X' }).edition).toBe('');
    expect(normalizeMonster({ name: 'X', edition: '1999' }).edition).toBe('');
    expect(normalizeMonster({ name: 'X', edition: '2024' }).edition).toBe('2024');
  });

  it('coerces numbers with Number.isNaN checks, keeping 0', () => {
    expect(normalizeMonster({ name: 'X', hp: 0 }).hp).toBe(0);
    expect(normalizeMonster({ name: 'X', ac: '15' }).ac).toBe(15);
  });

  it('fills missing arrays and objects', () => {
    const m = normalizeMonster({ name: 'X', actions: 'junk' });
    expect(m.actions).toEqual([]);
    expect(m.traits).toEqual([]);
    expect(m.reactions).toEqual([]);
    expect(m.legendaryActions).toEqual([]);
    expect(m.forms).toEqual([]);
    expect(typeof m.abilities).toBe('object');
    expect(typeof m.speed).toBe('object');
  });

  it('turns a string feature into { name, desc } with the string as the name', () => {
    expect(normalizeMonster({ name: 'X', actions: ['Bite'] }).actions).toEqual([{ name: 'Bite', desc: '' }]);
  });

  it('keeps the optional local-import and origin fields', () => {
    const m = normalizeMonster({ name: 'X', page: 12, parseWarnings: ['w'], duplicateOfSrd: 'goblin', origin: 'mm2014-local' });
    expect(m.page).toBe(12);
    expect(m.parseWarnings).toEqual(['w']);
    expect(m.duplicateOfSrd).toBe('goblin');
    expect(m.origin).toBe('mm2014-local');
  });
});

describe('validateMonster', () => {
  it('accepts a valid Goblin', () => {
    const r = validateMonster(goblin());
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it('blocks out-of-range or malformed values', () => {
    const bad = [
      { ac: 0 }, { ac: 31 }, { hp: '' }, { hp: 0 }, { hp: 10000 },
      { abilities: { ...goblin().abilities, str: 0 } },
      { abilities: { ...goblin().abilities, dex: 31 } },
      { cr: 0.3 }, { hpFormula: 'abc' },
      { initiative: 31 }, { initiative: -11 }, { initiative: 1.5 },
      { actions: [{ name: '', desc: 'x' }] },
    ];
    for (const patch of bad) {
      const r = validateMonster({ ...goblin(), ...patch });
      expect(r.ok, JSON.stringify(patch)).toBe(false);
      expect(r.errors.length, JSON.stringify(patch)).toBeGreaterThan(0);
    }
  });

  it('accepts the edges of each range', () => {
    const good = [
      { ac: 1 }, { ac: 30 }, { hp: 1, hpFormula: '' }, { hp: 9999, hpFormula: '' },
      { initiative: -10 }, { initiative: null }, { hpFormula: '' }, { hp: 4, hpFormula: 'd8' },
    ];
    for (const patch of good) {
      expect(validateMonster({ ...goblin(), ...patch }).ok, JSON.stringify(patch)).toBe(true);
    }
  });

  it('only warns on a CR/XP mismatch, an HP average mismatch or no actions', () => {
    for (const patch of [{ cr: 0.25, xp: 25 }, { hp: 8, hpFormula: '2d6' }, { actions: [] }]) {
      const r = validateMonster({ ...goblin(), ...patch });
      expect(r.ok, JSON.stringify(patch)).toBe(true);
      expect(r.warnings.length, JSON.stringify(patch)).toBeGreaterThan(0);
    }
  });
});

describe('canShareMonster', () => {
  it('refuses records made from the local Monster Manual import', () => {
    expect(canShareMonster({ origin: 'mm2014-local' })).toBe(false);
    expect(canShareMonster({})).toBe(true);
    expect(canShareMonster({ origin: 'something-else' })).toBe(true);
  });
});

describe('filterMonsters', () => {
  const list = [
    { name: 'Goblin', cr: 0.25, size: 'Small', creatureType: 'humanoid', source: 'SRD 5.1' },
    { name: 'Mr. Dot', cr: 1, size: 'Medium or Small', creatureType: 'humanoid', source: 'Homebrew' },
    { name: 'Ogre', cr: 2, size: 'Large', creatureType: 'giant', source: 'SRD 5.1' },
    { name: 'Wolf', cr: 0.5, size: 'Medium', creatureType: 'beast', source: 'SRD 5.1' },
    { name: 'Troll', cr: 5, size: 'Large', creatureType: 'giant', source: 'SRD 5.1' },
    { name: 'Hydra', cr: 6, size: 'Huge', creatureType: 'monstrosity', source: 'SRD 5.1' },
  ];
  const names = (r) => r.map((m) => m.name);

  it('matches search text literally (regex characters never throw)', () => {
    for (const search of ['+', '(', '.', '[', '\\']) {
      expect(() => filterMonsters(list, { search })).not.toThrow();
    }
    expect(names(filterMonsters(list, { search: '.' }))).toEqual(['Mr. Dot']);
  });

  it('is case-insensitive', () => {
    expect(names(filterMonsters(list, { search: 'GOB' }))).toEqual(['Goblin']);
  });

  it('keeps CR bounds inclusive', () => {
    expect(names(filterMonsters(list, { crMin: 1, crMax: 5 }))).toEqual(['Mr. Dot', 'Ogre', 'Troll']);
  });

  it('matches a size inside "Medium or Small"', () => {
    expect(names(filterMonsters(list, { size: 'Small' }))).toEqual(['Goblin', 'Mr. Dot']);
  });

  it('filters by creature type and source', () => {
    expect(names(filterMonsters(list, { creatureType: 'humanoid' }))).toEqual(['Goblin', 'Mr. Dot']);
    expect(names(filterMonsters(list, { source: 'Homebrew' }))).toEqual(['Mr. Dot']);
  });
});

describe('sortMonsters', () => {
  it('returns a new array and leaves the input order alone', () => {
    const list = [{ name: 'b', cr: 2 }, { name: 'A', cr: 0.5 }, { name: 'c', cr: 1 }];
    const sorted = sortMonsters(list, 'name');
    expect(sorted).not.toBe(list);
    expect(list.map((m) => m.name)).toEqual(['b', 'A', 'c']);
    expect(sorted.map((m) => m.name)).toEqual(['A', 'b', 'c']);
    expect(sortMonsters(list, 'cr').map((m) => m.cr)).toEqual([0.5, 1, 2]);
  });
});

describe('attribution', () => {
  it('pins the SRD statements verbatim', () => {
    expect(SRD_ATTRIBUTION['2014']).toBe('This work includes material taken from the System Reference Document 5.1 (“SRD 5.1”) by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.');
    expect(SRD_ATTRIBUTION['2024']).toBe('This work includes material from the System Reference Document 5.2 (“SRD 5.2”) by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.');
    expect(MONSTER_CHANGES_NOTE).toBe("Stat blocks were converted into OND's data format by OND; the wording is unchanged apart from formatting, and 2024 spell lists are written out from the source's structured data.");
  });
});

describe('monster edition preference', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('defaults to 2014 and never throws without localStorage', () => {
    expect(getMonsterEditionPref()).toBe('2014');
    expect(() => setMonsterEditionPref('2024')).not.toThrow();
  });

  it('stores the choice under ond-monster-edition', () => {
    let store = {};
    vi.stubGlobal('localStorage', {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    });
    setMonsterEditionPref('2024');
    expect(getMonsterEditionPref()).toBe('2024');
    expect(store['ond-monster-edition']).toBe('2024');
  });
});

describe('stat block formatting', () => {
  it('formatModifier signs every value', () => {
    expect(formatModifier(2)).toBe('+2');
    expect(formatModifier(0)).toBe('+0');
    expect(formatModifier(-1)).toBe('-1');
  });

  it('formatInitiative: 2014 shows only the modifier (the 2014 books print no Initiative line)', () => {
    expect(formatInitiative({ edition: '2014', abilities: { dex: 14 }, initiative: null })).toBe('+2');
    expect(formatInitiative({ edition: '2014', abilities: { dex: 8 }, initiative: null })).toBe('-1');
  });

  it('formatInitiative shows the modifier and the static score (10 + mod)', () => {
    expect(formatInitiative({ abilities: { dex: 14 }, initiative: null })).toBe('+2 (12)');
    expect(formatInitiative({ edition: '2024', abilities: { dex: 10 }, initiative: 12 })).toBe('+12 (22)');
    expect(formatInitiative({ abilities: { dex: 10 }, initiative: 12 })).toBe('+12 (22)');
    expect(formatInitiative({ abilities: { dex: 9 }, initiative: 7 })).toBe('+7 (17)');
    expect(formatInitiative({ abilities: { dex: 8 }, initiative: null })).toBe('-1 (9)');
  });

  it('formatAbility shows the score and its modifier', () => {
    expect(formatAbility(14)).toBe('14 (+2)');
    expect(formatAbility(10)).toBe('10 (+0)');
    expect(formatAbility(8)).toBe('8 (-1)');
  });
});

describe('monstersForEdition — the Monsters page merge', () => {
  const srd = [{ name: 'Goblin', edition: '2014' }];
  const homebrew = [
    { name: 'Both', edition: '' },
    { name: 'Old', edition: '2014' },
    { name: 'New', edition: '2024' },
  ];

  it('keeps homebrew for both editions plus the matching one', () => {
    expect(monstersForEdition(srd, homebrew, '2014').map((m) => m.name)).toEqual(['Goblin', 'Both', 'Old']);
    expect(monstersForEdition([], homebrew, '2024').map((m) => m.name)).toEqual(['Both', 'New']);
  });

  it('returns a new array and never mutates the SRD list', () => {
    const out = monstersForEdition(srd, homebrew, '2014');
    expect(out).not.toBe(srd);
    expect(srd).toHaveLength(1);
  });
});

// ── Homebrew monster form helpers (Increment 5) ─────────────────────────────

const deepFreeze = (o) => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
};

describe('parseBonusList / formatBonusList / parseList', () => {
  it('reads "Name +N" lists into lower-case keys, keeping 0 and negatives', () => {
    expect(parseBonusList('Perception +4, Stealth +6')).toEqual({ perception: 4, stealth: 6 });
    expect(parseBonusList('Stealth -1')).toEqual({ stealth: -1 });
    expect(parseBonusList('Stealth +0')).toEqual({ stealth: 0 });
    expect(parseBonusList('')).toEqual({});
    expect(parseBonusList('Sleight of Hand +5')).toEqual({ 'sleight of hand': 5 });
    expect(parseBonusList('Dex +4, Wis +2')).toEqual({ dex: 4, wis: 2 });
  });

  it('formatBonusList round-trips', () => {
    const input = { perception: 4, stealth: -1 };
    expect(parseBonusList(formatBonusList(input))).toEqual(input);
  });

  it('parseList splits on commas and trims', () => {
    expect(parseList('fire, cold ,  poison')).toEqual(['fire', 'cold', 'poison']);
    expect(parseList('')).toEqual([]);
  });
});

describe('monster form round trip', () => {
  it('keeps the SRD Goblin through monsterToForm → formToMonster', async () => {
    const goblinSrd = (await loadMonsters('2014')).find((m) => m.key === 'goblin');
    const back = formToMonster(monsterToForm(goblinSrd));
    for (const k of ['name', 'ac', 'hp', 'hpFormula', 'cr', 'edition']) expect(back[k], k).toEqual(goblinSrd[k]);
    expect(back.abilities).toEqual(goblinSrd.abilities);
    expect(back.skills).toEqual(goblinSrd.skills);
    expect(back.actions.map((a) => a.name)).toEqual(goblinSrd.actions.map((a) => a.name));
    expect(back.actions[0].damage).toEqual(goblinSrd.actions[0].damage);
  });

  it('an empty form does not validate (no name)', () => {
    expect(validateMonster(formToMonster(emptyMonsterForm())).ok).toBe(false);
  });

  it('carries origin over from the record being edited', () => {
    const x = { ...goblin(), origin: 'mm2014-local' };
    expect(formToMonster(monsterToForm(x), x).origin).toBe('mm2014-local');
    expect('origin' in formToMonster(monsterToForm(goblin()), goblin())).toBe(false);
  });

  it('the save path (prune + upsert) keeps origin, so the record stays unshareable', () => {
    const raw = { ...goblin(), _id: 'hb-7', type: 'monster', origin: 'mm2014-local' };
    const list = upsertHomebrewRecord([raw], pruneToType({ ...formToMonster(monsterToForm(raw), raw), type: 'monster' }), raw._id);
    const saved = list.find((r) => r._id === 'hb-7');
    expect(saved.origin).toBe('mm2014-local');
    expect(canShareMonster(saved)).toBe(false);
  });
});

describe('customizeMonster', () => {
  it('deep-copies an SRD monster into a homebrew draft', () => {
    const src = deepFreeze(goblin());
    const c = customizeMonster(src);
    expect(c).toMatchObject({ name: 'Goblin (custom)', source: 'Homebrew', edition: '2014' });
    expect('key' in c).toBe(false);
    expect('origin' in c).toBe(false);
    c.actions[0].name = 'Changed';
    expect(src.actions[0].name).toBe('Scimitar');
  });

  it('marks a copy of a local Monster Manual entry and drops the import-only fields', () => {
    const c = customizeMonster({ ...goblin(), source: 'MM 2014 (local)', page: 1, parseWarnings: ['w'], duplicateOfSrd: '' });
    expect(c.origin).toBe('mm2014-local');
    for (const k of ['page', 'parseWarnings', 'duplicateOfSrd']) expect(k in c, k).toBe(false);
  });
});

describe('duplicateMonsterRecord', () => {
  it('copies with a new _id, no inbox link, " (Copy)" and the same origin', () => {
    const raw = deepFreeze({ ...goblin(), _id: 'hb-1', _inboxId: 'in-1', type: 'monster', origin: 'mm2014-local', name: 'X' });
    const d = duplicateMonsterRecord(raw);
    expect(d.origin).toBe('mm2014-local');
    expect('_inboxId' in d).toBe(false);
    expect(d._id).not.toBe('hb-1');
    expect(d.name).toBe('X (Copy)');
    expect(raw._inboxId).toBe('in-1');
  });
});

describe('openEditor', () => {
  it('gives every opening a new seq, even with the same title', () => {
    const a = openEditor(null, { title: 'Customize Goblin', base: { origin: 'mm2014-local' } });
    const b = openEditor(a, { title: 'Customize Goblin', base: { name: 'Goblin' } });
    expect(a.seq).not.toBe(b.seq);
    expect(b.base).toEqual({ name: 'Goblin' });
    expect(a.base.origin).toBe('mm2014-local');
  });

  it('a form filled from a local Monster Manual draft saves with its origin', () => {
    const draft = customizeMonster({ ...normalizeMonster({ name: 'Bog Wight', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, ac: 12, hp: 9, cr: 1 }), source: 'MM 2014 (local)', edition: '2014' });
    const editor = openEditor(null, { initial: monsterToForm(draft), base: draft, editingId: null, title: 'Customize Bog Wight' });
    const saved = pruneToType({ ...formToMonster(editor.initial, editor.base), type: 'monster', _id: 'x' });
    expect(saved.origin).toBe('mm2014-local');
    expect(canShareMonster(saved)).toBe(false);
  });
});

describe('formToMonster keeps the fields the form has no control for', () => {
  const vampire = () => ({
    ...normalizeMonster({ name: 'Vampire', abilities: { str: 18, dex: 18, con: 18, int: 17, wis: 15, cha: 18 }, ac: 16, hp: 144, cr: 13 }),
    edition: '2014', forms: ['Bat Form', 'Mist Form'],
  });
  const armor = () => ({
    ...normalizeMonster({ name: 'Animated Armor', abilities: { str: 14, dex: 11, con: 13, int: 1, wis: 3, cha: 1 }, ac: 18, hp: 33, cr: 1 }),
    edition: '2014', senses: { darkvision: 0, blindsight: 60, tremorsense: 0, truesight: 0 }, sensesText: 'blindsight 60 ft. (blind beyond this radius)',
  });

  it('forms survive Customize → save', () => {
    const draft = customizeMonster(vampire());
    expect(formToMonster(monsterToForm(draft), draft).forms).toEqual(['Bat Form', 'Mist Form']);
  });

  it('sensesText survives while the senses are unchanged', () => {
    const draft = customizeMonster(armor());
    expect(formToMonster(monsterToForm(draft), draft).sensesText).toBe('blindsight 60 ft. (blind beyond this radius)');
  });

  it('sensesText is dropped once a sense number changes', () => {
    const draft = customizeMonster(armor());
    const form = monsterToForm(draft);
    const saved = formToMonster({ ...form, senses: { ...form.senses, blindsight: 30 } }, draft);
    expect(saved.sensesText).toBeUndefined();
    expect(saved.senses.blindsight).toBe(30);
  });

  it('both survive pruneToType for the homebrew store', () => {
    const draft = customizeMonster(armor());
    const saved = pruneToType({ ...formToMonster(monsterToForm({ ...draft, forms: ['Swarm'] }), { ...draft, forms: ['Swarm'] }), type: 'monster', _id: 'x' });
    expect(saved.forms).toEqual(['Swarm']);
    expect(saved.sensesText).toBe('blindsight 60 ft. (blind beyond this radius)');
  });

  it('a new monster (no base) has no forms and no sensesText', () => {
    const m = formToMonster(emptyMonsterForm(), null);
    expect(m.forms).toEqual([]);
    expect(m.sensesText).toBeUndefined();
  });
});

