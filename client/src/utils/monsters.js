// Monster schema — the single record shape for SRD, homebrew and local monsters.
//
// This module must stay IMPORT-FREE: `homebrew.js` imports it, and plain Node loads
// `homebrew.js` (scripts/homebrew-inbox-check.mjs) as well as both monster converters
// (scripts/monsters/). An extensionless import anywhere in the chain breaks them.
//
// Record shape (see Docs/client-context-hooks-utils.md):
//   { key, name, edition: '2014'|'2024'|'', source, size, creatureType, subtype, alignment,
//     ac, acNote, hp, hpFormula, speed{walk,fly,swim,climb,burrow,hover}, abilities{str..cha},
//     initiative (printed modifier or null → DEX modifier), saves, skills,
//     vulnerabilities, resistances, immunities, conditionImmunities,
//     senses{darkvision,blindsight,tremorsense,truesight}, passivePerception, languages,
//     cr, xp, xpInLair, pb, traits, actions, bonusActions, reactions, legendaryActions,
//     legendaryUses, description, gear, forms,
//     optional: page, parseWarnings, duplicateOfSrd (local import), origin (homebrew copies) }
// The creature type is `creatureType`, never `type`: on homebrew records `type` is 'monster'.
// Feature: { name, desc, attackBonus?, damage?: [{ dice, type }], dc?: { ability, value, success },
//            usage?: { kind:'recharge', min } | { kind:'perDay', times, timesInLair? } | { kind:'rest', rests } }
// Optional `sensesText`: the printed Senses line when a sense carries extra words (SRD data only).

export const ABILITY_KEYS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
export const MONSTER_SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'];
export const FEATURE_LISTS = ['traits', 'actions', 'bonusActions', 'reactions', 'legendaryActions'];
const SPEED_KEYS = ['walk', 'fly', 'swim', 'climb', 'burrow'];
const SENSE_KEYS = ['darkvision', 'blindsight', 'tremorsense', 'truesight'];
const DAMAGE_LISTS = ['vulnerabilities', 'resistances', 'immunities', 'conditionImmunities'];
const EDITIONS = ['2014', '2024'];

export const abilityMod = (s) => Math.floor((Number(s) - 10) / 2);

// ── CR and XP ───────────────────────────────────────────────────────────────

export const CR_VALUES = [0, 0.125, 0.25, 0.5, ...Array.from({ length: 30 }, (_, i) => i + 1)];

const CR_FRACTIONS = { 0.125: '1/8', 0.25: '1/4', 0.5: '1/2' };

export function crLabel(cr) {
  const n = Number(cr);
  if (cr === null || cr === undefined || cr === '' || Number.isNaN(n)) return '—';
  return CR_FRACTIONS[n] || String(n);
}

/** '1/8' → 0.125, '17' → 17, 2 → 2. Anything unreadable → NaN. */
export function parseCr(text) {
  if (typeof text === 'number') return text;
  const s = String(text ?? '').trim();
  const frac = s.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (frac) return Number(frac[2]) === 0 ? NaN : Number(frac[1]) / Number(frac[2]);
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  return Number(s);
}

// CR 0 is 10 XP for a creature with an attack, 0 without one — both are accepted.
export const XP_BY_CR = {
  0: 10, 0.125: 25, 0.25: 50, 0.5: 100,
  1: 200, 2: 450, 3: 700, 4: 1100, 5: 1800, 6: 2300, 7: 2900, 8: 3900, 9: 5000, 10: 5900,
  11: 7200, 12: 8400, 13: 10000, 14: 11500, 15: 13000, 16: 15000, 17: 18000, 18: 20000,
  19: 22000, 20: 25000, 21: 33000, 22: 41000, 23: 50000, 24: 62000, 25: 75000, 26: 90000,
  27: 105000, 28: 120000, 29: 135000, 30: 155000,
};

export function xpMatchesCr(cr, xp) {
  const c = Number(cr);
  const x = Number(xp);
  if (Number.isNaN(c) || Number.isNaN(x) || !(c in XP_BY_CR)) return false;
  if (c === 0) return x === 0 || x === 10;
  return XP_BY_CR[c] === x;
}

/** Proficiency bonus by challenge rating (CR 0–4 → +2 … CR 29–30 → +9). */
export function pbForCr(cr) {
  const c = Number(cr);
  if (Number.isNaN(c) || c < 5) return 2;
  return Math.min(9, 2 + Math.floor((c - 1) / 4));
}

