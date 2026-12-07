// Campaign helpers: the numbers and payloads shared between the character sheet, the campaign page
// and the initiative tracker. Pure (storage is passed in), so they are unit-tested.
//
// A character is never edited through a campaign. Its owner's browser stays the only place it
// lives; what the party sees is a read-only COPY built here (`buildShare`) and refreshed by the
// owner's app. See Docs/known-patterns-and-gotchas.md → "Campaign sharing".
import { ABILITIES, FEAT_EFFECTS } from './dndConstants';
import { modVal } from './dndHelpers';
import { getClassLevels } from './classData';
import { getCharClasses, getTotalLevel, formatClasses } from './multiclass';
import { EQUIPMENT_TYPES } from './homebrew';

const SHARE_TYPES = [...EQUIPMENT_TYPES, 'spell'];

const CHAR_PREFIX = 'ond-char-';
const CHAR_INDEX_KEY = 'ond-char-index';

// ─── Derived stats (the sheet uses these too — one source of truth) ───────────

/** Ability scores as played: base + the per-ability misc bonus set in the editor. */
export function effectiveScores(char) {
  return ABILITIES.reduce((o, ab) => {
    o[ab] = (char?.abilityScores?.[ab] ?? 10) + (char?.abilityBonuses?.[ab] || 0);
    return o;
  }, {});
}

const featNames = (char) => (Array.isArray(char?.feats) ? char.feats : [])
  .map(f => (typeof f === 'string' ? f : (f?.name || ''))).filter(Boolean);

/** Unconditional feat bonuses to derived stats (Alert → initiative, Observant → passives). */
export function featEffectTotals(char) {
  const totals = { initiative: 0, passivePerception: 0, passiveInvestigation: 0 };
  const names = new Set(featNames(char));
  for (const name of names) {
    const eff = FEAT_EFFECTS[name];
    if (eff) for (const k in eff) totals[k] = (totals[k] || 0) + eff[k];
  }
  // Alert changed between editions: 2014 = flat +5 (FEAT_EFFECTS); 2024 = + proficiency bonus.
  if (names.has('Alert') && char?.ruleset === '2024') totals.initiative = totals.initiative - 5 + (char?.proficiencyBonus || 2);
  return totals;
}

/** Bard's Jack of All Trades: half proficiency on checks that don't already add it (initiative is one). */
export function jackOfAllTradesBonus(char) {
  const bardLevel = getCharClasses(char || {}).find(c => c.class === 'Bard')?.level || 0;
  if (!bardLevel) return 0;
  const jackLevel = Number(Object.entries(getClassLevels('Bard', char?.ruleset)).find(([, fs]) => fs.includes('Jack of All Trades'))?.[0] || 2);
  return bardLevel >= jackLevel ? Math.floor((char?.proficiencyBonus || 2) / 2) : 0;
}

/** The number added to a d20 for initiative. */
export function initiativeModifier(char) {
  return modVal(effectiveScores(char).dexterity) + jackOfAllTradesBonus(char)
    + featEffectTotals(char).initiative + (Number(char?.initiativeBonus) || 0);
}

export function passivePerception(char) {
  const pb = char?.proficiencyBonus || 2;
  const prof = char?.skillExpertise?.includes('Perception') ? pb * 2
    : char?.skillProficiencies?.includes('Perception') ? pb : jackOfAllTradesBonus(char);
  return 10 + modVal(effectiveScores(char).wisdom) + prof + featEffectTotals(char).passivePerception;
}

// ─── Sharing a character with the party ──────────────────────────────────────

/**
 * Short fingerprint of a portrait, so it is uploaded once and not with every HP change.
 * '' = no portrait. (FNV-1a over the text; a data URL is ~30 KB, this takes microseconds.)
 */
