import { useState } from 'react';
import NumInput from './NumInput';
import {
  ABILITY_KEYS, CR_VALUES, MONSTER_SIZES, XP_BY_CR, crLabel, emptyFeatureRow,
} from '../utils/monsters';

// Homebrew monster editor. MonsterForm and FeatureRows are module scope (critical bug #1);
// every number is a NumInput (critical bug #2) — HP 0 stays 0 and is then refused by
// validateHomebrew, it never snaps to a minimum.

const CREATURE_TYPES = ['aberration', 'beast', 'celestial', 'construct', 'dragon', 'elemental', 'fey', 'fiend', 'giant', 'humanoid', 'monstrosity', 'ooze', 'plant', 'undead'];
const FEATURE_SECTIONS = [
  ['traits', 'Traits'], ['actions', 'Actions'], ['bonusActions', 'Bonus Actions'],
  ['reactions', 'Reactions'], ['legendaryActions', 'Legendary Actions'],
];
const USAGE_LABELS = { '': 'No limit', recharge: 'Recharge (min)', perDay: 'Per day (times)', rest: 'After a rest' };

const grid = (cols) => ({ display: 'grid', gridTemplateColumns: cols, gap: '10px', marginBottom: '10px' });
const label = { fontSize: '11px', color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '1px' };
const full = { width: '100%', minWidth: 0 };
const sectionTitle = { fontFamily: 'Cinzel, serif', color: 'var(--gold)', fontSize: '14px', margin: '14px 0 8px' };

function F({ title, children }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
      <span style={label}>{title}</span>
      {children}
    </label>
  );
}

