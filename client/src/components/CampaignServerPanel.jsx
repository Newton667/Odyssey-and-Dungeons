import { useState } from 'react';
import NumInput from './NumInput';
import { campaignHostApi, campaignConnectionApi } from '../utils/campaignApi';
import { forwardingSteps } from '../utils/campaignServer';

/**
 * The Campaigns page's campaign-server controls. Every component here lives at module scope
 * (critical bug #1: a component defined inside another remounts on every render and its inputs
 * lose focus).
 *
 *   HostPanel     — run the campaign server on this computer (port, password, auto-start), with
 *                   the addresses friends need and router/firewall steps
 *   JoinPanel     — connect to a friend's campaign server (Test = dry run, Connect = save)
 *   ConnectionBar — what this computer is connected to, with Stop / Disconnect
 *
 * Server texts (error sentences) are shown verbatim: players report them word for word.
 */

const labelStyle = { fontSize: '12px', color: 'var(--text-dim)', textTransform: 'uppercase' };
const fieldStyle = { display: 'flex', flexDirection: 'column', gap: '4px' };
const errorStyle = { color: '#f87171', fontSize: '13px', marginTop: '8px' };
const okStyle = { color: '#60d090', fontSize: '13px', marginTop: '8px' };
const dimStyle = { fontSize: '13px', color: 'var(--text-dim)' };

/** `ip:port`, IPv6 in brackets (same as server/netInfo.js formatHostAddress). */
const hostAddress = (ip, port) => (String(ip).includes(':') ? `[${ip}]:${port}` : `${ip}:${port}`);
const selectAll = (e) => e.target.select();

/**
 * Props:
 *   host     — GET /api/campaign-host data: { running, port, hasPassword, autoStart, error,
 *              addresses: [{ address, iface }], platform, version }
 *   onChange — called after Start / Stop so the page reloads its state
 *   connected — this computer already uses this server (no "join it yourself" hint)
 */
export function HostPanel({ host, onChange, connected = false }) {
  const [port, setPort] = useState(host?.port || 3005);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [autoStart, setAutoStart] = useState(!!host?.autoStart);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [publicIp, setPublicIp] = useState('');
  const [ipError, setIpError] = useState('');
  const running = !!host?.running;
  const shownPort = running ? host.port : port;
  const addresses = Array.isArray(host?.addresses) ? host.addresses : [];

  const start = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const r = await campaignHostApi.start({ port, password, autoStart });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setPassword('');
    if (onChange) onChange();
  };
  const stop = async () => {
    setBusy(true);
    setError('');
    const r = await campaignHostApi.stop();
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    if (onChange) onChange();
  };
  const showPublicIp = async () => {
    setIpError('');
    const r = await campaignHostApi.publicIp();
    if (r.ok && r.data?.ip) setPublicIp(r.data.ip);
    else setIpError(r.error);
  };

  return (
    <form onSubmit={start} className="card" style={{ marginBottom: '20px' }}>
      <h3 style={{ fontSize: '16px', marginBottom: '6px' }}>Host a campaign server</h3>
      <p style={{ ...dimStyle, marginBottom: '14px' }}>
        Run the campaigns on this computer. Friends connect to your address with the password.
      </p>

      {!running && (
        <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: '10px' }}>
          <div style={fieldStyle}>
            <label style={labelStyle}>Port</label>
            <NumInput value={port} min={1024} max={65535} onChange={setPort} style={{ width: '110px' }} aria-label="Port" />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>Password</label>
            <div style={{ display: 'flex', gap: '6px' }}>
              <input type={showPassword ? 'text' : 'password'} value={password} autoComplete="new-password"
                onChange={e => setPassword(e.target.value)} aria-label="Campaign server password"
                placeholder={host?.hasPassword ? 'Leave blank to keep the saved password' : 'At least 8 characters'}
                style={{ width: '260px' }} />
              <button type="button" className="btn btn-ghost" style={{ fontSize: '12px', padding: '5px 10px' }}
                onClick={() => setShowPassword(v => !v)}>{showPassword ? 'Hide' : 'Show'}</button>
            </div>
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Starting…' : 'Start Campaign Server'}</button>
        </div>
      )}
      {!running && (
        <label style={{ ...dimStyle, display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
          <input type="checkbox" checked={autoStart} onChange={e => setAutoStart(e.target.checked)} />
          Start automatically when OND starts
        </label>
      )}

      <div style={{ fontSize: '14px', marginTop: '6px' }}>
        {running ? (
          <span style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <span style={{ color: '#60d090' }}>Running on port {host.port}.</span>
            <button type="button" className="btn btn-ghost" style={{ fontSize: '12px', padding: '5px 12px' }} onClick={stop} disabled={busy}>Stop</button>
          </span>
        ) : (
          <span style={{ color: 'var(--text-dim)' }}>Stopped.</span>
        )}
      </div>
      {(error || (!running && host?.error)) && <div style={errorStyle}>{error || host.error}</div>}
      {running && !connected && (
        <div style={{ ...dimStyle, marginTop: '6px' }}>
          To use it on this computer too, enter <code>127.0.0.1:{host.port}</code> and the password under Join a campaign server.
        </div>
      )}

      <div style={{ marginTop: '14px' }}>
        <div style={labelStyle}>This computer on your home network</div>
        {addresses.length === 0 ? (
          <div style={dimStyle}>No network address found.</div>
        ) : (
          <ul style={{ margin: '4px 0 0 18px', fontSize: '13px' }}>
            {addresses.map(a => (
              <li key={`${a.iface}-${a.address}`}>
                <code>{hostAddress(a.address, shownPort)}</code> <span style={{ color: 'var(--text-dim)' }}>({a.iface})</span>
              </li>
            ))}
          </ul>
        )}
        <div style={{ ...dimStyle, marginTop: '4px' }}>Friends on the same Wi-Fi can use this address; friends elsewhere need your public address.</div>
      </div>

      <div style={{ marginTop: '14px' }}>
        <div style={labelStyle}>Your public address</div>
        {publicIp ? (
          <input readOnly value={hostAddress(publicIp, shownPort)} onFocus={selectAll} onClick={selectAll}
            aria-label="Public address" style={{ width: '220px', fontFamily: 'monospace', marginTop: '4px' }} />
        ) : (
          <button type="button" className="btn btn-ghost" style={{ fontSize: '12px', padding: '5px 12px', marginTop: '4px' }} onClick={showPublicIp}>
            Show public IP
          </button>
        )}
        {ipError && <div style={errorStyle}>{ipError}</div>}
      </div>

      <div style={{ marginTop: '14px' }}>
        <div style={labelStyle}>Let friends in from outside your home</div>
        <ol style={{ margin: '4px 0 0 18px', fontSize: '13px', lineHeight: 1.5 }}>
          {forwardingSteps({ port: shownPort, lanAddress: addresses[0]?.address, platform: host?.platform }).map(step => <li key={step}>{step}</li>)}
        </ol>
      </div>
      <div style={{ ...dimStyle, marginTop: '10px', color: '#d0a060' }}>
        Use a password you do not use anywhere else — it travels unencrypted.
      </div>
    </form>
  );
}

