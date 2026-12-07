// node --test scripts/monsters/mm-parser.test.mjs
// Fixtures are SYNTHETIC: invented creatures and invented text in the stat-block layout, with
// OCR errors injected by hand. No Monster Manual text is ever committed (Increment 8 rule).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  linesFromBbox, cleanOcrLine, rejoinSplitWords, fixNumberedList, findStatBlocks, parseStatBlock,
  checkMonster, dedupeAgainstSrd, parseMonsterLines, normaliseName, cleanMonsterName,
} from './mm-parser.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const PAGE = readFileSync(join(here, 'fixtures/mm-synthetic-page.xhtml'), 'utf8');
const BLOCKS = readFileSync(join(here, 'fixtures/mm-synthetic-blocks.txt'), 'utf8');
const VOCAB = new Set(['failed', 'this', 'slashing', 'in', 'to', 'into']);
const PROVENANCE = 'Synthetic test text written for OND; not from any book.';

/** The blocks fixture → reading-order lines ({ page, column, text }). */
function fixtureLines(text) {
  const out = [];
  let page = 1;
  let column = 'left';
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const at = line.match(/^@page (\d+) (left|right)$/);
    if (at) { page = Number(at[1]); column = at[2]; continue; }
    out.push({ page, column, text: line });
  }
  return out;
}
const cleanedLines = () => fixtureLines(BLOCKS).map((l) => ({ ...l, text: rejoinSplitWords(cleanOcrLine(l.text), VOCAB) }));
const parsed = () => parseMonsterLines(fixtureLines(BLOCKS), { vocab: VOCAB, srdNames: new Map([['goblin', 'goblin']]) });
const byName = (list, name) => list.find((m) => m.name === name);
const allDescs = (m) => ['traits', 'actions', 'bonusActions', 'reactions', 'legendaryActions'].flatMap((k) => m[k].map((f) => f.desc));

test('fixtures carry the synthetic-provenance header in their first 3 lines', () => {
  for (const text of [PAGE, BLOCKS]) {
    assert.ok(text.split('\n').slice(0, 3).some((l) => l.includes(PROVENANCE)));
  }
});

test('linesFromBbox: left column before right, page numbers dropped, headings left, entities decoded', () => {
  const lines = linesFromBbox(PAGE);
  const texts = lines.map((l) => l.text);
  assert.deepEqual(lines.map((l) => `${l.page}/${l.column}`), ['1/left', '1/left', '1/left', '1/left', '1/right', '2/left']);
  assert.ok(texts.indexOf('Left column lower line') < texts.indexOf('Right column first'), 'xMin 50 / yMin 300 before xMin 320 / yMin 100');
  assert.ok(!texts.includes('12'), 'bottom-5% page number dropped');
  assert.equal(lines.find((l) => l.text === 'WIDE HEADING').column, 'left');
  assert.ok(texts.includes('Salt & Pepper'));
  assert.ok(texts.includes('STR DEX'), 'cells on one visual row merge left to right');
  assert.equal(texts[texts.length - 1], 'Page two left');
});

test('cleanOcrLine: each rule', () => {
  assert.equal(cleanOcrLine('(- 1)'), '(-1)');
  assert.equal(cleanOcrLine('11 ,500 XP'), '11,500 XP');
  assert.equal(cleanOcrLine('(l0d8)'), '(10d8)');
  assert.equal(cleanOcrLine('GO ft.'), '60 ft.');
  assert.equal(cleanOcrLine('30ft.'), '30 ft.');
  assert.equal(cleanOcrLine('range 80f320'), 'range 80/320');
  assert.equal(cleanOcrLine('word .'), 'word.');
  assert.equal(cleanOcrLine('Hit Points 45 (6d8 + l8)'), 'Hit Points 45 (6d8 + 18)');
  assert.equal(cleanOcrLine('STR DEX CON lnt WIS CHA'), 'STR DEX CON INT WIS CHA');
});

