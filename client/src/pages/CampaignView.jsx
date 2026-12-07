import { useEffect, useState, useRef, useCallback } from 'react';
import { useParams, Link, useSearchParams, useNavigate } from 'react-router-dom';
import InitiativeTracker from '../components/InitiativeTracker';
import { campaignRequest, campaignConnectionApi, campaignHostApi, shareCharacter, getPlayerName } from '../utils/campaignApi';
import { connectionBanner, isConnectionProblem, nextFailureCount } from '../utils/campaignServer';
import { findPlayer, initiativeModifier, needsReshare, setLocalCampaignLink, sharedAvatarSrc, timeAgo } from '../utils/campaign';
import { hpColor } from '../utils/dndHelpers';

const TABS = ['players', 'initiative', 'rolls', 'sessions', 'notes'];
const POLL = 3000; // ms between refreshes of players, rolls, shared sheets and the turn order

// A campaign document — not an error body such as { error: 'Not connected to a campaign server.' }.
const isCampaign = (d) => !!d && typeof d === 'object' && !Array.isArray(d)
  && typeof d._id === 'string' && (d.players === undefined || Array.isArray(d.players));

// This device's copy of a character, or null. Characters live in localStorage (`ond-char-<id>`).
function readLocalChar(characterId) {
  if (!characterId) return null;
  try {
    const c = JSON.parse(localStorage.getItem(`ond-char-${characterId}`));
    return c && typeof c === 'object' && !Array.isArray(c) && c._id === characterId ? c : null;
  } catch { return null; }
}

