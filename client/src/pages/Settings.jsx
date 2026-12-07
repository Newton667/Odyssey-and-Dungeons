import { useState } from 'react';
import { useTheme, PRESETS, DICE_PRESETS } from '../context/ThemeContext';

const CUSTOMIZABLE = [
  { key: '--gold',      label: 'Accent',          desc: 'Headings, highlights, active states' },
  { key: '--gold-light',label: 'Accent Hover',     desc: 'Hover / bright accent' },
  { key: '--gold-dim',  label: 'Accent Dim',       desc: 'Subdued accent, badge borders' },
  { key: '--bg-dark',   label: 'Background',       desc: 'Main page background' },
  { key: '--bg-gradient',label:'BG Gradient Top',  desc: 'Radial gradient highlight at top' },
  { key: '--bg-card',   label: 'Card Background',  desc: 'Cards and panels' },
  { key: '--border',    label: 'Border',           desc: 'Card and input borders' },
  { key: '--text',      label: 'Text',             desc: 'Primary text color' },
  { key: '--text-dim',  label: 'Text Secondary',   desc: 'Labels, subtitles, hints' },
  { key: '--nav-bg',    label: 'Navbar',           desc: 'Top navigation background' },
  { key: '--input-bg',  label: 'Input Background', desc: 'Text inputs and selects' },
  { key: '--accent',    label: 'Accent Surface',   desc: 'Modifier bubbles, badge fills' },
];

function previewVars(vars) {
  return {
    bg:     vars['--bg-dark']  || '#1a1209',
    card:   vars['--bg-card']  || '#231a0e',
    accent: vars['--gold']     || '#c9a227',
    text:   vars['--text']     || '#e8d5b0',
    border: vars['--border']   || '#5c3d1e',
  };
}

function ThemeCard({ name, vars, isActive, onClick, onDelete, onSave }) {
  const p = previewVars(vars);
  return (
    <div style={{ position: 'relative' }}>
      <div
        onClick={onClick}
        style={{
          borderRadius: '8px', overflow: 'hidden', cursor: 'pointer',
          border: `2px solid ${isActive ? 'var(--gold)' : 'var(--border)'}`,
          transition: 'border-color 0.15s, transform 0.1s',
          transform: isActive ? 'scale(1.02)' : 'scale(1)',
        }}
      >
        <div style={{ background: p.bg, padding: '10px', height: '80px', position: 'relative' }}>
          <div style={{ background: p.card, borderRadius: '4px', border: `1px solid ${p.border}`, padding: '5px 7px', marginBottom: '5px' }}>
            <div style={{ fontSize: '8px', color: p.accent, fontFamily: 'Cinzel, serif', fontWeight: 700, marginBottom: '2px' }}>Character Name</div>
            <div style={{ display: 'flex', gap: '4px' }}>
              <div style={{ height: '5px', width: '36px', borderRadius: '3px', background: p.accent, opacity: 0.8 }} />
              <div style={{ height: '5px', width: '20px', borderRadius: '3px', background: p.border }} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '3px' }}>
            {[1,2,3].map(i => (
              <div key={i} style={{ background: p.card, borderRadius: '3px', border: `1px solid ${p.border}`, padding: '3px 4px', flex: 1 }}>
                <div style={{ height: '3px', background: p.accent, borderRadius: '2px', opacity: 0.7 }} />
                <div style={{ height: '3px', background: p.text, borderRadius: '2px', opacity: 0.25, marginTop: '2px' }} />
              </div>
            ))}
          </div>
          {isActive && (
            <div style={{ position: 'absolute', top: '5px', right: '5px', background: p.accent, borderRadius: '50%', width: '14px', height: '14px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '9px', color: p.bg, fontWeight: 900 }}>✓</div>
          )}
        </div>
        <div style={{ background: p.card, padding: '7px 10px', borderTop: `1px solid ${p.border}` }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: p.text, marginBottom: '4px' }}>{name}</div>
          <div style={{ display: 'flex', gap: '4px' }}>
            {[p.accent, p.border, p.text, p.bg].map((c, i) => (
              <div key={i} style={{ width: '10px', height: '10px', borderRadius: '50%', background: c, border: `1px solid ${p.border}` }} />
            ))}
          </div>
        </div>
      </div>
      {onSave && (
        <button
          onClick={e => { e.stopPropagation(); onSave(); }}
          title="Overwrite with current colors"
          style={{
            position: 'absolute', top: '6px', right: '30px',
            width: '20px', height: '20px', borderRadius: '50%',
            background: '#1a3a1a', border: '1px solid #2a6a2a',
            color: '#80e080', fontSize: '11px', lineHeight: '1',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 2,
          }}
        >✎</button>
      )}
      {onDelete && (
        <button
          onClick={e => { e.stopPropagation(); onDelete(); }}
          title="Delete preset"
          style={{
            position: 'absolute', top: '6px', right: '6px',
            width: '20px', height: '20px', borderRadius: '50%',
            background: '#6a1a1a', border: '1px solid #8b2a2a',
            color: '#ff8080', fontSize: '12px', lineHeight: '1',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 2,
          }}
        >×</button>
      )}
    </div>
  );
}

