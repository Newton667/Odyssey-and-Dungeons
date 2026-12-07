/**
 * Character load-and-merge policy.
 *
 * localStorage is authoritative. The server copy is a write-only backup plus a
 * discovery source for characters this browser has never seen — it must never
 * replace an existing local document, because the sheet writes fields the
 * server backup has never held (equipped items, ammo, spent spell slots,
 * feature uses, multiclass `classes`, ...). Adopting a "newer" server record
 * over a local one is exactly how those fields got wiped.
 *
 * @returns {'adopt'|'push'|'keep'|'none'}
 *   'adopt' → setChar(server); writeLocal(server)   (no local copy exists)
 *   'push'  → syncToServer(local)                   (local is newer)
 *   'keep'  → do nothing; the local copy wins
 *   'none'  → no server record to consider
 */
export function resolveLoadAction(local, server) {
  if (!server) return 'none';
  if (!local) return 'adopt';
  const localTime = new Date(local.updatedAt || 0).getTime();
  const serverTime = new Date(server.updatedAt || 0).getTime();
  if (localTime > serverTime) return 'push';
  return 'keep';
}

/**
 * Another tab wrote this character to localStorage (the `storage` event). Returns the stored copy
 * when it is a NEWER edit of the same character — the open sheet must adopt it, or its next save
 * writes its older in-memory copy back over the other tab's change (a level-up in tab B undone by
 * an HP click in tab A). Otherwise null. A campaign-link write leaves `updatedAt` alone, so it is
 * never "newer" and the caller falls back to adopting just the link fields.
 */
export function newerStoredCopy(prev, stored) {
  if (!prev || !stored || typeof stored !== 'object' || Array.isArray(stored)) return null;
  if (prev._id && stored._id && prev._id !== stored._id) return null;
  const p = new Date(prev.updatedAt || 0).getTime();
  const s = new Date(stored.updatedAt || 0).getTime();
  if (!Number.isFinite(s)) return null;
  return s > (Number.isFinite(p) ? p : 0) ? stored : null;
}

/**
 * The editor's Lv Up (and the Level box) only change the form; nothing is stored until Save.
 * `saved` is the editor's last-saved snapshot (`char`). Returns the confirm text when leaving now
 * would drop a level change, else null.
 */
export function unsavedLevelWarning(saved, form) {
  const before = Number(saved?.level) || 1;
  const after = Number(form?.level) || 1;
  if (before === after) return null;
  return `Level ${before} → ${after} is not saved yet. Leave without saving?`;
}

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Three-way merge for the editor's Save. `base` is the form as last loaded or saved, `form` what
 * the user has now, `latest` the form built from the character stored NOW. A field the user changed
 * keeps their value; any other field takes the stored one, so a level-up (or HP, hit dice,
 * classes) done on the sheet in another tab while the editor was open is not written back to its
 * old value. A key the user removed stays removed; a key only the stored copy has is taken.
 */
export function mergeEditorForm(base, form, latest) {
  const b = base || {};
  const f = form || {};
  const l = latest || {};
  const out = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(f), ...Object.keys(l)])) {
    const changed = !same(f[k], b[k]);
    const v = changed ? f[k] : (k in l ? l[k] : f[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}
