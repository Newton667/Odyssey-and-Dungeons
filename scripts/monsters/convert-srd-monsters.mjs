// Pure conversion of 5e-bits SRD monster records (SRD 5.1 = 2014, SRD 5.2 = 2024) into OND's
// monster schema (client/src/utils/monsters.js). No file or network access here — the CLI
// (build-srd-monsters.mjs) does the downloading, hashing and writing.
//
// Input is untrusted JSON from pinned, sha-checked URLs; it is only read, never executed.
import { createHash } from 'node:crypto';
import { validateMonster, xpMatchesCr, XP_BY_CR, crLabel, abilityMod } from '../../client/src/utils/monsters.js';

const SOURCE_BY_EDITION = { 2014: 'SRD 5.1', 2024: 'SRD 5.2' };
const ABILITY_SOURCE = { str: 'strength', dex: 'dexterity', con: 'constitution', int: 'intelligence', wis: 'wisdom', cha: 'charisma' };
const SPEED_KEYS = ['walk', 'fly', 'swim', 'climb', 'burrow'];
const SENSE_KEYS = ['darkvision', 'blindsight', 'tremorsense', 'truesight'];

/** Throws unless the sha256 of `data` (string or bytes) equals `expected`. */
export function checkSha256(data, expected, label = 'download') {
  const actual = createHash('sha256').update(data).digest('hex');
  if (actual !== String(expected).toLowerCase()) {
    throw new Error(`sha256 mismatch for ${label}: expected ${expected}, got ${actual}. Refusing to use it.`);
  }
  return actual;
}

const feet = (v) => {
  const m = String(v ?? '').match(/^\s*(\d+)/);
  return m ? Number(m[1]) : 0;
};

const titleSize = (size) => String(size ?? '')
  .split(/\s+/)
  .filter(Boolean)
  .map((w) => (w.toLowerCase() === 'or' ? 'or' : w[0].toUpperCase() + w.slice(1).toLowerCase()))
  .join(' ');

/**
 * AC from the 5e-bits `armor_class` entries: the highest entry that is not a spell or a
 * condition (Azer: natural 15 / armor 17 → 17). Spell and condition entries become notes
 * ("15 with mage armor", "11 while prone"). 2024 prints no note.
 */
export function acFromEntries(entries, edition) {
  const list = Array.isArray(entries) ? entries : [];
  const base = list.filter((e) => e && e.type !== 'spell' && e.type !== 'condition');
  const pool = base.length ? base : list;
  const ac = pool.reduce((max, e) => Math.max(max, Number(e?.value) || 0), 0);
  if (edition === '2024') return { ac, acNote: '' };
  const notes = [];
  for (const e of base) {
    if (e.type === 'natural') notes.push('natural armor');
    if (Array.isArray(e.armor)) for (const a of e.armor) if (a?.name) notes.push(String(a.name).toLowerCase());
    if (e.desc) notes.push(String(e.desc));
  }
  for (const e of list) {
    if (e?.type === 'spell' && e.spell?.name) notes.push(`${e.value} with ${String(e.spell.name).toLowerCase()}`);
    if (e?.type === 'condition' && e.condition?.name) notes.push(`${e.value} while ${String(e.condition.name).toLowerCase()}`);
  }
  return { ac, acNote: notes.join(', ') };
}

/** 5e-bits usage → OND feature usage, or null (at will / none). */
export function usageFrom(usage) {
  if (!usage || typeof usage !== 'object') return null;
  if (usage.type === 'recharge on roll' && Number.isFinite(Number(usage.min_value))) {
    return { kind: 'recharge', min: Number(usage.min_value) };
  }
  if (usage.type === 'per day' && Number.isFinite(Number(usage.times))) {
    const out = { kind: 'perDay', times: Number(usage.times) };
    if (Number.isFinite(Number(usage.times_in_lair)) && usage.times_in_lair != null) out.timesInLair = Number(usage.times_in_lair);
    return out;
  }
  if (usage.type === 'recharge after rest' && Array.isArray(usage.rest_types) && usage.rest_types.length) {
    return { kind: 'rest', rests: usage.rest_types.map(String) };
  }
  return null;
}

