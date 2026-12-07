#!/usr/bin/env node
// LOCAL import of the user's OWN 2014 Monster Manual PDF, for this computer only.
//
//   node scripts/monsters/import-mm2014.mjs [pdfPath]     (default: <repo>/Monster Manual.pdf)
//
// Writes server/data/local-monsters/mm2014.json and mm2014-report.md (both gitignored — the
// report holds raw OCR text from the book). OND_LOCAL_MONSTERS_DIR writes elsewhere instead.
// The bbox XHTML from pdftotext goes to a temp folder in os.tmpdir() and is deleted afterwards.
// Nothing from the book may be committed, bundled or sent anywhere: after a run, check with
//   node scripts/monsters/check-no-local-mm.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { linesFromBbox, buildVocab, parseMonsterLines, normaliseName } from './mm-parser.mjs';

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT_DIR = process.env.OND_LOCAL_MONSTERS_DIR || path.join(ROOT, 'server/data/local-monsters');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

async function checkPdftotext() {
  try {
    await run('pdftotext', ['-v']);
  } catch (err) {
    if (err.code === 'ENOENT') {
      console.error('pdftotext was not found. Install poppler-utils (Fedora: sudo dnf install poppler-utils; Debian/Ubuntu: sudo apt install poppler-utils) and run this again.');
      process.exit(1);
    }
    // `pdftotext -v` exits non-zero on some versions while still printing its version — fine.
  }
}

/** SRD-only vocabulary (spells + SRD 5.1 monsters) for re-joining OCR-split words. */
function srdVocab() {
  const spells = readJson(path.join(ROOT, 'client/src/data/spells.json'));
  const monsters = readJson(path.join(ROOT, 'client/src/data/monsters-2014.json'));
  const texts = [];
  for (const s of spells) texts.push(s.name, s.description, s.higherLevels);
  for (const m of monsters) {
    texts.push(m.name, m.creatureType, m.alignment, m.languages, m.acNote, ...m.resistances, ...m.immunities, ...m.vulnerabilities, ...m.conditionImmunities);
    for (const list of ['traits', 'actions', 'bonusActions', 'reactions', 'legendaryActions']) {
      for (const f of m[list] || []) texts.push(f.name, f.desc);
    }
    texts.push(...Object.keys(m.skills || {}));
  }
  return buildVocab(texts);
}

const srdMonsters = () => readJson(path.join(ROOT, 'client/src/data/monsters-2014.json'));

function srdNameMap() {
  const map = new Map();
  for (const m of srdMonsters()) map.set(normaliseName(m.name), m.key);
  return map;
}

function report(result, pdfPath) {
  const out = [];
  out.push('# Monster Manual (2014) local import report', '');
  out.push('This computer only — gitignored. Do not copy any of this text into the repository, docs, changelog, commits or chats.', '');
  out.push(`Source: ${path.basename(pdfPath)}  `, `Run: ${new Date().toISOString()}`, '');
  out.push('## Summary', '');
  out.push(`- Blocks found: ${result.blocksFound}`);
  out.push(`- Written (shown in OND): ${result.written.length - result.duplicates.length}`);
  out.push(`- Skipped as SRD 5.1 duplicates (kept in the file, hidden): ${result.duplicates.length}`);
  out.push(`- Failed (not written — re-enter as homebrew if wanted): ${result.failed.length}`);
  out.push(`- Imported with warnings: ${result.warned.length}`, '');
  out.push('## Failed', '');
  for (const f of result.failed) {
    out.push(`### ${f.name || '?'} (page ${f.page})`, '', ...f.errors.map((e) => `- ${e}`), '', '```', f.text, '```', '');
  }
  out.push('## Imported with warnings', '');
  for (const m of result.warned) out.push(`### ${m.name} (page ${m.page})`, '', ...m.parseWarnings.map((w) => `- ${w}`), '');
  out.push('## Skipped (SRD 5.1 has this monster)', '');
  for (const m of result.duplicates) out.push(`- ${m.name} (page ${m.page}) → SRD \`${m.duplicateOfSrd}\``);
  out.push('');
  return out.join('\n');
}

async function main() {
  const pdfPath = path.resolve(process.argv[2] || path.join(ROOT, 'Monster Manual.pdf'));
  if (!fs.existsSync(pdfPath)) {
    console.error(`No PDF at ${pdfPath}. Pass the path to your own Monster Manual PDF.`);
    process.exit(1);
  }
  await checkPdftotext();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ond-mm-import-'));
  const bbox = path.join(tmp, 'mm.xhtml');
  let xhtml;
  try {
    await run('pdftotext', ['-bbox-layout', pdfPath, bbox], { maxBuffer: 64 * 1024 * 1024 });
    xhtml = fs.readFileSync(bbox, 'utf8');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const result = parseMonsterLines(linesFromBbox(xhtml), { vocab: srdVocab(), srdNames: srdNameMap(), srdRecords: srdMonsters() });

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const json = '[\n' + result.written.map((m) => JSON.stringify(m)).join(',\n') + '\n]\n';
  fs.writeFileSync(path.join(OUT_DIR, 'mm2014.json'), json);
  fs.writeFileSync(path.join(OUT_DIR, 'mm2014-report.md'), report(result, pdfPath));

  console.log(`Blocks found:          ${result.blocksFound}`);
  console.log(`Written:               ${result.written.length - result.duplicates.length}`);
  console.log(`SRD duplicates:        ${result.duplicates.length} (kept in the file with duplicateOfSrd, hidden in the app)`);
  console.log(`Failed:                ${result.failed.length}`);
  console.log(`With warnings:         ${result.warned.length}`);
  console.log(`Wrote ${path.relative(ROOT, OUT_DIR) || OUT_DIR}/mm2014.json and mm2014-report.md (this computer only — never commit).`);
  console.log('Restart the app server to see them; then run node scripts/monsters/check-no-local-mm.mjs.');
}

main().catch((err) => { console.error(err.message || err); process.exit(1); });