// ── HP ──────────────────────────────────────────────────────────────────────

export const HP_FORMULA_RE = /^\s*(\d*)d(\d+)(?:\s*([+-])\s*(\d+))?\s*$/i;

/** Average of 'NdM ± K' as printed in stat blocks: floor(N*(M+1)/2) + K, else null. */
export function hpAverage(formula) {
  const m = String(formula ?? '').match(HP_FORMULA_RE);
  if (!m) return null;
  const n = m[1] === '' ? 1 : Number(m[1]);
  const sides = Number(m[2]);
  const k = m[4] ? Number(m[4]) * (m[3] === '-' ? -1 : 1) : 0;
  return Math.floor((n * (sides + 1)) / 2) + k;
}

// ── Initiative and usage ────────────────────────────────────────────────────

export function initiativeModifier(m) {
  const printed = m?.initiative;
  if (typeof printed === 'number' && Number.isFinite(printed)) return printed;
  return abilityMod(m?.abilities?.dex ?? 10);
}

export function usageLabel(usage) {
  if (!usage || typeof usage !== 'object') return '';
  if (usage.kind === 'recharge') {
    const min = Number(usage.min);
    if (Number.isNaN(min)) return '';
    return min >= 6 ? 'Recharge 6' : `Recharge ${min}–6`;
  }
  if (usage.kind === 'perDay') {
    const times = Number(usage.times);
    if (Number.isNaN(times)) return '';
    const lair = num(usage.timesInLair);
    return lair === null ? `${times}/Day` : `${times}/Day, or ${lair}/Day in Lair`;
  }
  if (usage.kind === 'rest') {
    const rests = (Array.isArray(usage.rests) ? usage.rests : [])
      .map((r) => String(r).trim().toLowerCase())
      .filter(Boolean)
      .map((r) => r[0].toUpperCase() + r.slice(1));
    return rests.length ? `Recharges after a ${rests.join(' or ')} Rest` : '';
  }
  return '';
}

// ── Normalisation ───────────────────────────────────────────────────────────

const isBlank = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

/** A number or `fallback`. Never a falsy fallback: 0 stays 0. */
function num(v, fallback = null) {
  if (isBlank(v) || typeof v === 'boolean') return fallback;
  const n = Number(v);
  return Number.isNaN(n) || !Number.isFinite(n) ? fallback : n;
}

const str = (v) => (v === null || v === undefined ? '' : typeof v === 'string' ? v : String(v));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function strList(v) {
  if (typeof v === 'string') return v.split(',').map((s) => s.trim()).filter(Boolean);
  if (!Array.isArray(v)) return [];
  return v.map((s) => (typeof s === 'string' ? s.trim() : isObj(s) && typeof s.name === 'string' ? s.name.trim() : ''))
    .filter(Boolean);
}

function numMap(v) {
  const out = {};
  if (!isObj(v)) return out;
  for (const [k, val] of Object.entries(v)) {
    const n = num(val);
    if (n !== null) out[String(k).toLowerCase()] = n;
  }
  return out;
}

function normalizeUsage(u) {
  if (!isObj(u)) return null;
  if (u.kind === 'recharge') { const min = num(u.min); return min === null ? null : { kind: 'recharge', min }; }
  if (u.kind === 'perDay') {
    const times = num(u.times);
    if (times === null) return null;
    const lair = num(u.timesInLair);
    return lair === null ? { kind: 'perDay', times } : { kind: 'perDay', times, timesInLair: lair };
  }
  if (u.kind === 'rest') { const rests = strList(u.rests); return rests.length ? { kind: 'rest', rests } : null; }
  return null;
}

export function normalizeFeature(f) {
  if (typeof f === 'string') return f.trim() ? { name: f.trim(), desc: '' } : null;
  if (!isObj(f)) return null;
  const out = { name: str(f.name).trim(), desc: str(f.desc) };
  if (!out.name && !out.desc.trim()) return null;
  const ab = num(f.attackBonus);
  if (ab !== null) out.attackBonus = ab;
  if (Array.isArray(f.damage)) {
    const dmg = f.damage
      .filter((d) => isObj(d) && str(d.dice).trim())
      .map((d) => ({ dice: str(d.dice).trim(), type: str(d.type).trim() }));
    if (dmg.length) out.damage = dmg;
  }
  if (isObj(f.dc)) {
    const value = num(f.dc.value);
    if (value !== null) out.dc = { ability: str(f.dc.ability).toLowerCase(), value, success: str(f.dc.success) };
  }
  const usage = normalizeUsage(f.usage);
  if (usage) out.usage = usage;
  return out;
}

