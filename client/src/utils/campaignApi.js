// Network side of campaigns: sharing a character, driving the initiative tracker, and the
// campaign-server connection (host / join). Every campaign request goes to this player's own
// server, which forwards it to the campaign server (server/campaignProxy.js).
// The payloads and rules are pure and tested in utils/campaign.js, utils/campaignServer.js and
// server/initiative.js; this file only talks to the server. Nothing here throws — every call
// answers { ok, status, data, error, code, serverId, json } so callers can show a message instead
// of crashing:
//   code     — the `code` from an error body ('refused', 'bad-password', 'campaign-not-found' …),
//              'own-server-down' when this player's own server did not answer at all (fetch
//              threw, or Vite's proxy gave its empty 500 for a dead :3001 — ownServerDownReply)
//   serverId — the campaign server's X-OND-Server-Id header ('' when the answer did not come from
//              a campaign server: the proxy never invents it)
//   json     — the body parsed as JSON (an old server answers unknown paths with index.html)
import { buildShare } from './campaign';
import { readHomebrew } from './homebrew';
import { ownServerDownReply } from './campaignServer';

const OWN_SERVER_DOWN = 'Could not reach your own OND server. Is the app still running?';

export const getPlayerName = () => {
  try { return (localStorage.getItem('ond-player-name') || '').trim(); } catch { return ''; }
};

async function jsonRequest(method, url, body) {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    let json = false;
    let text = '';
    try { text = await res.text(); } catch { /* body unreadable */ }
    try { data = JSON.parse(text); json = true; } catch { /* non-JSON body */ }
    if (ownServerDownReply({ status: res.status, json, contentType: res.headers.get('Content-Type'), text })) {
      return { ok: false, status: 0, data: null, error: OWN_SERVER_DOWN, code: 'own-server-down', serverId: '', json: false };
    }
    const code = (data && typeof data === 'object' && typeof data.code === 'string') ? data.code : '';
    const serverId = res.headers.get('X-OND-Server-Id') || '';
    if (!res.ok) return { ok: false, status: res.status, data, error: data?.error || `The server responded with ${res.status}.`, code, serverId, json };
    return { ok: true, status: res.status, data, error: '', code, serverId, json };
  } catch {
    return { ok: false, status: 0, data: null, error: OWN_SERVER_DOWN, code: 'own-server-down', serverId: '', json: false };
  }
}

export const campaignRequest = (method, path, body) => jsonRequest(method, `/api/campaigns/${path}`, body);

/** Running the campaign server on this computer (loopback-only endpoints on the own server). */
export const campaignHostApi = {
  status: () => jsonRequest('GET', '/api/campaign-host'),
  start: (body) => jsonRequest('POST', '/api/campaign-host/start', body),
  stop: () => jsonRequest('POST', '/api/campaign-host/stop', {}),
  /** Contacts an outside service — call only when the user presses "Show public IP". */
  publicIp: () => jsonRequest('GET', '/api/campaign-host/public-ip'),
};

/** Which campaign server this computer talks to. `check` tests without saving (Join's Test). */
export const campaignConnectionApi = {
  get: () => jsonRequest('GET', '/api/campaign-connection'),
  connect: ({ url, password }) => jsonRequest('PUT', '/api/campaign-connection', { url, password }),
  check: ({ url, password }) => jsonRequest('PUT', '/api/campaign-connection', { url, password, dryRun: true }),
  test: () => jsonRequest('POST', '/api/campaign-connection/test', {}),
  disconnect: () => jsonRequest('DELETE', '/api/campaign-connection'),
};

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
