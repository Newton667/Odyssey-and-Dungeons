import { describe, it, expect } from 'vitest';
import {
  CONNECTION_CODES, isConnectionProblem, connectionBanner, forwardingSteps, serverVersionMismatch,
  shouldClearCampaignLink, campaignsPageView, nextFailureCount, ownServerDownReply,
} from './campaignServer';

describe('isConnectionProblem', () => {
  it('knows every way the connection to the campaign server can fail', () => {
    expect(CONNECTION_CODES.has('too-many-requests')).toBe(true);
    expect(isConnectionProblem({ ok: false, status: 429, code: 'too-many-requests' })).toBe(true);
    for (const code of ['not-connected', 'refused', 'timeout', 'bad-address', 'unreachable', 'bad-password',
      'too-many-attempts', 'busy', 'bad-reply', 'not-ond', 'protocol', 'own-server-down']) {
      expect(isConnectionProblem({ ok: false, status: 502, code })).toBe(true);
    }
  });
  it('a missing campaign or a success is not a connection problem', () => {
    expect(isConnectionProblem({ ok: false, status: 404, code: 'campaign-not-found', error: 'Campaign not found' })).toBe(false);
    expect(isConnectionProblem({ ok: true })).toBe(false);
    expect(isConnectionProblem(null)).toBe(false);
  });
});

describe('connectionBanner', () => {
  const lost = 'Lost the connection to the campaign server — the host stopped it or went offline. Retrying…';
  it('says what went wrong', () => {
    expect(connectionBanner({ code: 'refused' })).toBe(lost);
    expect(connectionBanner({ code: 'timeout' })).toBe(lost);
    expect(connectionBanner({ code: 'bad-password' })).toBe('The host changed the campaign server password. Reconnect on the Campaigns page.');
    expect(connectionBanner({ code: 'busy' })).toBe('The campaign server is busy. Retrying…');
  });
  it('tells the host their own server is stopped', () => {
    expect(connectionBanner({ code: 'refused' }, { hosting: true })).toBe('Your campaign server is stopped. Start it on the Campaigns page.');
  });
  it('falls back to the server\'s own sentence', () => {
    expect(connectionBanner({ code: 'own-server-down', error: 'Could not reach your own OND server. Is the app still running?' }))
      .toBe('Could not reach your own OND server. Is the app still running?');
  });
});

describe('forwardingSteps', () => {
  it('Windows: port, address and the Windows Firewall step', () => {
    const steps = forwardingSteps({ port: 3005, lanAddress: '192.168.1.20', platform: 'win32' });
    expect(steps.some(s => s.includes('3005') && s.includes('192.168.1.20'))).toBe(true);
    expect(steps.some(s => s.includes('Allow an app through Windows Firewall') && s.includes('Public'))).toBe(true);
    expect(steps.some(s => s.includes('firewall-cmd'))).toBe(false);
    expect(steps.some(s => s.includes('Tailscale'))).toBe(true);
    expect(steps.some(s => s.includes('from outside your home'))).toBe(true);
  });
  it('Linux: the firewalld command', () => {
    const steps = forwardingSteps({ port: 3005, lanAddress: '192.168.1.20', platform: 'linux' });
    expect(steps.some(s => s.includes('sudo firewall-cmd --add-port=3005/tcp --permanent && sudo firewall-cmd --reload'))).toBe(true);
    expect(steps.some(s => s.includes('Windows Firewall'))).toBe(false);
    expect(steps.some(s => s.includes('Tailscale'))).toBe(true);
    expect(steps.some(s => s.includes('from outside your home'))).toBe(true);
  });
});

describe('serverVersionMismatch', () => {
  const v = '1.12.0';
  it('an old server: a 404, the page instead of JSON, or a different version', () => {
    expect(serverVersionMismatch({ ok: false, status: 404, json: true, data: { error: 'Not found' } }, v)).toBe(true);
    expect(serverVersionMismatch({ ok: true, status: 200, json: false, data: null }, v)).toBe(true);
    expect(serverVersionMismatch({ ok: true, status: 200, json: true, data: {} }, v)).toBe(true);
    expect(serverVersionMismatch({ ok: true, status: 200, json: true, data: { version: '1.11.4' } }, v)).toBe(true);
  });
  it('same version, or our own server is down (another message) → no', () => {
    expect(serverVersionMismatch({ ok: true, status: 200, json: true, data: { version: '1.12.0' } }, v)).toBe(false);
    expect(serverVersionMismatch({ ok: false, status: 0 }, v)).toBe(false);
  });
});