test('cleanOcrLine: labels and ordinary words untouched (rule 3 is numeric-shaped only)', () => {
  for (const s of ['Armor Class 15 (natural armor)', 'Challenge 5 (1,800 XP)', 'Idol', 'Imp', 'GOO', 'Speed 30 ft., fly 60 ft.']) {
    assert.equal(cleanOcrLine(s), s);
  }
});

test('rejoinSplitWords', () => {
  assert.equal(rejoinSplitWords('fa iled', VOCAB), 'failed');
  assert.equal(rejoinSplitWords('Th is', VOCAB), 'This');
  assert.equal(rejoinSplitWords('slash ing', VOCAB), 'slashing');
  assert.equal(rejoinSplitWords('in to', VOCAB), 'in to');
  assert.equal(rejoinSplitWords('1 0', VOCAB), '1 0');
  assert.equal(rejoinSplitWords('a, b', VOCAB), 'a, b');
});

test('fixNumberedList', () => {
  const bad = fixNumberedList('7. Alpha\n2. Beta');
  assert.equal(bad.text, '1. Alpha\n2. Beta');
  assert.equal(bad.warnings.length, 1);
  const good = fixNumberedList('1. Alpha\n2. Beta');
  assert.equal(good.text, '1. Alpha\n2. Beta');
  assert.equal(good.warnings.length, 0);
});

test('findStatBlocks + parseStatBlock: Lantern Moth', () => {
  const blocks = findStatBlocks(cleanedLines());
  assert.equal(blocks.length, 8);
  const { monster: m, errors } = parseStatBlock(blocks[0]);
  assert.deepEqual(errors, []);
  assert.equal(m.name, 'Lantern Moth');
  assert.equal(m.key, 'mm2014-lantern-moth');
  assert.equal(m.edition, '2014');
  assert.equal(m.source, 'MM 2014 (local)');
  assert.equal(m.initiative, null);
  assert.equal(m.page, 3);
  assert.equal(m.size, 'Small');
  assert.equal(m.creatureType, 'beast');
  assert.equal(m.ac, 13);
  assert.equal(m.acNote, 'natural armor');
  assert.equal(m.hp, 27);
  assert.equal(m.hpFormula, '6d6+6');
  assert.deepEqual(m.abilities, { str: 4, dex: 16, con: 12, int: 3, wis: 12, cha: 6 });
  assert.equal(m.speed.fly, 60);
  assert.equal(m.senses.darkvision, 30);
  assert.equal(m.passivePerception, 13);
  assert.deepEqual(m.skills, { perception: 3, stealth: 5 });
  assert.equal(m.cr, 4);
  assert.equal(m.xp, 1100);
  assert.equal(m.pb, 2);
  assert.deepEqual(m.traits.map((f) => f.name), ['Glow Dust', 'Paper Wings']);
  assert.deepEqual(m.actions.map((f) => f.name), ['Bite', 'Dust Cloud']);
});

test('the lore paragraph between blocks is in no feature', () => {
  for (const m of parsed().written) {
    assert.ok(!allDescs(m).some((d) => d.includes('forgotten teapots') || d.includes('KETTLE IMPS')), m.name);
  }
});