const featureList = (v) => (Array.isArray(v) ? v.map(normalizeFeature).filter(Boolean) : []);

/**
 * Tolerant normaliser for any monster record (SRD, homebrew, local import). Never throws;
 * returns null without a non-empty name. A missing or unknown edition becomes '' (both).
 */
export function normalizeMonster(raw) {
  if (!isObj(raw)) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) return null;

  const speedIn = isObj(raw.speed) ? raw.speed : {};
  const speed = {};
  for (const k of SPEED_KEYS) speed[k] = num(speedIn[k], 0);
  speed.hover = speedIn.hover === true;

  const abilitiesIn = isObj(raw.abilities) ? raw.abilities : {};
  const abilities = {};
  for (const k of ABILITY_KEYS) abilities[k] = num(abilitiesIn[k], 10);

  const sensesIn = isObj(raw.senses) ? raw.senses : {};
  const senses = {};
  for (const k of SENSE_KEYS) senses[k] = num(sensesIn[k], 0);

  const crNum = typeof raw.cr === 'string' ? parseCr(raw.cr) : num(raw.cr);
  const cr = crNum === null || Number.isNaN(crNum) ? null : crNum;

  const m = {
    key: str(raw.key),
    name,
    edition: EDITIONS.includes(raw.edition) ? raw.edition : '',
    source: str(raw.source),
    size: str(raw.size),
    creatureType: str(raw.creatureType).toLowerCase(),
    subtype: str(raw.subtype),
    alignment: str(raw.alignment),
    ac: num(raw.ac),
    acNote: str(raw.acNote),
    hp: num(raw.hp),
    hpFormula: str(raw.hpFormula).trim(),
    speed,
    abilities,
    initiative: num(raw.initiative),
    saves: numMap(raw.saves),
    skills: numMap(raw.skills),
    senses,
    passivePerception: num(raw.passivePerception),
    languages: str(raw.languages),
    cr,
    xp: num(raw.xp),
    xpInLair: num(raw.xpInLair),
    pb: num(raw.pb, pbForCr(cr)),
    legendaryUses: num(raw.legendaryUses),
    description: str(raw.description),
    gear: str(raw.gear),
    forms: strList(raw.forms),
  };
  for (const k of DAMAGE_LISTS) m[k] = strList(raw[k]);
  for (const k of FEATURE_LISTS) m[k] = featureList(raw[k]);

  // Senses with printed extras ("blind beyond this radius") keep the full line for display.
  if (typeof raw.sensesText === 'string' && raw.sensesText.trim()) m.sensesText = raw.sensesText;
  const page = num(raw.page);
  if (page !== null) m.page = page;
  if (Array.isArray(raw.parseWarnings)) m.parseWarnings = raw.parseWarnings.map(str).filter(Boolean);
  if (typeof raw.duplicateOfSrd === 'string' && raw.duplicateOfSrd) m.duplicateOfSrd = raw.duplicateOfSrd;
  if (typeof raw.origin === 'string' && raw.origin) m.origin = raw.origin;
  return m;
}

// ── Validation ──────────────────────────────────────────────────────────────

function intIn(v, lo, hi) {
  if (isBlank(v) || typeof v === 'boolean') return false;
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi;
}