describe('shouldClearCampaignLink', () => {
  const r = { status: 404, code: 'campaign-not-found', serverId: 'S1' };
  it('clears only on an authenticated campaign-not-found from the server that owns the link', () => {
    expect(shouldClearCampaignLink({ campaignServerId: 'S1' }, r)).toBe(true);
    expect(shouldClearCampaignLink({}, r)).toBe(true); // an Atlas-era link has no server id
    expect(shouldClearCampaignLink({ campaignServerId: 'S2' }, r)).toBe(false);
  });
  it('never on a network error, a password problem or another 404', () => {
    for (const status of [401, 429, 502, 503, 0]) expect(shouldClearCampaignLink({}, { ...r, status })).toBe(false);
    expect(shouldClearCampaignLink({}, { status: 404, code: '', serverId: 'S1' })).toBe(false);
    expect(shouldClearCampaignLink({}, { status: 404, code: 'bad-join-code', serverId: 'S1' })).toBe(false);
    expect(shouldClearCampaignLink({}, { ...r, serverId: '' })).toBe(false);
    expect(shouldClearCampaignLink({}, { status: 404, code: 'campaign-not-found' })).toBe(false);
    expect(shouldClearCampaignLink(null, r)).toBe(true);
    expect(shouldClearCampaignLink({}, null)).toBe(false);
  });
});

describe('campaignsPageView', () => {
  const v = '1.12.0';
  const host = { ok: true, status: 200, json: true, data: { version: '1.12.0' } };
  const conn = (data) => ({ ok: true, status: 200, json: true, data });
  it('a server/page version mismatch wins over everything', () => {
    expect(campaignsPageView({ hostStatus: { ok: true, status: 200, json: false }, conn: conn({ configured: true, rejected: false }), version: v })).toBe('restart');
  });
  it('not connected, or the saved password was rejected → the host/join panels', () => {
    expect(campaignsPageView({ hostStatus: host, conn: conn({ configured: false }), version: v })).toBe('panels');
    expect(campaignsPageView({ hostStatus: host, conn: conn({ configured: true, rejected: true }), version: v })).toBe('panels');
  });
  it('connected → the campaign list', () => {
    expect(campaignsPageView({ hostStatus: host, conn: conn({ configured: true, rejected: false }), version: v })).toBe('list');
  });
  it('own server down is its own state, never the restart hint', () => {
    const view = campaignsPageView({ hostStatus: { ok: false, status: 0 }, conn: { ok: false, status: 0 }, version: v });
    expect(view).toBe('own-server-down');
  });
  it('opened from another computer (the endpoints are this-computer-only)', () => {
    expect(campaignsPageView({ hostStatus: { ok: false, status: 403, json: true, data: { error: 'Only this computer can do that.' } }, conn: { ok: false, status: 403 }, version: v })).toBe('not-local');
  });
});

describe('nextFailureCount', () => {
  it('counts connection problems in a row; a success resets; other failures leave it', () => {
    expect(nextFailureCount(1, { ok: false, code: 'refused' })).toBe(2);
    expect(nextFailureCount(3, { ok: true })).toBe(0);
    expect(nextFailureCount(1, { ok: false, status: 404, code: 'campaign-not-found' })).toBe(1);
    expect(nextFailureCount(0, { ok: false, status: 0, code: 'own-server-down' })).toBe(1);
  });
});

describe('ownServerDownReply', () => {
  it("recognises Vite's empty 500 text/plain answer for a dead own server", () => {
    expect(ownServerDownReply({ status: 500, json: false, contentType: 'text/plain', text: '' })).toBe(true);
    expect(ownServerDownReply({ status: 502, json: false, contentType: '', text: '' })).toBe(true);
    expect(ownServerDownReply({ status: 504, json: false, contentType: 'text/plain; charset=utf-8', text: '  ' })).toBe(true);
  });
  it('never mistakes a real answer for a dead server', () => {
    // the own server's / proxy's own errors are JSON
    expect(ownServerDownReply({ status: 502, json: true, contentType: 'application/json', text: '{"code":"refused"}' })).toBe(false);
    // a campaign server's non-JSON reply passed through the proxy
    expect(ownServerDownReply({ status: 500, json: false, contentType: 'application/octet-stream', text: '' })).toBe(false);
    // a 5xx with a body says something
    expect(ownServerDownReply({ status: 500, json: false, contentType: 'text/plain', text: 'Internal error' })).toBe(false);
    // not a 5xx
    expect(ownServerDownReply({ status: 404, json: false, contentType: 'text/plain', text: '' })).toBe(false);
    expect(ownServerDownReply({ status: 200, json: false, contentType: 'text/html', text: '<html>' })).toBe(false);
  });
});
