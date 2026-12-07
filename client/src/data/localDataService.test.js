import { describe, it, expect } from 'vitest';
import { getAllLocalSpells, getAllLocalEquipment, queryLocalSpells, queryLocalEquipment, loadMonsters, loadLocalMonsters, MONSTER_EDITIONS } from './localDataService';
import { validateMonster, initiativeModifier, LOCAL_MM_SOURCE } from '../utils/monsters.js';

describe('localDataService — search text is literal, never a regular expression', () => {
  // Regression: `new RegExp(search, 'i')` threw "Invalid regular expression" as soon
  // as the user typed `+` (the start of "+1 Longsword") or `(`, inside a load effect —
  // the error boundary then replaced the whole Equipment/Spells page.
  it('does not throw on regex metacharacters', () => {
    for (const q of ['+', '+1', '(', ')', '[', '?', '*', '\\', 'Acid (vial']) {
      expect(() => queryLocalEquipment({ search: q })).not.toThrow();
      expect(() => queryLocalSpells({ search: q })).not.toThrow();
    }
  });

  it('matches names containing the literal characters', () => {
    const plusOne = queryLocalEquipment({ search: '+1' });
    expect(plusOne.length).toBeGreaterThan(0);
    expect(plusOne.every(i => i.name.toLowerCase().includes('+1'))).toBe(true);
  });

  it('treats a dot as a dot, not "any character"', () => {
    const dotted = queryLocalEquipment({ search: '.' });
    expect(dotted.every(i => i.name.includes('.'))).toBe(true);
  });

  it('is still case-insensitive', () => {
    expect(queryLocalSpells({ search: 'FIRE BOLT' }).map(s => s.name)).toContain('Fire Bolt');
  });
});

describe('localDataService — getters must not hand out the shared array', () => {
  // Regression: getAllLocalSpells() used to return the imported spells.json array itself.
  // CharacterSheet did `getAllLocalSpells().push(...homebrewSpells)`, which permanently
  // appended to that shared array. The effect re-ran on every prepared-spell change and on
  // every debounced spell-browser keystroke, so homebrew spells accumulated one duplicate
  // per run — the reported "custom spells listed 10 times".
  it('returns a fresh array each call, so a caller mutating it cannot poison the source', () => {
    const first = getAllLocalSpells();
    const baseline = first.length;

    first.push({ name: 'ZZ Injected Spell', level: 0 });
    expect(first.length).toBe(baseline + 1);

    const second = getAllLocalSpells();
    expect(second.length).toBe(baseline);
    expect(second.some(s => s.name === 'ZZ Injected Spell')).toBe(false);
    expect(second).not.toBe(first);
  });

  it('survives repeated mutation without accumulating duplicates', () => {
    const baseline = getAllLocalSpells().length;
    for (let i = 0; i < 10; i++) {
      getAllLocalSpells().push({ name: 'ZZ Homebrew Cantrip', level: 0 });
    }
    const after = getAllLocalSpells();
    expect(after.length).toBe(baseline);
    expect(after.filter(s => s.name === 'ZZ Homebrew Cantrip')).toHaveLength(0);
  });

  it('applies the same protection to equipment', () => {
    const baseline = getAllLocalEquipment().length;
    getAllLocalEquipment().push({ name: 'ZZ Injected Item' });
    expect(getAllLocalEquipment().length).toBe(baseline);
  });

  it('query helpers were already safe and stay safe', () => {
    const baseline = queryLocalSpells({ search: 'fire' }).length;
    queryLocalSpells({ search: 'fire' }).push({ name: 'ZZ' });
    expect(queryLocalSpells({ search: 'fire' }).length).toBe(baseline);
  });
});

