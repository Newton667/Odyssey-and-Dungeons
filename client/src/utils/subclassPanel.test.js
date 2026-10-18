import { describe, it, expect } from 'vitest';
import { subclassPickPatch, subclassTiedChoices, buildSubclassPanel, withClassSubclass } from './subclassPanel';

// The Subclass tab / editor section view model and the one shared subclass pick.
// Every expected value is hardcoded from the rules data — never read back from
// the module under test. Fixtures without `ruleset` are 2014 (how old saves look).

const champMulti = () => ({
  classes: [{ class: 'Fighter', subclass: 'Champion', level: 10 }, { class: 'Wizard', subclass: '', level: 3 }],
  class: 'Fighter', subclass: 'Champion', level: 13,
  features: ['Fighting Style (Fighter): Archery', 'Fighting Style (Champion): Defense'],
  levelChoices: { 'Fighter:10': { 'fighting-style': 'Defense' } },
});

const sorc = (level, subclass, extra = {}) => ({ class: 'Sorcerer', subclass, level, ...extra });

describe('subclassPickPatch', () => {
  const fighter3 = { class: 'Fighter', subclass: '', level: 3 };

  it('single class: writes subclass and the level-3 mirror, no classes key, no notice', () => {
    const r = subclassPickPatch(fighter3, 'Fighter', 'Battle Master');
    expect(r.updates.subclass).toBe('Battle Master');
    expect(r.updates.levelChoices['3'].subclass).toBe('Battle Master');
    expect('classes' in r.updates).toBe(false);
    expect(r.notice).toBe(null);
  });

  it('re-picking the current subclass is a no-op', () => {
    expect(subclassPickPatch({ ...fighter3, subclass: 'Battle Master' }, 'Fighter', 'Battle Master')).toBe(null);
  });

  it('returns null for a class the character lacks, an empty name, or no character', () => {
    expect(subclassPickPatch(fighter3, 'Wizard', 'School of Evocation')).toBe(null);
    expect(subclassPickPatch(fighter3, 'Fighter', '')).toBe(null);
    expect(subclassPickPatch(null, 'Fighter', 'Champion')).toBe(null);
  });

  it('2024 Cleric stores the pick under level 3 (2014 would be 1)', () => {
    const r = subclassPickPatch({ class: 'Cleric', subclass: '', level: 5, ruleset: '2024' }, 'Cleric', 'Life Domain');
    expect(Object.keys(r.updates.levelChoices)).toContain('3');
    expect(r.updates.levelChoices['3'].subclass).toBe('Life Domain');
  });

  it('boundary level 1 (2014 Sorcerer): key 1, +1 HP, no notice on a first pick', () => {
    const r = subclassPickPatch(sorc(1, '', { maxHp: 8, currentHp: 8 }), 'Sorcerer', 'Draconic Bloodline');
    expect(Object.keys(r.updates.levelChoices)).toEqual(['1']);
    expect(r.updates.maxHp).toBe(9);
    expect(r.updates.currentHp).toBe(9);
    expect(r.notice).toBe(null);
  });

  it('multiclass: syncs classes, drops the Champion style and its pick, keeps the class style', () => {
    const r = subclassPickPatch(champMulti(), 'Fighter', 'Battle Master');
    expect(r.updates.classes[0].subclass).toBe('Battle Master');
    expect(r.updates.classes[1].subclass).toBe('');
    expect(r.updates.subclass).toBe('Battle Master');
    expect(r.updates.features).toEqual(['Fighting Style (Fighter): Archery']);
    expect(r.updates.levelChoices['Fighter:10']).toBe(undefined);
    expect(r.updates.levelChoices['Fighter:3'].subclass).toBe('Battle Master');
  });

  it('first Draconic pick at Sorcerer 5 raises max and current HP by 5, no notice', () => {
    const r = subclassPickPatch(sorc(5, '', { maxHp: 30, currentHp: 20 }), 'Sorcerer', 'Draconic Bloodline');
    expect(r.updates.maxHp).toBe(35);
    expect(r.updates.currentHp).toBe(25);
    expect(r.notice).toBe(null);
  });

  it('leaving Draconic never subtracts HP and reminds with the exact text', () => {
    const r = subclassPickPatch(sorc(5, 'Draconic Bloodline', { maxHp: 35, currentHp: 35 }), 'Sorcerer', 'Wild Magic');
    expect('maxHp' in r.updates).toBe(false);
    expect(r.notice).toBe('Draconic Resilience no longer applies — lower Max HP by 5 in the editor if it was added.');
  });

  it('switching to Draconic applies HP with the double-count notice', () => {
    const r = subclassPickPatch(sorc(5, 'Wild Magic', { maxHp: 30, currentHp: 30 }), 'Sorcerer', 'Draconic Bloodline');
    expect(r.updates.maxHp).toBe(35);
    expect(r.updates.currentHp).toBe(35);
    expect(r.notice.startsWith('Max HP +5 (Draconic Resilience).')).toBe(true);
    expect(r.notice).toContain('lower it by 5 in the editor');
  });

  it('undefined currentHp falls back to maxHp (not 0)', () => {
    const r = subclassPickPatch(sorc(5, '', { maxHp: 30 }), 'Sorcerer', 'Draconic Bloodline');
    expect(r.updates.currentHp).toBe(35);
  });

  it('currentHp 0 gains the bonus (clamped at 0 from below)', () => {
    const r = subclassPickPatch(sorc(5, '', { maxHp: 30, currentHp: 0 }), 'Sorcerer', 'Draconic Bloodline');
    expect(r.updates.currentHp).toBe(5);
  });

  it('boundary level 20: +20 HP', () => {
    const r = subclassPickPatch(sorc(20, '', { maxHp: 100, currentHp: 100 }), 'Sorcerer', 'Draconic Bloodline');
    expect(r.updates.maxHp).toBe(120);
    expect(r.updates.currentHp).toBe(120);
  });
});

