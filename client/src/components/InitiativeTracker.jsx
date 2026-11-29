import { useState } from 'react';
import NumInput from './NumInput';
import { useDice } from '../context/DiceContext';
import { encounterApi, postCampaignRoll } from '../utils/campaignApi';
import { quickD20 } from '../utils/campaign';

const fmtBonus = (n) => (n >= 0 ? `+${n}` : `${n}`);
const label = { fontSize: '11px', color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '0.5px' };
const smallBtn = { fontSize: '12px', padding: '4px 10px' };

// One line of the turn order. Module scope — never define components inside a component.
function CombatantRow({ c, position, isCurrent, isMine, canEdit, canRemove, rolling, onSet, onRoll, onRemove, onEndTurn }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 14px', borderRadius: '8px',
      background: isCurrent ? 'rgba(200, 168, 78, 0.12)' : 'var(--bg-card)',
      border: `1px solid ${isCurrent ? 'var(--gold)' : (isMine ? 'var(--gold-dim)' : 'var(--border)')}`,
      boxShadow: isCurrent ? '0 0 12px rgba(200, 168, 78, 0.25)' : 'none',
    }}>
      <div style={{ width: '22px', textAlign: 'center', fontFamily: 'Cinzel, serif', fontWeight: 700, color: isCurrent ? 'var(--gold)' : 'var(--text-dim)' }}>
        {isCurrent ? '▶' : position}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: '15px', color: isCurrent ? 'var(--gold)' : 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {c.name}{isMine && <span style={{ fontWeight: 400, fontSize: '12px', color: 'var(--text-dim)' }}> (you)</span>}
        </div>
        <div style={{ fontSize: '11px', color: 'var(--text-dim)' }}>
          {c.kind === 'player' ? c.playerName : 'Creature'} · initiative {fmtBonus(c.bonus)}
        </div>
      </div>
      {isCurrent && isMine && (
        <button className="btn btn-primary" style={smallBtn} onClick={onEndTurn}>End Turn</button>
      )}
      {canEdit && (
        <button className="btn btn-ghost" style={smallBtn} disabled={rolling} onClick={onRoll}
          title={`Roll 1d20${fmtBonus(c.bonus)}`}>
          {c.initiative === null ? 'Roll' : 'Reroll'}
        </button>
      )}
      {canEdit ? (
        <NumInput allowEmpty value={c.initiative} min={-99} max={999} onChange={onSet} placeholder="–"
          aria-label={`Initiative for ${c.name}`}
          style={{ width: '64px', textAlign: 'center', fontSize: '18px', fontWeight: 800, fontFamily: 'Cinzel, serif' }} />
      ) : (
        <div style={{ width: '64px', textAlign: 'center', fontSize: '20px', fontWeight: 800, fontFamily: 'Cinzel, serif', color: c.initiative === null ? 'var(--text-dim)' : 'var(--gold)' }}>
          {c.initiative === null ? '–' : c.initiative}
        </div>
      )}
      {canRemove && (
        <button className="btn btn-ghost" style={{ ...smallBtn, padding: '4px 8px' }} onClick={onRemove} title={`Remove ${c.name} from the fight`} aria-label={`Remove ${c.name}`}>✕</button>
      )}
    </div>
  );
}

// DM form: add one creature or a numbered group. A blank initiative is rolled (d20 + modifier);
// a group shares the one roll, as the rules have it for identical monsters.
function AddCreatureForm({ onAdd }) {
  const [name, setName] = useState('');
  const [count, setCount] = useState(1);
  const [bonus, setBonus] = useState(0);
  const [initiative, setInitiative] = useState(null);
  const submit = (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    onAdd({ name: name.trim(), count, bonus, initiative: initiative === null ? quickD20(bonus) : initiative });
    setName(''); setCount(1); setInitiative(null);
  };
  return (
    <form onSubmit={submit} className="card" style={{ padding: '14px', marginTop: '16px' }}>
      <div style={{ fontFamily: 'Cinzel, serif', fontSize: '13px', fontWeight: 700, marginBottom: '10px' }}>Add creatures</div>
      <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: '1 1 160px' }}>
          <label style={label}>Name</label>
          <input value={name} onChange={e => setName(e.target.value)} placeholder="Goblin" maxLength={60} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <label style={label}>How many</label>
          <NumInput value={count} min={1} max={20} onChange={setCount} style={{ width: '70px' }} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <label style={label}>Init. modifier</label>
          <NumInput value={bonus} min={-10} max={30} onChange={setBonus} style={{ width: '80px' }} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <label style={label}>Initiative</label>
          <NumInput allowEmpty value={initiative} min={-99} max={999} onChange={setInitiative} placeholder="roll" style={{ width: '80px' }} />
        </div>
        <button type="submit" className="btn btn-primary" disabled={!name.trim()}>Add</button>
      </div>
      <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '8px' }}>
        Leave Initiative empty to roll it. A group shares one roll.
      </div>
    </form>
  );
}

/**
 * The campaign's initiative tracker (Initiative tab of the campaign page).
 *
 * Props:
 *   campaignId, encounter ({ active, round, currentId, combatants } in turn order, from the server)
 *   onEncounter(view) — called with the fresh encounter after every action
 *   onError(message)
 *   players           — campaign members, to offer the ones not in the fight yet
 *   playerName, isDm
 *   myBonus           — the viewer's own character's initiative modifier (null if unknown)
 *
 * The DM starts and ends the encounter, adds/removes anyone, edits any initiative and steps
 * through turns. A player rolls or types their own initiative and may end their own turn.
 */