/**
 * Props:
 *   savedUrl    — the saved address (prefilled when `rejected`)
 *   rejected    — the host refused the saved password
 *   onConnected — called after a successful Connect
 */
export function JoinPanel({ savedUrl = '', rejected = false, onConnected }) {
  const [url, setUrl] = useState(rejected ? savedUrl.replace(/^http:\/\//, '') : '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { ok, text }

  const run = async (kind) => {
    setBusy(true);
    setMessage(null);
    const r = kind === 'test'
      ? await campaignConnectionApi.check({ url, password })
      : await campaignConnectionApi.connect({ url, password });
    setBusy(false);
    if (!r.ok) { setMessage({ ok: false, text: r.error }); return; }
    if (kind === 'test') {
      setMessage({ ok: true, text: `Found the campaign server at ${r.data?.url || url}${r.data?.version ? ` (OND ${r.data.version})` : ''} and the password works. Press Connect to use it.` });
      return;
    }
    if (onConnected) onConnected();
  };

  return (
    <form onSubmit={e => { e.preventDefault(); run('connect'); }} className="card" style={{ marginBottom: '20px' }}>
      <h3 style={{ fontSize: '16px', marginBottom: '6px' }}>Join a campaign server</h3>
      <p style={{ ...dimStyle, marginBottom: '14px' }}>Enter the host&apos;s address and the password they gave you.</p>
      <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div style={fieldStyle}>
          <label style={labelStyle}>Address</label>
          <input value={url} onChange={e => setUrl(e.target.value)} placeholder="1.2.3.4:3005" aria-label="Campaign server address" style={{ width: '220px' }} />
        </div>
        <div style={fieldStyle}>
          <label style={labelStyle}>Password</label>
          <input type="password" value={password} onChange={e => setPassword(e.target.value)} aria-label="Campaign server password for joining" autoComplete="current-password" style={{ width: '200px' }} />
        </div>
        <button type="button" className="btn btn-ghost" disabled={busy || !url.trim()} onClick={() => run('test')}>Test</button>
        <button type="submit" className="btn btn-primary" disabled={busy || !url.trim()}>{busy ? 'Connecting…' : 'Connect'}</button>
      </div>
      {message && <div style={message.ok ? okStyle : errorStyle}>{message.text}</div>}
    </form>
  );
}

/**
 * Props:
 *   url          — the saved connection's address
 *   host         — GET /api/campaign-host data (hosting = host.running)
 *   onChange     — called after Stop / Disconnect
 */
export function ConnectionBar({ url, host, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const act = async (request) => {
    setBusy(true);
    setError('');
    const r = await request();
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    if (onChange) onChange();
  };
  const running = !!host?.running;
  // "Hosting" only when this computer's campaigns really come from its own server; a host that is
  // connected to a friend's server must still see whose campaigns it is using.
  const usingOwn = running && url === `http://127.0.0.1:${host.port}`;
  const smallBtn = { fontSize: '12px', padding: '5px 12px' };
  return (
    <div className="card" style={{ padding: '10px 16px', marginBottom: '16px', fontSize: '13px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
        {usingOwn ? (
          <>
            <span style={{ color: '#60d090' }}>Hosting on port {host.port}</span>
            <button className="btn btn-ghost" style={smallBtn} disabled={busy} onClick={() => act(campaignHostApi.stop)}>Stop</button>
          </>
        ) : (
          <>
            <span>Connected to <code>{url}</code></span>
            <button className="btn btn-ghost" style={smallBtn} disabled={busy} onClick={() => act(campaignConnectionApi.disconnect)}>Disconnect</button>
          </>
        )}
      </div>
      {running && !usingOwn && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginTop: '8px', color: 'var(--text-dim)' }}>
          <span>Your own campaign server is also running on port {host.port}.</span>
          <button className="btn btn-ghost" style={smallBtn} disabled={busy} onClick={() => act(campaignHostApi.stop)}>Stop it</button>
        </div>
      )}
      {error && <div style={errorStyle}>{error}</div>}
    </div>
  );
}