test('features: usage, attack bonus, damage, DC, legendary uses', () => {
  const { written } = parsed();
  const moth = byName(written, 'Lantern Moth');
  const imp = byName(written, 'Brass Kettle Imp');
  const wyrm = byName(written, 'Thornback Wyrm');
  assert.deepEqual(moth.actions.find((f) => f.name === 'Dust Cloud').usage, { kind: 'recharge', min: 5 });
  assert.deepEqual(imp.traits.find((f) => f.name === 'Steam Vent').usage, { kind: 'perDay', times: 3 });
  assert.ok(imp.traits.find((f) => f.name === 'Steam Vent').desc.startsWith('This imp'), 'Th is → This');
  const sting = imp.actions.find((f) => f.name === 'Sting');
  assert.equal(sting.attackBonus, 4);
  assert.deepEqual(sting.damage, [{ dice: '2d4+2', type: 'piercing' }]);
  const spray = imp.actions.find((f) => f.name === 'Scalding Spray');
  assert.equal(spray.dc.ability, 'dex');
  assert.equal(spray.dc.value, 13);
  assert.ok(spray.desc.includes('failed save'), 'fa iled → failed');
  assert.ok(imp.actions.find((f) => f.name === 'Spit Rivet').desc.includes('range 80/320 ft.'));
  assert.deepEqual(imp.resistances, ['cold', 'slashing damage from nonmagical weapons']);
  assert.ok(imp.traits.find((f) => f.name === 'Boiling Song').desc.includes('\n1. Whistle.'), '7. → 1.');
  assert.equal(wyrm.legendaryUses, 3);
  assert.deepEqual(wyrm.legendaryActions.map((f) => f.name), ['Thorn Volley', 'Lash (Costs 2 Actions)']);
  assert.deepEqual([moth.pb, imp.pb, wyrm.pb], [2, 3, 6]);
  assert.deepEqual([moth.cr, imp.cr, wyrm.cr], [4, 5, 17]);
  assert.equal(imp.xp, 1800);
});

test('a block with no name line → "name not found (page N)"', () => {
  const blocks = findStatBlocks(cleanedLines());
  const nameless = blocks.find((b) => b.page === 8);
  assert.equal(nameless.name, '');
  assert.deepEqual(nameless.errors, ['name not found (page 8)']);
  assert.ok(parsed().failed.some((f) => f.page === 8 && f.errors.includes('name not found (page 8)')));
});

test('a feature over 1,200 characters warns "may include lore text"', () => {
  const hound = byName(parsed().written, 'Gravel Hound');
  assert.ok(hound.parseWarnings.some((w) => w.includes('may include lore text')));
});

test('checkMonster: failures and warnings', () => {
  const { written, failed } = parsed();
  assert.ok(failed.some((f) => f.name === 'Mire Wisp'), 'missing ability row → failed');
  assert.ok(!byName(written, 'Mire Wisp'));
  assert.ok(failed.some((f) => f.name === 'Copper Gnat'), 'CR 7/3 → failed');
  assert.ok(!byName(written, 'Copper Gnat'));
  const hound = byName(written, 'Gravel Hound');
  assert.equal(hound.hpFormula, '10d8', '(l0d8) cleaned');
  assert.equal(hound.xp, 11500, '11 ,500 cleaned');
  assert.ok(hound.parseWarnings.some((w) => /^HP 60 /.test(w)), 'HP-inconsistent block written with an HP warning');
  assert.ok(hound.parseWarnings.some((w) => w.startsWith('WIS 14')), 'printed modifier mismatch warns');
  assert.equal(failed.length, 3);
  // Direct: a record with a bad score fails; a clean one has no warnings.
  const moth = byName(written, 'Lantern Moth');
  assert.equal(moth.parseWarnings, undefined);
  assert.equal(checkMonster({ ...moth, abilities: { ...moth.abilities, str: 40 } }).ok, false);
});

test('dedupeAgainstSrd: the SRD entry wins', () => {
  const srd = new Map([['goblin', 'goblin']]);
  const out = dedupeAgainstSrd([{ name: 'Goblin' }, { name: ' GOBLIN. ' }, { name: 'Lantern Moth' }], srd);
  assert.equal(out[0].duplicateOfSrd, 'goblin');
  assert.equal(out[1].duplicateOfSrd, 'goblin');
  assert.equal(out[2].duplicateOfSrd, undefined);
  assert.equal(normaliseName(' GOBLIN. '), 'goblin');
  const { written, duplicates, blocksFound } = parsed();
  assert.equal(byName(written, 'Goblin').duplicateOfSrd, 'goblin');
  assert.equal(duplicates.length, 1);
  assert.equal(blocksFound, 8);
  assert.equal(written.length, 5);
});

