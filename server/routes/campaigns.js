const express = require('express');
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const Campaign = require('../models/Campaign');
const CampaignSheet = require('../models/CampaignSheet');
const init = require('../initiative');
const { cleanSheetUpload, parseAvatar, cleanRollAvatar, UPLOAD_PATH_RE } = require('../campaignSheets');

// A malformed ObjectId makes findById throw a CastError (500); it simply names nothing.
router.param('id', (req, res, next, id) => {
  if (!mongoose.isValidObjectId(id)) return res.status(404).json({ error: 'Campaign not found' });
  next();
});
router.param('sheetId', (req, res, next, id) => {
  if (!mongoose.isValidObjectId(id)) return res.status(404).json({ error: 'Shared sheet not found' });
  next();
});
router.param('cid', (req, res, next, id) => {
  if (!mongoose.isValidObjectId(id)) return res.status(404).json({ error: 'Combatant not found' });
  next();
});

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (res, err) => res.status(err.status || 500).json({ error: err.message });

// Load → change → save, retried when someone else saved in between. Every player's own server
// writes to the same campaign document (a roll, an initiative, "next turn" can land within the
// same second), and Mongoose answers an overlapping array change with a VersionError.
//
// `increment()` is what makes that reliable: on its own Mongoose only version-checks SOME array
// changes. Replacing the whole encounter (start/end) or moving the turn pointer saved with no check
// at all, and editing combatant N checked the version without raising it — so "End Encounter"
// racing a player's roll wrote that roll into slot N of the new, empty list (MongoDB pads it with
// nulls) and every later save failed validation. With increment(), every changing save is
// "only if nobody saved since I loaded, and count mine".
const MUTATE_ATTEMPTS = 8;
async function mutateCampaign(id, fn) {
  for (let attempt = 1; ; attempt++) {
    const campaign = await Campaign.findById(id).select('-rollLog');
    if (!campaign) throw new HttpError(404, 'Campaign not found');
    const result = await fn(campaign);
    if (!campaign.isModified()) return { campaign, result }; // nothing to write, nobody to disturb
    campaign.increment();
    try {
      await campaign.save();
      return { campaign, result };
    } catch (err) {
      if (err.name !== 'VersionError' || attempt >= MUTATE_ATTEMPTS) throw err;
      await new Promise(resolve => setTimeout(resolve, 15 * attempt + Math.random() * 40));
    }
  }
}

// The fields a client may edit with PUT. Players, the roll log and the encounter have their own
// endpoints; a stale copy of the whole campaign must not be able to overwrite them.
const EDITABLE = ['name', 'setting', 'dmName', 'description', 'status', 'notes', 'imageUrl'];
const SHEET_LIST_FIELDS = 'playerName characterId characterName summary avatarSig hasAvatar charUpdatedAt updatedAt';

// A shared sheet counts only while the campaign still says that player plays that character. An
// upload that was already on its way when the player pressed Stop Sharing can leave a copy behind;
// it must never be shown.
const linkedSheets = (players, sheets) => {
  const linked = new Map((players || []).map(p => [p.playerName, p.characterId || '']));
  return (sheets || []).filter(s => !!s.characterId && linked.get(s.playerName) === s.characterId);
};

// Drop a player's combatant from a running encounter, passing the turn on if it was theirs.
function removePlayerCombatant(campaign, playerName) {
  const enc = campaign.encounter;
  if (!enc || !enc.active) return;
  const mine = enc.combatants.find(c => c.kind === 'player' && c.playerName === playerName);
  if (!mine) return;
  const next = init.turnAfterRemoval(enc, mine._id);
  enc.combatants.pull(mine._id);
  enc.currentId = next.currentId;
  enc.round = next.round;
}

// An /uploads/ portrait is a file on the uploader's own machine — nobody else can load it. This
// request is being handled by that machine, so read the file and store the image itself.
const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');
const UPLOAD_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
function inlineUpload(avatarUrl) {
  if (!UPLOAD_PATH_RE.test(avatarUrl)) return avatarUrl;
  try {
    const file = path.join(UPLOADS_DIR, path.basename(avatarUrl));
    const mime = UPLOAD_MIME[path.extname(file).toLowerCase()];
    if (!mime || fs.statSync(file).size > 1500000) return '';
    return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
  } catch { return ''; }
}

