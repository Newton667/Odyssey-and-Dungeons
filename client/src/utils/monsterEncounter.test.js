import { describe, it, expect, afterEach, vi } from 'vitest';
import { rollMonsterHp, buildMonsterCombatant, findMonsterByRef, encounterSupportsHp } from './monsterEncounter';
import { loadMonsters, loadLocalMonsters } from '../data/localDataService';

// Adding database monsters to the initiative tracker. rng () => 0.5 makes every die roll
// floor(0.5 * sides) + 1: d6 → 4, d12 → 7, d20 → 11.
const half = () => 0.5;

const goblin = async () => (await loadMonsters('2014')).find((m) => m.key === 'goblin');
const redDragonFixture = {
  key: 'adult-red-dragon', name: 'Adult Red Dragon', edition: '2024', source: 'SRD 5.2',
  ac: 19, hp: 256, hpFormula: '19d12 + 133', initiative: 12, abilities: { str: 27, dex: 10, con: 25, int: 16, wis: 13, cha: 23 },
};

describe('rollMonsterHp', () => {
  it('rolls each die and adds the static bonus', () => {
    expect(rollMonsterHp('2d6', half)).toBe(8);
    expect(rollMonsterHp('19d12 + 133', half)).toBe(266);
  });
  it('never goes below 1', () => {
    expect(rollMonsterHp('1d4-3', () => 0)).toBe(1);
  });
  it('gives null for a formula without dice', () => {
    expect(rollMonsterHp('abc', half)).toBeNull();
    expect(rollMonsterHp('12', half)).toBeNull();
    expect(rollMonsterHp('', half)).toBeNull();
  });
});

describe('buildMonsterCombatant with an unrollable formula', () => {
  it("'roll' keeps the printed HP when the formula has no dice", () => {
    const m = { name: 'Odd', hp: 22, hpFormula: 'abc', ac: 12, abilities: { dex: 10 }, initiative: null, edition: '2014', key: 'odd' };
    expect(buildMonsterCombatant(m, { count: 2, hpMode: 'roll' }, half).hp).toEqual([22, 22]);
  });
});

describe('buildMonsterCombatant', () => {
  it('Goblin x3 at average HP: shared initiative from DEX, HP, AC and a 2014 ref', async () => {
    expect(buildMonsterCombatant(await goblin(), { count: 3, hpMode: 'average' }, half)).toEqual({
      name: 'Goblin', count: 3, bonus: 2, initiative: 13, hp: 7, ac: 15, monsterRef: { edition: '2014', key: 'goblin' },
    });
  });

  it('rolled HP gives one value per copy', async () => {
    expect(buildMonsterCombatant(await goblin(), { count: 3, hpMode: 'roll' }, half).hp).toEqual([8, 8, 8]);
  });

  it('a 2024 monster rolls from its printed initiative', () => {
    const c = buildMonsterCombatant(redDragonFixture, { count: 1 }, half);
    expect(c.bonus).toBe(12);
    expect(c.initiative).toBe(23);
    expect(c.hp).toBe(256);
    expect(c.monsterRef).toEqual({ edition: '2024', key: 'adult-red-dragon' });
  });

  it('a typed initiative is kept (0 included); a typed modifier is used for the roll', async () => {
    const g = await goblin();
    expect(buildMonsterCombatant(g, { initiative: 0 }, half).initiative).toBe(0);
    expect(buildMonsterCombatant(g, { initiative: 17 }, half).initiative).toBe(17);
    const b = buildMonsterCombatant(g, { bonus: 5 }, half);
    expect(b.bonus).toBe(5);
    expect(b.initiative).toBe(16);
  });

  it('clamps the count to 1..20', async () => {
    const g = await goblin();
    expect(buildMonsterCombatant(g, { count: 0 }, half).count).toBe(1);
    expect(buildMonsterCombatant(g, { count: 20 }, half).count).toBe(20);
    expect(buildMonsterCombatant(g, { count: 50 }, half).count).toBe(20);
  });

  it('a homebrew monster is referenced by its _id', () => {
    const hb = { ...redDragonFixture, source: 'Homebrew', _id: 'hb-9', key: 'hb-9', edition: '' };
    expect(buildMonsterCombatant(hb, {}, half).monsterRef).toEqual({ edition: 'homebrew', key: 'hb-9' });
  });
});

describe('findMonsterByRef', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('resolves SRD refs by key, and anything unknown to null', async () => {
    expect((await findMonsterByRef({ edition: '2014', key: 'goblin' })).name).toBe('Goblin');
    expect((await findMonsterByRef({ edition: '2024', key: 'adult-red-dragon' })).initiative).toBe(12);
    expect(await findMonsterByRef({ edition: '2014', key: 'no-such' })).toBeNull();
    expect(await findMonsterByRef({ edition: 'xyz', key: 'a' })).toBeNull();
    expect(await findMonsterByRef(null)).toBeNull();
  });

  it('resolves homebrew refs from this browser\'s store', async () => {
    const store = {
      'ond-homebrew': JSON.stringify([{ _id: 'hb-9', type: 'monster', name: 'Bog Hag Test', ac: 14, hp: 30, cr: 2, abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } }]),
    };
    vi.stubGlobal('localStorage', { getItem: (k) => (k in store ? store[k] : null), setItem: () => {}, removeItem: () => {} });
    expect((await findMonsterByRef({ edition: 'homebrew', key: 'hb-9' })).name).toBe('Bog Hag Test');
    expect(await findMonsterByRef({ edition: 'homebrew', key: 'hb-404' })).toBeNull();
  });
});

describe('encounterSupportsHp', () => {
  it('is true once any combatant carries hp, maxHp or ac (0 counts)', () => {
    expect(encounterSupportsHp([{ kind: 'npc' }, { kind: 'player' }])).toBe(false);
    expect(encounterSupportsHp([{ kind: 'npc' }, { kind: 'npc', ac: 15 }])).toBe(true);
    expect(encounterSupportsHp([{ kind: 'npc', hp: 0 }])).toBe(true);
  });
});

describe('local Monster Manual entries (mm2014 refs)', () => {
  it('reference as mm2014 and resolve through loadLocalMonsters', async () => {
    const payload = { present: true, entries: [{ name: 'Lantern Moth', key: 'mm2014-lantern-moth', ac: 12, hp: 13, cr: 1, abilities: { str: 4, dex: 16, con: 12, int: 3, wis: 12, cha: 6 } }] };
    const [localMoth] = await loadLocalMonsters({ refresh: true, fetchImpl: async () => ({ ok: true, status: 200, json: async () => payload }) });
    expect(buildMonsterCombatant(localMoth, { count: 1 }, half).monsterRef).toEqual({ edition: 'mm2014', key: 'mm2014-lantern-moth' });
    expect((await findMonsterByRef({ edition: 'mm2014', key: 'mm2014-lantern-moth' })).name).toBe('Lantern Moth');
  });
});