/** Checks a monster record as it will be stored. Errors block a save; warnings do not. */
export function validateMonster(m) {
  const errors = [];
  const warnings = [];
  if (!isObj(m)) return { ok: false, errors: ['Not a monster record.'], warnings };

  if (typeof m.name !== 'string' || !m.name.trim()) errors.push('Name is required.');
  if (!intIn(m.ac, 1, 30)) errors.push('Armor Class must be a whole number from 1 to 30.');
  if (!intIn(m.hp, 1, 9999)) errors.push('Hit Points must be a whole number from 1 to 9999.');

  if (!isObj(m.abilities)) {
    errors.push('Ability scores are missing.');
  } else {
    for (const k of ABILITY_KEYS) {
      if (!intIn(m.abilities[k], 1, 30)) errors.push(`${k.toUpperCase()} must be a whole number from 1 to 30.`);
    }
  }

  const cr = typeof m.cr === 'string' ? parseCr(m.cr) : (isBlank(m.cr) ? NaN : Number(m.cr));
  if (!CR_VALUES.includes(cr)) errors.push('Challenge rating must be one of 0, 1/8, 1/4, 1/2 or 1–30.');

  const formula = str(m.hpFormula).trim();
  if (formula && !HP_FORMULA_RE.test(formula)) errors.push('Hit Dice must look like 2d6 or 7d10 + 21.');

  if (!isBlank(m.initiative) && !intIn(m.initiative, -10, 30)) {
    errors.push('Initiative must be blank or a whole number from -10 to 30.');
  }

  for (const list of FEATURE_LISTS) {
    const arr = m[list];
    if (arr === undefined || arr === null) continue;
    if (!Array.isArray(arr)) { errors.push(`${list} must be a list.`); continue; }
    arr.forEach((f, i) => {
      const named = typeof f === 'string' ? f.trim() : isObj(f) && typeof f.name === 'string' ? f.name.trim() : '';
      if (!named) errors.push(`${list} entry ${i + 1} needs a name.`);
    });
  }

  if (!Array.isArray(m.actions) || m.actions.length === 0) warnings.push('No actions.');
  if (!isBlank(m.xp) && CR_VALUES.includes(cr) && !xpMatchesCr(cr, m.xp)) {
    warnings.push(`XP ${m.xp} does not match CR ${crLabel(cr)} (${XP_BY_CR[cr]} XP).`);
  }
  const avg = hpAverage(formula);
  if (avg !== null && !isBlank(m.hp) && avg !== Number(m.hp)) {
    warnings.push(`Hit Points ${m.hp} differ from the average of ${formula} (${avg}).`);
  }
  return { ok: errors.length === 0, errors, warnings };
}

/** Records made from the user's own Monster Manual import never get a share code. */
export function canShareMonster(record) {
  return record?.origin !== 'mm2014-local';
}

/**
 * The Monsters page's editor state for a new opening of the form: `{ ...fields, seq }`, where `seq`
 * is new on every opening and is the form's React key. Keying by anything shared between openings
 * (a title such as "Customize Goblin") lets React keep the old form's contents while `base` (and so
 * `origin`) changes underneath it. Use as `setEditor((prev) => openEditor(prev, fields))`.
 */
export function openEditor(prev, fields) {
  return { ...fields, seq: (prev?.seq ?? 0) + 1 };
}

// ── Filtering and sorting ───────────────────────────────────────────────────

function sourceMatches(m, source) {
  if (!source || source === 'all') return true;
  const s = str(m.source);
  if (source === 'srd') return s.startsWith('SRD');
  if (source === 'homebrew') return s === 'Homebrew';
  return s === source;
}

/** Literal, case-insensitive filtering (never a RegExp from typed text). */
export function filterMonsters(list, { search = '', creatureType = '', size = '', crMin = null, crMax = null, source = '' } = {}) {
  const needle = str(search).trim().toLowerCase();
  const type = str(creatureType).toLowerCase();
  const sz = str(size).toLowerCase();
  const lo = num(crMin);
  const hi = num(crMax);
  return (Array.isArray(list) ? list : []).filter((m) => {
    if (!m) return false;
    if (needle && !str(m.name).toLowerCase().includes(needle)) return false;
    if (type && type !== 'all' && str(m.creatureType).toLowerCase() !== type) return false;
    if (sz && sz !== 'all' && !str(m.size).toLowerCase().includes(sz)) return false;
    const cr = Number(m.cr);
    if (lo !== null && !(cr >= lo)) return false;
    if (hi !== null && !(cr <= hi)) return false;
    return sourceMatches(m, source);
  });
}

const byName = (a, b) => str(a.name).localeCompare(str(b.name), 'en');

/** Returns a new array sorted by name or by CR (then name). */
export function sortMonsters(list, by = 'name') {
  const out = [...(Array.isArray(list) ? list : [])];
  if (by === 'cr') return out.sort((a, b) => (Number(a.cr) || 0) - (Number(b.cr) || 0) || byName(a, b));
  return out.sort(byName);
}