const levelOf = (baseSpellLevel, name) => {
  if (typeof baseSpellLevel === 'function') return baseSpellLevel(name);
  if (baseSpellLevel && typeof baseSpellLevel === 'object') return baseSpellLevel[String(name).toLowerCase()];
  return undefined;
};

/**
 * 2024 spell lists exist only as structured data. Lines grouped by usage, at will first, then
 * per day from most to fewest uses: 'At Will: A, B' / '2/Day Each: Fireball (level 4 version), X'.
 */
export function spellListText(spells, baseSpellLevel) {
  const groups = new Map();
  for (const s of Array.isArray(spells) ? spells : []) {
    const u = s?.usage;
    const times = u?.type === 'per day' && Number.isFinite(Number(u.times)) ? Number(u.times) : 0; // 0 = at will
    if (!groups.has(times)) groups.set(times, []);
    const base = levelOf(baseSpellLevel, s.name);
    let label = String(s.name);
    if (Number.isFinite(base) && Number(s.level) > base) label += ` (level ${s.level} version)`;
    if (s.notes) label += ` (${s.notes})`;
    groups.get(times).push(label);
  }
  const order = [...groups.keys()].sort((a, b) => (a === 0 ? -1 : b === 0 ? 1 : b - a));
  return order.map((times) => {
    const names = groups.get(times);
    const head = times === 0 ? 'At Will' : `${times}/Day${names.length > 1 ? ' Each' : ''}`;
    return `${head}: ${names.join(', ')}`;
  });
}

function convertFeature(f, edition, baseSpellLevel) {
  let desc = String(f?.desc ?? '').trim();
  const sc = f?.spellcasting;
  if (edition === '2024' && sc && Array.isArray(sc.spells) && sc.spells.length) {
    const lower = desc.toLowerCase();
    const namesNone = sc.spells.every((s) => !lower.includes(String(s.name).toLowerCase()));
    if (namesNone) desc = `${desc}\n${spellListText(sc.spells, baseSpellLevel).join('\n')}`;
  }
  const out = { name: String(f?.name ?? '').trim(), desc };
  if (Number.isFinite(Number(f?.attack_bonus)) && f.attack_bonus !== null) out.attackBonus = Number(f.attack_bonus);
  const damage = (Array.isArray(f?.damage) ? f.damage : [])
    .filter((d) => d && d.damage_dice)
    .map((d) => ({ dice: String(d.damage_dice).replace(/\s+/g, ''), type: String(d.damage_type?.index ?? d.damage_type?.name ?? '').toLowerCase() }));
  if (damage.length) out.damage = damage;
  if (f?.dc && Number.isFinite(Number(f.dc.dc_value)) && f.dc.dc_value !== null) {
    out.dc = { ability: String(f.dc.dc_type?.index ?? '').toLowerCase(), value: Number(f.dc.dc_value), success: String(f.dc.success_type ?? '') };
  }
  const usage = usageFrom(f?.usage);
  if (usage) out.usage = usage;
  return out;
}

const features = (list, edition, baseSpellLevel) => (Array.isArray(list) ? list : []).map((f) => convertFeature(f, edition, baseSpellLevel));

/**
 * Pinned corrections of 5e-bits transcription errors, by edition and source index. Each was checked
 * against a second source (2014: the printed stat block; 2024: Open5e's independent SRD 5.2.1
 * transcription). Applied after conversion and printed as corrections, like the 2014 XP fixes.
 *   skills: merged in; passivePerception: replaced; dropSaves: save keys that are not proficient.
 */
export const SOURCE_FIXES = {
  '2014': {
    'black-bear': { skills: { perception: 3 } },
    'swarm-of-ravens': { skills: { perception: 5 } },
    'half-red-dragon-veteran': { skills: { athletics: 5, perception: 2 } },
    'blink-dog': { passivePerception: 13 },
    spider: { passivePerception: 10 },
  },
  '2024': {
    'young-white-dragon': { dropSaves: ['int'] },
  },
};

