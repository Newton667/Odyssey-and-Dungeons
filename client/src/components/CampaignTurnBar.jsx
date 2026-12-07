import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { encounterApi, getPlayerName } from '../utils/campaignApi';
import { dropStaleCampaignLink } from '../utils/campaign';
import { shouldClearCampaignLink } from '../utils/campaignServer';

/**
 * The campaign's initiative order, as a slim bar across the top of a character sheet.
 * Renders nothing unless the character's campaign has an encounter running.
 *
 * Props:
 *   campaignId  — the campaign this character is linked to
 *   campaignServerId — the campaign server that link was made on (char.campaignServerId; '' for
 *                 an old link). A matching "campaign not found" unlinks the character on this
 *                 device (dropStaleCampaignLink), which unmounts this bar.
 *   kick        — any value; changing it refreshes immediately (the sheet bumps it after a roll)
 *   onRoll      — roll Initiative on the sheet (the sheet sends the result to the tracker)
 *   diceRolling — disables the roll button while dice are in the air
 */
export default function CampaignTurnBar({ campaignId, campaignServerId, kick, onRoll, diceRolling }) {
  const [enc, setEnc] = useState(null);
  const [busy, setBusy] = useState(false);
  // Bumped when End Turn answers, so a poll that was already on its way (carrying the turn from
  // before the press) does not put the button back for a couple of seconds.
  const changeSeq = useRef(0);
  const playerName = getPlayerName();

  useEffect(() => {
    let stopped = false;
    let timer = null;
    const tick = async () => {
      let wait = 8000;
      if (document.visibilityState !== 'hidden') {
        const seq = changeSeq.current;
        const r = await encounterApi.get(campaignId);
        if (stopped) return;
        if (seq !== changeSeq.current) {
          wait = 1000; // stale — ask again soon
        } else if (r.ok && r.data) {
          setEnc(r.data);
          wait = r.data.active ? 2500 : 8000;
        } else if (shouldClearCampaignLink({ campaignServerId }, r)) {
          // The campaign server that owns this link says the campaign is gone: unlink on this
          // device. The sheet re-renders without campaignId and unmounts this bar.
          setEnc(null);
          dropStaleCampaignLink(campaignId);
          return;
        } else {
          // No campaign server, or the campaign is gone: nothing to show, and no reason to keep asking fast.
          setEnc(null);
          wait = 30000;
        }
      }
      timer = setTimeout(tick, wait);
    };
    tick();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [campaignId, campaignServerId, kick]);

  if (!enc?.active) return null;

  const mine = enc.combatants.find(c => c.kind === 'player' && c.playerName === playerName);
  const myTurn = !!mine && enc.currentId === mine._id;
  const needsRoll = !mine || mine.initiative === null;
  const started = !!enc.currentId;

  const endTurn = async () => {
    setBusy(true);
    changeSeq.current += 1;
    const r = await encounterApi.next(campaignId, enc.currentId);
    changeSeq.current += 1;
    if (r.ok && r.data) setEnc(r.data);
    setBusy(false);
  };

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 12px', marginBottom: '10px',
      borderRadius: '8px', background: 'var(--bg-card)',
      border: `1px solid ${myTurn ? 'var(--gold)' : 'var(--border)'}`,
      boxShadow: myTurn ? '0 0 14px rgba(200, 168, 78, 0.35)' : 'none',
    }}>
      <div style={{ flexShrink: 0, fontFamily: 'Cinzel, serif', fontSize: '12px', fontWeight: 700, color: 'var(--gold)', whiteSpace: 'nowrap' }}>
        {started ? `Round ${enc.round}` : 'Roll initiative'}
      </div>
      <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', flex: 1, minWidth: 0, padding: '2px 0' }}>
        {enc.combatants.map(c => {
          const current = c._id === enc.currentId;
          const isMine = !!mine && c._id === mine._id;
          return (
            <span key={c._id} title={c.kind === 'player' ? `${c.name} (${c.playerName})` : c.name} style={{
              flexShrink: 0, whiteSpace: 'nowrap', fontSize: '12px', padding: '3px 9px', borderRadius: '12px',
              background: current ? 'var(--gold)' : 'var(--surface)',
              color: current ? '#1a1205' : (isMine ? 'var(--gold)' : 'var(--text-dim)'),
              border: `1px solid ${current ? 'var(--gold)' : (isMine ? 'var(--gold-dim)' : 'var(--border)')}`,
              fontWeight: current || isMine ? 700 : 400,
            }}>
              {c.name} <span style={{ opacity: 0.75 }}>{c.initiative === null ? '–' : c.initiative}</span>
            </span>
          );
        })}
      </div>
      {needsRoll && (
        <button className="btn btn-primary" disabled={diceRolling} onClick={onRoll}
          style={{ flexShrink: 0, fontSize: '12px', padding: '5px 12px' }}>
          Roll Initiative
        </button>
      )}
      {myTurn && (
        <button className="btn btn-primary" disabled={busy} onClick={endTurn}
          style={{ flexShrink: 0, fontSize: '12px', padding: '5px 12px' }}>
          Your turn — End Turn
        </button>
      )}
      <Link to={`/campaigns/${campaignId}?tab=initiative`} style={{ flexShrink: 0, fontSize: '12px', color: 'var(--text-dim)' }}>Tracker</Link>
    </div>
  );
}
