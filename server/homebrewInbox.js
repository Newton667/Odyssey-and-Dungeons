// Homebrew inbox: a folder of JSON files the Homebrewer page imports from.
//
// Homebrew lives in the browser's localStorage (`ond-homebrew`), which nothing outside the page
// can write. This folder is the hand-off: anyone with access to the files (Claude, a script, a
// text editor) drops an item in, and the Homebrewer page pulls new and changed ones in on its own.
//
// A file holds one item object or an array of items, in the same shape the Homebrewer saves
// (see data/homebrew-inbox/README.md). Each item gets a stable id — the file name, plus `#<n>`
// for an array entry — and a hash of its content, so the page imports an item again only when
// its file changed. Validation is the client's job (sanitizeImported); this side only reads.
//
// No side effects on require: the route and the node:test file both import readInbox.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_DIR = path.resolve(__dirname, 'data', 'homebrew-inbox');
const MAX_FILE_BYTES = 1024 * 1024;

const hashItem = (item) => crypto.createHash('sha1').update(JSON.stringify(item)).digest('hex').slice(0, 16);

/**
 * Read every `*.json` file in `dir` (files starting with `_` or `.` are skipped, so a draft can be
 * parked as `_draft.json`). Never throws: a missing folder is empty, a bad file is reported.
 * Returns { entries: [{ id, hash, item }], errors: [{ file, error }] }, sorted by file name.
 */
function readInbox(dir = DEFAULT_DIR) {
  const entries = [];
  const errors = [];
  let files = [];
  try {
    files = fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.json') && !/^[_.]/.test(f)).sort();
  } catch {
    return { entries, errors };
  }
  for (const file of files) {
    const full = path.join(dir, file);
    let data;
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile()) continue;
      if (stat.size > MAX_FILE_BYTES) { errors.push({ file, error: 'File is larger than 1 MB' }); continue; }
      data = JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch (err) {
      errors.push({ file, error: err instanceof SyntaxError ? `Not valid JSON: ${err.message}` : err.message });
      continue;
    }
    const base = file.replace(/\.json$/i, '');
    const items = Array.isArray(data) ? data : [data];
    items.forEach((item, i) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        errors.push({ file, error: `Entry ${i + 1} is not an object` });
        return;
      }
      entries.push({ id: Array.isArray(data) ? `${base}#${i}` : base, hash: hashItem(item), item });
    });
  }
  return { entries, errors };
}

module.exports = { readInbox, DEFAULT_DIR };