// ── Attribution (verbatim from the SRD PDFs' Legal Information pages) ───────

export const SRD_ATTRIBUTION = {
  2014: 'This work includes material taken from the System Reference Document 5.1 (“SRD 5.1”) by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.',
  2024: 'This work includes material from the System Reference Document 5.2 (“SRD 5.2”) by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.',
};

// Entries from the user's own Monster Manual PDF, imported on this computer only
// (scripts/monsters/import-mm2014.mjs → server/data/local-monsters/, served by /api/local-monsters).
export const LOCAL_MM_SOURCE = 'MM 2014 (local)';
export const LOCAL_MM_TITLE = 'From your own Monster Manual PDF on this computer — not part of OND, never shared.';
export const LOCAL_MM_NOTE = 'MM 2014 (local) entries come from your own copy of the Monster Manual on this computer. They are not part of OND, are never uploaded, and are only visible here.';

export const MONSTER_CHANGES_NOTE = "Stat blocks were converted into OND's data format by OND; the wording is unchanged apart from formatting, and 2024 spell lists are written out from the source's structured data.";

// ── Edition preference (Monsters page + initiative picker) ──────────────────

export const MONSTER_EDITION_KEY = 'ond-monster-edition';

export function getMonsterEditionPref() {
  try {
    return localStorage.getItem(MONSTER_EDITION_KEY) === '2024' ? '2024' : '2014';
  } catch {
    return '2014';
  }
}

export function setMonsterEditionPref(edition) {
  try {
    localStorage.setItem(MONSTER_EDITION_KEY, edition === '2024' ? '2024' : '2014');
  } catch {
    /* no storage (plain Node, private mode) — the choice just isn't remembered */
  }
}

// ── Stat block formatting and page merge (pure, so they can be tested) ─────

/** +2 / +0 / -1 */
export const formatModifier = (n) => {
  const v = Number(n) || 0;
  return v >= 0 ? `+${v}` : String(v);
};

/**
 * '+2' for any record with edition '2014' (SRD 5.1, the local MM import, homebrew made for 2014): the
 * 2014 books print no Initiative line, so this is the modifier the tracker rolls with. '+12 (22)' for
 * 2024 and for homebrew shown under both editions (edition ''): the 2024 format, modifier and 10 + mod.
 */
export const formatInitiative = (m) => {
  const mod = initiativeModifier(m);
  return m?.edition === '2014' ? formatModifier(mod) : `${formatModifier(mod)} (${10 + mod})`;
};

/** '14 (+2)' */
export const formatAbility = (score) => `${score} (${formatModifier(abilityMod(score))})`;

/**
 * The Monsters page list for one edition: the SRD list plus homebrew made for both editions
 * (`edition: ''`) or for this one. A new array (concat) — never pushes into the loaded list.
 */
export function monstersForEdition(srd, homebrew, edition) {
  const own = (Array.isArray(homebrew) ? homebrew : []).filter((m) => m && (!m.edition || m.edition === edition));
  return (Array.isArray(srd) ? srd : []).concat(own);
}

// ── Homebrew monster form helpers ───────────────────────────────────────────
// The form keeps numbers as numbers (NumInput) and the free-text lists as text:
// saves/skills as "Perception +4, Stealth +6", damage lists as "fire, cold".

/** 'Perception +4, Stealth +6' → { perception: 4, stealth: 6 }. Entries without a number are skipped. */
export function parseBonusList(text) {
  const out = {};
  for (const part of str(text).split(',')) {
    const m = part.trim().match(/^(.+?)\s*([+\-−–]?)\s*(\d+)$/);
    if (!m) continue;
    const name = m[1].trim().toLowerCase();
    if (!name) continue;
    const n = Number(m[3]);
    out[name] = m[2] && m[2] !== '+' ? -n : n;
  }
  return out;
}

