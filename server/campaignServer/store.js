// The campaign server's storage: JSON files on the host, one lock for every change.
//   node --test server/campaignServer/store.test.js
//
// Layout under `dir` (default server/data/campaign-server, chosen by host.js):
//   campaigns/<id>.json                    one campaign (players, sessions, roll log, encounter)
//   sheets/<campaignId>/<sheetId>.json     a shared character sheet, without its portrait
//   sheets/<campaignId>/<sheetId>.avatar.txt  the portrait (data URL or web link), kept apart so
//                                          frequent HP refreshes never rewrite up to 2 MB of image
//
// Paths are built from validated 24-hex ids only; a player name is never part of a file name, and
// resolveInside() refuses anything that would land outside `dir`.
//
// Locking: one promise-chain mutex. It is NOT re-entrant, so the API is shaped so nothing re-takes
// it: `exclusive(async tx => …)` runs a critical section and hands it `tx`, whose methods do the
// same work without the lock. The public mutators are one-liners over exclusive(). Calling a public
// mutator (or exclusive itself) from inside a critical section rejects at once with
// "store: use tx inside exclusive" instead of hanging the server.

const nodeFs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');
const { ID_RE, newId, campaignNotFound } = require('./model');

const TMP_RE = /\.tmp-/;
const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const SHEET_FIELDS = ['characterId', 'characterName', 'summary', 'sheetJson', 'homebrewJson', 'charUpdatedAt', 'avatarSig', 'hasAvatar'];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const clone = (v) => (v === null || v === undefined ? v : structuredClone(v));
const isId = (id) => typeof id === 'string' && ID_RE.test(id);

/**
 * Write `text` to `file` so a crash never leaves half a file: tmp file, fsync, rename. The rename
 * is retried on Windows' EPERM/EBUSY/EACCES (antivirus or the indexer holding the target). The tmp
 * file is removed when the write fails.
 */
async function writeFileAtomic(file, text, fs = nodeFs) {
  const fsp = fs.promises;
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    const fh = await fsp.open(tmp, 'w');
    try {
      await fh.writeFile(text);
      await fh.sync();
    } finally {
      await fh.close();
    }
    for (let attempt = 1; ; attempt++) {
      try {
        await fsp.rename(tmp, file);
        return;
      } catch (err) {
        if (!RETRY_CODES.has(err.code) || attempt >= 5) throw err;
        await sleep(20 * attempt + Math.random() * 20);
      }
    }
  } catch (err) {
    await fsp.unlink(tmp).catch(() => {});
    throw err;
  }
}

const writeJsonAtomic = (file, value, fs = nodeFs) => writeFileAtomic(file, JSON.stringify(value, null, 2), fs);

const sheetSummary = (rec) => ({
  _id: rec._id,
  playerName: rec.playerName,
  characterId: rec.characterId,
  characterName: rec.characterName,
  summary: rec.summary,
  avatarSig: rec.avatarSig,
  hasAvatar: !!rec.hasAvatar,
  charUpdatedAt: rec.charUpdatedAt,
  updatedAt: rec.updatedAt,
});

