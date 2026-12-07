// Initiative order for a campaign encounter. Pure functions over plain data (no express, no file
// access) so the rules are testable: `node --test server/initiative.test.js`.
//
// An encounter is { active, round, currentId, combatants: [{ _id, name, kind, playerName,
// initiative, bonus, order, hp?, maxHp?, ac?, monsterRef? }] } (the last four: creatures only). Whose turn it is is stored as a combatant ID, never an index:
// people join, leave and re-roll mid-fight, and an index would then point at somebody else.

const MAX_NAME = 60;
const MAX_GROUP = 20;
const MAX_COMBATANTS = 100;
const MAX_HP = 9999;
const MAX_AC = 99;
// A creature's stat block is looked up on each player's own machine from this pointer; the
// campaign server never stores monster data, only { edition, key }.
// 'mm2014' = an entry from the DM's own local Monster Manual import (resolved on the DM's machine only).
const MONSTER_REF_EDITIONS = ['2014', '2024', 'homebrew', 'mm2014'];
const MAX_REF_KEY = 80;

const idOf = (c) => String(c && c._id !== undefined && c._id !== null ? c._id : '');

/** A rolled/typed initiative → whole number in -99..999, or null for "not rolled yet". */
function cleanInitiative(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(-99, Math.min(999, Math.trunc(n)));
}

/** Initiative modifier → whole number in -99..99, 0 when missing or junk. */
function cleanBonus(v) {
  const n = cleanInitiative(v);
  return n === null ? 0 : Math.max(-99, Math.min(99, n));
}

function cleanName(v) {
  return typeof v === 'string' ? v.trim().slice(0, MAX_NAME) : '';
}

/** Whole number clamped to 0..max; blank, boolean or non-finite → null ("not set"). */
function cleanWhole(v, max) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(max, Math.trunc(n)));
}

/** A creature's current or max HP → 0..9999, or null. 0 is a real value (down). */
const cleanHp = (v) => cleanWhole(v, MAX_HP);
/** A creature's AC → 0..99, or null. */
const cleanAc = (v) => cleanWhole(v, MAX_AC);

/** { edition, key } pointer to a stat block, or null. Never more than those two fields. */
function cleanMonsterRef(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (!MONSTER_REF_EDITIONS.includes(v.edition)) return null;
  const key = typeof v.key === 'string' ? v.key.trim() : '';
  if (!key || key.length > MAX_REF_KEY) return null;
  return { edition: v.edition, key };
}

/**
 * Turn order: highest initiative first; anyone who has not rolled goes last; a tie goes to the
 * higher modifier, then to whoever was added first. Returns a new array.
 */
function sortCombatants(list) {
  // Entries that are not combatants (a null left by a damaged array) are dropped, never sorted:
  // one of them must not take the whole tracker down.
  return (Array.isArray(list) ? list.filter(c => c && typeof c === 'object') : []).sort((a, b) => {
    const ai = a.initiative === null || a.initiative === undefined ? null : a.initiative;
    const bi = b.initiative === null || b.initiative === undefined ? null : b.initiative;
    if (ai === null && bi !== null) return 1;
    if (bi === null && ai !== null) return -1;
    if (ai !== null && bi !== null && ai !== bi) return bi - ai;
    if ((b.bonus || 0) !== (a.bonus || 0)) return (b.bonus || 0) - (a.bonus || 0);
    return (a.order || 0) - (b.order || 0);
  });
}

/**
 * Next (dir 1) or previous (dir -1) turn → { currentId, round }.
 * No turn yet → the top of the order, round 1. Going back never leaves round 1.
 */
function advanceTurn(enc, dir) {
  const order = sortCombatants(enc && enc.combatants).map(idOf);
  const round = Math.max(0, Number(enc && enc.round) || 0);
  if (order.length === 0) return { currentId: '', round };
  const current = String((enc && enc.currentId) || '');
  if (!current) return { currentId: order[0], round: Math.max(1, round) };
  const idx = order.indexOf(current);
  if (idx === -1) return { currentId: order[0], round: Math.max(1, round) };
  if (dir >= 0) {
    return idx === order.length - 1
      ? { currentId: order[0], round: round + 1 }
      : { currentId: order[idx + 1], round };
  }
  if (idx === 0) {
    return round > 1 ? { currentId: order[order.length - 1], round: round - 1 } : { currentId: current, round };
  }
  return { currentId: order[idx - 1], round };
}

/** Turn pointer after `removeId` leaves. Only moves when it was that combatant's turn. */
function turnAfterRemoval(enc, removeId) {
  const round = Math.max(0, Number(enc && enc.round) || 0);
  const current = String((enc && enc.currentId) || '');
  if (!current || current !== String(removeId)) return { currentId: current, round };
  const next = advanceTurn(enc, 1);
  // Alone in the fight: advancing "wraps" onto the combatant being removed.
  return next.currentId === current ? { currentId: '', round } : next;
}

/** The combatants a new encounter starts with: every player (or DM) who has a character. */
function playerCombatants(players, sheets) {
  const bonusBy = new Map((Array.isArray(sheets) ? sheets : []).map(s => [s.playerName, cleanBonus(s.summary && s.summary.initiativeBonus)]));
  return (Array.isArray(players) ? players : [])
    .filter(p => p && p.playerName && cleanName(p.characterName))
    .map((p, i) => ({
      name: cleanName(p.characterName), kind: 'player', playerName: p.playerName,
      initiative: null, bonus: bonusBy.get(p.playerName) || 0, order: i,
    }));
}

/** Names for `count` new creatures, numbered so none collides with a name already in the fight. */
function npcNames(name, count, existingNames) {
  const base = cleanName(name) || 'Creature';
  const n = Math.max(1, Math.min(MAX_GROUP, Math.trunc(Number(count)) || 1));
  const taken = new Set(Array.isArray(existingNames) ? existingNames : []);
  if (n === 1 && !taken.has(base)) return [base];
  const out = [];
  // A lone "Ogre" already in the fight counts as number 1.
  let num = taken.has(base) ? 2 : 1;
  while (out.length < n) {
    const candidate = `${base} ${num++}`;
    if (!taken.has(candidate)) out.push(candidate);
  }
  return out;
}

/** What the API sends: plain objects in turn order, ids as strings. */
function encounterView(enc) {
  if (!enc || !enc.active) return { active: false, round: 0, currentId: '', combatants: [] };
  return {
    active: true,
    round: Math.max(0, Number(enc.round) || 0),
    currentId: String(enc.currentId || ''),
    combatants: sortCombatants(enc.combatants).map(c => ({
      _id: idOf(c), name: c.name || '', kind: c.kind === 'player' ? 'player' : 'npc',
      playerName: c.playerName || '',
      initiative: c.initiative === undefined ? null : c.initiative,
      bonus: c.bonus || 0,
      // Only when set, so an old client (and the old deep-equal) sees the same shape.
      ...(c.hp !== null && c.hp !== undefined && { hp: c.hp }),
      ...(c.maxHp !== null && c.maxHp !== undefined && { maxHp: c.maxHp }),
      ...(c.ac !== null && c.ac !== undefined && { ac: c.ac }),
      ...(c.monsterRef && { monsterRef: { edition: c.monsterRef.edition, key: c.monsterRef.key } }),
    })),
  };
}

module.exports = {
  MAX_COMBATANTS, MAX_HP, MAX_AC, MONSTER_REF_EDITIONS, cleanInitiative, cleanBonus, cleanName,
  cleanHp, cleanAc, cleanMonsterRef, sortCombatants, advanceTurn,
  turnAfterRemoval, playerCombatants, npcNames, encounterView,
};
