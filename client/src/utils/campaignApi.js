// Network side of campaigns: sharing a character and driving the initiative tracker.
// The payloads and rules are pure and tested in utils/campaign.js / server/initiative.js; this
// file only talks to the server. Nothing here throws — every call answers
// { ok, status, data, error } so callers can show a message instead of crashing.
import { buildShare } from './campaign';
import { readHomebrew } from './homebrew';

export const getPlayerName = () => {
  try { return (localStorage.getItem('ond-player-name') || '').trim(); } catch { return ''; }
};

export async function campaignRequest(method, path, body) {
  try {
    const res = await fetch(`/api/campaigns/${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON body */ }
    if (!res.ok) return { ok: false, status: res.status, data, error: data?.error || `The server responded with ${res.status}.` };
    return { ok: true, status: res.status, data, error: '' };
  } catch {
    return { ok: false, status: 0, data: null, error: 'Could not reach the server.' };
  }
}

/**
 * Upload (or refresh) the read-only copy of `char` that the campaign shows to the party.
 * The portrait is left out unless the server says its copy is missing or different.
 *
 * `link: true` — the player chose this character for the campaign (the campaign page's picker,
 * and nothing else). Without it this is a refresh, which the server only accepts for the
 * character that is already linked (409 otherwise): a background refresh must never be able to
 * link a character, or it would undo a "Stop Sharing" it happened to overlap.
 */
export async function shareCharacter(campaignId, playerName, char, { link = false } = {}) {
  if (!campaignId || !playerName || !char?._id) return { ok: false, status: 0, data: null, error: 'Nothing to share.' };
  const { avatarUrl, ...rest } = buildShare(char, readHomebrew());
  const body = { playerName, ...rest, ...(link ? { link: true } : {}) };
  let r = await campaignRequest('PUT', `${campaignId}/sheets`, body);
  if (r.ok && r.data?.needAvatar) r = await campaignRequest('PUT', `${campaignId}/sheets`, { ...body, avatarUrl });
  return r;
}

// Initiative tracker. Every call answers the encounter in turn order (see server/initiative.js).
export const encounterApi = {
  get: (id) => campaignRequest('GET', `${id}/encounter`),
  start: (id) => campaignRequest('POST', `${id}/encounter/start`, {}),
  end: (id) => campaignRequest('POST', `${id}/encounter/end`, {}),
  next: (id, from) => campaignRequest('POST', `${id}/encounter/next`, { from }),
  prev: (id, from) => campaignRequest('POST', `${id}/encounter/prev`, { from }),
  add: (id, body) => campaignRequest('POST', `${id}/encounter/combatants`, body),
  update: (id, cid, body) => campaignRequest('PATCH', `${id}/encounter/combatants/${cid}`, body),
  remove: (id, cid) => campaignRequest('DELETE', `${id}/encounter/combatants/${cid}`),
  /**
   * The caller's own initiative. Does nothing when no fight is on. Once turns are under way a
   * number that is already set is kept unless `force` — the sheet's Initiative roll never forces
   * (a stray click must not reshuffle the order); the tracker's own Reroll / typed value does.
   */
  setMine: (id, playerName, initiative, bonus, force = false) => campaignRequest('POST', `${id}/encounter/initiative`, { playerName, initiative, bonus, ...(force ? { force: true } : {}) }),
};

export const postCampaignRoll = (id, roll) => campaignRequest('POST', `${id}/rolls`, roll);