function createCampaignStore(dir, { fs = nodeFs } = {}) {
  const fsp = fs.promises;
  const root = path.resolve(dir);
  const campaigns = new Map();      // id → record
  const sheets = new Map();         // campaignId → Map(sheetId → summary)
  const lockFlag = new AsyncLocalStorage();
  let chain = Promise.resolve();

  function resolveInside(...parts) {
    const p = path.resolve(root, ...parts);
    if (!p.startsWith(root + path.sep)) throw new Error('store: path outside the store');
    return p;
  }
  const campaignPath = (id) => resolveInside('campaigns', `${id}.json`);
  const sheetDir = (cid) => resolveInside('sheets', cid);
  const sheetPath = (cid, sid) => resolveInside('sheets', cid, `${sid}.json`);
  const avatarPath = (cid, sid) => resolveInside('sheets', cid, `${sid}.avatar.txt`);

  async function readDirSafe(p) {
    try { return await fsp.readdir(p); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  }
  async function readJson(p) {
    return JSON.parse(await fsp.readFile(p, 'utf8'));
  }

  // ── reads (from memory, no lock) ──────────────────────
  const getCampaign = (id) => (isId(id) && campaigns.has(id) ? clone(campaigns.get(id)) : null);
  const listCampaigns = () => [...campaigns.values()].map(clone);
  const sheetIndex = (cid) => (isId(cid) ? sheets.get(cid) : undefined);
  const listSheets = (cid) => [...(sheetIndex(cid) || new Map()).values()].map(clone);
  function findSheetByPlayer(cid, playerName) {
    for (const s of (sheetIndex(cid) || new Map()).values()) if (s.playerName === playerName) return clone(s);
    return null;
  }
  /** The whole sheet record (sheetJson, homebrewJson …), read from disk. No portrait. */
  async function getSheet(cid, sid) {
    if (!isId(cid) || !isId(sid)) return null;
    const idx = sheetIndex(cid);
    if (!idx || !idx.has(sid)) return null;
    try { return await readJson(sheetPath(cid, sid)); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
  }
  /** The stored portrait string, or '' when there is none. */
  async function getAvatar(cid, sid) {
    if (!isId(cid) || !isId(sid)) return '';
    const idx = sheetIndex(cid);
    if (!idx || !idx.has(sid)) return '';
    try { return await fsp.readFile(avatarPath(cid, sid), 'utf8'); } catch (err) { if (err.code === 'ENOENT') return ''; throw err; }
  }

  // ── unlocked mutators (only ever called through tx) ───
  async function txCreateCampaign(rec) {
    if (!rec || !isId(rec._id)) throw new Error('store: campaign needs a valid _id');
    await writeJsonAtomic(campaignPath(rec._id), rec, fs);
    campaigns.set(rec._id, clone(rec));
    return clone(rec);
  }

  async function txDeleteCampaign(id) {
    if (!isId(id) || !campaigns.has(id)) throw campaignNotFound();
    await fsp.rm(campaignPath(id), { force: true, maxRetries: 5, retryDelay: 100 });
    // The campaign is gone the moment its file is: forget it before touching the sheets, so a
    // sheets folder Windows will not let go of (EBUSY) can never let a later mutate write it back.
    campaigns.delete(id);
    sheets.delete(id);
    try {
      await fsp.rm(sheetDir(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (err) {
      // Left-over sheets of a deleted campaign are removed on the next load().
      console.error(`Campaign store: could not remove sheets/${id}: ${err.message}`);
    }
  }

  /**
   * Change a campaign: fn gets a copy to edit. Nothing is written when the copy did not change; a
   * throw writes nothing. The cache is replaced only after the file is safely written.
   */
  async function txMutate(id, fn) {
    if (!isId(id) || !campaigns.has(id)) throw campaignNotFound();
    const current = campaigns.get(id);
    const draft = clone(current);
    await fn(draft);
    if (JSON.stringify(draft) === JSON.stringify(current)) return clone(current);
    draft._id = id;
    draft.updatedAt = new Date().toISOString();
    await writeJsonAtomic(campaignPath(id), draft, fs);
    campaigns.set(id, draft);
    return clone(draft);
  }

  /**
   * One sheet per (campaign, player). `set.avatarUrl` (when given) is written to its own file —
   * or removed when '' — BEFORE the record, so a failed portrait write never leaves a record whose
   * avatarSig claims an image that is not there. updatedAt only ever grows (?ifNewer= compares by
   * equality).
   */
  async function txUpsertSheet(cid, playerName, set) {
    if (!isId(cid) || !campaigns.has(cid)) throw campaignNotFound();
    const idx = sheets.get(cid) || new Map();
    let existing = null;
    for (const s of idx.values()) if (s.playerName === playerName) { existing = s; break; }
    const now = new Date().toISOString();
    const rec = existing
      ? await readJson(sheetPath(cid, existing._id))
      : {
        _id: newId(), campaignId: cid, playerName, characterId: '', characterName: '', summary: {},
        sheetJson: '{}', homebrewJson: '[]', avatarSig: '', hasAvatar: false, charUpdatedAt: '', createdAt: now,
      };
    for (const key of SHEET_FIELDS) if (set && set[key] !== undefined) rec[key] = set[key];
    rec.updatedAt = existing && now <= existing.updatedAt
      ? new Date(Date.parse(existing.updatedAt) + 1).toISOString()
      : now;
    if (set && set.avatarUrl !== undefined) {
      if (set.avatarUrl) await writeFileAtomic(avatarPath(cid, rec._id), set.avatarUrl, fs);
      else await fsp.rm(avatarPath(cid, rec._id), { force: true });
    }
    await writeJsonAtomic(sheetPath(cid, rec._id), rec, fs);
    const summary = sheetSummary(rec);
    idx.set(rec._id, summary);
    sheets.set(cid, idx);
    return clone(summary);
  }

  /** Remove a player's sheet (or every sheet of the campaign when playerName is omitted). */
  async function txDeleteSheets(cid, playerName) {
    if (!isId(cid)) return 0;
    const idx = sheets.get(cid);
    if (!idx) return 0;
    let removed = 0;
    for (const s of [...idx.values()]) {
      if (playerName !== undefined && s.playerName !== playerName) continue;
      await fsp.rm(avatarPath(cid, s._id), { force: true });
      await fsp.rm(sheetPath(cid, s._id), { force: true });
      idx.delete(s._id);
      removed++;
    }
    return removed;
  }

  const tx = {
    getCampaign, listCampaigns, listSheets, findSheetByPlayer, getSheet, getAvatar,
    createCampaign: txCreateCampaign,
    deleteCampaign: txDeleteCampaign,
    mutate: txMutate,
    upsertSheet: txUpsertSheet,
    deleteSheets: txDeleteSheets,
  };

  function exclusive(fn) {
    if (lockFlag.getStore()) return Promise.reject(new Error('store: use tx inside exclusive'));
    const run = chain.then(() => lockFlag.run(true, () => fn(tx)));
    chain = run.catch(() => {});
    return run;
  }

  /** Read everything into memory. Leftover tmp files (a crash mid-write) are deleted first; a
   *  corrupt file is logged and skipped, never rewritten. */
  async function load() {
    campaigns.clear();
    sheets.clear();
    const campDir = resolveInside('campaigns');
    const sheetsRoot = resolveInside('sheets');
    await fsp.mkdir(campDir, { recursive: true });
    await fsp.mkdir(sheetsRoot, { recursive: true });

    const campFiles = new Set(); // ids with a campaign file on disk, readable or not
    for (const name of await readDirSafe(campDir)) {
      if (TMP_RE.test(name)) { await fsp.rm(path.join(campDir, name), { force: true }); continue; }
      const m = name.match(/^([a-f0-9]{24})\.json$/);
      if (!m) continue;
      campFiles.add(m[1]);
      try {
        const rec = await readJson(campaignPath(m[1]));
        if (!rec || typeof rec !== 'object' || rec._id !== m[1]) throw new Error('not a campaign record');
        campaigns.set(m[1], rec);
      } catch (err) {
        console.error(`Campaign store: skipped unreadable file campaigns/${name}: ${err.message}`);
      }
    }

    for (const cid of await readDirSafe(sheetsRoot)) {
      if (!isId(cid)) continue;
      if (!campFiles.has(cid)) {
        // Sheets of a campaign whose delete could not finish (see txDeleteCampaign). Only when the
        // campaign FILE is gone: an unreadable one is kept for recovery, and so are its sheets.
        await fsp.rm(sheetDir(cid), { recursive: true, force: true }).catch(() => {});
        continue;
      }
      const idx = new Map();
      for (const name of await readDirSafe(sheetDir(cid))) {
        if (TMP_RE.test(name)) { await fsp.rm(path.join(sheetDir(cid), name), { force: true }); continue; }
        const m = name.match(/^([a-f0-9]{24})\.json$/);
        if (!m) continue;
        try {
          const rec = await readJson(sheetPath(cid, m[1]));
          if (!rec || rec._id !== m[1]) throw new Error('not a sheet record');
          idx.set(m[1], sheetSummary(rec));
        } catch (err) {
          console.error(`Campaign store: skipped unreadable file sheets/${cid}/${name}: ${err.message}`);
        }
      }
      if (idx.size) sheets.set(cid, idx);
    }
  }

  return {
    load,
    exclusive,
    getCampaign, listCampaigns, listSheets, findSheetByPlayer, getSheet, getAvatar,
    createCampaign: (rec) => exclusive(t => t.createCampaign(rec)),
    deleteCampaign: (id) => exclusive(t => t.deleteCampaign(id)),
    mutate: (id, fn) => exclusive(t => t.mutate(id, fn)),
    upsertSheet: (cid, playerName, set) => exclusive(t => t.upsertSheet(cid, playerName, set)),
    deleteSheets: (cid, playerName) => exclusive(t => t.deleteSheets(cid, playerName)),
  };
}

module.exports = { createCampaignStore, writeFileAtomic, writeJsonAtomic };
