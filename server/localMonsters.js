// The monsters imported from the user's OWN Monster Manual PDF (scripts/monsters/import-mm2014.mjs)
// live in server/data/local-monsters/mm2014.json — gitignored, this computer only. Only the :3001
// app server reads it, behind requireLocal (routes/localMonsters.js); it is never mounted on the
// campaign server and never bundled into client/dist.
//   node --test server/localMonsters.test.js
const fs = require('fs');
const path = require('path');

const DEFAULT_DIR = path.join(__dirname, 'data', 'local-monsters');
const FILE = 'mm2014.json';
const MAX_BYTES = 20 * 1024 * 1024;

/**
 * → { present: false, entries: [] } when there is no file; { present: true, entries } for a JSON
 * array; { present: true, entries: [], error } when it is unreadable, not an array or over 20 MB.
 * Never throws. OND_LOCAL_MONSTERS_DIR overrides the folder (tests).
 */
function readLocalMonsters(dir = process.env.OND_LOCAL_MONSTERS_DIR || DEFAULT_DIR) {
  const file = path.join(dir, FILE);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return { present: false, entries: [] };
  }
  try {
    if (!stat.isFile()) return { present: true, entries: [], error: `${FILE} is not a file.` };
    if (stat.size > MAX_BYTES) return { present: true, entries: [], error: `${FILE} is over 20 MB.` };
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(data)) return { present: true, entries: [], error: `${FILE} does not hold a list of monsters.` };
    return { present: true, entries: data.filter((m) => m && typeof m === 'object' && !Array.isArray(m)) };
  } catch (err) {
    return { present: true, entries: [], error: `${FILE} could not be read: ${err.message}` };
  }
}

module.exports = { readLocalMonsters, DEFAULT_DIR, FILE };