function applySourceFix(m, fix, log) {
  if (!fix) return m;
  const out = { ...m };
  if (fix.skills) {
    out.skills = { ...m.skills, ...fix.skills };
    log?.push(`Skills corrected: ${m.name} (${m.edition}) + ${Object.entries(fix.skills).map(([k, v]) => `${k} +${v}`).join(', ')}`);
  }
  if (fix.passivePerception != null) {
    out.passivePerception = fix.passivePerception;
    log?.push(`Passive Perception corrected: ${m.name} (${m.edition}) ${m.passivePerception} → ${fix.passivePerception}`);
  }
  if (fix.dropSaves) {
    out.saves = Object.fromEntries(Object.entries(m.saves).filter(([k]) => !fix.dropSaves.includes(k)));
    log?.push(`Saves corrected: ${m.name} (${m.edition}) not proficient in ${fix.dropSaves.join(', ')}`);
  }
  return out;
}

/**
 * Stat-block consistency checks the validator does not make (warnings only): passive Perception
 * = 10 + Perception (or WIS mod), and every listed save = ability mod + PB.
 */
export function consistencyWarnings(m) {
  const w = [];
  const perception = Number.isFinite(m.skills?.perception) ? m.skills.perception : abilityMod(m.abilities?.wis);
  if (Number.isFinite(m.passivePerception) && m.passivePerception !== 10 + perception) {
    w.push(`passive Perception ${m.passivePerception} is not 10 + ${perception}`);
  }
  for (const [k, v] of Object.entries(m.saves || {})) {
    const expected = abilityMod(m.abilities?.[k]) + m.pb;
    if (v !== expected) w.push(`${k.toUpperCase()} save ${v} is not mod + PB (${expected})`);
  }
  return w;
}

/**
 * One 5e-bits record → one OND monster.
 * opts: { edition: '2014'|'2024', initiativeByKey (2024), baseSpellLevel (2024), log?: string[] }
 */
