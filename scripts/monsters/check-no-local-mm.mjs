#!/usr/bin/env node
// Leak check for the local Monster Manual import. Exit 1 if any passage (a sentence of 40+ characters)
// of server/data/local-monsters/ — every entry's feature text and description in mm2014.json, SRD
// duplicates included, and the raw block text in mm2014-report.md — appears in
//   (a) a file under client/dist/, (b) a git-tracked file or an untracked, not-ignored one (what a
//   commit could pick up), or (c) the staged diff.
// Passages that SRD 5.1/5.2 itself prints word for word (the bundled, CC-BY monster and spell
// text) are not counted: they ship legitimately and match many MM features exactly.
// A second net catches what whole sentences miss: 8-word shingles of the same text (lower case, any
// word with a digit as '#', PDF hyphen breaks joined, stat-line-only shingles ignored). A file is
// flagged for 3 consecutive matching shingles, a 10+ word stretch of the book's wording. Shingles the
// SRD text also contains (rendered as full stat blocks by statBlockText) are exempt.
// Names the file and a count, never quotes the text. Exit 0 with a note when there is no local file.
//   node scripts/monsters/check-no-local-mm.mjs
// Run it after an import, before writing docs/logs about it, before review and before any commit.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MIN = 40;
/** Words per shingle: long enough that ordinary wording does not collide, short enough to catch a clause. */
export const SHINGLE = 8;
/**
 * A file is flagged by shingles only for a run of this many consecutive matching shingles: 3
 * overlapping 8-word shingles are a 10-word run of the book's wording. Scattered single matches are
 * stock phrases ("when a creature starts its turn within # feet").
 */
export const SHINGLE_MIN_RUN = 3;
/**
 * Stat-block labels and terms. A shingle counts only with at least PROSE_MIN words outside this set
 * (and not '#'): stat lines are a fixed layout, not the book's prose, and vary too much to exempt.
 */
const STAT_WORDS = new Set(`armor class natural hit points speed ft walk climb fly swim burrow hover str dex con int wis cha
  saving throws throw skills senses darkvision blindsight tremorsense truesight passive perception languages
  challenge xp damage immunities resistances vulnerabilities condition and or from nonmagical weapons
  tiny small medium large huge gargantuan unaligned any alignment lawful neutral chaotic good evil
  acrobatics athletics deception history insight intimidation investigation arcana nature religion
  medicine performance persuasion sleight hand stealth survival animal handling
  acid bludgeoning cold fire force lightning necrotic piercing poison psychic radiant slashing thunder
  charmed exhaustion frightened grappled paralyzed petrified poisoned prone restrained stunned unconscious
  common understands telepathy actions reactions legendary`.split(/\s+/).filter(Boolean));
export const PROSE_MIN = 4;
const isProse = (sh) => sh.split(' ').filter((w) => w !== '#' && !STAT_WORDS.has(w)).length >= PROSE_MIN;
const LISTS = ['traits', 'actions', 'bonusActions', 'reactions', 'legendaryActions'];

/** Whitespace collapsed, so a re-wrapped copy still matches. */
export const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
/**
 * JSON/JS string escapes decoded first: `\n` in a tracked .json file is a line break in the text, and
 * `\u2019` (Python's default json.dump writes curly punctuation that way) is the character itself.
 */
