import {
  ABILITY_KEYS, crLabel, formatAbility, formatInitiative, formatModifier, usageLabel, SRD_ATTRIBUTION,
  LOCAL_MM_SOURCE, LOCAL_MM_TITLE,
} from '../utils/monsters';

// Read-only monster stat block. No roll buttons (the combat menu comes later).
// Every component here is module scope (critical bug #1) and grids use minmax(0, 1fr).

const SOURCE_STYLES = {
  'SRD 5.1': { color: 'var(--gold)', border: 'var(--gold-dim, #8a6d1a)', background: 'var(--surface)' },
  'SRD 5.2': { color: 'var(--gold)', border: 'var(--gold-dim, #8a6d1a)', background: 'var(--surface)' },
  Homebrew: { color: '#a335ee', border: '#6a3a8a', background: '#2a1a3a' },
  [LOCAL_MM_SOURCE]: { color: '#5fd0b0', border: '#2f6f5e', background: '#12302a' },
};

export function sourceBadgeTitle(m) {
  if (m?.source === 'SRD 5.1') return SRD_ATTRIBUTION['2014'];
  if (m?.source === 'SRD 5.2') return SRD_ATTRIBUTION['2024'];
  if (m?.source === 'Homebrew') return 'Homebrew — made on this computer or imported from a share code.';
  if (m?.source === LOCAL_MM_SOURCE) return LOCAL_MM_TITLE;
  return m?.source || '';
}

export function SourceBadge({ monster, style }) {
  const s = SOURCE_STYLES[monster?.source] || SOURCE_STYLES.Homebrew;
  return (
    <span className="badge" title={sourceBadgeTitle(monster)}
      style={{ fontSize: '10px', padding: '1px 7px', whiteSpace: 'nowrap', border: `1px solid ${s.border}`, color: s.color, background: s.background, ...style }}>
      {monster?.source || 'Homebrew'}
    </span>
  );
}