test('a nameless block whose AC, HP and six scores match exactly one SRD 5.1 entry becomes that SRD duplicate', () => {
  // Synthetic SRD record with the page-8 block's numbers (an invented creature).
  const srdRecords = [{ key: 'reed-wader', name: 'Reed Wader', ac: 11, hp: 9, abilities: { str: 10, dex: 12, con: 10, int: 10, wis: 11, cha: 10 } }];
  const r = parseMonsterLines(fixtureLines(BLOCKS), { vocab: VOCAB, srdNames: new Map([['goblin', 'goblin']]), srdRecords });
  const wader = r.written.find((m) => m.page === 8);
  assert.equal(wader.name, 'Reed Wader');
  assert.equal(wader.duplicateOfSrd, 'reed-wader');
  assert.ok(wader.parseWarnings.some((w) => w.includes('matched SRD 5.1')));
  assert.ok(!r.failed.some((f) => f.page === 8));
  assert.equal(r.duplicates.length, 2);
  // Two SRD entries with the same numbers → ambiguous → still failed.
  const twice = parseMonsterLines(fixtureLines(BLOCKS), { vocab: VOCAB, srdRecords: [...srdRecords, { ...srdRecords[0], key: 'other', name: 'Other' }] });
  assert.ok(twice.failed.some((f) => f.page === 8));
});

// Invented lines in the stat-block layout for the missing-heading cases (the real text layer
// sometimes drops the ACTIONS / LEGENDARY ACTIONS headings, like it drops some names).
const headless = (extra) => ({
  page: 12, name: 'Cinder Stag', errors: [],
  lines: [
    'Large monstrosity, unaligned', 'Armor Class 14 (natural armor)', 'Hit Points 52 (7d10 + 14)', 'Speed 50 ft.',
    'STR DEX CON INT WIS CHA', '18 (+4) 14 (+2) 14 (+2) 4 (-3) 12 (+1) 8 (-1)', 'Senses passive Perception 11', 'Languages —',
    'Challenge 3 (700 XP)',
    'Ember Coat. A creature that touches the stag takes 3 (1d6) fire damage.',
    'Multiattack. The stag makes two attacks: one with its antlers and one with its hooves.',
    'Antlers. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 9 (1d10 + 4) piercing damage.',
    'Hooves. Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 7 (1d6 + 4) bludgeoning damage.',
    ...extra,
  ].map((text) => ({ page: 12, column: 'left', text })),
});

test('a Unicode minus in the hit point formula is normalised (no spurious warning)', () => {
  const block = headless([]);
  block.lines = block.lines.map((l) => (l.text.startsWith('Hit Points') ? { ...l, text: 'Hit Points 5 (2d8 − 4)' } : l));
  const { monster: m, warnings } = parseStatBlock(block);
  assert.equal(m.hpFormula, '2d8-4');
  assert.ok(!warnings.includes('hit point formula not recognised'));
});

test('no ACTIONS heading in the text layer: actions start at Multiattack / the first attack', () => {
  const { monster: m, warnings } = parseStatBlock(headless([]));
  assert.deepEqual(m.traits.map((f) => f.name), ['Ember Coat']);
  assert.deepEqual(m.actions.map((f) => f.name), ['Multiattack', 'Antlers', 'Hooves']);
  assert.ok(warnings.some((w) => w.includes('no ACTIONS heading')));
});

test('no LEGENDARY ACTIONS heading: the "can take N legendary actions" intro opens the section', () => {
  const { monster: m } = parseStatBlock(headless([
    'The stag can take 2 legendary actions, choosing from the options below.',
    'Stamp. The stag makes one Hooves attack.',
  ]));
  assert.equal(m.legendaryUses, 2);
  assert.deepEqual(m.legendaryActions.map((f) => f.name), ['Stamp']);
  assert.deepEqual(m.actions.map((f) => f.name), ['Multiattack', 'Antlers', 'Hooves']);
});

test('a named block whose stats match exactly one SRD 5.1 entry under another name is that entry (SRD wins)', () => {
  const srdRecords = [{ key: 'thicket-hare', name: 'Thicket Hare', ac: 13, hp: 27, abilities: { str: 4, dex: 16, con: 12, int: 3, wis: 12, cha: 6 } }];
  const r = parseMonsterLines(fixtureLines(BLOCKS), { vocab: VOCAB, srdRecords });
  const moth = r.written.find((m) => m.name === 'Lantern Moth');
  assert.equal(moth.duplicateOfSrd, 'thicket-hare');
  assert.ok(moth.parseWarnings.some((w) => w.includes('Thicket Hare')));
});