describe('loadMonsters — bundled SRD monsters (lazy, copied)', () => {
  const byKey = (list, key) => list.find((m) => m.key === key);

  it('loads 334 SRD 5.1 and 341 SRD 5.2 records; an unknown edition is empty', async () => {
    expect(MONSTER_EDITIONS).toEqual(['2014', '2024']);
    expect(await loadMonsters('2014')).toHaveLength(334);
    expect(await loadMonsters('2024')).toHaveLength(341);
    expect(await loadMonsters('1999')).toEqual([]);
  });

  it('hands out a copy, never the cached array', async () => {
    const a = await loadMonsters('2014');
    const b = await loadMonsters('2014');
    expect(a).not.toBe(b);
    a.push({});
    expect(await loadMonsters('2014')).toHaveLength(334);
  });

  it('every record passes validateMonster; 2014 has no printed initiative', async () => {
    for (const edition of MONSTER_EDITIONS) {
      for (const m of await loadMonsters(edition)) {
        expect(validateMonster(m).errors, `${edition} ${m.name}`).toEqual([]);
      }
    }
    expect((await loadMonsters('2014')).every((m) => m.initiative === null)).toBe(true);
  });

  it('2014 spot checks: Ogre, Goblin, Azer, Dretch', async () => {
    const list = await loadMonsters('2014');
    const ogre = byKey(list, 'ogre');
    expect(ogre).toMatchObject({ hp: 59, hpFormula: '7d10+21', ac: 11 });
    expect(initiativeModifier(ogre)).toBe(-1);
    expect(byKey(list, 'goblin')).toMatchObject({ ac: 15, acNote: 'leather armor, shield', xp: 50 });
    expect(byKey(list, 'azer').ac).toBe(17);
    expect(byKey(list, 'dretch').xp).toBe(50);
  });

  it('2024 spot checks: Adult Red Dragon, Aboleth, Archmage, Mage', async () => {
    const list = await loadMonsters('2024');
    expect(byKey(list, 'adult-red-dragon')).toMatchObject({ ac: 19, hp: 256, initiative: 12, cr: 17 });
    expect(byKey(list, 'aboleth').initiative).toBe(7);
    expect(byKey(list, 'archmage').xp).toBe(8000);
    const mage = byKey(list, 'mage');
    expect(mage.actions.some((a) => a.desc.includes('2/Day Each: Fireball (level 4 version), Invisibility'))).toBe(true);
  });
});

describe('loadLocalMonsters — this computer\'s own MM import, via the loopback-only route', () => {
  const respond = (body, { ok = true, status = 200 } = {}) => async () => ({ ok, status, json: async () => body });
  const moth = { name: 'Lantern Moth', key: 'mm2014-lantern-moth', ac: 12, hp: 13, cr: 1, abilities: { str: 4, dex: 16, con: 12, int: 3, wis: 12, cha: 6 }, source: 'x', edition: '2024' };
  const dup = { name: 'Goblin', key: 'mm2014-goblin', duplicateOfSrd: 'goblin', ac: 15, hp: 7, cr: 0.25 };

  it('a 404, a thrown fetch, non-JSON or present:false give []', async () => {
    expect(await loadLocalMonsters({ refresh: true, fetchImpl: respond({ error: 'Not found' }, { ok: false, status: 404 }) })).toEqual([]);
    expect(await loadLocalMonsters({ refresh: true, fetchImpl: async () => { throw new Error('offline'); } })).toEqual([]);
    expect(await loadLocalMonsters({ refresh: true, fetchImpl: async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } }) })).toEqual([]);
    expect(await loadLocalMonsters({ refresh: true, fetchImpl: respond({ present: false, entries: [] }) })).toEqual([]);
  });

  it('drops SRD duplicates and forces source/edition', async () => {
    const list = await loadLocalMonsters({ refresh: true, fetchImpl: respond({ present: true, entries: [moth, dup] }) });
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe('Lantern Moth');
    expect(list[0].source).toBe(LOCAL_MM_SOURCE);
    expect(LOCAL_MM_SOURCE).toBe('MM 2014 (local)');
    expect(list[0].edition).toBe('2014');
  });

  it('caches per page session and hands out a copy', async () => {
    let calls = 0;
    const fetchImpl = async (...args) => { calls++; return respond({ present: true, entries: [moth, dup] })(...args); };
    const first = await loadLocalMonsters({ refresh: true, fetchImpl });
    first.push({});
    const again = await loadLocalMonsters({ fetchImpl });
    expect(again).toHaveLength(1);
    expect(calls).toBe(1);
  });
});
