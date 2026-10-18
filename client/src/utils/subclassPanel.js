// ─── Subclass panel: the sheet's Subclass tab and the editor's Subclass section ───
// Pure helpers over the ruleset-aware subclass data. Only pages import this
// module; it imports classData, multiclass, subclassData, levelChoices,
// spellAccess and dndConstants (none of which import it back).
//
// - subclassPickPatch   the ONE sheet subclass pick (Progression card + Subclass tab)
// - subclassTiedChoices the Progression choice cards a subclass adds
// - buildSubclassPanel  one view model per class entry
// - withClassSubclass   the editor's per-class subclass write

import { getSubclassLevel } from './classData';
import { getCharClasses, syncPrimaryFromClasses } from './multiclass';
import {
  getSubclasses, getSubclassDesc, subclassEdition, getSubclassFeatures, listSubclassFeatures,
  getSubclassSpells, thirdCasterSpellInfo, subclassRepickHp,
} from './subclassData';
import { getLevelChoices, dropChampionStyle, CHAMPION_STYLE_PREFIX } from './levelChoices';
import { circleLand } from './spellAccess';
import { SUBCLASS_HP_PER_LEVEL } from './dndConstants';

const rulesetOf = (char) => (char?.ruleset === '2024' ? '2024' : '2014');
const nameOf = (v) => (typeof v === 'string' ? v : (v && typeof v === 'object' ? (v.name || '') : ''));
const dedupe = (arr) => [...new Set(arr)];

/**
 * A subclass pick for class `cls` on the sheet: `{ updates, notice }`, or null
 * when there is nothing to do (no char/class/name, a class the character lacks,
 * or the subclass it already has).
 * - Mirrors the pick into `levelChoices` at the class's subclass level
 *   (`${cls}:${L}` when multiclass, else `${L}`), where the Progression card lives.
 * - Single class writes `subclass`; multiclass writes `classes` + summary fields.
 * - Leaving Champion drops its Additional Fighting Style (`dropChampionStyle`).
 * - Draconic HP: a gain is applied to max and current HP; a loss is never
 *   subtracted — `notice` reminds instead (and warns on a re-gain after a switch).
 */
export function subclassPickPatch(char, cls, name) {
  if (!char || !cls || !name) return null;
  const classes = getCharClasses(char);
  const cur = classes.find(c => c.class === cls);
  if (!cur || cur.subclass === name) return null;

  const multi = classes.length > 1;
  const L = getSubclassLevel(cls, char.ruleset);
  const key = multi ? `${cls}:${L}` : String(L);
  const lc = { ...(char.levelChoices || {}) };
  lc[key] = { ...(lc[key] || {}), subclass: name };
  const updates = { levelChoices: lc };

  if (multi) {
    Object.assign(updates, syncPrimaryFromClasses(classes.map(c => (c.class === cls ? { ...c, subclass: name } : c))));
  } else {
    updates.subclass = name;
  }

  // Leaving Champion takes its Additional Fighting Style with it.
  const champ = dropChampionStyle({ features: char.features, levelChoices: lc }, getCharClasses({ ...char, ...updates }));
  if (champ.changed) { updates.features = champ.features; updates.levelChoices = champ.levelChoices; }

  // Subclass HP (Draconic resilience) on the pick event.
  const before = { class: cls, subclass: cur.subclass || '', level: cur.level };
  const hp = subclassRepickHp(before, { ...before, subclass: name });
  if (hp.apply > 0) {
    const newMax = (char.maxHp || 0) + hp.apply;
    updates.maxHp = newMax;
    updates.currentHp = Math.min(newMax, Math.max(0, (char.currentHp ?? char.maxHp ?? 0) + hp.apply));
  }
  let notice = null;
  if (hp.remind > 0) {
    notice = `Draconic Resilience no longer applies — lower Max HP by ${hp.remind} in the editor if it was added.`;
  } else if (hp.apply > 0 && hp.switched) {
    notice = `Max HP +${hp.apply} (Draconic Resilience). If you switched away from Draconic earlier without lowering Max HP, lower it by ${hp.apply} in the editor so it isn't counted twice.`;
  }
  return { updates, notice };
}

/**
 * The Progression choice cards that exist only because of `subclass`: the
 * difference between `getLevelChoices` with and without it, levels 1–20.
 * `index` is the card's position in its (with-subclass) Progression row — the
 * sheet's expand key is `${type}-${kp}lvl${level}-${index}`.
 */