export function convertMonster(raw, { edition, initiativeByKey = {}, baseSpellLevel, log } = {}) {
  if (!SOURCE_BY_EDITION[edition]) throw new Error(`unknown edition ${edition}`);
  const key = String(raw.index);
  const { ac, acNote } = acFromEntries(raw.armor_class, edition);

  const speed = {};
  for (const k of SPEED_KEYS) speed[k] = feet(raw.speed?.[k]);
  speed.hover = raw.speed?.hover === true;

  const abilities = {};
  for (const [k, src] of Object.entries(ABILITY_SOURCE)) abilities[k] = Number(raw[src]);

  const saves = {};
  const skills = {};
  for (const p of Array.isArray(raw.proficiencies) ? raw.proficiencies : []) {
    const name = String(p?.proficiency?.name ?? '');
    const save = name.match(/^Saving Throw:\s*(\w+)/i);
    const skill = name.match(/^Skill:\s*(.+)$/i);
    if (save) saves[save[1].toLowerCase()] = Number(p.value);
    else if (skill) skills[skill[1].trim().toLowerCase()] = Number(p.value);
  }

  const senses = {};
  let sensesExtra = false;
  for (const k of SENSE_KEYS) {
    const v = raw.senses?.[k];
    senses[k] = feet(v);
    if (v != null && !/^\s*\d+ ft\.\s*$/.test(String(v))) sensesExtra = true;
  }

  const cr = Number(raw.challenge_rating);
  let xp = Number(raw.xp);
  if (edition === '2014' && !xpMatchesCr(cr, xp)) {
    const fixed = XP_BY_CR[cr];
    log?.push(`XP corrected: ${raw.name} (CR ${crLabel(cr)}) ${xp} → ${fixed}`);
    xp = fixed;
  }

  let initiative = null;
  if (edition === '2024') {
    initiative = initiativeByKey[key] ?? initiativeByKey[key.replace(/-[a-z]+$/, '')];
    if (!Number.isFinite(initiative)) throw new Error(`No 2024 initiative modifier for "${key}" in the Open5e source.`);
  }

  const legendaryActions = features(raw.legendary_actions, edition, baseSpellLevel);

  const m = {
    key,
    name: String(raw.name),
    edition,
    source: SOURCE_BY_EDITION[edition],
    size: titleSize(raw.size),
    creatureType: String(raw.type ?? '').toLowerCase(),
    subtype: edition === '2014' && raw.subtype ? String(raw.subtype) : '',
    alignment: String(raw.alignment ?? ''),
    ac,
    acNote,
    hp: Number(raw.hit_points),
    hpFormula: String(raw.hit_points_roll ?? raw.hit_dice ?? '').trim(),
    speed,
    abilities,
    initiative,
    saves,
    skills,
    vulnerabilities: (raw.damage_vulnerabilities || []).map(String),
    resistances: (raw.damage_resistances || []).map(String),
    immunities: (raw.damage_immunities || []).map(String),
    conditionImmunities: (raw.condition_immunities || []).map((c) => String(c?.name ?? c)),
    senses,
    passivePerception: Number(raw.senses?.passive_perception),
    languages: String(raw.languages ?? ''),
    cr,
    xp,
    xpInLair: Number.isFinite(Number(raw.xp_in_lair)) && raw.xp_in_lair != null ? Number(raw.xp_in_lair) : null,
    pb: Number(raw.proficiency_bonus),
    traits: features(raw.special_abilities, edition, baseSpellLevel),
    actions: features(raw.actions, edition, baseSpellLevel),
    bonusActions: features(raw.bonus_actions, edition, baseSpellLevel),
    reactions: features(raw.reactions, edition, baseSpellLevel),
    legendaryActions,
    legendaryUses: edition === '2014' && legendaryActions.length ? 3 : null,
    description: String(raw.desc ?? '').trim(),
    gear: String(raw.gear ?? '').trim(),
    forms: (Array.isArray(raw.forms) ? raw.forms : []).map((f) => String(f?.name ?? f)),
  };
  if (sensesExtra) {
    m.sensesText = SENSE_KEYS.filter((k) => raw.senses?.[k] != null).map((k) => `${k} ${String(raw.senses[k]).trim()}`).join(', ');
  }
  return applySourceFix(m, SOURCE_FIXES[edition]?.[key], log);
}

/**
 * Converts a whole edition. Throws on a count mismatch, a missing 2024 initiative, or any record
 * that fails validateMonster. Returns { monsters, corrections, warnings }.
 */
export function convertEdition(list, opts = {}) {
  if (!Array.isArray(list)) throw new Error('source is not a JSON array');
  if (opts.expectedCount != null && list.length !== opts.expectedCount) {
    throw new Error(`${opts.edition}: record count ${list.length}, expected ${opts.expectedCount}`);
  }
  const corrections = [];
  const warnings = [];
  const errors = [];
  const monsters = list.map((raw) => {
    const m = convertMonster(raw, { ...opts, log: corrections });
    const v = validateMonster(m);
    if (!v.ok) errors.push(`${m.name} (${m.key}): ${v.errors.join(' ')}`);
    for (const w of v.warnings) warnings.push(`${m.name}: ${w}`);
    for (const w of consistencyWarnings(m)) warnings.push(`${m.name}: ${w}`);
    return m;
  });
  if (errors.length) throw new Error(`${opts.edition}: ${errors.length} record(s) failed validation:\n${errors.join('\n')}`);
  return { monsters, corrections, warnings };
}

/** '[\n' + one JSON record per line (sorted by name) + '\n]\n' — deterministic, diff-friendly. */
export function serializeMonsters(list) {
  const sorted = [...list].sort((a, b) => String(a.name).localeCompare(String(b.name), 'en') || String(a.key ?? '').localeCompare(String(b.key ?? ''), 'en'));
  return `[\n${sorted.map((m) => JSON.stringify(m)).join(',\n')}\n]\n`;
}