describe('subclassTiedChoices', () => {
  it('Champion 2014: the additional style at 10 only', () => {
    const r = subclassTiedChoices('Fighter', 'Champion', '2014');
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ level: 10, type: 'fighting-style', additional: true, index: 0 });
  });

  it('Champion 2024: at 7', () => {
    const r = subclassTiedChoices('Fighter', 'Champion', '2024');
    expect(r).toHaveLength(1);
    expect(r[0].level).toBe(7);
  });

  it('Battle Master 2014: maneuvers at 3/7/10/15, no ASI or class style', () => {
    const r = subclassTiedChoices('Fighter', 'Battle Master', '2014');
    expect(r.map(c => c.level)).toEqual([3, 7, 10, 15]);
    expect(r.every(c => c.type === 'maneuvers')).toBe(true);
    expect(r[0].index).toBe(1);
  });

  it('Totem Warrior 2014: totems at 3/6/14', () => {
    const r = subclassTiedChoices('Barbarian', 'Path of the Totem Warrior', '2014');
    expect(r.map(c => c.level)).toEqual([3, 6, 14]);
    expect(r.every(c => c.type === 'totem')).toBe(true);
    expect(r[0].index).toBe(1);
  });

  it('Hunter: 3/7/11/15 in 2014, 3/7 in 2024', () => {
    const r = subclassTiedChoices('Ranger', 'Hunter', '2014');
    expect(r.map(c => c.level)).toEqual([3, 7, 11, 15]);
    expect(r.every(c => c.type === 'hunter-option')).toBe(true);
    expect(subclassTiedChoices('Ranger', 'Hunter', '2024').map(c => c.level)).toEqual([3, 7]);
  });

  it('Circle of the Land: land at 2 (2014) / 3 (2024)', () => {
    const r = subclassTiedChoices('Druid', 'Circle of the Land', '2014');
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ level: 2, type: 'land-terrain', index: 1 });
    const r24 = subclassTiedChoices('Druid', 'Circle of the Land', '2024');
    expect(r24).toHaveLength(1);
    expect(r24[0].level).toBe(3);
  });

  it('a subclass with no own choices, or no subclass, gives []', () => {
    expect(subclassTiedChoices('Wizard', 'School of Evocation', '2014')).toEqual([]);
    expect(subclassTiedChoices('Fighter', '', '2014')).toEqual([]);
  });

  it('hardcoded deep-link card indexes', () => {
    expect(subclassTiedChoices('Fighter', 'Champion', '2014').find(c => c.level === 10).index).toBe(0);
    expect(subclassTiedChoices('Fighter', 'Battle Master', '2014').find(c => c.level === 3).index).toBe(1);
    expect(subclassTiedChoices('Druid', 'Circle of the Land', '2014').find(c => c.level === 2).index).toBe(1);
    expect(subclassTiedChoices('Barbarian', 'Path of the Totem Warrior', '2014').find(c => c.level === 3).index).toBe(1);
  });
});

