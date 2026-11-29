#!/usr/bin/env node
// Check the homebrew inbox (server/data/homebrew-inbox/) the way the Homebrewer page will:
// every file must parse, and every item must pass sanitizeImported (the share-code gate).
// Missing fields the sheet needs (validateHomebrew) are listed as warnings — the page still
// imports those, but the item needs finishing in the editor.
//
//   node scripts/homebrew-inbox-check.mjs [folder]
//
// Exit code 1 when any file or item would be rejected.
import { createRequire } from 'node:module';
import { sanitizeImported, validateHomebrew } from '../client/src/utils/homebrew.js';

const require = createRequire(import.meta.url);
const { readInbox, DEFAULT_DIR } = require('../server/homebrewInbox.js');

const dir = process.argv[2] || process.env.HOMEBREW_INBOX_DIR || DEFAULT_DIR;
const { entries, errors } = readInbox(dir);
let bad = errors.length;

for (const e of errors) console.log(`FILE ERROR  ${e.file}: ${e.error}`);
for (const e of entries) {
  const r = sanitizeImported(e.item);
  if (!r.ok) { bad++; console.log(`REJECTED    ${e.id}: ${r.error}`); continue; }
  const { ok, errors: missing, warnings } = validateHomebrew(r.item);
  const notes = [...Object.values(missing), ...Object.values(warnings)];
  console.log(`${ok ? 'OK        ' : 'INCOMPLETE'}  ${e.id}: ${r.item.type} "${r.item.name}"${notes.length ? ' — ' + notes.join('; ') : ''}`);
}
console.log(`${entries.length} item(s) in ${dir}${bad ? `, ${bad} problem(s)` : ''}`);
process.exit(bad ? 1 : 0);
