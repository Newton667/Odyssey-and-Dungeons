// Shared character sheets: a player's character, copied into the campaign so the rest of the party
// can open it. Pure validation over plain data (no express):
//   node --test server/campaignSheets.test.js
//
// The copy is one-way. The player's own device stays the only place a character is edited; this
// is a read-only snapshot that their app refreshes.
//
// The sheet is stored as JSON TEXT, not as a nested object: characters carry maps keyed by item
// and feature names ("Arrows, +1", "Mr. Fluff's Wand", "$x"), and as text every key survives
// untouched and the size check is one string length.

const MAX_SHEET_CHARS = 1500000;   // ~1.5 MB of JSON; a full character is ~20-60 KB
const MAX_HOMEBREW = 200;
const MAX_AVATAR_CHARS = 2000000;  // ~1.5 MB image as a data URL (the cropper makes ~30 KB)
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
// Raster images only: an SVG can carry script and is served back from this origin.
const DATA_IMAGE_RE = /^data:(image\/(?:png|jpeg|jpg|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/;
const WEB_URL_RE = /^https?:\/\/[^\s"'<>]+$/i;
const UPLOAD_PATH_RE = /^\/uploads\/[A-Za-z0-9._-]+$/;

const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : 0; };

/** The small, fixed set of numbers the Players tab and the tracker show without opening a sheet. */
function cleanSummary(s) {
  const src = isPlainObject(s) ? s : {};
  return {
    race: str(src.race, 60),
    classLabel: str(src.classLabel, 120),
    level: num(src.level),
    currentHp: num(src.currentHp),
    maxHp: num(src.maxHp),
    temporaryHp: num(src.temporaryHp),
    armorClass: num(src.armorClass),
    initiativeBonus: num(src.initiativeBonus),
    passivePerception: num(src.passivePerception),
    speed: num(src.speed),
    conditions: (Array.isArray(src.conditions) ? src.conditions : [])
      .filter(c => typeof c === 'string').slice(0, 30).map(c => c.slice(0, 40)),
  };
}

/**
 * '' unless the value is an embedded raster image or a web link. An /uploads/ path is a file on
 * the uploader's own machine: their own proxy (campaignProxy.js) inlines it before sending, so the
 * campaign server never keeps such a path. UPLOAD_PATH_RE stays exported for that proxy.
 */
function cleanAvatarUrl(v) {
  if (typeof v !== 'string' || v.length > MAX_AVATAR_CHARS) return '';
  if (DATA_IMAGE_RE.test(v)) return v;
  return v.length <= 2000 && WEB_URL_RE.test(v) ? v : '';
}

/**
 * Validate a PUT /campaigns/:id/sheets body.
 * → { ok: true, value } or { ok: false, error }.
 * `value.avatarUrl` is undefined when the client did not send one (keep the stored portrait).
 */
function cleanSheetUpload(body) {
  if (!isPlainObject(body)) return { ok: false, error: 'Invalid request' };
  const playerName = str(body.playerName, 80);
  if (!playerName) return { ok: false, error: 'playerName required' };
  if (typeof body.characterId !== 'string' || !ID_RE.test(body.characterId)) return { ok: false, error: 'Invalid characterId' };
  if (!isPlainObject(body.sheet)) return { ok: false, error: 'sheet must be an object' };

  const { avatarUrl: _embedded, ...sheet } = body.sheet;
  let sheetJson;
  try { sheetJson = JSON.stringify(sheet); } catch { return { ok: false, error: 'sheet is not serialisable' }; }
  if (sheetJson.length > MAX_SHEET_CHARS) return { ok: false, error: 'Character sheet is too large to share' };

  const homebrew = (Array.isArray(body.homebrew) ? body.homebrew : []).filter(isPlainObject).slice(0, MAX_HOMEBREW);
  let homebrewJson = JSON.stringify(homebrew);
  if (homebrewJson.length > MAX_SHEET_CHARS) homebrewJson = '[]';

  const d = new Date(body.charUpdatedAt);
  return {
    ok: true,
    value: {
      playerName,
      characterId: body.characterId,
      characterName: str(body.characterName, 80) || str(sheet.name, 80) || 'Unnamed',
      summary: cleanSummary(body.summary),
      sheetJson,
      homebrewJson,
      charUpdatedAt: Number.isNaN(d.getTime()) ? '' : d.toISOString(),
      avatarSig: str(body.avatarSig, 80),
      avatarUrl: body.avatarUrl === undefined ? undefined : cleanAvatarUrl(body.avatarUrl),
    },
  };
}

/** A stored portrait → how to serve it: bytes, a redirect, or null (none). */
function parseAvatar(avatarUrl) {
  if (typeof avatarUrl !== 'string' || !avatarUrl) return null;
  const m = avatarUrl.match(DATA_IMAGE_RE);
  if (m) {
    const buffer = Buffer.from(m[2], 'base64');
    return buffer.length ? { kind: 'data', mime: m[1] === 'image/jpg' ? 'image/jpeg' : m[1], buffer } : null;
  }
  return WEB_URL_RE.test(avatarUrl) ? { kind: 'url', url: avatarUrl } : null;
}

/**
 * The avatar a roll-log entry may carry: a short link only. Sheets used to send the whole portrait
 * (a base64 data URL) with every roll, and 200 of those sit inside the campaign document.
 */
function cleanRollAvatar(v) {
  if (typeof v !== 'string' || v.length > 500 || v.startsWith('data:')) return '';
  return v;
}

module.exports = {
  MAX_SHEET_CHARS, MAX_AVATAR_CHARS, UPLOAD_PATH_RE,
  cleanSheetUpload, cleanSummary, cleanAvatarUrl, parseAvatar, cleanRollAvatar,
};