describe('buildSubclassPanel', () => {
  const one = (char) => {
    const panels = buildSubclassPanel(char);
    expect(panels).toHaveLength(1);
    return panels[0];
  };

  it('boundary level 2: Fighter is locked one level short, options listed with descriptions', () => {
    const p = one({ class: 'Fighter', subclass: '', level: 2 });
    expect(p.unlockLevel).toBe(3);
    expect(p.unlocked).toBe(false);
    expect(p.levelsToUnlock).toBe(1);
    expect(p.needsPick).toBe(false);
    expect(p.options.map(o => o.name)).toEqual(['Champion', 'Battle Master', 'Eldritch Knight']);
    expect(p.options.every(o => typeof o.desc === 'string' && o.desc.length > 0)).toBe(true);
  });

  it('boundary level 3: Fighter needs a pick', () => {
    const p = one({ class: 'Fighter', subclass: '', level: 3 });
    expect(p.unlocked).toBe(true);
    expect(p.levelsToUnlock).toBe(0);
    expect(p.needsPick).toBe(true);
  });

  it('boundary level 1: 2014 Cleric unlocks at 1, 2024 Cleric at 3', () => {
    const p14 = one({ class: 'Cleric', subclass: '', level: 1 });
    expect(p14.unlockLevel).toBe(1);
    expect(p14.unlocked).toBe(true);
    expect(p14.needsPick).toBe(true);
    const p24 = one({ class: 'Cleric', subclass: '', level: 2, ruleset: '2024' });
    expect(p24.unlockLevel).toBe(3);
    expect(p24.unlocked).toBe(false);
    expect(p24.levelsToUnlock).toBe(1);
  });

  it('2024 Cleric 5 Life Domain: features, spells, label', () => {
    const p = one({ class: 'Cleric', subclass: 'Life Domain', level: 5, ruleset: '2024' });
    expect(p.features.gained.map(f => f.level)).toEqual([3]);
    expect(p.features.upcoming.map(f => f.level)).toEqual([6, 17]);
    expect(p.spells.alwaysPrepared).toEqual(['Aid', 'Bless', 'Cure Wounds', 'Lesser Restoration', 'Mass Healing Word', 'Revivify']);
    expect(p.spells.upcoming).toContain('Greater Restoration');
    expect(p.spells.upcoming).not.toContain('Aid');
    expect(p.legacy).toBe(false);
    expect(p.custom).toBe(false);
    expect(p.label).toBe('Life Domain');
  });

  it('boundary level 17: everything gained, nothing upcoming', () => {
    const p = one({ class: 'Cleric', subclass: 'Life Domain', level: 17, ruleset: '2024' });
    expect(p.features.gained.map(f => f.level)).toEqual([3, 6, 17]);
    expect(p.features.upcoming).toEqual([]);
  });

  it('a legacy 2014 domain on a 2024 Cleric keeps its label and 2014 spells', () => {
    const p = one({ class: 'Cleric', subclass: 'Knowledge Domain', level: 5, ruleset: '2024' });
    expect(p.legacy).toBe(true);
    expect(p.edition).toBe('2014');
    expect(p.label).toBe('Knowledge Domain (2014 rules)');
    expect(p.spells.alwaysPrepared).toEqual(['Command', 'Identify', 'Augury', 'Suggestion', 'Nondetection', 'Speak with Dead']);
  });

  it('a homebrew subclass is custom with no data', () => {
    const p = one({ class: 'Wizard', subclass: 'Chronurgy', level: 2 });
    expect(p.custom).toBe(true);
    expect(p.edition).toBe(null);
    expect(p.noData).toBe(true);
    expect(p.label).toBe('Chronurgy (custom)');
    expect(p.features.gained).toEqual([]);
  });

  it('2014 Warlock patron spells are expanded, not prepared', () => {
    const p = one({ class: 'Warlock', subclass: 'The Fiend', level: 5 });
    expect(p.spells.alwaysPrepared).toEqual([]);
    expect(p.spells.expanded).toContain('Fireball');
    expect(p.spells.upcoming).toContain('Flame Strike');
  });

  it('Arcane Trickster always knows Mage Hand', () => {
    const p = one({ class: 'Rogue', subclass: 'Arcane Trickster', level: 3 });
    expect(p.spells.alwaysPrepared).toContain('Mage Hand');
  });

  it('Circle of the Land: no land → needsLand and an empty land pick', () => {
    const p = one({ class: 'Druid', subclass: 'Circle of the Land', level: 2 });
    expect(p.spells.needsLand).toBe(true);
    expect(p.choices.find(c => c.type === 'land-terrain').selected).toEqual([]);
  });

  it('Circle of the Land: an object-form land feature counts', () => {
    const p = one({ class: 'Druid', subclass: 'Circle of the Land', level: 2, features: [{ name: 'Circle Land: Forest' }] });
    expect(p.spells.needsLand).toBe(false);
    expect(p.choices.find(c => c.type === 'land-terrain').selected).toEqual(['Forest']);
  });

  it('Circle of the Land: a stored land choice counts', () => {
    const p = one({ class: 'Druid', subclass: 'Circle of the Land', level: 2, levelChoices: { 2: { 'land-terrain': 'Coast' } } });
    expect(p.choices.find(c => c.type === 'land-terrain').selected).toEqual(['Coast']);
  });

  it('Totem Warrior 6: picks per level, availability by level', () => {
    const p = one({ class: 'Barbarian', subclass: 'Path of the Totem Warrior', level: 6, levelChoices: { 3: { totem: 'Bear' } } });
    const at = (l) => p.choices.find(c => c.level === l);
    expect(at(3).selected).toEqual(['Bear']);
    expect(at(3).available).toBe(true);
    expect(at(6).selected).toEqual([]);
    expect(at(6).available).toBe(true);
    expect(at(14).available).toBe(false);
  });

  it('boundary level 11: Hunter 11 has three of four cards available', () => {
    const p = one({ class: 'Ranger', subclass: 'Hunter', level: 11 });
    expect(p.choices.map(c => c.available)).toEqual([true, true, true, false]);
  });

  it('boundary level 20: every Battle Master card is available', () => {
    const p = one({ class: 'Fighter', subclass: 'Battle Master', level: 20 });
    expect(p.choices.length).toBe(4);
    expect(p.choices.every(c => c.available)).toBe(true);
  });

  it('multiclass Champion fixture: one panel per class', () => {
    const panels = buildSubclassPanel(champMulti());
    expect(panels).toHaveLength(2);
    expect(panels[0].class).toBe('Fighter');
    expect(panels[0].choices.find(c => c.level === 10).selected).toEqual(['Defense']);
    expect(panels[1].class).toBe('Wizard');
    expect(panels[1].index).toBe(1);
    expect(panels[1].unlockLevel).toBe(2);
    expect(panels[1].unlocked).toBe(true);
    expect(panels[1].needsPick).toBe(true);
  });

  it('data for the editor warning: a Champion snapshot has picks, Evocation has no choices', () => {
    const champ = {
      class: 'Fighter', subclass: 'Champion', level: 10,
      features: ['Fighting Style: Archery', 'Fighting Style (Champion): Defense'],
      levelChoices: { 10: { 'fighting-style': 'Defense' } },
    };
    const before = buildSubclassPanel(champ).find(p => p.class === 'Fighter');
    expect(before.subclass).toBe('Champion');
    expect(before.choices.some(ch => ch.selected.length)).toBe(true);
    expect(one({ class: 'Wizard', subclass: 'School of Evocation', level: 2 }).choices).toEqual([]);
  });

  it('"No options" state for a homebrew class name', () => {
    const p = one({ class: 'Blood Hunter', level: 5 });
    expect(p.unlockLevel).toBe(3);
    expect(p.unlocked).toBe(true);
    expect(p.options).toEqual([]);
    expect(p.needsPick).toBe(false);
    expect(p.subclass).toBe('');
  });

  it('Draconic HP per level', () => {
    expect(one(sorc(5, 'Draconic Bloodline')).hpPerLevel).toBe(1);
    expect(one(sorc(5, 'Wild Magic')).hpPerLevel).toBe(0);
  });
});