function HexInput({ value, onChange }) {
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);

  const display = editing ? draft : value;

  return (
    <input
      value={display}
      onFocus={() => { setEditing(true); setDraft(value); }}
      onChange={e => setDraft(e.target.value)}
      onBlur={() => {
        setEditing(false);
        const v = draft.trim();
        if (/^#[0-9a-fA-F]{3}$/.test(v) || /^#[0-9a-fA-F]{6}$/.test(v)) onChange(v);
      }}
      onKeyDown={e => {
        if (e.key === 'Enter') e.target.blur();
        if (e.key === 'Escape') { setEditing(false); setDraft(''); }
      }}
      style={{
        width: '82px', fontSize: '11px', fontFamily: 'monospace',
        padding: '3px 6px', background: 'var(--input-bg)', border: '1px solid var(--border)',
        color: 'var(--text)', borderRadius: '4px',
      }}
    />
  );
}

function ConfirmModal({ modal, onConfirm, onCancel }) {
  if (!modal) return null;
  const isDelete = modal.type === 'delete';
  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 1000,
      background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(2px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }} onClick={onCancel}>
      <div style={{
        background: 'var(--bg-card)', border: '1px solid var(--border)',
        borderRadius: '10px', padding: '24px 28px', maxWidth: '360px', width: '90%',
        boxShadow: '0 8px 32px rgba(0,0,0,0.6)',
      }} onClick={e => e.stopPropagation()}>
        <h3 style={{ fontSize: '16px', marginBottom: '10px' }}>
          {isDelete ? 'Delete Preset' : 'Overwrite Preset'}
        </h3>
        <p style={{ fontSize: '13px', color: 'var(--text-dim)', marginBottom: '20px', lineHeight: 1.5 }}>
          {isDelete
            ? <>Are you sure you want to delete <strong style={{ color: 'var(--text)' }}>"{modal.name}"</strong>? This cannot be undone.</>
            : <>Overwrite <strong style={{ color: 'var(--text)' }}>"{modal.name}"</strong> with your current colors?</>
          }
        </p>
        <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
          <button className="btn btn-ghost" style={{ fontSize: '13px', padding: '7px 14px' }} onClick={onCancel}>
            Cancel
          </button>
          <button
            className={isDelete ? 'btn btn-danger' : 'btn btn-primary'}
            style={{ fontSize: '13px', padding: '7px 14px' }}
            onClick={onConfirm}
          >
            {isDelete ? 'Delete' : 'Overwrite'}
          </button>
        </div>
      </div>
    </div>
  );
}