const titleCase = (s) => str(s).split(' ').map((w) => (['of', 'and', 'or'].includes(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');

/** { perception: 4, stealth: -1 } → 'Perception +4, Stealth -1' */
export function formatBonusList(obj) {
  return Object.entries(isObj(obj) ? obj : {})
    .map(([k, v]) => `${titleCase(k)} ${Number(v) >= 0 ? '+' : '-'}${Math.abs(Number(v) || 0)}`)
    .join(', ');
}

/** 'fire, cold ,  poison' → ['fire', 'cold', 'poison'] */
export const parseList = (text) => str(text).split(',').map((s) => s.trim()).filter(Boolean);

/** '1d6+2 slashing, 2d4 fire' ⇄ [{ dice, type }] */
const parseDamageText = (text) => parseList(text)
  .map((p) => p.match(/^(\d*d\d+(?:\s*[+-]\s*\d+)?)\s*(.*)$/i))
  .filter(Boolean)
  .map((m) => ({ dice: m[1].replace(/\s+/g, ''), type: m[2].trim().toLowerCase() }));
const formatDamageText = (damage) => (Array.isArray(damage) ? damage : []).map((d) => `${d.dice}${d.type ? ` ${d.type}` : ''}`).join(', ');

export const FEATURE_USAGE_KINDS = ['', 'recharge', 'perDay', 'rest'];

export function emptyFeatureRow() {
  return { name: '', desc: '', attackBonus: null, damageText: '', usageKind: '', usageValue: null, usageRests: ['short', 'long'], timesInLair: null, dc: null };
}

function featureToRow(f) {
  const u = f.usage || {};
  return {
    ...emptyFeatureRow(),
    name: f.name,
    desc: f.desc,
    attackBonus: Number.isFinite(f.attackBonus) ? f.attackBonus : null,
    damageText: formatDamageText(f.damage),
    usageKind: u.kind || '',
    usageValue: u.kind === 'recharge' ? u.min : u.kind === 'perDay' ? u.times : null,
    usageRests: u.kind === 'rest' && Array.isArray(u.rests) ? [...u.rests] : ['short', 'long'],
    timesInLair: u.kind === 'perDay' && Number.isFinite(u.timesInLair) ? u.timesInLair : null,
    dc: f.dc ? { ...f.dc } : null, // no control on the form; carried through untouched
  };
}

function rowToFeature(r) {
  const f = { name: str(r.name).trim(), desc: str(r.desc) };
  const ab = num(r.attackBonus);
  if (ab !== null) f.attackBonus = ab;
  const damage = parseDamageText(r.damageText);
  if (damage.length) f.damage = damage;
  if (r.dc && isObj(r.dc)) f.dc = { ...r.dc };
  const v = num(r.usageValue);
  if (r.usageKind === 'recharge' && v !== null) f.usage = { kind: 'recharge', min: v };
  else if (r.usageKind === 'perDay' && v !== null) {
    f.usage = { kind: 'perDay', times: v };
    const lair = num(r.timesInLair);
    if (lair !== null) f.usage.timesInLair = lair;
  } else if (r.usageKind === 'rest') f.usage = { kind: 'rest', rests: strList(r.usageRests).length ? strList(r.usageRests) : ['short', 'long'] };
  return f;
}

export function emptyMonsterForm() {
  return {
    name: '', edition: '', size: 'Medium', creatureType: 'humanoid', subtype: '', alignment: '',
    ac: 10, acNote: '', hp: 10, hpFormula: '',
    speed: { walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0, hover: false },
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    initiative: null, savesText: '', skillsText: '',
    vulnerabilitiesText: '', resistancesText: '', immunitiesText: '', conditionImmunitiesText: '',
    senses: { darkvision: 0, blindsight: 0, tremorsense: 0, truesight: 0 },
    passivePerception: 10, languages: '',
    cr: 0, xp: 10, xpInLair: null, legendaryUses: null,
    traits: [], actions: [], bonusActions: [], reactions: [], legendaryActions: [],
    description: '', gear: '',
  };
}

/** A monster record (any source) → form state. */
export function monsterToForm(raw) {
  const m = normalizeMonster(raw) || normalizeMonster({ name: '?' });
  const form = {
    ...emptyMonsterForm(),
    name: isObj(raw) && typeof raw.name === 'string' ? raw.name : '',
    edition: m.edition, size: m.size, creatureType: m.creatureType, subtype: m.subtype, alignment: m.alignment,
    ac: m.ac, acNote: m.acNote, hp: m.hp, hpFormula: m.hpFormula,
    speed: { ...m.speed }, abilities: { ...m.abilities }, initiative: m.initiative,
    savesText: formatBonusList(m.saves), skillsText: formatBonusList(m.skills),
    vulnerabilitiesText: m.vulnerabilities.join(', '), resistancesText: m.resistances.join(', '),
    immunitiesText: m.immunities.join(', '), conditionImmunitiesText: m.conditionImmunities.join(', '),
    senses: { ...m.senses }, passivePerception: m.passivePerception, languages: m.languages,
    cr: m.cr, xp: m.xp, xpInLair: m.xpInLair, legendaryUses: m.legendaryUses,
    description: m.description, gear: m.gear,
  };
  for (const k of FEATURE_LISTS) form[k] = m[k].map(featureToRow);
  return form;
}

/**
 * Form state → a monster record for the homebrew store (`type` and ids are added by the caller).
 * `base` is the record being edited. Fields the form has no control for are carried over from it:
 * `origin` (so a copy of the user's own Monster Manual entry stays unshareable after an edit), `forms`
 * (e.g. a vampire's Bat Form) and `sensesText` (the printed Senses line with its extra words, such as
 * "blind beyond this radius"), the last only while every sense number is unchanged, or it would be stale.
 */
export function formToMonster(form, base) {
  const f = isObj(form) ? form : emptyMonsterForm();
  const cr = num(f.cr);
  const m = {
    name: str(f.name).trim(),
    edition: EDITIONS.includes(f.edition) ? f.edition : '',
    source: 'Homebrew',
    size: str(f.size), creatureType: str(f.creatureType).toLowerCase(), subtype: str(f.subtype), alignment: str(f.alignment),
    ac: num(f.ac), acNote: str(f.acNote), hp: num(f.hp), hpFormula: str(f.hpFormula).trim(),
    speed: {}, abilities: {},
    initiative: num(f.initiative),
    saves: parseBonusList(f.savesText), skills: parseBonusList(f.skillsText),
    vulnerabilities: parseList(f.vulnerabilitiesText), resistances: parseList(f.resistancesText),
    immunities: parseList(f.immunitiesText), conditionImmunities: parseList(f.conditionImmunitiesText),
    senses: {}, passivePerception: num(f.passivePerception), languages: str(f.languages),
    cr, xp: num(f.xp), xpInLair: num(f.xpInLair), pb: pbForCr(cr), legendaryUses: num(f.legendaryUses),
    description: str(f.description), gear: str(f.gear), forms: [],
  };
  for (const k of SPEED_KEYS) m.speed[k] = num(f.speed?.[k], 0);
  m.speed.hover = f.speed?.hover === true;
  for (const k of ABILITY_KEYS) m.abilities[k] = num(f.abilities?.[k]);
  for (const k of SENSE_KEYS) m.senses[k] = num(f.senses?.[k], 0);
  for (const k of FEATURE_LISTS) m[k] = (Array.isArray(f[k]) ? f[k] : []).map(rowToFeature);
  if (isObj(base)) {
    if (typeof base.origin === 'string' && base.origin) m.origin = base.origin;
    m.forms = strList(base.forms);
    if (typeof base.sensesText === 'string' && base.sensesText.trim()
      && SENSE_KEYS.every((k) => num(base.senses?.[k], 0) === m.senses[k])) m.sensesText = base.sensesText;
  }
  return m;
}

const deepCopy = (v) => JSON.parse(JSON.stringify(v));

/** "Customize": a homebrew draft copied from any monster (SRD or local import). */
export function customizeMonster(m) {
  const { key: _key, page: _page, parseWarnings: _pw, duplicateOfSrd: _dup, _id, _inboxId, createdAt, updatedAt, ...rest } = deepCopy(m || {});
  const out = { ...rest, name: `${str(rest.name)} (custom)`, edition: EDITIONS.includes(rest.edition) ? rest.edition : '', source: 'Homebrew' };
  if (m?.source === LOCAL_MM_SOURCE) out.origin = 'mm2014-local';
  return out;
}

const newHomebrewId = () => 'hb-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);

/** Duplicate a stored homebrew monster: new _id, " (Copy)", no inbox link, origin kept. */
export function duplicateMonsterRecord(raw) {
  const { _inboxId, ...copy } = deepCopy(raw || {});
  const now = new Date().toISOString();
  return { ...copy, name: `${str(copy.name) || 'Untitled'} (Copy)`, _id: newHomebrewId(), createdAt: now, updatedAt: now };
}
