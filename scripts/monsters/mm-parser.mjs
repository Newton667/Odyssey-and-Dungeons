// Pure parser for a LOCAL import of the user's own 2014 Monster Manual PDF (import-mm2014.mjs).
//
// Input: the XHTML that `pdftotext -bbox-layout` writes. Output: monster records in OND's schema
// (client/src/utils/monsters.js) plus errors/warnings for the hand-fix report.
// Nothing here reads files; the CLI does the I/O and writes only into the gitignored
// server/data/local-monsters/. Tests use synthetic fixtures only (scripts/monsters/fixtures/).
//
// Steps: linesFromBbox → cleanOcrLine → rejoinSplitWords → findStatBlocks → parseStatBlock
//        → checkMonster → dedupeAgainstSrd. parseMonsterLines runs them all.

import {
  ABILITY_KEYS, CR_VALUES, abilityMod, hpAverage, parseBonusList, parseCr, pbForCr, xpMatchesCr, HP_FORMULA_RE,
} from '../../client/src/utils/monsters.js';

export const LOCAL_MM_SOURCE = 'MM 2014 (local)';
const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'];
const ABBR = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];
const ABILITY_NAMES = { strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha' };
const LONG_FEATURE = 1200;

// ── Step 1: columns ─────────────────────────────────────────────────────────

const unescapeHtml = (s) => String(s)
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&');

const GUTTER = 12;
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`));
  return m ? Number(m[1]) : NaN;
};

/**
 * Reading-order lines from `pdftotext -bbox-layout` XHTML: [{ page, column, text, y }].
 * Left column (xMin < page width / 2, less a 12 pt gutter allowance: right-column lines can start
 * a couple of points left of the middle; a full-width heading starts left too) before the right,
 * each sorted by yMin. Bbox lines in the same column whose yMin differs by ≤ 3 are one visual
 * line (the ability row comes out as one bbox line per cell) and are merged left to right.
 * Lines in the bottom 5 % of a page with at most 4 characters (page numbers) are dropped.
 */
export function linesFromBbox(xhtml) {
  const out = [];
  const pageRe = /<page\b([^>]*)>([\s\S]*?)<\/page>/g;
  let pm;
  let pageNo = 0;
  while ((pm = pageRe.exec(String(xhtml)))) {
    pageNo += 1;
    const width = attr(pm[1], 'width');
    const height = attr(pm[1], 'height');
    const cols = { left: [], right: [] };
    const lineRe = /<line\b([^>]*)>([\s\S]*?)<\/line>/g;
    let lm;
    while ((lm = lineRe.exec(pm[2]))) {
      const xMin = attr(lm[1], 'xMin');
      const yMin = attr(lm[1], 'yMin');
      const text = [...lm[2].matchAll(/<word\b[^>]*>([\s\S]*?)<\/word>/g)].map((w) => unescapeHtml(w[1]).trim()).filter(Boolean).join(' ');
      if (!text) continue;
      if (Number.isFinite(height) && yMin > height * 0.95 && text.length <= 4) continue;
      const column = !Number.isFinite(width) || xMin < width / 2 - GUTTER ? 'left' : 'right';
      cols[column].push({ xMin, yMin, text });
    }
    for (const column of ['left', 'right']) {
      const sorted = cols[column].sort((a, b) => a.yMin - b.yMin || a.xMin - b.xMin);
      const rows = [];
      for (const l of sorted) {
        const row = rows[rows.length - 1];
        if (row && Math.abs(l.yMin - row.y) <= 3) row.parts.push(l);
        else rows.push({ y: l.yMin, parts: [l] });
      }
      for (const r of rows) {
        out.push({ page: pageNo, column, y: r.y, text: r.parts.sort((a, b) => a.xMin - b.xMin).map((p) => p.text).join(' ') });
      }
    }
  }
  return out;
}

// ── Step 2: OCR cleanup ─────────────────────────────────────────────────────

/** Rule 1: dash and brace look-alikes in modifiers; `(- 1)` → `(-1)`, `{+4)` → `(+4)`. */
function fixModifierParens(s) {
  if (isAbilityScoreRow(s.replace(/\(\s*[~SO]\s*\d?/g, '(-1'))) {
    // Score row only: `~` read for a minus, `(+S)`, a stray `.`/`,` between a score and its modifier.
    s = s.replace(/\(\s*~\s*(\d)/g, '(-$1')
      .replace(/\(\s*([+-])\s*([SOolI])\s*\)/g, (_, sign, c) => `(${sign}${swapLookalikes(c)})`)
      .replace(/(\d)[.,]\s+\(/g, '$1 (');
  }
  return s
    .replace(/\{(\s*[+\-−–]\s*[\dlIOo])/g, '($1')
    .replace(/([+\-−–]\s*[\dlIOo]+\s*)\}/g, '$1)')
    .replace(/\(\s*[−–—]\s*(\d)/g, '(-$1')
    .replace(/\(\s*([+-])\s*(\d+)\s*\)/g, '($1$2)');
}

/** Rule 2: `11 ,500` → `11,500`. */
const fixThousands = (s) => s.replace(/(\d)\s+,(\d{3})/g, '$1,$2');

const LOOKALIKE_TOKEN = /^[0-9lI|iOoGS+\-−(),/]+$/;
const swapLookalikes = (t) => t.replace(/[lI|i]/g, '1').replace(/[Oo]/g, '0').replace(/G/g, '6').replace(/S/g, '5');
const NUMERIC_LINE = /^(Armor Class|Hit Points|Challenge)\b/;
const isAbilityHeader = (s) => s.split(/\s+/).filter((w) => ABBR.includes(w.toUpperCase()) || /^[l1|]NT$/i.test(w)).length >= 3;
const isAbilityScoreRow = (s) => (s.match(/\d+\s*\(\s*[+\-−–]?\s*\d+\s*\)/g) || []).length >= 2;
/** A line holding only ability abbreviations (a header row, or part of one split across columns). */
const isAbilityHeaderPart = (s) => { const w = s.trim().split(/\s+/); return w.length >= 1 && w.length <= 6 && w.every((x) => ABBR.includes(x.toUpperCase()) || /^[l1|]NT$/i.test(x)); };

/**
 * Rule 3: digit look-alikes inside numeric-shaped tokens only (a token of digits, look-alikes and
 * `+ - ( ) , /` with at least one real digit, not an ability abbreviation) when it is a dice
 * group, sits right before `ft.`, or is on the ability row / Armor Class / Hit Points /
 * Challenge line. A digit-free token directly before `ft.` (`GO ft.`) is the one exception.
 * Label words are never touched.
 */
function fixDigitLookalikes(s) {
  const scoreRow = isAbilityScoreRow(s);
  const numericLine = NUMERIC_LINE.test(s) || scoreRow;
  const tokens = s.split(/(\s+)/);
  for (let i = 0; i < tokens.length; i += 2) {
    const t = tokens[i];
    if (!t) continue;
    const next = tokens[i + 2] || '';
    const beforeFt = next === 'ft.' || next.startsWith('ft.') || /ft\.$/.test(t);
    const core = t.replace(/ft\.$/, '');
    if (ABBR.includes(core.toUpperCase())) continue;
    // A dice group: look-alike/digit run, `d`, look-alike/digit run, at least one real digit.
    const dice = core.match(/^(\(?)([0-9lI|iOoGS]*)d([0-9lI|iOoGS]+)(.*)$/);
    if (dice && /\d/.test(dice[2] + dice[3]) && (dice[4] === '' || LOOKALIKE_TOKEN.test(dice[4]))) {
      tokens[i] = dice[1] + swapLookalikes(dice[2]) + 'd' + swapLookalikes(dice[3]) + swapLookalikes(dice[4]) + t.slice(core.length);
      continue;
    }
    if (!LOOKALIKE_TOKEN.test(core)) continue;
    const hasDigit = /\d/.test(core);
    if (beforeFt && (hasDigit || /^[0-9lI|iOoGS]+$/.test(core))) tokens[i] = swapLookalikes(core) + t.slice(core.length);
    else if (hasDigit && numericLine) tokens[i] = swapLookalikes(core) + t.slice(core.length);
    // On a score row ("17 (+3) 14 (+2) … ll (+0)") a score or modifier may be all look-alikes.
    else if (scoreRow && /^\(?[+\-−]?[lI|iOo]{1,2}\)?$/.test(core)) tokens[i] = swapLookalikes(core) + t.slice(core.length);
  }
  return tokens.join('');
}

/** Rule 4: `30ft.` → `30 ft.`; `range 80f320` → `range 80/320`. */
const fixFeet = (s) => s.replace(/(\d+)ft\./g, '$1 ft.').replace(/range (\d+)f(\d+)/g, 'range $1/$2');

/** Rule 5: ability header look-alikes (`lnt` → `INT`), on the header row only. */
function fixAbilityHeader(s) {
  const bare = s.replace(/^[^A-Za-z]+\s*/, '');
  if (bare !== s && isAbilityHeader(bare)) s = bare;
  // An abbreviation split by OCR ("STR DEX CO N INT WIS CHA") is re-cut into threes.
  const squashed = s.replace(/\s+/g, '').toUpperCase().replace(/[L1|]NT/g, 'INT');
  if (squashed.length >= 3 && squashed.length <= 18 && squashed.length % 3 === 0) {
    const chunks = squashed.match(/.{3}/g);
    if (chunks.every((c) => ABBR.includes(c)) && s.trim().split(/\s+/).length > chunks.length) return chunks.join(' ');
  }
  if (!isAbilityHeader(s) && !isAbilityHeaderPart(s)) return s;
  return s.split(' ').map((w) => {
    if (/^[l1|I]NT$/i.test(w)) return 'INT';
    if (ABBR.includes(w.toUpperCase())) return w.toUpperCase();
    return w;
  }).join(' ');
}

/** Rule 6: no space before `.`, `,` or `;`. */
const fixSpaceBeforePunct = (s) => s.replace(/\s+([.,;])/g, '$1');

const STAT_LABEL = '(Armor Class|Hit Points|Speed|Saving Throws|Skills|Damage|Condition Immunities|Senses|Languages|Challenge)';

/**
 * Rule 8 (added): stat-line repairs — a 1–2 character fragment before a label (`l Hit Points`),
 * a label glued to its number (`Challenge4`, `1,100XP`), a split CR fraction (`1/ 2`), a
 * digit-free CR (`ll`), and hit dice split by a space (`17d1 2`) on the Hit Points line.
 */
function fixStatLines(s) {
  let t = s.replace(new RegExp(`^(?:[^A-Za-z0-9\\s]{1,2}|[lI1|])\\s+(?=${STAT_LABEL}\\b)`), '');
  t = t.replace(/^(Armor Class|Hit Points|Challenge)(\d)/, '$1 $2');
  if (/^Challenge\b/.test(t)) {
    t = t.replace(/(\d)\s*XP\)/, '$1 XP)').replace(/^Challenge (\d+)\/\s+(\d)/, 'Challenge $1/$2')
      .replace(/^Challenge ([lI|iOo0-9]{1,2})(?= \()/, (_, cr) => `Challenge ${swapLookalikes(cr)}`);
  }
  if (/^Hit Points\b/.test(t)) t = t.replace(/(\d+d\d)\s+(\d)(?=\s*[+\-)])/, '$1$2');
  return t;
}

/** Rule 7 (added): a slash read as `j`/`J`/`f` in `3jDay` / `1Jday` / `1fDay`. */
const fixSlashLookalike = (s) => s.replace(/\b(\d)\s?[jJfF]\s?([dD]ay)\b/g, '$1/$2');

/** Deterministic OCR cleanup of one line, rule by rule. */
export function cleanOcrLine(text) {
  let s = String(text ?? '').replace(/\s+/g, ' ').trim();
  s = fixModifierParens(s);
  s = fixThousands(s);
  s = fixDigitLookalikes(s);
  s = fixFeet(s);
  s = fixAbilityHeader(s);
  s = fixSpaceBeforePunct(s);
  s = fixSlashLookalike(s);
  s = fixStatLines(s);
  return s;
}

/** The vocabulary for rejoinSplitWords: lower-case alphabetic words found in the given texts. */
export function buildVocab(texts) {
  const vocab = new Set();
  for (const t of texts) {
    for (const raw of String(t ?? '').split(/\s+/)) {
      const w = raw.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '').toLowerCase();
      if (/^[a-z]+(?:'[a-z]+)?$/.test(w)) vocab.add(w);
    }
  }
  return vocab;
}

const WORDISH = /^[A-Za-z']+$/;
const MAX_JOIN = 4;

/**
 * Join OCR-split words: `fa iled` → `failed`. Tokens a b (up to four in a row) are joined when the
 * joined word is in `vocab` and at least one part is not. Never across numbers or punctuation:
 * only the first token may carry leading punctuation and only the last trailing punctuation.
 */
export function rejoinSplitWords(text, vocab) {
  const tokens = String(text ?? '').split(' ');
  const out = [];
  const parts = (t) => t.match(/^([^A-Za-z']*)([A-Za-z']*)([^A-Za-z']*)$/) || [t, '', '', ''];
  for (let i = 0; i < tokens.length; i++) {
    let joined = false;
    for (let k = Math.min(MAX_JOIN, tokens.length - i); k >= 2 && !joined; k--) {
      const group = tokens.slice(i, i + k).map(parts);
      const ok = group.every((g, j) => g[2] && WORDISH.test(g[2]) && (j === 0 || !g[1]) && (j === k - 1 || !g[3]));
      if (!ok) continue;
      const word = group.map((g) => g[2]).join('');
      if (!vocab.has(word.toLowerCase())) continue;
      if (group.every((g) => vocab.has(g[2].toLowerCase()))) continue;
      out.push(group[0][1] + word + group[k - 1][3]);
      i += k - 1;
      joined = true;
    }
    if (!joined) out.push(tokens[i]);
  }
  return out.join(' ');
}

/**
 * In a run of lines starting `N. `, renumber an item whose number breaks the sequence but fits
 * its position (`7.` before `2.` → `1.`). → { text, warnings }.
 */
export function fixNumberedList(desc) {
  const lines = String(desc ?? '').split('\n');
  const warnings = [];
  const num = (l) => { const m = l.match(/^(\d+)\. /); return m ? Number(m[1]) : null; };
  let i = 0;
  while (i < lines.length) {
    if (num(lines[i]) === null) { i++; continue; }
    let j = i;
    while (j < lines.length && num(lines[j]) !== null) j++;
    for (let p = i; p < j; p++) {
      const want = p - i + 1;
      const have = num(lines[p]);
      if (have === want) continue;
      const prevOk = p > i && num(lines[p - 1]) === want - 1;
      const nextOk = p + 1 < j && num(lines[p + 1]) === want + 1;
      if (prevOk || nextOk) {
        lines[p] = lines[p].replace(/^\d+\./, `${want}.`);
        warnings.push(`numbered list item ${have}. renumbered to ${want}.`);
      }
    }
    i = j;
  }
  return { text: lines.join('\n'), warnings };
}

// ── Step 3: stat blocks ─────────────────────────────────────────────────────

const SIZE_LINE = new RegExp(`^(${SIZES.join('|')})\\b[^,]*,\\s*\\S`);
const SECTION_HEADINGS = { ACTIONS: 'actions', REACTIONS: 'reactions', LEGENDARYACTIONS: 'legendaryActions', BONUSACTIONS: 'bonusActions' };
const sectionOf = (text) => {
  if (!isAllCaps(text)) return null;
  return SECTION_HEADINGS[text.replace(/[^A-Za-z]/g, '').toUpperCase()] || null;
};
function isAllCaps(text) {
  const letters = String(text).replace(/[^A-Za-z]/g, '');
  return letters.length >= 3 && letters === letters.toUpperCase();
}
const isLoreHeading = (text) => isAllCaps(text) && !sectionOf(text) && !isAbilityHeader(text) && !isAbilityHeaderPart(text);

/** 'GoBLIN Boss' → 'Goblin Boss'. */
export const toTitleCase = (s) => String(s).toLowerCase().split(/\s+/).filter(Boolean)
  .map((w, i) => (i > 0 && ['of', 'and', 'or', 'the', 'in'].includes(w) ? w : w.replace(/(^|[-(])([a-z])/g, (_, a, b) => a + b.toUpperCase())))
  .join(' ');

const NAME_OK = /[A-Za-z\s'’,()-]/;

/**
 * A stat-block name from the text layer → { name, warnings }. Trims stray punctuation, joins a
 * drop cap split from its word (`F LUMPH`-style → one word; the article `A` is left alone),
 * title-cases, and rejects noise (fewer than 3 letters, or over a quarter odd characters) as ''.
 */
export function cleanMonsterName(raw) {
  let t = String(raw ?? '').trim().replace(/^[^A-Za-z(]+|[^A-Za-z)]+$/g, '');
  const tokens = t.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && /^[B-Zb-z]$/.test(tokens[0]) && /^[A-Za-z]/.test(tokens[1])) tokens.splice(0, 2, tokens[0] + tokens[1]);
  t = tokens.join(' ');
  const chars = t.replace(/\s/g, '');
  const odd = [...chars].filter((c) => !NAME_OK.test(c)).length;
  if ((t.match(/[A-Za-z]/g) || []).length < 3 || odd / Math.max(1, chars.length) > 0.25) return { name: '', warnings: [] };
  return { name: toTitleCase(t), warnings: odd ? ['name may be misread — check it against the book'] : [] };
}

/**
 * Find stat blocks in reading-order lines. A block starts at a size line ("Medium humanoid
 * (goblinoid), neutral evil") followed within 3 lines by "Armor Class", and ends at the next
 * block start or a lore heading (an all-caps line that is not ACTIONS / REACTIONS / LEGENDARY
 * ACTIONS). → [{ page, name, errors, lines: [{ page, column, text }] }].
 */
export function findStatBlocks(lines) {
  const L = Array.isArray(lines) ? lines : [];
  const isStart = (i) => SIZE_LINE.test(L[i].text) && L.slice(i + 1, i + 4).some((l) => /^Armor Class\b/.test(l.text));
  const starts = [];
  for (let i = 0; i < L.length; i++) if (isStart(i)) starts.push(i);
  const blocks = [];
  starts.forEach((s, n) => {
    const limit = n + 1 < starts.length ? starts[n + 1] : L.length;
    let end = s + 1;
    while (end < limit && !isLoreHeading(L[end].text)) end++;
    // The name line of the next block is all caps and so ends this one; a mixed-case name line
    // right before the next size line must not be swallowed either.
    if (end === limit && n + 1 < starts.length && end - 1 > s && nameAt(L, starts[n + 1]) === end - 1) end -= 1;
    const start = L[s];
    const ni = nameAt(L, s);
    const { name, warnings } = ni === -1 ? { name: '', warnings: [] } : cleanMonsterName(L[ni].text);
    const errors = name ? [] : [`name not found (page ${start.page})`];
    blocks.push({ page: start.page, name, errors, warnings, lines: L.slice(s, end) });
  });
  return blocks;
}

/** Index of the name line for the size line at `s`: same column, within 2 lines, ≤ 40 chars, not ending in '.'. */
function nameAt(L, s) {
  for (let i = s - 1; i >= Math.max(0, s - 2); i--) {
    const l = L[i];
    if (l.page !== L[s].page || l.column !== L[s].column) return -1;
    const t = l.text.trim();
    if (t && t.length <= 40 && !t.endsWith('.') && /[A-Za-z]/.test(t) && !SIZE_LINE.test(t)) return i;
  }
  return -1;
}

// ── Step 3, then: one stat block → record ───────────────────────────────────

const LABELS = [
  ['Armor Class', 'ac'], ['Hit Points', 'hp'], ['Speed', 'speed'], ['Saving Throws', 'saves'], ['Skills', 'skills'],
  ['Damage Vulnerabilities', 'vulnerabilities'], ['Damage Resistances', 'resistances'], ['Damage Immunities', 'immunities'],
  ['Condition Immunities', 'conditionImmunities'], ['Senses', 'senses'], ['Languages', 'languages'], ['Challenge', 'challenge'],
];
const labelOf = (text) => LABELS.find(([l]) => text === l || text.startsWith(l + ' '));

export const slug = (s) => String(s).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

const FEATURE_START = /^((?:[A-Z][A-Za-z'’-]*|\d+\/Day)(?:\s+(?:[A-Z][A-Za-z'’-]*|of|and|or|the|in|to|a|an|with|from|on|for|by))*)\s*(\([^)]*\))?\.\s+(.*)$/;
const ATTACK_DESC = /^(Melee|Ranged|Melee or Ranged) (Weapon|Spell) Attack:/;
const LIST_LINE = /^(At will|Cantrips|\d+\/day|\d+(?:st|nd|rd|th) level|\d+\. )/i;

function usageFrom(paren) {
  const p = String(paren || '').replace(/[()]/g, '').trim();
  let m = p.match(/^Recharge\s+(\d)(?:\s*[–—-]\s*\d)?$/i);
  if (m) return { kind: 'recharge', min: Number(m[1]) };
  m = p.match(/^(\d+)\/Day(?:\s+each)?$/i);
  if (m) return { kind: 'perDay', times: Number(m[1]) };
  m = p.match(/^Recharges after a (Short or Long|Long|Short) Rest$/i);
  if (m) return { kind: 'rest', rests: m[1].toLowerCase().includes('short') ? (m[1].toLowerCase().includes('long') ? ['short', 'long'] : ['short']) : ['long'] };
  return null;
}

function enrichFeature(f) {
  const hit = f.desc.match(/([+-]\d+) to hit/);
  if (hit) f.attackBonus = Number(hit[1]);
  const dmg = [...f.desc.matchAll(/\d+\s*\((\d+d\d+(?:\s*[+-]\s*\d+)?)\)\s+([a-z]+)\s+damage/gi)]
    .map((m) => ({ dice: m[1].replace(/\s+/g, ''), type: m[2].toLowerCase() }));
  if (dmg.length) f.damage = dmg;
  const dc = f.desc.match(/DC\s*(\d+)\s+(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma)\s+saving throw/i);
  if (dc) f.dc = { ability: ABILITY_NAMES[dc[2].toLowerCase()], value: Number(dc[1]), success: /half as much damage/i.test(f.desc) ? 'half' : 'none' };
  return f;
}

function speedFrom(text) {
  const speed = { walk: 0, fly: 0, swim: 0, climb: 0, burrow: 0, hover: /\(hover\)/i.test(text) };
  const walk = text.match(/^\s*(\d+) ft\./);
  if (walk) speed.walk = Number(walk[1]);
  for (const k of ['fly', 'swim', 'climb', 'burrow']) {
    const m = text.match(new RegExp(`\\b${k}\\s+(\\d+) ft\\.`, 'i'));
    if (m) speed[k] = Number(m[1]);
  }
  return speed;
}

const damageList = (text) => String(text || '').split(';').map((s) => s.trim()).filter(Boolean)
  .flatMap((part) => (/\bfrom\b|\bthat\b|\bexcept\b/i.test(part) ? [part] : part.split(',').map((x) => x.trim()).filter(Boolean)));
const capFirst = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** One block → { monster, errors, warnings }. Never throws. */
export function parseStatBlock(block) {
  const errors = [...(block?.errors || [])];
  const warnings = [...(block?.warnings || [])];
  const lines = (block?.lines || []).map((l) => l.text);
  const sizeLine = lines[0] || '';
  const sm = sizeLine.match(/^(\w+)\s+(.*?),\s*(.*)$/) || [];
  const typeText = (sm[2] || '').trim();
  const tm = typeText.match(/^([^(]*?)\s*(?:\((.*)\))?$/) || [];
  const m = {
    key: block?.name ? 'mm2014-' + slug(block.name) : '', name: block?.name || '', edition: '2014', source: LOCAL_MM_SOURCE,
    size: sm[1] || '', creatureType: (tm[1] || typeText).trim(), subtype: (tm[2] || '').trim(), alignment: (sm[3] || '').trim(),
    ac: null, acNote: '', hp: null, hpFormula: '', speed: { walk: 0, fly: 0, swim: 0, climb: 0, burrow: 0, hover: false },
    abilities: {}, initiative: null, saves: {}, skills: {}, vulnerabilities: [], resistances: [], immunities: [], conditionImmunities: [],
    senses: { darkvision: 0, blindsight: 0, tremorsense: 0, truesight: 0 }, passivePerception: null, languages: '',
    cr: null, xp: null, xpInLair: null, pb: null, traits: [], actions: [], bonusActions: [], reactions: [], legendaryActions: [],
    legendaryUses: null, description: '', gear: '', forms: [], page: block?.page ?? null,
  };
  const printedMods = [];

  // Ability rows first: a header of abbreviations (whole, or split into parts — a wide stat block
  // puts STR DEX CON in one column and INT WIS CHA in the other) and the score pairs after it.
  const consumed = new Set();
  const modsByKey = {};
  for (let h = 1; h < lines.length; h++) {
    if (!isAbilityHeaderPart(lines[h])) continue;
    const abbrs = lines[h].trim().split(/\s+/).map((w) => (/^[l1|]NT$/i.test(w) ? 'int' : w.toLowerCase()));
    consumed.add(h);
    let n = 0;
    for (let r = h + 1; r < lines.length && r <= h + 3 && n < abbrs.length; r++) {
      const pairs = [...lines[r].matchAll(/(\d+)\s*\(\s*([+\-−–]?)\s*(\d+)\s*\)/g)];
      if (!pairs.length) break;
      consumed.add(r);
      for (const p of pairs) {
        if (n >= abbrs.length) break;
        const k = abbrs[n++];
        if (m.abilities[k] === undefined) { m.abilities[k] = Number(p[1]); modsByKey[k] = p[2] === '+' || !p[2] ? Number(p[3]) : -Number(p[3]); }
      }
    }
  }
  ABILITY_KEYS.forEach((k) => printedMods.push(modsByKey[k]));

  // Labelled lines (with their continuation lines) up to Challenge.
  const fields = {};
  let i = 1;
  let open = null;
  for (; i < lines.length; i++) {
    const t = lines[i];
    if (consumed.has(i)) { open = null; continue; }
    const lab = labelOf(t);
    if (lab) {
      fields[lab[1]] = t.slice(lab[0].length).trim();
      open = lab[1];
      if (lab[1] === 'challenge') { i++; break; }
      continue;
    }
    if (open && !sectionOf(t) && !FEATURE_START.test(t)) { fields[open] += ' ' + t; continue; }
    if (sectionOf(t) || FEATURE_START.test(t)) break; // no Challenge line; features start here
  }

  if (fields.ac !== undefined) {
    const a = fields.ac.match(/^(\d+)\s*(?:\((.*)\))?/);
    if (a) { m.ac = Number(a[1]); m.acNote = (a[2] || '').trim(); }
  }
  if (fields.hp !== undefined) {
    const h = fields.hp.match(/^(\d+)\s*(?:\(([^)]*)\))?/);
    // OCR may leave a Unicode minus or en dash in the formula: '(2d8 − 2)' → '2d8-2'.
    if (h) { m.hp = Number(h[1]); m.hpFormula = (h[2] || '').replace(/[−–]/g, '-').replace(/\s+/g, ''); }
  }
  if (fields.speed !== undefined) m.speed = speedFrom(fields.speed);
  if (fields.saves !== undefined) m.saves = parseBonusList(fields.saves);
  if (fields.skills !== undefined) m.skills = parseBonusList(fields.skills);
  for (const k of ['vulnerabilities', 'resistances', 'immunities']) if (fields[k] !== undefined) m[k] = damageList(fields[k]);
  if (fields.conditionImmunities !== undefined) m.conditionImmunities = fields.conditionImmunities.split(',').map((s) => capFirst(s.trim())).filter(Boolean);
  if (fields.senses !== undefined) {
    for (const k of Object.keys(m.senses)) {
      const s = fields.senses.match(new RegExp(`\\b${k}\\s+(\\d+) ft\\.`, 'i'));
      if (s) m.senses[k] = Number(s[1]);
    }
    const pp = fields.senses.match(/passive Perception\s+(\d+)/i);
    if (pp) m.passivePerception = Number(pp[1]);
  }
  if (fields.languages !== undefined) m.languages = /^[—–-]$/.test(fields.languages.trim()) ? '' : fields.languages.trim();
  if (fields.challenge !== undefined) {
    const c = fields.challenge.match(/^(\S+)\s*(?:\(([\d,]+)\s*XP\))?/);
    if (c) {
      m.cr = parseCr(c[1]);
      if (c[2]) m.xp = Number(c[2].replace(/,/g, ''));
      if (!CR_VALUES.includes(m.cr)) { m.crText = c[1]; m.cr = null; }
    }
  }
  if (m.cr !== null) m.pb = pbForCr(m.cr);

  // Features by section.
  let section = 'traits';
  let sawActions = false;
  let feat = null;
  const close = () => {
    if (!feat) return;
    const fixed = fixNumberedList(feat.desc.trim());
    feat.desc = fixed.text;
    warnings.push(...fixed.warnings.map((w) => `${feat.name}: ${w}`));
    if (feat.desc.length > LONG_FEATURE) warnings.push(`${feat.name}: may include lore text`);
    m[section].push(enrichFeature(feat));
    feat = null;
  };
  for (; i < lines.length; i++) {
    if (consumed.has(i)) continue;
    const t = lines[i];
    const sec = sectionOf(t);
    if (sec) { close(); section = sec; if (sec === 'actions') sawActions = true; continue; }
    const legendary = t.match(/can take (\d+) legendary actions/i);
    // The intro opens the legendary section even when the heading is missing from the text layer.
    if (legendary && (section !== 'legendaryActions' || !feat) && !FEATURE_START.test(t)) {
      close();
      section = 'legendaryActions';
      m.legendaryUses = Number(legendary[1]);
      continue;
    }
    if (section === 'legendaryActions' && !feat && m.legendaryUses !== null && !FEATURE_START.test(t)) continue; // rest of the intro
    const fs = t.match(FEATURE_START);
    // A run-in ALL-CAPS heading ("SOME LORE. Text…") is the book's lore, not a feature: stop.
    if (fs && isAllCaps(fs[1]) && fs[1].replace(/[^A-Za-z]/g, '').length >= 4) break;
    if (fs && fs[1].length <= 60) {
      close();
      feat = { name: fs[1] + (fs[2] && !usageFrom(fs[2]) ? ` ${fs[2]}` : ''), desc: fs[3] };
      const u = usageFrom(fs[2]);
      if (u) feat.usage = u;
      continue;
    }
    if (!feat) { warnings.push(`text outside any feature in ${section}`); continue; }
    if (/[A-Za-z]-$/.test(feat.desc) && /^[a-z]/.test(t)) feat.desc = feat.desc.slice(0, -1) + t;
    else feat.desc += (LIST_LINE.test(t) ? '\n' : ' ') + t;
  }
  close();
  // No ACTIONS heading in the text layer: actions start at Multiattack or the first attack.
  if (!sawActions && !m.actions.length) {
    const first = m.traits.findIndex((f) => /^Multiattack\b/.test(f.name) || ATTACK_DESC.test(f.desc));
    if (first !== -1) {
      m.actions = m.traits.splice(first);
      warnings.push(`no ACTIONS heading in the text layer; actions taken to start at ${m.actions[0].name}`);
    }
  }
  return { monster: m, errors, warnings, printedMods };
}

// ── Step 4: checks ──────────────────────────────────────────────────────────

/** → { ok, errors, warnings }. ok false = not written (goes to the report's Failed list). */
export function checkMonster(m, { printedMods = [] } = {}) {
  const errors = [];
  const warnings = [];
  if (!m?.name) errors.push('no name');
  const scores = ABILITY_KEYS.map((k) => m?.abilities?.[k]);
  if (scores.some((s) => typeof s !== 'number')) errors.push('fewer than six ability scores');
  else if (scores.some((s) => s < 1 || s > 30)) errors.push('an ability score is outside 1–30');
  if (!Number.isInteger(m?.ac) || m.ac < 1 || m.ac > 30) errors.push('Armor Class is not a whole number 1–30');
  if (typeof m?.hp !== 'number') errors.push('Hit Points missing');
  if (!CR_VALUES.includes(m?.cr)) errors.push(`challenge rating not recognised${m?.crText ? ` (${m.crText})` : ''}`);
  if (errors.length) return { ok: false, errors, warnings };

  ABILITY_KEYS.forEach((k, n) => {
    if (typeof printedMods[n] === 'number' && printedMods[n] !== abilityMod(m.abilities[k])) {
      warnings.push(`${k.toUpperCase()} ${m.abilities[k]}: printed modifier ${printedMods[n] >= 0 ? '+' : ''}${printedMods[n]} does not match the score`);
    }
  });
  if (!m.hpFormula || !HP_FORMULA_RE.test(m.hpFormula)) warnings.push('hit point formula not recognised');
  else {
    if (hpAverage(m.hpFormula) !== m.hp) warnings.push(`HP ${m.hp} is not the average of ${m.hpFormula} (${hpAverage(m.hpFormula)})`);
    const f = m.hpFormula.match(HP_FORMULA_RE);
    const n = f[1] === '' ? 1 : Number(f[1]);
    const k = f[4] ? Number(f[4]) * (f[3] === '-' ? -1 : 1) : 0;
    if (k !== n * abilityMod(m.abilities.con)) warnings.push(`HP bonus ${k} is not ${n} × CON modifier`);
  }
  if (m.xp === null || !xpMatchesCr(m.cr, m.xp)) warnings.push(`XP ${m.xp ?? '?'} does not match CR`);
  if (m.passivePerception !== null) {
    const want = 10 + (typeof m.skills?.perception === 'number' ? m.skills.perception : abilityMod(m.abilities.wis));
    if (m.passivePerception !== want) warnings.push(`passive Perception ${m.passivePerception} is not ${want}`);
  }
  if (!m.actions.length) warnings.push('no actions');
  return { ok: true, errors, warnings };
}

// ── Step 5: SRD duplicates ──────────────────────────────────────────────────

export const normaliseName = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();

/** Mark entries whose name SRD 5.1 also has. `srdNames`: Map normalised name → SRD key. The SRD entry wins. */
export function dedupeAgainstSrd(list, srdNames) {
  return (Array.isArray(list) ? list : []).map((m) => {
    const key = srdNames?.get?.(normaliseName(m.name));
    return key ? { ...m, duplicateOfSrd: key } : m;
  });
}

// ── Whole pipeline ──────────────────────────────────────────────────────────

const statSignature = (m) => [m?.ac, m?.hp, ...ABILITY_KEYS.map((k) => m?.abilities?.[k])].join('/');
const NAME_ERRORS = /^(name not found|no name)/;

/**
 * Lines → { blocksFound, written, failed, duplicates, warned }.
 * written: records to save (duplicates included, marked duplicateOfSrd); failed: { page, name,
 * errors, text } for the report.
 * srdRecords (optional): SRD 5.1 monsters. A block whose name is missing from the PDF's text layer
 * but whose AC, HP and six scores match exactly ONE of them is that SRD monster — kept as a
 * duplicate (hidden in the app) instead of failing. A heading-based guess was measured and rejected.
 */
export function parseMonsterLines(lines, { vocab = new Set(), srdNames = new Map(), srdRecords = [] } = {}) {
  const bySig = new Map();
  for (const r of srdRecords) { const k = statSignature(r); bySig.set(k, [...(bySig.get(k) || []), r]); }
  const cleaned = (lines || []).map((l) => ({ ...l, text: rejoinSplitWords(cleanOcrLine(l.text), vocab) })).filter((l) => l.text);
  const blocks = findStatBlocks(cleaned);
  const ok = [];
  const failed = [];
  for (const b of blocks) {
    const r = parseStatBlock(b);
    let c = checkMonster(r.monster, { printedMods: r.printedMods });
    let errors = [...r.errors, ...c.errors];
    const match = bySig.get(statSignature(r.monster));
    if (errors.length && errors.every((e) => NAME_ERRORS.test(e)) && match?.length === 1) {
      r.monster.name = match[0].name;
      r.monster.key = 'mm2014-' + slug(match[0].name);
      r.monster.duplicateOfSrd = match[0].key;
      r.warnings.push(`name not in the PDF's text layer; matched SRD 5.1 ${match[0].name} by AC, HP and ability scores`);
      c = checkMonster(r.monster, { printedMods: r.printedMods });
      errors = c.errors;
    }
    if (errors.length) {
      failed.push({ page: b.page, name: b.name, errors, text: b.lines.map((l) => l.text).join('\n') });
      continue;
    }
    const { crText: _crText, ...monster } = r.monster;
    const warnings = [...r.warnings, ...c.warnings];
    // Stats that match exactly one SRD 5.1 entry under another name: the text layer gave the wrong
    // name (e.g. a nearby sidebar heading). The SRD entry wins.
    if (!monster.duplicateOfSrd && !srdNames.get(normaliseName(monster.name)) && match?.length === 1
      && normaliseName(match[0].name) !== normaliseName(monster.name)) {
      monster.duplicateOfSrd = match[0].key;
      warnings.push(`stats match SRD 5.1 ${match[0].name} (AC, HP and ability scores); treated as that monster`);
    }
    if (warnings.length) monster.parseWarnings = warnings;
    ok.push(monster);
  }
  // Unique keys (a name printed twice gets -2, -3, …).
  const seen = new Map();
  for (const m of ok) {
    const n = (seen.get(m.key) || 0) + 1;
    seen.set(m.key, n);
    if (n > 1) m.key = `${m.key}-${n}`;
  }
  const written = dedupeAgainstSrd(ok, srdNames);
  return {
    blocksFound: blocks.length,
    written,
    failed,
    duplicates: written.filter((m) => m.duplicateOfSrd),
    warned: written.filter((m) => !m.duplicateOfSrd && m.parseWarnings?.length),
  };
}