function DiceThemeCard({ name, vars, isActive, onClick, onDelete, onSave }) {
  return (
    <div style={{ position: 'relative' }}>
      <div
        onClick={onClick}
        style={{
          borderRadius: '8px', overflow: 'hidden', cursor: 'pointer',
          border: `2px solid ${isActive ? 'var(--gold)' : 'var(--border)'}`,
          transition: 'border-color 0.15s, transform 0.1s',
          transform: isActive ? 'scale(1.02)' : 'scale(1)',
        }}
      >
        <div style={{
          background: 'var(--bg-dark)', padding: '16px',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          height: '90px', position: 'relative',
        }}>
          <div style={{
            width: '56px', height: '56px', borderRadius: '10px',
            background: vars.bodyColor,
            border: `2px solid ${vars.edgeColor || vars.glowColor}`,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: isActive ? `0 0 16px ${vars.glowColor}60` : `0 2px 8px rgba(0,0,0,0.5)`,
          }}>
            <span style={{
              fontFamily: 'Cinzel, serif', fontWeight: 800, fontSize: '22px',
              color: vars.textColor,
            }}>20</span>
          </div>
          {isActive && (
            <div style={{
              position: 'absolute', top: '6px', right: '6px',
              background: 'var(--gold)', borderRadius: '50%',
              width: '14px', height: '14px',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: '9px', color: 'var(--bg-dark)', fontWeight: 900,
            }}>✓</div>
          )}
        </div>
        <div style={{
          background: 'var(--bg-card)', padding: '7px 10px',
          borderTop: '1px solid var(--border)',
        }}>
          <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text)', marginBottom: '4px' }}>{name}</div>
          <div style={{ display: 'flex', gap: '4px' }}>
            {[vars.bodyColor, vars.textColor, vars.edgeColor, vars.glowColor].filter(Boolean).map((c, i) => (
              <div key={i} style={{
                width: '10px', height: '10px', borderRadius: '50%',
                background: c, border: '1px solid var(--border)',
              }} />
            ))}
          </div>
        </div>
      </div>
      {onSave && (
        <button
          onClick={e => { e.stopPropagation(); onSave(); }}
          title="Overwrite with current dice colors"
          style={{
            position: 'absolute', top: '6px', right: '30px',
            width: '20px', height: '20px', borderRadius: '50%',
            background: '#1a3a1a', border: '1px solid #2a6a2a',
            color: '#80e080', fontSize: '11px', lineHeight: '1',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 2,
          }}
        >✎</button>
      )}
      {onDelete && (
        <button
          onClick={e => { e.stopPropagation(); onDelete(); }}
          title="Delete preset"
          style={{
            position: 'absolute', top: '6px', right: '6px',
            width: '20px', height: '20px', borderRadius: '50%',
            background: '#6a1a1a', border: '1px solid #8b2a2a',
            color: '#ff8080', fontSize: '12px', lineHeight: '1',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 2,
          }}
        >×</button>
      )}
    </div>
  );
}

