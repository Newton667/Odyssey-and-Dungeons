// Campaign records for the host-run campaign server: ids, defaults, field cleaning and caps.
// Pure functions over plain data (no express, no file access):
//   node --test server/campaignServer/model.test.js
//
// Ids keep the old 24-hex shape, so a `char.campaignId` saved by an older version stays
// well-formed, and every sub-document (player, session, roll, combatant) carries an `_id` — the
// client and the initiative tracker depend on it (whose turn it is = a combatant id).

const crypto = require('crypto');
const { cleanRollAvatar } = require('../campaignSheets');

const ID_RE = /^[a-f0-9]{24}$/;
const MAX_CAMPAIGNS = 50;
const MAX_PLAYERS = 50;
const MAX_SESSIONS = 1000;
const ROLL_LOG_MAX = 200;
const LIVE_ROLLS = 50;
const STATUSES = ['active', 'paused', 'completed'];
const ROLES = ['dm', 'player'];
const JOIN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/** An error whose text is safe to send to the client. `code` is sent as { error, code } when set. */
class HttpError extends Error {
  constructor(status, message, code = '') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** The single source of `campaign-not-found` — the only answer that may clear a local link. */
const campaignNotFound = () => new HttpError(404, 'Campaign not found', 'campaign-not-found');

const newId = () => crypto.randomBytes(12).toString('hex');
const newServerId = () => crypto.randomBytes(16).toString('hex');
const nowIso = () => new Date().toISOString();
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const finite = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const withId = (obj) => (obj && obj._id ? obj : { ...obj, _id: newId() });

function cleanStatus(v) {
  if (v === undefined) return 'active';
  if (!STATUSES.includes(v)) throw new HttpError(400, 'Status must be active, paused or completed.');
  return v;
}

// The fields a client may set with PUT /:id. Players, sessions, the roll log and the encounter
// have their own endpoints; a stale copy of the whole campaign must not be able to overwrite them.
const EDITABLE = {
  name: (v) => {
    const name = str(v, 120);
    if (!name) throw new HttpError(400, 'A campaign needs a name.');
    return name;
  },
  setting: (v) => str(v, 120),
  dmName: (v) => str(v, 80),
  description: (v) => str(v, 5000),
  status: (v) => cleanStatus(v),
  notes: (v) => (typeof v === 'string' ? v.slice(0, 200000) : ''),
  imageUrl: (v) => str(v, 2000),
};

/** The editable fields present in `body`, cleaned. Throws HttpError(400) on a bad name or status. */
function cleanEditable(body) {
  const src = body && typeof body === 'object' ? body : {};
  const out = {};
  for (const [key, clean] of Object.entries(EDITABLE)) {
    if (src[key] !== undefined) out[key] = clean(src[key]);
  }
  return out;
}

function newPlayer({ playerName, characterId, characterName, role } = {}) {
  const name = str(playerName, 80);
  if (!name) throw new HttpError(400, 'playerName required');
  return {
    _id: newId(),
    playerName: name,
    characterId: str(characterId, 80),
    characterName: str(characterName, 80),
    role: ROLES.includes(role) ? role : 'player',
    joinedAt: nowIso(),
  };
}

function makeJoinCode(existing, randomInt = crypto.randomInt) {
  const taken = existing instanceof Set ? existing : new Set(existing || []);
  for (let attempt = 0; attempt < 1000; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) code += JOIN_ALPHABET[randomInt(JOIN_ALPHABET.length)];
    if (!taken.has(code)) return code;
  }
  throw new HttpError(500, 'Could not make a join code.');
}

/** A new campaign from a client's POST body. Only known fields are kept. */
function newCampaign(body, existingJoinCodes, { randomInt } = {}) {
  const src = body && typeof body === 'object' ? body : {};
  const fields = cleanEditable(src);
  if (!fields.name) throw new HttpError(400, 'A campaign needs a name.');
  const players = (Array.isArray(src.players) ? src.players : []).slice(0, MAX_PLAYERS)
    .map(p => newPlayer({ playerName: p && p.playerName, role: p && p.role }));
  const at = nowIso();
  return {
    _id: newId(),
    name: fields.name,
    setting: fields.setting || '',
    dmName: fields.dmName || '',
    description: fields.description || '',
    status: fields.status || 'active',
    notes: fields.notes || '',
    imageUrl: fields.imageUrl || '',
    joinCode: makeJoinCode(existingJoinCodes, randomInt),
    players,
    sessions: [],
    rollLog: [],
    encounter: { active: false, round: 0, currentId: '', combatants: [], startedAt: null },
    createdAt: at,
    updatedAt: at,
  };
}

function newSession(body, n) {
  const src = body && typeof body === 'object' ? body : {};
  const d = new Date(src.date === undefined ? Date.now() : src.date);
  return {
    _id: newId(),
    sessionNumber: n,
    date: Number.isNaN(d.getTime()) ? nowIso() : d.toISOString(),
    summary: str(src.summary, 5000),
    xpAwarded: Math.max(0, finite(src.xpAwarded)),
  };
}

/** A roll-log entry. Stamped by the host: one clock for everyone. */
function newRoll(body) {
  const src = body && typeof body === 'object' ? body : {};
  return {
    _id: newId(),
    playerName: str(src.playerName, 80),
    characterName: str(src.characterName, 80),
    avatarUrl: cleanRollAvatar(src.avatarUrl),
    label: str(src.label, 200),
    formula: str(src.formula, 200),
    total: finite(src.total),
    // Free text: the sheet sends 'Short Rest', 'Level Up' and ''.
    tag: str(src.tag, 20),
    timestamp: nowIso(),
  };
}

module.exports = {
  ID_RE, MAX_CAMPAIGNS, MAX_PLAYERS, MAX_SESSIONS, ROLL_LOG_MAX, LIVE_ROLLS,
  HttpError, campaignNotFound, newId, newServerId, withId,
  cleanEditable, newPlayer, newCampaign, makeJoinCode, newSession, newRoll,
};
