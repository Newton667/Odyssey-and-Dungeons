// The campaign API, served by the host's campaign server on the JSON file store (store.js).
//   node --test server/campaignServer/routes.test.js
//
// Same paths and response shapes as the campaign API before v1.12. Every change runs under the store's
// one lock (store.mutate / store.exclusive), which replaces the old versioned-save retries, the
// duplicate-key retry and the sheet-upload race re-checks. Inside exclusive() only `tx.*` may be
// used (the lock is not re-entrant).
//
// Error answers: an HttpError → its status + { error, code? }. Anything else → 500
// { error: 'Server error' } and a log line on the host — never err.message.
// Every "Campaign not found" carries code 'campaign-not-found' (campaignNotFound()); that is the
// only answer a client may treat as "this campaign is gone" and clear a local link for.

const express = require('express');
const init = require('../initiative');
const { cleanSheetUpload, parseAvatar } = require('../campaignSheets');
const {
  ID_RE, MAX_CAMPAIGNS, MAX_PLAYERS, MAX_SESSIONS, ROLL_LOG_MAX, LIVE_ROLLS,
  HttpError, campaignNotFound, withId, newCampaign, cleanEditable, newPlayer, newSession, newRoll,
} = require('./model');

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function sendError(res, err) {
  if (err instanceof HttpError) {
    const body = { error: err.message };
    if (err.code) body.code = err.code;
    return res.status(err.status).json(body);
  }
  console.error('Campaign server error:', err);
  return res.status(500).json({ error: 'Server error' });
}
const handle = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) { sendError(res, err); }
};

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
  const mine = (enc.combatants || []).find(c => c.kind === 'player' && c.playerName === playerName);
  if (!mine) return;
  const next = init.turnAfterRemoval(enc, mine._id);
  enc.combatants = enc.combatants.filter(c => c._id !== mine._id);
  enc.currentId = next.currentId;
  enc.round = next.round;
}

const nextOrder = (enc) => enc.combatants.reduce((m, c) => Math.max(m, c.order || 0), -1) + 1;
const LIST_FIELDS = ['_id', 'name', 'setting', 'dmName', 'status', 'sessions', 'imageUrl', 'joinCode', 'players'];
const pick = (obj, keys) => Object.fromEntries(keys.map(k => [k, obj[k]]));