export default function InitiativeTracker({ campaignId, encounter, onEncounter, onError, players, playerName, isDm, myBonus }) {
  const { rollDice3D, rolling } = useDice();
  const [busy, setBusy] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);

  const run = async (request) => {
    setBusy(true);
    onError('');
    const r = await request;
    if (r.ok && r.data) onEncounter(r.data);
    else onError(r.error || 'That did not work.');
    setBusy(false);
  };

  if (!encounter?.active) {
    return (
      <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--text-dim)' }}>
        <p style={{ marginBottom: '14px' }}>No encounter is running.</p>
        {isDm ? (
          <>
            <button className="btn btn-primary" disabled={busy} onClick={() => run(encounterApi.start(campaignId))}>Start Encounter</button>
            <p style={{ fontSize: '12px', marginTop: '12px' }}>Every player with a linked character is added. They roll their own initiative; you add the monsters.</p>
          </>
        ) : (
          <p style={{ fontSize: '13px' }}>When the DM starts one, the turn order appears here and on your character sheet.</p>
        )}
      </div>
    );
  }

  const { combatants, currentId, round } = encounter;
  const started = !!currentId;
  const mine = combatants.find(c => c.kind === 'player' && c.playerName === playerName);
  const inFight = new Set(combatants.filter(c => c.kind === 'player').map(c => c.playerName));
  const benched = (players || []).filter(p => p?.characterName && !inFight.has(p.playerName));
  const waiting = combatants.filter(c => c.initiative === null).length;

  // A player's own roll uses the 3D dice and lands in the shared roll log; the DM rolling for a
  // creature (or on a player's behalf) is a quiet d20.
  const rollFor = async (c) => {
    if (c.kind === 'player' && c.playerName === playerName) {
      const bonus = myBonus ?? c.bonus;
      const formula = `1d20${fmtBonus(bonus)}`;
      const result = await rollDice3D(formula, 'Initiative');
      if (!result) return; // dice already in the air
      postCampaignRoll(campaignId, { playerName, characterName: c.name, label: 'Initiative', formula, total: result.total, tag: '' });
      run(encounterApi.setMine(campaignId, playerName, result.total, bonus, true));
    } else {
      run(encounterApi.update(campaignId, c._id, { initiative: quickD20(c.bonus) }));
    }
  };
  const setFor = (c, value) => {
    if (value === c.initiative) return; // focus + blur without a change
    if (c.kind === 'player' && c.playerName === playerName) run(encounterApi.setMine(campaignId, playerName, value, undefined, true));
    else run(encounterApi.update(campaignId, c._id, { initiative: value }));
  };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <div style={{ fontFamily: 'Cinzel, serif', fontSize: '20px', fontWeight: 700, color: 'var(--gold)' }}>
          {started ? `Round ${round}` : 'Roll for initiative'}
        </div>
        {!started && waiting > 0 && (
          <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>waiting on {waiting}</span>
        )}
        <div style={{ flex: 1 }} />
        {isDm && started && (
          <button className="btn btn-ghost" disabled={busy} onClick={() => run(encounterApi.prev(campaignId, currentId))}>◀ Back</button>
        )}
        {isDm && (
          <button className="btn btn-primary" disabled={busy || combatants.length === 0} onClick={() => run(encounterApi.next(campaignId, currentId))}>
            {started ? 'Next Turn ▶' : 'Begin Combat'}
          </button>
        )}
        {isDm && (confirmEnd ? (
          <>
            <button className="btn btn-ghost" style={{ color: '#f87171' }} disabled={busy} onClick={() => { setConfirmEnd(false); run(encounterApi.end(campaignId)); }}>Yes, end it</button>
            <button className="btn btn-ghost" onClick={() => setConfirmEnd(false)}>Keep going</button>
          </>
        ) : (
          <button className="btn btn-ghost" onClick={() => setConfirmEnd(true)}>End Encounter</button>
        ))}
      </div>

      {combatants.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-dim)', fontSize: '13px' }}>
          Nobody is in the fight yet. {isDm ? 'Add creatures below, or ask your players to link a character.' : 'Link a character on the Players tab to join.'}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {combatants.map((c, i) => {
            const isMine = !!mine && c._id === mine._id;
            return (
              <CombatantRow key={c._id} c={c} position={i + 1}
                isCurrent={c._id === currentId} isMine={isMine}
                canEdit={isDm || isMine} canRemove={isDm} rolling={rolling || busy}
                onSet={(v) => setFor(c, v)} onRoll={() => rollFor(c)}
                onRemove={() => run(encounterApi.remove(campaignId, c._id))}
                onEndTurn={() => run(encounterApi.next(campaignId, currentId))} />
            );
          })}
        </div>
      )}

      {benched.length > 0 && (isDm || benched.some(p => p.playerName === playerName)) && (
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginTop: '12px', fontSize: '12px', color: 'var(--text-dim)' }}>
          <span>Not in the fight:</span>
          {benched.filter(p => isDm || p.playerName === playerName).map(p => (
            <button key={p.playerName} className="btn btn-ghost" style={smallBtn} disabled={busy}
              onClick={() => run(encounterApi.add(campaignId, { playerName: p.playerName, bonus: p.playerName === playerName ? (myBonus ?? 0) : 0 }))}>
              + {p.characterName}
            </button>
          ))}
        </div>
      )}

      {isDm && <AddCreatureForm onAdd={(body) => run(encounterApi.add(campaignId, body))} />}
    </div>
  );
}