export default function Settings() {
  const {
    preset, overrides, currentVars, customPresets, activeCustomName,
    applyPreset, applyCustomPreset,
    saveCustomPreset, deleteCustomPreset,
    setVar, resetVar, resetOverrides,
    diceTheme, setDiceTheme, setDiceThemeCustom, setDiceThemeVar,
    customDicePresets, saveCustomDicePreset, deleteCustomDicePreset,
  } = useTheme();

  const [tab, setTab] = useState('ui'); // 'ui' or 'dice'
  const [saveNameDraft, setSaveNameDraft] = useState('');
  const [showSaveInput, setShowSaveInput] = useState(false);
  const [diceSaveNameDraft, setDiceSaveNameDraft] = useState('');
  const [showDiceSaveInput, setShowDiceSaveInput] = useState(false);
  const [modal, setModal] = useState(null);

  const hasOverrides = Object.keys(overrides).length > 0;
  const isCustomActive = preset === '__custom__';
  const hasCustomPresets = Object.keys(customPresets).length > 0;

  function handleSavePreset() {
    const name = saveNameDraft.trim();
    if (!name) return;
    saveCustomPreset(name, { ...currentVars });
    setSaveNameDraft('');
    setShowSaveInput(false);
  }

  function handleSaveDicePreset() {
    const name = diceSaveNameDraft.trim();
    if (!name) return;
    const { name: _n, ...vars } = diceTheme;
    saveCustomDicePreset(name, vars);
    setDiceSaveNameDraft('');
    setShowDiceSaveInput(false);
  }

  function handleModalConfirm() {
    if (!modal) return;
    if (modal.type === 'delete') {
      deleteCustomPreset(modal.name);
    } else if (modal.type === 'overwrite') {
      saveCustomPreset(modal.name, { ...currentVars });
    } else if (modal.type === 'delete-dice') {
      deleteCustomDicePreset(modal.name);
    } else if (modal.type === 'overwrite-dice') {
      const { name: _n, ...vars } = diceTheme;
      saveCustomDicePreset(modal.name, vars);
    }
    setModal(null);
  }

  return (
    <>
    <ConfirmModal modal={modal} onConfirm={handleModalConfirm} onCancel={() => setModal(null)} />
    <div className="page" style={{ maxWidth: '960px' }}>
      <div className="page-header">
        <h2 style={{ fontSize: '28px' }}>Settings</h2>
        {tab === 'ui' && hasOverrides && (
          <button className="btn btn-ghost" onClick={resetOverrides}>Reset Customizations</button>
        )}
      </div>

      {/* ── Tabs ── */}
      <div style={{ display: 'flex', gap: '4px', marginBottom: '20px' }}>
        {[{ key: 'ui', label: 'UI Themes' }, { key: 'dice', label: 'Dice Themes' }].map(({ key, label }) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            style={{
              padding: '8px 20px', borderRadius: '6px', cursor: 'pointer',
              background: tab === key ? 'var(--gold, #c9a227)' : 'var(--bg-card, #231a0e)',
              border: `1px solid ${tab === key ? 'var(--gold)' : 'var(--border, #5c3d1e)'}`,
              color: tab === key ? 'var(--bg-dark, #000)' : 'var(--text-dim, #a08060)',
              fontFamily: 'Cinzel, serif', fontWeight: 700, fontSize: '13px',
              transition: 'all 0.15s',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ── Dice Themes Tab ── */}
      {tab === 'dice' && <>
        {/* Built-in Dice Presets */}
        <div className="card" style={{ marginBottom: '20px' }}>
          <h3 style={{ fontSize: '16px', marginBottom: '4px' }}>Dice Themes</h3>
          <p style={{ fontSize: '13px', color: 'var(--text-dim)', marginBottom: '16px' }}>
            Choose how your 3D dice look when rolled. Customize colors below and save your own.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '10px' }}>
            {Object.entries(DICE_PRESETS).map(([name, vars]) => {
              const isActive = diceTheme.name === name;
              return (
                <DiceThemeCard key={name} name={name} vars={vars} isActive={isActive}
                  onClick={() => setDiceTheme(name)} />
              );
            })}
          </div>
        </div>

        {/* Custom Dice Presets */}
        <div className="card" style={{ marginBottom: '20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
            <h3 style={{ fontSize: '16px' }}>My Dice Presets</h3>
            {!showDiceSaveInput ? (
              <button className="btn btn-primary" style={{ fontSize: '12px', padding: '6px 12px' }} onClick={() => setShowDiceSaveInput(true)}>
                + Save Current as Preset
              </button>
            ) : (
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <input
                  autoFocus
                  value={diceSaveNameDraft}
                  onChange={e => setDiceSaveNameDraft(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleSaveDicePreset(); if (e.key === 'Escape') setShowDiceSaveInput(false); }}
                  placeholder="Preset name..."
                  style={{ width: '160px', fontSize: '13px' }}
                />
                <button className="btn btn-primary" style={{ fontSize: '12px', padding: '6px 12px' }} onClick={handleSaveDicePreset} disabled={!diceSaveNameDraft.trim()}>
                  Save
                </button>
                <button className="btn btn-ghost" style={{ fontSize: '12px', padding: '6px 10px' }} onClick={() => setShowDiceSaveInput(false)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
          <p style={{ fontSize: '13px', color: 'var(--text-dim)', marginBottom: '16px' }}>
            {Object.keys(customDicePresets).length > 0
              ? 'Your saved dice themes. Click to apply.'
              : 'No custom dice presets yet. Customize colors below and save your creation.'}
          </p>
          {Object.keys(customDicePresets).length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '10px' }}>
              {Object.entries(customDicePresets).map(([name, vars]) => {
                const isActive = diceTheme.name === name && !DICE_PRESETS[name];
                return (
                  <DiceThemeCard key={name} name={name} vars={vars} isActive={isActive}
                    onClick={() => setDiceThemeCustom(name, vars)}
                    onDelete={() => setModal({ type: 'delete-dice', name })}
                    onSave={() => setModal({ type: 'overwrite-dice', name })}
                  />
                );
              })}
            </div>
          )}
        </div>

        {/* Dice Color Customization */}
        <div className="card" style={{ marginBottom: '20px' }}>
          <h3 style={{ fontSize: '16px', marginBottom: '4px' }}>Customize Dice Colors</h3>
          <p style={{ fontSize: '13px', color: 'var(--text-dim)', marginBottom: '16px' }}>
            Adjust individual dice properties. Changes apply to the currently active dice theme.
          </p>

          {/* Live dice preview */}
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: '20px', marginBottom: '16px', borderRadius: '8px',
            background: 'var(--bg-dark)', border: '1px solid var(--border)',
          }}>
            <div style={{
              width: '72px', height: '72px', borderRadius: '12px',
              background: (diceTheme.opacity ?? 1) < 1
                ? `linear-gradient(135deg, ${diceTheme.bodyColor || '#3a2a10'}${Math.round((diceTheme.opacity ?? 1) * 255).toString(16).padStart(2, '0')}, ${diceTheme.bodyColor || '#3a2a10'}${Math.round((diceTheme.opacity ?? 1) * 180).toString(16).padStart(2, '0')})`
                : (diceTheme.bodyColor || '#3a2a10'),
              border: `2px solid ${diceTheme.edgeColor || '#c9a227'}`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: `0 0 ${Math.round(20 * (diceTheme.glowIntensity ?? 0.7))}px ${diceTheme.glowColor || '#c9a227'}${Math.round((diceTheme.glowIntensity ?? 0.7) * 80).toString(16).padStart(2, '0')}, 0 4px 12px rgba(0,0,0,0.6)${(diceTheme.opacity ?? 1) < 1 ? ', inset 0 0 20px rgba(255,255,255,0.1)' : ''}`,
              position: 'relative',
              backdropFilter: (diceTheme.opacity ?? 1) < 1 ? 'blur(4px)' : 'none',
            }}>
              <span style={{
                fontFamily: 'Cinzel, serif', fontWeight: 800,
                fontSize: `${Math.round(28 * (diceTheme.numberScale || 1.1))}px`,
                color: diceTheme.textColor || '#f5e6c8',
              }}>20</span>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '10px' }}>
            {[
              { key: 'bodyColor', label: 'Body Color', desc: 'Die body / face color' },
              { key: 'textColor', label: 'Number Color', desc: 'Color of the numbers on each face' },
              { key: 'edgeColor', label: 'Edge Color', desc: 'Color of the lines along die edges' },
              { key: 'emissive', label: 'Emissive Color', desc: 'Subtle self-illumination tint' },
            ].map(({ key, label, desc }) => {
              const current = diceTheme[key] || '#000000';
              return (
                <div key={key} style={{
                  display: 'flex', alignItems: 'center', gap: '10px',
                  padding: '10px 12px', background: 'var(--bg-dark)', borderRadius: '6px',
                  border: '1px solid var(--border)',
                }}>
                  <label style={{ position: 'relative', cursor: 'pointer', flexShrink: 0 }}>
                    <div style={{
                      width: '34px', height: '34px', borderRadius: '6px',
                      background: current,
                      border: '2px solid var(--border)',
                      boxShadow: '0 2px 6px rgba(0,0,0,0.5)',
                    }} />
                    <input
                      type="color"
                      value={current}
                      onChange={e => setDiceThemeVar(key, e.target.value)}
                      style={{ position: 'absolute', opacity: 0, width: '34px', height: '34px', top: 0, left: 0, cursor: 'pointer', padding: 0, border: 'none' }}
                    />
                  </label>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: '12px', fontWeight: 600, marginBottom: '2px' }}>{label}</div>
                    <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginBottom: '5px' }}>{desc}</div>
                    <HexInput value={current} onChange={v => setDiceThemeVar(key, v)} />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Glow settings */}
          <div style={{ marginTop: '16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '10px' }}>
            {(() => {
              const glowCurrent = diceTheme.glowColor || '#c9a227';
              return (
                <div style={{
                  display: 'flex', alignItems: 'center', gap: '10px',
                  padding: '10px 12px', background: 'var(--bg-dark)', borderRadius: '6px',
                  border: '1px solid var(--border)',
                }}>
                  <label style={{ position: 'relative', cursor: 'pointer', flexShrink: 0 }}>
                    <div style={{
                      width: '34px', height: '34px', borderRadius: '6px',
                      background: glowCurrent,
                      border: '2px solid var(--border)',
                      boxShadow: `0 0 12px ${glowCurrent}80, 0 2px 6px rgba(0,0,0,0.5)`,
                    }} />
                    <input
                      type="color"
                      value={glowCurrent}
                      onChange={e => setDiceThemeVar('glowColor', e.target.value)}
                      style={{ position: 'absolute', opacity: 0, width: '34px', height: '34px', top: 0, left: 0, cursor: 'pointer', padding: 0, border: 'none' }}
                    />
                  </label>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: '12px', fontWeight: 600, marginBottom: '2px' }}>Glow Color</div>
                    <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginBottom: '5px' }}>Winning face glow highlight</div>
                    <HexInput value={glowCurrent} onChange={v => setDiceThemeVar('glowColor', v)} />
                  </div>
                </div>
              );
            })()}
            {[
              { key: 'glowIntensity', label: 'Glow Intensity', min: 0, max: 1, step: 0.05, fmt: v => v < 0.01 ? 'Off' : `${Math.round(v * 100)}%` },
            ].map(({ key, label, min, max, step, fmt }) => {
              const defaults = { glowIntensity: 0.7 };
              const current = diceTheme[key] ?? defaults[key];
              return (
                <div key={key} style={{
                  padding: '10px 12px', background: 'var(--bg-dark)', borderRadius: '6px',
                  border: '1px solid var(--border)',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 600 }}>{label}</span>
                    <span style={{ fontSize: '12px', color: 'var(--gold)', fontFamily: 'monospace' }}>{fmt(current)}</span>
                  </div>
                  <input
                    type="range" min={min} max={max} step={step}
                    value={current}
                    onChange={e => setDiceThemeVar(key, parseFloat(e.target.value))}
                    style={{ width: '100%', accentColor: diceTheme.glowColor || 'var(--gold)' }}
                  />
                </div>
              );
            })}
            <div style={{
              padding: '10px 12px', background: 'var(--bg-dark)', borderRadius: '6px',
              border: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: '10px',
            }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', flex: 1 }}>
                <input
                  type="checkbox"
                  checked={diceTheme.glowPulse !== false}
                  onChange={e => setDiceThemeVar('glowPulse', e.target.checked)}
                  style={{ accentColor: diceTheme.glowColor || 'var(--gold)', width: '16px', height: '16px', cursor: 'pointer' }}
                />
                <div>
                  <div style={{ fontSize: '12px', fontWeight: 600 }}>Pulse Effect</div>
                  <div style={{ fontSize: '11px', color: 'var(--text-dim)' }}>Winning number gently pulses after landing</div>
                </div>
              </label>
            </div>
          </div>

          {/* Number size + material sliders */}
          <div style={{ marginTop: '16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '10px' }}>
            {[
              { key: 'numberScale', label: 'Number Size', min: 0.5, max: 2.0, step: 0.1, fmt: v => `${Math.round(v * 100)}%` },
              { key: 'opacity', label: 'Transparency', min: 0.0, max: 1.0, step: 0.05, fmt: v => v >= 1 ? 'Solid' : `${Math.round((1 - v) * 100)}% Glass` },
              { key: 'metalness', label: 'Metalness', min: 0, max: 1, step: 0.05, fmt: v => `${Math.round(v * 100)}%` },
              { key: 'roughness', label: 'Roughness', min: 0, max: 1, step: 0.05, fmt: v => `${Math.round(v * 100)}%` },
            ].map(({ key, label, min, max, step, fmt }) => {
              const defaults = { numberScale: 1.1, opacity: 1, glowIntensity: 0.7, metalness: 0.7, roughness: 0.3 };
              const current = diceTheme[key] ?? defaults[key];
              return (
                <div key={key} style={{
                  padding: '10px 12px', background: 'var(--bg-dark)', borderRadius: '6px',
                  border: '1px solid var(--border)',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 600 }}>{label}</span>
                    <span style={{ fontSize: '12px', color: 'var(--gold)', fontFamily: 'monospace' }}>{fmt(current)}</span>
                  </div>
                  <input
                    type="range" min={min} max={max} step={step}
                    value={current}
                    onChange={e => setDiceThemeVar(key, parseFloat(e.target.value))}
                    style={{ width: '100%', accentColor: 'var(--gold)' }}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </>}

      {/* ── UI Themes Tab ── */}
      {tab === 'ui' && <>

      {/* ── Built-in Presets ── */}
      <div className="card" style={{ marginBottom: '20px' }}>
        <h3 style={{ fontSize: '16px', marginBottom: '4px' }}>Built-in Themes</h3>
        <p style={{ fontSize: '13px', color: 'var(--text-dim)', marginBottom: '16px' }}>
          Click a theme to apply it. Customize colors below, then save as your own preset.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '10px' }}>
          {Object.entries(PRESETS).map(([name, vars]) => (
            <ThemeCard
              key={name}
              name={name}
              vars={vars}
              isActive={preset === name && !hasOverrides}
              onClick={() => applyPreset(name)}
            />
          ))}
        </div>
      </div>

      {/* ── Custom Presets ── */}
      <div className="card" style={{ marginBottom: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
          <h3 style={{ fontSize: '16px' }}>My Presets</h3>
          {!showSaveInput ? (
            <button className="btn btn-primary" style={{ fontSize: '12px', padding: '6px 12px' }} onClick={() => setShowSaveInput(true)}>
              + Save Current as Preset
            </button>
          ) : (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <input
                autoFocus
                value={saveNameDraft}
                onChange={e => setSaveNameDraft(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') handleSavePreset(); if (e.key === 'Escape') setShowSaveInput(false); }}
                placeholder="Preset name..."
                style={{ width: '160px', fontSize: '13px' }}
              />
              <button className="btn btn-primary" style={{ fontSize: '12px', padding: '6px 12px' }} onClick={handleSavePreset} disabled={!saveNameDraft.trim()}>
                Save
              </button>
              <button className="btn btn-ghost" style={{ fontSize: '12px', padding: '6px 10px' }} onClick={() => setShowSaveInput(false)}>
                Cancel
              </button>
            </div>
          )}
        </div>
        <p style={{ fontSize: '13px', color: 'var(--text-dim)', marginBottom: '16px' }}>
          {hasCustomPresets ? 'Your saved themes. Click to apply, × to delete.' : 'No custom presets yet. Customize colors below and save your creation.'}
        </p>
        {hasCustomPresets && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '10px' }}>
            {Object.entries(customPresets).map(([name, vars]) => (
              <ThemeCard
                key={name}
                name={name}
                vars={vars}
                isActive={isCustomActive && activeCustomName === name}
                onClick={() => applyCustomPreset(name, vars)}
                onDelete={() => setModal({ type: 'delete', name })}
                onSave={() => setModal({ type: 'overwrite', name })}
              />
            ))}
          </div>
        )}
      </div>

      {/* ── Color Customization ── */}
      <div className="card" style={{ marginBottom: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
          <h3 style={{ fontSize: '16px' }}>Custom Colors</h3>
          {hasOverrides && (
            <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>
              {Object.keys(overrides).length} override{Object.keys(overrides).length !== 1 ? 's' : ''}
            </span>
          )}
        </div>
        <p style={{ fontSize: '13px', color: 'var(--text-dim)', marginBottom: '16px' }}>
          Click the swatch to open the color picker, or type a hex value directly. Changes apply live.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '10px' }}>
          {CUSTOMIZABLE.map(({ key, label, desc }) => {
            const current = currentVars[key] || '#000000';
            const isOverridden = key in overrides;
            return (
              <div key={key} style={{
                display: 'flex', alignItems: 'center', gap: '10px',
                padding: '10px 12px', background: 'var(--bg-dark)', borderRadius: '6px',
                border: `1px solid ${isOverridden ? 'var(--gold-dim)' : 'var(--border)'}`,
              }}>
                {/* Color swatch + native picker */}
                <label style={{ position: 'relative', cursor: 'pointer', flexShrink: 0 }}>
                  <div style={{
                    width: '34px', height: '34px', borderRadius: '6px',
                    background: current,
                    border: `2px solid ${isOverridden ? 'var(--gold)' : 'var(--border)'}`,
                    boxShadow: '0 2px 6px rgba(0,0,0,0.5)',
                  }} />
                  <input
                    type="color"
                    value={current.length === 4 ? current : current}
                    onChange={e => setVar(key, e.target.value)}
                    style={{ position: 'absolute', opacity: 0, width: '34px', height: '34px', top: 0, left: 0, cursor: 'pointer', padding: 0, border: 'none' }}
                  />
                </label>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '2px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 600 }}>{label}</span>
                    {isOverridden && (
                      <span style={{ fontSize: '9px', padding: '1px 4px', background: 'var(--accent)', border: '1px solid var(--gold-dim)', color: 'var(--gold)', borderRadius: '3px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>custom</span>
                    )}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginBottom: '5px' }}>{desc}</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <HexInput value={current} onChange={v => setVar(key, v)} />
                    {isOverridden && (
                      <button
                        onClick={() => resetVar(key)}
                        style={{ fontSize: '10px', padding: '2px 6px', background: 'transparent', border: '1px solid var(--border)', borderRadius: '3px', color: 'var(--text-dim)', cursor: 'pointer', whiteSpace: 'nowrap' }}
                      >↩ reset</button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Live Preview ── */}
      <div className="card">
        <h3 style={{ fontSize: '14px', marginBottom: '14px' }}>Live Preview</h3>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '14px' }}>
          <button className="btn btn-primary">Primary Button</button>
          <button className="btn btn-ghost">Ghost Button</button>
          <button className="btn btn-danger">Danger</button>
          <span className="badge badge-class">Wizard</span>
          <span className="badge badge-race">Elf</span>
          <span className="badge badge-level">Level 5</span>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}>
          {['STR','DEX','CON','INT','WIS','CHA'].map((ab, i) => (
            <div key={ab} className="ability-box">
              <span className="ability-label">{ab}</span>
              <span className="ability-score">{[16,14,12,18,10,8][i]}</span>
              <span className="ability-modifier">{['+3','+2','+1','+4','0','-1'][i]}</span>
            </div>
          ))}
        </div>
        <div style={{ background: 'var(--bg-dark)', borderRadius: '6px', padding: '10px', marginBottom: '10px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>HIT POINTS</span>
            <span style={{ fontWeight: 700, color: 'var(--hp-bar)' }}>42 / 58</span>
          </div>
          <div className="hp-bar-wrap">
            <div className="hp-bar-fill" style={{ width: '72%', background: 'var(--hp-bar)' }} />
          </div>
        </div>
        <input placeholder="Search characters..." style={{ width: '100%' }} readOnly />
      </div>

      </>}

    </div>
    </>
  );
}
