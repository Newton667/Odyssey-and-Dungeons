// Homebrew inbox sync: pulls items from the server's data/homebrew-inbox/ folder
// (GET /api/homebrew-inbox) into the `ond-homebrew` list, so homebrew written as files —
// by Claude, a script or a text editor — shows up on the Homebrewer page.
//
// Each inbox entry carries a stable `id` (its file name) and a content `hash`. The hash last
// imported for each id is remembered under `ond-homebrew-inbox-seen`, so:
//   - an entry is imported once, and again only when its file changes (then the copy made from
//     it — found by `_inboxId` — is replaced in place, keeping its `_id`, so characters that
//     carry it by name are unaffected);
//   - deleting an imported item in the app sticks: its hash is still "seen", so the next poll
//     does not bring it back. Changing the file does.
// Items go through sanitizeImported — the same gate as a pasted share code — so a hostile or
// broken file can't put anything into storage that an import couldn't.
import { readHomebrewRaw, writeHomebrew, sanitizeImported, HOMEBREW_TYPES } from './homebrew';

const SEEN_KEY = 'ond-homebrew-inbox-seen';
export const INBOX_URL = '/api/homebrew-inbox';

export function readInboxSeen() {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

export function writeInboxSeen(seen) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); return true; } catch { return false; }
}

const newId = () => 'hb-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);

/**
 * Pure merge. `all` is the RAW homebrew list (readHomebrewRaw — every other record, even one the
 * normaliser can't read, passes through untouched). Returns
 * { list, seen, added, updated, rejected, incomplete, changed }; inputs are not mutated.
 * A rejected entry is marked seen too, so a broken file is reported once, not every poll;
 * fixing the file changes its hash and it is tried again.
 */
export function mergeInboxEntries(all, entries, seen = {}, { now = new Date().toISOString(), makeId = newId } = {}) {
  const list = Array.isArray(all) ? [...all] : [];
  const nextSeen = { ...(seen || {}) };
  const added = [];
  const updated = [];
  const rejected = [];
  const incomplete = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e.id !== 'string' || !e.id || typeof e.hash !== 'string') continue;
    if (nextSeen[e.id] === e.hash) continue;
    nextSeen[e.id] = e.hash;
    const label = (e.item && typeof e.item.name === 'string' && e.item.name.trim()) || e.id;
    const r = sanitizeImported(e.item);
    if (!r.ok) {
      // sanitizeImported speaks of share codes; say what is wrong with the file instead.
      const t = e.item && typeof e.item === 'object' ? e.item.type : undefined;
      const error = !HOMEBREW_TYPES.includes(t)
        ? `type must be one of ${HOMEBREW_TYPES.join(', ')} (got ${t === undefined ? 'none' : JSON.stringify(t)})`
        : r.error.replace('That share code', 'This item').replace('Share code did not contain a homebrew item.', 'it needs a name.');
      rejected.push({ id: e.id, name: label, error });
      continue;
    }
    const record = { ...r.item, createdBy: r.item.createdBy || 'Claude', _inboxId: e.id, updatedAt: now };
    const idx = list.findIndex(i => i && i._inboxId === e.id);
    if (idx >= 0) {
      list[idx] = { ...record, _id: list[idx]._id, createdAt: list[idx].createdAt ?? now };
      updated.push(record.name);
    } else {
      list.push({ ...record, _id: makeId(), createdAt: now });
      added.push(record.name);
    }
    if (r.warnings) incomplete.push({ name: record.name, missing: Object.values(r.warnings) });
  }
  return { list, seen: nextSeen, added, updated, rejected, incomplete, changed: added.length + updated.length > 0 };
}

/**
 * Fetch the inbox and merge it into storage. Resolves to null when the server can't be reached
 * or doesn't have the route (an older server), so callers can poll quietly. The seen-map is
 * written only after the list itself saved, so a full storage retries next time.
 */
export async function syncHomebrewInbox(fetchImpl = fetch) {
  let data;
  try {
    const res = await fetchImpl(INBOX_URL, { cache: 'no-store' });
    if (!res.ok) return null;
    data = await res.json();
  } catch { return null; }
  if (!data || !Array.isArray(data.entries)) return null;
  const r = mergeInboxEntries(readHomebrewRaw(), data.entries, readInboxSeen());
  if (r.changed && !writeHomebrew(r.list)) return { ...r, storageFull: true, fileErrors: data.errors || [] };
  writeInboxSeen(r.seen);
  return { ...r, storageFull: false, fileErrors: Array.isArray(data.errors) ? data.errors : [] };
}
