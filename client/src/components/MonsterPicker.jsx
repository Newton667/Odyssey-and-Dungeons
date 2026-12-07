import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { loadLocalMonsters, loadMonsters } from '../data/localDataService';
import { readHomebrew } from '../utils/homebrew';
import { crLabel, filterMonsters, formatModifier, initiativeModifier, monstersForEdition, sortMonsters } from '../utils/monsters';
import EditionToggle from './EditionToggle';
import { SourceBadge } from './MonsterStatBlock';

const MAX_SHOWN = 30;

/**
 * Search the monster database (SRD for the chosen edition + this browser's homebrew, and in 2014
 * this computer's own Monster Manual import when there is one) and pick one.
 * Module scope (critical bug #1). The edition is the caller's state (`ond-monster-edition`).
 */
export default function MonsterPicker({ edition, onEdition, onPick, selectedKey }) {
  const [srd, setSrd] = useState([]);
  const [local, setLocal] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    loadMonsters(edition)
      .then((list) => { if (alive) setSrd(list); })
      .catch(() => { if (alive) setSrd([]); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [edition]);

  useEffect(() => {
    let alive = true;
    loadLocalMonsters().then((list) => { if (alive) setLocal(list); });
    return () => { alive = false; };
  }, []);

  const all = useMemo(
    () => monstersForEdition(edition === '2014' ? srd.concat(local) : srd, readHomebrew({ type: 'monster' }), edition),
    [srd, local, edition],
  );
  const matches = useMemo(() => sortMonsters(filterMonsters(all, { search }), 'name').slice(0, MAX_SHOWN), [all, search]);
  const keyOf = (m) => `${m.source}:${m._id || m.key}`;

  return (
    <div data-testid="monster-picker" style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '8px' }}>
        <EditionToggle edition={edition} onChange={onEdition} size="small" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search monsters…"
          aria-label="Search monsters" style={{ flex: '1 1 180px', minWidth: 0 }} />
      </div>
      <div style={{ maxHeight: '220px', overflowY: 'auto', border: '1px solid var(--border)', borderRadius: '6px' }}>
        {loading ? (
          <div style={{ padding: '10px', fontSize: '12px', color: 'var(--text-dim)' }}>Loading…</div>
        ) : matches.length === 0 ? (
          <div style={{ padding: '10px', fontSize: '12px', color: 'var(--text-dim)' }}>No monsters match.</div>
        ) : matches.map((m) => {
          const k = keyOf(m);
          const active = selectedKey === k;
          return (
            <button key={k} type="button" onClick={() => onPick(m, k)}
              style={{
                display: 'flex', width: '100%', gap: '8px', alignItems: 'center', justifyContent: 'space-between', textAlign: 'left',
                padding: '6px 10px', fontSize: '12px', cursor: 'pointer', border: 'none', borderBottom: '1px solid var(--border)',
                background: active ? 'rgba(200, 168, 78, 0.15)' : 'transparent', color: active ? 'var(--gold)' : 'var(--text)',
              }}>
              <span style={{ minWidth: 0 }}>
                <strong>{m.name}</strong> · CR {crLabel(m.cr)} · AC {m.ac ?? '—'} · HP {m.hp ?? '—'} · init {formatModifier(initiativeModifier(m))}
              </span>
              <SourceBadge monster={m} />
            </button>
          );
        })}
      </div>
      <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '6px' }}>
        Monsters: SRD 5.1 / SRD 5.2, CC-BY-4.0 — see the <Link to="/monsters" style={{ color: 'var(--gold)' }}>Monsters page</Link>.
      </div>
    </div>
  );
}