export default function CampaignView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [campaign, setCampaign] = useState(null);
  const [loading, setLoading] = useState(true);
  const [rolls, setRolls] = useState([]);
  // Shared-sheet summaries (one per player who linked a character); null until the first refresh.
  const [sheets, setSheets] = useState(null);
  const [encounter, setEncounter] = useState(null);
  const [playerName] = useState(() => getPlayerName());
  const [loadError, setLoadError] = useState('');
  const [loadStatus, setLoadStatus] = useState(0);
  const [loadProblem, setLoadProblem] = useState(false); // the load failed because of the connection
  const [loadDetail, setLoadDetail] = useState('');       // the server's exact sentence for it
  // Shown above the tabs after 2+ polls in a row failed because of the connection; the first
  // good poll clears it.
  const [banner, setBanner] = useState('');
  const failures = useRef(0);
  // This computer hosts the campaign server it is connected to (its own connection is
  // http://127.0.0.1:<port>): the banner then says "your campaign server is stopped".
  const hosting = useRef(false);
  const [actionError, setActionError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  // The newest roll this page has, by id. The server sends what comes after it in the log (by
  // position — never by timestamp, which each player's own computer stamps).
  const lastRollId = useRef('');
  // Bumped whenever this page changes something (link, unlink, a tracker action). A refresh that
  // was already on its way carries the state from BEFORE the change; applying it would flash the
  // old turn order — or worse, show a just-unlinked character as linked again, which the
  // keep-my-sheet-current effect below would then faithfully re-share.
  const changeSeq = useRef(0);
  const sharing = useRef(false);
  const shareFailedAt = useRef(0);
  // The campaign server's id (X-OND-Server-Id) from the last good answer. Stored on the character
  // with its link (campaignServerId), so a "campaign not found" from another host never clears it.
  const serverIdRef = useRef('');

  const tab = TABS.includes(searchParams.get('tab')) ? searchParams.get('tab') : 'players';
  const setTab = (t) => setSearchParams(t === 'players' ? {} : { tab: t }, { replace: true });

  const applyEncounter = useCallback((view) => {
    changeSeq.current += 1;
    setEncounter(view);
  }, []);

  // One request refreshes everything live on this page. A failed request (404/500/503, or the
  // server being down) is ignored; only well-formed values are applied, so an error body can
  // never replace `players`.
  const refresh = useCallback(async () => {
    const seq = changeSeq.current;
    const after = lastRollId.current;
    const r = await campaignRequest('GET', `${id}/live${after ? `?after=${encodeURIComponent(after)}` : ''}`);
    failures.current = nextFailureCount(failures.current, r);
    if (r.ok) setBanner('');
    else if (failures.current >= 2 && isConnectionProblem(r)) setBanner(connectionBanner(r, { hosting: hosting.current }));
    if (!r.ok || !r.data || typeof r.data !== 'object') return;
    if (r.serverId) serverIdRef.current = r.serverId;
    const { players, rolls: newRolls, sheets: newSheets, encounter: enc } = r.data;
    if (Array.isArray(newRolls) && newRolls.length > 0) {
      setRolls(prev => {
        const existingIds = new Set(prev.map(x => x._id));
        const unique = newRolls.filter(x => x && !existingIds.has(x._id));
        const updated = [...prev, ...unique].slice(-200);
        if (updated.length > 0) lastRollId.current = updated[updated.length - 1]._id || '';
        return updated;
      });
    }
    // Rolls only ever get added, so they are always safe to apply; the rest is skipped when
    // something changed while this request was in the air (the next refresh has the truth).
    if (seq !== changeSeq.current) return;
    if (Array.isArray(players)) setCampaign(prev => (prev ? { ...prev, players } : prev));
    if (Array.isArray(newSheets)) setSheets(newSheets);
    if (enc && typeof enc === 'object' && Array.isArray(enc.combatants)) setEncounter(enc);
  }, [id]);

  // Load campaign. Every response is checked: an error body ({ error }) stored as the
  // campaign rendered a blank page, and the poll then crashed the whole app. A connection problem
  // (host stopped, offline, wrong password …) is retried every POLL until the campaign loads.
  useEffect(() => {
    let cancelled = false;
    let timer = null;
    setLoading(true);
    setLoadError('');
    setLoadDetail('');
    setLoadStatus(0);
    setSheets(null);
    setEncounter(null);
    lastRollId.current = '';
    const attempt = async () => {
      const r = await campaignRequest('GET', id);
      if (cancelled) return;
      if (!r.ok || !isCampaign(r.data)) {
        const problem = isConnectionProblem(r);
        setCampaign(null);
        setLoadStatus(r.status);
        setLoadProblem(problem);
        setLoadDetail(problem ? r.error : '');
        setLoadError(problem
          ? connectionBanner(r, { hosting: hosting.current })
          : (r.code === 'campaign-not-found' ? 'Campaign not found.' : (r.error || `Could not load the campaign (server responded with ${r.status}).`)));
        if (problem) timer = setTimeout(attempt, POLL);
      } else {
        const log = Array.isArray(r.data.rollLog) ? r.data.rollLog : [];
        if (r.serverId) serverIdRef.current = r.serverId;
        setLoadProblem(false);
        setCampaign(r.data);
        setRolls(log);
        if (log.length > 0) lastRollId.current = log[log.length - 1]._id || '';
      }
      setLoading(false);
    };
    attempt();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [id]);

  // Is this computer the host of the server it talks to? (Local requests; only for the banner text.)
  useEffect(() => {
    let cancelled = false;
    Promise.all([campaignConnectionApi.get(), campaignHostApi.status()]).then(([c, h]) => {
      if (cancelled || !c.ok || !h.ok) return;
      hosting.current = !!c.data?.url && c.data.url === `http://127.0.0.1:${h.data?.port}`;
    });
    return () => { cancelled = true; };
  }, []);

  // Only refresh a campaign that actually loaded — a 404 page has nothing to refresh.
  const hasCampaign = !!campaign;
  useEffect(() => {
    if (!hasCampaign) return;
    refresh();
    const t = setInterval(() => { if (document.visibilityState !== 'hidden') refresh(); }, POLL);
    return () => clearInterval(t);
  }, [refresh, hasCampaign]);

  // "Updated 3 min ago" keeps counting.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  // Keep the party's copy of MY character current while this page is open: upload it when it is
  // missing (linked before sharing existed) or when my local character changed since. Also make
  // sure the character itself knows its campaign — the sheet needs that to post rolls and show
  // the turn order. One-way: nothing is ever read back into the character.
  const me = findPlayer(campaign, playerName);
  const myCharacterId = me?.characterId || '';
  useEffect(() => {
    if (!myCharacterId || !Array.isArray(sheets)) return;
    const local = readLocalChar(myCharacterId);
    if (!local) return; // linked from another device — that one keeps it fresh
    // Relink when the mark is missing, or was made on a different campaign server than this one.
    if (local.campaignId !== id || (serverIdRef.current && local.campaignServerId !== serverIdRef.current)) {
      setLocalCampaignLink(localStorage, id, myCharacterId, undefined, serverIdRef.current);
    }
    const mine = sheets.find(s => s.playerName === playerName);
    if (!needsReshare(local, mine) || sharing.current || Date.now() - shareFailedAt.current < 30000) return;
    sharing.current = true;
    shareCharacter(id, playerName, local).then(r => {
      sharing.current = false;
      if (!r.ok) shareFailedAt.current = Date.now();
    });
  }, [sheets, myCharacterId, id, playerName]);

  const act = async (request, onOk) => {
    setActionError('');
    changeSeq.current += 1;
    const r = await request;
    changeSeq.current += 1;
    if (!r.ok) { setActionError(r.error); return false; }
    if (r.serverId) serverIdRef.current = r.serverId;
    if (onOk) onOk(r.data);
    refresh();
    return true;
  };

  // Link = share: uploads the read-only copy and records the campaign on the character.
  const linkCharacter = (char) => act(
    shareCharacter(id, playerName, char, { link: true }),
    () => setLocalCampaignLink(localStorage, id, char._id, char, serverIdRef.current),
  );
  const unlinkCharacter = () => act(
    campaignRequest('POST', `${id}/unlink`, { playerName, characterId: myCharacterId }),
    (data) => { setLocalCampaignLink(localStorage, id, ''); if (isCampaign(data)) setCampaign(prev => ({ ...prev, players: data.players })); },
  );
  const leaveCampaign = async () => {
    const ok = await act(campaignRequest('POST', `${id}/leave`, { playerName }), () => setLocalCampaignLink(localStorage, id, ''));
    if (ok) navigate('/campaigns');
  };
  const joinCampaign = () => act(campaignRequest('POST', 'join', { joinCode: campaign.joinCode, playerName }));

  const saveNotes = async () => {
    setActionError('');
    const r = await campaignRequest('PUT', id, { notes: campaign.notes });
    if (!r.ok) setActionError(r.status === 0 ? 'Notes were not saved — could not reach the server.' : `Notes were not saved (${r.error})`);
  };

  if (loading) return <div className="page" style={{ textAlign: 'center', padding: '60px' }}>Loading...</div>;
  if (!campaign) return (
    <div className="page" style={{ textAlign: 'center', padding: '60px' }}>
      <div>{loadError || 'Campaign not found.'}</div>
      {loadDetail && <div style={{ fontSize: '13px', color: 'var(--text-dim)', marginTop: '8px' }}>{loadDetail}</div>}
      {(loadProblem || [502, 503, 504].includes(loadStatus)) && (
        <div style={{ fontSize: '13px', color: 'var(--text-dim)', marginTop: '8px' }}>
          Check the campaign server connection on the <Link to="/campaigns" style={{ color: 'var(--gold)' }}>Campaigns</Link> page.
        </div>
      )}
      <Link to="/campaigns" style={{ display: 'inline-block', marginTop: '16px', fontSize: '13px', color: 'var(--text-dim)' }}>&larr; Back to Campaigns</Link>
    </div>
  );

  const isDm = me?.role === 'dm';
  const sheetList = Array.isArray(sheets) ? sheets : [];
  const sheetByPlayer = new Map(sheetList.map(s => [s.playerName, s]));
  const myLocalChar = readLocalChar(myCharacterId);
  const myBonus = myLocalChar ? initiativeModifier(myLocalChar) : (sheetByPlayer.get(playerName)?.summary?.initiativeBonus ?? null);

  return (
    <div className="page" style={{ maxWidth: '1100px' }}>
      {/* Header */}
      <div style={{ marginBottom: '20px' }}>
        <Link to="/campaigns" style={{ fontSize: '13px', color: 'var(--text-dim)', textDecoration: 'none' }}>&larr; Back to Campaigns</Link>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: '8px' }}>
          <div>
            <h1 style={{ fontSize: '28px', marginBottom: '4px' }}>{campaign.name}</h1>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
              {campaign.dmName && <span style={{ fontSize: '13px', color: 'var(--text-dim)' }}>DM: <strong style={{ color: 'var(--text)' }}>{campaign.dmName}</strong></span>}
              {campaign.setting && <span style={{ fontSize: '13px', color: 'var(--text-dim)' }}>| {campaign.setting}</span>}
              <span style={{ fontSize: '13px', color: 'var(--text-dim)' }}>| {campaign.players?.length || 0} players</span>
            </div>
          </div>
          <div style={{ padding: '8px 14px', background: 'var(--surface)', borderRadius: '6px', border: '1px solid var(--border)', textAlign: 'center' }}>
            <div style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--text-dim)', letterSpacing: '1px', marginBottom: '2px' }}>Join Code</div>
            <div style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: '20px', color: 'var(--gold)', letterSpacing: '3px' }}>{campaign.joinCode}</div>
          </div>
        </div>
        {campaign.description && <p style={{ fontSize: '13px', color: 'var(--text-dim)', marginTop: '8px' }}>{campaign.description}</p>}
      </div>

      {/* Looking at a campaign you are not a member of */}
      {!me && (
        <div className="card" style={{ padding: '12px 16px', marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', fontSize: '13px' }}>
          {playerName ? (
            <>
              <span style={{ color: 'var(--text-dim)' }}>You are not in this campaign yet.</span>
              <button className="btn btn-primary" style={{ fontSize: '12px', padding: '5px 14px' }} onClick={joinCampaign}>Join as {playerName}</button>
            </>
          ) : (
            <span style={{ color: 'var(--text-dim)' }}>You are not in this campaign yet. Go back to Campaigns and use <strong style={{ color: 'var(--text)' }}>Join Campaign</strong> with the code above.</span>
          )}
        </div>
      )}

      {banner && (
        <div role="status" className="card" style={{ padding: '10px 16px', marginBottom: '16px', fontSize: '13px', color: '#f0b060', borderColor: '#6a5020' }}>
          {banner} <Link to="/campaigns" style={{ color: 'var(--gold)', marginLeft: '6px' }}>Campaigns</Link>
        </div>
      )}

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '0', borderBottom: '2px solid var(--border)', marginBottom: '16px', flexWrap: 'wrap' }}>
        {TABS.map(t => (
          <button key={t} onClick={() => setTab(t)} style={{
            padding: '10px 20px', background: 'none', border: 'none', cursor: 'pointer',
            color: tab === t ? 'var(--gold)' : 'var(--text-dim)',
            borderBottom: tab === t ? '2px solid var(--gold)' : '2px solid transparent',
            fontFamily: 'Cinzel, serif', fontSize: '13px', textTransform: 'capitalize',
            fontWeight: tab === t ? 700 : 400, marginBottom: '-2px',
          }}>
            {t}
            {t === 'initiative' && encounter?.active && (
              <span title="An encounter is running" style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: '#f87171', marginLeft: '8px', animation: 'pulse 2s infinite' }} />
            )}
          </button>
        ))}
      </div>

      {actionError && (
        <div style={{ color: '#f87171', fontSize: '13px', marginBottom: '12px' }}>{actionError}</div>
      )}

      {/* Players Tab */}
      {tab === 'players' && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '12px' }}>
            {(campaign.players || []).map((p, i) => (
              <PlayerCard key={p._id || i} p={p} campaignId={id} now={now}
                sheet={sheetByPlayer.get(p.playerName) || null}
                isMe={!!playerName && p.playerName === playerName}
                hasLocalCopy={p.playerName === playerName && !!myLocalChar}
                onLink={linkCharacter} onUnlink={unlinkCharacter} onLeave={leaveCampaign} />
            ))}
          </div>
          <p style={{ fontSize: '12px', color: 'var(--text-dim)', marginTop: '16px' }}>
            Linking a character shares a read-only copy of its sheet with everyone in this campaign. The character itself stays on your device; your private Notes are not shared.
          </p>
        </div>
      )}

      {/* Initiative Tab */}
      {tab === 'initiative' && (
        <InitiativeTracker campaignId={id} encounter={encounter} onEncounter={applyEncounter} onError={setActionError}
          players={campaign.players || []} playerName={playerName} isDm={isDm} myBonus={myBonus} />
      )}

      {/* Rolls Tab */}
      {tab === 'rolls' && (
        <div>
          <div style={{ fontSize: '12px', color: 'var(--text-dim)', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#4ade80', display: 'inline-block', animation: 'pulse 2s infinite' }} />
            Live — updates every few seconds
          </div>
          {rolls.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-dim)' }}>No rolls yet. Link a character on the Players tab, then roll from its sheet and the rolls appear here.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '600px', overflowY: 'auto' }}>
              {[...rolls].reverse().map((roll, i) => (
                <div key={roll._id || i} style={{
                  display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 12px',
                  background: 'var(--bg-card)', borderRadius: '6px', border: '1px solid var(--border)',
                }}>
                  {/* The portrait comes from the roller's shared sheet; old entries carried their own. */}
                  <Portrait src={sharedAvatarSrc(id, sheetByPlayer.get(roll.playerName)) || roll.avatarUrl || ''} name={roll.playerName} size={32} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: '13px' }}>
                      <strong style={{ color: 'var(--gold)' }}>{roll.characterName || roll.playerName}</strong>
                      <span style={{ color: 'var(--text-dim)' }}> rolled </span>
                      <span>{roll.label}</span>
                    </div>
                    <div style={{ fontSize: '11px', color: 'var(--text-dim)' }}>
                      {roll.formula}
                      {roll.playerName && roll.characterName && <span> | {roll.playerName}</span>}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{
                      fontSize: '18px', fontWeight: 800, fontFamily: 'Cinzel, serif',
                      color: roll.tag === 'CRIT' ? '#ff4444' : roll.tag === 'FAIL' ? '#f87171' : 'var(--gold)',
                    }}>{roll.total}</div>
                    {roll.tag && <div style={{ fontSize: '9px', color: roll.tag === 'CRIT' ? '#ff4444' : roll.tag === 'ADV' ? '#4ade80' : roll.tag === 'DIS' ? '#f87171' : 'var(--text-dim)', textTransform: 'uppercase' }}>{roll.tag}</div>}
                  </div>
                  <div style={{ fontSize: '10px', color: 'var(--text-dim)', minWidth: '50px', textAlign: 'right' }}>
                    {new Date(roll.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Sessions Tab */}
      {tab === 'sessions' && (
        <div>
          {(campaign.sessions || []).length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-dim)' }}>No sessions logged yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {campaign.sessions.map((s, i) => (
                <div key={i} className="card" style={{ padding: '12px 16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <span style={{ fontWeight: 700, color: 'var(--gold)' }}>Session {s.sessionNumber}</span>
                    <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>{new Date(s.date).toLocaleDateString()}</span>
                  </div>
                  {s.summary && <p style={{ fontSize: '13px', color: 'var(--text-dim)' }}>{s.summary}</p>}
                  {s.xpAwarded > 0 && <span style={{ fontSize: '12px', color: 'var(--gold)' }}>+{s.xpAwarded} XP</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Notes Tab */}
      {tab === 'notes' && (
        <div>
          <textarea
            value={campaign.notes || ''}
            onChange={e => setCampaign(prev => ({ ...prev, notes: e.target.value }))}
            onBlur={saveNotes}
            rows={14}
            placeholder="Campaign notes, quest log, NPC info..."
            style={{ width: '100%', resize: 'vertical', fontSize: '13px', padding: '12px', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: '6px', color: 'var(--text)' }}
          />
        </div>
      )}
    </div>
  );
}

// A square portrait, falling back to the name's initial when there is no image or it fails to load.
function Portrait({ src, name, size }) {
  const [broken, setBroken] = useState('');
  const box = { width: `${size}px`, height: `${size}px`, borderRadius: '6px', flexShrink: 0 };
  if (src && broken !== src) {
    return <img src={src} alt="" onError={() => setBroken(src)} style={{ ...box, objectFit: 'cover', border: '1px solid var(--border)' }} />;
  }
  return (
    <div style={{ ...box, background: 'var(--surface)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: `${Math.round(size * 0.42)}px`, color: 'var(--text-dim)', fontFamily: 'Cinzel, serif', fontWeight: 700 }}>
      {(name || '?')[0].toUpperCase()}
    </div>
  );
}

function Stat({ label, children }) {
  return (
    <div style={{ fontSize: '12px' }}>
      <span style={{ color: 'var(--text-dim)' }}>{label} </span>
      <span style={{ fontWeight: 700 }}>{children}</span>
    </div>
  );
}

// One campaign member: who they are, their shared character at a glance, and — on your own card —
// the controls for which character you share.
function PlayerCard({ p, sheet, campaignId, isMe, hasLocalCopy, now, onLink, onUnlink, onLeave }) {
  const [confirmLeave, setConfirmLeave] = useState(false);
  const sm = sheet?.summary;
  const fmt = (n) => (n >= 0 ? `+${n}` : `${n}`);
  return (
    <div className="card" style={{ padding: '16px', borderColor: isMe ? 'var(--gold-dim)' : undefined }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '10px' }}>
        <Portrait src={sharedAvatarSrc(campaignId, sheet)} name={p.playerName} size={48} />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: '15px' }}>{p.playerName}{isMe && <span style={{ fontWeight: 400, fontSize: '12px', color: 'var(--text-dim)' }}> (you)</span>}</div>
          <span className="badge" style={{ background: p.role === 'dm' ? '#3a2a0a' : '#1a1a3a', border: `1px solid ${p.role === 'dm' ? 'var(--gold-dim)' : '#3a3a6a'}`, color: p.role === 'dm' ? 'var(--gold)' : '#8080c0', fontSize: '10px' }}>
            {p.role === 'dm' ? 'DM' : 'Player'}
          </span>
        </div>
      </div>

      {sheet ? (
        <div style={{ background: 'var(--surface)', borderRadius: '6px', padding: '10px', border: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', gap: '8px' }}>
            <span style={{ fontWeight: 600, color: 'var(--gold)', fontSize: '14px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sheet.characterName}</span>
            <span style={{ fontSize: '12px', color: 'var(--text-dim)', flexShrink: 0 }}>Lv {sm.level}</span>
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-dim)', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {sm.race && <span>{sm.race}</span>}
            {sm.classLabel && <span>{sm.classLabel}</span>}
          </div>
          <div style={{ display: 'flex', gap: '12px', marginTop: '8px', flexWrap: 'wrap' }}>
            <div style={{ fontSize: '12px' }}>
              <span style={{ color: 'var(--text-dim)' }}>HP </span>
              <span style={{ fontWeight: 700, color: hpColor(sm.currentHp, sm.maxHp) }}>{sm.currentHp}/{sm.maxHp}</span>
              {sm.temporaryHp > 0 && <span style={{ color: '#60a5fa', fontWeight: 700 }}> +{sm.temporaryHp}</span>}
            </div>
            <Stat label="AC">{sm.armorClass}</Stat>
            <Stat label="Init">{fmt(sm.initiativeBonus)}</Stat>
            <Stat label="Passive Perc.">{sm.passivePerception}</Stat>
          </div>
          {sm.conditions?.length > 0 && (
            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '8px' }}>
              {sm.conditions.map(c => (
                <span key={c} className="badge" style={{ background: '#2a1010', border: '1px solid #6a2a2a', color: '#f87171', fontSize: '10px' }}>{c}</span>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px', gap: '8px' }}>
            {isMe && hasLocalCopy ? (
              <Link to={`/characters/${p.characterId}`} className="btn btn-ghost" style={{ fontSize: '12px', padding: '4px 12px', textDecoration: 'none' }}>Open My Sheet</Link>
            ) : (
              <Link to={`/campaigns/${campaignId}/sheet/${sheet._id}`} className="btn btn-ghost" style={{ fontSize: '12px', padding: '4px 12px', textDecoration: 'none' }}>View Sheet</Link>
            )}
            <span style={{ fontSize: '11px', color: 'var(--text-dim)' }}>Updated {timeAgo(sheet.updatedAt, now)}</span>
          </div>
        </div>
      ) : p.characterName ? (
        <div style={{ fontSize: '12px', color: 'var(--text-dim)' }}>
          Character: {p.characterName}
          <div style={{ fontStyle: 'italic', marginTop: '4px' }}>
            {isMe
              ? 'Its sheet is not shared yet — open this page on the device that has this character, or pick it again below.'
              : 'Sheet not shared yet — it appears once they open the campaign after updating.'}
          </div>
        </div>
      ) : (
        <div style={{ fontSize: '12px', color: 'var(--text-dim)', fontStyle: 'italic' }}>No character linked</div>
      )}

      {isMe && (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'flex-start', marginTop: '10px' }}>
          <LinkCharacterBtn onLink={onLink} label={p.characterId ? 'Change Character' : 'Link Character'} currentId={p.characterId} />
          {p.characterId && (
            <button onClick={onUnlink} className="btn btn-ghost" style={{ fontSize: '12px', padding: '4px 12px' }} title="Remove your character's sheet from this campaign. You stay a member.">Stop Sharing</button>
          )}
          {p.role !== 'dm' && (confirmLeave ? (
            <>
              <button onClick={onLeave} className="btn btn-ghost" style={{ fontSize: '12px', padding: '4px 12px', color: '#f87171' }}>Yes, leave</button>
              <button onClick={() => setConfirmLeave(false)} className="btn btn-ghost" style={{ fontSize: '12px', padding: '4px 12px' }}>Stay</button>
            </>
          ) : (
            <button onClick={() => setConfirmLeave(true)} className="btn btn-ghost" style={{ fontSize: '12px', padding: '4px 12px' }}>Leave Campaign</button>
          ))}
        </div>
      )}
    </div>
  );
}

// A character record we can offer in the picker: a plain object with an id and a name.
function isLinkableChar(c) {
  return !!c && typeof c === 'object' && !Array.isArray(c)
    && typeof c.name === 'string' && c.name.trim() !== '' && !!c._id;
}

// Sub-component: Link character picker
function LinkCharacterBtn({ onLink, label = 'Link Character', currentId = '' }) {
  const [open, setOpen] = useState(false);
  const [chars, setChars] = useState([]);
  const [localChars, setLocalChars] = useState([]);

  useEffect(() => {
    if (!open) return;
    // Load from server
    fetch('/api/characters')
      .then(r => (r.ok ? r.json() : null))
      .then(data => setChars(Array.isArray(data) ? data.filter(isLinkableChar) : []))
      .catch(() => {});
    // Load from localStorage. The `ond-char-` prefix also matches `ond-char-index` (an array
    // of ids), which rendered as a "— undefined undefined Lvundefined" row with no key.
    try {
      const keys = Object.keys(localStorage).filter(k => k.startsWith('ond-char-') && k !== 'ond-char-index');
      const local = keys
        .map(k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } })
        .filter(isLinkableChar);
      setLocalChars(local);
    } catch { /* noop */ }
  }, [open]);

  // This browser's copy is the real character; the server folder is only a backup of it. So the
  // local copy is the one offered (and shared), and a backup is listed only for a character this
  // browser has never opened.
  const allChars = [...localChars];
  const localIds = new Set(localChars.map(c => c._id));
  chars.forEach(c => { if (!localIds.has(c._id)) allChars.push(c); });

  return (
    <div>
      <button onClick={() => setOpen(!open)} className="btn btn-ghost" style={{ fontSize: '12px', padding: '4px 12px' }}>
        {open ? 'Cancel' : label}
      </button>
      {open && allChars.length > 0 && (
        <div style={{ marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
          {allChars.map(c => {
            const meta = [c.race, c.class, c.level ? `Lv${c.level}` : '']
              .filter(v => typeof v === 'string' && v).join(' ');
            return (
              <button key={c._id} onClick={() => { onLink(c); setOpen(false); }}
                className="cc-skill"
                style={{ textAlign: 'left', padding: '6px 10px', borderRadius: '4px', background: 'var(--surface)', border: '1px solid var(--border)', cursor: 'pointer', color: 'var(--text)', fontSize: '12px' }}>
                <strong style={{ color: 'var(--gold)' }}>{c.name}</strong>{meta && ` — ${meta}`}
                {c._id === currentId && <span style={{ color: 'var(--text-dim)' }}> (linked now)</span>}
              </button>
            );
          })}
        </div>
      )}
      {open && allChars.length === 0 && (
        <div style={{ fontSize: '12px', color: 'var(--text-dim)', marginTop: '6px' }}>No characters found. Create one first!</div>
      )}
    </div>
  );
}