export function avatarSignature(url) {
  if (typeof url !== 'string' || !url) return '';
  let h = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) {
    h ^= url.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${url.length}:${(h >>> 0).toString(36)}`;
}

const nameOf = (v) => (typeof v === 'string' ? v : (v && typeof v.name === 'string' ? v.name : ''));

/** Every item/spell name the character refers to — used to pick the homebrew worth bundling. */
function referencedNames(char) {
  const names = new Set();
  for (const key of ['equipment', 'equippedItems', 'attunedItems', 'preparedSpells', 'knownSpells', 'cantrips']) {
    for (const v of (Array.isArray(char?.[key]) ? char[key] : [])) { const n = nameOf(v); if (n) names.add(n); }
  }
  for (const k of Object.keys(char?.ammo && typeof char.ammo === 'object' ? char.ammo : {})) names.add(k);
  return names;
}

/**
 * What gets uploaded when a character is shared with a campaign.
 *  - `sheet`: the character WITHOUT its portrait (sent separately, once) and WITHOUT the free-text
 *    `notes` field — notes are the player's private scratchpad and stay on their device.
 *  - `summary`: the few numbers the party list and the tracker show.
 *  - `homebrew`: the homebrew items/spells this character uses, so they resolve on other machines.
 */
export function buildShare(char, homebrewItems) {
  const { avatarUrl, notes: _notes, ...sheet } = char || {};
  const used = referencedNames(char);
  const override = char?.acOverride;
  return {
    characterId: char?._id || '',
    characterName: char?.name || '',
    charUpdatedAt: char?.updatedAt || '',
    summary: {
      race: char?.race || '',
      classLabel: formatClasses(char || {}, { withSubclass: true }),
      level: getTotalLevel(char || {}),
      currentHp: Number(char?.currentHp) || 0,
      maxHp: Number(char?.maxHp) || 0,
      temporaryHp: Number(char?.temporaryHp) || 0,
      armorClass: (override !== null && override !== undefined && override !== '') ? Number(override) || 0 : Number(char?.armorClass) || 0,
      initiativeBonus: initiativeModifier(char),
      passivePerception: passivePerception(char),
      speed: Number(char?.speed) || 0,
      conditions: (Array.isArray(char?.activeConditions) ? char.activeConditions : []).filter(c => typeof c === 'string'),
    },
    sheet,
    // Allowlist, not a name match alone: only what a sheet can reference (equipment + spells)
    // goes to the campaign server. Homebrew monsters — and any future non-sheet type — never do.
    homebrew: (Array.isArray(homebrewItems) ? homebrewItems : [])
      .filter(h => h && SHARE_TYPES.includes(h.type) && used.has(h.name)),
    avatarUrl: typeof avatarUrl === 'string' ? avatarUrl : '',
    avatarSig: avatarSignature(avatarUrl),
  };
}

/** <img src> for a shared sheet's portrait ('' when it has none). */
export function sharedAvatarSrc(campaignId, sheet) {
  if (!sheet?._id || !sheet.hasAvatar) return '';
  return `/api/campaigns/${campaignId}/sheets/${sheet._id}/avatar?v=${encodeURIComponent(sheet.avatarSig)}`;
}

/** Should the owner's app upload a fresh copy? `shared` is their entry from the sheets list. */
export function needsReshare(char, shared) {
  if (!char?._id) return false;
  if (!shared || shared.characterId !== char._id) return true;
  const local = new Date(char.updatedAt || 0).getTime();
  const remote = new Date(shared.charUpdatedAt || 0).getTime();
  return Number.isFinite(local) && local > (Number.isFinite(remote) ? remote : 0);
}

/**
 * Record on this device which character is in `campaignId` (the sheet reads `char.campaignId` to
 * post rolls, share itself and show the turn order). Clears the mark from every other character;
 * `characterId` '' only clears. `fallbackChar` is stored when this browser has no copy yet.
 * `serverId` (optional) is the campaign server the link belongs to (`campaignServerId`), so a
 * "campaign not found" from a different host never clears it. Clearing removes both fields.
 * Not an edit: `updatedAt` is left alone so list order and the backup policy are unaffected.
 */
export function setLocalCampaignLink(storage, campaignId, characterId, fallbackChar, serverId = '') {
  const keys = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith(CHAR_PREFIX) && k !== CHAR_INDEX_KEY) keys.push(k);
  }
  // A server id belongs to the link it was saved with: when the campaign changes and no new id
  // is known, the old one must go, or a 404 from that old server could clear the new link.
  const linked = (c) => {
    const { campaignServerId: oldServer, ...rest } = c;
    const keep = serverId || (c.campaignId === campaignId ? oldServer : '');
    return { ...rest, campaignId, ...(keep ? { campaignServerId: keep } : {}) };
  };
  let found = false;
  for (const k of keys) {
    let c = null;
    try { c = JSON.parse(storage.getItem(k)); } catch { /* corrupt entry — leave it */ }
    if (!c || typeof c !== 'object' || Array.isArray(c) || !c._id) continue;
    const isTarget = !!characterId && c._id === characterId;
    if (isTarget) found = true;
    if (isTarget && (c.campaignId !== campaignId || (serverId && c.campaignServerId !== serverId))) {
      try { storage.setItem(k, JSON.stringify(linked(c))); } catch { /* quota */ }
    } else if (!isTarget && c.campaignId === campaignId) {
      try { storage.setItem(k, JSON.stringify(withoutCampaignLink(c, campaignId))); } catch { /* quota */ }
    }
  }
  if (characterId && !found && fallbackChar && fallbackChar._id === characterId) {
    try { storage.setItem(`${CHAR_PREFIX}${characterId}`, JSON.stringify(linked(fallbackChar))); } catch { /* quota */ }
  }
}

/** `prev` without its link to `campaignId` (both fields); the same object when not linked there. */
export function withoutCampaignLink(prev, campaignId) {
  if (!prev || prev.campaignId !== campaignId) return prev;
  const { campaignId: _id, campaignServerId: _sid, ...rest } = prev;
  return rest;
}

/**
 * The open sheet adopts the link fields of the stored copy (written by the campaign page, maybe in
 * another tab). The same object when both `campaignId` and `campaignServerId` already match.
 */
export function applyStoredCampaignLink(prev, stored) {
  if (!prev) return prev;
  const s = stored && typeof stored === 'object' ? stored : {};
  if (prev.campaignId === s.campaignId && prev.campaignServerId === s.campaignServerId) return prev;
  const { campaignId: _id, campaignServerId: _sid, ...rest } = prev;
  return {
    ...rest,
    ...(s.campaignId ? { campaignId: s.campaignId } : {}),
    ...(s.campaignId && s.campaignServerId ? { campaignServerId: s.campaignServerId } : {}),
  };
}

/**
 * The campaign server says `campaignId` does not exist: unlink it on this device and tell an open
 * sheet in THIS tab (the `storage` event only fires in other tabs), or its next save would write
 * the link back.
 */
export function dropStaleCampaignLink(campaignId, { storage = globalThis.localStorage, target = globalThis.window } = {}) {
  setLocalCampaignLink(storage, campaignId, '');
  try {
    target?.dispatchEvent(new CustomEvent('ond-campaign-link-cleared', { detail: { campaignId } }));
  } catch { /* no window (tests) */ }
}

// ─── Small display helpers ───────────────────────────────────────────────────

export function timeAgo(iso, now = Date.now()) {
  const t = new Date(iso || NaN).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} hr ago`;
  const d = Math.round(s / 86400);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

/** The campaign member with exactly this name (names are the only identity there is), or null. */
export function findPlayer(campaign, playerName) {
  return (Array.isArray(campaign?.players) ? campaign.players : []).find(p => p?.playerName === playerName) || null;
}

/** d20 + bonus without the 3D dice — for the DM rolling monsters. */
export function quickD20(bonus = 0, rng = Math.random) {
  return Math.floor(rng() * 20) + 1 + (Number(bonus) || 0);
}
