// Monsters in the campaign initiative tracker: build the body for "add N copies", roll HP, and
// find a combatant's stat block on THIS machine from its { edition, key } reference.
// The campaign server only ever stores name, HP, AC and that reference — never monster data.
import { parseDiceFormula } from './diceFormula';
import { quickD20 } from './campaign';
import { readHomebrew } from './homebrew';
import { initiativeModifier, LOCAL_MM_SOURCE } from './monsters';
import { loadMonsters, loadLocalMonsters, MONSTER_EDITIONS } from '../data/localDataService';

const MAX_GROUP = 20;

/**
 * Roll a stat block's hit dice (quietly): one rng roll per die plus the static bonus, minimum 1.
 * null when the formula has no dice ('abc', '12'), so the caller keeps the printed HP instead.
 */
export function rollMonsterHp(formula, rng = Math.random) {
  const { dice, staticBonus, hasDice } = parseDiceFormula(String(formula || ''));
  if (!hasDice || !dice.length) return null;
  const total = dice.reduce((sum, d) => sum + Math.floor(rng() * d.sides) + 1, 0) + staticBonus;
  return Math.max(1, total);
}

/**
 * The reference the tracker stores for a monster: homebrew by _id, SRD by edition + key, and an
 * entry from this computer's own Monster Manual import as 'mm2014' (other players' machines
 * cannot resolve it and show "not on this computer").
 */
export function monsterRefFor(monster) {
  if (monster?.source === 'Homebrew') return { edition: 'homebrew', key: String(monster._id ?? monster.key ?? '') };
  if (monster?.source === LOCAL_MM_SOURCE) return { edition: 'mm2014', key: String(monster.key ?? '') };
  return { edition: monster?.edition || '', key: String(monster?.key ?? '') };
}

/**
 * POST body for adding `count` copies of a monster: { name, count, bonus, initiative, hp, ac, monsterRef }.
 * The group shares one initiative (a typed one wins, 0 included); HP is the printed average for
 * every copy, or one roll per copy with hpMode 'roll'.
 */
export function buildMonsterCombatant(monster, { name, count = 1, bonus, initiative, hpMode = 'average' } = {}, rng = Math.random) {
  const n = Math.max(1, Math.min(MAX_GROUP, Math.trunc(Number(count)) || 1));
  const mod = typeof bonus === 'number' && Number.isFinite(bonus) ? bonus : initiativeModifier(monster);
  const init = typeof initiative === 'number' && Number.isFinite(initiative) ? initiative : quickD20(mod, rng);
  const hp = hpMode === 'roll' && monster?.hpFormula
    ? Array.from({ length: n }, () => rollMonsterHp(monster.hpFormula, rng) ?? monster.hp)
    : monster?.hp;
  return {
    name: String(name || monster?.name || '').trim(),
    count: n,
    bonus: mod,
    initiative: init,
    hp,
    ac: monster?.ac,
    monsterRef: monsterRefFor(monster),
  };
}

/** The stat block for a combatant's reference on this machine, or null ("not on this computer"). */
export async function findMonsterByRef(ref) {
  if (!ref || typeof ref !== 'object' || !ref.key) return null;
  if (ref.edition === 'homebrew') {
    return readHomebrew({ type: 'monster' }).find((m) => m._id === ref.key) || null;
  }
  if (ref.edition === 'mm2014') {
    return (await loadLocalMonsters()).find((m) => m.key === ref.key) || null;
  }
  if (!MONSTER_EDITIONS.includes(ref.edition)) return null;
  return (await loadMonsters(ref.edition)).find((m) => m.key === ref.key) || null;
}

/** True once the campaign server reports creature HP/AC (any combatant carries hp, maxHp or ac). */
export function encounterSupportsHp(combatants) {
  const has = (v) => v !== null && v !== undefined;
  return (Array.isArray(combatants) ? combatants : []).some((c) => c && (has(c.hp) || has(c.maxHp) || has(c.ac)));
}