test('cleanOcrLine: stat-line repairs found on real scans (shapes only, invented numbers)', () => {
  assert.equal(cleanOcrLine('Challenge4 (1,100XP)'), 'Challenge 4 (1,100 XP)');
  assert.equal(cleanOcrLine('Challenge 1/ 2 (100 XP)'), 'Challenge 1/2 (100 XP)');
  assert.equal(cleanOcrLine('Challenge ll (7,200 XP)'), 'Challenge 11 (7,200 XP)');
  assert.equal(cleanOcrLine('l Hit Points 40 (9d8)'), 'Hit Points 40 (9d8)');
  assert.equal(cleanOcrLine('• Armor Class 12'), 'Armor Class 12');
  assert.equal(cleanOcrLine('Hit Points 95 (10d1 2 + 30)'), 'Hit Points 95 (10d12 + 30)');
  // Ordinary text keeps its leading word and its numbers.
  assert.equal(cleanOcrLine('I hit the target 2 times.'), 'I hit the target 2 times.');
  assert.equal(cleanOcrLine('Roll 1d1 2 times.'), 'Roll 1d1 2 times.');
});

test('cleanOcrLine: ability-row repairs (invented numbers)', () => {
  assert.equal(cleanOcrLine('12 (+1) 8 (-1) 14 (+2) 3 (-4) 10 (+0) 5, (~ 3)'), '12 (+1) 8 (-1) 14 (+2) 3 (-4) 10 (+0) 5 (-3)');
  assert.equal(cleanOcrLine('20 (+S) 9 (-1) 16 (+3) 2. (-4) 10 (+0) 7 (-2)'), '20 (+5) 9 (-1) 16 (+3) 2 (-4) 10 (+0) 7 (-2)');
  assert.equal(cleanOcrLine(': STR DEX CON INT WIS CHA'), 'STR DEX CON INT WIS CHA');
  assert.equal(cleanOcrLine('Sentences keep their commas, (like this) and dots. (here)'), 'Sentences keep their commas, (like this) and dots. (here)');
});

test('cleanMonsterName: split drop caps joined, stray punctuation trimmed, noise rejected (invented names)', () => {
  assert.deepEqual(cleanMonsterName('B RAMBLEKIN'), { name: 'Bramblekin', warnings: [] });
  assert.deepEqual(cleanMonsterName('LaNTERN MoTH'), { name: 'Lantern Moth', warnings: [] });
  assert.deepEqual(cleanMonsterName("' THORN BACK IMP ."), { name: 'Thorn Back Imp', warnings: [] });
  const odd = cleanMonsterName('THORN:BACK IMP');
  assert.equal(odd.name, 'Thorn:back Imp');
  assert.ok(odd.warnings.some((w) => w.includes('name may be misread')));
  assert.equal(cleanMonsterName(";);'rj~;..!").name, '');
  assert.equal(cleanMonsterName('1\\x Hul-K 1\\t/\\c K').name, '');
  assert.deepEqual(cleanMonsterName('A BOG WITCH'), { name: 'A Bog Witch', warnings: [] });
});

test('a slash read as f/j in usage; a run-in ALL-CAPS lore heading ends the features (invented text)', () => {
  assert.equal(cleanOcrLine('Howl (1fDay). The stag howls.'), 'Howl (1/Day). The stag howls.');
  assert.equal(cleanOcrLine('3fday each: a spell'), '3/day each: a spell');
  const { monster: m } = parseStatBlock(headless([
    'HERD LORE. Cinder stags gather where old fires have burned out.',
    'Stamp. This line belongs to the lore, not to the stag.',
  ]));
  assert.deepEqual(m.actions.map((f) => f.name), ['Multiattack', 'Antlers', 'Hooves']);
});
