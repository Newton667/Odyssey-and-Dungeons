// 2014 / 2024 monster edition switch (Monsters page and the initiative picker). The choice is
// stored by the caller under `ond-monster-edition` (utils/monsters.js setMonsterEditionPref).
export default function EditionToggle({ edition, onChange, size = 'normal' }) {
  const pad = size === 'small' ? '4px 10px' : '6px 14px';
  return (
    <div style={{ display: 'flex', gap: '6px' }}>
      {['2014', '2024'].map((e) => (
        <button key={e} type="button" onClick={() => onChange(e)} aria-pressed={edition === e}
          style={{
            padding: pad, fontSize: '12px', borderRadius: '6px', cursor: 'pointer', fontWeight: 700, whiteSpace: 'nowrap',
            background: edition === e ? 'var(--gold)' : 'var(--surface)',
            border: `1px solid ${edition === e ? 'var(--gold)' : 'var(--border)'}`,
            color: edition === e ? 'var(--bg-dark)' : 'var(--text-dim)',
          }}>
          {e === '2014' ? '2014 (SRD 5.1)' : '2024 (SRD 5.2)'}
        </button>
      ))}
    </div>
  );
}