// One pass, so an escaped backslash ("\\u2019", "\\n" in the file) stays a backslash and is not decoded again.
export const unescape = (s) => String(s ?? '').replace(/\\(u[0-9a-fA-F]{4}|[nrt"'`\\/])/g, (_, e) => {
  if (e.length === 5) return String.fromCharCode(parseInt(e.slice(1), 16));
  return 'nrt'.includes(e) ? ' ' : e;
});

/**
 * The passages of a text: its sentences of MIN+ characters (squashed). Matching by sentence means a
 * partial paste still counts, and SRD wording shared sentence by sentence is exempted precisely.
 */
export function passages(text) {
  return squash(text).split(/(?<=[.!?])\s+(?=["(A-Z0-9])/).filter((p) => p.length >= MIN);
}

/** The text of every fenced block in the import report (the raw text of blocks that failed to parse). */
export function reportBlocks(markdown) {
  return [...String(markdown ?? '').matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1]);
}

/**
 * → { needles: Set of squashed passages, srdIdentical: how many were skipped as SRD text }.
 * Every entry counts, SRD duplicates included: they are hidden in the app, but their text is still
 * the book's wherever it differs from the SRD. `extraTexts` are further raw texts (the report blocks).
 */
export function collectNeedles(entries, srdTexts = [], extraTexts = []) {
  const corpus = srdTexts.map(squash).join('\n');
  const needles = new Set();
  let srdIdentical = 0;
  const add = (text) => {
    for (const p of passages(text)) {
      if (needles.has(p)) continue;
      if (corpus.includes(p)) { srdIdentical++; continue; }
      needles.add(p);
    }
  };
  for (const m of Array.isArray(entries) ? entries : []) {
    if (!m) continue;
    add(m.description);
    for (const list of LISTS) for (const f of m[list] || []) add(f?.desc);
  }
  for (const t of extraTexts) add(t);
  return { needles, srdIdentical };
}

/**
 * Normalised words of a text: lower case, punctuation stripped, and PDF hyphenation joined
 * ("wan- ders" → "wanders"), so a cleaned-up copy of a hyphen-broken line still matches.
 */
export function words(text) {
  const joined = String(text ?? '').replace(/(\p{L})-\s+(\p{Ll})/gu, '$1$2');
  // Any word with a digit becomes '#': stat-block wording repeats with other numbers ("DC 13
  // Constitution saving throw", "20-foot radius"), and OCR mangles numbers ("80f320").
  return joined.toLowerCase().split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '').replace(/^.*\p{N}.*$/u, '#')).filter(Boolean);
}

/** Every run of SHINGLE consecutive words, joined by single spaces. */
export function shingles(text) {
  const w = words(text);
  const out = [];
  for (let i = 0; i + SHINGLE <= w.length; i++) out.push(w.slice(i, i + SHINGLE).join(' '));
  return out;
}

/**
 * Word shingles of the same texts collectNeedles reads, minus every shingle the bundled SRD text
 * also contains. They catch what sentence passages miss: one clause copied out of a long run-on
 * stat line, a sentence split at an unusual boundary, or a copy with its hyphen breaks cleaned up.
 */
export function collectShingles(entries, srdTexts = [], extraTexts = []) {
  const srd = new Set(srdTexts.flatMap((t) => shingles(t)));
  const out = new Set();
  const add = (text) => { for (const sh of shingles(text)) if (!srd.has(sh) && isProse(sh)) out.add(sh); };
  for (const m of Array.isArray(entries) ? entries : []) {
    if (!m) continue;
    add(m.description);
    for (const list of LISTS) for (const f of m[list] || []) add(f?.desc);
  }
  for (const t of extraTexts) add(t);
  return out;
}

/**
 * How many distinct import shingles occur in `text` inside runs of at least SHINGLE_MIN_RUN
 * consecutive matching shingles (a 10+ word stretch of the book's wording); 0 when there is none.
 */
export function shingleHits(text, set) {
  if (!set?.size) return 0;
  const seen = new Set();
  let run = [];
  const close = () => { if (run.length >= SHINGLE_MIN_RUN) for (const sh of run) seen.add(sh); run = []; };
  for (const sh of shingles(unescape(text))) {
    if (set.has(sh)) run.push(sh); else close();
  }
  close();
  return seen.size;
}

/**
 * An SRD record's stat block as running text, in the printed order, so the stock wording of stat
 * lines (headers, Armor Class / Hit Points lines, the ability row, Senses, Languages, damage lines,
 * section headings) counts as SRD text for the shingle check.
 */
export function statBlockText(m) {
  if (!m) return '';
  const list = (label, v) => (Array.isArray(v) && v.length ? `${label} ${v.join(', ')}` : '');
  const bonus = (label, o) => (o && Object.keys(o).length ? `${label} ${Object.entries(o).map(([k, v]) => `${k} +${v}`).join(', ')}` : '');
  const ab = m.abilities || {};
  const feats = (title, fs) => (Array.isArray(fs) && fs.length ? `${title} ${fs.map((f) => `${f.name}. ${f.desc}`).join(' ')}` : '');
  return [
    `${m.size} ${m.creatureType}${m.subtype ? ` (${m.subtype})` : ''}, ${m.alignment}`,
    `Armor Class ${m.ac}${m.acNote ? ` (${m.acNote})` : ''}`,
    `Hit Points ${m.hp}${m.hpFormula ? ` (${m.hpFormula})` : ''}`,
    `Speed ${Object.entries(m.speed || {}).filter(([, v]) => typeof v === 'number' && v).map(([k, v]) => (k === 'walk' ? `${v} ft.` : `${k} ${v} ft.`)).join(', ')}`,
    'STR DEX CON INT WIS CHA',
    ['str', 'dex', 'con', 'int', 'wis', 'cha'].map((k) => `${ab[k]} (${Math.floor((ab[k] - 10) / 2)})`).join(' '),
    bonus('Saving Throws', m.saves), bonus('Skills', m.skills),
    list('Damage Vulnerabilities', m.vulnerabilities), list('Damage Resistances', m.resistances),
    list('Damage Immunities', m.immunities), list('Condition Immunities', m.conditionImmunities),
    `Senses ${m.sensesText || ''} passive Perception ${m.passivePerception}`,
    `Languages ${m.languages || ''}`,
    `Challenge ${m.cr} (${m.xp} XP)`,
    feats('', m.traits), feats('Actions', m.actions), feats('Bonus Actions', m.bonusActions),
    feats('Reactions', m.reactions), feats('Legendary Actions', m.legendaryActions),
    m.description || '',
  ].filter(Boolean).join(' ');
}

/** How many needles occur in `text`. */
export function findInText(text, needles) {
  const hay = squash(unescape(text));
  let hits = 0;
  for (const n of needles) if (hay.includes(n)) hits++;
  return hits;
}

/**
 * Appends "label (N matching passages, M matching 8-word shingles)" to `found` when there is a hit:
 * a whole sentence passage, or (when a shingle set is given) a run of SHINGLE_MIN_RUN consecutive
 * matching shingles. Never the text itself.
 */
export function scanText(label, text, needles, found, shingleSet = null) {
  const hits = findInText(text, needles);
  const sh = shingleHits(text, shingleSet);
  if (!hits && !sh) return;
  const parts = [];
  if (hits) parts.push(`${hits} matching passage${hits === 1 ? '' : 's'}`);
  if (sh) parts.push(`${sh} matching ${SHINGLE}-word shingle${sh === 1 ? '' : 's'}`);
  found.push(`${label} (${parts.join(', ')})`);
}

/**
 * SRD 5.1 wording the bundled data files do not carry, because OND writes it itself
 * (MonsterStatBlock's 2014 legendary-actions intro, printed in every legendary SRD 5.1 stat block).
 */
export const SRD_BOILERPLATE = [
  "Only one legendary action option can be used at a time and only at the end of another creature's turn.",
  "The dragon can take 3 legendary actions, choosing from the options below. Only one legendary action option can be used at a time and only at the end of another creature's turn. The dragon regains spent legendary actions at the start of its turn.",
];

function srdTexts(root) {
  const out = [...SRD_BOILERPLATE];
  for (const f of ['monsters-2014.json', 'monsters-2024.json']) {
    const p = path.join(root, 'client/src/data', f);
    if (!fs.existsSync(p)) continue;
    for (const m of JSON.parse(fs.readFileSync(p, 'utf8'))) {
      out.push(m.description, statBlockText(m));
      for (const list of LISTS) for (const x of m[list] || []) out.push(x.desc);
    }
  }
  const spells = path.join(root, 'client/src/data/spells.json');
  if (fs.existsSync(spells)) for (const s of JSON.parse(fs.readFileSync(spells, 'utf8'))) out.push(s.description, s.higherLevels);
  return out;
}

const isText = (buf) => !buf.subarray(0, 8000).includes(0);
function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.isFile()) out.push(p);
  }
  return out;
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const local = path.join(process.env.OND_LOCAL_MONSTERS_DIR || path.join(root, 'server/data/local-monsters'), 'mm2014.json');
  if (!fs.existsSync(local)) {
    console.log('No local Monster Manual import (server/data/local-monsters/mm2014.json) — nothing to check.');
    return 0;
  }
  let entries;
  try {
    entries = JSON.parse(fs.readFileSync(local, 'utf8'));
  } catch (err) {
    console.error(`Could not read ${path.relative(root, local)}: ${err.message}`);
    return 2;
  }
  const reportPath = path.join(path.dirname(local), 'mm2014-report.md');
  const blocks = fs.existsSync(reportPath) ? reportBlocks(fs.readFileSync(reportPath, 'utf8')) : [];
  const srd = srdTexts(root);
  const { needles, srdIdentical } = collectNeedles(entries, srd, blocks);
  const shingleSet = collectShingles(entries, srd, blocks);
  const found = [];
  // (a) the built client
  for (const f of walk(path.join(root, 'client/dist'))) {
    const buf = fs.readFileSync(f);
    if (isText(buf)) scanText(path.relative(root, f), buf.toString('utf8'), needles, found, shingleSet);
  }
  // (b) every tracked file, and every untracked file git would offer to commit (not ignored)
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  for (const rel of git(['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0').filter(Boolean)) {
    const f = path.join(root, rel);
    if (!fs.existsSync(f) || !fs.statSync(f).isFile()) continue;
    const buf = fs.readFileSync(f);
    if (isText(buf)) scanText(rel, buf.toString('utf8'), needles, found, shingleSet);
  }
  // (c) the staged diff
  scanText('staged changes (git diff --cached)', git(['diff', '--cached']), needles, found, shingleSet);

  console.log(`Checked ${needles.size} passages and ${shingleSet.size} ${SHINGLE}-word shingles from the local import and its report against client/dist, tracked and committable files and staged changes `
    + `(${srdIdentical} more are printed word for word in the bundled SRD text and were not counted).`);
  if (found.length) {
    console.error('Monster Manual text found in:');
    for (const f of found) console.error(`  - ${f}`);
    console.error('Remove it before committing. The local import must stay in server/data/local-monsters/.');
    return 1;
  }
  console.log('OK — no Monster Manual text outside server/data/local-monsters/.');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exit(main());