export function subclassTiedChoices(cls, subclass, ruleset = '2014') {
  if (!subclass) return [];
  const k = (c) => c.type + (c.additional ? ':additional' : '');
  const out = [];
  for (let l = 1; l <= 20; l++) {
    const withSub = getLevelChoices(cls, l, subclass, ruleset);
    const base = new Set(getLevelChoices(cls, l, '', ruleset).map(k));
    withSub.forEach((c, i) => {
      if (c.type === 'subclass' || base.has(k(c))) return;
      out.push({
        level: l, type: c.type, label: c.label,
        additional: !!c.additional, edition: c.edition || null, count: c.count || null, index: i,
      });
    });
  }
  return out;
}

/** One view model per class entry of `char` (see Docs/client-context-hooks-utils.md). */
export function buildSubclassPanel(char) {
  if (!char) return [];
  const rs = rulesetOf(char);
  const classes = getCharClasses(char);
  const multi = classes.length > 1;
  const championStyle = () => {
    const f = (char.features || []).find(x => nameOf(x).startsWith(CHAMPION_STYLE_PREFIX));
    return f ? nameOf(f).slice(CHAMPION_STYLE_PREFIX.length).trim() : null;
  };

  return classes.map((entry, index) => {
    const cls = entry.class;
    const level = entry.level;
    const subclass = entry.subclass || '';
    const unlockLevel = getSubclassLevel(cls, rs);
    const unlocked = level >= unlockLevel;
    const options = getSubclasses(cls, rs).map(n => ({ name: n, desc: getSubclassDesc(cls, n, rs) }));
    const edition = subclassEdition(cls, subclass, rs);
    const legacy = !!edition && edition !== rs;
    const custom = !!subclass && !edition;
    const label = !subclass ? '' : legacy ? `${subclass} (${edition} rules)` : custom ? `${subclass} (custom)` : subclass;

    const feats = listSubclassFeatures(cls, subclass, rs, 20);

    const land = cls === 'Druid' ? circleLand(char) : '';
    const now = getSubclassSpells(cls, subclass, level, rs, { land });
    const all = getSubclassSpells(cls, subclass, 20, rs, { land });
    const third = thirdCasterSpellInfo(cls, subclass, level, rs);
    const alwaysPrepared = dedupe([...now.alwaysPrepared, ...(third?.alwaysKnownCantrips || [])]);
    const have = new Set([...alwaysPrepared, ...now.expanded]);

    const choices = subclassTiedChoices(cls, subclass, rs).map(c => {
      const key = multi ? `${cls}:${c.level}` : String(c.level);
      let raw = char.levelChoices?.[key]?.[c.type];
      if (c.type === 'fighting-style' && c.additional) raw = championStyle() ?? raw;
      if (c.type === 'land-terrain') raw = raw ?? circleLand(char);
      const selected = (Array.isArray(raw) ? raw : [raw]).map(nameOf).filter(Boolean);
      return { ...c, available: c.level <= level, selected };
    });

    return {
      class: cls, level, index,
      unlockLevel, unlocked, levelsToUnlock: Math.max(0, unlockLevel - level),
      subclass, needsPick: unlocked && !subclass && options.length > 0,
      edition, legacy, custom, label,
      desc: getSubclassDesc(cls, subclass, rs),
      options,
      noData: !!subclass && !getSubclassFeatures(cls, subclass, rs),
      features: { gained: feats.filter(f => f.level <= level), upcoming: feats.filter(f => f.level > level) },
      spells: {
        alwaysPrepared,
        expanded: now.expanded,
        upcoming: dedupe([...all.alwaysPrepared, ...all.expanded]).filter(n => !have.has(n)),
        needsLand: cls === 'Druid' && subclass === 'Circle of the Land' && !land,
      },
      choices,
      hpPerLevel: cls === 'Sorcerer' ? (SUBCLASS_HP_PER_LEVEL[subclass] || 0) : 0,
    };
  });
}

/**
 * The editor's subclass write for class entry `index`: `{ subclass }` for a
 * single class, `{ classes, subclass }` (primary summary kept in step) for a
 * multiclass character, `{}` for a missing index.
 */
export function withClassSubclass(char, index, value) {
  const classes = getCharClasses(char);
  if (!classes[index]) return {};
  if (classes.length <= 1) return { subclass: value };
  const next = classes.map((c, i) => (i === index ? { ...c, subclass: value } : c));
  return { classes: next, subclass: next[0].subclass };
}