// List all campaigns
router.get('/', async (req, res) => {
  try {
    const campaigns = await Campaign.find().select('name setting dmName status sessions imageUrl joinCode players');
    res.json(campaigns);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get campaign by ID
router.get('/:id', async (req, res) => {
  try {
    const campaign = await Campaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    res.json(campaign);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create campaign
router.post('/', async (req, res) => {
  try {
    const campaign = new Campaign(req.body);
    await campaign.save();
    res.status(201).json(campaign);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Update campaign
router.put('/:id', async (req, res) => {
  try {
    const update = {};
    for (const key of EDITABLE) if (req.body && req.body[key] !== undefined) update[key] = req.body[key];
    const campaign = await Campaign.findByIdAndUpdate(req.params.id, { $set: update }, { new: true, runValidators: true });
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    res.json(campaign);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Add session
router.post('/:id/sessions', async (req, res) => {
  try {
    const campaign = await Campaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    campaign.sessions.push({ ...req.body, sessionNumber: campaign.sessions.length + 1 });
    await campaign.save();
    res.status(201).json(campaign);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Delete campaign
router.delete('/:id', async (req, res) => {
  try {
    const campaign = await Campaign.findByIdAndDelete(req.params.id);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    await CampaignSheet.deleteMany({ campaignId: campaign._id });
    res.json({ message: 'Campaign deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Multiplayer Endpoints ────────────────────────────

// Join campaign by code
router.post('/join', async (req, res) => {
  try {
    const { joinCode, playerName, characterId, characterName } = req.body;
    if (!joinCode || !playerName) return res.status(400).json({ error: 'joinCode and playerName required' });

    const campaign = await Campaign.findOne({ joinCode: joinCode.toUpperCase() });
    if (!campaign) return res.status(404).json({ error: 'Campaign not found. Check your join code.' });

    // Check if player already in campaign
    const existing = campaign.players.find(p => p.playerName === playerName);
    if (existing) {
      // Update character info
      existing.characterId = characterId || existing.characterId;
      existing.characterName = characterName || existing.characterName;
    } else {
      campaign.players.push({ playerName, characterId: characterId || '', characterName: characterName || '', role: 'player' });
    }
    await campaign.save();
    res.json(campaign);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Leave campaign — also takes the player's shared sheet and their place in the initiative order
router.post('/:id/leave', async (req, res) => {
  try {
    const { playerName } = req.body || {};
    const { campaign } = await mutateCampaign(req.params.id, (c) => {
      removePlayerCombatant(c, playerName);
      c.players = c.players.filter(p => p.playerName !== playerName);
    });
    await CampaignSheet.deleteMany({ campaignId: campaign._id, playerName });
    res.json(campaign);
  } catch (err) {
    fail(res, err);
  }
});

// Stop sharing a character: the player stays in the campaign with no character linked
router.post('/:id/unlink', async (req, res) => {
  try {
    const { playerName, characterId } = req.body || {};
    let unlinked = false;
    const { campaign } = await mutateCampaign(req.params.id, (c) => {
      const player = c.players.find(p => p.playerName === playerName);
      if (!player) throw new HttpError(404, 'Player not found in campaign');
      // "Unlink THIS character" (sent when a character is deleted) must not take away a different
      // one the player has linked since.
      unlinked = !characterId || player.characterId === characterId;
      if (!unlinked) return;
      player.characterId = '';
      player.characterName = '';
      removePlayerCombatant(c, playerName);
    });
    if (unlinked) await CampaignSheet.deleteMany({ campaignId: campaign._id, playerName });
    res.json(campaign);
  } catch (err) {
    fail(res, err);
  }
});

// Update player's character in campaign
router.patch('/:id/player', async (req, res) => {
  try {
    const { playerName, characterId, characterName } = req.body;
    const campaign = await Campaign.findById(req.params.id);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    const player = campaign.players.find(p => p.playerName === playerName);
    if (!player) return res.status(404).json({ error: 'Player not found in campaign' });
    if (characterId) player.characterId = characterId;
    if (characterName) player.characterName = characterName;
    await campaign.save();
    res.json(campaign);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Post a roll to the shared roll log. One atomic $push (keeping the last 200): a roll and an
// initiative update often arrive together, and load-then-save lost one of them to a VersionError.
router.post('/:id/rolls', async (req, res) => {
  try {
    const { playerName, characterName, avatarUrl, label, formula, total, tag } = req.body || {};
    const roll = {
      _id: new mongoose.Types.ObjectId(),
      playerName, characterName, avatarUrl: cleanRollAvatar(avatarUrl), label, formula, total,
      tag: tag || '', timestamp: new Date(),
    };
    const r = await Campaign.updateOne({ _id: req.params.id }, { $push: { rollLog: { $each: [roll], $slice: -200 } } });
    if (!r.matchedCount) return res.status(404).json({ error: 'Campaign not found' });
    res.json({ roll });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get roll log (with optional since timestamp for polling)
router.get('/:id/rolls', async (req, res) => {
  try {
    const campaign = await Campaign.findById(req.params.id).select('rollLog');
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    const since = req.query.since ? new Date(req.query.since) : null;
    const rolls = since
      ? campaign.rollLog.filter(r => new Date(r.timestamp) > since)
      : campaign.rollLog.slice(-50); // Default: last 50
    res.json(rolls);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get players + their character summaries (for polling)
router.get('/:id/players', async (req, res) => {
  try {
    const campaign = await Campaign.findById(req.params.id).select('players');
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    res.json(campaign.players);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Everything the campaign page refreshes, in one request: players, new rolls, the shared-sheet
// summaries and the initiative order.
router.get('/:id/live', async (req, res) => {
  try {
    const [campaign, sheets] = await Promise.all([
      Campaign.findById(req.params.id).select({ players: 1, encounter: 1, rollLog: { $slice: -50 } }).lean(),
      CampaignSheet.find({ campaignId: req.params.id }).select(SHEET_LIST_FIELDS).lean(),
    ]);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    // New rolls = the ones AFTER the last roll the page already has (`?after=<roll id>`), by
    // position in the log. Not by timestamp: each roll is stamped by its own player's server, and
    // one from a computer whose clock runs behind would never count as "newer".
    const rollLog = campaign.rollLog || [];
    const at = req.query.after ? rollLog.findIndex(r => String(r._id) === req.query.after) : -1;
    const rolls = at === -1 ? rollLog : rollLog.slice(at + 1);
    res.set('Cache-Control', 'no-store');
    res.json({ players: campaign.players || [], rolls, sheets: linkedSheets(campaign.players, sheets), encounter: init.encounterView(campaign.encounter) });
  } catch (err) {
    fail(res, err);
  }
});

// ─── Shared character sheets ──────────────────────────
// A player's character, copied here so the party can open it read-only. See models/CampaignSheet.js.

// List (summaries only — no sheet body, no portrait)
router.get('/:id/sheets', async (req, res) => {
  try {
    const [campaign, sheets] = await Promise.all([
      Campaign.findById(req.params.id).select('players').lean(),
      CampaignSheet.find({ campaignId: req.params.id }).select(SHEET_LIST_FIELDS).lean(),
    ]);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    res.set('Cache-Control', 'no-store');
    res.json(linkedSheets(campaign.players, sheets));
  } catch (err) {
    fail(res, err);
  }
});

// Share (or refresh) the caller's character.
//  - `link: true` (the player picked this character on the campaign page) makes it the player's
//    character in the campaign.
//  - Without it this is a routine refresh from the owner's app, and it is only accepted for the
//    character that IS linked (409 otherwise). A refresh must never link: one that was already on
//    its way when the player pressed Stop Sharing — or one from another tab or device that still
//    believes in an old link — would quietly bring the share back.
// The portrait is only sent when it changed: the body always carries `avatarSig`; when that does
// not match what is stored and no `avatarUrl` came with it, the answer says `needAvatar: true`.
router.put('/:id/sheets', async (req, res) => {
  try {
    const cleaned = cleanSheetUpload(req.body);
    if (!cleaned.ok) return res.status(400).json({ error: cleaned.error });
    const v = cleaned.value;

    const campaign = await Campaign.findById(req.params.id).select('players encounter').lean();
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    const player = (campaign.players || []).find(p => p.playerName === v.playerName);
    if (!player) return res.status(403).json({ error: 'Join the campaign before sharing a character.' });
    const linking = req.body.link === true;
    if (!linking && player.characterId !== v.characterId) {
      return res.status(409).json({ error: 'This character is not linked to the campaign.' });
    }

    const existing = await CampaignSheet.findOne({ campaignId: req.params.id, playerName: v.playerName }).select('avatarSig').lean();
    const set = {
      characterId: v.characterId, characterName: v.characterName, summary: v.summary,
      sheetJson: v.sheetJson, homebrewJson: v.homebrewJson, charUpdatedAt: v.charUpdatedAt,
    };
    let needAvatar = false;
    if (v.avatarUrl !== undefined) {
      // The fingerprint is kept even when the portrait itself was refused (too large, not an
      // image): otherwise every refresh would ask for it and receive it again.
      set.avatarUrl = inlineUpload(v.avatarUrl);
      set.avatarSig = v.avatarSig;
      set.hasAvatar = !!parseAvatar(set.avatarUrl);
    } else if (((existing && existing.avatarSig) || '') !== v.avatarSig) {
      needAvatar = true;
    }
    // Two first-time uploads for the same player can both try to insert (the unique index then
    // refuses one with E11000); the second attempt finds the document and updates it.
    const upsert = () => CampaignSheet.findOneAndUpdate(
      { campaignId: req.params.id, playerName: v.playerName },
      { $set: set },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).select(SHEET_LIST_FIELDS).lean();
    let sheet;
    try { sheet = await upsert(); } catch (err) {
      if (err.code !== 11000) throw err;
      sheet = await upsert();
    }

    // Keep the campaign's own record of this player in step — only written when it differs, so a
    // routine refresh (an HP change) costs no campaign write.
    const enc = campaign.encounter;
    const mine = enc && enc.active ? (enc.combatants || []).find(c => c.kind === 'player' && c.playerName === v.playerName) : null;
    const linkChanged = player.characterId !== v.characterId || player.characterName !== v.characterName;
    const combatantChanged = !!mine && (mine.name !== v.characterName || (mine.bonus || 0) !== v.summary.initiativeBonus);
    let stillLinked = true;
    if (linkChanged || combatantChanged) {
      await mutateCampaign(req.params.id, (c) => {
        const p = c.players.find(x => x.playerName === v.playerName);
        // Re-checked on the fresh document: the player may have left or unlinked a moment ago.
        stillLinked = !!p && (linking || p.characterId === v.characterId);
        if (!stillLinked) return;
        p.characterId = v.characterId;
        p.characterName = v.characterName;
        const cb = c.encounter && c.encounter.active
          ? c.encounter.combatants.find(x => x.kind === 'player' && x.playerName === v.playerName) : null;
        if (cb) { cb.name = v.characterName; cb.bonus = v.summary.initiativeBonus; }
      });
    } else if (!linking) {
      // Nothing to write to the campaign, but the link may have gone while the copy was saved.
      const now = await Campaign.findById(req.params.id).select('players').lean();
      const p = now && (now.players || []).find(x => x.playerName === v.playerName);
      stillLinked = !!p && p.characterId === v.characterId;
    }
    if (!stillLinked) {
      await CampaignSheet.deleteMany({ campaignId: req.params.id, playerName: v.playerName });
      return res.status(409).json({ error: 'This character is not linked to the campaign.' });
    }
    res.json({ sheet, needAvatar });
  } catch (err) {
    fail(res, err);
  }
});

// One shared sheet, whole. `?ifNewer=<updatedAt>` answers { unchanged: true } when nothing changed,
// so a page that keeps a sheet open does not re-download it every few seconds.
router.get('/:id/sheets/:sheetId', async (req, res) => {
  try {
    const sheet = await CampaignSheet.findOne({ _id: req.params.sheetId, campaignId: req.params.id }).select('-avatarUrl').lean();
    if (!sheet) return res.status(404).json({ error: 'Shared sheet not found' });
    res.set('Cache-Control', 'no-store');
    const updatedAt = new Date(sheet.updatedAt).toISOString();
    if (req.query.ifNewer && req.query.ifNewer === updatedAt) return res.json({ unchanged: true, updatedAt });
    let character = {};
    let homebrew = [];
    try { character = JSON.parse(sheet.sheetJson || '{}'); } catch { /* stored text is corrupt — show an empty sheet */ }
    try { homebrew = JSON.parse(sheet.homebrewJson || '[]'); } catch { /* same */ }
    res.json({
      _id: String(sheet._id), playerName: sheet.playerName, characterId: sheet.characterId,
      characterName: sheet.characterName, summary: sheet.summary, avatarSig: sheet.avatarSig,
      hasAvatar: !!sheet.hasAvatar, charUpdatedAt: sheet.charUpdatedAt, updatedAt, character, homebrew,
    });
  } catch (err) {
    fail(res, err);
  }
});

// The portrait of a shared sheet, as an image (so <img src> works on every player's machine)
router.get('/:id/sheets/:sheetId/avatar', async (req, res) => {
  try {
    const sheet = await CampaignSheet.findOne({ _id: req.params.sheetId, campaignId: req.params.id }).select('avatarUrl').lean();
    const avatar = parseAvatar(sheet && sheet.avatarUrl);
    if (!avatar) return res.status(404).end();
    if (avatar.kind === 'url') return res.redirect(302, avatar.url);
    // The page asks with ?v=<avatarSig>, so a changed portrait is a new URL and this can be cached.
    res.set({ 'Content-Type': avatar.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    res.send(avatar.buffer);
  } catch (err) {
    fail(res, err);
  }
});

// ─── Initiative order ─────────────────────────────────
// Rules: server/initiative.js. Every answer is the encounter in turn order.

router.get('/:id/encounter', async (req, res) => {
  try {
    const campaign = await Campaign.findById(req.params.id).select('encounter').lean();
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    res.set('Cache-Control', 'no-store');
    res.json(init.encounterView(campaign.encounter));
  } catch (err) {
    fail(res, err);
  }
});

const sendEncounter = async (req, res, fn) => {
  try {
    const { campaign } = await mutateCampaign(req.params.id, fn);
    res.json(init.encounterView(campaign.encounter));
  } catch (err) {
    fail(res, err);
  }
};
const nextOrder = (enc) => enc.combatants.reduce((m, c) => Math.max(m, c.order || 0), -1) + 1;

// Start an encounter with every member who has a character. A running one is left alone unless
// the body says { restart: true }.
router.post('/:id/encounter/start', async (req, res) => {
  try {
    const sheets = await CampaignSheet.find({ campaignId: req.params.id }).select('playerName summary').lean();
    await sendEncounter(req, res, (c) => {
      if (c.encounter && c.encounter.active && !(req.body && req.body.restart)) return;
      c.encounter = { active: true, round: 0, currentId: '', startedAt: new Date(), combatants: init.playerCombatants(c.players, sheets) };
    });
  } catch (err) {
    fail(res, err);
  }
});

router.post('/:id/encounter/end', (req, res) => sendEncounter(req, res, (c) => {
  c.encounter = { active: false, round: 0, currentId: '', startedAt: null, combatants: [] };
}));

// Add creatures: { name, count?, initiative?, bonus? } — a group shares one initiative.
// Or put a member's character (back) into the fight: { playerName }.
router.post('/:id/encounter/combatants', (req, res) => sendEncounter(req, res, (c) => {
  const enc = c.encounter;
  if (!enc || !enc.active) throw new HttpError(409, 'No encounter is running.');
  const body = req.body || {};
  if (body.playerName) {
    if (enc.combatants.some(x => x.kind === 'player' && x.playerName === body.playerName)) return;
    const player = c.players.find(p => p.playerName === body.playerName);
    if (!player || !init.cleanName(player.characterName)) throw new HttpError(400, 'That player has no character linked.');
    enc.combatants.push({ name: init.cleanName(player.characterName), kind: 'player', playerName: player.playerName, initiative: init.cleanInitiative(body.initiative), bonus: init.cleanBonus(body.bonus), order: nextOrder(enc) });
    return;
  }
  if (!init.cleanName(body.name)) throw new HttpError(400, 'Enter a name.');
  const names = init.npcNames(body.name, body.count, enc.combatants.map(x => x.name));
  if (enc.combatants.length + names.length > init.MAX_COMBATANTS) throw new HttpError(400, 'Too many combatants.');
  let order = nextOrder(enc);
  for (const name of names) {
    enc.combatants.push({ name, kind: 'npc', playerName: '', initiative: init.cleanInitiative(body.initiative), bonus: init.cleanBonus(body.bonus), order: order++ });
  }
}));

// Change a combatant: { initiative?, name?, bonus? }
router.patch('/:id/encounter/combatants/:cid', (req, res) => sendEncounter(req, res, (c) => {
  const cb = c.encounter && c.encounter.active ? c.encounter.combatants.id(req.params.cid) : null;
  if (!cb) throw new HttpError(404, 'Combatant not found');
  const body = req.body || {};
  if (body.initiative !== undefined) cb.initiative = init.cleanInitiative(body.initiative);
  if (body.bonus !== undefined) cb.bonus = init.cleanBonus(body.bonus);
  if (body.name !== undefined && init.cleanName(body.name)) cb.name = init.cleanName(body.name);
}));

router.delete('/:id/encounter/combatants/:cid', (req, res) => sendEncounter(req, res, (c) => {
  const enc = c.encounter;
  const cb = enc && enc.active ? enc.combatants.id(req.params.cid) : null;
  if (!cb) return; // already gone
  const next = init.turnAfterRemoval(enc, cb._id);
  enc.combatants.pull(cb._id);
  enc.currentId = next.currentId;
  enc.round = next.round;
}));

// A player's own initiative: { playerName, initiative, bonus?, force? }. Used by the character
// sheet's Initiative roll, so it quietly does nothing when no encounter is running, and adds the
// player's character when the DM started the fight before they had linked one.
// Once turns are under way a number that is already set is kept unless `force` is true: any
// Initiative roll on the sheet arrives here, and a stray click mid-fight re-sorted the order and
// made the next "Next Turn" skip somebody. The tracker's own Reroll / typed value send `force`.
router.post('/:id/encounter/initiative', (req, res) => sendEncounter(req, res, (c) => {
  const enc = c.encounter;
  if (!enc || !enc.active) return;
  const body = req.body || {};
  const initiative = init.cleanInitiative(body.initiative);
  let cb = enc.combatants.find(x => x.kind === 'player' && x.playerName === body.playerName);
  if (!cb) {
    const player = c.players.find(p => p.playerName === body.playerName);
    if (!player || !init.cleanName(player.characterName)) throw new HttpError(400, 'Link a character to the campaign first.');
    enc.combatants.push({ name: init.cleanName(player.characterName), kind: 'player', playerName: player.playerName, initiative, bonus: init.cleanBonus(body.bonus), order: nextOrder(enc) });
    return;
  }
  const underWay = !!enc.currentId;
  const alreadySet = cb.initiative !== null && cb.initiative !== undefined;
  if (underWay && alreadySet && body.force !== true) return;
  cb.initiative = initiative;
  if (body.bonus !== undefined) cb.bonus = init.cleanBonus(body.bonus);
}));

// Next / previous turn. The body names whose turn the caller saw ({ from }); if the turn already
// moved (a double click, or the DM and the player both pressing), nothing happens.
const turn = (dir) => (req, res) => sendEncounter(req, res, (c) => {
  const enc = c.encounter;
  if (!enc || !enc.active) throw new HttpError(409, 'No encounter is running.');
  const from = req.body ? req.body.from : undefined;
  if (from !== undefined && String(from) !== String(enc.currentId || '')) return;
  const next = init.advanceTurn(enc, dir);
  enc.currentId = next.currentId;
  enc.round = next.round;
});
router.post('/:id/encounter/next', turn(1));
router.post('/:id/encounter/prev', turn(-1));

module.exports = router;