function createCampaignRouter(store) {
  const router = express.Router();

  // Ids are 24-hex strings; anything else names nothing (and never reaches a file path).
  router.param('id', (req, res, next, id) => (ID_RE.test(id) ? next() : sendError(res, campaignNotFound())));
  router.param('sheetId', (req, res, next, id) => (ID_RE.test(id) ? next() : res.status(404).json({ error: 'Shared sheet not found' })));
  router.param('cid', (req, res, next, id) => (ID_RE.test(id) ? next() : res.status(404).json({ error: 'Combatant not found' })));

  const getOr404 = (id) => {
    const c = store.getCampaign(id);
    if (!c) throw campaignNotFound();
    return c;
  };

  router.get('/', handle(async (req, res) => {
    res.json(store.listCampaigns().map(c => pick(c, LIST_FIELDS)));
  }));

  router.get('/:id', handle(async (req, res) => {
    res.json(getOr404(req.params.id));
  }));

  // The join-code set and the count are read under the lock, so two creates cannot collide.
  router.post('/', handle(async (req, res) => {
    const created = await store.exclusive(async (tx) => {
      const all = tx.listCampaigns();
      if (all.length >= MAX_CAMPAIGNS) throw new HttpError(409, 'Too many campaigns on this server.');
      return tx.createCampaign(newCampaign(req.body, new Set(all.map(c => c.joinCode))));
    });
    res.status(201).json(created);
  }));

  router.put('/:id', handle(async (req, res) => {
    const c = await store.mutate(req.params.id, (d) => { Object.assign(d, cleanEditable(req.body)); });
    res.json(c);
  }));

  // No client calls this today (the Sessions tab only reads), but it is part of the API.
  router.post('/:id/sessions', handle(async (req, res) => {
    const c = await store.mutate(req.params.id, (d) => {
      d.sessions = d.sessions || [];
      if (d.sessions.length >= MAX_SESSIONS) throw new HttpError(409, 'Too many sessions in this campaign.');
      d.sessions.push(newSession(req.body, d.sessions.length + 1));
    });
    res.status(201).json(c);
  }));

  router.delete('/:id', handle(async (req, res) => {
    await store.deleteCampaign(req.params.id);
    res.json({ message: 'Campaign deleted' });
  }));

  // ─── Multiplayer ──────────────────────────────────────

  router.post('/join', handle(async (req, res) => {
    const body = req.body || {};
    const joinCode = str(body.joinCode, 20).toUpperCase();
    const playerName = str(body.playerName, 80);
    if (!joinCode || !playerName) throw new HttpError(400, 'joinCode and playerName required');
    const c = await store.exclusive(async (tx) => {
      const found = tx.listCampaigns().find(x => x.joinCode === joinCode);
      if (!found) throw new HttpError(404, 'Campaign not found. Check your join code.', 'bad-join-code');
      return tx.mutate(found._id, (d) => {
        const existing = d.players.find(p => p.playerName === playerName);
        if (existing) {
          existing.characterId = str(body.characterId, 80) || existing.characterId;
          existing.characterName = str(body.characterName, 80) || existing.characterName;
          return;
        }
        if (d.players.length >= MAX_PLAYERS) throw new HttpError(409, 'This campaign is full.');
        d.players.push(newPlayer({ playerName, characterId: body.characterId, characterName: body.characterName, role: 'player' }));
      });
    });
    res.json(c);
  }));

  // Leave: the player, their place in the initiative order and their shared sheet go together.
  router.post('/:id/leave', handle(async (req, res) => {
    // A missing name must be refused: deleteSheets(id, undefined) means "every sheet".
    const playerName = str((req.body || {}).playerName, 80);
    if (!playerName) throw new HttpError(400, 'playerName required');
    const c = await store.exclusive(async (tx) => {
      const out = await tx.mutate(req.params.id, (d) => {
        removePlayerCombatant(d, playerName);
        d.players = d.players.filter(p => p.playerName !== playerName);
      });
      await tx.deleteSheets(req.params.id, playerName);
      return out;
    });
    res.json(c);
  }));

  // Stop sharing a character: the player stays in the campaign with no character linked.
  router.post('/:id/unlink', handle(async (req, res) => {
    const { characterId } = req.body || {};
    const playerName = str((req.body || {}).playerName, 80);
    if (!playerName) throw new HttpError(400, 'playerName required');
    const c = await store.exclusive(async (tx) => {
      let unlinked = false;
      const out = await tx.mutate(req.params.id, (d) => {
        const player = d.players.find(p => p.playerName === playerName);
        if (!player) throw new HttpError(404, 'Player not found in campaign');
        // "Unlink THIS character" (sent when a character is deleted) must not take away a
        // different one the player has linked since.
        unlinked = !characterId || player.characterId === characterId;
        if (!unlinked) return;
        player.characterId = '';
        player.characterName = '';
        removePlayerCombatant(d, playerName);
      });
      if (unlinked) await tx.deleteSheets(req.params.id, playerName);
      return out;
    });
    res.json(c);
  }));

  router.patch('/:id/player', handle(async (req, res) => {
    const { playerName, characterId, characterName } = req.body || {};
    const c = await store.mutate(req.params.id, (d) => {
      const player = d.players.find(p => p.playerName === playerName);
      if (!player) throw new HttpError(404, 'Player not found in campaign');
      if (characterId) player.characterId = str(characterId, 80);
      if (characterName) player.characterName = str(characterName, 80);
    });
    res.json(c);
  }));

  router.post('/:id/rolls', handle(async (req, res) => {
    const roll = newRoll(req.body);
    await store.mutate(req.params.id, (d) => {
      d.rollLog = [...(d.rollLog || []), roll].slice(-ROLL_LOG_MAX);
    });
    res.json({ roll });
  }));

  router.get('/:id/rolls', handle(async (req, res) => {
    const c = getOr404(req.params.id);
    const since = req.query.since ? new Date(req.query.since) : null;
    const log = c.rollLog || [];
    res.json(since ? log.filter(r => new Date(r.timestamp) > since) : log.slice(-LIVE_ROLLS));
  }));

  router.get('/:id/players', handle(async (req, res) => {
    res.json(getOr404(req.params.id).players || []);
  }));

  // Everything the campaign page refreshes, in one request.
  router.get('/:id/live', handle(async (req, res) => {
    const c = getOr404(req.params.id);
    // New rolls = the ones AFTER the last roll the page already has, by position in the log. The
    // host stamps every roll now, but a timestamp comparison is still never used for this.
    const rollLog = (c.rollLog || []).slice(-LIVE_ROLLS);
    const at = req.query.after ? rollLog.findIndex(r => String(r._id) === req.query.after) : -1;
    const rolls = at === -1 ? rollLog : rollLog.slice(at + 1);
    res.set('Cache-Control', 'no-store');
    res.json({ players: c.players || [], rolls, sheets: linkedSheets(c.players, store.listSheets(req.params.id)), encounter: init.encounterView(c.encounter) });
  }));

  // ─── Shared character sheets ──────────────────────────

  router.get('/:id/sheets', handle(async (req, res) => {
    const c = getOr404(req.params.id);
    res.set('Cache-Control', 'no-store');
    res.json(linkedSheets(c.players, store.listSheets(req.params.id)));
  }));

  // Share (or refresh) the caller's character. `link: true` (the campaign page's picker) makes it
  // the player's character; without it this is a routine refresh, accepted only for the character
  // that IS linked (409 otherwise) — a refresh must never link. The portrait is only sent when it
  // changed (avatarSig handshake → needAvatar). The whole body runs under the lock.
  router.put('/:id/sheets', handle(async (req, res) => {
    const cleaned = cleanSheetUpload(req.body);
    if (!cleaned.ok) throw new HttpError(400, cleaned.error);
    const v = cleaned.value;
    const id = req.params.id;
    const linking = req.body.link === true;

    const out = await store.exclusive(async (tx) => {
      const campaign = tx.getCampaign(id);
      if (!campaign) throw campaignNotFound();
      const player = (campaign.players || []).find(p => p.playerName === v.playerName);
      if (!player) throw new HttpError(403, 'Join the campaign before sharing a character.');
      if (!linking && player.characterId !== v.characterId) {
        throw new HttpError(409, 'This character is not linked to the campaign.');
      }
      const existing = tx.findSheetByPlayer(id, v.playerName);
      const set = {
        characterId: v.characterId, characterName: v.characterName, summary: v.summary,
        sheetJson: v.sheetJson, homebrewJson: v.homebrewJson, charUpdatedAt: v.charUpdatedAt,
      };
      let needAvatar = false;
      if (v.avatarUrl !== undefined) {
        // The fingerprint is kept even when the portrait itself was refused (too large, not an
        // image): otherwise every refresh would ask for it and receive it again.
        set.avatarUrl = v.avatarUrl;
        set.avatarSig = v.avatarSig;
        set.hasAvatar = !!parseAvatar(v.avatarUrl);
      } else if (((existing && existing.avatarSig) || '') !== v.avatarSig) {
        needAvatar = true;
      }
      const sheet = await tx.upsertSheet(id, v.playerName, set);

      // Keep the campaign's own record of this player in step (written only when it differs).
      await tx.mutate(id, (d) => {
        const p = d.players.find(x => x.playerName === v.playerName);
        p.characterId = v.characterId;
        p.characterName = v.characterName;
        const cb = d.encounter && d.encounter.active
          ? (d.encounter.combatants || []).find(x => x.kind === 'player' && x.playerName === v.playerName) : null;
        if (cb) { cb.name = v.characterName; cb.bonus = v.summary.initiativeBonus; }
      });
      return { sheet, needAvatar };
    });
    res.json(out);
  }));

  // One shared sheet, whole. `?ifNewer=<updatedAt>` → { unchanged: true } when nothing changed.
  router.get('/:id/sheets/:sheetId', handle(async (req, res) => {
    const sheet = await store.getSheet(req.params.id, req.params.sheetId);
    if (!sheet) throw new HttpError(404, 'Shared sheet not found');
    res.set('Cache-Control', 'no-store');
    const updatedAt = new Date(sheet.updatedAt).toISOString();
    if (req.query.ifNewer && req.query.ifNewer === updatedAt) return res.json({ unchanged: true, updatedAt });
    let character = {};
    let homebrew = [];
    try { character = JSON.parse(sheet.sheetJson || '{}'); } catch { /* stored text is corrupt — show an empty sheet */ }
    try { homebrew = JSON.parse(sheet.homebrewJson || '[]'); } catch { /* same */ }
    return res.json({
      _id: sheet._id, playerName: sheet.playerName, characterId: sheet.characterId,
      characterName: sheet.characterName, summary: sheet.summary, avatarSig: sheet.avatarSig,
      hasAvatar: !!sheet.hasAvatar, charUpdatedAt: sheet.charUpdatedAt, updatedAt, character, homebrew,
    });
  }));

  // The portrait of a shared sheet, as an image (so <img src> works through every player's proxy).
  router.get('/:id/sheets/:sheetId/avatar', handle(async (req, res) => {
    const avatar = parseAvatar(await store.getAvatar(req.params.id, req.params.sheetId));
    if (!avatar) return res.status(404).end();
    if (avatar.kind === 'url') return res.redirect(302, avatar.url);
    // The page asks with ?v=<avatarSig>, so a changed portrait is a new URL and this can be cached.
    res.set({ 'Content-Type': avatar.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    return res.send(avatar.buffer);
  }));

  // ─── Initiative order ─────────────────────────────────
  // Rules: server/initiative.js. Every answer is the encounter in turn order. Every pushed
  // combatant goes through withId(): whose turn it is is stored as a combatant id.

  router.get('/:id/encounter', handle(async (req, res) => {
    const c = getOr404(req.params.id);
    res.set('Cache-Control', 'no-store');
    res.json(init.encounterView(c.encounter));
  }));

  const sendEncounter = (fn) => handle(async (req, res) => {
    const c = await store.mutate(req.params.id, (d) => fn(d, req));
    res.json(init.encounterView(c.encounter));
  });

  // Start with every member who has a character. A running one is left alone unless { restart: true }.
  router.post('/:id/encounter/start', sendEncounter((c, req) => {
    if (c.encounter && c.encounter.active && !(req.body && req.body.restart)) return;
    const sheets = store.listSheets(req.params.id);
    c.encounter = {
      active: true, round: 0, currentId: '', startedAt: new Date().toISOString(),
      combatants: init.playerCombatants(c.players, sheets).map(withId),
    };
  }));

  router.post('/:id/encounter/end', sendEncounter((c) => {
    c.encounter = { active: false, round: 0, currentId: '', startedAt: null, combatants: [] };
  }));

  // Add creatures: { name, count?, initiative?, bonus?, hp?, ac?, monsterRef? } — a group shares one
  // initiative. `hp` is a number for every copy or a per-copy array (missing copies stay unset);
  // maxHp starts equal to hp. monsterRef is only a pointer { edition, key } — no monster data.
  // Or put a member's character (back) into the fight: { playerName }.
  router.post('/:id/encounter/combatants', sendEncounter((c, req) => {
    const enc = c.encounter;
    if (!enc || !enc.active) throw new HttpError(409, 'No encounter is running.');
    const body = req.body || {};
    if (body.playerName) {
      if (enc.combatants.some(x => x.kind === 'player' && x.playerName === body.playerName)) return;
      const player = c.players.find(p => p.playerName === body.playerName);
      if (!player || !init.cleanName(player.characterName)) throw new HttpError(400, 'That player has no character linked.');
      enc.combatants.push(withId({ name: init.cleanName(player.characterName), kind: 'player', playerName: player.playerName, initiative: init.cleanInitiative(body.initiative), bonus: init.cleanBonus(body.bonus), order: nextOrder(enc) }));
      return;
    }
    if (!init.cleanName(body.name)) throw new HttpError(400, 'Enter a name.');
    const names = init.npcNames(body.name, body.count, enc.combatants.map(x => x.name));
    if (enc.combatants.length + names.length > init.MAX_COMBATANTS) throw new HttpError(400, 'Too many combatants.');
    let order = nextOrder(enc);
    const ac = init.cleanAc(body.ac);
    const monsterRef = init.cleanMonsterRef(body.monsterRef);
    names.forEach((name, i) => {
      const hp = init.cleanHp(Array.isArray(body.hp) ? body.hp[i] : body.hp);
      enc.combatants.push(withId({
        name, kind: 'npc', playerName: '', initiative: init.cleanInitiative(body.initiative), bonus: init.cleanBonus(body.bonus), order: order++,
        ...(hp !== null && { hp, maxHp: hp }),
        ...(ac !== null && { ac }),
        ...(monsterRef && { monsterRef }),
      }));
    });
  }));

  // Change a combatant: { initiative?, name?, bonus?, hp?, maxHp?, ac? } (hp/maxHp/ac: creatures only)
  router.patch('/:id/encounter/combatants/:cid', sendEncounter((c, req) => {
    const cb = c.encounter && c.encounter.active ? (c.encounter.combatants || []).find(x => x._id === req.params.cid) : null;
    if (!cb) throw new HttpError(404, 'Combatant not found');
    const body = req.body || {};
    if (body.initiative !== undefined) cb.initiative = init.cleanInitiative(body.initiative);
    if (body.bonus !== undefined) cb.bonus = init.cleanBonus(body.bonus);
    if (body.name !== undefined && init.cleanName(body.name)) cb.name = init.cleanName(body.name);
    if (cb.kind === 'npc') {
      if (body.hp !== undefined) cb.hp = init.cleanHp(body.hp);
      if (body.maxHp !== undefined) cb.maxHp = init.cleanHp(body.maxHp);
      if (body.ac !== undefined) cb.ac = init.cleanAc(body.ac);
    }
  }));

  router.delete('/:id/encounter/combatants/:cid', sendEncounter((c, req) => {
    const enc = c.encounter;
    const cb = enc && enc.active ? (enc.combatants || []).find(x => x._id === req.params.cid) : null;
    if (!cb) return; // already gone
    const next = init.turnAfterRemoval(enc, cb._id);
    enc.combatants = enc.combatants.filter(x => x._id !== cb._id);
    enc.currentId = next.currentId;
    enc.round = next.round;
  }));

  // A player's own initiative: { playerName, initiative, bonus?, force? } (the sheet's Initiative
  // roll). Quietly does nothing without an encounter; adds the player's character when the DM
  // started before they linked one. Once turns are under way a set number is kept unless `force`.
  router.post('/:id/encounter/initiative', sendEncounter((c, req) => {
    const enc = c.encounter;
    if (!enc || !enc.active) return;
    const body = req.body || {};
    const initiative = init.cleanInitiative(body.initiative);
    const cb = enc.combatants.find(x => x.kind === 'player' && x.playerName === body.playerName);
    if (!cb) {
      const player = c.players.find(p => p.playerName === body.playerName);
      if (!player || !init.cleanName(player.characterName)) throw new HttpError(400, 'Link a character to the campaign first.');
      enc.combatants.push(withId({ name: init.cleanName(player.characterName), kind: 'player', playerName: player.playerName, initiative, bonus: init.cleanBonus(body.bonus), order: nextOrder(enc) }));
      return;
    }
    const underWay = !!enc.currentId;
    const alreadySet = cb.initiative !== null && cb.initiative !== undefined;
    if (underWay && alreadySet && body.force !== true) return;
    cb.initiative = initiative;
    if (body.bonus !== undefined) cb.bonus = init.cleanBonus(body.bonus);
  }));

  // Next / previous turn. The body names whose turn the caller saw ({ from }); if the turn
  // already moved (a double click, or the DM and the player both pressing), nothing happens.
  const turn = (dir) => sendEncounter((c, req) => {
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

  return router;
}

module.exports = { createCampaignRouter, linkedSheets };
