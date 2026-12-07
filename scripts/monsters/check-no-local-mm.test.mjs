// node --test scripts/monsters/check-no-local-mm.test.mjs
// The leak check's pure core. All text here is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectNeedles, findInText, scanText, passages, reportBlocks, SRD_BOILERPLATE, unescape,
  words, shingles, collectShingles, shingleHits, statBlockText, SHINGLE,
} from './check-no-local-mm.mjs';

const entries = [
  { name: 'Lantern Moth', actions: [{ name: 'Dust Cloud', desc: 'The moth beats its wings and a cloud of\nglittering dust fills the air around it.' }] },
  { name: 'Goblin', duplicateOfSrd: 'goblin', actions: [{ name: 'Pot Lid Bash', desc: 'A long invented passage that belongs to an SRD duplicate entry.' }] },
  { name: 'Brass Kettle Imp', traits: [{ name: 'Shared', desc: 'This invented sentence is also printed in the bundled SRD text corpus.' }, { name: 'Short', desc: 'Too short to count.' }] },
];
const srdTexts = ['Some SRD text. This invented sentence is also printed in the bundled SRD text corpus. More.'];

test('collectNeedles: 40+ character sentences, SRD duplicates included, SRD-identical text excluded', () => {
  const { needles, srdIdentical } = collectNeedles(entries, srdTexts);
  assert.deepEqual([...needles].sort(), [
    'A long invented passage that belongs to an SRD duplicate entry.',
    'The moth beats its wings and a cloud of glittering dust fills the air around it.',
  ]);
  assert.equal(srdIdentical, 1);
});

test('collectNeedles: descriptions and report blocks count too', () => {
  const { needles } = collectNeedles(
    [{ name: 'Lantern Moth', description: 'Lantern moths gather where candles burn late into the night. Short one.' }],
    [],
    ['Armor Class 12\nThe invented failed block wanders the marsh at dusk looking for lamps.'],
  );
  assert.ok(needles.has('Lantern moths gather where candles burn late into the night.'));
  assert.ok(needles.has('Armor Class 12 The invented failed block wanders the marsh at dusk looking for lamps.'));
  assert.ok(![...needles].some((n) => n.startsWith('Short one')));
});

test('passages: a partial paste of one sentence is still caught', () => {
  const text = 'First invented sentence that is long enough to count here. Second invented sentence, also long enough to count.';
  assert.equal(passages(text).length, 2);
  const { needles } = collectNeedles([{ name: 'X', traits: [{ name: 'T', desc: text }] }]);
  assert.equal(findInText('notes: Second invented sentence, also long enough to count. end', needles), 1);
});

test('reportBlocks returns the text of each fenced block', () => {
  const md = '# Report\n\n### ? (page 9)\n\n- name not found\n\n```\nline one\nline two\n```\n\n```text\nother\n```\n';
  assert.deepEqual(reportBlocks(md), ['line one\nline two\n', 'other\n']);
});

test('SRD boilerplate is exempt', () => {
  const { needles, srdIdentical } = collectNeedles([{ name: 'X', legendaryActions: [{ name: 'L', desc: SRD_BOILERPLATE[0] }] }], SRD_BOILERPLATE);
  assert.equal(needles.size, 0);
  assert.equal(srdIdentical, 1);
});

test('findInText: matches across re-wrapping and JSON escapes', () => {
  const { needles } = collectNeedles(entries, srdTexts);
  assert.equal(findInText('x The moth beats its wings and a cloud of glittering dust fills the air around it. y', needles), 1);
  assert.equal(findInText('"desc": "The moth beats its wings and a cloud of\\nglittering dust fills the air around it."', needles), 1);
  assert.equal(findInText('`The moth beats its wings and a cloud of\n   glittering dust fills the air around it.`', needles), 1);
  assert.equal(findInText('nothing to see here', needles), 0);
});

test('scanText reports the label and a count, never the text', () => {
  const { needles } = collectNeedles(entries, srdTexts);
  const found = [];
  scanText('client/dist/x.js', 'The moth beats its wings and a cloud of glittering dust fills the air around it.', needles, found);
  assert.deepEqual(found, ['client/dist/x.js (1 matching passage)']);
  assert.ok(!found[0].includes('moth'));
});

// ── Shingles (all text invented) ────────────────────────────────────────────

const runOn = 'the lantern moth drifts over still water and its pale wings shed a dust that smells of '
  + 'old candles and wet reeds while it hums a tune no traveller can quite remember afterwards';

test('words: lower case, punctuation stripped, numbers as #, hyphen breaks joined', () => {
  assert.deepEqual(words('The Moth wan- ders, DC 13!'), ['the', 'moth', 'wanders', 'dc', '#']);
  assert.deepEqual(words('fire-breathing'), ['firebreathing']);
  assert.deepEqual(words('a 20-foot radius, range 80f320 ft.'), ['a', '#', 'radius', 'range', '#', 'ft']);
});

