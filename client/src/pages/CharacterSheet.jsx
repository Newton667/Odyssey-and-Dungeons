import { createContext, useContext, useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { useDice } from '../context/DiceContext';
import { useCharacter } from '../hooks/useCharacterSync';
import NumInput from '../components/NumInput';
import DebouncedTextarea from '../components/DebouncedTextarea';
import Tip from '../components/Tip';
import { ABILITIES, ABBR, SKILLS_WITH_ABILITY, HIT_DICE, RARITY_COLORS, RARITY_ORDER, FEATS, FEAT_HP_PER_LEVEL, FEAT_ABILITY_BONUSES, FIGHTING_STYLES, FIGHTING_STYLE_CLASSES, WEAPON_MASTERIES, WEAPON_MASTERY_MAP, WEAPON_MASTERY_CLASSES, MULTICLASS_REQS, MULTICLASS_PROFICIENCIES, CANTRIPS_KNOWN, SPELLS_KNOWN, SPELL_WEAPON_RIDERS } from '../utils/dndConstants';
import { CLASS_LEVELS, CLASSES, NATURAL_WEAPONS, getSpellSlots, getExtraAttacks, getMulticlassSpellSlots, getClassLevels, getSubclassLevel, RACE_DEFENSES, getClassDefenses, spellcastingAbilityFor } from '../utils/classData';
import { getCharClasses, getTotalLevel, isMulticlass, formatClasses, getHitDicePools, formatHitDice, getMulticlassExtraAttacks, getSpellcastingClasses, syncPrimaryFromClasses } from '../utils/multiclass';
import { featureDescription } from '../utils/featureDescriptions';
import { computeFeatureUses, baseFeatureName } from '../utils/featureUses';
import { featureRoll } from '../utils/featureRolls';
import { getLevelChoices, asiChoiceEffect, migrateSingleClassChoices, relocateOrphanedChoices, dropChampionStyle, CHAMPION_STYLE_PREFIX, METAMAGIC_OPTIONS, ELDRITCH_INVOCATIONS, PACT_BOONS, MANEUVERS, TOTEM_SPIRITS, getHunterOptions, getLandOptions, FAVORED_ENEMIES, FAVORED_TERRAINS } from '../utils/levelChoices';
import { getSubclasses, getSubclassDesc, subclassEdition, getSubclassFeatures, listSubclassFeatures, isSubclassPlaceholder, subclassHpDelta, thirdCasterSpellInfo, thirdCasterSchoolStatus } from '../utils/subclassData';
import { modVal, modStr, xpForLevel, rarityColor, rarityBg, hpColor, weaponDamageDice, weaponDamageFormula, weaponRangeText, cantripDamage, hitDiceAfterLongRest, unarmoredBaseAC, martialArtsDie, normalizeFeatNames } from '../utils/dndHelpers';
import { parseDiceFormula } from '../utils/diceFormula';
import { allowedSpellClasses, spellMatchesClasses, extraSpellNames, getAlwaysPreparedSpells, resolveSheetSpells, spellLimitCounts, circleLand } from '../utils/spellAccess';
import { subclassPickPatch, buildSubclassPanel } from '../utils/subclassPanel';
import { queryLocalEquipment, queryLocalSpells, getLocalEquipmentByName, getAllLocalSpells } from '../data/localDataService';
import { readHomebrew, matchesEquipCategory, defaultAmmoCount } from '../utils/homebrew';
import { featEffectTotals, jackOfAllTradesBonus, initiativeModifier } from '../utils/campaign';
import { encounterApi, getPlayerName, postCampaignRoll } from '../utils/campaignApi';
import { useCampaignShare } from '../hooks/useCampaignShare';
import CampaignTurnBar from '../components/CampaignTurnBar';

const SKILLS = SKILLS_WITH_ABILITY;

// Default widget layout — each widget has id, col (left/right), order, and optional width
const DEFAULT_LAYOUT = [
  { id: 'combat-stats', col: 'left', order: 0 },
  { id: 'saving-throws', col: 'left', order: 1 },
  { id: 'skills', col: 'left', order: 2 },
  { id: 'senses', col: 'left', order: 3 },
  { id: 'proficiencies', col: 'left', order: 4 },
  { id: 'conditions', col: 'left', order: 5 },
  { id: 'defenses', col: 'left', order: 6 },
  { id: 'carrying', col: 'left', order: 7 },
  { id: 'attunement', col: 'left', order: 8 },
  { id: 'currency', col: 'left', order: 9 },
  { id: 'xp-bar', col: 'right', order: 0 },
  { id: 'hp-section', col: 'right', order: 1 },
  { id: 'tabs-section', col: 'right', order: 2 },
];

function getLayout(charId) {
  try {
    const saved = localStorage.getItem(`ond-layout-${charId}`);
    if (!saved) return DEFAULT_LAYOUT;
    const parsed = JSON.parse(saved);
    // Ensure all widgets exist
    const ids = new Set(parsed.map(w => w.id));
    for (const def of DEFAULT_LAYOUT) {
      if (!ids.has(def.id)) parsed.push({ ...def });
    }
    return parsed;
  } catch { return DEFAULT_LAYOUT; }
}
// A sheet opened from a campaign (someone else's character) has an id starting with `shared-`.
// Nothing about it is remembered on this device.
const isSharedId = (charId) => String(charId || '').startsWith('shared-');
function saveLayout(charId, layout) {
  if (isSharedId(charId)) return;
  localStorage.setItem(`ond-layout-${charId}`, JSON.stringify(layout));
}

function getSidebarWidth(charId) {
  try {
    const saved = localStorage.getItem(`ond-sidebar-${charId}`);
    return saved ? parseInt(saved) : 340;
  } catch { return 340; }
}
function saveSidebarWidth(charId, w) {
  if (isSharedId(charId)) return;
  localStorage.setItem(`ond-sidebar-${charId}`, String(w));
}
function getColumnCount(charId) {
  try {
    const saved = localStorage.getItem(`ond-columns-${charId}`);
    return saved ? parseInt(saved) : 2;
  } catch { return 2; }
}
function saveColumnCount(charId, count) {
  if (isSharedId(charId)) return;
  localStorage.setItem(`ond-columns-${charId}`, String(count));
}

// ─── Sheet row/button components ──────────────────────
// Module scope on purpose. These used to be defined inside CharacterSheet's render, so
// every re-render made a new component type and React remounted them — an open upcast
// <select> snapped shut and keyboard focus fell back to <body>. They read the sheet's
// per-render values from SheetCtx instead of closing over them.
const SheetCtx = createContext(null);

function RollBtn({ label, formula, children, style: extraStyle, type = 'attack', onRoll, rerollLow = false }) {
  const { rollResults, hasAttackDisadvantage, hasAttackAdvantage, doDisadvantage, doAdvantage, doRollWithResult, diceRolling, setRollMenu } = useContext(SheetCtx);
  const result = rollResults[label];
  const isAttack = type === 'attack' || formula.includes('d20');
  const isDamage = type === 'damage' || !formula.includes('d20');
  // Auto-apply condition effects to attack rolls
  const conditionRoll = isAttack && hasAttackDisadvantage && !hasAttackAdvantage
    ? () => doDisadvantage(label, formula)
    : isAttack && hasAttackAdvantage && !hasAttackDisadvantage
    ? () => doAdvantage(label, formula)
    : () => doRollWithResult(label, formula, { rerollLow });

  return (
    <button
      // One roll at a time — a click mid-flight would be swallowed by
      // rollDice3D's guard and leave the previous number showing.
      disabled={diceRolling}
      onClick={(e) => { e.stopPropagation(); conditionRoll(); if (onRoll) onRoll(); }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setRollMenu({ x: e.clientX, y: e.clientY, label, formula, type: isAttack ? 'attack' : 'damage' });
      }}
      title={`Roll ${formula} · Right-click for options`}
      className="cc-skill"
      style={{
        background: result ? 'var(--accent)' : 'var(--surface)',
        border: `1px solid ${result ? 'var(--gold)' : 'var(--border)'}`,
        borderRadius: '6px',
        opacity: diceRolling ? 0.5 : 1,
        color: 'var(--gold)', cursor: diceRolling ? 'default' : 'pointer', fontSize: '12px', padding: '4px 12px',
        fontFamily: 'Cinzel, serif', display: 'inline-flex', alignItems: 'center', gap: '6px',
        transition: 'all 0.15s', fontWeight: 600, minWidth: '48px', justifyContent: 'center',
        ...extraStyle,
      }}>
      {children || formula}
      {result && (
        <>
          <span style={{ fontSize: '14px', fontWeight: 800, color: result.tag === 'CRIT' ? '#ff4444' : 'var(--gold)', marginLeft: '4px' }}>{result.total}</span>
          {result.tag && <span style={{ fontSize: '8px', opacity: 0.7, letterSpacing: '0.5px' }}>{result.tag}</span>}
        </>
      )}
    </button>
  );
}

function ProfDot({ filled, expert }) {
  return (
    <span style={{
      width: '10px', height: '10px', borderRadius: '50%', flexShrink: 0,
      background: expert ? 'var(--gold)' : filled ? 'var(--green-light)' : 'transparent',
      border: `2px solid ${expert ? 'var(--gold)' : filled ? 'var(--green-light)' : 'var(--border)'}`,
    }} />
  );
}

function SkillRow({ skill }) {
  const { scores, char, skillProfBonus, rollResults, hasStealthDisadvantage, hasAbilityDisadvantage, doDisadvantage, doRollWithResult, setRollMenu } = useContext(SheetCtx);
  const baseScore = scores[skill.ability] ?? 10;
  const baseMod = modVal(baseScore);
  const prof = char.skillProficiencies?.includes(skill.name);
  const expert = char.skillExpertise?.includes(skill.name);
  const bonus = baseMod + skillProfBonus(skill.name);
  const bonusStr = bonus >= 0 ? `+${bonus}` : `${bonus}`;
  const formula = `1d20${bonus >= 0 ? '+' : ''}${bonus}`;
  const result = rollResults[skill.name];
  // Conditions and armor affect ability checks
  const armorStealthDis = skill.name === 'Stealth' && hasStealthDisadvantage;
  const condDis = hasAbilityDisadvantage || armorStealthDis;
  const rollFn = condDis ? () => doDisadvantage(skill.name, formula) : () => doRollWithResult(skill.name, formula);
  return (
    <div
      className="cc-skill"
      onClick={rollFn}
      onContextMenu={(e) => {
        e.preventDefault();
        setRollMenu({ x: e.clientX, y: e.clientY, label: skill.name, formula, type: 'attack' });
      }}
      style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 8px', fontSize: '13px', cursor: 'pointer', borderRadius: '4px' }}>
      <ProfDot filled={prof} expert={expert} />
      <span style={{ width: '30px', color: 'var(--text-dim)', fontSize: '12px' }}>{ABBR[skill.ability]}</span>
      <span style={{ flex: 1 }}>{skill.name}{condDis && <span style={{ fontSize: '9px', color: '#f87171', marginLeft: '4px' }}>DIS</span>}</span>
      <span style={{ fontWeight: 700, color: 'var(--gold)', minWidth: '28px', textAlign: 'right' }}>{bonusStr}</span>
      {result && (
        <span style={{ fontWeight: 800, fontSize: '14px', color: 'var(--gold)', minWidth: '36px', textAlign: 'center', background: 'var(--accent)', borderRadius: '4px', padding: '1px 6px', border: '1px solid var(--gold-dim)' }}>
          {result.total}
          {result.tag && <span style={{ fontSize: '7px', marginLeft: '2px', opacity: 0.7 }}>{result.tag}</span>}
        </span>
      )}
    </div>
  );
}

function SaveRow({ ab }) {
  const { scores, char, profBonus, rollResults, activeConditions, CONDITION_EFFECTS, doDisadvantage, doRollWithResult, logRoll, setRollMenu } = useContext(SheetCtx);
  const baseScore = scores[ab] ?? 10;
  const baseMod = modVal(baseScore);
  const prof = char.savingThrowProficiencies?.includes(ab);
  const bonus = baseMod + (prof ? profBonus : 0);
  const bonusStr = bonus >= 0 ? `+${bonus}` : `${bonus}`;
  const formula = `1d20${bonus >= 0 ? '+' : ''}${bonus}`;
  const label = `${ab.charAt(0).toUpperCase() + ab.slice(1)} Save`;
  const result = rollResults[label];
  // Conditions: auto-fail STR/DEX saves, disadvantage on DEX saves
  const autoFail = activeConditions.some(c => CONDITION_EFFECTS[c]?.autoFail?.includes(ab));
  const dexDis = ab === 'dexterity' && activeConditions.some(c => CONDITION_EFFECTS[c]?.dexSaves === 'disadvantage');
  const rollFn = autoFail ? null : dexDis ? () => doDisadvantage(label, formula) : () => doRollWithResult(label, formula);
  return (
    <div
      className="cc-skill"
      onClick={() => { if (autoFail) { logRoll(label, 'Auto-fail', 0, 'FAIL'); } else rollFn(); }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (!autoFail) setRollMenu({ x: e.clientX, y: e.clientY, label, formula, type: 'attack' });
      }}
      style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 8px', fontSize: '13px', cursor: 'pointer', borderRadius: '4px', opacity: autoFail ? 0.5 : 1 }}>
      <ProfDot filled={prof} />
      <span style={{ flex: 1, textTransform: 'capitalize' }}>{ab}{autoFail && <span style={{ fontSize: '9px', color: '#f87171', marginLeft: '4px' }}>AUTO-FAIL</span>}{dexDis && <span style={{ fontSize: '9px', color: '#f87171', marginLeft: '4px' }}>DIS</span>}</span>
      <span style={{ fontWeight: 700, color: autoFail ? '#f87171' : 'var(--gold)' }}>{autoFail ? 'Fail' : bonusStr}</span>
      {result && (
        <span style={{ fontWeight: 800, fontSize: '14px', color: 'var(--gold)', background: 'var(--accent)', borderRadius: '4px', padding: '1px 6px', border: '1px solid var(--gold-dim)' }}>
          {result.total}
          {result.tag && <span style={{ fontSize: '7px', marginLeft: '2px', opacity: 0.7 }}>{result.tag}</span>}
        </span>
      )}
    </div>
  );
}