export function FeatureRows({ title, rows, onChange }) {
  const set = (i, key, val) => onChange(rows.map((r, j) => (j === i ? { ...r, [key]: val } : r)));
  const remove = (i) => onChange(rows.filter((_, j) => j !== i));
  return (
    <div style={{ marginBottom: '8px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={sectionTitle}>{title}</div>
        <button type="button" className="btn btn-ghost" style={{ padding: '4px 10px', fontSize: '12px' }}
          onClick={() => onChange([...rows, emptyFeatureRow()])}>+ Add</button>
      </div>
      {rows.map((r, i) => (
        <div key={i} style={{ border: '1px solid var(--border)', borderRadius: '8px', padding: '10px', marginBottom: '8px' }}>
          <div style={grid('minmax(0, 3fr) minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 3fr) auto')}>
            <F title="Name"><input value={r.name} onChange={(e) => set(i, 'name', e.target.value)} style={full} /></F>
            <F title="Usage">
              <select value={r.usageKind} onChange={(e) => set(i, 'usageKind', e.target.value)} style={full}>
                {Object.entries(USAGE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </F>
            <F title={r.usageKind === 'recharge' ? 'Min (1d6)' : 'Times'}>
              <NumInput allowEmpty min={1} max={r.usageKind === 'recharge' ? 6 : 99} value={r.usageValue}
                disabled={r.usageKind !== 'recharge' && r.usageKind !== 'perDay'}
                onChange={(v) => set(i, 'usageValue', v)} style={full} />
            </F>
            <F title="To hit">
              <NumInput allowEmpty min={-10} max={30} value={r.attackBonus} onChange={(v) => set(i, 'attackBonus', v)} style={full} />
            </F>
            <F title="Damage (dice type, …)">
              <input value={r.damageText} placeholder="1d6+2 slashing" onChange={(e) => set(i, 'damageText', e.target.value)} style={full} />
            </F>
            <button type="button" className="btn btn-ghost" aria-label={`Remove ${r.name || 'feature'}`}
              style={{ alignSelf: 'end', padding: '6px 10px' }} onClick={() => remove(i)}>✕</button>
          </div>
          <textarea value={r.desc} rows={3} placeholder="Description" onChange={(e) => set(i, 'desc', e.target.value)}
            style={{ ...full, resize: 'vertical' }} />
        </div>
      ))}
    </div>
  );
}

export default function MonsterForm({ initial, onSave, onCancel, errors = [], title = 'New Monster' }) {
  const [form, setForm] = useState(initial);
  const f = (key, val) => setForm((cur) => ({ ...cur, [key]: val }));
  const sub = (group, key, val) => setForm((cur) => ({ ...cur, [group]: { ...cur[group], [key]: val } }));
  // A record without a CR (inbox file, share code) shows "—" rather than a fake 0, so choosing 0 still fires.
  const setCr = (value) => setForm((cur) => (value === ''
    ? { ...cur, cr: null }
    : { ...cur, cr: Number(value), xp: XP_BY_CR[Number(value)] ?? cur.xp }));
  const types = CREATURE_TYPES.includes(form.creatureType) || !form.creatureType ? CREATURE_TYPES : [form.creatureType, ...CREATURE_TYPES];
  const sizes = MONSTER_SIZES.includes(form.size) || !form.size ? MONSTER_SIZES : [form.size, ...MONSTER_SIZES];

  return (
    <form className="card" data-testid="monster-form" style={{ marginBottom: '20px', padding: '18px' }}
      onSubmit={(e) => { e.preventDefault(); onSave(form); }}>
      <h3 style={{ fontFamily: 'Cinzel, serif', color: 'var(--gold)', marginTop: 0 }}>{title}</h3>

      <div style={grid('minmax(0, 3fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)')}>
        <F title="Name"><input value={form.name} onChange={(e) => f('name', e.target.value)} style={full} /></F>
        <F title="Edition">
          <select value={form.edition} onChange={(e) => f('edition', e.target.value)} style={full}>
            <option value="">Both</option><option value="2014">2014</option><option value="2024">2024</option>
          </select>
        </F>
        <F title="Size">
          <select value={form.size} onChange={(e) => f('size', e.target.value)} style={full}>
            {sizes.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </F>
        <F title="Type">
          <select value={form.creatureType} onChange={(e) => f('creatureType', e.target.value)} style={full}>
            {types.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </F>
      </div>
      <div style={grid('minmax(0, 1fr) minmax(0, 2fr)')}>
        <F title="Subtype"><input value={form.subtype} onChange={(e) => f('subtype', e.target.value)} style={full} /></F>
        <F title="Alignment"><input value={form.alignment} onChange={(e) => f('alignment', e.target.value)} style={full} /></F>
      </div>

      <div style={grid('minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr)')}>
        <F title="AC"><NumInput min={0} max={30} value={form.ac} onChange={(v) => f('ac', v)} style={full} /></F>
        <F title="AC note"><input value={form.acNote} placeholder="natural armor" onChange={(e) => f('acNote', e.target.value)} style={full} /></F>
        <F title="HP"><NumInput min={0} max={9999} value={form.hp} onChange={(v) => f('hp', v)} style={full} /></F>
        <F title="Hit dice"><input value={form.hpFormula} placeholder="4d8+4" onChange={(e) => f('hpFormula', e.target.value)} style={full} /></F>
        <F title="Initiative">
          <NumInput allowEmpty min={-10} max={30} value={form.initiative} placeholder="DEX" onChange={(v) => f('initiative', v)} style={full} />
        </F>
      </div>

      <div style={sectionTitle}>Speed (ft.)</div>
      <div style={grid('repeat(6, minmax(0, 1fr))')}>
        {['walk', 'fly', 'swim', 'climb', 'burrow'].map((k) => (
          <F key={k} title={k}><NumInput min={0} max={999} value={form.speed[k]} onChange={(v) => sub('speed', k, v)} style={full} /></F>
        ))}
        <F title="Hover">
          <input type="checkbox" checked={!!form.speed.hover} onChange={(e) => sub('speed', 'hover', e.target.checked)} />
        </F>
      </div>

      <div style={sectionTitle}>Abilities</div>
      <div style={grid('repeat(6, minmax(0, 1fr))')}>
        {ABILITY_KEYS.map((k) => (
          <F key={k} title={k.toUpperCase()}><NumInput min={1} max={30} value={form.abilities[k]} onChange={(v) => sub('abilities', k, v)} style={full} /></F>
        ))}
      </div>

      <div style={grid('minmax(0, 1fr) minmax(0, 1fr)')}>
        <F title="Saving throws"><input value={form.savesText} placeholder="Dex +4, Wis +2" onChange={(e) => f('savesText', e.target.value)} style={full} /></F>
        <F title="Skills"><input value={form.skillsText} placeholder="Perception +4, Stealth +6" onChange={(e) => f('skillsText', e.target.value)} style={full} /></F>
      </div>
      <div style={grid('repeat(4, minmax(0, 1fr))')}>
        <F title="Vulnerabilities"><input value={form.vulnerabilitiesText} onChange={(e) => f('vulnerabilitiesText', e.target.value)} style={full} /></F>
        <F title="Resistances"><input value={form.resistancesText} onChange={(e) => f('resistancesText', e.target.value)} style={full} /></F>
        <F title="Immunities"><input value={form.immunitiesText} onChange={(e) => f('immunitiesText', e.target.value)} style={full} /></F>
        <F title="Condition immunities"><input value={form.conditionImmunitiesText} onChange={(e) => f('conditionImmunitiesText', e.target.value)} style={full} /></F>
      </div>

      <div style={sectionTitle}>Senses (ft.) and languages</div>
      <div style={grid('repeat(5, minmax(0, 1fr))')}>
        {['darkvision', 'blindsight', 'tremorsense', 'truesight'].map((k) => (
          <F key={k} title={k}><NumInput min={0} max={9999} value={form.senses[k]} onChange={(v) => sub('senses', k, v)} style={full} /></F>
        ))}
        <F title="Passive Perception"><NumInput min={0} max={50} value={form.passivePerception} onChange={(v) => f('passivePerception', v)} style={full} /></F>
      </div>
      <div style={grid('minmax(0, 1fr)')}>
        <F title="Languages"><input value={form.languages} onChange={(e) => f('languages', e.target.value)} style={full} /></F>
      </div>

      <div style={grid('repeat(4, minmax(0, 1fr))')}>
        <F title="Challenge rating">
          <select value={form.cr ?? ''} onChange={(e) => setCr(e.target.value)} style={full}>
            <option value="">—</option>
            {CR_VALUES.map((c) => <option key={c} value={c}>{crLabel(c)}</option>)}
          </select>
        </F>
        <F title="XP"><NumInput min={0} max={999999} value={form.xp} onChange={(v) => f('xp', v)} style={full} /></F>
        <F title="XP in lair"><NumInput allowEmpty min={0} max={999999} value={form.xpInLair} onChange={(v) => f('xpInLair', v)} style={full} /></F>
        <F title="Legendary actions / round"><NumInput allowEmpty min={1} max={9} value={form.legendaryUses} onChange={(v) => f('legendaryUses', v)} style={full} /></F>
      </div>

      {FEATURE_SECTIONS.map(([key, t]) => (
        <FeatureRows key={key} title={t} rows={form[key]} onChange={(rows) => f(key, rows)} />
      ))}

      <div style={grid('minmax(0, 1fr)')}>
        <F title="Gear"><input value={form.gear} onChange={(e) => f('gear', e.target.value)} style={full} /></F>
        <F title="Description / lore">
          <textarea value={form.description} rows={3} onChange={(e) => f('description', e.target.value)} style={{ ...full, resize: 'vertical' }} />
        </F>
      </div>

      {errors.length > 0 && (
        <div data-testid="monster-form-errors" style={{ color: '#f87171', fontSize: '13px', marginBottom: '10px' }}>
          {errors.map((e) => <div key={e}>{e}</div>)}
        </div>
      )}
      <div style={{ display: 'flex', gap: '8px' }}>
        <button type="submit" className="btn btn-primary">Save monster</button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