test('shingles: every run of SHINGLE words', () => {
  assert.equal(SHINGLE, 8);
  assert.equal(shingles('a b c d e f g h i j').length, 3);
  assert.equal(shingles('too short').length, 0);
});

test('a clause copied out of a long run-on passage is caught by shingles, not by sentence match', () => {
  const entries = [{ name: 'Lantern Moth', traits: [{ name: 'Dust', desc: runOn }] }];
  const set = collectShingles(entries);
  const { needles } = collectNeedles(entries);
  const clause = 'its pale wings shed a dust that smells of old candles and wet reeds';
  assert.equal(findInText(clause, needles), 0);
  assert.ok(shingleHits(clause, set) >= 3);
});

test('a cleaned-up copy of a hyphen-broken passage is caught', () => {
  const set = collectShingles([], [], ['the moth wan- ders over still water and its pale wings shed a dust that smells of old candles']);
  assert.ok(shingleHits('the moth wanders over still water and its pale wings shed a dust that smells', set) >= 3);
});

test('scattered single matches and short overlaps are not flagged (a 10-word run is needed)', () => {
  const set = collectShingles([{ name: 'X', traits: [{ name: 'T', desc: runOn }] }]);
  // one shingle-length overlap (8 words) inside unrelated text
  assert.equal(shingleHits('notes: the lantern moth drifts over still water and its. Then other words entirely here.', set), 0);
});

test('stat-line wording is not prose and never counts', () => {
  const block = 'Medium beast, unaligned Armor Class 13 (natural armor) Hit Points 27 (5d8 + 5) Speed 30 ft., climb 30 ft. '
    + 'STR DEX CON INT WIS CHA 14 (+2) 12 (+1) 12 (+1) 3 (-4) 12 (+1) 6 (-2) Skills Perception +3 Senses darkvision 60 ft., passive Perception 13';
  assert.equal(collectShingles([], [], [block]).size, 0);
});

test('shingles the SRD text also contains are exempt, numbers normalised', () => {
  const set = collectShingles([{ name: 'X', traits: [{ name: 'T', desc: 'each creature in a 20-foot radius must succeed on a DC 13 Wisdom saving throw or be frightened of the moth' }] }],
    ['each creature in a 30-foot radius must succeed on a DC 15 Wisdom saving throw or be frightened of the moth']);
  assert.equal(set.size, 0);
});

test('statBlockText renders an SRD record as running text', () => {
  const t = statBlockText({ size: 'Small', creatureType: 'humanoid', subtype: 'goblinoid', alignment: 'neutral evil', ac: 15, acNote: 'leather armor, shield',
    hp: 7, hpFormula: '2d6', speed: { walk: 30 }, abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 }, skills: { stealth: 6 },
    passivePerception: 9, languages: 'Common, Goblin', cr: 0.25, xp: 50, actions: [{ name: 'Scimitar', desc: 'Melee Weapon Attack.' }] });
  assert.ok(t.includes('Armor Class 15 (leather armor, shield)'));
  assert.ok(t.includes('STR DEX CON INT WIS CHA 8 (-1) 14 (2)'));
  assert.ok(t.includes('Actions Scimitar. Melee Weapon Attack.'));
});

test('scanText reports shingle runs as a count, never the text', () => {
  const set = collectShingles([{ name: 'X', traits: [{ name: 'T', desc: runOn }] }]);
  const found = [];
  scanText('Docs/x.md', 'its pale wings shed a dust that smells of old candles and wet reeds', new Set(), found, set);
  assert.equal(found.length, 1);
  assert.match(found[0], /^Docs\/x\.md \(\d+ matching 8-word shingles?\)$/);
});

test('unescape decodes \\uXXXX, so a JSON file written with ASCII escapes still matches', () => {
  assert.equal(unescape('the moth\\u2019s wings \\u2014 pale'), 'the moth\u2019s wings \u2014 pale');
  const text = 'The moth\u2019s pale wings shed a dust that smells of old candles \u2014 and of wet reeds at dusk.';
  const entries = [{ name: 'Lantern Moth', traits: [{ name: 'Dust', desc: text }] }];
  const { needles } = collectNeedles(entries);
  const set = collectShingles(entries);
  const escaped = JSON.stringify({ desc: text }).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  assert.ok(escaped.includes('\\u2019'));
  assert.equal(findInText(escaped, needles), 1);
  // As many shingles as the same text written as raw UTF-8 (10), not only the clause between the
  // escaped characters (3 without the \\u decoding).
  assert.equal(shingleHits(escaped, set), shingleHits(JSON.stringify({ desc: text }), set));
  assert.ok(shingleHits(escaped, set) > 3);
});

test('unescape: one pass, so an escaped backslash stays a backslash', () => {
  assert.equal(unescape('moth\\\\u2019s'), 'moth\\u2019s');
  assert.equal(unescape('a\\\\nb'), 'a\\nb');
  assert.equal(unescape('a\\nb \\"q\\" \\u00e9'), 'a b "q" \u00e9');
});