function SpellCard({ spell, onClick }) {
  const { char, upcastLevels, getUpcastDamage, spellSlotData, pactData, usedSlots, updateField, updateChar, setUpcast } = useContext(SheetCtx);
  const isRacial = spell.source === 'race';
  const canUpcast = spell.level > 0 && spell.damage && spell.scaling;
  const castLevel = upcastLevels[spell.name] || spell.level;
  const effectiveDamage = canUpcast ? getUpcastDamage(spell, castLevel) : cantripDamage(spell, char.level || 1);
  const maxSlot = Math.max(spellSlotData ? spellSlotData.reduce((max, total, i) => total > 0 ? i + 1 : max, 0) : 0, pactData ? pactData.level : 0) || 9;
  return (
    <div onClick={() => onClick(spell)}
      className="cc-skill"
      style={{
        display: 'flex', alignItems: 'center', gap: '10px',
        padding: '8px 10px', borderRadius: '6px', cursor: 'pointer',
        background: 'var(--input-bg)', border: `1px solid ${castLevel > spell.level ? '#2a6a2a' : 'var(--border)'}`,
      }}>
      {/* Unprepare button — not for subclass spells, which are always prepared */}
      {!isRacial && !spell._alwaysPrepared && (
        <button onClick={(e) => {
          e.stopPropagation();
          const current = char.preparedSpells || [];
          updateField('preparedSpells', current.filter(n => n !== spell.name));
        }}
          title="Unprepare spell"
          style={{ width: '18px', height: '18px', borderRadius: '4px', background: 'var(--gold)', border: 'none', color: 'var(--bg-dark)', fontSize: '11px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, padding: 0 }}>✓</button>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: '13px', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '6px' }}>
          {spell.name}
          {spell._alwaysPrepared && (
            <span title={`Always prepared — ${spell._alwaysPrepared}`} style={{ fontSize: '9px', padding: '1px 5px', borderRadius: '3px', background: 'rgba(201, 162, 39, 0.12)', border: '1px solid var(--gold-dim)', color: 'var(--gold)', fontWeight: 600, whiteSpace: 'nowrap' }}>
              {spell._alwaysPrepared}
            </span>
          )}
          {canUpcast && (
            <select value={castLevel} onClick={e => e.stopPropagation()} onChange={e => { e.stopPropagation(); setUpcast(spell.name, parseInt(e.target.value)); }}
              style={{ padding: '1px 4px', fontSize: '10px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '4px', color: castLevel > spell.level ? '#4ade80' : 'var(--text-dim)', cursor: 'pointer', fontWeight: 600 }}>
              {Array.from({ length: maxSlot - spell.level + 1 }, (_, i) => spell.level + i).map(lvl => (
                <option key={lvl} value={lvl}>{lvl === spell.level ? `Lv${lvl}` : `Lv${lvl} ↑`}</option>
              ))}
            </select>
          )}
        </div>
        <div style={{ fontSize: '12px', color: 'var(--text-dim)', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          <span>{spell.school}</span>
          {spell.concentration && <span style={{ color: 'var(--gold)' }}>C</span>}
          {spell.ritual && <span style={{ color: 'var(--gold)' }}>R</span>}
          {isRacial && <span style={{ color: '#b07ee0' }}>Racial</span>}
          {spell.damageType && <span>{spell.damageType}</span>}
          {canUpcast && castLevel > spell.level && <span style={{ color: '#4ade80' }}>→ Lv{castLevel}</span>}
        </div>
      </div>
      {(() => {
        const rider = SPELL_WEAPON_RIDERS[spell.name];
        if (rider) {
          const isActive = (char.activeBuffs || []).includes(spell.name);
          // Activation costs a slot; block it when none is available (deactivation is always allowed)
          const stdAvail = spellSlotData && spellSlotData[castLevel - 1] > 0 && (usedSlots[String(castLevel)] || 0) < spellSlotData[castLevel - 1];
          const pactAvail = pactData && castLevel <= pactData.level && (usedSlots['pact'] || 0) < pactData.slots;
          const canActivate = stdAvail || pactAvail;
          const disabled = !isActive && !canActivate;
          return (
            <button disabled={disabled} onClick={(e) => {
              e.stopPropagation();
              updateChar(prev => {
                const cur = prev.activeBuffs || [];
                if (cur.includes(spell.name)) return { ...prev, activeBuffs: cur.filter(n => n !== spell.name) };
                // Activate = cast: spend a slot of the (upcast) level; refuse if none available
                const us = prev.usedSpellSlots || {};
                const stdTotal = spellSlotData ? (spellSlotData[castLevel - 1] || 0) : 0;
                if (stdTotal > 0 && (us[String(castLevel)] || 0) < stdTotal)
                  return { ...prev, usedSpellSlots: { ...us, [String(castLevel)]: (us[String(castLevel)] || 0) + 1 }, activeBuffs: [...cur, spell.name] };
                if (pactData && castLevel <= pactData.level && (us['pact'] || 0) < pactData.slots)
                  return { ...prev, usedSpellSlots: { ...us, pact: (us['pact'] || 0) + 1 }, activeBuffs: [...cur, spell.name] };
                return prev; // no slot available — can't activate
              });
            }}
              title={isActive ? 'Deactivate' : (canActivate ? `Activate (spends a slot) — adds ${rider.die} ${rider.type} to your weapon attacks` : 'No spell slot available to cast this')}
              style={{ fontSize: '11px', padding: '3px 10px', borderRadius: '6px', fontWeight: 700, fontFamily: 'Cinzel, serif', flexShrink: 0, cursor: disabled ? 'not-allowed' : 'pointer', background: isActive ? 'rgba(176,126,224,0.25)' : 'var(--surface)', border: `1px solid ${isActive ? '#b07ee0' : 'var(--border)'}`, color: isActive ? '#d8b4f0' : 'var(--text-dim)', opacity: disabled ? 0.5 : 1 }}>
              {isActive ? '◉ Active' : 'Activate'}
            </button>
          );
        }
        if (spell.level >= 1) {
          const standardAvail = spellSlotData && spellSlotData[castLevel - 1] > 0 && (usedSlots[String(castLevel)] || 0) < spellSlotData[castLevel - 1];
          const pactAvail = pactData && castLevel <= pactData.level && (usedSlots['pact'] || 0) < pactData.slots;
          const canCast = standardAvail || pactAvail;
          return (
            <button onClick={(e) => {
              e.stopPropagation();
              if (standardAvail) updateField('usedSpellSlots', { ...usedSlots, [String(castLevel)]: (usedSlots[String(castLevel)] || 0) + 1 });
              else if (pactAvail) updateField('usedSpellSlots', { ...usedSlots, pact: (usedSlots['pact'] || 0) + 1 });
            }}
              disabled={!canCast}
              title={canCast ? `Cast — spends a level ${castLevel} slot` : 'No spell slot available at this level'}
              style={{ fontSize: '11px', padding: '3px 10px', borderRadius: '6px', fontWeight: 700, fontFamily: 'Cinzel, serif', flexShrink: 0, cursor: canCast ? 'pointer' : 'not-allowed', background: canCast ? 'var(--accent)' : 'var(--surface)', border: `1px solid ${canCast ? 'var(--gold-dim)' : 'var(--border)'}`, color: canCast ? 'var(--gold)' : 'var(--text-dim)', opacity: canCast ? 1 : 0.5 }}>
              Cast
            </button>
          );
        }
        return null;
      })()}
      {effectiveDamage && (
        <RollBtn label={`${spell.name} Damage${castLevel > spell.level ? ` (Lv${castLevel})` : ''}`} formula={effectiveDamage} type="damage">
          {effectiveDamage}
        </RollBtn>
      )}
      <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>{spell.castingTime}</span>
    </div>
  );
}

// `shared` (from pages/SharedSheet.jsx) = another player's character, shown read-only:
// { char, viewId, backTo, playerName, updatedAt }. The sheet renders exactly as usual, but
// useCharacter hands back no-op mutators, so nothing the viewer clicks changes or stores anything.
export default function CharacterSheet({ shared = null }) {
  const { id: routeId } = useParams();
  const readOnly = !!shared;
  const id = readOnly ? shared.viewId : routeId;
  const navigate = useNavigate();
  const { rollDice3D, rolling: diceRolling } = useDice();
  const { char, loading, setChar: updateChar, updateField, updateHp } = useCharacter(id, { syncEnabled: false, sharedChar: shared?.char });

  // Remember last viewed character (your own — never one opened from a campaign)
  useEffect(() => { if (id && !readOnly) localStorage.setItem('ond-last-character', id); }, [id, readOnly]);
  // While this sheet is open, keep the party's read-only copy of the character up to date.
  useCampaignShare(char, !readOnly);
  // Bumped after an Initiative roll is sent to the campaign, so the turn bar refreshes at once.
  const [turnBarKick, setTurnBarKick] = useState(0);
  // The latest character for callbacks that must not be rebuilt on every change (logRoll).
  const charRef = useRef(null);
  charRef.current = char;
  const [hpDelta, setHpDelta] = useState('');
  const [xpDelta, setXpDelta] = useState('');
  const [activeTab, setActiveTab] = useState(() => localStorage.getItem(`ond-tab-${id}`) || 'actions');
  const [sidePanel, setSidePanelRaw] = useState(null);
  const [panelVisible, setPanelVisible] = useState(false);
  const panelTimer = useRef(null);
  const setSidePanel = useCallback((val) => {
    if (val) {
      setSidePanelRaw(val);
      // Trigger open on next frame so transition fires
      requestAnimationFrame(() => setPanelVisible(true));
    } else {
      setPanelVisible(false);
      if (panelTimer.current) clearTimeout(panelTimer.current);
      panelTimer.current = setTimeout(() => setSidePanelRaw(null), 300);
    }
  }, []);
  const [spellData, setSpellData] = useState([]);
  const [loadingSpells, setLoadingSpells] = useState(false);
  const [invSearch, setInvSearch] = useState('');
  const [invCategory, setInvCategory] = useState('');
  const [invResults, setInvResults] = useState([]);
  const [invLoading, setInvLoading] = useState(false);
  const [invExpanded, setInvExpanded] = useState(null);
  const [showInvBrowser, setShowInvBrowser] = useState(false);
  const [expandedChoices, setExpandedChoices] = useState({});
  const equipCache = useRef({});
  const [useLocalData, setUseLocalData] = useState(() => localStorage.getItem('ond-data-source') !== 'db');

  // ── Ammunition helpers (shared by weapon attacks + item panel; handle homebrew) ──
  const isAmmoName = (name) => {
    const cached = equipCache.current[name];
    if (cached?.category === 'ammo') return true;                                   // homebrew ammo
    if ((cached?.subcategory || '').toLowerCase().includes('ammunition')) return true; // standard ammo
    // Known item that isn't ammunition — "Hammer of Thunderbolts" and "Case, Crossbow Bolt"
    // must not be spent as bolts. The name guess is only for items with no data.
    if (cached) return false;
    const low = (name || '').toLowerCase();
    return low.includes('arrow') || low.includes('bolt') || low.includes('bullet') || low.includes('needle');
  };
  // A weapon uses ammo if it has the Ammunition property OR declares an ammoType (homebrew)
  const weaponNeedsAmmo = (wpn) => !!(wpn?.properties?.some(p => p.toLowerCase().includes('ammunition')) || wpn?.ammoType);
  const ammoMatchesWeapon = (ammoName, wpn) => {
    if (!isAmmoName(ammoName)) return false;
    const cached = equipCache.current[ammoName];
    const low = (ammoName || '').toLowerCase();
    const wpnLow = (wpn?.name || '').toLowerCase();
    const wt = (wpn?.ammoType || '').toLowerCase();
    if (wt) {
      // Weapon declares an ammo type (homebrew): match by the ammo's type or its name
      if (cached?.ammoType && cached.ammoType.toLowerCase() === wt) return true;
      return low.includes(wt);
    }
    // Standard weapons: infer compatible ammo from the weapon's name
    if (wpnLow.includes('crossbow')) return low.includes('bolt');
    if (wpnLow.includes('sling')) return low.includes('bullet');
    if (wpnLow.includes('blowgun')) return low.includes('needle');
    return low.includes('arrow');
  };

  // Widget layout
  const [layout, setLayout] = useState(DEFAULT_LAYOUT);
  const [editMode, setEditMode] = useState(false);
  const [columnCount, setColumnCount] = useState(2);

  // Sidebar resize
  const [sidebarWidth, setSidebarWidth] = useState(340);
  const resizing = useRef(false);
  const resizeStart = useRef({ x: 0, w: 0 });

  // Roll context menu & results
  const [rollMenu, setRollMenu] = useState(null);
  const [rollResults, setRollResults] = useState({});
  const [rollLog, setRollLog] = useState([]);
  const [rollToast, setRollToast] = useState(null);
  const [healToast, setHealToast] = useState(null);
  const [noticeToast, setNoticeToast] = useState(null); // { title, message } — e.g. Draconic Resilience HP notices
  const [longRestToast, setLongRestToast] = useState(null);
  const [showRollLog, setShowRollLog] = useState(false);
  const [defensePicker, setDefensePicker] = useState(null); // null or { field, label, color }
  const [showAvatar, setShowAvatar] = useState(false);
  const [showConditionPicker, setShowConditionPicker] = useState(false);
  const [shortRestModal, setShortRestModal] = useState(null); // null or { diceToSpend, rolls, totalHealed }
  const [levelUpModal, setLevelUpModal] = useState(null); // null or { targetClass, isNew, subclass }
  const [upcastLevels, setUpcastLevels] = useState({});
  const [showSpellBrowser, setShowSpellBrowser] = useState(false);
  const [spellBrowserSearch, setSpellBrowserSearch] = useState('');
  const [spellBrowserResults, setSpellBrowserResults] = useState([]);
  const [spellBrowserLevel, setSpellBrowserLevel] = useState('');
  const spellBrowserTimer = useRef(null);
  const toastTimer = useRef(null);
  const healTimer = useRef(null);
  const noticeTimer = useRef(null);
  const longRestTimer = useRef(null);

  // One-time repair for old saves: Progression picks used to be stored under the class's
  // level at the time, not the card's level, so they sat on keys no card reads (and picking
  // again re-applied the ASI). Move each one to the card it belongs to. No-op once repaired.
  useEffect(() => {
    if (!char) return;
    const classes = getCharClasses(char);
    // A Champion style left behind by a subclass change (sheet or editor) goes first, so
    // relocation can't move its pick onto the level-1 style card.
    const champ = dropChampionStyle(char, classes);
    let lc = champ.levelChoices;
    let changed = champ.changed;
    if (!changed && !Object.keys(lc).length) return;
    for (const c of classes) {
      const r = relocateOrphanedChoices(lc, { cls: c.class, subclass: c.subclass, ruleset: char.ruleset, namespaced: classes.length > 1 });
      if (r.changed) { lc = r.levelChoices; changed = true; }
    }
    if (changed) updateChar(prev => ({ ...prev, levelChoices: lc, ...(champ.changed && { features: champ.features }) }));
  }, [char?.levelChoices, char?.features, char?.classes, char?.class, char?.subclass, char?.level, char?.ruleset]);

  // Close roll context menu on click outside
  useEffect(() => {
    const close = () => setRollMenu(null);
    if (rollMenu) document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [rollMenu]);

  // Load layout/sidebar when char loads
  useEffect(() => {
    if (char?._id) {
      setLayout(getLayout(char._id));
      setSidebarWidth(getSidebarWidth(char._id));
      setColumnCount(getColumnCount(char._id));
    }
  }, [char?._id]);

  // Subclass spells the character always has prepared (domain / oath / circle / 2024
  // subclass lists, the Arcane Trickster's Mage Hand). Derived, never stored in
  // preparedSpells, so nothing double-counts and no migration is needed.
  const alwaysPrepared = useMemo(() => getAlwaysPreparedSpells(char),
    [char?.class, char?.subclass, char?.level, char?.classes, char?.ruleset, char?.features, char?.levelChoices]);
  const alwaysPreparedKey = alwaysPrepared.map(a => `${a.name}|${a.source}`).join(',');
  const [missingAlwaysPrepared, setMissingAlwaysPrepared] = useState([]);

  useEffect(() => {
    const prepared = char?.preparedSpells || [];
    if (!prepared.length && !alwaysPrepared.length) { setSpellData([]); setMissingAlwaysPrepared([]); return; }
    setLoadingSpells(true);
    // concat, never push — `all` must not be mutated even though the getter now copies.
    const all = getAllLocalSpells().concat(readHomebrew({ type: 'spell' }));
    // Always-prepared spells come back as tagged COPIES; the shared list is untouched.
    const { spells, missing } = resolveSheetSpells({ preparedNames: prepared, alwaysPrepared, allSpells: all });
    setSpellData(spells);
    setMissingAlwaysPrepared(missing);
    setLoadingSpells(false);
  }, [char?.preparedSpells, alwaysPreparedKey]);

  // Spell browser search
  useEffect(() => {
    if (!showSpellBrowser) return;
    if (!spellBrowserSearch && spellBrowserLevel === '') { setSpellBrowserResults([]); return; }
    if (spellBrowserTimer.current) clearTimeout(spellBrowserTimer.current);
    spellBrowserTimer.current = setTimeout(() => {
      // concat, never push — this effect is debounced and re-runs on every keystroke,
      // so a mutation here duplicated every homebrew spell once per search.
      const all = getAllLocalSpells().concat(readHomebrew({ type: 'spell' }));
      let filtered = all;
      if (spellBrowserSearch) {
        const q = spellBrowserSearch.toLowerCase();
        filtered = filtered.filter(s => s.name.toLowerCase().includes(q));
      }
      if (spellBrowserLevel !== '') {
        filtered = filtered.filter(s => s.level === Number(spellBrowserLevel));
      }
      // Filter to the lists the character can actually draw from: all of their
      // classes (multiclass included) plus any feat-granted list.
      const allowed = allowedSpellClasses(char);
      // 2014 Warlock patron "expanded spells" widen the list without being prepared.
      const extras = extraSpellNames(char);
      if (allowed.length) {
        filtered = filtered.filter(s => spellMatchesClasses(s, allowed) || extras.has(s.name));
      }
      setSpellBrowserResults(filtered.slice(0, 50));
    }, 200);
  }, [spellBrowserSearch, spellBrowserLevel, showSpellBrowser, char?.class, char?.subclass, char?.level, char?.ruleset, char?.classes, char?.featSpellLists]);

  const invSearchTimer = useRef(null);
  useEffect(() => {
    if (!invSearch && !invCategory) { setInvResults([]); return; }
    setInvLoading(true);
    if (invSearchTimer.current) clearTimeout(invSearchTimer.current);
    invSearchTimer.current = setTimeout(() => {
      {
        const data = queryLocalEquipment({ search: invSearch || undefined, category: invCategory || undefined });
        // Merge homebrew equipment
        let hb = readHomebrew({ notType: 'spell' });
        if (invSearch) hb = hb.filter(i => i.name?.toLowerCase().includes(invSearch.toLowerCase()));
        if (invCategory) hb = hb.filter(i => matchesEquipCategory(i, invCategory));
        data.push(...hb);
        data.sort((a, b) => (RARITY_ORDER[a.rarity] || 0) - (RARITY_ORDER[b.rarity] || 0));
        setInvResults(data);
        setInvLoading(false);
        data.forEach(d => { equipCache.current[d.name] = d; });
      }
    }, 300);
    return () => { if (invSearchTimer.current) clearTimeout(invSearchTimer.current); };
  }, [invSearch, invCategory]);

  // Pre-fetch equipment data for inventory items
  const [equipDataLoaded, setEquipDataLoaded] = useState(false);
  useEffect(() => {
    const items = char?.equipment;
    if (!items?.length || equipDataLoaded) return;
    const uncached = items.filter(name => !equipCache.current[name]);
    if (uncached.length === 0) { setEquipDataLoaded(true); return; }
    // Check local data + homebrew
    const hbItems = readHomebrew({ notType: 'spell' });
    uncached.forEach(name => {
      const match = getLocalEquipmentByName(name) || hbItems.find(h => h.name === name);
      if (match) equipCache.current[name] = match;
    });
    setEquipDataLoaded(true);
  }, [char?.equipment, equipDataLoaded]);

  // Sidebar resize handlers
  useEffect(() => {
    const onMove = (e) => {
      if (!resizing.current) return;
      const dx = e.clientX - resizeStart.current.x;
      const newW = Math.max(260, Math.min(600, resizeStart.current.w + dx));
      setSidebarWidth(newW);
    };
    const onUp = () => {
      if (resizing.current) {
        resizing.current = false;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        if (char?._id) saveSidebarWidth(char._id, sidebarWidth);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, [char, sidebarWidth]);

  const addEquipItem = (name) => {
    const updated = [...(char.equipment || []), name];
    updateField('equipment', updated);
    // A stack that was used up left `ammo[name] = 0` behind; a fresh copy starts full.
    if (!(char.equipment || []).includes(name) && char.ammo?.[name] === 0) {
      const { [name]: _spent, ...rest } = char.ammo;
      updateField('ammo', rest);
    }
  };

  const removeEquipItem = (index) => {
    const itemName = char.equipment[index];
    const updated = char.equipment.filter((_, j) => j !== index);
    updateField('equipment', updated);
    // Also unequip if equipped
    if (char.equippedItems?.includes(itemName)) {
      updateField('equippedItems', (char.equippedItems || []).filter(n => n !== itemName));
    }
  };

  const toggleEquip = (itemName, e) => {
    e.stopPropagation();
    const equipped = char.equippedItems || [];
    if (equipped.includes(itemName)) {
      updateField('equippedItems', equipped.filter(n => n !== itemName));
    } else {
      updateField('equippedItems', [...equipped, itemName]);
    }
  };

  const fetchAndOpenItem = async (itemName) => {
    // Check cache first
    if (equipCache.current[itemName]) {
      openItemPanel(equipCache.current[itemName]);
      return;
    }
    // Check current invResults
    const found = invResults.find(r => r.name === itemName);
    if (found) {
      equipCache.current[itemName] = found;
      openItemPanel(found);
      return;
    }
    // Try local data first
    const localMatch = getLocalEquipmentByName(itemName);
    if (localMatch) {
      equipCache.current[itemName] = localMatch;
      openItemPanel(localMatch);
    } else {
      openItemPanel({ name: itemName, category: 'adventuring-gear' });
    }
  };

  const applyHp = (sign) => {
    const delta = parseInt(hpDelta) || 0;
    if (!delta) return;
    const newHp = Math.min(char.maxHp, Math.max(0, char.currentHp + sign * delta));
    updateHp(newHp);
    setHpDelta('');
  };

  // Log a roll and show toast notification (+ sync to campaign if linked)
  const logRoll = useCallback((label, formula, total, tag) => {
    const entry = { label, formula, total, tag, time: Date.now(), who: char?.name || 'Unknown', avatar: char?.avatarUrl || null };
    setRollLog(prev => [entry, ...prev].slice(0, 50)); // keep last 50
    setRollToast(entry);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setRollToast(null), 4000);
    if (char?.campaignId && !readOnly) {
      const playerName = getPlayerName() || 'Unknown';
      // No portrait in the roll: the campaign page shows the one from the shared sheet. (It used to
      // send the whole base64 image with every roll, 200 of which live in the campaign document.)
      postCampaignRoll(char.campaignId, { playerName, characterName: char.name, label, formula, total, tag: tag || '' });
      // An Initiative roll goes straight into the campaign's turn order (a no-op when no
      // encounter is running).
      if (label === 'Initiative' && typeof total === 'number' && tag !== 'FAIL') {
        encounterApi.setMine(char.campaignId, playerName, total, initiativeModifier(charRef.current))
          .then(() => setTurnBarKick(k => k + 1));
      }
    }
  }, [char?.campaignId, char?.name, char?.avatarUrl, readOnly]);

  // Short Rest: spend hit dice to heal
  const doShortRest = useCallback(() => {
    if (!char) return;
    // Always open the modal: even with no hit dice to spend at full HP, a short rest
    // still restores pact slots and short-rest features ("Rest Without Healing").
    // Open short rest modal (default to the largest hit die in the pool)
    setShortRestModal({ rolls: [], totalHealed: 0, diceSpent: 0, selectedDie: getHitDicePools(char)[0]?.die || HIT_DICE[char.class] || 'd8' });
  }, [char]);

  const shortRestRollDie = useCallback(async () => {
    if (!char || !shortRestModal) return;
    const remaining = (char.hitDiceRemaining ?? char.level) - shortRestModal.diceSpent;
    if (remaining <= 0) return;
    if (char.currentHp + shortRestModal.totalHealed >= char.maxHp) return;

    const hd = shortRestModal.selectedDie || getHitDicePools(char)[0]?.die || HIT_DICE[char.class] || 'd8';
    // Effective CON (base + misc bonus) — the same modifier the button label shows.
    const conMod = modVal((char.abilityScores?.constitution ?? 10) + (char.abilityBonuses?.constitution || 0));
    const formula = `1${hd}${conMod >= 0 ? '+' : ''}${conMod}`;
    const rolled = await rollDice3D(formula, 'Short Rest — Hit Die');
    if (!rolled) return; // dice already in the air
    const { total } = rolled;
    const healed = Math.max(1, total);
    logRoll('Short Rest Hit Die', formula, total, 'Short Rest');

    // The modal may have been finished or cancelled while the die was rolling —
    // `prev` is then null and spreading it would crash the whole sheet.
    setShortRestModal(prev => prev ? {
      ...prev,
      rolls: [...prev.rolls, { formula, total: healed }],
      totalHealed: prev.totalHealed + healed,
      diceSpent: prev.diceSpent + 1,
    } : prev);
  }, [char, shortRestModal, rollDice3D, logRoll]);

  const shortRestFinish = useCallback(() => {
    if (!char || !shortRestModal) return;
    const healed = shortRestModal.totalHealed;
    const newHp = Math.min(char.maxHp, char.currentHp + healed);
    const actualHealed = newHp - char.currentHp;
    const newRemaining = (char.hitDiceRemaining ?? char.level) - shortRestModal.diceSpent;

    const updates = { currentHp: newHp, hitDiceRemaining: newRemaining };
    // Warlock pact slots recover on short rest (works when Warlock is any of the classes)
    if (getCharClasses(char).some(c => c.class === 'Warlock')) {
      updates.usedSpellSlots = { ...(char.usedSpellSlots || {}), pact: 0 };
    }
    // Reset short-rest feature counters (Second Wind, Action Surge, Ki, Channel Divinity, Wild Shape, …)
    const su = { ...(char.featureUses || {}) };
    let suChanged = false;
    for (const cc of getCharClasses(char)) {
      const clsLv = getClassLevels(cc.class, char.ruleset);
      for (let l = 1; l <= cc.level; l++) for (const nm of (clsLv[l] || [])) {
        const u = computeFeatureUses(nm, cc.level, char, cc.class);
        if (u && u.recharge === 'short') { const k = baseFeatureName(nm); if (k in su) { delete su[k]; suChanged = true; } }
      }
    }
    if (suChanged) updates.featureUses = su;
    updateChar(prev => ({ ...prev, ...updates }));

    setShortRestModal(null);
    if (actualHealed > 0) {
      setHealToast({ amount: actualHealed, newHp, maxHp: char.maxHp, diceUsed: newRemaining, diceMax: char.level });
      if (healTimer.current) clearTimeout(healTimer.current);
      healTimer.current = setTimeout(() => setHealToast(null), 3500);
    }
  }, [char, shortRestModal, updateChar]);

  // Long Rest — full HP, all spell slots, reset death saves, and regain spent hit dice
  // up to half the character's total (minimum 1) — PHB p.186, same in 2024.
  const doLongRest = useCallback(() => {
    if (!char) return;
    const maxDice = char.level || 1;
    const current = Math.min(maxDice, Math.max(0, char.hitDiceRemaining ?? maxDice));
    const newRemaining = hitDiceAfterLongRest(maxDice, char.hitDiceRemaining);
    const hpRestored = Math.max(0, (char.maxHp || 0) - (char.currentHp || 0));
    const diceRegained = newRemaining - current;
    // Clearing featureUses returns every limited-use feature to full; active buffs (concentration) end
    updateChar(prev => ({ ...prev, currentHp: prev.maxHp, hitDiceRemaining: newRemaining, deathSaveSuccesses: 0, deathSaveFailures: 0, usedSpellSlots: {}, featureUses: {}, activeBuffs: [] }));
    setLongRestToast({ hpRestored, maxHp: char.maxHp, diceRegained, maxDice });
    if (longRestTimer.current) clearTimeout(longRestTimer.current);
    longRestTimer.current = setTimeout(() => setLongRestToast(null), 4000);
  }, [char, updateChar]);

  // Level up — advance an existing class or add a new one (multiclass). Handles HP,
  // proficiency bonus, hit-dice pool, and reduced multiclass proficiencies for new classes.
  const applyLevelUp = useCallback(async ({ targetClass, isNew, subclass, useAvg }) => {
    if (!char || !targetClass) return;
    const before = getCharClasses(char);
    const classes = before.map(c => ({ ...c }));
    if (isNew) {
      classes.push({ class: targetClass, subclass: subclass || '', level: 1 });
    } else {
      const t = classes.find(c => c.class === targetClass);
      if (!t) return;
      t.level += 1;
      if (subclass && !t.subclass) t.subclass = subclass;   // subclass unlocked this level
    }
    const hd = CLASSES[targetClass]?.hitDice || HIT_DICE[targetClass] || 'd8';
    const dieMax = parseInt(hd.replace('d', '')) || 8;
    // Effective CON (base + misc bonus) — what the modal's "+ CON" label shows.
    const conMod = modVal((char.abilityScores?.constitution ?? 10) + (char.abilityBonuses?.constitution || 0));
    const avg = Math.floor(dieMax / 2) + 1;
    let hpGain;
    if (useAvg) {
      hpGain = avg + conMod;
    } else {
      // Send an explicit count — `hitDice` is a bare 'd10'. The parser now
      // handles a countless die, but the short-rest path builds `1${hd}` too
      // and the two must not drift apart.
      const formula = `1${hd}`;
      const rolled = await rollDice3D(formula, 'Level Up HP');
      if (!rolled) return; // dice already in the air (Cancel/Confirm are disabled while it rolls)
      hpGain = rolled.total + conMod;
      logRoll('Level Up HP', formula, rolled.total, 'Level Up');
    }
    // Flat per-level HP feats (Tough: +2) — the creator applies these too.
    const featHp = normalizeFeatNames(char.feats).reduce((s, f) => s + (FEAT_HP_PER_LEVEL[f] || 0), 0);
    // Subclass HP (Draconic resilience): +1 per Sorcerer level, so a Draconic level-up
    // gives +1 and a 2024 pick at 3 gives +3. Applied here, on the event — never at render.
    const beforeEntry = before.find(c => c.class === targetClass) || { class: targetClass, subclass: '', level: 0 };
    const afterEntry = classes.find(c => c.class === targetClass);
    const subclassHp = subclassHpDelta(beforeEntry, afterEntry);
    const gain = Math.max(1, hpGain) + featHp + subclassHp;
    const patch = syncPrimaryFromClasses(classes);
    // A single class keeps class/level/subclass as the source of truth; a one-element
    // `classes` array would freeze them (see getCharClasses). Drop any leftover one.
    if (patch.classes.length < 2) patch.classes = undefined;
    const newMaxHp = (char.maxHp || 0) + gain;
    const prevLevel = char.level || 1;
    patch.maxHp = newMaxHp;
    patch.hitDice = formatHitDice({ classes });        // pooled string, e.g. "5d10 + 5d6"

    let baseFeatures = char.features || [];
    if (isNew && before.length === 1) {
      // Going from one class to two: re-key the first class's Progression picks and
      // fighting style so the multiclass sheet (which namespaces by class) still sees them.
      const migrated = migrateSingleClassChoices(char, before[0].class);
      patch.levelChoices = migrated.levelChoices;
      baseFeatures = migrated.features;
      patch.features = baseFeatures;
    }

    if (isNew) {
      const mp = MULTICLASS_PROFICIENCIES[targetClass] || {};
      if (mp.tools?.length) patch.toolProficiencies = [...new Set([...(char.toolProficiencies || []), ...mp.tools])];
      const bits = [];
      if (mp.armor?.length) bits.push(`Armor: ${mp.armor.join(', ')}`);
      if (mp.weapons?.length) bits.push(`Weapons: ${mp.weapons.join(', ')}`);
      if (mp.tools?.length) bits.push(`Tools: ${mp.tools.join(', ')}`);
      if (mp.skills) bits.push(`${mp.skills} skill${mp.skills > 1 ? 's' : ''} of your choice`);
      const note = `Multiclass Proficiencies (${targetClass}): ${bits.join(' · ') || 'None'}`;
      const kept = baseFeatures.filter(f => {
        const s = typeof f === 'string' ? f : (f?.name || '');
        return !s.startsWith(`Multiclass Proficiencies (${targetClass})`);
      });
      patch.features = [...kept, note];
    }
    // Levelling doesn't heal: current HP rises by the HP gained, and the new level
    // adds one hit die to the pool (spent dice come back on a long rest).
    updateChar(prev => ({
      ...prev,
      ...patch,
      currentHp: Math.min(newMaxHp, (prev.currentHp ?? prev.maxHp ?? 0) + gain),
      hitDiceRemaining: Math.min(patch.level, Math.max(0, prev.hitDiceRemaining ?? prevLevel) + (patch.level - prevLevel)),
    }));
    setLevelUpModal(null);
  }, [char, updateChar, rollDice3D, logRoll]);

  // Roll with result tracking
  const doRollWithResult = useCallback(async (label, formula, opts = {}) => {
    const result = await rollDice3D(formula, label);
    if (!result) return null; // dice already in the air
    let total = result.total;
    // Great Weapon Fighting: reroll damage dice that landed on 1 or 2 (once, keep the new roll)
    if (opts.rerollLow && Array.isArray(result.results)) {
      for (const r of result.results) {
        if (r.sides > 2 && r.value <= 2) total += (Math.floor(Math.random() * r.sides) + 1) - r.value;
      }
    }
    setRollResults(prev => ({ ...prev, [label]: { total, time: Date.now() } }));
    setTimeout(() => setRollResults(prev => {
      const next = { ...prev };
      if (next[label]?.time && Date.now() - next[label].time >= 7500) delete next[label];
      return next;
    }), 8000);
    logRoll(label, formula, total);
    return { ...result, total };
  }, [rollDice3D, logRoll]);

  const doAdvantage = useCallback(async (label, formula) => {
    // Parse, don't regex — a negative bonus renders as '1d20+-2', which the
    // old single-modifier regex did not match, silently dropping it.
    const bonus = parseDiceFormula(formula).staticBonus;
    const result = await rollDice3D(`2d20${bonus >= 0 ? '+' : ''}${bonus}`, `${label} (Advantage)`);
    if (!result) return; // dice already in the air
    const d20s = result.results.filter(r => r.sides === 20);
    const higher = Math.max(...d20s.map(r => r.value));
    const total = higher + bonus;
    setRollResults(prev => ({ ...prev, [label]: { total, time: Date.now(), tag: 'ADV' } }));
    setTimeout(() => setRollResults(prev => { const n = { ...prev }; if (n[label]?.time && Date.now() - n[label].time >= 7500) delete n[label]; return n; }), 8000);
    logRoll(label, formula, total, 'ADV');
  }, [rollDice3D, logRoll]);

  const doDisadvantage = useCallback(async (label, formula) => {
    const bonus = parseDiceFormula(formula).staticBonus;
    const result = await rollDice3D(`2d20${bonus >= 0 ? '+' : ''}${bonus}`, `${label} (Disadvantage)`);
    if (!result) return; // dice already in the air
    const d20s = result.results.filter(r => r.sides === 20);
    const lower = Math.min(...d20s.map(r => r.value));
    const total = lower + bonus;
    setRollResults(prev => ({ ...prev, [label]: { total, time: Date.now(), tag: 'DIS' } }));
    setTimeout(() => setRollResults(prev => { const n = { ...prev }; if (n[label]?.time && Date.now() - n[label].time >= 7500) delete n[label]; return n; }), 8000);
    logRoll(label, formula, total, 'DIS');
  }, [rollDice3D, logRoll]);

  const doCrit = useCallback(async (label, formula) => {
    const critFormula = formula.replace(/(\d+)d(\d+)/g, (_, n, s) => `${parseInt(n) * 2}d${s}`);
    const result = await rollDice3D(critFormula, `${label} (CRIT!)`);
    if (!result) return; // dice already in the air
    setRollResults(prev => ({ ...prev, [label]: { total: result.total, time: Date.now(), tag: 'CRIT' } }));
    setTimeout(() => setRollResults(prev => { const n = { ...prev }; if (n[label]?.time && Date.now() - n[label].time >= 7500) delete n[label]; return n; }), 8000);
    logRoll(label, critFormula, result.total, 'CRIT');
  }, [rollDice3D, logRoll]);

  // Widget move handlers — button-based for reliability
  const columnsFor = (n) => (n === 2 ? ['left', 'right'] : n === 3 ? ['left', 'right', 'mid'] : ['left', 'right', 'mid', 'far']);
  const allColumns = columnsFor(columnCount);
  // A widget left in a column the current count doesn't render (e.g. "far" after
  // switching 4 → 2) used to vanish with no controls to bring it back — Tabs included.
  // Fold such widgets into the right column, after its own widgets.
  const fitLayoutToColumns = (list, cols) => {
    let nextOrder = Math.max(-1, ...list.filter(w => w.col === 'right').map(w => w.order)) + 1;
    return list.map(w => (cols.includes(w.col) ? w : { ...w, col: 'right', order: nextOrder++ }));
  };

  const moveWidget = (widgetId, direction) => {
    // direction: 'up', 'down', 'toLeft', 'toRight'
    setLayout(prev => {
      const next = fitLayoutToColumns(prev, allColumns).map(w => ({ ...w }));
      const widget = next.find(w => w.id === widgetId);
      if (!widget) return prev;

      if (direction === 'toLeft' || direction === 'toRight') {
        const colIdx = allColumns.indexOf(widget.col);
        const targetIdx = direction === 'toLeft' ? colIdx - 1 : colIdx + 1;
        if (targetIdx < 0 || targetIdx >= allColumns.length) return prev;
        const targetCol = allColumns[targetIdx];
        const oldCol = widget.col;
        widget.col = targetCol;
        const targetWidgets = next.filter(w => w.col === targetCol && w.id !== widgetId);
        widget.order = targetWidgets.length;
        next.filter(w => w.col === oldCol && w.id !== widgetId)
          .sort((a, b) => a.order - b.order)
          .forEach((w, i) => { w.order = i; });
      } else {
        const colWidgets = next.filter(w => w.col === widget.col).sort((a, b) => a.order - b.order);
        const idx = colWidgets.findIndex(w => w.id === widgetId);
        if (direction === 'up' && idx > 0) {
          const swapWith = colWidgets[idx - 1];
          const tmp = widget.order;
          widget.order = swapWith.order;
          swapWith.order = tmp;
        } else if (direction === 'down' && idx < colWidgets.length - 1) {
          const swapWith = colWidgets[idx + 1];
          const tmp = widget.order;
          widget.order = swapWith.order;
          swapWith.order = tmp;
        } else {
          return prev;
        }
      }

      if (char?._id) saveLayout(char._id, next);
      return next;
    });
  };


  const profBonus = char?.proficiencyBonus || 2;
  // Effective ability scores = base + per-ability misc bonuses (items/homebrew, set in the editor).
  const scores = ABILITIES.reduce((o, ab) => {
    o[ab] = (char?.abilityScores?.[ab] ?? 10) + (char?.abilityBonuses?.[ab] || 0);
    return o;
  }, {});
  // Normalized set of the character's feat names (handles string | {name} entries from old saves)
  const featSet = useMemo(
    () => new Set((char?.feats || []).map(f => (typeof f === 'string' ? f : (f?.name || ''))).filter(Boolean)),
    [char?.feats]
  );
  // Fighting styles the character has (single-class: char.fightingStyle; multiclass: stored in features as "Fighting Style (Cls): X")
  const fightingStyles = useMemo(() => {
    const s = new Set();
    if (char?.fightingStyle) s.add(char.fightingStyle);
    // The Champion's additional style only counts while a class entry is still a Champion.
    const champion = getCharClasses(char || {}).some(c => c.class === 'Fighter' && c.subclass === 'Champion');
    for (const f of (char?.features || [])) {
      const str = typeof f === 'string' ? f : (f?.name || '');
      if (!champion && str.startsWith(CHAMPION_STYLE_PREFIX)) continue;
      const m = str.match(/^Fighting Style(?:\s*\([^)]*\))?:\s*(.+)$/);
      if (m) s.add(m[1].trim());
    }
    return s;
  }, [char?.fightingStyle, char?.features, char?.classes, char?.class, char?.subclass]);
  // Unconditional feat bonuses that feed derived stats (Alert → initiative, Observant → passives),
  // and the Bard's Jack of All Trades. Both live in utils/campaign.js because the campaign's shared
  // sheet summary and the initiative tracker need the very same numbers.
  const featEffects = useMemo(() => featEffectTotals(char), [featSet, char?.ruleset, profBonus]);
  const jackBonus = jackOfAllTradesBonus(char);
  // Proficiency part of a skill check: expertise doubles, proficiency adds, else Jack of All Trades.
  const skillProfBonus = (skill) => (char?.skillExpertise?.includes(skill) ? profBonus * 2
    : char?.skillProficiencies?.includes(skill) ? profBonus : jackBonus);
  const passivePerception = 10 + modVal(scores.wisdom ?? 10) + skillProfBonus('Perception') + featEffects.passivePerception;
  const passiveInvestigation = 10 + modVal(scores.intelligence ?? 10) + skillProfBonus('Investigation') + featEffects.passiveInvestigation;
  const passiveInsight = 10 + modVal(scores.wisdom ?? 10) + skillProfBonus('Insight');
  const initiative = initiativeModifier(char);
  const dexMod = modVal(scores.dexterity ?? 10);

  // Auto-calculate AC from equipped armor
  const calcAC = useMemo(() => {
    if (!char) return 10;
    // Manual AC override wins outright (natural armor, homebrew, magic items the calc can't model).
    if (char.acOverride != null && char.acOverride !== '') return Number(char.acOverride);
    const equipped = char.equippedItems || [];
    const cache = equipCache.current;
    let baseAC = 10 + dexMod; // unarmored default
    let shieldBonus = 0;
    let hasArmor = false;
    let hasShield = false;

    for (const name of equipped) {
      const item = cache[name];
      if (!item || item.category !== 'armor') continue;
      // Built-in magic armor bakes its +N into `ac` ("+1 Chain Mail" is 17); the
      // Homebrewer stores the base AC and the +N separately in `bonus`.
      const ac = parseInt(item.ac) + (item.homebrew ? (Number(item.bonus) || 0) : 0);
      if (isNaN(ac)) continue;
      const sub = (item.subcategory || '').toLowerCase();

      if (sub.includes('shield')) {
        shieldBonus = Math.max(shieldBonus, ac || 2);
        hasShield = true;
      } else if (sub.includes('heavy')) {
        baseAC = ac;
        hasArmor = true;
      } else if (sub.includes('medium')) {
        // Medium Armor Master raises the DEX cap from +2 to +3
        baseAC = ac + Math.min(dexMod, featSet.has('Medium Armor Master') ? 3 : 2);
        hasArmor = true;
      } else if (sub.includes('light')) {
        baseAC = ac + dexMod;
        hasArmor = true;
      } else {
        // Unknown armor type — use AC + DEX as fallback
        if (ac > baseAC) { baseAC = ac + dexMod; hasArmor = true; }
      }
    }
    // Unarmored Defense (Barbarian CON / Monk WIS) and subclass formulas (Draconic) —
    // only with no armor on. Entries are { class, subclass } so subclasses count.
    if (!hasArmor) {
      baseAC = unarmoredBaseAC(getCharClasses(char), {
        dex: dexMod, con: modVal(scores.constitution ?? 10), wis: modVal(scores.wisdom ?? 10), cha: modVal(scores.charisma ?? 10),
      }, hasShield);
    }
    // Defense fighting style: +1 AC while wearing armor
    if (hasArmor && fightingStyles.has('Defense')) baseAC += 1;
    return baseAC + shieldBonus + (char.acBonus || 0);
  }, [char?.equippedItems, char?.acBonus, char?.acOverride, char?.class, char?.subclass, char?.level, char?.classes, dexMod, scores.constitution, scores.wisdom, scores.charisma, equipDataLoaded, featSet, fightingStyles]);

  // Check if equipped armor gives stealth disadvantage
  const hasStealthDisadvantage = useMemo(() => {
    if (!char) return false;
    return (char.equippedItems || []).some(name => {
      const item = equipCache.current[name];
      return item?.category === 'armor' && item?.stealthDisadvantage === true;
    });
  }, [char?.equippedItems, equipDataLoaded]);

  // Update char.armorClass when calculated AC changes
  useEffect(() => {
    // Wait for the equipment data: before it loads every armor looks unarmored, and
    // writing that interim AC bumped updatedAt (reordering the list) on every open.
    if (char && (equipDataLoaded || !char.equippedItems?.length) && calcAC !== char.armorClass) {
      updateField('armorClass', calcAC);
    }
  }, [calcAC, char?.armorClass, equipDataLoaded]);

  if (loading) return <div className="page" style={{ textAlign: 'center', padding: '60px' }}>Loading...</div>;
  if (!char) return <div className="page" style={{ textAlign: 'center', padding: '60px' }}>Character not found.</div>;

  // Class breakdown (single- or multi-class, normalized)
  const charClasses = getCharClasses(char);
  const charIsMulticlass = isMulticlass(char);
  // The ONE sheet subclass pick (Progression card and Subclass tab): levelChoices mirror,
  // classes sync, Champion style drop and Draconic HP all come from subclassPickPatch.
  const applySubclassPick = (cls, name) => {
    const r = subclassPickPatch(char, cls, name);
    if (!r) return;
    updateChar(prev => ({ ...prev, ...r.updates }));
    if (r.notice) {
      setNoticeToast({ title: 'Subclass HP', message: r.notice });
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
      noticeTimer.current = setTimeout(() => setNoticeToast(null), 5000);
    }
  };
  // Per-class subclass view model for the Subclass tab and the header badges (plain call, not a hook).
  const subclassPanels = buildSubclassPanel(char);
  const selectTab = (t) => { setActiveTab(t); if (!readOnly) localStorage.setItem(`ond-tab-${id}`, t); };
  // Deep link from the Subclass tab to a Progression choice card: expand its row and card,
  // switch tabs, then scroll the row into view. Key formats match renderClassSection.
  const openProgressionAt = (cls, level, type, index) => {
    const kp = charIsMulticlass ? `${cls}-` : '';
    setExpandedChoices(prev => ({ ...prev, [`${kp}lvl-${level}`]: true, [`${type}-${kp}lvl${level}-${index}`]: true }));
    selectTab('progression');
    setTimeout(() => document.getElementById(`prog-${kp}lvl-${level}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60);
  };
  // Ability for spell attacks/DCs outside the Spells tab. The creator never saves
  // `spellcastingAbility`, so reading it alone fell back to INT for every Cleric,
  // Druid, Bard, Sorcerer, Warlock, Paladin and Ranger.
  const primaryCastAbility = getSpellcastingClasses(char)[0]?.ability || char.spellcastingAbility || 'intelligence';
  // Weapon Mastery comes from any martial class, not just the primary one.
  const hasWeaponMasteryClass = char.ruleset === '2024' && charClasses.some(c => WEAPON_MASTERY_CLASSES[c.class]);

  // Spell slots — standard slots (array) and Warlock Pact Magic (separate) can coexist
  const mcSlots = getMulticlassSpellSlots(charClasses, char.ruleset);
  const spellSlotData = mcSlots.standard;
  const pactData = mcSlots.pact;
  const usedSlots = char.usedSpellSlots || {};

  // Extra Attack — best single class, does not stack across classes
  const extraAttacks = getMulticlassExtraAttacks(char);

  // Aggregated class + subclass features across all classes/levels (with descriptions +
  // usage info). Shared by the Actions tab and the Features tab so both stay in sync.
  const parseFeatureStr = (f) => {
    if (f && typeof f === 'object') return { name: f.name || 'Feature', desc: f.desc || '' };
    const str = String(f || '');
    const emDash = str.indexOf(' — ');
    if (emDash !== -1) return { name: str.slice(0, emDash).trim(), desc: str.slice(emDash + 3).trim() };
    const colon = str.indexOf(': ');
    if (colon !== -1) return { name: str.slice(0, colon).trim(), desc: str.slice(colon + 2).trim() };
    return { name: str.trim(), desc: '' };
  };
  const isFeatureNoise = (n) => n === 'ASI' || n === 'Fighting Style' || isSubclassPlaceholder(n);
  const classFeatureList = (() => {
    const raw = [];
    for (const cc of charClasses) {
      // Ruleset-aware subclass features (a legacy pick keeps its own edition's table).
      const subList = cc.subclass ? listSubclassFeatures(cc.class, cc.subclass, char.ruleset, 20) : [];
      const featureDesc = {};
      (CLASSES[cc.class]?.features || []).forEach(f => { const p = parseFeatureStr(f); if (p.name) featureDesc[p.name] = p.desc; });
      subList.forEach(f => { if (f.name) featureDesc[f.name] = f.desc; });
      const clsLevels = getClassLevels(cc.class, char.ruleset);
      for (let lv = 1; lv <= cc.level; lv++) {
        (clsLevels[lv] || []).forEach(name => {
          if (isFeatureNoise(name)) return;
          raw.push({
            name, desc: featureDesc[name] || featureDescription(name), level: lv, source: cc.class,
            uses: computeFeatureUses(name, cc.level, char, cc.class), useKey: baseFeatureName(name),
          });
        });
      }
      subList
        .filter(f => f.level <= cc.level)
        .forEach(f => { if (f.name) raw.push({ name: f.name, desc: f.desc || '', level: f.level, source: f.legacy ? `${cc.subclass} (${f.edition} rules)` : cc.subclass }); });
    }
    (char.features || []).map(parseFeatureStr).forEach(p => {
      if (p.name && !raw.some(a => a.name === p.name)) raw.push({ ...p, desc: p.desc || featureDescription(p.name), source: char.class });
    });
    const seen = new Map();
    for (const a of raw) {
      const existing = seen.get(a.name);
      if (!existing || (!existing.desc && a.desc)) seen.set(a.name, a);
    }
    return [...seen.values()].filter(f => f.name).sort((a, b) => (a.level || 0) - (b.level || 0));
  })();

  // Active weapon-rider buffs (Hunter's Mark, Hex, …) → extra dice added to weapon damage
  const activeRiders = (char.activeBuffs || []).filter(name => SPELL_WEAPON_RIDERS[name]);
  const riderDamageSuffix = activeRiders.map(name => `+${SPELL_WEAPON_RIDERS[name].die}`).join('');

  // Carrying capacity
  const carryCapacity = (scores.strength ?? 10) * 15;

  // Resistances / Immunities / Vulnerabilities (aggregated across all classes)
  const raceDef = RACE_DEFENSES[char.race] || { resistances: [], immunities: [], vulnerabilities: [] };
  const classDef = charClasses.reduce((acc, c) => {
    const d = getClassDefenses(c.class, c.level, c.subclass, { features: char.features, levelChoices: char.levelChoices });
    return {
      resistances: [...acc.resistances, ...(d.resistances || [])],
      immunities: [...acc.immunities, ...(d.immunities || [])],
      vulnerabilities: [...acc.vulnerabilities, ...(d.vulnerabilities || [])],
    };
  }, { resistances: [], immunities: [], vulnerabilities: [] });
  const allResistances = [...new Set([...(raceDef.resistances || []), ...(classDef.resistances || []), ...(char.customResistances || [])])];
  const allImmunities = [...new Set([...(raceDef.immunities || []), ...(classDef.immunities || []), ...(char.customImmunities || [])])];
  const allVulnerabilities = [...new Set([...(raceDef.vulnerabilities || []), ...(classDef.vulnerabilities || []), ...(char.customVulnerabilities || [])])];
  const hasDefenses = allResistances.length > 0 || allImmunities.length > 0 || allVulnerabilities.length > 0;

  // Attunement
  const attunedItems = char.attunedItems || [];

  // Active conditions
  const activeConditions = char.activeConditions || [];
  // Condition effects on rolls (5e rules)
  const CONDITION_EFFECTS = {
    Blinded: { attacks: 'disadvantage', attackedBy: 'advantage', desc: 'Attack rolls have disadvantage. Attacks against you have advantage.' },
    Frightened: { abilities: 'disadvantage', attacks: 'disadvantage', desc: 'Disadvantage on ability checks and attack rolls while source of fear is in sight.' },
    Invisible: { attacks: 'advantage', attackedBy: 'disadvantage', desc: 'Attack rolls have advantage. Attacks against you have disadvantage.' },
    Paralyzed: { autoFail: ['strength', 'dexterity'], desc: 'Auto-fail STR and DEX saves. Attacks against you have advantage and auto-crit within 5ft.' },
    Petrified: { autoFail: ['strength', 'dexterity'], resistAll: true, desc: 'Auto-fail STR and DEX saves. Resistance to all damage.' },
    Poisoned: { abilities: 'disadvantage', attacks: 'disadvantage', desc: 'Disadvantage on attack rolls and ability checks.' },
    Prone: { meleeAttackedBy: 'advantage', rangedAttackedBy: 'disadvantage', attacks: 'disadvantage', desc: 'Disadvantage on attack rolls. Melee attacks against you have advantage, ranged have disadvantage.' },
    Restrained: { attacks: 'disadvantage', attackedBy: 'advantage', dexSaves: 'disadvantage', desc: 'Disadvantage on attack rolls and DEX saves. Attacks against you have advantage.' },
    Stunned: { autoFail: ['strength', 'dexterity'], desc: 'Auto-fail STR and DEX saves. Attacks against you have advantage.' },
    Unconscious: { autoFail: ['strength', 'dexterity'], desc: 'Auto-fail STR and DEX saves. Attacks against you have advantage and auto-crit within 5ft.' },
    Exhaustion: { desc: 'Level 1: Disadvantage on ability checks. Further levels impose more penalties.' },
  };
  const ALL_CONDITIONS = ['Blinded', 'Charmed', 'Deafened', 'Exhaustion', 'Frightened', 'Grappled', 'Incapacitated', 'Invisible', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious'];

  // Check if conditions impose disadvantage on attacks
  const hasAttackDisadvantage = activeConditions.some(c => CONDITION_EFFECTS[c]?.attacks === 'disadvantage');
  const hasAttackAdvantage = activeConditions.some(c => CONDITION_EFFECTS[c]?.attacks === 'advantage');
  // Check if conditions impose disadvantage on ability checks
  const hasAbilityDisadvantage = activeConditions.some(c => CONDITION_EFFECTS[c]?.abilities === 'disadvantage') || activeConditions.includes('Exhaustion');

  // Upcast helper: compute scaled damage formula
  const getUpcastDamage = (spell, castLevel) => {
    if (!spell.damage || !spell.scaling || spell.level === 0) return spell.damage;
    const levelsAbove = castLevel - spell.level;
    if (levelsAbove <= 0) return spell.damage;
    const scaleMatch = spell.scaling.match(/(\d+)d(\d+)/);
    if (!scaleMatch) return spell.damage;
    const scaleCount = parseInt(scaleMatch[1]) * levelsAbove;
    const scaleDie = scaleMatch[2];
    return `${spell.damage}+${scaleCount}d${scaleDie}`;
  };
  const setUpcast = (spellName, level) => setUpcastLevels(prev => ({ ...prev, [spellName]: level }));

  const cantrips = spellData.filter(s => s.level === 0 && s.source !== 'race');
  const racialAbilities = spellData.filter(s => s.source === 'race');
  const tabs = ['actions', 'spells', 'inventory', 'features', 'subclass', 'progression', 'background', 'notes'];
  // A stale or unknown saved tab (ond-tab-{id}) falls back to Actions instead of an empty panel.
  const shownTab = tabs.includes(activeTab) ? activeTab : 'actions';

  // Get sorted widgets for each column (hide xp-bar if not using XP leveling)
  const isXpMode = char?.levelingMethod === 'xp';
  const visibleLayout = fitLayoutToColumns(layout, allColumns).filter(w => w.id !== 'xp-bar' || isXpMode);
  const leftWidgets = visibleLayout.filter(w => w.col === 'left').sort((a, b) => a.order - b.order);
  const rightWidgets = visibleLayout.filter(w => w.col === 'right').sort((a, b) => a.order - b.order);
  const midWidgets = visibleLayout.filter(w => w.col === 'mid').sort((a, b) => a.order - b.order);
  const farWidgets = visibleLayout.filter(w => w.col === 'far').sort((a, b) => a.order - b.order);

  // ─── Styles ──────────────────────────────────────────
  const st = {
    // overflowX backstop: no tab's content may push the page wider than the viewport.
    sheet: { maxWidth: '1400px', margin: '0 auto', padding: '16px', position: 'relative', overflowX: 'hidden' },
    // flexWrap: the action row drops below the name rather than being clipped by
    // this same object's `overflowX: 'hidden'` (line above). Without it the
    // rest/inspiration labels cut off.
    header: { display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '16px', padding: '12px 16px', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '8px', flexWrap: 'wrap' },
    abilityBar: { display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: '6px', marginBottom: '16px' },
    abilityCell: {
      display: 'flex', flexDirection: 'column', alignItems: 'center',
      background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '8px',
      padding: '8px 4px', cursor: 'pointer', transition: 'border-color 0.15s',
    },
    layout: { display: 'grid', gridTemplateColumns: columnCount === 2 ? `${sidebarWidth}px minmax(0, 1fr)` : columnCount === 3 ? `${sidebarWidth}px minmax(0, 1fr) minmax(0, 1fr)` : `${sidebarWidth}px minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)`, gap: '16px', alignItems: 'start', position: 'relative' },
    sidebar: { display: 'flex', flexDirection: 'column', gap: '12px', position: 'relative' },
    sideCard: { background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '8px', padding: '12px' },
    sideLabel: { fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1.5px', color: 'var(--text-dim)', fontWeight: 600, marginBottom: '8px', fontFamily: 'Cinzel, serif' },
    combatBox: { display: 'flex', flexDirection: 'column', alignItems: 'center', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '8px', padding: '10px 16px', minWidth: '70px' },
    tabBar: { display: 'flex', gap: '0', borderBottom: '2px solid var(--border)', marginBottom: '16px', flexWrap: 'wrap' },
    tab: (active) => ({
      padding: '8px 16px', background: 'none', border: 'none', cursor: 'pointer',
      color: active ? 'var(--gold)' : 'var(--text-dim)',
      borderBottom: active ? '2px solid var(--gold)' : '2px solid transparent',
      fontFamily: 'Cinzel, serif', fontSize: '12px', textTransform: 'uppercase',
      letterSpacing: '0.5px', fontWeight: active ? 700 : 400,
      marginBottom: '-2px', transition: 'color 0.15s',
    }),
    panelOverlay: { position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, background: 'rgba(0,0,0,0.2)', zIndex: 1000, transition: 'opacity 0.3s ease' },
    panel: { position: 'fixed', top: 0, right: 0, bottom: 0, width: '420px', maxWidth: '90vw', background: 'var(--bg-dark)', borderLeft: '2px solid var(--gold-dim)', zIndex: 1001, overflowY: 'auto', padding: '24px', boxShadow: '-4px 0 30px rgba(0,0,0,0.6)', transition: 'transform 0.3s ease' },
  };

  const openSpellPanel = (spell) => setSidePanel({ type: 'spell', data: spell });
  const openItemPanel = (item) => setSidePanel({ type: 'item', data: item });

  const WIDGET_NAMES = {
    'combat-stats': 'Combat Stats',
    'saving-throws': 'Saving Throws',
    'skills': 'Skills',
    'senses': 'Senses',
    'proficiencies': 'Proficiencies',
    'currency': 'Currency',
    'xp-bar': 'Experience',
    'hp-section': 'HP & AC',
    'tabs-section': 'Tabs',
  };

  // Widget wrapper with move controls
  const editBtnStyle = (disabled) => ({
    background: disabled ? 'var(--surface)' : 'var(--accent)',
    border: `1px solid ${disabled ? 'var(--border)' : 'var(--gold-dim)'}`,
    color: disabled ? 'var(--text-dim)' : 'var(--gold)',
    cursor: disabled ? 'default' : 'pointer',
    borderRadius: '4px', padding: '2px 6px', fontSize: '14px',
    opacity: disabled ? 0.3 : 1, lineHeight: 1,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    width: '26px', height: '26px',
  });

  const wrapWidget = (wid, children) => {
    if (!editMode) return children;

    const w = visibleLayout.find(l => l.id === wid);
    const colWidgets = visibleLayout.filter(l => l.col === w.col).sort((a, b) => a.order - b.order);
    const idx = colWidgets.findIndex(l => l.id === wid);
    const isFirst = idx === 0;
    const isLast = idx === colWidgets.length - 1;
    const colIdx = allColumns.indexOf(w.col);
    const isLeftmost = colIdx <= 0;
    const isRightmost = colIdx >= allColumns.length - 1;

    return (
      <div style={{
        position: 'relative',
        outline: '1px dashed var(--border-light)',
        outlineOffset: '4px',
        borderRadius: '8px',
      }}>
        <div style={{
          position: 'absolute', top: '-14px', left: '50%', transform: 'translateX(-50%)', zIndex: 10,
          display: 'flex', gap: '3px', alignItems: 'center',
          background: 'var(--bg-dark)', padding: '2px 6px', borderRadius: '6px',
          border: '1px solid var(--gold-dim)', boxShadow: '0 2px 8px rgba(0,0,0,0.4)',
          whiteSpace: 'nowrap',
        }}>
          <span style={{ fontSize: '12px', color: 'var(--gold)', fontWeight: 700, letterSpacing: '0.5px', marginRight: '4px', textTransform: 'uppercase' }}>
            {WIDGET_NAMES[wid] || wid}
          </span>
          <button style={editBtnStyle(isFirst)} onClick={() => !isFirst && moveWidget(wid, 'up')} title="Move up">↑</button>
          <button style={editBtnStyle(isLast)} onClick={() => !isLast && moveWidget(wid, 'down')} title="Move down">↓</button>
          <button style={editBtnStyle(isLeftmost)} onClick={() => !isLeftmost && moveWidget(wid, 'toLeft')} title="Move left">←</button>
          <button style={editBtnStyle(isRightmost)} onClick={() => !isRightmost && moveWidget(wid, 'toRight')} title="Move right">→</button>
        </div>
        {children}
      </div>
    );
  };

  // ─── Widget content renderers ──────────────────────────
  const renderWidget = (wid) => {
    switch (wid) {
      case 'combat-stats':
        return wrapWidget(wid,
            <div style={{ display: 'grid', gridTemplateColumns: extraAttacks > 0 ? 'minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)', gap: '6px' }}>
              <div style={st.combatBox}>
                <span style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--text-dim)', letterSpacing: '1px', fontWeight: 600 }}>Prof</span>
                <span style={{ fontSize: '20px', fontWeight: 700, color: 'var(--gold)' }}>+{profBonus}</span>
              </div>
              <div style={st.combatBox}>
                <span style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--text-dim)', letterSpacing: '1px', fontWeight: 600 }}>Speed</span>
                <span style={{ fontSize: '20px', fontWeight: 700 }}>{char.speed}ft</span>
              </div>
              <Tip text="Roll Initiative — Click to roll 1d20 + DEX modifier to determine turn order in combat.">
                <div style={{ ...st.combatBox, cursor: 'pointer', borderColor: 'var(--gold)', boxShadow: 'inset 0 0 0 2px var(--gold-dim)' }} className="cc-skill"
                  onClick={() => doRollWithResult('Initiative', `1d20${initiative >= 0 ? '+' : ''}${initiative}`)}>
                  <span style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--gold)', letterSpacing: '1px', fontWeight: 700 }}>Initiative</span>
                  <span style={{ fontSize: '22px', fontWeight: 800, color: 'var(--gold)' }}>{initiative >= 0 ? `+${initiative}` : initiative}</span>
                </div>
              </Tip>
              {extraAttacks > 0 && (
                <Tip text={`You can attack ${extraAttacks + 1} times when you take the Attack action on your turn.`}>
                  <div style={{ ...st.combatBox, borderColor: '#4ade80' }}>
                    <span style={{ fontSize: '12px', textTransform: 'uppercase', color: '#4ade80', letterSpacing: '1px', fontWeight: 600 }}>Attacks</span>
                    <span style={{ fontSize: '20px', fontWeight: 700, color: '#4ade80' }}>{extraAttacks + 1}</span>
                  </div>
                </Tip>
              )}
            </div>
        );

      case 'saving-throws':
        return wrapWidget(wid,
            <div style={st.sideCard}>
              <div style={st.sideLabel}>Saving Throws</div>
              {ABILITIES.map(ab => <SaveRow key={ab} ab={ab} />)}
            </div>
        );

      case 'senses':
        return wrapWidget(wid,
            <div style={st.sideCard}>
              <div style={st.sideLabel}>Senses</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {[
                  { label: 'Passive Perception', value: passivePerception },
                  { label: 'Passive Investigation', value: passiveInvestigation },
                  { label: 'Passive Insight', value: passiveInsight },
                ].map(p => (
                  <div key={p.label} style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
                    <span style={{ width: '26px', height: '26px', borderRadius: '4px', background: 'var(--surface)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '13px', color: 'var(--gold)', flexShrink: 0 }}>{p.value}</span>
                    <span style={{ color: 'var(--text-dim)' }}>{p.label}</span>
                  </div>
                ))}
              </div>
            </div>
        );

      case 'proficiencies':
        return wrapWidget(wid,
            <div style={st.sideCard}>
              <div style={st.sideLabel}>Proficiencies</div>
              {char.languages?.length > 0 && (
                <div style={{ marginBottom: '8px' }}>
                  <div style={{ fontSize: '12px', color: 'var(--text-dim)', textTransform: 'uppercase', marginBottom: '4px' }}>Languages</div>
                  <div style={{ fontSize: '12px', color: 'var(--text)' }}>{char.languages.join(', ')}</div>
                </div>
              )}
              {char.toolProficiencies?.length > 0 && (
                <div>
                  <div style={{ fontSize: '12px', color: 'var(--text-dim)', textTransform: 'uppercase', marginBottom: '4px' }}>Tools</div>
                  <div style={{ fontSize: '12px', color: 'var(--text)' }}>{char.toolProficiencies.join(', ')}</div>
                </div>
              )}
            </div>
        );

      case 'conditions':
        return wrapWidget(wid,
            <div style={st.sideCard}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={st.sideLabel}>Conditions</div>
                <button onClick={() => setShowConditionPicker(!showConditionPicker)}
                  style={{ fontSize: '11px', padding: '1px 6px', borderRadius: '4px', background: showConditionPicker ? '#3a1a1a' : 'var(--surface)', border: `1px solid ${showConditionPicker ? '#6a2a2a' : 'var(--border)'}`, color: showConditionPicker ? '#f87171' : 'var(--text-dim)', cursor: 'pointer' }}>
                  {showConditionPicker ? '▴ Close' : '+ Edit'}
                </button>
              </div>
              {activeConditions.length > 0 ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '4px' }}>
                  {activeConditions.map(cond => {
                    const effect = CONDITION_EFFECTS[cond];
                    return (
                      <Tip key={cond} text={effect?.desc || cond}>
                        <span style={{ fontSize: '12px', padding: '3px 8px', borderRadius: '4px', background: '#3a1a1a', border: '1px solid #6a2a2a', color: '#f87171', display: 'flex', alignItems: 'center', gap: '4px', cursor: 'default' }}>
                          {cond}
                          <button onClick={() => updateField('activeConditions', activeConditions.filter(c => c !== cond))}
                            style={{ background: 'none', border: 'none', color: '#f87171', cursor: 'pointer', fontSize: '12px', padding: 0, lineHeight: 1, opacity: 0.7 }}>×</button>
                        </span>
                      </Tip>
                    );
                  })}
                </div>
              ) : (
                <div style={{ fontSize: '11px', color: 'var(--text-dim)', fontStyle: 'italic' }}>No active conditions</div>
              )}
              {/* Effects summary */}
              {activeConditions.length > 0 && (
                <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '4px', borderTop: '1px solid var(--border)', paddingTop: '4px' }}>
                  {hasAttackDisadvantage && <div style={{ color: '#f87171' }}>Disadvantage on attack rolls</div>}
                  {hasAbilityDisadvantage && <div style={{ color: '#f87171' }}>Disadvantage on ability checks</div>}
                  {activeConditions.some(c => CONDITION_EFFECTS[c]?.autoFail) && <div style={{ color: '#f87171' }}>Auto-fail STR/DEX saves</div>}
                  {activeConditions.some(c => CONDITION_EFFECTS[c]?.dexSaves === 'disadvantage') && <div style={{ color: '#f87171' }}>Disadvantage on DEX saves</div>}
                  {hasAttackAdvantage && <div style={{ color: '#4ade80' }}>Advantage on attack rolls</div>}
                </div>
              )}
              {/* Picker */}
              {showConditionPicker && (
                <div style={{ marginTop: '6px', padding: '8px', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '6px' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                    {ALL_CONDITIONS.map(cond => {
                      const isActive = activeConditions.includes(cond);
                      const effect = CONDITION_EFFECTS[cond];
                      return (
                        <Tip key={cond} text={effect?.desc || cond}>
                          <button
                            onClick={() => {
                              if (isActive) updateField('activeConditions', activeConditions.filter(c => c !== cond));
                              else updateField('activeConditions', [...activeConditions, cond]);
                            }}
                            className="cc-skill"
                            style={{
                              fontSize: '11px', padding: '3px 8px', borderRadius: '4px', cursor: 'pointer',
                              background: isActive ? '#3a1a1a' : 'var(--surface)',
                              border: `1px solid ${isActive ? '#6a2a2a' : 'var(--border)'}`,
                              color: isActive ? '#f87171' : 'var(--text-dim)',
                            }}>
                            {isActive ? '✓ ' : ''}{cond}
                          </button>
                        </Tip>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
        );

      case 'defenses': {
        const DAMAGE_TYPES = ['Acid', 'Bludgeoning', 'Cold', 'Fire', 'Force', 'Lightning', 'Necrotic', 'Piercing', 'Poison', 'Psychic', 'Radiant', 'Slashing', 'Thunder'];
        const CONDITIONS = ['Blinded', 'Charmed', 'Deafened', 'Exhaustion', 'Frightened', 'Grappled', 'Incapacitated', 'Invisible', 'Magical Sleep', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone', 'Restrained', 'Stunned', 'Unconscious'];
        const ALL_OPTIONS = [...DAMAGE_TYPES, '—', ...CONDITIONS];
        const sections = [
          { label: 'Resistances', items: allResistances, color: '#4ade80', bg: '#1a3a1a', border: '#2a6a2a', field: 'customResistances' },
          { label: 'Immunities', items: allImmunities, color: '#60b0e0', bg: '#1a2a3a', border: '#2a5a8a', field: 'customImmunities' },
          { label: 'Vulnerabilities', items: allVulnerabilities, color: '#f87171', bg: '#3a1a1a', border: '#6a2a2a', field: 'customVulnerabilities' },
        ];
        return wrapWidget(wid,
            <div style={st.sideCard}>
              <div style={st.sideLabel}>Defenses</div>
              {sections.map(section => (
                <div key={section.label} style={{ marginBottom: '6px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ fontSize: '11px', color: section.color, textTransform: 'uppercase', marginBottom: '3px', fontWeight: 600 }}>{section.label}</div>
                    <button
                      onClick={() => setDefensePicker(defensePicker?.field === section.field ? null : section)}
                      style={{ fontSize: '11px', padding: '1px 6px', borderRadius: '4px', background: defensePicker?.field === section.field ? section.bg : 'var(--surface)', border: `1px solid ${section.border}`, color: section.color, cursor: 'pointer', opacity: 0.8 }}>
                      {defensePicker?.field === section.field ? '▴ Close' : '+ Edit'}
                    </button>
                  </div>
                  {section.items.length > 0 ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '4px' }}>
                      {section.items.map(r => {
                        const isCustom = (char[section.field] || []).includes(r);
                        return (
                          <span key={r} style={{ fontSize: '12px', padding: '2px 8px', borderRadius: '4px', background: section.bg, border: `1px solid ${section.border}`, color: section.color, display: 'flex', alignItems: 'center', gap: '4px' }}>
                            {r}
                            {isCustom && (
                              <button onClick={() => updateField(section.field, (char[section.field] || []).filter(x => x !== r))}
                                style={{ background: 'none', border: 'none', color: section.color, cursor: 'pointer', fontSize: '12px', padding: 0, lineHeight: 1, opacity: 0.7 }}>×</button>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  ) : (
                    <div style={{ fontSize: '11px', color: 'var(--text-dim)', fontStyle: 'italic', marginBottom: '4px' }}>None</div>
                  )}
                  {/* Picker panel */}
                  {defensePicker?.field === section.field && (
                    <div style={{ marginTop: '4px', padding: '8px', background: 'var(--bg-card)', border: `1px solid ${section.border}`, borderRadius: '6px', maxHeight: '200px', overflowY: 'auto' }}>
                      <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Damage Types</div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginBottom: '8px' }}>
                        {DAMAGE_TYPES.map(dt => {
                          const customList = char[section.field] || [];
                          const isActive = customList.includes(dt);
                          const isRacial = section.items.includes(dt) && !isActive;
                          return (
                            <button key={dt}
                              onClick={() => {
                                if (isRacial) return;
                                if (isActive) updateField(section.field, customList.filter(x => x !== dt));
                                else updateField(section.field, [...customList, dt]);
                              }}
                              className="cc-skill"
                              style={{
                                fontSize: '11px', padding: '3px 8px', borderRadius: '4px', cursor: isRacial ? 'default' : 'pointer',
                                background: isActive || isRacial ? section.bg : 'var(--surface)',
                                border: `1px solid ${isActive || isRacial ? section.border : 'var(--border)'}`,
                                color: isActive || isRacial ? section.color : 'var(--text-dim)',
                                opacity: isRacial ? 0.5 : 1,
                              }}
                              title={isRacial ? 'Granted by race/class' : isActive ? 'Click to remove' : 'Click to add'}>
                              {isRacial ? '★ ' : isActive ? '✓ ' : ''}{dt}
                            </button>
                          );
                        })}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Conditions</div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                        {CONDITIONS.map(cond => {
                          const customList = char[section.field] || [];
                          const isActive = customList.includes(cond);
                          const isRacial = section.items.includes(cond) && !isActive;
                          return (
                            <button key={cond}
                              onClick={() => {
                                if (isRacial) return;
                                if (isActive) updateField(section.field, customList.filter(x => x !== cond));
                                else updateField(section.field, [...customList, cond]);
                              }}
                              className="cc-skill"
                              style={{
                                fontSize: '11px', padding: '3px 8px', borderRadius: '4px', cursor: isRacial ? 'default' : 'pointer',
                                background: isActive || isRacial ? section.bg : 'var(--surface)',
                                border: `1px solid ${isActive || isRacial ? section.border : 'var(--border)'}`,
                                color: isActive || isRacial ? section.color : 'var(--text-dim)',
                                opacity: isRacial ? 0.5 : 1,
                              }}
                              title={isRacial ? 'Granted by race/class' : isActive ? 'Click to remove' : 'Click to add'}>
                              {isRacial ? '★ ' : isActive ? '✓ ' : ''}{cond}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
        );
      }

      case 'attunement': {
        const maxAttune = 3;
        return wrapWidget(wid,
            <div style={st.sideCard}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={st.sideLabel}>Attunement</div>
                <span style={{ fontSize: '12px', color: attunedItems.length >= maxAttune ? '#f87171' : 'var(--text-dim)' }}>{attunedItems.length}/{maxAttune}</span>
              </div>
              {attunedItems.length === 0 ? (
                <div style={{ fontSize: '12px', color: 'var(--text-dim)', fontStyle: 'italic' }}>No attuned items</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {attunedItems.map((item, i) => {
                    const cached = equipCache.current[item];
                    return (
                      <div key={i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 8px', borderRadius: '4px', background: 'var(--surface)', border: '1px solid var(--border)' }}>
                        <span style={{ fontSize: '12px', color: cached ? rarityColor(cached.rarity) : 'var(--text)', fontWeight: 500 }}>{item}</span>
                        <button onClick={() => {
                          const newAttuned = attunedItems.filter((_, j) => j !== i);
                          updateField('attunedItems', newAttuned);
                        }} style={{ background: 'none', border: 'none', color: '#f87171', cursor: 'pointer', fontSize: '14px', padding: '0 4px' }}>×</button>
                      </div>
                    );
                  })}
                </div>
              )}
              {/* Attune from equipped magic items */}
              {attunedItems.length < maxAttune && (() => {
                const magicEquipped = (char.equippedItems || [])
                  .filter(name => {
                    const c = equipCache.current[name];
                    return c?.magical && !attunedItems.includes(name);
                  });
                if (magicEquipped.length === 0) return null;
                return (
                  <div style={{ marginTop: '6px', borderTop: '1px solid var(--border)', paddingTop: '6px' }}>
                    <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginBottom: '4px' }}>Attune equipped item:</div>
                    {magicEquipped.map(name => {
                      const c = equipCache.current[name];
                      return (
                        <button key={name} className="cc-skill" onClick={() => updateField('attunedItems', [...attunedItems, name])}
                          style={{ display: 'block', width: '100%', textAlign: 'left', fontSize: '12px', padding: '3px 8px', marginBottom: '2px', borderRadius: '4px', background: 'var(--surface)', border: '1px solid var(--border)', color: rarityColor(c?.rarity), cursor: 'pointer' }}>
                          + {name}
                        </button>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
        );
      }

      case 'carrying': {
        const totalWeight = (char.equipment || []).reduce((sum, name) => {
          const cached = equipCache.current[name];
          if (!cached?.weight) return sum;
          const w = parseFloat(cached.weight);
          return sum + (isNaN(w) ? 0 : w);
        }, 0);
        const pct = Math.min(100, (totalWeight / carryCapacity) * 100);
        const encumbered = totalWeight > carryCapacity;
        const nearLimit = pct > 75;
        return wrapWidget(wid,
            <div style={st.sideCard}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <div style={st.sideLabel}>Carrying Capacity</div>
                <span style={{ fontSize: '12px', color: encumbered ? '#f87171' : nearLimit ? '#fbbf24' : 'var(--text-dim)', fontWeight: 600 }}>
                  {totalWeight.toFixed(1)} / {carryCapacity} lb.
                </span>
              </div>
              <div style={{ height: '8px', background: 'var(--surface)', borderRadius: '4px', overflow: 'hidden', border: '1px solid var(--border)' }}>
                <div style={{
                  height: '100%', borderRadius: '4px', transition: 'width 0.3s',
                  width: `${Math.max(1, pct)}%`,
                  background: encumbered ? '#f87171' : nearLimit ? '#fbbf24' : 'var(--gold)',
                }} />
              </div>
              {encumbered && (
                <div style={{ fontSize: '11px', color: '#f87171', fontWeight: 600, marginTop: '4px' }}>
                  Encumbered! Speed reduced by 10 ft.
                </div>
              )}
            </div>
        );
      }

      case 'currency': {
        const cur = char.currency || {};
        const coins = [
          { key: 'cp', label: 'CP', color: '#b87333', val: cur.cp || 0 },
          { key: 'sp', label: 'SP', color: '#c0c0c0', val: cur.sp || 0 },
          { key: 'ep', label: 'EP', color: '#8a9a5b', val: cur.ep || 0 },
          { key: 'gp', label: 'GP', color: 'var(--gold)', val: cur.gp ?? char.gold ?? 0 },
          { key: 'pp', label: 'PP', color: '#e5e4e2', val: cur.pp || 0 },
        ];
        // Conversion rates: cp→sp (10:1), sp→gp (10:1), ep→gp (2:1), gp→pp (10:1)
        const conversions = [
          { from: 'cp', to: 'sp', rate: 10, label: '10 CP → 1 SP' },
          { from: 'sp', to: 'cp', rate: 1, gives: 10, label: '1 SP → 10 CP' },
          { from: 'sp', to: 'gp', rate: 10, label: '10 SP → 1 GP' },
          { from: 'gp', to: 'sp', rate: 1, gives: 10, label: '1 GP → 10 SP' },
          { from: 'ep', to: 'gp', rate: 2, label: '2 EP → 1 GP' },
          { from: 'gp', to: 'ep', rate: 1, gives: 2, label: '1 GP → 2 EP' },
          { from: 'gp', to: 'pp', rate: 10, label: '10 GP → 1 PP' },
          { from: 'pp', to: 'gp', rate: 1, gives: 10, label: '1 PP → 10 GP' },
        ];
        const doConvert = (conv) => {
          const c = { ...(char.currency || {}) };
          const fromVal = c[conv.from] || 0;
          if (fromVal < conv.rate) return;
          c[conv.from] = fromVal - conv.rate;
          c[conv.to] = (c[conv.to] || 0) + (conv.gives || 1);
          updateField('currency', c);
        };
        const totalGP = ((cur.cp || 0) / 100) + ((cur.sp || 0) / 10) + ((cur.ep || 0) / 2) + (cur.gp ?? char.gold ?? 0) + ((cur.pp || 0) * 10);
        return wrapWidget(wid,
            <div style={st.sideCard}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={st.sideLabel}>Currency</div>
                <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>Total: <strong style={{ color: 'var(--gold)' }}>{totalGP.toFixed(1)} GP</strong></span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
                {coins.map(c => (
                  <div key={c.key} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 700, color: c.color }}>{c.label}</span>
                    <NumInput
                      min={0}
                      value={c.val}
                      onChange={v => {
                        updateField('currency', { ...(char.currency || {}), [c.key]: v });
                      }}
                      style={{ width: '52px', textAlign: 'center', padding: '3px 4px', fontSize: '13px', fontWeight: 700, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '4px', color: c.color }}
                    />
                  </div>
                ))}
              </div>
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: '6px' }}>
                <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', marginBottom: '4px', fontWeight: 600 }}>Convert</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                  {conversions.map(conv => {
                    const fromVal = (char.currency || {})[conv.from] || 0;
                    const canConvert = fromVal >= conv.rate;
                    return (
                      <button key={conv.label} onClick={() => doConvert(conv)} disabled={!canConvert}
                        style={{
                          fontSize: '12px', padding: '3px 7px', borderRadius: '4px', cursor: canConvert ? 'pointer' : 'default',
                          background: canConvert ? 'var(--surface)' : 'transparent',
                          border: `1px solid ${canConvert ? 'var(--border)' : 'var(--surface)'}`,
                          color: canConvert ? 'var(--text)' : 'var(--text-dim)',
                          opacity: canConvert ? 1 : 0.4,
                        }}>
                        {conv.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
        );
      }

      case 'skills':
        return wrapWidget(wid,
            <div style={st.sideCard}>
              <div style={st.sideLabel}>Skills</div>
              {SKILLS.map(skill => <SkillRow key={skill.name} skill={skill} />)}
            </div>
        );

      case 'xp-bar':
        // Only show if leveling method is XP
        if (char.levelingMethod !== 'xp') return null;
        {
          const currentXp = char.experiencePoints || 0;
          const currentLevelXp = xpForLevel(char.level || 1);
          const nextLevelXp = (char.level || 1) < 20 ? xpForLevel((char.level || 1) + 1) : xpForLevel(20);
          const progress = nextLevelXp > currentLevelXp ? Math.min(100, ((currentXp - currentLevelXp) / (nextLevelXp - currentLevelXp)) * 100) : 100;
          const readyToLevel = currentXp >= nextLevelXp && (char.level || 1) < 20;
          return wrapWidget(wid,
              <div style={{ background: 'var(--bg-card)', border: `1px solid ${readyToLevel ? 'var(--gold)' : 'var(--border)'}`, borderRadius: '8px', padding: '14px 16px', boxShadow: readyToLevel ? '0 0 12px rgba(201,162,39,0.2)' : 'none' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <span style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1.5px', color: 'var(--text-dim)', fontWeight: 600 }}>Experience Points</span>
                  <span style={{ fontWeight: 700, fontSize: '16px', color: 'var(--gold)' }}>
                    Level {char.level || 1}
                  </span>
                </div>

                {/* XP Progress Bar */}
                <div style={{ position: 'relative', height: '18px', background: 'var(--surface)', borderRadius: '9px', overflow: 'hidden', border: '1px solid var(--border)', marginBottom: '10px' }}>
                  <div style={{
                    height: '100%', borderRadius: '9px', transition: 'width 0.4s ease',
                    background: readyToLevel ? 'linear-gradient(90deg, var(--gold), #e6cc80)' : 'linear-gradient(90deg, #5a4a1a, var(--gold))',
                    width: `${Math.max(2, progress)}%`,
                  }} />
                  <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px', fontWeight: 700, color: 'var(--text)', textShadow: '0 1px 2px rgba(0,0,0,0.6)' }}>
                    {currentXp.toLocaleString()} / {nextLevelXp.toLocaleString()} XP
                  </span>
                </div>

                {/* Ready to level up notice + button */}
                {readyToLevel && (
                  <div style={{ textAlign: 'center', marginBottom: '8px' }}>
                    <div style={{ fontSize: '12px', color: '#4ade80', fontWeight: 600, marginBottom: '6px', animation: 'pulse 2s infinite' }}>
                      Ready to level up!
                    </div>
                    <button className="btn" style={{ padding: '6px 20px', fontSize: '13px', background: 'linear-gradient(135deg, #1a3a1a, #2a5a2a)', border: '1px solid #4ade80', color: '#4ade80', fontWeight: 700 }}
                      onClick={() => setLevelUpModal({ targetClass: charClasses[0]?.class || char.class, isNew: false, subclass: '', useAvg: true })}>
                      Level Up to {(char.level || 1) + 1}
                    </button>
                  </div>
                )}

                {/* Add/Remove XP controls */}
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <input
                    type="number" min={0} placeholder="XP"
                    value={xpDelta} onChange={e => setXpDelta(e.target.value)}
                    style={{ width: '80px', textAlign: 'center', padding: '5px 6px', fontSize: '13px' }}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        const d = parseInt(xpDelta) || 0;
                        if (d > 0) { updateField('experiencePoints', currentXp + d); setXpDelta(''); }
                      }
                    }}
                  />
                  <button className="btn" style={{ padding: '5px 14px', fontSize: '12px', background: '#1a3a1a', border: '1px solid #2a6a2a', color: '#4ade80' }}
                    onClick={() => { const d = parseInt(xpDelta) || 0; if (d > 0) { updateField('experiencePoints', currentXp + d); setXpDelta(''); } }}>
                    + Add
                  </button>
                  <button className="btn" style={{ padding: '5px 14px', fontSize: '12px', background: '#3a1a1a', border: '1px solid #6a2a2a', color: '#f87171' }}
                    onClick={() => { const d = parseInt(xpDelta) || 0; if (d > 0) { updateField('experiencePoints', Math.max(0, currentXp - d)); setXpDelta(''); } }}>
                    - Remove
                  </button>
                </div>

                {/* Level thresholds hint */}
                <div style={{ fontSize: '12px', color: 'var(--text-dim)', marginTop: '8px', display: 'flex', justifyContent: 'space-between' }}>
                  <span>Lv {char.level}: {currentLevelXp.toLocaleString()}</span>
                  {(char.level || 1) < 20 && <span>Lv {(char.level || 1) + 1}: {nextLevelXp.toLocaleString()}</span>}
                </div>
              </div>
          );
        }

      case 'hp-section':
        return wrapWidget(wid,
            <div style={{ display: 'flex', gap: '12px', marginBottom: '16px', alignItems: 'stretch', flexWrap: 'wrap' }}>
              {/* AC Box */}
              <div style={{ ...st.combatBox, minWidth: '90px' }}>
                <span style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--text-dim)', letterSpacing: '1px', fontWeight: 600 }}>Armor</span>
                <span style={{ fontSize: '32px', fontWeight: 700, lineHeight: 1 }}>{char.armorClass}</span>
                <span style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--text-dim)', letterSpacing: '1px' }}>Class</span>
              </div>

              {/* HP */}
              <div style={{ flex: 1, minWidth: '260px', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '8px', padding: '12px 16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <span style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1.5px', color: 'var(--text-dim)', fontWeight: 600 }}>Hit Points</span>
                  <span style={{ fontWeight: 700, fontSize: '18px', color: hpColor(char.currentHp, char.maxHp) }}>
                    {char.currentHp} <span style={{ color: 'var(--text-dim)', fontWeight: 400, fontSize: '14px' }}>/</span> {char.maxHp}
                    {char.temporaryHp > 0 && <span style={{ color: '#60b0e0', fontSize: '13px', fontWeight: 400 }}> +{char.temporaryHp}</span>}
                  </span>
                </div>
                <div className="hp-bar-wrap" style={{ height: '10px', marginBottom: '10px' }}>
                  <div className="hp-bar-fill" style={{
                    width: `${Math.max(0, (char.currentHp / char.maxHp) * 100)}%`,
                    background: hpColor(char.currentHp, char.maxHp),
                  }} />
                </div>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <input
                    type="number" min={0} placeholder="0"
                    value={hpDelta} onChange={e => setHpDelta(e.target.value)}
                    style={{ width: '56px', textAlign: 'center', padding: '4px 6px', fontSize: '13px' }}
                    onKeyDown={e => { if (e.key === 'Enter') applyHp(1); }}
                  />
                  <button className="btn btn-danger" style={{ padding: '4px 12px', fontSize: '12px' }} onClick={() => applyHp(-1)}>Damage</button>
                  <button className="btn" style={{ padding: '4px 12px', fontSize: '12px', background: 'var(--green)', color: 'var(--text)' }} onClick={() => applyHp(1)}>Heal</button>
                </div>
              </div>

              {/* Death Saves */}
              <div style={{ ...st.combatBox, minWidth: '160px', justifyContent: 'center', gap: '8px', padding: '12px 16px' }}>
                <span style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--text-dim)', letterSpacing: '1px', fontWeight: 600 }}>Death Saves</span>
                {/* Successes */}
                {(() => {
                  const successes = char.deathSaveSuccesses || 0;
                  return (
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <button onClick={() => { if (successes <= 0) return; updateField('deathSaveSuccesses', successes - 1); }}
                        className="cc-skill"
                        style={{ width: '24px', height: '24px', borderRadius: '6px', cursor: successes > 0 ? 'pointer' : 'default', background: successes > 0 ? '#3a1a1a' : 'var(--surface)', border: `1px solid ${successes > 0 ? '#6a2a2a' : 'var(--border)'}`, color: successes > 0 ? '#f87171' : 'var(--text-dim)', fontSize: '14px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: successes > 0 ? 1 : 0.3, padding: 0 }}
                        title="Remove success">−</button>
                      {[1, 2, 3].map(n => (
                        <span key={`s${n}`} style={{
                          width: '16px', height: '16px', borderRadius: '50%',
                          background: n <= successes ? '#4ade80' : 'transparent',
                          border: `2px solid ${n <= successes ? '#4ade80' : '#4a6a4a'}`,
                          transition: 'all 0.15s',
                          boxShadow: n <= successes ? '0 0 6px rgba(74,222,128,0.4)' : 'none',
                        }} />
                      ))}
                      <button onClick={() => { if (successes >= 3) return; updateField('deathSaveSuccesses', successes + 1); }}
                        className="cc-skill"
                        style={{ width: '24px', height: '24px', borderRadius: '6px', cursor: successes < 3 ? 'pointer' : 'default', background: successes < 3 ? '#1a3a1a' : 'var(--surface)', border: `1px solid ${successes < 3 ? '#2a6a2a' : 'var(--border)'}`, color: successes < 3 ? '#4ade80' : 'var(--text-dim)', fontSize: '14px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: successes < 3 ? 1 : 0.3, padding: 0 }}
                        title="Add success">+</button>
                      <span style={{ fontSize: '11px', color: '#4ade80', fontWeight: 600, minWidth: '12px' }}>S</span>
                    </div>
                  );
                })()}
                {/* Failures */}
                {(() => {
                  const failures = char.deathSaveFailures || 0;
                  return (
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <button onClick={() => { if (failures <= 0) return; updateField('deathSaveFailures', failures - 1); }}
                        className="cc-skill"
                        style={{ width: '24px', height: '24px', borderRadius: '6px', cursor: failures > 0 ? 'pointer' : 'default', background: failures > 0 ? '#1a3a1a' : 'var(--surface)', border: `1px solid ${failures > 0 ? '#2a6a2a' : 'var(--border)'}`, color: failures > 0 ? '#4ade80' : 'var(--text-dim)', fontSize: '14px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: failures > 0 ? 1 : 0.3, padding: 0 }}
                        title="Remove failure">−</button>
                      {[1, 2, 3].map(n => (
                        <span key={`f${n}`} style={{
                          width: '16px', height: '16px', borderRadius: '50%',
                          background: n <= failures ? '#f87171' : 'transparent',
                          border: `2px solid ${n <= failures ? '#f87171' : '#6a4a4a'}`,
                          transition: 'all 0.15s',
                          boxShadow: n <= failures ? '0 0 6px rgba(248,113,113,0.4)' : 'none',
                        }} />
                      ))}
                      <button onClick={() => { if (failures >= 3) return; updateField('deathSaveFailures', failures + 1); }}
                        className="cc-skill"
                        style={{ width: '24px', height: '24px', borderRadius: '6px', cursor: failures < 3 ? 'pointer' : 'default', background: failures < 3 ? '#3a1a1a' : 'var(--surface)', border: `1px solid ${failures < 3 ? '#6a2a2a' : 'var(--border)'}`, color: failures < 3 ? '#f87171' : 'var(--text-dim)', fontSize: '14px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: failures < 3 ? 1 : 0.3, padding: 0 }}
                        title="Add failure">+</button>
                      <span style={{ fontSize: '11px', color: '#f87171', fontWeight: 600, minWidth: '12px' }}>F</span>
                    </div>
                  );
                })()}
                {/* Reset button */}
                {((char.deathSaveSuccesses || 0) > 0 || (char.deathSaveFailures || 0) > 0) && (
                  <button
                    onClick={() => updateChar(prev => ({ ...prev, deathSaveSuccesses: 0, deathSaveFailures: 0 }))}
                    style={{ fontSize: '11px', color: 'var(--text-dim)', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '4px', cursor: 'pointer', padding: '2px 10px' }}>
                    Reset
                  </button>
                )}
              </div>

              {/* Hit Dice */}
              <div style={{ ...st.combatBox, minWidth: '80px', justifyContent: 'center', gap: '4px' }}>
                <span style={{ fontSize: '12px', textTransform: 'uppercase', color: 'var(--text-dim)', letterSpacing: '1px', fontWeight: 600 }}>Hit Dice</span>
                <span style={{ fontSize: '18px', fontWeight: 700, color: 'var(--gold)' }}>{char.hitDiceRemaining ?? char.level}</span>
                <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>{formatHitDice(char) || char.hitDice || HIT_DICE[char.class] || 'd8'}</span>
              </div>
            </div>

        );

      case 'tabs-section':
        return wrapWidget(wid,
          <>
            <div style={st.tabBar}>
              {tabs.map(t => (
                <button key={t} onClick={() => selectTab(t)} style={st.tab(shownTab === t)}>
                  {t === 'features' ? 'Features & Traits' : t === 'subclass' ? 'Subclass' : t}
                </button>
              ))}
            </div>
            {shownTab === 'actions' && renderActionsTab()}
            {shownTab === 'spells' && renderSpellsTab()}
            {shownTab === 'inventory' && renderInventoryTab()}
            {shownTab === 'features' && renderFeaturesTab()}
            {shownTab === 'subclass' && renderSubclassTab()}
            {shownTab === 'progression' && renderProgressionTab()}
            {shownTab === 'background' && renderBackgroundTab()}
            {shownTab === 'notes' && renderNotesTab()}
          </>
        );

      default: return null;
    }
  };

  // ─── Tab renderers ──────────────────────────────────
  const renderActionsTab = () => {
    const spellMod = modVal(scores[primaryCastAbility] ?? 10);
    const attackSpells = spellData.filter(sp => sp.damage || sp.attackType || sp.savingThrow);
    const strMod = modVal(scores.strength ?? 10);

    // Martial Arts (Monk): the die scales with MONK level (not total level), and unarmed
    // strikes and monk weapons may use DEX instead of STR.
    const monkLevel = charClasses.find(c => c.class === 'Monk')?.level || 0;
    const unarmedDie = monkLevel ? martialArtsDie(monkLevel, char.ruleset) : (featSet.has('Tavern Brawler') ? '1d4' : '1');
    const unarmedMod = monkLevel ? Math.max(strMod, dexMod) : strMod;
    const unarmedStat = monkLevel && dexMod > strMod ? 'DEX' : 'STR';
    const unarmedRollFormula = `${unarmedDie === '1' ? '1d1' : unarmedDie}+${unarmedMod}`;
    // Monk weapons (PHB p.78): shortswords and simple melee weapons without Two-Handed or Heavy.
    const isMonkWeapon = (wpn) => {
      const props = (wpn.properties || []).map(p => p.toLowerCase());
      const sub = (wpn.subcategory || '').toLowerCase();
      if (/shortsword/i.test(wpn.name || '')) return true;
      return sub.includes('simple') && sub.includes('melee') && !props.some(p => p.includes('two-handed') || p.includes('heavy'));
    };

    // Class & subclass features surfaced here as usable actions/abilities (shared list)
    const classActions = classFeatureList;
    // Level in each class, so rollable features (Second Wind, Sneak Attack, …) scale correctly.
    const classLevelByName = {};
    charClasses.forEach(c => { classLevelByName[c.class] = c.level; });
    // Racial natural weapons (Aarakocra Talons, Lizardfolk Bite, …) as rollable attacks.
    const baseRace = (char.race || '').split(' (')[0];
    const naturalWeapons = NATURAL_WEAPONS[baseRace] || [];

    // Equipped weapons from cache
    const equippedWeapons = (char.equippedItems || [])
      .map(name => equipCache.current[name])
      .filter(item => item && item.category === 'weapon');

    const actionHeader = (
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.5fr)', gap: '0', fontSize: '12px', color: 'var(--text-dim)', textTransform: 'uppercase', padding: '4px 10px', letterSpacing: '0.5px', borderBottom: '1px solid var(--border)' }}>
        <span>Attack</span><span>Range</span><span>Hit</span><span>Damage</span>
      </div>
    );

    return (
      <div>
        {/* ── Weapon Attacks ── */}
        <div style={{ marginBottom: '16px' }}>
          <div style={{ fontSize: '12px', color: 'var(--gold)', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '1px', fontFamily: 'Cinzel, serif', display: 'flex', alignItems: 'center', gap: '8px' }}>
            Weapon Attacks
            {hasAttackDisadvantage && <span style={{ fontSize: '10px', color: '#f87171', padding: '1px 6px', borderRadius: '3px', background: '#3a1a1a', border: '1px solid #6a2a2a', textTransform: 'none', letterSpacing: 0 }}>Disadvantage</span>}
            {hasAttackAdvantage && <span style={{ fontSize: '10px', color: '#4ade80', padding: '1px 6px', borderRadius: '3px', background: '#1a3a1a', border: '1px solid #2a6a2a', textTransform: 'none', letterSpacing: 0 }}>Advantage</span>}
          </div>
          {actionHeader}

          {equippedWeapons.map((wpn, i) => {
            const isFinesse = wpn.properties?.some(p => p.toLowerCase().includes('finesse'));
            const isRanged = (wpn.subcategory || '').toLowerCase().includes('ranged');
            const needsAmmo = weaponNeedsAmmo(wpn);
            const rangeText = weaponRangeText(wpn.properties, isRanged);

            // Find EQUIPPED ammo items compatible with this weapon (handles homebrew ammoType)
            const equippedAmmo = needsAmmo ? (char.equippedItems || []).filter(name => ammoMatchesWeapon(name, wpn)) : [];
            // Selected ammo for this weapon (or first equipped)
            // The remembered pick only counts while it is still equipped — otherwise an
            // unequipped or used-up stack kept its bonus and blocked every shot.
            const rememberedAmmo = char.ammo?.selected?.[wpn.name];
            const selectedAmmo = (rememberedAmmo && equippedAmmo.includes(rememberedAmmo)) ? rememberedAmmo : (equippedAmmo[0] || null);
            const ammoCount = selectedAmmo ? (char.ammo?.[selectedAmmo] ?? defaultAmmoCount(selectedAmmo, equipCache.current[selectedAmmo])) : 0;
            // Ammo bonus (from +1/+2/+3 magical ammo)
            const ammoCached = selectedAmmo ? equipCache.current[selectedAmmo] : null;
            const ammoBonus = ammoCached?.bonus || 0;
            // The ammo's own dice ride along with the weapon's damage. Routed through
            // weaponDamageDice because ammoCached.bonus is ALREADY folded into dmgBonus —
            // raw concatenation would make magical ammo double-count its +N.
            const ammoDice = (needsAmmo && selectedAmmo && ammoCached?.damage) ? weaponDamageDice(ammoCached.damage) : null;
            const ammoSuffix = ammoDice ? `+${ammoDice}` : '';

            // Calculate hit/damage with weapon + ammo + fighting-style bonuses
            const abilityMod = isRanged ? dexMod : ((isFinesse || (monkLevel && isMonkWeapon(wpn))) ? Math.max(strMod, dexMod) : strMod);
            const isTwoHanded = wpn.properties?.some(p => p.toLowerCase().includes('two-handed'));
            const isVersatile = wpn.properties?.some(p => p.toLowerCase().includes('versatile'));
            const isLight = wpn.properties?.some(p => p.toLowerCase().includes('light'));
            // Versatile weapons carry their two-handed die in the property, e.g. "versatile (1d10)".
            // Strip any "+N" (that magic bonus is already counted in wpn.bonus/dmgBonus).
            const versatileDie = (() => {
              if (!isVersatile) return null;
              const prop = wpn.properties.find(p => p.toLowerCase().includes('versatile'));
              return prop?.match(/(\d+d\d+)/)?.[1] || null;
            })();
            const archeryBonus = (isRanged && fightingStyles.has('Archery')) ? 2 : 0;         // +2 ranged attack
            const duelingBonus = (!isRanged && !isTwoHanded && fightingStyles.has('Dueling')) ? 2 : 0; // +2 one-handed melee damage
            const gwfStyle = !isRanged && fightingStyles.has('Great Weapon Fighting');          // reroll 1s & 2s (two-handed grip only)
            const gwf1H = gwfStyle && isTwoHanded;   // a pure two-handed weapon's only roll
            const gwf2H = gwfStyle;                  // the versatile two-handed roll
            const twfApplies = !isRanged && isLight && fightingStyles.has('Two-Weapon Fighting'); // off-hand adds ability mod (already in dmgBonus here)
            const hitBonus = abilityMod + profBonus + (wpn.bonus || 0) + ammoBonus + archeryBonus;
            const dmgBonus = abilityMod + (wpn.bonus || 0) + ammoBonus + duelingBonus;
            const dmgBonus2H = dmgBonus - duelingBonus; // two-handed grip forfeits the Dueling style
            // Active weapon-rider spell buffs add their die to weapon damage.
            // weaponDamageFormula strips the magic +N baked into wpn.damage —
            // it is already counted in dmgBonus via wpn.bonus.
            const dmgFormula = weaponDamageFormula(wpn.damage, dmgBonus, riderDamageSuffix + ammoSuffix);
            const activeStyles = [
              archeryBonus && 'Archery', duelingBonus && 'Dueling',
              (gwfStyle && (isTwoHanded || isVersatile)) && 'Great Weapon', twfApplies && 'Two-Weapon',
            ].filter(Boolean);

            const useAmmo = () => {
              if (!needsAmmo || char.trackAmmo === false || !selectedAmmo) return;
              const current = char.ammo?.[selectedAmmo] ?? defaultAmmoCount(selectedAmmo, equipCache.current[selectedAmmo]);
              if (current <= 0) return;
              const newCount = current - 1;
              const newAmmo = { ...(char.ammo || {}), [selectedAmmo]: newCount };
              if (newCount <= 0) {
                // Remove empty ammo from equipment and equipped. Drop its count too, so
                // picking the same stack up again starts full instead of at 0.
                delete newAmmo[selectedAmmo];
                const newEquip = (char.equipment || []).filter(n => n !== selectedAmmo);
                const newEquipped = (char.equippedItems || []).filter(n => n !== selectedAmmo);
                updateChar(prev => ({ ...prev, ammo: newAmmo, equipment: newEquip, equippedItems: newEquipped }));
              } else {
                updateField('ammo', newAmmo);
              }
            };

            const selectAmmoForWeapon = (e, ammoName) => {
              e.stopPropagation();
              updateField('ammo', { ...(char.ammo || {}), selected: { ...(char.ammo?.selected || {}), [wpn.name]: ammoName } });
            };

            return (
              <div key={`wpn-${i}`} className="cc-skill"
                onClick={() => openItemPanel(wpn)}
                style={{
                  display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.5fr)', gap: '0',
                  padding: '8px 10px', cursor: 'pointer', borderBottom: '1px solid var(--surface)',
                  fontSize: '13px', alignItems: 'center',
                }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 500, color: wpn.rarity && wpn.rarity !== 'common' ? rarityColor(wpn.rarity) : undefined, display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {wpn.name}{wpn.bonus && !wpn.name.includes(`+${wpn.bonus}`) ? ` +${wpn.bonus}` : ''}
                    {(() => {
                      const baseName = wpn.name.replace(/^\+\d\s+/, '');
                      const mastery = wpn.mastery || WEAPON_MASTERY_MAP[baseName] || WEAPON_MASTERY_MAP[wpn.name];
                      // Weapon Mastery is a 2024-only feature; without this rider a 2014
                      // Fighter also sees the badge.
                      const hasMastery = mastery && hasWeaponMasteryClass;
                      if (!hasMastery) return null;
                      const masteryData = WEAPON_MASTERIES[mastery];
                      return (
                        <span title={masteryData?.desc || ''} style={{ fontSize: '9px', padding: '1px 5px', borderRadius: '3px', background: 'rgba(168, 85, 247, 0.15)', border: '1px solid rgba(168, 85, 247, 0.4)', color: '#c084fc', fontWeight: 600, letterSpacing: '0.5px', textTransform: 'uppercase', cursor: 'help' }}>
                          {mastery}
                        </span>
                      );
                    })()}
                    {activeStyles.map(s => (
                      <span key={s} title={`${s} Fighting Style`} style={{ fontSize: '9px', padding: '1px 5px', borderRadius: '3px', background: 'rgba(74, 222, 128, 0.12)', border: '1px solid rgba(74, 222, 128, 0.4)', color: '#4ade80', fontWeight: 600, letterSpacing: '0.5px', textTransform: 'uppercase' }}>
                        {s}
                      </span>
                    ))}
                    {activeRiders.map(name => (
                      <span key={name} title={`${name}: +${SPELL_WEAPON_RIDERS[name].die} ${SPELL_WEAPON_RIDERS[name].type} on hit`} style={{ fontSize: '9px', padding: '1px 5px', borderRadius: '3px', background: 'rgba(176, 126, 224, 0.15)', border: '1px solid rgba(176, 126, 224, 0.45)', color: '#b07ee0', fontWeight: 600, letterSpacing: '0.5px' }}>
                        {name} +{SPELL_WEAPON_RIDERS[name].die}
                      </span>
                    ))}
                  </div>
                  <div style={{ fontSize: '12px', color: 'var(--text-dim)', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span>{wpn.subcategory || 'Weapon'}</span>
                    {needsAmmo && char.trackAmmo !== false && (
                      equippedAmmo.length > 0 ? (
                        equippedAmmo.length > 1 ? (
                          <select
                            value={selectedAmmo || ''}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => selectAmmoForWeapon(e, e.target.value)}
                            style={{ fontSize: '11px', padding: '1px 4px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '3px', color: 'var(--text)', maxWidth: '140px' }}>
                            {equippedAmmo.map(a => (
                              <option key={a} value={a}>{a} ({char.ammo?.[a] ?? defaultAmmoCount(a, equipCache.current[a])})</option>
                            ))}
                          </select>
                        ) : (() => {
                          const ammoCached = equipCache.current[selectedAmmo];
                          const ammoRarity = ammoCached?.rarity && ammoCached.rarity !== 'common' ? ammoCached.rarity : null;
                          return (
                            <span style={{
                              color: ammoCount <= 0 ? '#f87171' : ammoCount <= 5 ? '#fbbf24' : (ammoRarity ? rarityColor(ammoRarity) : 'var(--text-dim)'),
                              fontWeight: 600,
                            }}>
                              {selectedAmmo}: {ammoCount}
                            </span>
                          );
                        })()
                      ) : (
                        <span style={{ color: '#f87171', fontSize: '11px', fontStyle: 'italic' }}>No ammo equipped</span>
                      )
                    )}
                  </div>
                </div>
                <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>{rangeText}</span>
                <span style={{ fontSize: '12px' }}>
                  <RollBtn label={`${wpn.name} Attack`} formula={`1d20+${hitBonus}`} onRoll={useAmmo}>
                    +{hitBonus}
                  </RollBtn>
                </span>
                <span style={{ fontSize: '12px', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                  {dmgFormula && (
                    <RollBtn label={`${wpn.name}${ammoDice ? ` + ${selectedAmmo}` : ''} Damage${versatileDie ? ' (1H)' : ''}`} formula={dmgFormula} type="damage" rerollLow={gwf1H}>
                      {versatileDie ? '1H: ' : ''}{dmgFormula}
                    </RollBtn>
                  )}
                  {versatileDie && (
                    <RollBtn label={`${wpn.name}${ammoDice ? ` + ${selectedAmmo}` : ''} Damage (2H)`} formula={`${versatileDie}+${dmgBonus2H}${riderDamageSuffix}${ammoSuffix}`} type="damage" rerollLow={gwf2H}>
                      2H: {versatileDie}+{dmgBonus2H}{riderDamageSuffix}{ammoSuffix}
                    </RollBtn>
                  )}
                  {wpn.damageType && <span style={{ color: 'var(--text-dim)', fontSize: '12px' }}>{wpn.damageType}</span>}
                </span>
              </div>
            );
          })}

          {/* Unarmed Strike */}
          <div className="cc-skill" style={{
            display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.5fr)', gap: '0',
            padding: '8px 10px', borderBottom: '1px solid var(--surface)',
            fontSize: '13px', alignItems: 'center', cursor: 'pointer',
          }}
            onClick={() => setSidePanel({ type: 'action', data: {
              name: 'Unarmed Strike',
              actionType: '1 Action',
              attackType: 'Melee Attack',
              toHit: unarmedMod + profBonus,
              damage: `${unarmedDie}+${unarmedMod}`,
              damageType: 'Bludgeoning',
              stat: unarmedStat,
              range: '5ft. Reach',
              proficient: true,
              description: `Instead of using a weapon to make a melee attack, you can use a punch, kick, head-butt, or similar forceful blow. In game terms, this is an Unarmed Strike—a melee attack that involves you using your body to damage, grapple, or shove a target within 5 feet of you.\n\nWhenever you use your Unarmed Strike, choose one of the following options for its effect.\n\nDamage. You make an attack roll against the target. Your bonus to the roll equals your Strength modifier plus your Proficiency Bonus. On a hit, the target takes Bludgeoning damage equal to 1 plus your Strength modifier.\n\nGrapple. The target must succeed on a Strength or Dexterity saving throw (it chooses which), or it has the Grappled condition. The DC for the saving throw and any escape attempts equals 8 plus your Strength modifier and Proficiency Bonus. This grapple is possible only if the target is no more than one size larger than you and if you have a hand free to grab it.\n\nShove. The target must succeed on a Strength or Dexterity saving throw (it chooses which), or you either push it 5 feet away or cause it to have the Prone condition. The DC for the saving throw equals 8 plus your Strength modifier and Proficiency Bonus. This shove is possible only if the target is no more than one size larger than you.`,
            }})}
          >
            <div>
              <div style={{ fontWeight: 500 }}>Unarmed Strike</div>
              <div style={{ fontSize: '12px', color: 'var(--text-dim)' }}>Melee Attack</div>
            </div>
            <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>5 ft.</span>
            <span style={{ fontSize: '12px' }}>
              <RollBtn label="Unarmed Strike Attack" formula={`1d20+${unarmedMod + profBonus}`}>
                +{unarmedMod + profBonus}
              </RollBtn>
            </span>
            <span style={{ fontSize: '12px' }}>
              <RollBtn label="Unarmed Strike Damage" formula={unarmedRollFormula}>
                {unarmedDie} + {unarmedMod}
              </RollBtn>
              {' '}<span style={{ color: 'var(--text-dim)', fontSize: '12px' }}>bludg.</span>
            </span>
          </div>

          {/* Racial natural weapons (Aarakocra Talons, Lizardfolk Bite, …) */}
          {naturalWeapons.map((nw) => {
            const nwMod = modVal(scores[nw.ability] ?? 10);
            return (
              <div key={`nat-${nw.name}`} className="cc-skill" style={{
                display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.5fr)', gap: '0',
                padding: '8px 10px', borderBottom: '1px solid var(--surface)',
                fontSize: '13px', alignItems: 'center', cursor: 'pointer',
              }}
                onClick={() => setSidePanel({ type: 'action', data: {
                  name: nw.name,
                  actionType: '1 Action',
                  attackType: 'Melee Attack',
                  toHit: nwMod + profBonus,
                  damage: `${nw.damage}+${nwMod}`,
                  damageType: nw.damageType,
                  stat: ABBR[nw.ability],
                  range: '5ft. Reach',
                  proficient: true,
                  description: `${nw.name} — a natural melee weapon attack from your ${baseRace} heritage. On a hit it deals ${nw.damage} + your ${ABBR[nw.ability]} modifier ${nw.damageType} damage.`,
                }})}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 500 }}>{nw.name}</div>
                  <div style={{ fontSize: '12px', color: 'var(--text-dim)' }}>Natural Weapon · {baseRace}</div>
                </div>
                <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>5 ft.</span>
                <span style={{ fontSize: '12px' }}>
                  <RollBtn label={`${nw.name} Attack`} formula={`1d20+${nwMod + profBonus}`}>
                    +{nwMod + profBonus}
                  </RollBtn>
                </span>
                <span style={{ fontSize: '12px' }}>
                  <RollBtn label={`${nw.name} Damage`} formula={`${nw.damage}+${nwMod}`} type="damage">
                    {nw.damage}+{nwMod}
                  </RollBtn>
                  {' '}<span style={{ color: 'var(--text-dim)', fontSize: '12px' }}>{nw.damageType}</span>
                </span>
              </div>
            );
          })}

          {equippedWeapons.length === 0 && naturalWeapons.length === 0 && (
            <div style={{ padding: '8px 10px', fontSize: '12px', color: 'var(--text-dim)', fontStyle: 'italic' }}>
              Equip weapons in the Inventory tab to see them here.
            </div>
          )}
        </div>

        {/* ── Spell Attacks ── */}
        {attackSpells.length > 0 && (
          <div style={{ marginBottom: '16px' }}>
            <div style={{ fontSize: '12px', color: 'var(--gold)', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '1px', fontFamily: 'Cinzel, serif' }}>
              Spell Attacks
            </div>
            {actionHeader}
            {attackSpells.map(sp => {
              const hitBonus = sp.attackType ? spellMod + profBonus : null;
              const saveDC = sp.savingThrow ? 8 + spellMod + profBonus : null;
              const canUpcast = sp.level > 0 && sp.damage && sp.scaling;
              const castLevel = upcastLevels[sp.name] || sp.level;
              const effectiveDamage = canUpcast ? getUpcastDamage(sp, castLevel) : cantripDamage(sp, char.level || 1);
              // Max spell slot level available
              const maxSlot = Math.max(spellSlotData ? spellSlotData.reduce((max, total, i) => total > 0 ? i + 1 : max, 0) : 0, pactData ? pactData.level : 0) || 9;
              return (
                <div key={sp._id} className="cc-skill"
                  onClick={() => openSpellPanel(sp)}
                  style={{
                    display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.5fr)', gap: '0',
                    padding: '8px 10px', cursor: 'pointer', borderBottom: '1px solid var(--surface)',
                    fontSize: '13px', alignItems: 'center',
                  }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 500, fontStyle: 'italic', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {sp.name}
                      {canUpcast && (
                        <select value={castLevel} onClick={e => e.stopPropagation()} onChange={e => { e.stopPropagation(); setUpcast(sp.name, parseInt(e.target.value)); }}
                          style={{ padding: '1px 4px', fontSize: '11px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '4px', color: castLevel > sp.level ? '#4ade80' : 'var(--text-dim)', cursor: 'pointer', fontWeight: 600 }}>
                          {Array.from({ length: maxSlot - sp.level + 1 }, (_, i) => sp.level + i).map(lvl => (
                            <option key={lvl} value={lvl}>{lvl === sp.level ? `Lv${lvl}` : `Lv${lvl} ↑`}</option>
                          ))}
                        </select>
                      )}
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-dim)' }}>
                      {sp.source === 'race' ? `Racial · ${sp.sourceRace}` : `${sp.level === 0 ? 'Cantrip' : `Level ${sp.level}`} · ${sp.school}`}
                      {canUpcast && castLevel > sp.level && <span style={{ color: '#4ade80', marginLeft: '4px' }}>→ Lv{castLevel}</span>}
                    </div>
                  </div>
                  <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>{sp.range}</span>
                  <span style={{ fontSize: '12px' }}>
                    {hitBonus !== null && (
                      <RollBtn label={`${sp.name} Attack`} formula={`1d20+${hitBonus}`}>
                        +{hitBonus}
                      </RollBtn>
                    )}
                    {saveDC !== null && <span style={{ color: 'var(--gold)' }}>DC {saveDC}</span>}
                    {hitBonus === null && saveDC === null && <span style={{ color: 'var(--text-dim)' }}>—</span>}
                  </span>
                  <span style={{ fontSize: '12px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    {effectiveDamage && (
                      <RollBtn label={`${sp.name} Damage${castLevel > sp.level ? ` (Lv${castLevel})` : ''}`} formula={effectiveDamage} type="damage">
                        {effectiveDamage}
                      </RollBtn>
                    )}
                    {sp.damageType && <span style={{ color: 'var(--text-dim)', fontSize: '12px' }}>{sp.damageType}</span>}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* ── Class Features & Actions ── */}
        {classActions.length > 0 && (
          <div style={{ marginBottom: '16px' }}>
            <div style={{ fontSize: '12px', color: 'var(--gold)', marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '1px', fontFamily: 'Cinzel, serif' }}>
              Class Features & Actions
            </div>
            {classActions.map((f, i) => (
              <div key={`feat-${i}`} className="cc-skill"
                onClick={() => setSidePanel({ type: 'action', data: {
                  name: f.name,
                  actionType: f.source ? `${f.source} Feature` : 'Feature',
                  description: f.desc || 'No description available.',
                } })}
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', padding: '8px 10px', cursor: 'pointer', borderBottom: '1px solid var(--surface)', fontSize: '13px' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 500 }}>{f.name}</div>
                  {f.desc && (
                    <div style={{ fontSize: '12px', color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.desc}</div>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                  {(() => {
                    const roll = featureRoll(f.name, { classLevel: classLevelByName[f.source] ?? f.level });
                    if (!roll) return null;
                    return (
                      <span onClick={e => e.stopPropagation()} title={roll.note || ''}>
                        <RollBtn label={roll.label} formula={roll.formula} type="damage">
                          {roll.formula}
                        </RollBtn>
                      </span>
                    );
                  })()}
                  {f.uses && (() => {
                    const remaining = char.featureUses?.[f.useKey] ?? f.uses.max;
                    const setUse = (v) => updateField('featureUses', { ...(char.featureUses || {}), [f.useKey]: Math.max(0, Math.min(f.uses.max, v)) });
                    const stepBtn = (enabled, color) => ({ width: '22px', height: '22px', borderRadius: '5px', cursor: enabled ? 'pointer' : 'default', background: 'var(--surface)', border: `1px solid ${enabled ? color : 'var(--border)'}`, color: enabled ? color : 'var(--text-dim)', fontSize: '14px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: enabled ? 1 : 0.4, lineHeight: 1 });
                    return (
                      <div onClick={e => e.stopPropagation()} title={`Recharges on a ${f.uses.recharge === 'short' ? 'short or long' : 'long'} rest`}
                        style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                        <button className="cc-skill" onClick={() => setUse(remaining - 1)} style={stepBtn(remaining > 0, '#f87171')}>−</button>
                        <span style={{ fontSize: '12px', fontWeight: 700, color: remaining > 0 ? 'var(--gold)' : '#f87171', minWidth: f.uses.unit ? '46px' : '30px', textAlign: 'center' }}>{remaining}/{f.uses.max}{f.uses.unit ? ` ${f.uses.unit}` : ''}</span>
                        <button className="cc-skill" onClick={() => setUse(remaining + 1)} style={stepBtn(remaining < f.uses.max, '#4ade80')}>+</button>
                        <span style={{ fontSize: '9px', color: 'var(--text-dim)', fontWeight: 700, width: '10px', textAlign: 'center' }}>{f.uses.recharge === 'short' ? 'S' : 'L'}</span>
                      </div>
                    );
                  })()}
                  {f.level != null && <span style={{ fontSize: '10px', color: 'var(--text-dim)' }}>Lv {f.level}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderSpellsTab = () => {
    // Spell save DC & attack bonus — one entry per spellcasting class (multiclass uses each class's ability)
    const casterClasses = getSpellcastingClasses(char);
    let dcEntries = casterClasses.map(c => {
      const mod = modVal(scores[c.ability] ?? 10);
      return { label: c.class, ability: c.ability, dc: 8 + profBonus + mod, atk: profBonus + mod };
    });
    // Fallback for feat casters (Magic Initiate on a Fighter). Not for a class whose own
    // Spellcasting hasn't started yet — a 2014 level-1 Paladin has no spell save DC.
    const pendingCasterClass = charClasses.some(c => CLASSES[c.class]?.spellcasting) && !Object.keys(char.featSpellLists || {}).length;
    if (dcEntries.length === 0 && char.spellcastingAbility && !pendingCasterClass) {
      const mod = modVal(scores[char.spellcastingAbility] ?? 10);
      dcEntries = [{ label: '', ability: char.spellcastingAbility, dc: 8 + profBonus + mod, atk: profBonus + mod }];
    }
    const multiCaster = dcEntries.length > 1;

    // Spell preparation / known limits (summed across caster classes)
    const PREPARED_FULL = ['Cleric', 'Druid', 'Wizard'];
    const PREPARED_HALF = ['Paladin', 'Artificer'];
    let cantripLimit = 0, leveledLimit = 0;
    for (const c of casterClasses) {
      // Eldritch Knight / Arcane Trickster: numbers from the shared third-caster table.
      const third = thirdCasterSpellInfo(c.class, c.subclass, c.level, char.ruleset);
      if (third) { cantripLimit += third.cantrips; leveledLimit += third.spells; continue; }
      cantripLimit += CANTRIPS_KNOWN[c.class]?.[c.level - 1] || 0;
      // 2024 Ranger is a prepared (WIS mod + half level) caster instead of a known caster
      const rangerPrepared2024 = char.ruleset === '2024' && c.class === 'Ranger';
      if (SPELLS_KNOWN[c.class] && !rangerPrepared2024) leveledLimit += SPELLS_KNOWN[c.class][c.level - 1] || 0;   // known casters
      else if (PREPARED_FULL.includes(c.class)) leveledLimit += Math.max(1, modVal(scores[c.ability] ?? 10) + c.level);
      else if (PREPARED_HALF.includes(c.class) || rangerPrepared2024) leveledLimit += Math.max(1, modVal(scores[c.ability] ?? 10) + Math.floor(c.level / 2));
    }
    // Magic Initiate grants 2 cantrips + 1 first-level spell on top of any class allowance.
    if (featSet.has('Magic Initiate')) { cantripLimit += 2; leveledLimit += 1; }
    // Count prepared spells by tier — racial and always-prepared subclass spells don't count
    const { cantrips: cantripCount, leveled: leveledCount } = spellLimitCounts(spellData);
    // 2014 EK/AT school budget: off-school Wizard picks are limited to the any-school allowance.
    // (Skipped when the character also has Wizard levels — the shared list can't tell which
    // class learned a spell, and a Wizard may learn any school.)
    const allowedLists = allowedSpellClasses(char);
    const countedPicks = spellData.filter(s => s.source !== 'race' && !s._alwaysPrepared);
    const schoolRules = charClasses.some(c => c.class === 'Wizard') ? [] : charClasses
      .map(c => ({ subclass: c.subclass, info: thirdCasterSpellInfo(c.class, c.subclass, c.level, char.ruleset) }))
      .filter(x => x.info?.schools)
      .map(x => ({ ...x, status: thirdCasterSchoolStatus({ info: x.info, pickedSpells: countedPicks, otherListClasses: allowedLists }) }));
    const schoolBlock = (sp) => schoolRules.find(r => r.status.atLimit
      && thirdCasterSchoolStatus({ info: r.info, pickedSpells: [sp], otherListClasses: allowedLists }).offSchool === 1);
    const alwaysPreparedBy = new Map(alwaysPrepared.map(a => [a.name, a.source]));
    // A limit of 0 normally means "no cap" (a Fighter's feat-free browser). But a caster
    // class whose Spellcasting hasn't started (2014 level-1 Paladin/Ranger) really has 0.
    const casterNotStarted = casterClasses.length === 0 && charClasses.some(c => CLASSES[c.class]?.spellcasting);
    const atCantripCap = (cantripLimit > 0 || casterNotStarted) && cantripCount >= cantripLimit;
    const atLeveledCap = (leveledLimit > 0 || casterNotStarted) && leveledCount >= leveledLimit;

    return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '6px' }}>
        {/* Spell Save DC & Attack Bonus (per caster class) */}
        {dcEntries.length > 0 && (
          <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
            {dcEntries.map((e, i) => (
              <div key={i} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '4px 10px', background: 'var(--surface)', borderRadius: '6px', border: '1px solid var(--border)' }}>
                  <span style={{ fontSize: '11px', textTransform: 'uppercase', color: 'var(--text-dim)', letterSpacing: '0.5px' }}>{multiCaster ? `${e.label} DC` : 'Spell Save DC'}</span>
                  <span style={{ fontSize: '16px', fontWeight: 700, color: 'var(--gold)' }}>{e.dc}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '4px 10px', background: 'var(--surface)', borderRadius: '6px', border: '1px solid var(--border)' }}>
                  <span style={{ fontSize: '11px', textTransform: 'uppercase', color: 'var(--text-dim)', letterSpacing: '0.5px' }}>{multiCaster ? 'Atk' : 'Spell Attack'}</span>
                  <span style={{ fontSize: '16px', fontWeight: 700, color: 'var(--gold)' }}>+{e.atk}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── Spell Slots ── */}
      {spellSlotData && (
        <div style={{ marginBottom: '16px', padding: '10px 12px', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '8px' }}>
          <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', marginBottom: '8px', fontWeight: 600 }}>Spell Slots</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {spellSlotData.map((total, i) => {
              if (total === 0) return null;
              const lvl = i + 1;
              const used = usedSlots[String(lvl)] || 0;
              const remaining = total - used;
              return (
                <div key={lvl} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 8px', background: 'var(--surface)', borderRadius: '6px', border: '1px solid var(--border)' }}>
                  <span style={{ fontSize: '12px', color: 'var(--text-dim)', fontWeight: 600, minWidth: '28px' }}>{lvl}{lvl === 1 ? 'st' : lvl === 2 ? 'nd' : lvl === 3 ? 'rd' : 'th'}</span>
                  <button onClick={() => {
                    if (remaining <= 0) return;
                    const newUsed = { ...(char.usedSpellSlots || {}) };
                    newUsed[String(lvl)] = used + 1;
                    updateField('usedSpellSlots', newUsed);
                  }}
                    className="cc-skill"
                    style={{ width: '28px', height: '28px', borderRadius: '6px', cursor: remaining > 0 ? 'pointer' : 'default', background: remaining > 0 ? '#3a1a1a' : 'var(--surface)', border: `1px solid ${remaining > 0 ? '#6a2a2a' : 'var(--border)'}`, color: remaining > 0 ? '#f87171' : 'var(--text-dim)', fontSize: '16px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: remaining > 0 ? 1 : 0.3 }}
                    title="Use a spell slot">−</button>
                  <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                    {Array.from({ length: total }, (_, s) => (
                      <span key={s} style={{
                        width: '14px', height: '14px', borderRadius: '50%',
                        background: s < remaining ? 'var(--gold)' : 'transparent',
                        border: `2px solid ${s < remaining ? 'var(--gold)' : 'var(--border)'}`,
                        transition: 'all 0.15s',
                        boxShadow: s < remaining ? '0 0 4px rgba(201,162,39,0.3)' : 'none',
                      }} />
                    ))}
                  </div>
                  <button onClick={() => {
                    if (used <= 0) return;
                    const newUsed = { ...(char.usedSpellSlots || {}) };
                    newUsed[String(lvl)] = used - 1;
                    updateField('usedSpellSlots', newUsed);
                  }}
                    className="cc-skill"
                    style={{ width: '28px', height: '28px', borderRadius: '6px', cursor: used > 0 ? 'pointer' : 'default', background: used > 0 ? '#1a3a1a' : 'var(--surface)', border: `1px solid ${used > 0 ? '#2a6a2a' : 'var(--border)'}`, color: used > 0 ? '#4ade80' : 'var(--text-dim)', fontSize: '16px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: used > 0 ? 1 : 0.3 }}
                    title="Restore a spell slot">+</button>
                  <span style={{ fontSize: '12px', color: remaining > 0 ? 'var(--gold)' : 'var(--text-dim)', fontWeight: 600, minWidth: '30px', textAlign: 'center' }}>{remaining}/{total}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Warlock Pact Magic Slots */}
      {pactData && (
        <div style={{ marginBottom: '16px', padding: '10px 12px', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '8px' }}>
          <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', marginBottom: '8px', fontWeight: 600 }}>
            Pact Magic Slots <span style={{ color: 'var(--gold)', fontSize: '11px' }}>(Level {pactData.level})</span>
          </div>
          {(() => {
            const pactUsed = usedSlots['pact'] || 0;
            const pactRemaining = pactData.slots - pactUsed;
            return (
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <button onClick={() => {
                  if (pactRemaining <= 0) return;
                  const newUsed = { ...(char.usedSpellSlots || {}) };
                  newUsed.pact = pactUsed + 1;
                  updateField('usedSpellSlots', newUsed);
                }}
                  className="cc-skill"
                  style={{ width: '28px', height: '28px', borderRadius: '6px', cursor: pactRemaining > 0 ? 'pointer' : 'default', background: pactRemaining > 0 ? '#3a1a1a' : 'var(--surface)', border: `1px solid ${pactRemaining > 0 ? '#6a2a2a' : 'var(--border)'}`, color: pactRemaining > 0 ? '#f87171' : 'var(--text-dim)', fontSize: '16px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: pactRemaining > 0 ? 1 : 0.3 }}
                  title="Use a pact slot">−</button>
                <div style={{ display: 'flex', gap: '4px' }}>
                  {Array.from({ length: pactData.slots }, (_, s) => (
                    <span key={s} style={{
                      width: '16px', height: '16px', borderRadius: '50%',
                      background: s < pactRemaining ? '#a335ee' : 'transparent',
                      border: `2px solid ${s < pactRemaining ? '#a335ee' : 'var(--border)'}`,
                      transition: 'all 0.15s',
                      boxShadow: s < pactRemaining ? '0 0 6px rgba(163,53,238,0.4)' : 'none',
                    }} />
                  ))}
                </div>
                <button onClick={() => {
                  if (pactUsed <= 0) return;
                  const newUsed = { ...(char.usedSpellSlots || {}) };
                  newUsed.pact = pactUsed - 1;
                  updateField('usedSpellSlots', newUsed);
                }}
                  className="cc-skill"
                  style={{ width: '28px', height: '28px', borderRadius: '6px', cursor: pactUsed > 0 ? 'pointer' : 'default', background: pactUsed > 0 ? '#2a1a3a' : 'var(--surface)', border: `1px solid ${pactUsed > 0 ? '#6a3a8a' : 'var(--border)'}`, color: pactUsed > 0 ? '#a335ee' : 'var(--text-dim)', fontSize: '16px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: pactUsed > 0 ? 1 : 0.3 }}
                  title="Restore a pact slot">+</button>
                <span style={{ fontSize: '12px', color: '#a335ee', fontWeight: 600 }}>{pactRemaining}/{pactData.slots}</span>
                <span style={{ fontSize: '11px', color: 'var(--text-dim)' }}>(Short rest recovery)</span>
              </div>
            );
          })()}
        </div>
      )}

      {/* ── Manage Prepared Spells ── */}
      <div style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '12px', color: 'var(--text-dim)', display: 'flex', gap: '12px' }}>
          {cantripLimit > 0 && <span>Cantrips <strong style={{ color: atCantripCap ? '#fbbf24' : 'var(--gold)' }}>{cantripCount}/{cantripLimit}</strong></span>}
          {leveledLimit > 0
            ? <span>Spells <strong style={{ color: atLeveledCap ? '#fbbf24' : 'var(--gold)' }}>{leveledCount}/{leveledLimit}</strong></span>
            : <span>{(char.preparedSpells || []).length} spells prepared</span>}
        </span>
        <button onClick={() => setShowSpellBrowser(!showSpellBrowser)}
          className="cc-skill"
          style={{ fontSize: '12px', padding: '4px 12px', borderRadius: '6px', background: showSpellBrowser ? 'var(--gold)' : 'var(--surface)', border: `1px solid ${showSpellBrowser ? 'var(--gold)' : 'var(--border)'}`, color: showSpellBrowser ? 'var(--bg-dark)' : 'var(--text)', cursor: 'pointer', fontWeight: 600 }}>
          {showSpellBrowser ? '▴ Close' : '+ Add / Remove Spells'}
        </button>
      </div>

      {showSpellBrowser && (
        <div style={{ marginBottom: '16px', padding: '10px 12px', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '8px' }}>
          <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
            <input
              type="text"
              value={spellBrowserSearch}
              onChange={e => setSpellBrowserSearch(e.target.value)}
              placeholder="Search spells..."
              style={{ flex: 1, padding: '6px 10px', fontSize: '13px', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: '6px', color: 'var(--text)' }}
            />
            <select value={spellBrowserLevel} onChange={e => setSpellBrowserLevel(e.target.value)}
              style={{ padding: '6px 8px', fontSize: '13px', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: '6px', color: 'var(--text)' }}>
              <option value="">All Levels</option>
              <option value="0">Cantrips</option>
              {[1,2,3,4,5,6,7,8,9].map(l => <option key={l} value={l}>Level {l}</option>)}
            </select>
          </div>
          {spellBrowserResults.length > 0 ? (
            <div style={{ maxHeight: '250px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '2px' }}>
              {spellBrowserResults.map(sp => {
                const grantedBy = alwaysPreparedBy.get(sp.name);   // subclass spell: shown as granted
                const isPrepared = !!grantedBy || (char.preparedSpells || []).includes(sp.name);
                const limitCapped = !isPrepared && ((sp.level === 0 && atCantripCap) || ((sp.level || 0) >= 1 && atLeveledCap));
                const schoolRule = !isPrepared && !limitCapped ? schoolBlock(sp) : null;
                const capped = limitCapped || !!schoolRule || !!grantedBy;
                const capTitle = grantedBy ? `Always prepared — ${grantedBy}`
                  : schoolRule ? `${schoolRule.subclass} spells must be ${schoolRule.info.schools.join(' or ')} (${schoolRule.status.offSchool} of ${schoolRule.status.allowed} any-school picks used)`
                  : limitCapped ? `At your ${sp.level === 0 ? 'cantrip' : 'spell'} limit — remove one first` : undefined;
                return (
                  <div key={sp._id || sp.name} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 8px', borderRadius: '4px', background: isPrepared ? 'rgba(201,162,39,0.1)' : 'transparent', border: `1px solid ${isPrepared ? 'var(--gold-dim)' : 'transparent'}`, opacity: capped && !grantedBy ? 0.45 : 1 }}>
                    <button
                      disabled={capped}
                      title={capTitle}
                      onClick={() => {
                        if (capped) return;
                        const current = char.preparedSpells || [];
                        if (isPrepared) updateField('preparedSpells', current.filter(n => n !== sp.name));
                        else updateField('preparedSpells', [...current, sp.name]);
                      }}
                      style={{ width: '22px', height: '22px', borderRadius: '4px', cursor: grantedBy ? 'default' : capped ? 'not-allowed' : 'pointer', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px', fontWeight: 700, background: isPrepared ? 'var(--gold)' : 'var(--surface)', border: `1px solid ${isPrepared ? 'var(--gold)' : 'var(--border)'}`, color: isPrepared ? 'var(--bg-dark)' : 'var(--text-dim)', padding: 0 }}>
                      {isPrepared ? '✓' : '+'}
                    </button>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '12px', fontWeight: 500, color: isPrepared ? 'var(--gold)' : 'var(--text)' }}>{sp.name}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-dim)' }}>{sp.level === 0 ? 'Cantrip' : `Level ${sp.level}`} · {sp.school}{sp.concentration ? ' · C' : ''}{sp.ritual ? ' · R' : ''}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (spellBrowserSearch || spellBrowserLevel !== '') ? (
            <div style={{ fontSize: '12px', color: 'var(--text-dim)', textAlign: 'center', padding: '12px' }}>No spells found</div>
          ) : (
            <div style={{ fontSize: '12px', color: 'var(--text-dim)', textAlign: 'center', padding: '12px' }}>Search or select a level to browse spells</div>
          )}
        </div>
      )}

      {missingAlwaysPrepared.length > 0 && (
        <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginBottom: '8px' }}>
          Always prepared (not in the spell list): {missingAlwaysPrepared.join(', ')}
        </div>
      )}
      {loadingSpells ? (
        <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-dim)' }}>Loading spells...</div>
      ) : spellData.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '30px', color: 'var(--text-dim)', fontSize: '13px' }}>No spells prepared. Click "+ Add / Remove Spells" above to prepare spells.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {racialAbilities.length > 0 && (
            <div>
              <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: '#b07ee0', marginBottom: '8px', fontFamily: 'Cinzel, serif' }}>Racial Abilities</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {racialAbilities.map(sp => <SpellCard key={sp._id} spell={sp} onClick={openSpellPanel} />)}
              </div>
            </div>
          )}
          {cantrips.length > 0 && (
            <div>
              <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--gold)', marginBottom: '8px', fontFamily: 'Cinzel, serif' }}>Cantrips</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {cantrips.map(sp => <SpellCard key={sp._id} spell={sp} onClick={openSpellPanel} />)}
              </div>
            </div>
          )}
          {Array.from({ length: 9 }, (_, i) => i + 1).map(lvl => {
            const atLevel = spellData.filter(sp => sp.level === lvl && sp.source !== 'race');
            if (atLevel.length === 0) return null;
            return (
              <div key={lvl}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                  <span style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--gold)', fontFamily: 'Cinzel, serif' }}>Level {lvl}</span>
                  {/* Inline slot indicators per level */}
                  {spellSlotData && spellSlotData[lvl - 1] > 0 && (() => {
                    const slotTotal = spellSlotData[lvl - 1];
                    const slotUsed = usedSlots[String(lvl)] || 0;
                    const slotRemaining = slotTotal - slotUsed;
                    return (
                    <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                      <button onClick={(e) => { e.stopPropagation(); if (slotRemaining <= 0) return; const n = { ...(char.usedSpellSlots || {}) }; n[String(lvl)] = slotUsed + 1; updateField('usedSpellSlots', n); }}
                        className="cc-skill" style={{ width: '22px', height: '22px', borderRadius: '4px', cursor: slotRemaining > 0 ? 'pointer' : 'default', background: slotRemaining > 0 ? '#3a1a1a' : 'var(--surface)', border: `1px solid ${slotRemaining > 0 ? '#6a2a2a' : 'var(--border)'}`, color: slotRemaining > 0 ? '#f87171' : 'var(--text-dim)', fontSize: '14px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: slotRemaining > 0 ? 1 : 0.3, padding: 0 }}
                        title="Use slot">−</button>
                      {Array.from({ length: slotTotal }, (_, s) => (
                          <span key={s} style={{
                              width: '12px', height: '12px', borderRadius: '50%',
                              background: s < slotRemaining ? 'var(--gold)' : 'transparent',
                              border: `2px solid ${s < slotRemaining ? 'var(--gold)' : 'var(--border)'}`,
                              transition: 'all 0.15s',
                            }} />
                        ))}
                      <button onClick={(e) => { e.stopPropagation(); if (slotUsed <= 0) return; const n = { ...(char.usedSpellSlots || {}) }; n[String(lvl)] = slotUsed - 1; updateField('usedSpellSlots', n); }}
                        className="cc-skill" style={{ width: '22px', height: '22px', borderRadius: '4px', cursor: slotUsed > 0 ? 'pointer' : 'default', background: slotUsed > 0 ? '#1a3a1a' : 'var(--surface)', border: `1px solid ${slotUsed > 0 ? '#2a6a2a' : 'var(--border)'}`, color: slotUsed > 0 ? '#4ade80' : 'var(--text-dim)', fontSize: '14px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: slotUsed > 0 ? 1 : 0.3, padding: 0 }}
                        title="Restore slot">+</button>
                      <span style={{ fontSize: '11px', color: slotRemaining > 0 ? 'var(--gold)' : 'var(--text-dim)', fontWeight: 600 }}>{slotRemaining}/{slotTotal}</span>
                    </div>
                    );
                  })()}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {atLevel.map(sp => <SpellCard key={sp._id} spell={sp} onClick={openSpellPanel} />)}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
    );
  };

  const renderInventoryTab = () => {
    // Calculate total weight from cached equipment data
    const totalWeight = (char.equipment || []).reduce((sum, name) => {
      const cached = equipCache.current[name];
      if (!cached?.weight) return sum;
      const w = parseFloat(cached.weight);
      return sum + (isNaN(w) ? 0 : w);
    }, 0);

    return (
    <div>
      {char.equipment?.length > 0 && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', padding: '0 4px' }}>
            <span style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', fontWeight: 600 }}>
              {char.equipment.length} Item{char.equipment.length !== 1 ? 's' : ''}
            </span>
            <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>
              Total Weight: <strong style={{ color: 'var(--text)' }}>{totalWeight > 0 ? `${totalWeight} lb.` : '—'}</strong>
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', marginBottom: '14px' }}>
            {char.equipment.map((item, i) => {
              const isEquipped = char.equippedItems?.includes(item);
              const cached = equipCache.current[item];
              const isWeapon = cached?.category === 'weapon';
              const isArmor = cached?.category === 'armor';
              const hasRarity = cached?.rarity && cached.rarity !== 'common';
              const itemColor = hasRarity ? rarityColor(cached.rarity) : null;
              // Detect ammo items
              const low = item.toLowerCase();
              const isAmmoItem = isAmmoName(item) || low.includes('dart');
              const ammoLeft = isAmmoItem ? (char.ammo?.[item] ?? defaultAmmoCount(item, equipCache.current[item])) : null;
              return (
                <div key={i} className="cc-skill" style={{
                  padding: '8px 12px', borderRadius: '4px',
                  background: hasRarity ? rarityBg(cached.rarity) : (isEquipped ? 'var(--surface)' : 'var(--input-bg)'),
                  border: `1px solid ${hasRarity ? itemColor + '40' : (isEquipped ? 'var(--gold-dim)' : 'var(--border)')}`,
                  borderLeft: hasRarity ? `3px solid ${itemColor}` : undefined,
                  fontSize: '13px', display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer',
                }}
                  onClick={() => fetchAndOpenItem(item)}>
                  <button onClick={(e) => toggleEquip(item, e)}
                    title={isEquipped ? 'Unequip' : 'Equip'}
                    style={{
                      background: 'none', border: `2px solid ${isEquipped ? 'var(--gold)' : 'var(--border)'}`,
                      borderRadius: isWeapon ? '2px' : '50%', width: '18px', height: '18px', flexShrink: 0,
                      cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                      color: 'var(--gold)', fontSize: '12px', padding: 0,
                    }}>
                    {isEquipped ? '✓' : ''}
                  </button>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ fontWeight: isEquipped ? 600 : 400, color: hasRarity ? itemColor : (isEquipped ? 'var(--text)' : undefined) }}>{item}</span>
                    {cached && (
                      <div style={{ fontSize: '12px', color: 'var(--text-dim)', display: 'flex', gap: '6px', marginTop: '2px', alignItems: 'center' }}>
                        {isWeapon && cached.damage && <span>{cached.damage} {cached.damageType}</span>}
                        {isArmor && cached.ac && <span>AC {cached.ac}</span>}
                        {cached.weight && <span>{cached.weight}</span>}
                        {hasRarity && <span style={{ fontSize: '10px', color: itemColor, fontWeight: 600, textTransform: 'capitalize' }}>{cached.rarity.replace('-', ' ')}</span>}
                      </div>
                    )}
                    {isAmmoItem && ammoLeft !== null && char.trackAmmo !== false && (
                      <div style={{ fontSize: '12px', color: ammoLeft <= 0 ? '#f87171' : ammoLeft <= 5 ? '#fbbf24' : 'var(--text-dim)', marginTop: '2px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                        Remaining: {ammoLeft}
                        <button onClick={(e) => { e.stopPropagation(); updateField('ammo', { ...(char.ammo || {}), [item]: ammoLeft + 1 }); }}
                          style={{ background: 'none', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', fontSize: '12px', padding: '0 3px', lineHeight: 1 }}>+</button>
                        <button onClick={(e) => { e.stopPropagation(); if (ammoLeft > 0) updateField('ammo', { ...(char.ammo || {}), [item]: ammoLeft - 1 }); }}
                          style={{ background: 'none', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', fontSize: '12px', padding: '0 3px', lineHeight: 1 }}>−</button>
                      </div>
                    )}
                  </div>
                  <button onClick={(e) => { e.stopPropagation(); removeEquipItem(i); }}
                    style={{ background: 'none', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', fontSize: '14px', padding: '2px 6px', opacity: 0.6 }}
                    title="Remove item">✕</button>
                </div>
              );
            })}
          </div>
        </>
      )}

      {(() => {
        const cur = char.currency || {};
        const hasGold = char.gold > 0;
        const hasCurrency = cur.cp || cur.sp || cur.ep || cur.gp || cur.pp || hasGold;
        if (!hasCurrency) return null;
        const coins = [
          { key: 'cp', label: 'CP', color: '#b87333', val: cur.cp || 0 },
          { key: 'sp', label: 'SP', color: '#c0c0c0', val: cur.sp || 0 },
          { key: 'ep', label: 'EP', color: '#8a9a5b', val: cur.ep || 0 },
          { key: 'gp', label: 'GP', color: 'var(--gold)', val: cur.gp ?? char.gold ?? 0 },
          { key: 'pp', label: 'PP', color: '#e5e4e2', val: cur.pp || 0 },
        ].filter(c => c.val > 0);
        return (
          <div style={{ marginBottom: '14px', padding: '8px 12px', background: 'var(--input-bg)', border: '1px solid var(--gold-dim)', borderRadius: '6px', display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            {coins.map(c => (
              <div key={c.key} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ color: c.color, fontWeight: 700, fontSize: '15px' }}>{c.val}</span>
                <span style={{ fontSize: '12px', color: c.color, fontWeight: 600, opacity: 0.8 }}>{c.label}</span>
              </div>
            ))}
          </div>
        );
      })()}

      {!showInvBrowser ? (
        <button className="btn btn-ghost" style={{ width: '100%', padding: '10px', fontSize: '13px', justifyContent: 'center' }}
          onClick={() => setShowInvBrowser(true)}>
          + Add Equipment
        </button>
      ) : (
        <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '8px', padding: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)' }}>Browse Equipment</span>
            <button onClick={() => { setShowInvBrowser(false); setInvSearch(''); setInvCategory(''); }}
              style={{ background: 'none', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', fontSize: '16px' }}>✕</button>
          </div>
          <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
            <div style={{ flex: 1, position: 'relative' }}>
              <input placeholder="Search equipment..." value={invSearch} onChange={e => setInvSearch(e.target.value)}
                style={{ width: '100%', fontSize: '13px', paddingRight: invSearch ? '32px' : undefined }} />
              {invSearch && (
                <button onClick={() => setInvSearch('')} style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', fontSize: '16px' }}>✕</button>
              )}
            </div>
            <select value={invCategory} onChange={e => setInvCategory(e.target.value)} style={{ minWidth: '130px', fontSize: '12px' }}>
              <option value="">All</option>
              <option value="weapon">Weapons</option>
              <option value="armor">Armor</option>
              <option value="adventuring-gear">Gear</option>
              <option value="tool">Tools</option>
              <option value="pack">Packs</option>
            </select>
          </div>
          {(invSearch || invCategory) ? (
            <div style={{ maxHeight: '300px', overflowY: 'auto', border: '1px solid var(--border)', borderRadius: '6px' }}>
              {invLoading ? (
                <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-dim)', fontSize: '13px' }}>Loading...</div>
              ) : invResults.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '20px', color: 'var(--text-dim)', fontSize: '13px' }}>No items found.</div>
              ) : (
                invResults.map(item => {
                  const isOpen = invExpanded === item._id;
                  const hasRarity = item.rarity && item.rarity !== 'common';
                  const rc = hasRarity ? rarityColor(item.rarity) : null;
                  return (
                    <div key={item._id} style={{
                      borderBottom: '1px solid var(--surface)',
                      background: hasRarity ? rarityBg(item.rarity) : 'var(--input-bg)',
                      borderLeft: hasRarity ? `3px solid ${rc}` : 'none',
                    }}>
                      <div className="cc-skill" style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 12px', cursor: 'pointer' }}
                        onClick={() => addEquipItem(item.name)}>
                        <span style={{ color: 'var(--green-light)', fontSize: '14px', flexShrink: 0 }}>+</span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: '13px', fontWeight: 500, color: hasRarity ? rc : 'var(--text)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            {item.name}
                            {hasRarity && (
                              <span style={{
                                fontSize: '12px', padding: '1px 5px', borderRadius: '3px', textTransform: 'uppercase',
                                background: rarityBg(item.rarity), color: rc, border: `1px solid ${rc}`,
                                letterSpacing: '0.5px', fontWeight: 600,
                              }}>{item.rarity.replace('-', ' ')}</span>
                            )}
                          </div>
                          <div style={{ fontSize: '12px', color: 'var(--text-dim)', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            <span>{item.subcategory || item.category}</span>
                            {item.damage && <span>{item.damage} {item.damageType}</span>}
                            {item.ac && <span>AC {item.ac}</span>}
                            {item.cost && <span>{item.cost}</span>}
                            {item.weight && <span>{item.weight}</span>}
                          </div>
                        </div>
                        <span style={{ fontSize: '14px', color: 'var(--text-dim)', padding: '2px 6px' }}
                          onClick={e => { e.stopPropagation(); setInvExpanded(isOpen ? null : item._id); }}>
                          {isOpen ? '−' : '+'}
                        </span>
                      </div>
                      {isOpen && (
                        <div style={{ padding: '0 12px 10px', borderTop: `1px solid ${hasRarity ? rc + '30' : 'var(--border)'}` }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', fontSize: '12px', color: 'var(--text-dim)', padding: '8px 0 4px' }}>
                            {item.cost && <span><strong>Cost:</strong> {item.cost}</span>}
                            {item.weight && <span><strong>Weight:</strong> {item.weight}</span>}
                            {item.damage && <span><strong>Damage:</strong> {item.damage} {item.damageType}</span>}
                            {item.ac && <span><strong>AC:</strong> {item.ac}</span>}
                          </div>
                          {item.properties?.length > 0 && (
                            <div style={{ fontSize: '12px', color: 'var(--text-dim)', marginBottom: '4px' }}>
                              <strong>Properties:</strong> {item.properties.join(', ')}
                            </div>
                          )}
                          {item.description && (
                            <p style={{ fontSize: '12px', color: 'var(--text-dim)', lineHeight: 1.5, margin: '4px 0 0' }}>{item.description}</p>
                          )}
                          {item.magical && (
                            <div style={{ marginTop: '6px', fontSize: '12px', color: hasRarity ? rc : 'var(--gold)', fontStyle: 'italic' }}>
                              Magical Item{hasRarity ? ` · ${item.rarity.replace('-', ' ')}` : ''}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div style={{ textAlign: 'center', padding: '16px', color: 'var(--text-dim)', fontSize: '12px', border: '1px solid var(--border)', borderRadius: '6px' }}>
              Search or select a category to browse
            </div>
          )}
        </div>
      )}
      {!char.equipment?.length && !showInvBrowser && (
        <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--text-dim)', fontSize: '13px' }}>No equipment yet.</div>
      )}
    </div>
  );
  };

  // ─── Subclass tab ─────────────────────────────────────
  // One card per class entry, all data from buildSubclassPanel. Picks go through
  // applySubclassPick (the same handler as the Progression card); subclass-tied choices
  // are shown with their pick and deep-link to their Progression card.
  const renderSubclassTab = () => {
    const rs = char.ruleset === '2024' ? '2024' : '2014';
    const sub = { fontSize: '11px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', fontWeight: 600, margin: '12px 0 6px' };
    const note = { fontSize: '11px', color: 'var(--gold-dim)', fontStyle: 'italic', marginTop: '6px' };
    const linkBtn = { padding: '3px 10px', fontSize: '11px', cursor: 'pointer' };
    const chip = (dim) => ({ fontSize: '11px', padding: '2px 8px', borderRadius: '10px', background: 'var(--surface)', border: `1px solid ${dim ? 'var(--border)' : 'var(--gold-dim)'}`, color: dim ? 'var(--text-dim)' : 'var(--text)', opacity: dim ? 0.7 : 1, overflowWrap: 'anywhere' });
    const chipRow = { display: 'flex', flexWrap: 'wrap', gap: '4px', minWidth: 0 };
    // Option rows (plain render helper, called as a function — not a component).
    const optionRows = (p, current, onPick) => (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '8px' }}>
        {p.options.map(opt => {
          const on = opt.name === current;
          return (
            <div key={opt.name} className={onPick ? 'cc-skill' : undefined}
              onClick={onPick ? () => onPick(opt.name) : undefined}
              style={{
                padding: '8px 10px', borderRadius: '4px', cursor: onPick ? 'pointer' : 'default', minWidth: 0,
                background: on ? 'rgba(74, 222, 128, 0.1)' : 'var(--input-bg)',
                border: `1px solid ${on ? '#4ade80' : 'var(--border)'}`, opacity: onPick ? 1 : 0.6,
              }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                {onPick && (
                  <div style={{
                    width: '16px', height: '16px', borderRadius: '50%', flexShrink: 0,
                    border: `2px solid ${on ? '#4ade80' : 'var(--border)'}`, background: on ? '#4ade80' : 'transparent',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--bg-dark)', fontSize: '10px', fontWeight: 700,
                  }}>{on ? '✓' : ''}</div>
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: on ? '#4ade80' : 'var(--text)', overflowWrap: 'anywhere' }}>{opt.name}</div>
                  {opt.desc && <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '2px' }}>{opt.desc}</div>}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    );
    const featureBox = (f, dim) => (
      <div key={`${f.level}-${f.name}`} style={{ fontSize: '12px', marginBottom: '8px', padding: '8px 10px', background: 'var(--surface)', borderRadius: '6px', border: '1px solid var(--border)', opacity: dim ? 0.6 : 1, minWidth: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '3px', flexWrap: 'wrap' }}>
          <strong style={{ color: 'var(--gold)', fontSize: '13px', minWidth: 0, overflowWrap: 'anywhere' }}>{f.name}</strong>
          <span style={{ fontSize: '10px', color: 'var(--text-dim)' }}>Lv {f.level}</span>
        </div>
        <div style={{ color: 'var(--text-dim)', lineHeight: 1.5 }}>{f.desc}</div>
      </div>
    );

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', minWidth: 0 }}>
        {subclassPanels.map(p => {
          const changeKey = `subclass-tab-${p.class}`;
          const changeOpen = !!expandedChoices[changeKey];
          const landChoice = p.choices.find(c => c.type === 'land-terrain');
          const sp = p.spells;
          const hasSpells = sp.alwaysPrepared.length > 0 || sp.expanded.length > 0 || sp.upcoming.length > 0 || sp.needsLand;
          const switchTo = (name) => {
            if (name === p.subclass) return;
            if (window.confirm(`Switch ${p.class} from ${p.subclass} to ${name}? Its features, spells and choices change; picks made for the old subclass stay on the Progression tab${p.subclass === 'Champion' ? " (a Champion's extra fighting style is removed)" : ''}.`)) applySubclassPick(p.class, name);
          };
          return (
            <div key={p.class} style={{ ...st.sideCard, minWidth: 0 }}>
              {/* 1. Header */}
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap', minWidth: 0 }}>
                <div style={{ ...st.sideLabel, marginBottom: 0 }}>{p.class} {p.level}</div>
                {p.subclass
                  ? <span style={{ color: 'var(--gold)', fontWeight: 600, fontSize: '14px', minWidth: 0, overflowWrap: 'anywhere' }}>{p.label}</span>
                  : <span style={{ color: 'var(--text-dim)', fontSize: '13px', fontStyle: 'italic' }}>Not chosen</span>}
              </div>

              {/* 2. Locked */}
              {!p.unlocked && !p.subclass && (
                <div style={{ marginTop: '8px' }}>
                  <div style={{ fontSize: '13px', color: 'var(--text)' }}>
                    Unlocks at {p.class} level {p.unlockLevel} ({p.levelsToUnlock} more level{p.levelsToUnlock === 1 ? '' : 's'}).
                  </div>
                  <div style={note}>The Level Up window asks you to choose when you reach it.</div>
                  {p.options.length > 0 && (
                    <>
                      <div style={sub}>Options</div>
                      {optionRows(p, null, null)}
                    </>
                  )}
                </div>
              )}

              {/* 3. Needs pick */}
              {p.needsPick && (
                <div style={{ marginTop: '10px', padding: '10px 12px', borderRadius: '6px', border: '1px solid var(--gold)', background: 'rgba(200, 168, 78, 0.05)' }}>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--gold)' }}>Choose your {p.class} subclass</div>
                  {optionRows(p, null, (name) => applySubclassPick(p.class, name))}
                </div>
              )}

              {/* 3b. No options */}
              {p.unlocked && !p.subclass && p.options.length === 0 && (
                <div style={{ marginTop: '8px', fontSize: '12px', color: 'var(--text-dim)', fontStyle: 'italic' }}>
                  No built-in subclasses for {p.class} under the {rs} rules — enter one in the editor.
                </div>
              )}

              {/* 4. Chosen */}
              {p.subclass && (
                <>
                  {p.desc && <div style={{ fontSize: '12px', color: 'var(--text-dim)', lineHeight: 1.5, marginTop: '6px' }}>{p.desc}</div>}
                  {p.legacy && <div style={note}>Kept from the {p.edition} rules — pick a {rs} subclass to switch.</div>}
                  {p.custom && <div style={note}>Not a built-in subclass — no features are listed.</div>}
                  {p.hpPerLevel > 0 && (
                    <div style={note}>Draconic resilience: +{p.hpPerLevel} max HP per Sorcerer level (added when picked or levelled on this sheet).</div>
                  )}
                  {p.options.length > 0 && (
                    <div style={{ marginTop: '8px' }}>
                      <button className="btn btn-ghost" style={linkBtn}
                        onClick={() => setExpandedChoices(prev => ({ ...prev, [changeKey]: !prev[changeKey] }))}>
                        {changeOpen ? 'Cancel change' : 'Change subclass'}
                      </button>
                      {changeOpen && optionRows(p, p.subclass, switchTo)}
                    </div>
                  )}

                  {/* 5. Features */}
                  {p.noData ? (
                    <div style={{ ...note, color: 'var(--text-dim)' }}>No built-in feature data for this subclass.</div>
                  ) : (
                    <>
                      {p.features.gained.length > 0 && (
                        <>
                          <div style={sub}>Gained</div>
                          {p.features.gained.map(f => featureBox(f, false))}
                        </>
                      )}
                      {p.features.upcoming.length > 0 && (
                        <>
                          <div style={sub}>Upcoming</div>
                          {p.features.upcoming.map(f => featureBox(f, true))}
                        </>
                      )}
                    </>
                  )}

                  {/* 6. Spells */}
                  {hasSpells && (
                    <>
                      <div style={sub}>Subclass spells</div>
                      {sp.alwaysPrepared.length > 0 && (
                        <div style={{ marginBottom: '6px' }}>
                          <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginBottom: '4px' }}>Always prepared (don't count against your limit)</div>
                          <div style={chipRow}>{sp.alwaysPrepared.map(n => <span key={n} style={chip(false)}>{n}</span>)}</div>
                        </div>
                      )}
                      {sp.expanded.length > 0 && (
                        <div style={{ marginBottom: '6px' }}>
                          <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginBottom: '4px' }}>Added to your spell list</div>
                          <div style={chipRow}>{sp.expanded.map(n => <span key={n} style={chip(false)}>{n}</span>)}</div>
                        </div>
                      )}
                      {sp.upcoming.length > 0 && (
                        <div style={{ marginBottom: '6px' }}>
                          <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginBottom: '4px' }}>Later</div>
                          <div style={chipRow}>{sp.upcoming.map(n => <span key={n} style={chip(true)}>{n}</span>)}</div>
                        </div>
                      )}
                      {sp.needsLand && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '12px', color: 'var(--text)' }}>
                          <span>Choose your land to get circle spells.</span>
                          {landChoice && (
                            <button className="btn btn-ghost" style={linkBtn}
                              onClick={() => openProgressionAt(p.class, landChoice.level, landChoice.type, landChoice.index)}>
                              Choose in Progression →
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}

                  {/* 7. Subclass choices */}
                  {p.choices.length > 0 && (
                    <>
                      <div style={sub}>Subclass choices</div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        {p.choices.map(c => (
                          <div key={`${c.type}-${c.level}`} style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', minWidth: 0, padding: '6px 10px', borderRadius: '6px', background: 'var(--surface)', border: '1px solid var(--border)', opacity: c.available ? 1 : 0.6, fontSize: '12px' }}>
                            <span style={{ color: 'var(--text)', minWidth: 0, overflowWrap: 'anywhere' }}>Lv {c.level} · {c.label}</span>
                            {c.selected.length > 0
                              ? <span style={{ color: '#4ade80', minWidth: 0, overflowWrap: 'anywhere' }}>✓ {c.selected.join(', ')}</span>
                              : c.available
                                ? <span style={{ color: 'var(--gold-dim)', fontStyle: 'italic' }}>— Not chosen</span>
                                : <span style={{ color: 'var(--text-dim)', fontStyle: 'italic' }}>At level {c.level}</span>}
                            {c.available && (
                              <button className="btn btn-ghost" style={{ ...linkBtn, marginLeft: 'auto' }}
                                onClick={() => openProgressionAt(p.class, c.level, c.type, c.index)}>
                                Choose in Progression →
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    );
  };

  const renderFeaturesTab = () => {
    // Subclass features up to each class's level (one card per subclass for multiclass)
    // A legacy pick (subclass from the other ruleset) is labelled with its edition; a
    // subclass with no built-in data (homebrew / typo) gets a card saying so.
    const subclassCards = charClasses
      .filter(cc => cc.subclass)
      .map(cc => {
        const resolved = getSubclassFeatures(cc.class, cc.subclass, char.ruleset);
        return {
          subclass: resolved?.legacy ? `${cc.subclass} (${resolved.edition} rules)` : cc.subclass,
          noData: !resolved,
          features: listSubclassFeatures(cc.class, cc.subclass, char.ruleset, cc.level),
        };
      })
      .filter(c => c.noData || c.features.length > 0);

    return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* Subclass Features */}
      {subclassCards.map((card, ci) => (
        <div key={ci} style={st.sideCard}>
          <div style={st.sideLabel}>{card.subclass}</div>
          {card.noData && (
            <div style={{ fontSize: '12px', color: 'var(--text-dim)', fontStyle: 'italic' }}>No built-in feature data for this subclass.</div>
          )}
          {card.features.map((f, i) => (
            <div key={i} style={{ fontSize: '12px', marginBottom: '8px', padding: '8px 10px', background: 'var(--surface)', borderRadius: '6px', border: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '3px' }}>
                <strong style={{ color: 'var(--gold)', fontSize: '13px' }}>{f.name}</strong>
                <span style={{ fontSize: '10px', color: 'var(--text-dim)' }}>Lv {f.level}</span>
              </div>
              <div style={{ color: 'var(--text-dim)', lineHeight: 1.5 }}>{f.desc}</div>
            </div>
          ))}
        </div>
      ))}

      {/* Class Features — full derived list (all classes/levels), not just stored ones */}
      {classFeatureList.length > 0 && (
        <div style={st.sideCard}>
          <div style={st.sideLabel}>Class Features</div>
          {classFeatureList.map((f, i) => (
            <div key={i} style={{ fontSize: '12px', marginBottom: '6px', padding: '4px 0', borderBottom: i < classFeatureList.length - 1 ? '1px solid var(--surface)' : 'none' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px' }}>
                <strong style={{ color: 'var(--gold)' }}>{f.name}</strong>
                {f.level != null && <span style={{ fontSize: '10px', color: 'var(--text-dim)', flexShrink: 0 }}>{f.source ? `${f.source} · ` : ''}Lv {f.level}</span>}
              </div>
              {f.desc && <span style={{ color: 'var(--text-dim)' }}>{f.desc}</span>}
            </div>
          ))}
        </div>
      )}

      {/* Feats with descriptions */}
      {char.feats?.length > 0 && (
        <div style={st.sideCard}>
          <div style={st.sideLabel}>Feats</div>
          {char.feats.map((f, i) => {
            const name = typeof f === 'string' ? f : (typeof f?.name === 'string' ? f.name : String(f?.name || f || 'Unknown Feat'));
            const featData = FEATS[name] || null;
            const desc = featData?.desc || (typeof f === 'object' && typeof f?.desc === 'string' ? f.desc : null);
            const prereq = featData?.prereq || (typeof f === 'object' && typeof f?.prereq === 'string' ? f.prereq : null);
            return (
              <div key={i} style={{ fontSize: '12px', marginBottom: '8px', padding: '8px 10px', background: 'var(--surface)', borderRadius: '6px', border: '1px solid var(--border)' }}>
                <div style={{ fontWeight: 600, color: 'var(--gold)', fontSize: '13px', marginBottom: '3px' }}>{name}</div>
                {prereq && <div style={{ fontSize: '11px', color: 'var(--gold-dim)', fontStyle: 'italic', marginBottom: '2px' }}>Requires: {prereq}</div>}
                {desc && <div style={{ color: 'var(--text-dim)', lineHeight: 1.5 }}>{desc}</div>}
              </div>
            );
          })}
        </div>
      )}

      <div style={st.sideCard}>
        <div style={st.sideLabel}>Race: {char.race}</div>
        <div style={{ fontSize: '12px', color: 'var(--text-dim)' }}>
          Racial traits are reflected in your ability scores, skills, and racial abilities in the Spells tab.
        </div>
      </div>
      {(char.traits || char.ideals || char.bonds || char.flaws) && (
        <div style={st.sideCard}>
          <div style={st.sideLabel}>Personality</div>
          {char.traits && <div style={{ fontSize: '12px', marginBottom: '8px' }}><strong style={{ color: 'var(--gold)', fontSize: '12px', textTransform: 'uppercase' }}>Traits</strong><p style={{ color: 'var(--text-dim)', marginTop: '2px', lineHeight: 1.5 }}>{char.traits}</p></div>}
          {char.ideals && <div style={{ fontSize: '12px', marginBottom: '8px' }}><strong style={{ color: 'var(--gold)', fontSize: '12px', textTransform: 'uppercase' }}>Ideals</strong><p style={{ color: 'var(--text-dim)', marginTop: '2px', lineHeight: 1.5 }}>{char.ideals}</p></div>}
          {char.bonds && <div style={{ fontSize: '12px', marginBottom: '8px' }}><strong style={{ color: 'var(--gold)', fontSize: '12px', textTransform: 'uppercase' }}>Bonds</strong><p style={{ color: 'var(--text-dim)', marginTop: '2px', lineHeight: 1.5 }}>{char.bonds}</p></div>}
          {char.flaws && <div style={{ fontSize: '12px' }}><strong style={{ color: 'var(--gold)', fontSize: '12px', textTransform: 'uppercase' }}>Flaws</strong><p style={{ color: 'var(--text-dim)', marginTop: '2px', lineHeight: 1.5 }}>{char.flaws}</p></div>}
        </div>
      )}
    </div>
  );
  };

  const renderBackgroundTab = () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={st.sideCard}>
        <div style={st.sideLabel}>Background</div>
        <div style={{ fontSize: '16px', fontWeight: 600, color: 'var(--gold)', marginBottom: '8px' }}>{char.background || 'None'}</div>
        {char.faith && <div style={{ fontSize: '12px', color: 'var(--text-dim)', marginBottom: '4px' }}><strong>Faith:</strong> {char.faith}</div>}
        {char.alignment && <div style={{ fontSize: '12px', color: 'var(--text-dim)' }}><strong>Alignment:</strong> {char.alignment}</div>}
      </div>
      {(char.age || char.height || char.weight || char.eyes || char.hair || char.skin) && (
        <div style={st.sideCard}>
          <div style={st.sideLabel}>Physical Description</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '8px', fontSize: '12px' }}>
            {char.age && <div><span style={{ color: 'var(--text-dim)' }}>Age:</span> {char.age}</div>}
            {char.height && <div><span style={{ color: 'var(--text-dim)' }}>Height:</span> {char.height}</div>}
            {char.weight && <div><span style={{ color: 'var(--text-dim)' }}>Weight:</span> {char.weight}</div>}
            {char.eyes && <div><span style={{ color: 'var(--text-dim)' }}>Eyes:</span> {char.eyes}</div>}
            {char.hair && <div><span style={{ color: 'var(--text-dim)' }}>Hair:</span> {char.hair}</div>}
            {char.skin && <div><span style={{ color: 'var(--text-dim)' }}>Skin:</span> {char.skin}</div>}
          </div>
        </div>
      )}
    </div>
  );

  const renderProgressionTab = () => {
    const sections = charClasses;
    // Choices made once per class — the only ones a card may read from another level's entry.
    const SINGLE_PICK_CHOICES = new Set(['subclass', 'pact-boon', 'land-terrain']);
    const featureText = (f) => (typeof f === 'string' ? f : (f?.name || ''));
    // Fighting style is stored per-class in features for multiclass ("Fighting Style (Cls): X")
    const styleFromFeature = (pref) => {
      const f = (char.features || []).find(x => (typeof x === 'string' ? x : (x?.name || '')).startsWith(pref));
      if (!f) return null;
      return (typeof f === 'string' ? f : (f.name || '')).slice(pref.length).trim();
    };
    const fightingStyleOf = (clsName) => styleFromFeature(charIsMulticlass ? `Fighting Style (${clsName}):` : 'Fighting Style:');
    // The Champion's Additional Fighting Style lives beside the class style (CHAMPION_STYLE_PREFIX).
    const championStyle = () => styleFromFeature(CHAMPION_STYLE_PREFIX);

    // Renders the full progression UI for ONE class (single-class characters have one section)
    const renderClassSection = (ctx) => {
      const cls = ctx.class;
      const lvl = ctx.level;
      const subclass = ctx.subclass || '';
      const levels = getClassLevels(cls, char.ruleset);
      const classInfo = CLASSES[cls] || {};
      const nextLvl = lvl < 20 ? lvl + 1 : null;
      const nextFeatures = nextLvl ? (levels[nextLvl] || []) : [];
      const nextChoices = nextLvl ? getLevelChoices(cls, nextLvl, subclass, char.ruleset) : [];
      // Choice storage + expand-state keys are namespaced by class when multiclass
      const skey = (level) => charIsMulticlass ? `${cls}:${level}` : String(level);
      const kp = charIsMulticlass ? `${cls}-` : '';
      // This class's subclass feature table for the character's ruleset (a legacy pick
      // resolves to its own edition's table; homebrew → null).
      const subTable = subclass ? (getSubclassFeatures(cls, subclass, char.ruleset)?.features || null) : null;
      const subEdition = subclass ? subclassEdition(cls, subclass, char.ruleset) : null;
      const subIsLegacy = !!subEdition && subEdition !== (char.ruleset === '2024' ? '2024' : '2014');
      const spellAbility = spellcastingAbilityFor(cls, subclass);

    // Get options for a choice type. `current` is the card's stored pick, so a legacy
    // Hunter option / land from the other edition is listed (labelled) and stays selected.
    const getChoiceOptions = (choice, current) => {
      switch (choice.type) {
        case 'asi': {
          // Generate ASI options: +2 to one score, +1 to two, or a feat
          const asiOptions = [];
          // +2 options
          ABILITIES.forEach(ab => asiOptions.push({ name: `+2 ${ab.charAt(0).toUpperCase() + ab.slice(1)}`, desc: `Increase ${ab} by 2 (max 20).` }));
          // +1/+1 combos (most common ones)
          for (let i = 0; i < ABILITIES.length; i++) {
            for (let j = i + 1; j < ABILITIES.length; j++) {
              asiOptions.push({ name: `+1 ${ABILITIES[i].charAt(0).toUpperCase() + ABILITIES[i].slice(1)} / +1 ${ABILITIES[j].charAt(0).toUpperCase() + ABILITIES[j].slice(1)}`, desc: `Increase ${ABILITIES[i]} and ${ABILITIES[j]} by 1 each (max 20).` });
            }
          }
          // Separator + feats
          const featOptions = Object.keys(FEATS).map(f => ({ name: f, desc: FEATS[f].desc, prereq: FEATS[f].prereq }));
          return { desc: 'Choose: +2 to one ability, +1 to two abilities, or take a Feat.', options: [...asiOptions, ...featOptions] };
        }
        case 'fighting-style': {
          const fsData = FIGHTING_STYLE_CLASSES[cls];
          const styles = fsData ? fsData.styles : Object.keys(FIGHTING_STYLES);
          return { options: styles.map(s => ({ name: s, desc: FIGHTING_STYLES[s] })) };
        }
        case 'subclass': return { options: getSubclasses(cls, char.ruleset).map(s => ({ name: s, desc: getSubclassDesc(cls, s, char.ruleset) })) };
        case 'metamagic': return { options: Object.entries(METAMAGIC_OPTIONS).map(([k, v]) => ({ name: k, desc: v })) };
        case 'invocations': return { options: Object.entries(ELDRITCH_INVOCATIONS).map(([k, v]) => ({ name: k, ...v })) };
        case 'pact-boon': return { options: Object.entries(PACT_BOONS).map(([k, v]) => ({ name: k, desc: v })) };
        case 'maneuvers': return { options: Object.entries(MANEUVERS).map(([k, v]) => ({ name: k, desc: v })) };
        case 'totem': return { options: Object.entries(TOTEM_SPIRITS[choice.level] || {}).map(([k, v]) => ({ name: k, desc: v })) };
        case 'hunter-option': return { options: getHunterOptions(choice.level, choice.edition, typeof current === 'string' ? current : '')?.options || [] };
        case 'land-terrain': return { options: getLandOptions(choice.edition, typeof current === 'string' ? current : '') };
        case 'favored-enemy': return { options: FAVORED_ENEMIES.map(e => ({ name: e })) };
        case 'favored-terrain': return { options: FAVORED_TERRAINS.map(t => ({ name: t })) };
        // Expertise needs a skill you're already proficient in; ones you already have expertise in are fine to re-pick.
        case 'expertise': return { desc: 'Double your proficiency bonus for chosen skills.', options: (char.skillProficiencies || []).map(sk => ({ name: sk })) };
        default: return {};
      }
    };

    const renderChoiceCard = (choice, idx) => {
      const key = `${choice.type}-${idx}`;
      const expanded = expandedChoices[key];
      // Get saved choices for this type
      const savedChoices = char.levelChoices || {};
      const choiceKey = choice.type;
      // Find what's already been selected
      const getSelected = () => {
        // The live class subclass is authoritative: the levelChoices mirror goes stale
        // after an editor or Level Up change.
        if (choiceKey === 'subclass') return subclass || null;
        const directKey = skey(choice.level || lvl);
        if (savedChoices[directKey]?.[choiceKey] != null) return savedChoices[directKey][choiceKey];
        // Borrowing another level's pick is only safe for choices made once per class.
        // For repeatable ones (ASI, invocations, maneuvers, …) it showed the level-4 ASI on
        // the level-6 card too — and picking there "undid" the level-4 bonus.
        if (SINGLE_PICK_CHOICES.has(choiceKey)) {
          for (const [k, val] of Object.entries(savedChoices)) {
            if (charIsMulticlass && !k.startsWith(`${cls}:`)) continue;   // scope to this class
            if (val?.[choiceKey] != null) return val[choiceKey];
          }
        }
        // Check direct character fields
        // A land stored only as a "Circle Land: X" feature (same fallback as the Subclass tab).
        if (choiceKey === 'land-terrain') return circleLand(char) || null;
        // A Champion's Additional Fighting Style is its own feature, never the class style.
        if (choiceKey === 'fighting-style' && choice.additional) return championStyle();
        if (choiceKey === 'fighting-style') return charIsMulticlass ? fightingStyleOf(cls) : (char.fightingStyle || null);
        return null;
      };
      const rawSelected = getSelected();
      // Normalize: selections might be objects {name, desc, prereq} from old saves — extract name
      const normalizeSelection = (s) => typeof s === 'object' && s !== null ? (s.name || String(s)) : s;
      const selected = Array.isArray(rawSelected) ? rawSelected.map(normalizeSelection) : normalizeSelection(rawSelected);
      const data = getChoiceOptions(choice, selected);
      const isMulti = choice.count && choice.count > 1;
      const selectedArr = Array.isArray(selected) ? selected : (selected ? [selected] : []);

      const selectOption = (name, featAbility) => {
        const lc = { ...(char.levelChoices || {}) };
        const lvlKey = skey(choice.level || lvl);
        // Clicking the pick that's already chosen changes nothing (it used to re-apply an ASI).
        if (choiceKey === 'asi' && selected === name && featAbility === undefined) return;
        if (choiceKey === 'subclass') { applySubclassPick(cls, name); return; }
        lc[lvlKey] = { ...(lc[lvlKey] || {}) };
        const prevLevelPick = lc[lvlKey][choiceKey];

        if (isMulti) {
          const current = Array.isArray(lc[lvlKey][choiceKey]) ? [...lc[lvlKey][choiceKey]] : [];
          if (current.includes(name)) {
            lc[lvlKey][choiceKey] = current.filter(n => n !== name);
          } else {
            if (current.length < choice.count) current.push(name);
            else { current.shift(); current.push(name); }
            lc[lvlKey][choiceKey] = current;
          }
        } else {
          lc[lvlKey][choiceKey] = name;
        }
        // Apply the choice to character stats
        const updates = { levelChoices: lc };

        if (choiceKey === 'fighting-style' && choice.additional) {
          // Champion: store the extra style on its own; the level-1 style stays untouched.
          updates.features = [...(char.features || []).filter(f => !featureText(f).startsWith(CHAMPION_STYLE_PREFIX)), `${CHAMPION_STYLE_PREFIX} ${name}`];
        } else if (choiceKey === 'fighting-style') {
          if (charIsMulticlass) {
            const pref = `Fighting Style (${cls}):`;
            updates.features = [...(char.features || []).filter(f => !(typeof f === 'string' ? f : (f?.name || '')).startsWith(pref)), `${pref} ${name}`];
          } else {
            updates.fightingStyle = name;
            updates.features = [...(char.features || []).filter(f => !(typeof f === 'string' ? f : (f?.name || '')).startsWith('Fighting Style:')), `Fighting Style: ${name}`];
          }
        }
        if (choiceKey === 'asi') {
          // Undo the previous pick at THIS level, then apply the new one. Both go through
          // asiChoiceEffect (the creator's FEAT_ABILITY_BONUSES table), so a choice feat uses
          // the ability the player picked and Resilient grants its saving throw.
          const prevSelection = selected || null;
          const prevAbility = lc[lvlKey].asiAbility;
          const nextAbility = featAbility ?? (name === prevSelection ? prevAbility : undefined);
          // Picks saved before asiAbility existed: the old picker always put Resilient's +1 on
          // CON with no save (every other feat's old default matches the table's first option).
          const prevEffect = prevSelection === 'Resilient' && !prevAbility
            ? { deltas: { constitution: 1 }, saves: [] }
            : asiChoiceEffect(prevSelection, prevAbility);
          const nextEffect = asiChoiceEffect(name, nextAbility);
          const nextScores = { ...(char.abilityScores || {}) };
          for (const [ab, amt] of Object.entries(prevEffect.deltas)) nextScores[ab] = (nextScores[ab] ?? 10) - amt;
          for (const [ab, amt] of Object.entries(nextEffect.deltas)) nextScores[ab] = Math.min(20, (nextScores[ab] ?? 10) + amt);
          updates.abilityScores = nextScores;
          if (FEAT_ABILITY_BONUSES[name]?.choice) {
            lc[lvlKey].asiAbility = Object.keys(nextEffect.deltas)[0];
          } else {
            delete lc[lvlKey].asiAbility;
          }
          if (prevEffect.saves.length || nextEffect.saves.length) {
            // Keep a save any of the character's classes grants on its own.
            const classSaves = charClasses.flatMap(c => CLASSES[c.class]?.savingThrows || []);
            const kept = (char.savingThrowProficiencies || []).filter(ab => !prevEffect.saves.includes(ab) || classSaves.includes(ab));
            updates.savingThrowProficiencies = [...new Set([...kept, ...nextEffect.saves])];
          }

          // Update feats list — normalize any objects to strings
          const currentFeats = normalizeFeatNames(char.feats).filter(f => f !== prevSelection);
          updates.feats = FEATS[name] && !currentFeats.includes(name) ? [...currentFeats, name] : currentFeats;
        }
        if (choiceKey === 'metamagic') {
          // Collect all metamagic from all levels
          const allMeta = [];
          for (const [, val] of Object.entries(lc)) {
            if (Array.isArray(val?.metamagic)) allMeta.push(...val.metamagic);
          }
          // Add as features
          const nonMeta = (char.features || []).filter(f => !featureText(f).startsWith('Metamagic:'));
          updates.features = [...nonMeta, ...allMeta.map(m => `Metamagic: ${m}`)];
        }
        if (choiceKey === 'invocations') {
          const allInv = [];
          for (const [, val] of Object.entries(lc)) {
            if (Array.isArray(val?.invocations)) allInv.push(...val.invocations);
          }
          const nonInv = (char.features || []).filter(f => !featureText(f).startsWith('Invocation:'));
          updates.features = [...nonInv, ...allInv.map(m => `Invocation: ${m}`)];
        }
        if (choiceKey === 'pact-boon') {
          const nonPact = (char.features || []).filter(f => !featureText(f).startsWith('Pact Boon:'));
          updates.features = [...nonPact, `Pact Boon: ${name}`];
        }
        if (choiceKey === 'maneuvers') {
          const allMan = [];
          for (const [, val] of Object.entries(lc)) {
            if (Array.isArray(val?.maneuvers)) allMan.push(...val.maneuvers);
          }
          const nonMan = (char.features || []).filter(f => !featureText(f).startsWith('Maneuver:'));
          updates.features = [...nonMan, ...allMan.map(m => `Maneuver: ${m}`)];
        }
        if (choiceKey === 'totem') {
          // Only replace the totem chosen at THIS level — 3, 6 and 14 are separate picks.
          const totemPrefix = `Totem Spirit (Lv${choice.level || lvl}):`;
          const nonTotem = (char.features || []).filter(f => !featureText(f).startsWith(totemPrefix));
          updates.features = [...nonTotem, `${totemPrefix} ${name}`];
        }
        if (choiceKey === 'hunter-option') {
          const label = getHunterOptions(choice.level, choice.edition)?.label || 'Hunter Feature';
          const nonHunter = (char.features || []).filter(f => !featureText(f).startsWith(`${label}:`));
          updates.features = [...nonHunter, `${label}: ${name}`];
        }
        if (choiceKey === 'land-terrain') {
          const nonLand = (char.features || []).filter(f => !featureText(f).startsWith('Circle Land:'));
          updates.features = [...nonLand, `Circle Land: ${name}`];
        }
        if (choiceKey === 'expertise') {
          // Sync skillExpertise with this card's pick list — including a skill pushed out
          // when a third pick replaces the oldest of two.
          const before = Array.isArray(prevLevelPick) ? prevLevelPick : [];
          const after = Array.isArray(lc[lvlKey][choiceKey]) ? lc[lvlKey][choiceKey] : [];
          // …but keep a skill another level's expertise card still lists.
          const elsewhere = new Set(Object.entries(lc).filter(([k]) => k !== lvlKey).flatMap(([, v]) => (Array.isArray(v?.expertise) ? v.expertise : [])));
          const removed = before.filter(sk => !after.includes(sk) && !elsewhere.has(sk));
          const added = after.filter(sk => !before.includes(sk));
          updates.skillExpertise = [...new Set([...(char.skillExpertise || []).filter(sk => !removed.includes(sk)), ...added])];
        }
        if (choiceKey === 'favored-enemy') {
          const nonFE = (char.features || []).filter(f => !featureText(f).startsWith('Favored Enemy:'));
          const allFE = [];
          for (const [, val] of Object.entries(lc)) {
            if (val?.['favored-enemy']) allFE.push(val['favored-enemy']);
          }
          updates.features = [...(updates.features || nonFE), ...allFE.map(e => `Favored Enemy: ${e}`)];
        }
        if (choiceKey === 'favored-terrain') {
          const nonFT = (char.features || []).filter(f => !featureText(f).startsWith('Natural Explorer:'));
          const allFT = [];
          for (const [, val] of Object.entries(lc)) {
            if (val?.['favored-terrain']) allFT.push(val['favored-terrain']);
          }
          updates.features = [...(updates.features || nonFT), ...allFT.map(t => `Natural Explorer: ${t}`)];
        }

        updateChar(prev => ({ ...prev, ...updates }));
      };

      return (
        <div key={idx} style={{ padding: '10px 12px', borderRadius: '6px', background: 'var(--surface)', border: '1px solid var(--gold-dim)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
            onClick={() => setExpandedChoices(prev => ({ ...prev, [key]: !prev[key] }))}>
            <div>
              <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--gold)' }}>
                {choice.label}
                {selectedArr.length > 0 && (
                  <span style={{ marginLeft: '8px', fontSize: '11px', color: '#4ade80', fontWeight: 400 }}>
                    ✓ {selectedArr.join(', ')}
                  </span>
                )}
              </div>
              {data.desc && <div style={{ fontSize: '12px', color: 'var(--text-dim)', marginTop: '2px' }}>{data.desc}</div>}
              {isMulti && <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '2px' }}>Select {choice.count} {selectedArr.length > 0 ? `(${selectedArr.length}/${choice.count} chosen)` : ''}</div>}
            </div>
            <span style={{ color: 'var(--gold)', fontSize: '14px' }}>{expanded ? '▾' : '▸'}</span>
          </div>
          {choiceKey === 'subclass' && subIsLegacy && (
            <div style={{ fontSize: '11px', color: 'var(--gold-dim)', fontStyle: 'italic', marginTop: '4px' }}>
              Kept from the {subEdition} rules — pick a {char.ruleset === '2024' ? '2024' : '2014'} subclass to switch.
            </div>
          )}
          {choiceKey === 'asi' && typeof selected === 'string' && FEAT_ABILITY_BONUSES[selected]?.choice && (
            <div onClick={e => e.stopPropagation()} style={{ marginTop: '6px', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', fontSize: '11px' }}>
              <span style={{ color: 'var(--text-dim)' }}>{selected} +1 to:</span>
              {FEAT_ABILITY_BONUSES[selected].choice.map(ab => {
                // Picks saved before asiAbility existed: the old picker gave Resilient's +1 to CON.
                const current = savedChoices[skey(choice.level || lvl)]?.asiAbility
                  || (selected === 'Resilient' ? 'constitution' : FEAT_ABILITY_BONUSES[selected].choice[0]);
                const on = current === ab;
                return (
                  <button key={ab} onClick={() => { if (!on) selectOption(selected, ab); }}
                    style={{ padding: '2px 8px', borderRadius: '4px', cursor: on ? 'default' : 'pointer', fontSize: '11px', fontWeight: 600,
                      background: on ? 'rgba(74, 222, 128, 0.15)' : 'var(--surface)', border: `1px solid ${on ? '#4ade80' : 'var(--border)'}`,
                      color: on ? '#4ade80' : 'var(--text-dim)' }}>
                    {ABBR[ab]}{FEAT_ABILITY_BONUSES[selected].save && on ? ' + save' : ''}
                  </button>
                );
              })}
            </div>
          )}
          {expanded && data.options && (
            <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '400px', overflowY: 'auto' }}>
              {data.options.map((opt, oi) => {
                const name = typeof opt === 'string' ? opt : opt.name;
                const optLabel = (typeof opt === 'object' && opt.label) || name;   // legacy picks carry "(2014 rules)"
                const desc = typeof opt === 'object' ? opt.desc : (choice.type === 'asi' ? FEATS[opt]?.desc : null);
                const prereq = typeof opt === 'object' ? opt.prereq : (choice.type === 'asi' ? FEATS[opt]?.prereq : null);
                const isSelected = selectedArr.includes(name);
                return (
                  <div key={oi}
                    onClick={(e) => { e.stopPropagation(); selectOption(name); }}
                    className="cc-skill"
                    style={{
                      padding: '8px 10px', borderRadius: '4px', cursor: 'pointer',
                      background: isSelected ? 'rgba(74, 222, 128, 0.1)' : 'var(--input-bg)',
                      border: `1px solid ${isSelected ? '#4ade80' : 'var(--border)'}`,
                      transition: 'all 0.15s',
                    }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <div style={{
                        width: '16px', height: '16px', borderRadius: isMulti ? '3px' : '50%', flexShrink: 0,
                        border: `2px solid ${isSelected ? '#4ade80' : 'var(--border)'}`,
                        background: isSelected ? '#4ade80' : 'transparent',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        color: 'var(--bg-dark)', fontSize: '10px', fontWeight: 700,
                      }}>
                        {isSelected ? '✓' : ''}
                      </div>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: '12px', fontWeight: 600, color: isSelected ? '#4ade80' : 'var(--text)' }}>{optLabel}</div>
                        {prereq && <div style={{ fontSize: '11px', color: 'var(--gold-dim)', fontStyle: 'italic' }}>Requires: {prereq}</div>}
                        {desc && <div style={{ fontSize: '11px', color: 'var(--text-dim)', marginTop: '2px' }}>{desc}</div>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    };

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {/* Next level preview with choices */}
        {nextLvl && (nextFeatures.length > 0 || nextChoices.length > 0) && (
          <div style={{ ...st.sideCard, border: '1px solid var(--gold-dim)', background: 'rgba(200, 168, 78, 0.05)' }}>
            <div style={{ ...st.sideLabel, color: 'var(--gold)' }}>Next Level — Level {nextLvl}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {nextFeatures.filter(f => f !== 'ASI').map((feat, fi) => (
                <div key={fi} style={{ padding: '8px 10px', borderRadius: '6px', background: 'var(--surface)', border: '1px solid var(--border)' }}>
                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text)' }}>{feat}</div>
                </div>
              ))}
              {nextChoices.map((choice, ci) => renderChoiceCard(choice, `${kp}next-${ci}`))}
            </div>
          </div>
        )}

        {/* Current level choices (if any still need to be made) */}
        {(() => {
          const currentChoices = getLevelChoices(cls, lvl, subclass, char.ruleset);
          if (currentChoices.length === 0) return null;
          return (
            <div style={{ ...st.sideCard, border: '1px solid #4ade80', background: 'rgba(74, 222, 128, 0.05)' }}>
              <div style={{ ...st.sideLabel, color: '#4ade80' }}>Current Level {lvl} — Available Choices</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {currentChoices.map((choice, ci) => renderChoiceCard(choice, `${kp}cur-${ci}`))}
              </div>
            </div>
          );
        })()}

        {/* Class info */}
        <div style={st.sideCard}>
          <div style={st.sideLabel}>{cls} — Level {lvl}</div>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', fontSize: '12px', color: 'var(--text-dim)', marginBottom: '8px' }}>
            <span>Hit Die: <strong style={{ color: 'var(--text)' }}>{classInfo.hitDice || HIT_DICE[cls] || 'd8'}</strong></span>
            <span>Subclass at Level: <strong style={{ color: 'var(--text)' }}>{getSubclassLevel(cls, char.ruleset)}</strong></span>
            {spellAbility && <span>Spellcasting: <strong style={{ color: 'var(--text)' }}>{spellAbility}</strong></span>}
            {subclass && <span>Subclass: <strong style={{ color: 'var(--gold)' }}>{subclass}{subIsLegacy ? ` (${subEdition} rules)` : ''}</strong></span>}
            <button className="btn btn-ghost" onClick={() => selectTab('subclass')} style={{ padding: '1px 8px', fontSize: '11px', cursor: 'pointer' }}>Subclass tab →</button>
          </div>
        </div>

        {/* Full progression table */}
        <div style={st.sideCard}>
          <div style={st.sideLabel}>Class Progression</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            {Array.from({ length: 20 }, (_, i) => i + 1).map(l => {
              const features = levels[l] || [];
              const choices = getLevelChoices(cls, l, subclass, char.ruleset);
              const isCurrent = l === lvl;
              const isPast = l < lvl;
              const isFuture = l > lvl;
              const isNext = l === nextLvl;
              // The resolved subclass feature at this level: appended to a "<X> Feature"
              // placeholder, or shown on its own line when the row has no placeholder
              // (2014 L1 domain/origin features, 2024 L3 features).
              const subEntry = subTable?.[l] || null;
              const hasPlaceholder = features.some(isSubclassPlaceholder);
              const hasContent = features.length > 0 || choices.length > 0 || !!subEntry;
              if (!hasContent && !isCurrent) return null;
              const levelExpanded = expandedChoices[`${kp}lvl-${l}`];
              return (
                <div key={l} id={`prog-${kp}lvl-${l}`}>
                  <div
                    onClick={() => { if (choices.length > 0) setExpandedChoices(prev => ({ ...prev, [`${kp}lvl-${l}`]: !prev[`${kp}lvl-${l}`] })); }}
                    style={{
                      display: 'flex', gap: '10px', padding: '8px 10px', borderRadius: '6px', cursor: choices.length > 0 ? 'pointer' : 'default',
                      background: isCurrent ? 'rgba(200, 168, 78, 0.1)' : isNext ? 'rgba(74, 222, 128, 0.05)' : 'transparent',
                      border: isCurrent ? '1px solid var(--gold-dim)' : isNext ? '1px solid rgba(74, 222, 128, 0.3)' : '1px solid transparent',
                      opacity: isFuture && !isNext ? 0.6 : 1,
                    }}>
                    <div style={{
                      minWidth: '32px', height: '32px', borderRadius: '50%', flexShrink: 0,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: '12px', fontWeight: 700, fontFamily: 'Cinzel, serif',
                      background: isCurrent ? 'var(--gold)' : isPast ? 'var(--surface)' : 'transparent',
                      color: isCurrent ? 'var(--bg-dark)' : isPast ? 'var(--text)' : 'var(--text-dim)',
                      border: isCurrent ? 'none' : `2px solid ${isPast ? 'var(--gold-dim)' : 'var(--border)'}`,
                    }}>
                      {l}
                    </div>
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '2px' }}>
                      {features.map((feat, fi) => {
                        const isASI = feat === 'ASI';
                        // Only a generic "<X> Feature" placeholder gets the subclass feature name
                        // (not isFeatureNoise — that also matches ASI and would append it twice).
                        const subFeatData = isSubclassPlaceholder(feat) ? subEntry : null;
                        return (
                          <div key={fi} style={{
                            fontSize: '12px', fontWeight: isASI ? 600 : 400,
                            color: isASI ? 'var(--gold)' : (isCurrent ? 'var(--text)' : 'var(--text-dim)'),
                            padding: '1px 0',
                          }}>
                            {isPast ? '✓ ' : ''}{isASI ? 'Ability Score Improvement / Feat' : feat}
                            {subFeatData && (
                              <span style={{ color: 'var(--gold-dim)', fontWeight: 400 }}> — {subFeatData.name}</span>
                            )}
                          </div>
                        );
                      })}
                      {subEntry && !hasPlaceholder && (
                        <div style={{ fontSize: '12px', color: isCurrent ? 'var(--text)' : 'var(--text-dim)', padding: '1px 0' }}>
                          {isPast ? '✓ ' : ''}<span style={{ color: 'var(--gold-dim)' }}>◆ {subEntry.name}</span>
                        </div>
                      )}
                      {choices.filter(c => c.type !== 'asi').map((c, ci) => (
                        <div key={`c${ci}`} style={{ fontSize: '11px', color: 'var(--gold-dim)', fontStyle: 'italic', padding: '1px 0' }}>
                          ↳ {c.label}
                        </div>
                      ))}
                      {!hasContent && (
                        <div style={{ fontSize: '12px', color: 'var(--text-dim)', fontStyle: 'italic' }}>Current level</div>
                      )}
                    </div>
                    {choices.length > 0 && (
                      <span style={{ color: 'var(--gold-dim)', fontSize: '12px', alignSelf: 'center' }}>{levelExpanded ? '▾' : '▸'}</span>
                    )}
                  </div>
                  {levelExpanded && choices.length > 0 && (
                    <div style={{ marginLeft: '42px', marginTop: '6px', marginBottom: '6px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {choices.map((choice, ci) => renderChoiceCard(choice, `${kp}lvl${l}-${ci}`))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
    }; // end renderClassSection

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {sections.map((ctx, i) => (
          <div key={`${ctx.class}-${i}`}>
            {charIsMulticlass && (
              <div style={{ ...st.sideLabel, color: 'var(--gold)', fontSize: '15px', marginBottom: '6px', borderBottom: '1px solid var(--gold-dim)', paddingBottom: '4px' }}>
                {ctx.class} {ctx.level}{ctx.subclass ? ` · ${ctx.subclass}` : ''}
              </div>
            )}
            {renderClassSection(ctx)}
          </div>
        ))}
      </div>
    );
  };

  const renderNotesTab = () => (
    <div style={st.sideCard}>
      <div style={st.sideLabel}>Notes & Backstory</div>
      <DebouncedTextarea
        rows={14} value={char.notes || ''}
        onChange={v => updateField('notes', v)}
        placeholder="Write notes, backstory, quest log..."
        style={{ width: '100%', resize: 'vertical', fontSize: '13px', lineHeight: 1.6 }}
      />
    </div>
  );

  const sheetCtx = {
    char, scores, profBonus, skillProfBonus, rollResults, diceRolling, setRollMenu, logRoll,
    doRollWithResult, doAdvantage, doDisadvantage, hasAttackDisadvantage, hasAttackAdvantage,
    hasAbilityDisadvantage, hasStealthDisadvantage, activeConditions, CONDITION_EFFECTS,
    upcastLevels, getUpcastDamage, setUpcast, spellSlotData, pactData, usedSlots, updateField, updateChar,
  };

  return (
    <SheetCtx.Provider value={sheetCtx}>
    <div style={st.sheet}>
      {/* Campaign bars. The right gap keeps them clear of the floating roll-log button (fixed, top right). */}
      <div style={{ marginRight: '48px' }}>
        {readOnly && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', padding: '8px 14px', marginBottom: '10px', borderRadius: '8px', background: 'rgba(96, 165, 250, 0.1)', border: '1px solid rgba(96, 165, 250, 0.4)', fontSize: '13px' }}>
            <strong style={{ color: '#93c5fd' }}>Read-only</strong>
            <span style={{ color: 'var(--text-dim)' }}>
              This is {shared.playerName ? <><strong style={{ color: 'var(--text)' }}>{shared.playerName}</strong>'s character</> : 'another player\'s character'}, shared with the campaign.
              You can look around and roll, but nothing you click changes it.
            </span>
            {shared.updatedText && <span style={{ marginLeft: 'auto', color: 'var(--text-dim)', fontSize: '12px' }}>Updated {shared.updatedText}</span>}
          </div>
        )}
        {!readOnly && char.campaignId && (
          <CampaignTurnBar campaignId={char.campaignId} kick={turnBarKick} diceRolling={diceRolling}
            onRoll={() => doRollWithResult('Initiative', `1d20${initiative >= 0 ? '+' : ''}${initiative}`)} />
        )}
      </div>
      {/* ═══ HEADER ═══ */}
      <div style={st.header}>
        {char.avatarUrl ? (
          <img src={char.avatarUrl} alt="" onClick={() => setShowAvatar(true)} style={{ width: '96px', height: '96px', borderRadius: '6px', objectFit: 'cover', border: '2px solid var(--gold-dim)', flexShrink: 0, cursor: 'pointer' }} />
        ) : (
          <div style={{ width: '96px', height: '96px', borderRadius: '6px', background: 'var(--surface)', border: '2px solid var(--gold-dim)', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '32px', color: 'var(--gold-dim)', fontFamily: 'Cinzel, serif', fontWeight: 700 }}>
            {(char.name || '?')[0].toUpperCase()}
          </div>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Link to={readOnly ? shared.backTo : '/characters'} style={{ fontSize: '12px', color: 'var(--text-dim)' }}>{readOnly ? '← Back to campaign' : '← Back'}</Link>
          </div>
          <h1 style={{ fontSize: '24px', margin: '2px 0 4px', lineHeight: 1 }}>{char.name}</h1>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {char.race && <span className="badge badge-race">{char.race}</span>}
            {charIsMulticlass
              ? charClasses.map((cc, i) => (
                  <span key={i} className="badge badge-class" onClick={() => selectTab('subclass')} style={{ cursor: 'pointer' }} title="Open the Subclass tab">{cc.class}{cc.subclass ? ` · ${cc.subclass}` : ''} {cc.level}</span>
                ))
              : char.class && <span className="badge badge-class" onClick={() => selectTab('subclass')} style={{ cursor: 'pointer' }} title="Open the Subclass tab">{char.class}{char.subclass ? ` · ${char.subclass}` : ''}</span>}
            {subclassPanels.some(p => p.needsPick) && (
              <span className="badge" onClick={() => selectTab('subclass')} title="Open the Subclass tab" style={{ cursor: 'pointer', background: 'rgba(200,168,78,0.15)', border: '1px solid var(--gold)', color: 'var(--gold)' }}>Choose subclass</span>
            )}
            <span className="badge badge-level">Level {char.level}{charIsMulticlass ? ' (total)' : ''}</span>
            {char.alignment && <span className="badge" style={{ background: '#1a1a2e', border: '1px solid #3a3a6e', color: '#8080c0' }}>{char.alignment}</span>}
          </div>
        </div>
        {/* Rests, Level Up, layout and the editor change the character — hidden on a shared sheet. */}
        <div style={{ display: readOnly ? 'none' : 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', minWidth: 0 }}>
          <Tip text={char.inspiration
            ? 'You have Heroic Inspiration! Click to use it. Add 1d20 to any attack, save, or ability check you make.'
            : 'Grant Heroic Inspiration. When active, you can add 1d20 to any attack roll, saving throw, or ability check.'}>
            <button
              onClick={() => updateField('inspiration', !char.inspiration)}
              style={{
                padding: '8px 16px', fontSize: '13px', fontWeight: 700,
                fontFamily: 'Cinzel, serif', letterSpacing: '0.5px', whiteSpace: 'nowrap',
                borderRadius: '8px', cursor: 'pointer',
                border: char.inspiration ? '2px solid var(--gold)' : '2px solid var(--border)',
                background: char.inspiration
                  ? 'linear-gradient(135deg, rgba(200, 168, 78, 0.25), rgba(200, 168, 78, 0.1))'
                  : 'var(--surface)',
                color: char.inspiration ? 'var(--gold)' : 'var(--text-dim)',
                boxShadow: char.inspiration ? '0 0 12px rgba(200, 168, 78, 0.3), inset 0 0 8px rgba(200, 168, 78, 0.1)' : 'none',
                animation: char.inspiration ? 'pulse 2s infinite' : 'none',
                transition: 'all 0.2s ease',
              }}
            >
              {char.inspiration ? '★' : '☆'} Heroic Inspiration
            </button>
          </Tip>
          {/* Milestone characters have no XP widget, which used to be the only way into Level Up. */}
          {!isXpMode && (char.level || 1) < 20 && (
            <Tip text="Level Up: advance one of your classes or add a new one (multiclass). Choose average or rolled HP.">
              <button
                onClick={() => setLevelUpModal({ targetClass: charClasses[0]?.class || char.class, isNew: false, subclass: '', useAvg: true })}
                style={{
                  padding: '8px 14px', fontSize: '12px', fontWeight: 600, whiteSpace: 'nowrap',
                  fontFamily: 'Cinzel, serif', borderRadius: '8px', cursor: 'pointer',
                  border: '2px solid var(--gold-dim)', background: 'var(--surface)',
                  color: 'var(--gold)', transition: 'all 0.2s ease',
                }}>
                Level Up
              </button>
            </Tip>
          )}
          <Tip text={`Short Rest: Spend 1 hit die (${formatHitDice(char) || char.hitDice || HIT_DICE[char.class] || 'd8'} + CON mod) to heal.\n${char.hitDiceRemaining ?? char.level} of ${char.level} hit dice remaining.`}>
            <button onClick={doShortRest}
              style={{
                padding: '8px 14px', fontSize: '12px', fontWeight: 600, whiteSpace: 'nowrap',
                fontFamily: 'Cinzel, serif', borderRadius: '8px', cursor: 'pointer',
                border: '2px solid var(--border)', background: 'var(--surface)',
                color: 'var(--text-dim)', transition: 'all 0.2s ease',
              }}>
              Short Rest
            </button>
          </Tip>
          <Tip text="Long Rest: Restore all HP, all spell slots, regain half your hit dice (min 1), and reset death saves. Takes 8 hours.">
            <button onClick={doLongRest}
              style={{
                padding: '8px 14px', fontSize: '12px', fontWeight: 600, whiteSpace: 'nowrap',
                fontFamily: 'Cinzel, serif', borderRadius: '8px', cursor: 'pointer',
                border: '2px solid var(--border)', background: 'var(--surface)',
                color: 'var(--text-dim)', transition: 'all 0.2s ease',
              }}>
              Long Rest
            </button>
          </Tip>
          <Tip text={editMode ? 'Exit layout edit mode.' : 'Rearrange widgets: move them between columns and reorder them.'}>
            <button
              onClick={() => setEditMode(m => !m)}
              style={{
                padding: '8px 12px', fontSize: '14px', fontWeight: 600,
                borderRadius: '8px', cursor: 'pointer',
                border: editMode ? '2px solid var(--gold)' : '2px solid var(--border)',
                background: editMode ? 'rgba(200, 168, 78, 0.15)' : 'var(--surface)',
                color: editMode ? 'var(--gold)' : 'var(--text-dim)',
                transition: 'all 0.2s ease',
              }}>
              {editMode ? '✓ Done' : '⋮⋮'}
            </button>
          </Tip>
          <Tip text="Edit Character: Change ability scores, class, race, spells, equipment, and other character details.">
            <button
              onClick={() => navigate(`/characters/${id}/edit`)}
              style={{
                padding: '8px 12px', fontSize: '14px', fontWeight: 600,
                borderRadius: '8px', cursor: 'pointer',
                border: '2px solid var(--border)', background: 'var(--surface)',
                color: 'var(--text-dim)', transition: 'all 0.2s ease',
              }}>
              ⚙
            </button>
          </Tip>
        </div>
      </div>

      {/* ═══ ABILITY SCORE BAR ═══ */}
      <div style={st.abilityBar}>
        {ABILITIES.map(ab => {
          const score = scores[ab] ?? 10;
          const mod = modVal(score);
          const bonus = mod >= 0 ? `+${mod}` : `${mod}`;
          return (
            <div key={ab} style={st.abilityCell} className="cc-skill"
              onClick={() => {
                const label = `${ab.charAt(0).toUpperCase() + ab.slice(1)} Check`;
                const formula = `1d20${bonus}`;
                if (hasAbilityDisadvantage) doDisadvantage(label, formula);
                else doRollWithResult(label, formula);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setRollMenu({ x: e.clientX, y: e.clientY, label: `${ab.charAt(0).toUpperCase() + ab.slice(1)} Check`, formula: `1d20${bonus}`, type: 'attack' });
              }}>
              <span style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1.5px', color: 'var(--text-dim)', fontWeight: 600 }}>{ab.toUpperCase()}</span>
              {rollResults[`${ab.charAt(0).toUpperCase() + ab.slice(1)} Check`] ? (
                <span style={{ fontSize: '24px', fontWeight: 800, lineHeight: 1.1, color: 'var(--gold)' }}>
                  {rollResults[`${ab.charAt(0).toUpperCase() + ab.slice(1)} Check`].total}
                </span>
              ) : (
                <span style={{ fontSize: '24px', fontWeight: 700, lineHeight: 1.1 }}>{bonus}</span>
              )}
              <span style={{ fontSize: '12px', color: 'var(--text-dim)', background: 'var(--surface)', borderRadius: '10px', padding: '1px 8px', marginTop: '2px', border: '1px solid var(--border)' }}>{score}</span>
            </div>
          );
        })}
      </div>

      {/* Edit mode bar */}
      {editMode && (
        <div style={{
          marginBottom: '12px', padding: '8px 16px', background: 'var(--accent)',
          border: '1px solid var(--gold-dim)', borderRadius: '8px',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px',
        }}>
          <span style={{ fontSize: '12px', color: 'var(--gold)', fontWeight: 600 }}>
            Layout Edit Mode — Drag sidebar edge to resize.
          </span>
          <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-dim)' }}>Columns:</span>
            {[2, 3, 4].map(n => (
              <button key={n} className="cc-skill"
                onClick={() => {
                  setColumnCount(n);
                  setLayout(prev => {
                    const next = fitLayoutToColumns(prev, columnsFor(n));
                    if (char?._id) saveLayout(char._id, next);
                    return next;
                  });
                  if (char?._id) saveColumnCount(char._id, n);
                }}
                style={{
                  width: '28px', height: '28px', borderRadius: '6px', cursor: 'pointer', fontSize: '14px', fontWeight: 700,
                  background: columnCount === n ? 'var(--gold)' : 'var(--surface)',
                  border: `1px solid ${columnCount === n ? 'var(--gold)' : 'var(--border)'}`,
                  color: columnCount === n ? 'var(--bg-dark)' : 'var(--text-dim)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0,
                }}>{n}</button>
            ))}
            <button className="btn btn-primary" style={{ padding: '4px 14px', fontSize: '12px', marginLeft: '8px' }}
              onClick={() => { setLayout(DEFAULT_LAYOUT); setColumnCount(2); if (char?._id) { saveLayout(char._id, DEFAULT_LAYOUT); setSidebarWidth(340); saveSidebarWidth(char._id, 340); saveColumnCount(char._id, 2); } }}>
              Reset Layout
            </button>
          </div>
        </div>
      )}

      {/* ═══ MAIN LAYOUT ═══ */}
      <div style={st.layout}>
        {/* Left column */}
        <div style={st.sidebar}>
          {leftWidgets.map(w => (
            <div key={w.id} style={{ marginTop: editMode ? '16px' : '0' }}>
              {renderWidget(w.id)}
            </div>
          ))}
          {leftWidgets.length === 0 && (
            <div style={{ minHeight: '60px', border: '1px dashed var(--border)', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-dim)', fontSize: '12px' }}>
              {editMode ? 'Use ← arrows to move widgets here' : ''}
            </div>
          )}
        </div>

        {/* Resize handle */}
        <div
          style={{
            position: 'absolute', left: `${sidebarWidth - 2}px`, top: 0, bottom: 0,
            width: '6px', cursor: 'col-resize', zIndex: 20,
            background: editMode ? 'var(--gold-dim)' : 'transparent',
            opacity: editMode ? 0.5 : 0,
            borderRadius: '3px',
            transition: 'opacity 0.15s, background 0.15s',
          }}
          onMouseDown={e => {
            resizing.current = true;
            resizeStart.current = { x: e.clientX, w: sidebarWidth };
            document.body.style.cursor = 'col-resize';
            document.body.style.userSelect = 'none';
          }}
          onMouseEnter={e => { if (!resizing.current) e.currentTarget.style.opacity = '0.8'; }}
          onMouseLeave={e => { if (!resizing.current) e.currentTarget.style.opacity = editMode ? '0.5' : '0'; }}
        />

        {/* Right column */}
        <div>
          {rightWidgets.map(w => (
            <div key={w.id} style={{ marginTop: editMode ? '16px' : '0' }}>
              {renderWidget(w.id)}
            </div>
          ))}
          {rightWidgets.length === 0 && editMode && (
            <div style={{ minHeight: '60px', border: '1px dashed var(--border)', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-dim)', fontSize: '12px' }}>
              Drop widgets here
            </div>
          )}
        </div>

        {/* Mid column (3+ columns) */}
        {columnCount >= 3 && (
          <div>
            {midWidgets.map(w => (
              <div key={w.id} style={{ marginTop: editMode ? '16px' : '0' }}>
                {renderWidget(w.id)}
              </div>
            ))}
            {midWidgets.length === 0 && editMode && (
              <div style={{ minHeight: '60px', border: '1px dashed var(--border)', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-dim)', fontSize: '12px' }}>
                Drop widgets here
              </div>
            )}
          </div>
        )}

        {/* Far column (4 columns) */}
        {columnCount >= 4 && (
          <div>
            {farWidgets.map(w => (
              <div key={w.id} style={{ marginTop: editMode ? '16px' : '0' }}>
                {renderWidget(w.id)}
              </div>
            ))}
            {farWidgets.length === 0 && editMode && (
              <div style={{ minHeight: '60px', border: '1px dashed var(--border)', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-dim)', fontSize: '12px' }}>
                Drop widgets here
              </div>
            )}
          </div>
        )}
      </div>

      {/* ═══ ROLL CONTEXT MENU ═══ */}
      {rollMenu && (
        <div style={{
          position: 'fixed', left: rollMenu.x, top: rollMenu.y, zIndex: 2000,
          background: 'var(--bg-card)', border: '1px solid var(--gold-dim)', borderRadius: '8px',
          boxShadow: '0 8px 32px rgba(0,0,0,0.7)', overflow: 'hidden', minWidth: '180px',
        }} onClick={e => e.stopPropagation()}>
          <div style={{ padding: '8px 12px', fontSize: '12px', color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '1px', borderBottom: '1px solid var(--border)' }}>
            {rollMenu.label}
          </div>
          {/* Normal roll */}
          <div
            className="cc-skill"
            onClick={() => { doRollWithResult(rollMenu.label, rollMenu.formula); setRollMenu(null); }}
            style={{ padding: '10px 14px', cursor: 'pointer', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px', borderBottom: '1px solid var(--surface)' }}>
            <span style={{ fontSize: '16px' }}>🎲</span> Normal Roll
          </div>
          {rollMenu.type === 'attack' ? (
            <>
              {/* Advantage */}
              <div
                className="cc-skill"
                onClick={() => { doAdvantage(rollMenu.label, rollMenu.formula); setRollMenu(null); }}
                style={{ padding: '10px 14px', cursor: 'pointer', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px', color: '#4ade80', borderBottom: '1px solid var(--surface)' }}>
                <span style={{ fontSize: '16px' }}>⬆</span> Advantage <span style={{ marginLeft: 'auto', fontSize: '12px', opacity: 0.6 }}>2d20 take high</span>
              </div>
              {/* Disadvantage */}
              <div
                className="cc-skill"
                onClick={() => { doDisadvantage(rollMenu.label, rollMenu.formula); setRollMenu(null); }}
                style={{ padding: '10px 14px', cursor: 'pointer', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px', color: '#f87171' }}>
                <span style={{ fontSize: '16px' }}>⬇</span> Disadvantage <span style={{ marginLeft: 'auto', fontSize: '12px', opacity: 0.6 }}>2d20 take low</span>
              </div>
            </>
          ) : (
            <>
              {/* Crit */}
              <div
                className="cc-skill"
                onClick={() => { doCrit(rollMenu.label, rollMenu.formula); setRollMenu(null); }}
                style={{ padding: '10px 14px', cursor: 'pointer', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px', color: '#f87171', borderBottom: '1px solid var(--surface)' }}>
                <span style={{ fontSize: '16px' }}>💥</span> Critical Hit <span style={{ marginLeft: 'auto', fontSize: '12px', opacity: 0.6 }}>double dice</span>
              </div>
              {/* Half damage */}
              <div
                className="cc-skill"
                onClick={async () => {
                  const r = await rollDice3D(rollMenu.formula, `${rollMenu.label} (Half)`);
                  if (!r) return; // dice already in the air
                  const half = Math.floor(r.total / 2);
                  setRollResults(prev => ({ ...prev, [rollMenu.label]: { total: half, time: Date.now(), tag: 'HALF' } }));
                  setTimeout(() => setRollResults(prev => { const n = { ...prev }; if (n[rollMenu.label]?.time && Date.now() - n[rollMenu.label].time >= 7500) delete n[rollMenu.label]; return n; }), 8000);
                  setRollMenu(null);
                }}
                style={{ padding: '10px 14px', cursor: 'pointer', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '8px', color: '#fbbf24' }}>
                <span style={{ fontSize: '16px' }}>½</span> Half Damage <span style={{ marginLeft: 'auto', fontSize: '12px', opacity: 0.6 }}>save success</span>
              </div>
            </>
          )}
        </div>
      )}

      {/* ═══ SIDE PANEL OVERLAY ═══ */}
      {sidePanel && (
        <>
          <div style={{ ...st.panelOverlay, opacity: panelVisible ? 1 : 0 }} onClick={() => setSidePanel(null)} />
          <div style={{ ...st.panel, transform: panelVisible ? 'translateX(0)' : 'translateX(100%)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
              <div>
                <h2 style={{ fontSize: '20px', lineHeight: 1.2, margin: 0, color: sidePanel.data.rarity && sidePanel.data.rarity !== 'common' ? rarityColor(sidePanel.data.rarity) : undefined }}>{sidePanel.data.name}</h2>
                <div style={{ display: 'flex', gap: '6px', marginTop: '6px', flexWrap: 'wrap' }}>
                  {sidePanel.type === 'spell' && (
                    <>
                      {sidePanel.data.level === 0
                        ? <span className="badge badge-level">Cantrip</span>
                        : sidePanel.data.level > 0 && <span className="badge badge-level">Level {sidePanel.data.level}</span>
                      }
                      {sidePanel.data.school && <span className="badge badge-class">{sidePanel.data.school}</span>}
                      {sidePanel.data.source === 'race' && <span className="badge" style={{ background: '#1a102a', border: '1px solid #6b4a8a', color: '#b07ee0' }}>Racial</span>}
                      {sidePanel.data.concentration && <span className="badge" style={{ background: '#1a2a1a', border: '1px solid #4a8a4a', color: '#80c080' }}>Concentration</span>}
                      {sidePanel.data.ritual && <span className="badge" style={{ background: '#1a1a2e', border: '1px solid #4a4a8a', color: '#8080c0' }}>Ritual</span>}
                    </>
                  )}
                  {sidePanel.type === 'item' && (
                    <>
                      {sidePanel.data.category && <span className="badge badge-class">{sidePanel.data.subcategory || sidePanel.data.category}</span>}
                      {sidePanel.data.rarity && sidePanel.data.rarity !== 'common' && (
                        <span className="badge" style={{ background: '#1a2a1a', border: '1px solid var(--gold-dim)', color: 'var(--gold)' }}>{sidePanel.data.rarity}</span>
                      )}
                    </>
                  )}
                </div>
              </div>
              <button className="cc-skill" onClick={() => setSidePanel(null)} style={{ background: 'none', border: 'none', color: 'var(--text-dim)', fontSize: '20px', cursor: 'pointer', padding: '4px 10px', borderRadius: '6px', lineHeight: 1 }}>✕</button>
            </div>

            {/* Spell panel */}
            {sidePanel.type === 'spell' && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '8px', marginBottom: '16px' }}>
                  {[
                    { label: 'Casting Time', value: sidePanel.data.castingTime },
                    { label: 'Range', value: sidePanel.data.range },
                    { label: 'Duration', value: sidePanel.data.duration },
                    { label: 'Components', value: sidePanel.data.components?.join(', ') || '—' },
                  ].map(item => (
                    <div key={item.label} style={{ background: 'var(--surface)', padding: '8px 10px', borderRadius: '6px', border: '1px solid var(--border)' }}>
                      <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', marginBottom: '2px' }}>{item.label}</div>
                      <div style={{ fontSize: '13px' }}>{item.value || '—'}</div>
                    </div>
                  ))}
                </div>

                {(sidePanel.data.attackType || sidePanel.data.savingThrow || sidePanel.data.damage) && (
                  <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}>
                    {sidePanel.data.attackType && (() => {
                      const spMod = modVal(scores[primaryCastAbility] ?? 10);
                      return (
                        <RollBtn label={`${sidePanel.data.name} Attack`} formula={`1d20+${spMod + profBonus}`}
                          style={{ padding: '6px 14px', borderRadius: '20px', fontSize: '12px', background: 'var(--accent)', border: '1px solid var(--gold-dim)' }}>
                          Attack: +{spMod + profBonus}
                        </RollBtn>
                      );
                    })()}
                    {sidePanel.data.savingThrow && (() => {
                      const spMod = modVal(scores[primaryCastAbility] ?? 10);
                      const dc = 8 + spMod + profBonus;
                      return (
                        <div style={{ background: 'var(--accent)', padding: '6px 12px', borderRadius: '20px', fontSize: '12px', border: '1px solid var(--gold-dim)' }}>
                          <span style={{ color: 'var(--text-dim)' }}>Save: </span>
                          <span style={{ color: 'var(--gold)', fontWeight: 600 }}>{sidePanel.data.savingThrow} DC {dc}</span>
                          {sidePanel.data.saveEffect && <span style={{ color: 'var(--text-dim)' }}> ({sidePanel.data.saveEffect})</span>}
                        </div>
                      );
                    })()}
                    {sidePanel.data.damage && (() => {
                      const panelDamage = cantripDamage(sidePanel.data, char.level || 1);
                      return (
                        <RollBtn label={`${sidePanel.data.name} Damage`} formula={panelDamage} type="damage"
                          style={{ padding: '6px 14px', borderRadius: '20px', fontSize: '12px', background: 'var(--accent)', border: '1px solid var(--gold-dim)' }}>
                          Damage: {panelDamage} {sidePanel.data.damageType || ''}
                        </RollBtn>
                      );
                    })()}
                  </div>
                )}

                {sidePanel.data.materialComponent && (
                  <div style={{ fontSize: '12px', color: 'var(--text-dim)', marginBottom: '12px', padding: '6px 10px', background: 'var(--surface)', borderRadius: '4px', border: '1px solid var(--border)' }}>
                    <strong style={{ color: 'var(--text)' }}>Material:</strong> {sidePanel.data.materialComponent}
                  </div>
                )}

                {sidePanel.data.aoe && (
                  <div style={{ fontSize: '12px', color: 'var(--text-dim)', marginBottom: '12px', padding: '6px 10px', background: 'rgba(59, 130, 246, 0.08)', borderRadius: '4px', border: '1px solid rgba(59, 130, 246, 0.3)' }}>
                    <strong style={{ color: '#60a5fa' }}>Area of Effect:</strong> {sidePanel.data.aoeSize ? `${sidePanel.data.aoeSize}-foot ` : ''}{sidePanel.data.aoeShape?.toLowerCase() || 'area'}{sidePanel.data.aoeDetails ? ` (${sidePanel.data.aoeDetails})` : ''}
                  </div>
                )}

                <div style={{ marginBottom: '16px' }}>
                  <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', marginBottom: '6px' }}>Description</div>
                  <p style={{ fontSize: '13px', lineHeight: 1.6, color: 'var(--text)', whiteSpace: 'pre-wrap' }}>{sidePanel.data.description}</p>
                </div>

                {sidePanel.data.higherLevels && (
                  <div style={{ padding: '10px 12px', background: 'var(--surface)', borderRadius: '6px', border: '1px solid var(--gold-dim)' }}>
                    <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--gold)', marginBottom: '4px', fontWeight: 600 }}>At Higher Levels</div>
                    <p style={{ fontSize: '12px', lineHeight: 1.5, color: 'var(--text-dim)' }}>{sidePanel.data.higherLevels}</p>
                  </div>
                )}

                {sidePanel.data.sourceRace && (
                  <div style={{ marginTop: '16px', fontSize: '12px', color: 'var(--text-dim)', borderTop: '1px solid var(--border)', paddingTop: '12px' }}>
                    <span style={{ color: '#b07ee0' }}>Source:</span> {sidePanel.data.sourceRace}
                  </div>
                )}
              </>
            )}

            {/* Item panel */}
            {sidePanel.type === 'item' && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '8px', marginBottom: '16px' }}>
                  {[
                    { label: 'Cost', value: sidePanel.data.cost },
                    { label: 'Weight', value: sidePanel.data.weight },
                    sidePanel.data.damage && { label: 'Damage', value: `${sidePanel.data.damage} ${sidePanel.data.damageType || ''}` },
                    sidePanel.data.ac && { label: 'Armor Class', value: sidePanel.data.ac },
                  ].filter(Boolean).map(item => (
                    <div key={item.label} style={{ background: 'var(--surface)', padding: '8px 10px', borderRadius: '6px', border: '1px solid var(--border)' }}>
                      <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', marginBottom: '2px' }}>{item.label}</div>
                      <div style={{ fontSize: '13px' }}>{item.value || '—'}</div>
                    </div>
                  ))}
                </div>

                {sidePanel.data.damage && (
                  <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
                    <RollBtn label={`${sidePanel.data.name} Damage`} formula={sidePanel.data.damage} type="damage"
                      style={{ padding: '6px 14px', borderRadius: '20px', fontSize: '12px', background: 'var(--accent)', border: '1px solid var(--gold-dim)' }}>
                      Roll Damage: {sidePanel.data.damage}
                    </RollBtn>
                  </div>
                )}

                {sidePanel.data.properties?.length > 0 && (
                  <div style={{ fontSize: '12px', color: 'var(--text-dim)', marginBottom: '12px' }}>
                    <strong style={{ color: 'var(--text)' }}>Properties:</strong> {sidePanel.data.properties.join(', ')}
                  </div>
                )}

                {weaponNeedsAmmo(sidePanel.data) && (() => {
                  const wpnName = (sidePanel.data.name || '').toLowerCase();
                  // Find equipped ammo matching this weapon (handles homebrew ammoType)
                  const matchingAmmo = (char.equippedItems || []).filter(name => ammoMatchesWeapon(name, sidePanel.data));
                  const ammoLabel = sidePanel.data.ammoType || (wpnName.includes('crossbow') ? 'Bolts' : wpnName.includes('sling') ? 'Bullets' : wpnName.includes('blowgun') ? 'Needles' : 'Arrows');
                  return (
                    <div style={{ fontSize: '12px', marginBottom: '12px', padding: '8px 10px', background: 'var(--surface)', borderRadius: '6px', border: '1px solid var(--border)' }}>
                      <div style={{ marginBottom: matchingAmmo.length > 0 ? '6px' : 0 }}>
                        <strong style={{ color: 'var(--text)' }}>Ammunition:</strong>{' '}
                        <span style={{ color: 'var(--text-dim)' }}>Uses {ammoLabel}</span>
                      </div>
                      {matchingAmmo.length > 0 ? matchingAmmo.map(a => {
                        const count = char.ammo?.[a] ?? defaultAmmoCount(a, equipCache.current[a]);
                        return (
                          <div key={a} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 0' }}>
                            <span style={{ color: 'var(--text-dim)' }}>{a}</span>
                            <span style={{ fontWeight: 700, color: count <= 0 ? '#f87171' : count <= 5 ? '#fbbf24' : 'var(--gold)' }}>
                              {count} left
                            </span>
                          </div>
                        );
                      }) : (
                        <div style={{ color: '#f87171', fontStyle: 'italic', fontSize: '11px' }}>No {ammoLabel.toLowerCase()} equipped</div>
                      )}
                    </div>
                  );
                })()}

                {/* Weapon Mastery */}
                {sidePanel.data.category === 'weapon' && (() => {
                  const baseName = sidePanel.data.name.replace(/^\+\d\s+/, '');
                  const mastery = sidePanel.data.mastery || WEAPON_MASTERY_MAP[baseName] || WEAPON_MASTERY_MAP[sidePanel.data.name];
                  const hasMasteryClass = charClasses.some(c => WEAPON_MASTERY_CLASSES[c.class]);
                  // Weapon Mastery is a 2024-only mechanic — same gate as the Actions-tab badge
                  // (see the `hasMastery` check above). Without this the panel would advertise a
                  // rule that does not exist for a 2014 character while the badge stayed hidden.
                  if (!mastery || char.ruleset !== '2024') return null;
                  const masteryData = WEAPON_MASTERIES[mastery];
                  return (
                    <div style={{ marginBottom: '12px', padding: '10px 12px', background: 'rgba(168, 85, 247, 0.08)', borderRadius: '6px', border: '1px solid rgba(168, 85, 247, 0.3)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                        <span style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: '#c084fc', fontWeight: 700 }}>Mastery: {mastery}</span>
                        {!hasMasteryClass && <span style={{ fontSize: '10px', color: 'var(--text-dim)', fontStyle: 'italic' }}>({char.class} does not have Weapon Mastery)</span>}
                      </div>
                      {masteryData && <p style={{ fontSize: '12px', lineHeight: 1.5, color: 'var(--text-dim)', margin: 0 }}>{masteryData.desc}</p>}
                    </div>
                  );
                })()}

                {sidePanel.data.description && (
                  <div style={{ marginBottom: '16px' }}>
                    <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', marginBottom: '6px' }}>Description</div>
                    <p style={{ fontSize: '13px', lineHeight: 1.6, color: 'var(--text)', whiteSpace: 'pre-wrap' }}>{sidePanel.data.description}</p>
                  </div>
                )}
              </>
            )}

            {/* Action panel */}
            {sidePanel.type === 'action' && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '8px', marginBottom: '16px' }}>
                  {[
                    { label: 'Action Type', value: sidePanel.data.actionType },
                    { label: 'Attack Type', value: sidePanel.data.attackType },
                    sidePanel.data.toHit != null && { label: 'To Hit', value: `+${sidePanel.data.toHit}` },
                    { label: 'Damage', value: sidePanel.data.damage },
                    { label: 'Damage Type', value: sidePanel.data.damageType },
                    { label: 'Stat', value: sidePanel.data.stat },
                    { label: 'Range/Area', value: sidePanel.data.range },
                    sidePanel.data.proficient != null && { label: 'Proficient', value: sidePanel.data.proficient ? 'Yes' : 'No' },
                  ].filter(i => i && i.value).map(item => (
                    <div key={item.label} style={{ background: 'var(--surface)', padding: '8px 10px', borderRadius: '6px', border: '1px solid var(--border)' }}>
                      <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', marginBottom: '2px' }}>{item.label}</div>
                      <div style={{ fontSize: '13px', fontWeight: 600 }}>{item.value}</div>
                    </div>
                  ))}
                </div>

                {sidePanel.data.description && (
                  <div style={{ marginBottom: '16px' }}>
                    <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', marginBottom: '6px' }}>Description</div>
                    <p style={{ fontSize: '13px', lineHeight: 1.6, color: 'var(--text)', whiteSpace: 'pre-wrap' }}>{sidePanel.data.description}</p>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}

      {/* ═══ NOTICE TOAST (subclass HP reminders) ═══ */}
      {noticeToast && (
        <div role="status" style={{
          position: 'fixed', bottom: '80px', left: 0, right: 0, marginInline: 'auto', width: 'fit-content', maxWidth: 'min(520px, 90vw)',
          background: 'radial-gradient(ellipse at center, rgba(40, 32, 12, 0.97), rgba(20, 16, 6, 0.97))',
          border: '2px solid var(--gold)', borderRadius: '16px', padding: '16px 24px',
          zIndex: 9500, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px',
          boxShadow: '0 0 40px rgba(200, 168, 78, 0.3), 0 8px 32px rgba(0,0,0,0.8)', animation: 'fadeIn 0.3s ease',
        }}>
          <div style={{ fontSize: '14px', color: 'var(--gold)', textTransform: 'uppercase', letterSpacing: '2px', fontFamily: 'Cinzel, serif', fontWeight: 600 }}>
            {noticeToast.title}
          </div>
          <div style={{ fontSize: '13px', color: 'var(--text)', textAlign: 'center', lineHeight: 1.5 }}>{noticeToast.message}</div>
        </div>
      )}

      {/* ═══ HEAL TOAST ═══ */}
      {healToast && (
        <div style={{
          position: 'fixed', bottom: '80px', left: 0, right: 0, marginInline: 'auto', width: 'fit-content',
          background: healToast.error
            ? 'radial-gradient(ellipse at center, rgba(40, 16, 16, 0.97), rgba(20, 8, 8, 0.97))'
            : 'radial-gradient(ellipse at center, rgba(16, 40, 16, 0.97), rgba(8, 20, 8, 0.97))',
          border: `2px solid ${healToast.error ? '#f87171' : '#4ade80'}`,
          borderRadius: '16px', padding: '20px 32px',
          zIndex: 9500, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px',
          boxShadow: healToast.error
            ? '0 0 40px rgba(248, 113, 113, 0.3), 0 8px 32px rgba(0,0,0,0.8)'
            : '0 0 40px rgba(74, 222, 128, 0.3), 0 8px 32px rgba(0,0,0,0.8)',
          animation: 'fadeIn 0.3s ease',
        }}>
          <div style={{ fontSize: '14px', color: healToast.error ? '#f87171' : '#4ade80', textTransform: 'uppercase', letterSpacing: '2px', fontFamily: 'Cinzel, serif', fontWeight: 600 }}>
            Short Rest
          </div>
          {healToast.error ? (
            <div style={{ fontSize: '18px', fontWeight: 700, color: '#f87171', fontFamily: 'Cinzel, serif', textAlign: 'center' }}>
              {healToast.error}
            </div>
          ) : (
            <div style={{ fontSize: '48px', fontWeight: 800, color: '#4ade80', fontFamily: 'Cinzel, serif', lineHeight: 1, textShadow: '0 0 20px rgba(74, 222, 128, 0.5)' }}>
              +{healToast.amount} HP
            </div>
          )}
          <div style={{ fontSize: '14px', color: 'var(--text-dim)', marginTop: '4px' }}>
            <span style={{ color: healToast.error ? '#f87171' : '#4ade80', fontWeight: 700 }}>{healToast.newHp}</span>
            <span> / {healToast.maxHp} HP</span>
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-dim)', marginTop: '2px' }}>
            {healToast.diceUsed} / {healToast.diceMax} hit dice remaining
          </div>
        </div>
      )}

      {/* ═══ LONG REST TOAST ═══ */}
      {longRestToast && (
        <div style={{
          position: 'fixed', bottom: '80px', left: 0, right: 0, marginInline: 'auto', width: 'fit-content',
          background: 'radial-gradient(ellipse at center, rgba(20, 24, 48, 0.97), rgba(8, 10, 24, 0.97))',
          border: '2px solid var(--gold)', borderRadius: '16px', padding: '20px 32px',
          zIndex: 9500, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px',
          boxShadow: '0 0 40px rgba(201, 162, 39, 0.25), 0 8px 32px rgba(0,0,0,0.8)',
          animation: 'fadeIn 0.3s ease', textAlign: 'center',
        }}>
          <div style={{ fontSize: '14px', color: 'var(--gold)', textTransform: 'uppercase', letterSpacing: '2px', fontFamily: 'Cinzel, serif', fontWeight: 600 }}>
            🌙 Long Rest
          </div>
          <div style={{ fontSize: '30px', fontWeight: 800, color: 'var(--gold)', fontFamily: 'Cinzel, serif', lineHeight: 1.1, textShadow: '0 0 20px rgba(201, 162, 39, 0.4)' }}>
            Fully Rested
          </div>
          <div style={{ fontSize: '13px', color: 'var(--text-dim)', marginTop: '4px', lineHeight: 1.6 }}>
            {longRestToast.hpRestored > 0 && <div><span style={{ color: '#4ade80', fontWeight: 700 }}>+{longRestToast.hpRestored} HP</span> restored to full ({longRestToast.maxHp})</div>}
            {longRestToast.hpRestored === 0 && <div>HP already full ({longRestToast.maxHp})</div>}
            {longRestToast.diceRegained > 0 && <div><span style={{ color: 'var(--gold)', fontWeight: 700 }}>+{longRestToast.diceRegained}</span> hit dice regained</div>}
            <div>Spell slots &amp; feature uses reset</div>
          </div>
        </div>
      )}

      {/* ═══ ROLL TOAST NOTIFICATION ═══ */}
      {rollToast && (
        <div style={{
          position: 'fixed', bottom: '20px', left: '50%', transform: 'translateX(-50%)',
          background: 'var(--bg-dark, #0d0800)', border: '1px solid var(--gold-dim)',
          borderRadius: '10px', padding: '12px 20px', zIndex: 9000,
          display: 'flex', alignItems: 'center', gap: '12px',
          boxShadow: '0 4px 24px rgba(0,0,0,0.7)', minWidth: '200px',
          animation: 'fadeIn 0.2s ease',
        }}>
          <div style={{ fontSize: '24px', fontWeight: 800, color: 'var(--gold)', fontFamily: 'Cinzel, serif', minWidth: '40px', textAlign: 'center' }}>
            {rollToast.total}
          </div>
          <div>
            <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text)' }}>
              {rollToast.label}
              {rollToast.tag && (
                <span style={{
                  marginLeft: '6px', fontSize: '12px', padding: '2px 6px', borderRadius: '3px',
                  background: rollToast.tag === 'CRIT' ? '#3a1a1a' : rollToast.tag === 'ADV' ? '#1a3a1a' : '#3a3a1a',
                  color: rollToast.tag === 'CRIT' ? '#ff6666' : rollToast.tag === 'ADV' ? '#4ade80' : '#fbbf24',
                  border: `1px solid ${rollToast.tag === 'CRIT' ? '#ff4444' : rollToast.tag === 'ADV' ? '#2a6a2a' : '#6a6a2a'}`,
                  textTransform: 'uppercase', fontWeight: 700,
                }}>{rollToast.tag}</span>
              )}
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-dim)' }}>{rollToast.formula}</div>
          </div>
        </div>
      )}

      {/* ═══ ROLL LOG TOGGLE ═══ */}
      {!sidePanel && <button
        onClick={() => setShowRollLog(v => !v)}
        style={{
          position: 'fixed', top: '80px', right: '20px', zIndex: 8999,
          width: '36px', height: '36px', borderRadius: '8px',
          background: showRollLog ? 'var(--gold)' : 'var(--bg-card)',
          color: showRollLog ? 'var(--bg-dark)' : 'var(--gold)',
          border: '1px solid var(--gold-dim)', cursor: 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: '14px', boxShadow: '0 2px 12px rgba(0,0,0,0.5)',
          fontFamily: 'Cinzel, serif', fontWeight: 700,
        }}
        title="Roll Log"
      >
        {rollLog.length > 0 ? rollLog.length : '⋮'}
      </button>}

      {/* ═══ ROLL LOG PANEL ═══ */}
      {!sidePanel && showRollLog && (
        <div style={{
          position: 'fixed', top: '124px', right: '20px', zIndex: 8998,
          width: '380px', maxHeight: '500px', overflowY: 'auto',
          background: 'var(--bg-card, #1a1a2e)', border: '1px solid var(--gold-dim)',
          borderRadius: '12px', boxShadow: '0 4px 24px rgba(0,0,0,0.7)',
          padding: '16px',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <span style={{ fontSize: '14px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--gold)', fontFamily: 'Cinzel, serif' }}>Roll Log</span>
            {rollLog.length > 0 && (
              <button onClick={() => setRollLog([])}
                style={{ background: 'none', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', fontSize: '12px' }}>
                Clear
              </button>
            )}
          </div>
          {rollLog.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--text-dim)', fontSize: '12px' }}>
              No rolls yet. Click a skill, save, or attack to roll.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {rollLog.map((entry, i) => {
                const ago = Math.floor((Date.now() - entry.time) / 1000);
                const timeStr = ago < 60 ? `${ago}s ago` : ago < 3600 ? `${Math.floor(ago / 60)}m ago` : `${Math.floor(ago / 3600)}h ago`;
                return (
                  <div key={i} style={{
                    display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px',
                    borderRadius: '6px', background: 'var(--surface)', border: '1px solid var(--border)',
                  }}>
                    {entry.avatar ? (
                      <img src={entry.avatar} alt="" style={{ width: '32px', height: '32px', borderRadius: '6px', objectFit: 'cover', flexShrink: 0 }} />
                    ) : (
                      <div style={{ width: '32px', height: '32px', borderRadius: '6px', background: 'var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px', color: 'var(--gold)', fontWeight: 700, flexShrink: 0, border: '1px solid var(--gold-dim)' }}>
                        {(entry.who || '?')[0].toUpperCase()}
                      </div>
                    )}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '13px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {entry.label}
                        {entry.tag && (
                          <span style={{
                            fontSize: '12px', padding: '2px 5px', borderRadius: '3px',
                            background: entry.tag === 'CRIT' ? '#3a1a1a' : entry.tag === 'ADV' ? '#1a3a1a' : '#3a3a1a',
                            color: entry.tag === 'CRIT' ? '#ff6666' : entry.tag === 'ADV' ? '#4ade80' : '#fbbf24',
                            fontWeight: 700,
                          }}>{entry.tag}</span>
                        )}
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--text-dim)', display: 'flex', justifyContent: 'space-between', marginTop: '2px' }}>
                        <span><span style={{ color: 'var(--gold-dim)', fontWeight: 500 }}>{entry.who}</span> · {entry.formula}</span>
                        <span>{timeStr}</span>
                      </div>
                    </div>
                    <span style={{ fontSize: '20px', fontWeight: 800, color: 'var(--gold)', minWidth: '36px', textAlign: 'center', fontFamily: 'Cinzel, serif' }}>
                      {entry.total}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {/* Avatar enlarged modal */}
      {showAvatar && char.avatarUrl && (
        <div onClick={() => setShowAvatar(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexDirection: 'column', gap: '16px' }}>
          <img src={char.avatarUrl} alt={char.name} style={{ maxWidth: '85vw', maxHeight: '80vh', borderRadius: '8px', border: '2px solid var(--gold-dim)', objectFit: 'contain' }} />
          <div style={{ fontSize: '22px', fontFamily: 'Cinzel, serif', color: 'var(--gold)', fontWeight: 700, letterSpacing: '1px' }}>{char.name}</div>
        </div>
      )}

      {/* Short Rest Modal */}
      {shortRestModal && (() => {
        const hdPools = getHitDicePools(char);
        const hd = shortRestModal.selectedDie || hdPools[0]?.die || HIT_DICE[char.class] || 'd8';
        const conMod = modVal(scores.constitution ?? 10);
        const remaining = (char.hitDiceRemaining ?? char.level) - shortRestModal.diceSpent;
        const currentHpAfter = Math.min(char.maxHp, char.currentHp + shortRestModal.totalHealed);
        const atMax = currentHpAfter >= char.maxHp;
        return (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.8)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div style={{ background: 'var(--bg-card)', border: '2px solid var(--gold-dim)', borderRadius: '12px', padding: '24px', maxWidth: '400px', width: '90%' }}>
              <h3 style={{ fontFamily: 'Cinzel, serif', color: 'var(--gold)', marginBottom: '16px', fontSize: '20px' }}>Short Rest</h3>

              {/* HP Bar */}
              <div style={{ marginBottom: '16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', marginBottom: '4px' }}>
                  <span style={{ color: 'var(--text-dim)' }}>HP</span>
                  <span style={{ fontWeight: 700 }}>{currentHpAfter} / {char.maxHp}</span>
                </div>
                <div style={{ height: '8px', background: 'var(--surface)', borderRadius: '4px', overflow: 'hidden' }}>
                  <div style={{ height: '100%', width: `${(currentHpAfter / char.maxHp) * 100}%`, background: hpColor(currentHpAfter, char.maxHp), borderRadius: '4px', transition: 'width 0.3s' }} />
                </div>
              </div>

              {/* Hit Dice remaining */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', fontSize: '14px' }}>
                <span style={{ color: 'var(--text-dim)' }}>Hit Dice Remaining</span>
                <span style={{ fontWeight: 700, color: remaining > 0 ? 'var(--gold)' : '#f87171' }}>{remaining} / {char.level} ({hdPools.map(p => `${p.count}${p.die}`).join(' + ')})</span>
              </div>

              {/* Multiclass: choose which hit die to spend */}
              {hdPools.length > 1 && (
                <div style={{ display: 'flex', gap: '6px', marginBottom: '12px', flexWrap: 'wrap' }}>
                  {hdPools.map(p => (
                    <button key={p.die} className="cc-skill"
                      onClick={() => setShortRestModal(prev => ({ ...prev, selectedDie: p.die }))}
                      style={{ padding: '4px 12px', fontSize: '13px', borderRadius: '6px', cursor: 'pointer', fontWeight: 600,
                        background: hd === p.die ? 'var(--accent)' : 'var(--surface)',
                        border: `1px solid ${hd === p.die ? 'var(--gold)' : 'var(--border)'}`,
                        color: hd === p.die ? 'var(--gold)' : 'var(--text-dim)' }}>
                      {p.die}
                    </button>
                  ))}
                </div>
              )}

              {/* Roll log */}
              {shortRestModal.rolls.length > 0 && (
                <div style={{ marginBottom: '12px', maxHeight: '150px', overflowY: 'auto' }}>
                  {shortRestModal.rolls.map((r, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 8px', background: i % 2 === 0 ? 'var(--surface)' : 'transparent', borderRadius: '4px', fontSize: '13px' }}>
                      <span style={{ color: 'var(--text-dim)' }}>Die {i + 1}: {r.formula}</span>
                      <span style={{ fontWeight: 700, color: '#4ade80' }}>+{r.total} HP</span>
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 8px', borderTop: '1px solid var(--border)', marginTop: '4px', fontSize: '14px', fontWeight: 700 }}>
                    <span>Total Healed</span>
                    <span style={{ color: '#4ade80' }}>+{shortRestModal.totalHealed} HP</span>
                  </div>
                </div>
              )}

              {/* Buttons */}
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button className="btn" style={{ flex: 1, padding: '8px 16px', fontSize: '14px', background: remaining > 0 && !atMax ? 'linear-gradient(135deg, #1a3a1a, #2a5a2a)' : 'var(--surface)', border: `1px solid ${remaining > 0 && !atMax ? '#4ade80' : 'var(--border)'}`, color: remaining > 0 && !atMax ? '#4ade80' : 'var(--text-dim)', fontWeight: 700 }}
                  disabled={remaining <= 0 || atMax || diceRolling}
                  onClick={shortRestRollDie}>
                  Roll {hd} + {conMod}
                </button>
                {/* Disabled mid-roll: finishing then would drop the die that's still in the air. */}
                <button className="btn" style={{ flex: 1, padding: '8px 16px', fontSize: '14px', background: 'var(--accent)', border: '1px solid var(--gold-dim)', color: 'var(--gold)', fontWeight: 700, opacity: diceRolling ? 0.5 : 1 }}
                  disabled={diceRolling}
                  onClick={shortRestFinish}>
                  {shortRestModal.rolls.length > 0 ? 'Finish Rest' : 'Rest Without Healing'}
                </button>
              </div>

              {atMax && <div style={{ textAlign: 'center', fontSize: '12px', color: '#4ade80', marginTop: '8px' }}>Already at full HP!</div>}
              {remaining <= 0 && !atMax && <div style={{ textAlign: 'center', fontSize: '12px', color: '#f87171', marginTop: '8px' }}>No hit dice remaining!</div>}

              <button disabled={diceRolling} onClick={() => setShortRestModal(null)} style={{ display: 'block', margin: '12px auto 0', padding: '4px 16px', background: 'transparent', border: '1px solid var(--border)', borderRadius: '6px', color: 'var(--text-dim)', cursor: 'pointer', fontSize: '12px' }}>
                Cancel
              </button>
            </div>
          </div>
        );
      })()}

      {/* ═══ LEVEL UP MODAL (single- & multi-class) ═══ */}
      {levelUpModal && (() => {
        // Multiclassing needs the prerequisites of every class you already have AND the
        // new one (PHB p.163), checked against the scores the sheet shows (base + bonuses).
        const meetsOne = (cls) => {
          const req = MULTICLASS_REQS[cls];
          if (!req) return true;
          const main = Object.entries(req).filter(([k]) => k !== '_or');
          if (main.every(([ab, min]) => (scores[ab] ?? 10) >= min)) return true;
          if (req._or) return Object.entries(req._or).every(([ab, min]) => (scores[ab] ?? 10) >= min);
          return false;
        };
        const unmetCurrent = getCharClasses(char).map(c => c.class).filter(c => !meetsOne(c));
        const meetsReq = (cls) => meetsOne(cls) && unmetCurrent.length === 0;
        const reqText = (cls) => {
          const req = MULTICLASS_REQS[cls];
          if (!req) return '';
          const main = Object.entries(req).filter(([k]) => k !== '_or').map(([ab, min]) => `${ABBR[ab]} ${min}`).join(', ');
          const orPart = req._or ? ` or ${Object.entries(req._or).map(([ab, min]) => `${ABBR[ab]} ${min}`).join(', ')}` : '';
          return main + orPart;
        };
        const current = getCharClasses(char);
        const currentNames = current.map(c => c.class);
        const addable = Object.keys(CLASSES).filter(c => !currentNames.includes(c));
        const lu = levelUpModal;
        const targetInfo = CLASSES[lu.targetClass] || {};
        const targetCurrent = current.find(c => c.class === lu.targetClass);
        const resultingLevel = lu.isNew ? 1 : (targetCurrent ? targetCurrent.level + 1 : 1);
        const existingSubclass = lu.isNew ? '' : (targetCurrent?.subclass || '');
        // Prompt for subclass whenever the class reaches its unlock level without one set
        const subclassOptions = getSubclasses(lu.targetClass, char.ruleset);
        const needsSubclass = subclassOptions.length > 0 && !existingSubclass
          && resultingLevel >= getSubclassLevel(lu.targetClass, char.ruleset);
        const eligible = !lu.isNew || meetsReq(lu.targetClass);
        const hd = targetInfo.hitDice || HIT_DICE[lu.targetClass] || 'd8';
        const totalLvl = getTotalLevel(char);
        const canConfirm = eligible && (!needsSubclass || lu.subclass) && totalLvl < 20 && !diceRolling;
        const chip = (active) => ({ padding: '5px 12px', fontSize: '13px', borderRadius: '6px', cursor: 'pointer', fontWeight: 600, background: active ? 'var(--accent)' : 'var(--surface)', border: `1px solid ${active ? 'var(--gold)' : 'var(--border)'}`, color: active ? 'var(--gold)' : 'var(--text-dim)' });
        return (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.8)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div style={{ background: 'var(--bg-card)', border: '2px solid var(--gold-dim)', borderRadius: '12px', padding: '24px', maxWidth: '440px', width: '92%', maxHeight: '85vh', overflowY: 'auto' }}>
              <h3 style={{ fontFamily: 'Cinzel, serif', color: 'var(--gold)', marginBottom: '4px', fontSize: '20px' }}>Level Up</h3>
              <div style={{ fontSize: '12px', color: 'var(--text-dim)', marginBottom: '16px' }}>Total level {totalLvl} → {totalLvl + 1}</div>

              {/* Advance an existing class */}
              <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', marginBottom: '6px' }}>Advance a class</div>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '14px' }}>
                {current.map(c => (
                  <button key={c.class} style={chip(!lu.isNew && lu.targetClass === c.class)}
                    onClick={() => setLevelUpModal(prev => ({ ...prev, isNew: false, targetClass: c.class, subclass: '' }))}>
                    {c.class} {c.level} → {c.level + 1}
                  </button>
                ))}
              </div>

              {/* Add a new class */}
              {addable.length > 0 && (
                <>
                  <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', marginBottom: '6px' }}>Or multiclass into</div>
                  <select value={lu.isNew ? lu.targetClass : ''}
                    onChange={e => { const v = e.target.value; if (v) setLevelUpModal(prev => ({ ...prev, isNew: true, targetClass: v, subclass: '' })); }}
                    style={{ width: '100%', padding: '7px 10px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '6px', color: 'var(--text)', marginBottom: '8px' }}>
                    <option value="">— Choose a new class —</option>
                    {addable.map(c => <option key={c} value={c}>{c}{MULTICLASS_REQS[c] && !meetsReq(c) ? ' (requirements not met)' : ''}</option>)}
                  </select>
                  {lu.isNew && (
                    <div style={{ fontSize: '12px', marginBottom: '10px', padding: '8px 10px', background: 'var(--surface)', borderRadius: '6px', border: `1px solid ${eligible ? 'var(--border)' : '#6a2a2a'}` }}>
                      <div style={{ color: eligible ? '#4ade80' : '#f87171', fontWeight: 600, marginBottom: '4px' }}>
                        {eligible ? '✓ Meets requirements' : '✕ Requirements not met'}{reqText(lu.targetClass) ? ` — ${reqText(lu.targetClass)}` : ''}
                      </div>
                      {unmetCurrent.length > 0 && (
                        <div style={{ color: '#f87171', marginBottom: '4px' }}>
                          Your current class{unmetCurrent.length > 1 ? 'es' : ''} must also qualify: {unmetCurrent.map(c => `${c} (${reqText(c)})`).join(', ')}
                        </div>
                      )}
                      {(() => {
                        const mp = MULTICLASS_PROFICIENCIES[lu.targetClass] || {};
                        const bits = [];
                        if (mp.armor?.length) bits.push(`Armor: ${mp.armor.join(', ')}`);
                        if (mp.weapons?.length) bits.push(`Weapons: ${mp.weapons.join(', ')}`);
                        if (mp.tools?.length) bits.push(`Tools: ${mp.tools.join(', ')}`);
                        if (mp.skills) bits.push(`${mp.skills} skill${mp.skills > 1 ? 's' : ''}`);
                        return <div style={{ color: 'var(--text-dim)' }}>Grants: {bits.join(' · ') || 'no extra proficiencies'}</div>;
                      })()}
                    </div>
                  )}
                </>
              )}

              {/* Subclass prompt — when this class hits its unlock level without one */}
              {needsSubclass && (
                <div style={{ marginBottom: '10px' }}>
                  <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', marginBottom: '6px' }}>Choose {lu.targetClass} subclass (unlocks at level {getSubclassLevel(lu.targetClass, char.ruleset)})</div>
                  <select value={lu.subclass || ''} onChange={e => setLevelUpModal(prev => ({ ...prev, subclass: e.target.value }))}
                    style={{ width: '100%', padding: '7px 10px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '6px', color: 'var(--text)' }}>
                    <option value="">— Choose subclass —</option>
                    {subclassOptions.map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              )}

              {/* HP method */}
              <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: 'var(--text-dim)', margin: '6px 0' }}>Hit points ({hd})</div>
              <div style={{ display: 'flex', gap: '6px', marginBottom: '18px' }}>
                <button style={chip(lu.useAvg !== false)} onClick={() => setLevelUpModal(prev => ({ ...prev, useAvg: true }))}>
                  Average ({Math.floor(parseInt(hd.replace('d', '')) / 2) + 1} + CON)
                </button>
                <button style={chip(lu.useAvg === false)} onClick={() => setLevelUpModal(prev => ({ ...prev, useAvg: false }))}>
                  Roll {hd} + CON
                </button>
              </div>

              <div style={{ display: 'flex', gap: '8px' }}>
                <button className="btn" disabled={!canConfirm}
                  style={{ flex: 1, padding: '9px 16px', fontSize: '14px', background: canConfirm ? 'linear-gradient(135deg, #1a3a1a, #2a5a2a)' : 'var(--surface)', border: `1px solid ${canConfirm ? '#4ade80' : 'var(--border)'}`, color: canConfirm ? '#4ade80' : 'var(--text-dim)', fontWeight: 700 }}
                  onClick={() => canConfirm && applyLevelUp({ targetClass: lu.targetClass, isNew: lu.isNew, subclass: lu.subclass, useAvg: lu.useAvg !== false })}>
                  Confirm Level Up
                </button>
                <button disabled={diceRolling} onClick={() => setLevelUpModal(null)} style={{ padding: '9px 16px', background: 'transparent', border: '1px solid var(--border)', borderRadius: '6px', color: 'var(--text-dim)', cursor: 'pointer', fontSize: '13px' }}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
    </SheetCtx.Provider>
  );
}