describe('withClassSubclass', () => {
  const multi = () => ({
    classes: [{ class: 'Fighter', subclass: 'Champion', level: 5 }, { class: 'Wizard', subclass: '', level: 3 }],
    class: 'Fighter', subclass: 'Champion', level: 8,
  });

  it('single class writes only subclass', () => {
    expect(withClassSubclass({ class: 'Fighter', subclass: '', level: 3 }, 0, 'Champion')).toEqual({ subclass: 'Champion' });
  });

  it('multiclass index 1 leaves the primary subclass alone', () => {
    const r = withClassSubclass(multi(), 1, 'School of Evocation');
    expect(r.classes[1].subclass).toBe('School of Evocation');
    expect(r.classes[0].subclass).toBe('Champion');
    expect(r.subclass).toBe('Champion');
  });

  it('multiclass index 0 updates both', () => {
    const r = withClassSubclass(multi(), 0, 'Battle Master');
    expect(r.classes[0].subclass).toBe('Battle Master');
    expect(r.subclass).toBe('Battle Master');
  });

  it('multiclass index 0 set to none', () => {
    const r = withClassSubclass(multi(), 0, '');
    expect(r.classes[0].subclass).toBe('');
    expect(r.subclass).toBe('');
  });

  it('a missing index is an empty patch', () => {
    expect(withClassSubclass(multi(), 5, 'X')).toEqual({});
  });
});