const titleWords = (s) => String(s).split(' ').map((w) => (['of', 'and', 'or'].includes(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
const capFirst = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
const xpText = (n) => Number(n).toLocaleString('en-US');

function speedText(speed = {}) {
  const parts = [`${speed.walk || 0} ft.`];
  for (const k of ['burrow', 'climb', 'fly', 'swim']) {
    if (speed[k]) parts.push(`${k} ${speed[k]} ft.${k === 'fly' && speed.hover ? ' (hover)' : ''}`);
  }
  return parts.join(', ');
}

function sensesText(m) {
  const parts = [];
  if (m.sensesText) parts.push(m.sensesText);
  else for (const k of ['blindsight', 'darkvision', 'tremorsense', 'truesight']) if (m.senses?.[k]) parts.push(`${k} ${m.senses[k]} ft.`);
  if (m.passivePerception !== null && m.passivePerception !== undefined) parts.push(`passive Perception ${m.passivePerception}`);
  return parts.join(', ') || '—';
}

const bonusList = (obj, label) => Object.entries(obj || {}).map(([k, v]) => `${label(k)} ${formatModifier(v)}`).join(', ');

function challengeText(m) {
  const bits = [];
  if (m.xp !== null && m.xp !== undefined) {
    bits.push(`${xpText(m.xp)} XP${m.xpInLair ? `, or ${xpText(m.xpInLair)} XP in lair` : ''}`);
  }
  if (m.pb) bits.push(`PB ${formatModifier(m.pb)}`);
  return `${crLabel(m.cr)}${bits.length ? ` (${bits.join('; ')})` : ''}`;
}

const rule = <div style={{ height: '2px', background: 'var(--gold-dim, #8a6d1a)', opacity: 0.6, margin: '8px 0' }} />;

function Line({ label, children }) {
  return (
    <div style={{ fontSize: '13px', lineHeight: 1.5, minWidth: 0 }}>
      <strong style={{ color: 'var(--gold)' }}>{label}</strong> {children}
    </div>
  );
}

function FeatureList({ title, features, intro }) {
  if (!features?.length) return null;
  return (
    <div style={{ marginTop: '10px', minWidth: 0 }}>
      {title && (
        <div style={{ fontFamily: 'Cinzel, serif', fontSize: '14px', color: 'var(--gold)', borderBottom: '1px solid var(--border)', marginBottom: '6px', paddingBottom: '2px' }}>
          {title}
        </div>
      )}
      {intro && <p style={{ fontSize: '13px', margin: '0 0 6px', whiteSpace: 'pre-wrap' }}>{intro}</p>}
      {features.map((f, i) => {
        const usage = usageLabel(f.usage);
        return (
          <p key={`${f.name}-${i}`} style={{ fontSize: '13px', margin: '0 0 6px', whiteSpace: 'pre-wrap', lineHeight: 1.5, minWidth: 0 }}>
            <strong><em>{f.name}{usage ? ` (${usage})` : ''}.</em></strong> {f.desc}
          </p>
        );
      })}
    </div>
  );
}

export default function MonsterStatBlock({ monster: m }) {
  if (!m) return null;
  const typeLine = [m.size, m.creatureType ? `${m.creatureType}${m.subtype ? ` (${m.subtype})` : ''}` : ''].filter(Boolean).join(' ');
  const legendaryIntro = m.legendaryUses
    ? `The ${m.name.toLowerCase()} can take ${m.legendaryUses} legendary actions, choosing from the options below. Only one legendary action option can be used at a time and only at the end of another creature's turn. The ${m.name.toLowerCase()} regains spent legendary actions at the start of its turn.`
    : '';
  const dmgLines = [
    ['Damage Vulnerabilities', m.vulnerabilities],
    ['Damage Resistances', m.resistances],
    ['Damage Immunities', m.immunities],
    ['Condition Immunities', m.conditionImmunities],
  ].filter(([, list]) => list?.length);

  return (
    <div data-testid="monster-stat-block" style={{ minWidth: 0, overflowWrap: 'break-word' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontFamily: 'Cinzel, serif', fontSize: '20px', color: 'var(--gold)', fontWeight: 700 }}>{m.name}</div>
          <div style={{ fontSize: '13px', fontStyle: 'italic', color: 'var(--text-dim)' }}>
            {capFirst(typeLine)}{m.alignment ? `, ${m.alignment}` : ''}
          </div>
        </div>
        <SourceBadge monster={m} />
      </div>
      {m.parseWarnings?.length > 0 && (
        <div data-testid="monster-parse-warnings" style={{ margin: '8px 0', padding: '8px 10px', borderRadius: '6px', border: '1px solid #8a6d1a', background: 'rgba(200, 168, 78, 0.08)', fontSize: '12px' }}>
          <strong style={{ color: 'var(--gold)' }}>Check:</strong> the import flagged {m.parseWarnings.length === 1 ? 'one thing' : `${m.parseWarnings.length} things`} to compare with your book{m.page ? ` (page ${m.page})` : ''}.
          <ul style={{ margin: '4px 0 0', paddingLeft: '18px' }}>
            {m.parseWarnings.map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        </div>
      )}
      {rule}
      <Line label="Armor Class">{m.ac ?? '—'}{m.acNote ? ` (${m.acNote})` : ''}</Line>
      <Line label="Hit Points">{m.hp ?? '—'}{m.hpFormula ? ` (${m.hpFormula})` : ''}</Line>
      <Line label="Speed">{speedText(m.speed)}</Line>
      <Line label="Initiative">{formatInitiative(m)}</Line>
      {rule}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: '4px', textAlign: 'center' }}>
        {ABILITY_KEYS.map((k) => (
          <div key={k} style={{ minWidth: 0 }}>
            <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--gold)' }}>{k.toUpperCase()}</div>
            <div style={{ fontSize: '13px' }}>{formatAbility(m.abilities?.[k] ?? 10)}</div>
          </div>
        ))}
      </div>
      {rule}
      {Object.keys(m.saves || {}).length > 0 && <Line label="Saving Throws">{bonusList(m.saves, capFirst)}</Line>}
      {Object.keys(m.skills || {}).length > 0 && <Line label="Skills">{bonusList(m.skills, titleWords)}</Line>}
      {dmgLines.map(([label, list]) => <Line key={label} label={label}>{list.join(', ')}</Line>)}
      <Line label="Senses">{sensesText(m)}</Line>
      <Line label="Languages">{m.languages || '—'}</Line>
      <Line label="Challenge">{challengeText(m)}</Line>
      {rule}
      <FeatureList title="Traits" features={m.traits} />
      <FeatureList title="Actions" features={m.actions} />
      <FeatureList title="Bonus Actions" features={m.bonusActions} />
      <FeatureList title="Reactions" features={m.reactions} />
      <FeatureList title="Legendary Actions" features={m.legendaryActions} intro={legendaryIntro} />
      {m.forms?.length > 0 && <div style={{ marginTop: '8px' }}><Line label="Forms">{m.forms.join(', ')}</Line></div>}
      {m.gear && <Line label="Gear">{m.gear}</Line>}
      {m.description && (
        <p style={{ fontSize: '12px', color: 'var(--text-dim)', marginTop: '10px', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{m.description}</p>
      )}
    </div>
  );
}
