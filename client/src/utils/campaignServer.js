// Campaign-server connection rules for the pages: which failures are connection problems, the
// sentence to show for each, the router/firewall steps for a host, the "restart the app" check and
// the conservative rule for clearing a stale campaign link. Pure — tested in campaignServer.test.js.
//
// Every request goes to this player's own server, which forwards it to the campaign server
// (server/campaignProxy.js). Its error answers carry a `code`; campaignRequest passes it through.

export const CONNECTION_CODES = new Set([
  'not-connected', 'refused', 'timeout', 'bad-address', 'unreachable', 'bad-password',
  'too-many-attempts', 'busy', 'bad-reply', 'too-many-requests', 'not-ond', 'protocol',
  'own-server-down',
]);

/**
 * True when a reply means this player's OWN server is not running. Under the Vite dev server (what
 * the launchers run) a dead :3001 does not make fetch throw: Vite's proxy answers 500 text/plain
 * with an empty body. Every answer the own server or its proxy gives itself is JSON, and a
 * non-JSON reply passed through from a campaign server arrives as application/octet-stream, so
 * an empty, non-JSON 5xx text/plain (or untyped) reply can only be Vite reporting a dead server.
 */
export function ownServerDownReply({ status, json, contentType, text }) {
  if (json || !(status >= 500)) return false;
  if (String(text || '').trim() !== '') return false;
  const type = String(contentType || '').toLowerCase();
  return type === '' || type.startsWith('text/plain');
}

/** True when a failed request failed because of the connection, not because of the campaign. */
export const isConnectionProblem = (r) => !!r && !r.ok && CONNECTION_CODES.has(r.code);

const LOST = 'Lost the connection to the campaign server — the host stopped it or went offline. Retrying…';

/** What CampaignView shows above the tabs when polls keep failing. */
export function connectionBanner(r, { hosting = false } = {}) {
  const code = r?.code || '';
  if (hosting && (code === 'refused' || code === 'timeout' || code === 'unreachable')) {
    return 'Your campaign server is stopped. Start it on the Campaigns page.';
  }
  switch (code) {
    case 'refused':
    case 'timeout':
    case 'unreachable':
    case 'bad-address':
      return LOST;
    case 'bad-password':
      return 'The host changed the campaign server password. Reconnect on the Campaigns page.';
    case 'busy':
      return 'The campaign server is busy. Retrying…';
    case 'too-many-attempts':
      return 'Too many wrong passwords from this computer. Wait a minute, then reconnect on the Campaigns page.';
    case 'too-many-requests':
      return 'The campaign server is getting too many requests from this computer. Retrying…';
    case 'not-connected':
      return 'Not connected to a campaign server. Open the Campaigns page to host or join one.';
    default:
      return r?.error || LOST;
  }
}

/** Short router + firewall instructions for the host panel. */
export function forwardingSteps({ port, lanAddress, platform } = {}) {
  const p = port || 3005;
  const lan = lanAddress || 'this computer\'s address';
  let firewall;
  if (platform === 'win32') {
    firewall = 'Open Allow an app through Windows Firewall and make sure Node.js is ticked for the network type you are on (Private, or Public if Windows calls your network public).';
  } else if (platform === 'darwin') {
    firewall = 'If macOS asks whether Node.js may accept incoming network connections, choose Allow (System Settings → Network → Firewall).';
  } else {
    firewall = `Open the port in the firewall (Fedora/Nobara and other firewalld systems block it by default): sudo firewall-cmd --add-port=${p}/tcp --permanent && sudo firewall-cmd --reload`;
  }
  return [
    'Open your router\'s admin page (often http://192.168.1.1 or http://192.168.0.1) and find Port Forwarding (sometimes called Virtual Server or NAT).',
    `Forward TCP port ${p} to ${lan}, same port (${p}).`,
    firewall,
    `Give your friends your public address with the port (<public IP>:${p}) and the password.`,
    'Test from outside your home (a friend, or a phone on mobile data): opening your own public address from inside your home often fails even when forwarding works.',
    'If the router\'s WAN (internet) address differs from your public IP, your provider uses CGNAT and port forwarding cannot work. Tailscale is the alternative: friends then use your Tailscale address.',
  ];
}

/**
 * The page and the server update separately (Check Updates replaces the files, but the running
 * server keeps the old code until the app restarts). `r` is the result of GET /api/campaign-host.
 * An old server answers 404, or 200 with index.html (its catch-all), or another version.
 */
export function serverVersionMismatch(r, clientVersion) {
  if (!r || r.status === 0) return false;
  if (r.status === 404) return true;
  if (r.status >= 200 && r.status < 300) {
    if (!r.json) return true;
    return !r.data?.version || r.data.version !== clientVersion;
  }
  return false;
}

/**
 * Clear a character's campaign link on this device? Only when the campaign server that owns the
 * link (or any, for an old link without a server id) definitely says the campaign does not exist:
 * 404 + campaign-not-found + the server's id (only a real campaign server sends it; the proxy
 * never invents it). Never on a network error, 401, 429 or 5xx.
 */
export function shouldClearCampaignLink(char, r) {
  if (!r || r.status !== 404 || r.code !== 'campaign-not-found') return false;
  if (typeof r.serverId !== 'string' || !r.serverId) return false;
  return !char?.campaignServerId || char.campaignServerId === r.serverId;
}

/**
 * What the Campaigns page shows, from GET /api/campaign-connection (`conn`) and GET
 * /api/campaign-host (`hostStatus`):
 *   'restart'          the page is newer or older than the running server (restart the app)
 *   'own-server-down'  this player's own OND server did not answer
 *   'not-local'        the page was opened from another computer; campaigns work only on the
 *                      computer running OND (the endpoints are loopback-only)
 *   'panels'           host / join a campaign server (not connected, or the saved password was
 *                      rejected — the list would only fail)
 *   'list'             connected: the campaign list
 */
export function campaignsPageView({ conn, hostStatus, version }) {
  if (serverVersionMismatch(hostStatus, version)) return 'restart';
  if (!hostStatus || hostStatus.status === 0 || conn?.status === 0) return 'own-server-down';
  if (hostStatus.status === 403 || conn?.status === 403) return 'not-local';
  const c = conn?.ok ? conn.data : null;
  return c && c.configured && !c.rejected ? 'list' : 'panels';
}

/** Consecutive failed polls caused by the connection: +1; a success resets; anything else keeps. */
export function nextFailureCount(prev, r) {
  if (r?.ok) return 0;
  return isConnectionProblem(r) ? (prev || 0) + 1 : (prev || 0);
}
