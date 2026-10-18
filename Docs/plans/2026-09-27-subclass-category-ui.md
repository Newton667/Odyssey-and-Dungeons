# Subclass as its own category (sheet tab + editor section)

**Status:** Draft
**Created:** 2026-09-27
**Scope:** A dedicated **Subclass** tab on the character sheet and a dedicated **Subclass** section in the character editor, both driven by one pure view-model builder, with every sheet subclass pick routed through one shared handler. Not covered: new subclass mechanics or data, a picker for subclass choices the app doesn't model yet (Wild Heart animals, Beast Master companion), clearing subclass-tied picks (totem / Hunter / land) on a subclass change, the creator, and the Level Up modal's subclass prompt (it stays as it is).

## Goal

Choosing or reviewing a subclass is hard to find today. On the sheet, the only picker is a card inside an expandable Progression row. The subclass's features, spells and related choices are spread over the Features, Spells and Progression tabs. In the editor, it is one dropdown in Basic Info, and only for the first class. After this change:
- The sheet has a **Subclass** tab. For each class it shows the current subclass (or when it unlocks), lets you pick or change it, and lists the description, features gained and upcoming, subclass spells, and the subclass's own choices, each with a link to the matching Progression card.
- The header's class badges and a "Choose subclass" badge lead straight to that tab.
- The editor has a **Subclass** section directly under Basic Info, with a select for **every** class, including the second class of a multiclass character.

## Current state

**Sheet (`client/src/pages/CharacterSheet.jsx`)**
- Tabs are a static list: `const tabs = ['actions', 'spells', 'inventory', 'features', 'progression', 'background', 'notes']` (`:1178`). They render inside the `tabs-section` widget (`:1896-1914`).
- The last tab is saved as `ond-tab-{id}` (`:334` reads it, `:1901` writes it). Nothing validates the value, so a stored name that isn't in `tabs` renders an empty panel.
- Widget layout persistence (`DEFAULT_LAYOUT` `:25-39`, `getLayout` `:41-53`, `ond-layout-{id}`, `ond-columns-{id}`) works per **widget**, not per tab. Adding a tab therefore cannot break a saved layout; it only adds a button to `tabs-section`.
- The tab bar already wraps (`st.tabBar` has `flexWrap: 'wrap'`, `:1207`).
- **The only subclass picker** is the `subclass` choice card built by `renderChoiceCard` (`:3075`). That function is nested in `renderClassSection` (`:3016`), which is nested in `renderProgressionTab` (`:3000`). The card appears only when a Progression row at `getSubclassLevel(cls, ruleset)` is expanded (`:3430-3491`), or in the "Next Level" / "Current Level" cards (`:3373-3399`).
- The pick logic lives inline in that card's `selectOption` (`:3109-3163`). It:
  1. writes `levelChoices[skey(choice.level)].subclass`;
  2. updates `subclass`, or `classes` through `syncPrimaryFromClasses` when multiclass;
  3. runs `dropChampionStyle`;
  4. applies Draconic HP through `subclassRepickHp`, which raises Max/current HP on a gain;
  5. sets a `noticeToast` (the "Subclass HP" notice).

  `selectOption` is a closure over `renderClassSection` locals, so no other UI can call it today.
- `getSelected` (`:3082-3100`) reads `levelChoices[…].subclass` **before** the live class subclass (`:3095` is the last fallback). The editor (`CharacterEdit.jsx:765-770`) and the Level Up modal (`applyLevelUp` `:745`) change the subclass without touching `levelChoices`. After such a change, the Progression card still ticks the **old** subclass. The new tab reads the live value, so the two would disagree.
- Subclass features: Features-tab cards (`:2888-2919`) and Progression rows (`:3426-3474`). Subclass spells: Spells-tab badges from `getAlwaysPreparedSpells` (`:465-466`). Legacy label: `:3303-3307`, `:3408`. Header badges: `:3554-3560`, not clickable.
- The load effect (`:430-444`) runs `dropChampionStyle`, then `relocateOrphanedChoices`, so a subclass changed in the editor is tidied when the sheet next opens.

**Editor (`client/src/pages/CharacterEdit.jsx`)**
- `const SECTIONS = ['Basic Info', 'Ability Scores', 'Skills', 'Combat', 'Equipment', 'Spells', 'Features & Feats', 'Details', 'Notes', 'Settings', 'Stat Breakdown']` (`:113`). `section` is an **index** (`useState(0)`, `:125`; nav `:606-611`).
- Every panel is gated on a hard-coded index: `section === 0` `:617`, `1` `:908`, `2` `:1089`, `3` `:1148`, `4` `:1218`, `5` `:1407`, `6` `:1748`, `7` `:1887`, `8` `:1921`, `9` `:1933`, `10` `:1950`. Inserting a section in the middle would silently shift every panel.
- The Subclass field (`:747-792`) is a select over `subclassSelectOptions(primaryClass, current, rs)` for the **primary class only**. It is disabled below the unlock level, keeps legacy/custom values, and shows the Draconic Max HP reminder (`:784-787`). It writes `subclass` + `classes[0]`. A multiclass character's other classes have no subclass control anywhere in the editor.
- The form has no `levelChoices`. It is a sheet-owned field; the review notes `form.levelChoices` is always undefined. The save merges `{ ...latest, ...form }` (`:513`), so the sheet's picks survive.

**Data helpers already available** (`client/src/utils/subclassData.js`): `getSubclasses` `:106`, `getSubclassDesc` `:118`, `subclassEdition` `:128`, `subclassSelectOptions` `:152`, `getSubclassFeatures` `:181`, `listSubclassFeatures` `:195`, `getSubclassSpells` `:226`, `thirdCasterSpellInfo` `:256`, `subclassRepickHp` `:319`. Also:
- `levelChoices.js`: `getLevelChoices` `:195-284`, `dropChampionStyle` / `CHAMPION_STYLE_PREFIX` `:383-401`.
- `spellAccess.js`: `circleLand` `:46` (private).
- `multiclass.js`: `getCharClasses` `:16`, `isMulticlass`, `syncPrimaryFromClasses` `:98`.
- `classData.js`: `getSubclassLevel`.

**Relevant gotchas** (`Docs/known-patterns-and-gotchas.md`)
- *Never define React components inside other components* (Critical Bug 1). The new tab/section are plain render functions or inline JSX, not components.
- *Subclass data is ruleset-keyed — go through `subclassData.js`.* No page may read `CLASSES[cls].subclasses` / `subclassDescs` / `SUBCLASS_FEATURES`.
- *Progression picks belong to the card's own level.* The subclass pick is stored under `getSubclassLevel(cls, ruleset)`, namespaced `${cls}:` when multiclass.
- *A one-element `classes` array is not authoritative.* Single-class writes `subclass`; multiclass writes `classes` + summary fields.
- *Draconic HP is event-applied*, never subtracted on a re-pick, and the editor only reminds.
- *The Champion's Additional Fighting Style … `dropChampionStyle`.*
- *Feat/feature arrays may hold objects.*
- *Horizontal overflow containment clips.* An 8th tab must wrap, not overflow.

## Approach

1. **Extract, don't fork.** A new pure module `client/src/utils/subclassPanel.js` holds four functions:
   - `subclassPickPatch(char, cls, name)`: the exact pick logic now inline in `selectOption`, returning `{ updates, notice }`.
   - `subclassTiedChoices(cls, subclass, ruleset)`: the choice cards that exist only because of the subclass, derived by diffing `getLevelChoices` with and without the subclass. This is data-driven, so it covers Champion, Battle Master, Totem Warrior, Hunter and Circle of the Land, and any future entry, without a hand-kept list.
   - `buildSubclassPanel(char)`: one view model per class entry.
   - `withClassSubclass(char, index, value)`: the editor's per-class write.

   Both the Progression card and the new tab call one sheet-level `applySubclassPick(cls, name)`, which wraps `subclassPickPatch`.
2. **Sheet:** add a `subclass` tab (label "Subclass") between Features & Traits and Progression.
   - Picking and changing happen **on the tab**.
   - Subclass-tied choices (Totem, Hunter options, land, Champion style, maneuvers) are **shown with their current pick and linked**. "Choose in Progression" opens the Progression tab with that row and card expanded and scrolls to it. The complex multi-type `renderChoiceCard` stays single-sourced.
   - The Progression subclass card keeps working, now through the shared handler.
   - The Features tab is unchanged, so nothing that exists today disappears.
3. **Editor:** make sections name-keyed (state holds the section **name**). Then insert `'Subclass'` right after `'Basic Info'`. Basic Info keeps a read-only subclass summary with a button to the new section.

Alternatives considered:
- *Render the Progression choice cards inside the Subclass tab.* It lost because it needs lifting `renderChoiceCard` and all its state/closures out of `renderClassSection`: a large, risky refactor of the most bug-prone part of the sheet, for no behavioural gain over a deep link.
- *Keep the editor's section index and renumber every panel.* It lost because the index-based gating is exactly what makes an insertion silently shift panels. Name keys remove the trap for good.
- *Put the Subclass section at the end of the editor sidebar (index 11).* It lost on findability; the user's complaint is that it is hard to find.

No `Docs/research/` document covers this UI request. `Docs/research/2026-09-27-subclass-rules-baseline.md` covers the rules and is not changed by this plan.

## Increments

### Increment 1: Pure subclass-panel helpers
**Status:** not active
**What:** Add `subclassPanel.js` with the shared pick patch, the subclass-tied-choice finder, the per-class view model and the editor write helper, plus tests. Export `circleLand` from `spellAccess.js`. Nothing consumes them yet.
**Where:**
- `client/src/utils/subclassPanel.js` (new)
- `client/src/utils/subclassPanel.test.js` (new)
- `client/src/utils/spellAccess.js:46` (`function circleLand` → `export function circleLand`; its caller at `:89` is unchanged)
**Details:**
- **Imports.** `getSubclassLevel` (classData); `getCharClasses`, `syncPrimaryFromClasses` (multiclass); `getSubclasses`, `getSubclassDesc`, `subclassEdition`, `getSubclassFeatures`, `listSubclassFeatures`, `getSubclassSpells`, `thirdCasterSpellInfo`, `subclassRepickHp` (subclassData); `getLevelChoices`, `dropChampionStyle`, `CHAMPION_STYLE_PREFIX` (levelChoices); `circleLand` (spellAccess); `SUBCLASS_HP_PER_LEVEL` (dndConstants).
  - Nothing imports `subclassPanel.js` except the two pages, so no import cycle is possible.
  - Do **not** add any import to `subclassData.js`; its header forbids `levelChoices` / `multiclass` / `spellAccess`.
- **`subclassPickPatch(char, cls, name)` → `{ updates, notice } | null`.** A line-for-line move of `CharacterSheet.jsx:3110-3163` for the subclass case.
  1. Return `null` when `!char || !cls || !name`, when `cls` is not in `getCharClasses(char)`, or when that entry's `subclass === name` (no-op).
  2. Set `multi = getCharClasses(char).length > 1`, `L = getSubclassLevel(cls, char.ruleset)` and `key = multi ? `${cls}:${L}` : String(L)`. This is the same key the card uses: `skey(choice.level)`, where `getLevelChoices` places the subclass choice at `getSubclassLevel`.
  3. `lc = { ...char.levelChoices }`, then `lc[key] = { ...lc[key], subclass: name }`, then `updates = { levelChoices: lc }`.
  4. Multiclass: `Object.assign(updates, syncPrimaryFromClasses(classes.map(c => c.class === cls ? { ...c, subclass: name } : c)))`. Single class: `updates.subclass = name`.
  5. `champ = dropChampionStyle({ features: char.features, levelChoices: lc }, getCharClasses({ ...char, ...updates }))`. If `champ.changed`, set `updates.features` and `updates.levelChoices` from it.
  6. `hp = subclassRepickHp(before, { ...before, subclass: name })`, where `before = { class: cls, subclass: cur.subclass || '', level: cur.level }`. When `hp.apply > 0`, set `updates.maxHp = (char.maxHp || 0) + hp.apply` and `updates.currentHp = Math.min(newMax, Math.max(0, (char.currentHp ?? char.maxHp ?? 0) + hp.apply))`.
     - The `?? maxHp` replaces `|| 0`, adopting the v1.9.0 review LOW finding. It is not user-visible, because the creator always writes `currentHp`.
  7. `notice` uses the **exact** existing strings from `:3154` / `:3156`, else `null`.
- **`subclassTiedChoices(cls, subclass, ruleset)` → `[{ level, type, label, additional, edition, count, index }]`.**
  - For `l` in 1..20: `withSub = getLevelChoices(cls, l, subclass, ruleset)`; `base = new Set(getLevelChoices(cls, l, '', ruleset).map(k))`, where `k = c => c.type + (c.additional ? ':additional' : '')`.
  - Keep every `withSub[i]` with `type !== 'subclass'` and `!base.has(k(withSub[i]))`, recording `index: i`. That is the card's position in the row, used for the Progression expand key `${type}-${kp}lvl${l}-${i}` (`CharacterSheet.jsx:3076`, `:3490`).
  - `[]` when `!subclass`.
- **`buildSubclassPanel(char)` → `Array<Panel>`**, one per `getCharClasses(char)` entry, with `rs = char.ruleset === '2024' ? '2024' : '2014'`. Each `Panel` holds:
  - **Identity and unlock:** `class`, `level`, `index`, `unlockLevel = getSubclassLevel(cls, rs)`, `unlocked = level >= unlockLevel`, `levelsToUnlock = Math.max(0, unlockLevel - level)`.
  - **Current pick:** `subclass`, `needsPick = unlocked && !subclass && options.length > 0`.
  - **Edition:** `edition = subclassEdition(...)`, `legacy = !!edition && edition !== rs`, `custom = !!subclass && !edition`.
  - **Label:** `subclass`, plus `" (<edition> rules)"` when legacy, or `" (custom)"` when custom.
  - `desc = getSubclassDesc(cls, subclass, rs)`.
  - `options = getSubclasses(cls, rs).map(n => ({ name: n, desc: getSubclassDesc(cls, n, rs) }))`.
  - `noData = !!subclass && !getSubclassFeatures(cls, subclass, rs)`.
  - `features = { gained, upcoming }`: `listSubclassFeatures(cls, subclass, rs, 20)` split on `f.level <= level`.
  - **`spells`:**
    - `land = cls === 'Druid' ? circleLand(char) : ''`
    - `now = getSubclassSpells(cls, subclass, level, rs, { land })`
    - `all = getSubclassSpells(cls, subclass, 20, rs, { land })`
    - `third = thirdCasterSpellInfo(cls, subclass, level, rs)`
    - Result: `{ alwaysPrepared: dedupe([...now.alwaysPrepared, ...(third?.alwaysKnownCantrips || [])]), expanded: now.expanded, upcoming: dedupe([...all.alwaysPrepared, ...all.expanded]).filter(n => not in now), needsLand: cls === 'Druid' && subclass === 'Circle of the Land' && !land }`.
  - **`choices`:** `subclassTiedChoices(cls, subclass, rs)`, each extended with `available: c.level <= level` and `selected: string[]`.
    - `key = multi ? `${cls}:${c.level}` : String(c.level)`, and `raw = char.levelChoices?.[key]?.[c.type]`.
    - For an `additional` fighting-style card, the value comes from the `CHAMPION_STYLE_PREFIX` feature (normalize `string | {name}` entries), falling back to `raw`.
    - For `land-terrain`, `raw ?? circleLand(char)`, because land is a single-pick choice that may be borrowed.
    - Normalize arrays and `{name}` objects to name strings. Drop empties.
  - `hpPerLevel = cls === 'Sorcerer' ? (SUBCLASS_HP_PER_LEVEL[subclass] || 0) : 0`.
- **`withClassSubclass(char, index, value)` → patch.**
  - `{}` when `getCharClasses(char)[index]` is missing.
  - `{ subclass: value }` for a single class.
  - Otherwise `next = classes.map((c, i) => i === index ? { ...c, subclass: value } : c)`, returning `{ classes: next, subclass: next[0].subclass }`. This mirrors today's editor write at `CharacterEdit.jsx:768-770`.
**Verify:** `cd client && npm test`. The new `subclassPanel.test.js` passes, and every existing suite still passes. Hardcode the expected values; don't read them back from the module under test.
- **`subclassPickPatch`**
  - 2014 Fighter 3 with no subclass, pick `'Battle Master'` → `updates.subclass === 'Battle Master'`, `updates.levelChoices['3'].subclass === 'Battle Master'`, no `classes` key, `notice === null`.
  - Same subclass again → `null`.
  - 2024 Cleric 5, pick `'Life Domain'` → the key is `'3'`.
  - Multiclass `[Fighter 10 Champion, Wizard 3]` with features `['Fighting Style (Fighter): Archery', 'Fighting Style (Champion): Defense']` and `levelChoices { 'Fighter:10': { 'fighting-style': 'Defense' } }`, pick `'Battle Master'` for Fighter:
    - `updates.classes[0].subclass === 'Battle Master'` and `updates.subclass === 'Battle Master'`;
    - the features no longer contain the Champion style but keep `'Fighting Style (Fighter): Archery'`;
    - `updates.levelChoices['Fighter:10']` is undefined and `updates.levelChoices['Fighter:3'].subclass === 'Battle Master'`.
  - 2014 Sorcerer 5 with no subclass, maxHp 30 / currentHp 20, pick `'Draconic Bloodline'` → maxHp 35, currentHp 25, `notice === null`.
  - Sorcerer 5 `'Draconic Bloodline'` → `'Wild Magic'` → no `maxHp` key, and the notice contains `'lower Max HP by 5'`.
  - Sorcerer 5 `'Wild Magic'` → `'Draconic Bloodline'` → maxHp +5, and the notice starts `'Max HP +5 (Draconic Resilience).'`.
  - `currentHp` undefined, maxHp 30, pick Draconic at 5 → currentHp 35.
- **`subclassTiedChoices`**
  - `('Fighter','Champion','2014')` → exactly `[{ level: 10, type: 'fighting-style', additional: true }]`.
  - `('Fighter','Champion','2024')` → level 7.
  - `('Fighter','Battle Master','2014')` → maneuvers at 3/7/10/15, with no `asi` and no level-1 style.
  - `('Barbarian','Path of the Totem Warrior','2014')` → totem at 3/6/14.
  - `('Ranger','Hunter','2014')` → levels 3/7/11/15; `'2024'` → 3/7.
  - `('Druid','Circle of the Land','2014')` → land-terrain at 2; `'2024'` → 3.
  - `('Wizard','School of Evocation','2014')` → `[]`; `('Fighter','','2014')` → `[]`.
  - Hardcoded card indexes (the deep link depends on them): Champion 2014 at 10 → `index 0`; Battle Master 2014 at 3 → `index 1`; Circle of the Land 2014 at 2 → `index 1`; Totem Warrior at 3 → `index 1`.
- **`buildSubclassPanel`**
  - 2014 Fighter 2 → `unlockLevel 3`, `unlocked false`, `levelsToUnlock 1`, `needsPick false`, and option names `['Champion','Battle Master','Eldritch Knight']`.
  - Fighter 3 → `needsPick true`.
  - 2024 Cleric 5 `'Life Domain'`:
    - `features.gained` levels `[3]`, `upcoming` levels `[6, 17]`;
    - `spells.alwaysPrepared` equals Aid, Bless, Cure Wounds, Lesser Restoration, Mass Healing Word, Revivify;
    - `spells.upcoming` includes 'Greater Restoration'.
  - 2024 Cleric 5 `'Knowledge Domain'` → `legacy true`, `edition '2014'`, `label 'Knowledge Domain (2014 rules)'`.
  - 2014 Wizard 2 `'Chronurgy'` → `custom true`, `noData true`, `label 'Chronurgy (custom)'`.
  - 2014 Warlock 5 `'The Fiend'` → `alwaysPrepared []`, `expanded` includes Fireball, `upcoming` includes Flame Strike.
  - 2014 Rogue 3 `'Arcane Trickster'` → `alwaysPrepared` includes `'Mage Hand'`.
  - 2014 Druid 2 `'Circle of the Land'` with no land → `needsLand true` and the land choice's `selected []`. With `features: [{ name: 'Circle Land: Forest' }]` (object form) → `needsLand false` and `selected ['Forest']`.
  - Barbarian 6 Totem Warrior with `levelChoices { 3: { totem: 'Bear' } }`:
    - totem@3 → `selected ['Bear']`, `available true`;
    - totem@6 → `selected []`;
    - totem@14 → `available false`.
  - The multiclass Champion fixture → the Fighter panel's level-10 choice has `selected ['Defense']`, and the Wizard 3 panel (2014, unlock 2) has `needsPick true`.
  - Sorcerer `'Draconic Bloodline'` → `hpPerLevel 1`.
- **`withClassSubclass`**
  - Single class → `{ subclass: 'X' }`.
  - Multiclass index 1 → `classes[1].subclass === 'X'`, and `subclass` equals the unchanged `classes[0].subclass`.
  - Index 0 → both.
  - Index 5 → `{}`.
- **Build and import checks**
  - `cd client && npx vite build` is clean.
  - `rg -n "from './subclassPanel'" client/src/utils --glob '!*.test.js'` returns nothing (no util imports it; the test file does).

### Increment 2: Route the Progression subclass pick through the shared handler
**Status:** not active
**What:** Replace the inline subclass branch of `selectOption` with a sheet-level `applySubclassPick(cls, name)` that wraps `subclassPickPatch`. Make the Progression card show the live subclass. Give Progression rows DOM ids so the new tab can deep-link to them.
**Where:** `client/src/pages/CharacterSheet.jsx`:
- imports `:14-15`
- helper after `:1052`
- `getSelected` `:3082-3100`
- `selectOption` `:3109-3163`
- row wrapper `:3432`
**Details:**
- Import `subclassPickPatch` (plus `buildSubclassPanel`, used in Increment 3) from `'../utils/subclassPanel'`. Remove `subclassRepickHp` from the `subclassData` import (`:15`), since it is no longer used in the page. Keep `dropChampionStyle`, which the load effect `:435` still uses.
- Right after `charClasses` / `charIsMulticlass` (`:1051-1052`), add a plain function (**not** a component, **not** a hook):
  ```js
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
  ```
- In `selectOption`, first line after the ASI no-op guard (`:3113`): `if (choiceKey === 'subclass') { applySubclassPick(cls, name); return; }`. Delete the whole `if (choiceKey === 'subclass') { … }` block at `:3132-3163`.
  - This is behaviour-preserving. The subclass choice has no `count`, so the old path wrote `lc[skey(choice.level)].subclass = name` and then ran exactly the moved code.
  - One difference is intended: re-clicking the already-selected subclass is now a no-op.
- In `getSelected`, move `if (choiceKey === 'subclass') return subclass || null;` (`:3095`) to the **top** of the function. The live class subclass (`ctx.subclass`, from `getCharClasses`) is authoritative. The `levelChoices` mirror goes stale after an editor or Level Up change.
- In `getSelected`, give `land-terrain` the same feature fallback the tab uses: when no `levelChoices` pick is found, return `circleLand(char)` (exported from `spellAccess.js` in Increment 1). Then the tab's "✓ <land>" and the Progression land card always agree for a land stored only as a `Circle Land: X` feature. Browser check: seed a 2014 Druid 2 Circle of the Land with `features: ['Circle Land: Forest']` and no `levelChoices`; the level-2 land card shows "✓ Forest".
- On the progression row wrapper `<div key={l}>` (`:3432`), add `id={`prog-${kp}lvl-${l}`}`.
**Verify:**
- `cd client && npm test` passes. `npx vite build` is clean.
- `rg -n "subclassRepickHp" client/src/pages` returns nothing.
- `rg -n "dropChampionStyle\(" client/src/pages/CharacterSheet.jsx` returns only the load-effect line.
- `rg -n "choiceKey === 'subclass'" client/src/pages/CharacterSheet.jsx` shows only the `getSelected` early return, the `selectOption` redirect and the legacy note (`:3303`).
- Browser (isolated setup, see Verification). Seed `local-uitest-sc2`, a 2014 Sorcerer 3 with no subclass (Sorcerer unlocks at 1 in 2014), `maxHp: 20`, `currentHp: 20`. On Progression, expand row 1 and the "Choose a Subclass" card, then click "Draconic Bloodline". Expect:
  - the header badge "Sorcerer · Draconic Bloodline";
  - localStorage `maxHp === 23`, `currentHp === 23`;
  - `levelChoices['1'].subclass === 'Draconic Bloodline'`;
  - no notice toast (a first pick).

  Then click "Wild Magic". The gold "Subclass HP" toast should contain "lower Max HP by 3", and `maxHp` should still be 23.
- Browser (stale-mirror fix). Seed a Fighter 3 with `subclass: 'Battle Master'` and `levelChoices: { 3: { subclass: 'Champion' } }`. The level-3 subclass card header shows "✓ Battle Master", not Champion.

### Increment 3: Subclass tab on the character sheet
**Status:** not active
**What:** Add the `subclass` tab, rendered by a new plain function `renderSubclassTab()`. Add a validated tab selector with a deep-link helper. Make the header class badges open the tab, and show a "Choose subclass" badge while any class `needsPick`.
**Where:** `client/src/pages/CharacterSheet.jsx`:
- `activeTab` init `:334`
- helpers near `:1052`
- `tabs` `:1178`
- tab bar `:1899-1912`
- a new `renderSubclassTab` next to `renderFeaturesTab` (`:2884`)
- Progression class-info card `:3402-3410`
- header badges `:3554-3560`
**Details:**
- **Tabs.** Use `const tabs = ['actions', 'spells', 'inventory', 'features', 'subclass', 'progression', 'background', 'notes'];`.
  - The button label map gains `subclass → 'Subclass'`. Keep `features → 'Features & Traits'`; the others stay as they are.
  - Add `const shownTab = tabs.includes(activeTab) ? activeTab : 'actions';` and use `shownTab` for the active highlight and every `activeTab === …` render check. A stale or unknown `ond-tab-{id}` then falls back to Actions instead of an empty panel.
  - Add `{shownTab === 'subclass' && renderSubclassTab()}`.
- **`selectTab(t)`** (plain function) replaces the inline `onClick` at `:1901`: `setActiveTab(t); localStorage.setItem(`ond-tab-${id}`, t);`.
- **`openProgressionAt(cls, level, type, index)`** (plain function):
  - `kp = charIsMulticlass ? `${cls}-` : ''`.
  - `setExpandedChoices(prev => ({ ...prev, [`${kp}lvl-${level}`]: true, [`${type}-${kp}lvl${level}-${index}`]: true }))`. The key formats match `:3430` and `:3076` / `:3490`.
  - Call `selectTab('progression')`, then `setTimeout(() => document.getElementById(`prog-${kp}lvl-${level}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60)`.
- `const subclassPanels = buildSubclassPanel(char);` goes after `charClasses` (not a hook, after the early returns). It is used by the tab and the header.
- **`renderSubclassTab()`** returns a column of `st.sideCard`s, one per panel. Use inline JSX with `.map`, and no nested components.
  1. **Header row.** "<Class> <level>" (multiclass: always; single class: still shown, since it names the class). Then the subclass `label` in gold, or "Not chosen".
  2. **Locked** (`!unlocked && !subclass`): "Unlocks at <Class> level <unlockLevel> (<levelsToUnlock> more level(s))." Below it, a read-only list of `options` (name + desc, dimmed) headed "Options". No click handler. Add a one-line hint: "The Level Up window asks you to choose when you reach it."
  3. **Needs pick:** a gold-bordered "Choose your <Class> subclass" block. It lists `options` as clickable rows styled like the Progression option rows (`:3336-3361`: `className="cc-skill"`, radio circle, name, desc). `onClick={() => applySubclassPick(p.class, opt.name)}`.
  3b. **No options:** `unlocked && !subclass && options.length === 0` (e.g. a homebrew class name): "No built-in subclasses for <Class> under the <rs> rules — enter one in the editor."
  4. **Chosen:**
     - Show `desc`.
     - Legacy: "Kept from the <edition> rules — pick a <rs> subclass to switch." (same wording as `:3305`).
     - Custom: "Not a built-in subclass — no features are listed."
     - `hpPerLevel`: "Draconic resilience: +<hpPerLevel> max HP per Sorcerer level (added when picked or levelled on this sheet)."
     - Add a small "Change subclass" toggle button, with state in `expandedChoices[`subclass-tab-${p.class}`]` (no new hook). When open, list `options` as in (3).
       - The current name is ticked.
       - Clicking a **different** option runs `if (window.confirm(`Switch ${p.class} from ${p.subclass} to ${name}? Its features, spells and choices change; picks made for the old subclass stay on the Progression tab${p.subclass === 'Champion' ? " (a Champion's extra fighting style is removed)" : ''}.`)) applySubclassPick(p.class, name)`.
       - Clicking the ticked one does nothing.
  5. **Features** (when `subclass`):
     - `noData` → "No built-in feature data for this subclass."
     - Otherwise "Gained": each `{ name, desc, level }` in a surface box with "Lv N", like the Features-tab cards `:2909-2917`.
     - "Upcoming": the same, at `opacity: 0.6`, with names and levels only plus desc.
  6. **Spells** (only when any of these is non-empty):
     - "Always prepared" chips (`alwaysPrepared`), with a note "don't count against your limit".
     - "Added to your spell list" chips (`expanded`, 2014 patrons).
     - "Later" dim chips (`upcoming`).
     - `needsLand` → "Choose your land to get circle spells", with a "Choose in Progression" link to the land choice.
  7. **Subclass choices** (when `choices.length`): one row per choice, "Lv <level> · <label>".
     - Show "✓ <selected.join(', ')>" in green, or "Not chosen" (only if `available`), or "At level <level>" dimmed.
     - A "Choose in Progression →" button (`available` only) calls `openProgressionAt(p.class, c.level, c.type, c.index)`.
  8. Use `minWidth: 0` / `flexWrap: 'wrap'` on rows that hold long names (gotcha: *Grid tracks must be minmax(0,1fr)* / overflow). Any new `gridTemplateColumns` must use `minmax(0, …)`.
- **Header** (`:3554-3560`):
  - Each class badge gets `onClick={() => selectTab('subclass')}`, `style={{ cursor: 'pointer' }}` and `title="Open the Subclass tab"`.
  - After the badges, when `subclassPanels.some(p => p.needsPick)`, render `<span className="badge" onClick={() => selectTab('subclass')} style={{ cursor: 'pointer', background: 'rgba(200,168,78,0.15)', border: '1px solid var(--gold)', color: 'var(--gold)' }}>Choose subclass</span>`.
- **Progression class-info card** (`:3408`): next to "Subclass: …", add a small link button "Subclass tab →" (`selectTab('subclass')`). The Progression tab thereby advertises the new home.
**Verify:**
- `cd client && npm test` passes. `npx vite build` is clean.
- `rg -n "gridTemplateColumns" client/src/pages/CharacterSheet.jsx | rg -v minmax` returns nothing.
- `rg -n "SUBCLASS_FEATURES|\.subclasses\b|subclassDescs" client/src/pages` returns nothing.
- Browser (isolated setup). Run each case, then delete its seed.
  - **A. 2014 Fighter 3, no subclass** (`local-uitest-sc3a`):
    1. The header shows the "Choose subclass" badge. Clicking it makes "Subclass" the active tab and sets `localStorage['ond-tab-local-uitest-sc3a'] === 'subclass'`.
    2. The tab lists Champion / Battle Master / Eldritch Knight. Click Battle Master. The badge disappears and the header shows "Fighter · Battle Master".
    3. "Gained" shows "Combat Superiority & Student of War" (Lv 3). "Upcoming" includes "Know Your Enemy" (Lv 7).
    4. "Subclass choices" shows "Lv 3 · Choose 3 Maneuvers — Not chosen". Click its "Choose in Progression →". The Progression tab is active, row 3 is expanded, and the maneuvers card's option list is visible.
    5. localStorage `levelChoices['3'].subclass === 'Battle Master'`.
  - **B. 2014 Sorcerer 5 `'Wild Magic'`, maxHp 30 / currentHp 30.** Open the Subclass tab, then "Change subclass" → "Draconic Bloodline" (confirm stubbed → true). Expect `maxHp 35`, `currentHp 35`, and a toast containing "Max HP +5 (Draconic Resilience)". With confirm stubbed → false, nothing changes.
  - **C. 2024 Cleric 5 `'Knowledge Domain'`.** The label reads "Knowledge Domain (2014 rules)" with the "Kept from the 2014 rules" note. "Always prepared" lists Command, Identify, Augury, Suggestion, Nondetection, Speak with Dead.
  - **D. Multiclass 2014 `[Fighter 10 Champion, Wizard 1]`**, with features `['Fighting Style (Fighter): Archery', 'Fighting Style (Champion): Defense']` and `levelChoices { 'Fighter:10': { 'fighting-style': 'Defense' } }`:
    - Two cards.
    - The Fighter card: "Lv 10 · Additional Fighting Style ✓ Defense".
    - The Wizard card: "Unlocks at Wizard level 2 (1 more level)", with no clickable options (clicking an option name changes nothing in localStorage).
  - **E. Tab persistence.** Seed `ond-tab-<id> = 'subclass'` and reload: the Subclass tab is active. Seed `'bogus'` on a 2014 Fighter: the Actions tab renders — the "actions" tab button has the active (gold) style.
  - **F. Overflow.** `st.sheet` has `overflowX: 'hidden'` (:1191), so document-width checks can't fail — measure against containers instead. With the Subclass tab open on case D, at a 900px-wide viewport with the default 2 columns and again with `ond-columns-<id> = '3'` (narrowest right column):
    - every tab button has `rect.right <= tabBar.getBoundingClientRect().right + 1`;
    - the Subclass tab root has `scrollWidth <= clientWidth`;
    - no descendant of the tab root has `rect.right > root.getBoundingClientRect().right + 1`.
    Take a screenshot of each to confirm (gotcha *Horizontal overflow containment clips*).

### Increment 4: Subclass section in the character editor
**Status:** not active
**What:** Key editor sections by name, insert a "Subclass" section after Basic Info with a select per class entry, and replace Basic Info's subclass select with a read-only summary that links to it.
**Where:** `client/src/pages/CharacterEdit.jsx`:
- imports `:13-15`
- `SECTIONS` `:113`
- `section` state `:125`
- nav `:606-611`
- panel gates `:617`, `:908`, `:1089`, `:1148`, `:1218`, `:1407`, `:1748`, `:1887`, `:1921`, `:1933`, `:1950`
- Basic Info subclass block `:747-792`
**Details:**
- **Name keys.**
  - Use `const SECTIONS = ['Basic Info', 'Subclass', 'Ability Scores', 'Skills', 'Combat', 'Equipment', 'Spells', 'Features & Feats', 'Details', 'Notes', 'Settings', 'Stat Breakdown'];` and `const [section, setSection] = useState('Basic Info');`.
  - Nav: `st.navItem(s === section)`, `onClick={() => setSection(s)}`.
  - Replace each `section === N` with `section === '<name>'` using the **old** mapping: 0 Basic Info, 1 Ability Scores, 2 Skills, 3 Combat, 4 Equipment, 5 Spells, 6 Features & Feats, 7 Details, 8 Notes, 9 Settings, 10 Stat Breakdown.
  - The build will not catch a missed one (gotcha: the build doesn't catch undefined/mismatched values), so the grep in Verify is mandatory.
- **New section** `{section === 'Subclass' && (…)}`, placed right after the Basic Info panel. It is an `st.card` with `<h3 style={st.sectionTitle}>Subclass</h3>`.
  - `const panels = buildSubclassPanel({ ...char, ...form })`: `char` supplies `levelChoices`/`features` for display, and `form` supplies class/level/subclass/ruleset/features.
  - For each panel `p`, draw a bordered block with the heading "<Class> <level>" and a select.
    - `value = p.subclass`; options from `subclassSelectOptions(p.class, p.subclass, form.ruleset || '2014')` plus "— None —".
    - `disabled = !p.unlocked && !p.subclass`.
    - `onChange = e => setForm(prev => ({ ...prev, ...withClassSubclass(prev, p.index, e.target.value) }))`.
  - Keep the existing notes, moved from Basic Info:
    - locked: "<Class> chooses a subclass at level N."
    - legacy: "From the <edition> rules — its features are kept".
    - custom: "Not a built-in subclass — no features will be listed".
    - Draconic Max HP reminder (the `SUBCLASS_HP_PER_LEVEL` line, `:784-787`).
  - Below the select, read-only: `p.desc`; "Features" as a compact list "Lv N — name" with gained entries normal and upcoming dimmed; "Always prepared: …" from `p.spells.alwaysPrepared` when non-empty.
  - "Subclass choices" as "Lv N · label — ✓ picks / Not chosen", with a footnote: "Made on the character sheet's Progression tab (the Subclass tab links to each one)."
  - Warn about the OLD subclass's picks, not the new one's. Compute `before = buildSubclassPanel(char).find(b => b.class === p.class)` (the load snapshot `char`, matched by class name — not by index, since `handleClassChange` replaces `classes[0].class`). When `before?.subclass && before.subclass !== p.subclass && before.choices.some(c => c.selected.length)`, show: "Choices made for <before.subclass> stay saved." and, only when `before.subclass === 'Champion'`, append " The Champion's extra fighting style is removed when the sheet next opens." 
  - No Draconic HP is applied here, as today. The editor stays manual, and the existing reminder covers it.
- **Basic Info** (`:747-792`): replace the select block with a label "Subclass" and a read-only line.
  - The line is `formatClasses(form, { withSubclass: true })` for multiclass, or `form.subclass || '— none —'` for a single class.
  - Add a small button "Edit in Subclass section →" (`onClick={() => setSection('Subclass')}`).
  - Keep the grid cell so Background stays beside it. Remove `subclassEdition` / `SUBCLASS_HP_PER_LEVEL` imports **only if** nothing else still uses them (`rg` first).
**Verify:**
- `cd client && npm test` passes. `npx vite build` is clean.
- `rg -n "section === [0-9]" client/src/pages/CharacterEdit.jsx` returns nothing.
- `rg -n "section === '" client/src/pages/CharacterEdit.jsx | wc -l` prints `12`.
- `rg -n "setSection\([0-9]" client/src/pages/CharacterEdit.jsx` returns nothing.
- Browser (isolated setup), at `/characters/local-uitest-ed1/edit`, seeded with a 2014 multiclass `classes: [{ class: 'Fighter', subclass: '', level: 5 }, { class: 'Wizard', subclass: '', level: 3 }]`, `class: 'Fighter'`, `level: 8`:
  1. The sidebar's second item is "Subclass".
  2. Click each sidebar item in turn. The panel heading is Basic Info / Subclass / Ability Scores / Skill Proficiencies / Combat Stats / Equipment / Spells / Features & Feats / Character Details / Notes / Settings / Stat Breakdown.
  3. The Subclass section shows two selects. Set Fighter → Eldritch Knight and Wizard → School of Evocation, then click Save Changes. localStorage has `classes[0].subclass === 'Eldritch Knight'`, `classes[1].subclass === 'School of Evocation'` and `subclass === 'Eldritch Knight'`.
  4. Basic Info shows "Fighter (Eldritch Knight) 5 / Wizard (School of Evocation) 3", and its button switches to the Subclass section.
  5. Seed a 2014 Fighter 2: the select is disabled with "Fighter chooses a subclass at level 3."
  6. Seed a 2024 Cleric 5 with "Knowledge Domain": the select shows "Knowledge Domain (2014 rules)" selected, with the "From the 2014 rules" note.
  6b. Seed a 2014 Fighter 10 Champion with `features: ['Fighting Style: Archery', 'Fighting Style (Champion): Defense']` and `levelChoices: { 10: { 'fighting-style': 'Defense' } }`. Switch the Fighter select to Battle Master (don't save): the warning names "Champion" and includes the Champion clause. Switch back to Champion: the warning is gone.
  7. Open the sheet for the multiclass character after saving: the Subclass tab shows both subclasses, and the Progression card ticks them (the Increment 2 live-subclass fix).

### Increment 5: Docs + changelog
**Status:** not active
**What:** Record the feature in CHANGELOG and the relevant Docs files. No version bump.
**Where:**
- `CHANGELOG.md:29` (`## vX.X.X — Unreleased`)
- `Docs/client-pages.md:48-55` (sheet tabs), `:84-99` (editor sections)
- `Docs/client-context-hooks-utils.md:352-365` (after `subclassData.js`), `:209` (`spellAccess.js`)
- `Docs/known-patterns-and-gotchas.md:82-114` (subclass section) and `:401` (localStorage keys, `ond-tab-{charId}`)
- Also update the header row counts `CharacterSheet.jsx (~… lines)` / `CharacterEdit.jsx (~… lines)` in client-pages.md to the new `wc -l`.
**Details:** The exact text is in "Docs & changelog" below.
**Verify:**
- `rg -n "Subclass tab|subclassPanel" CHANGELOG.md Docs/client-pages.md Docs/client-context-hooks-utils.md Docs/known-patterns-and-gotchas.md` hits all four files.
- `rg -n "^## v1.9.1" CHANGELOG.md` is still the first versioned heading below `## vX.X.X — Unreleased`.
- `client/src/version.js` is unchanged (`git diff --stat client/src/version.js` is empty).

## Rules & data notes

This plan adds no mechanics. Every rule goes through existing ruleset-aware helpers with `char.ruleset` / `form.ruleset`:
- **Unlock level**, via `getSubclassLevel(cls, ruleset)`. 2014: Cleric/Sorcerer/Warlock 1, Druid/Wizard 2, every other class 3. 2024: every class 3.
- **Lists and descriptions**, via `getSubclasses` / `getSubclassDesc`. Legacy picks follow `subclassEdition` and show "(2014 rules)" / "(2024 rules)"; unknown names show "(custom)".
- **Features**, via `listSubclassFeatures` (the legacy edition's table for a legacy pick).
- **Spells**, via `getSubclassSpells`, which is edition-aware: a 2014 Warlock patron is `expanded`, not prepared. Circle of the Land spells need the land pick. The Arcane Trickster's Mage Hand comes from `thirdCasterSpellInfo(...).alwaysKnownCantrips`.
- **Subclass-tied choices**, via `getLevelChoices(cls, level, subclass, ruleset)`. Champion's extra style comes at 10 (2014) or 7 (2024). Hunter cards are at 3/7/11/15 (2014) or 3/7 (2024). The land card is at 2 (2014) or 3 (2024).
- **Draconic HP** is unchanged: event-applied on a sheet pick (+1 per Sorcerer level); a loss is never subtracted; the editor only reminds.

## Risks & gotchas

- **Behaviour drift in the extracted pick.** `subclassPickPatch` must reproduce `:3110-3163` exactly: the key, the multiclass sync, the Champion drop, HP and the notice strings. The Increment 1 tests pin each branch. The only intended differences are:
  - re-clicking the current subclass is a no-op;
  - `currentHp ?? maxHp` replaces `|| 0` (review LOW).
- **Stale `levelChoices[*].subclass`.** After Increment 2, the live class subclass wins in `getSelected`. Nothing else reads the mirror (verified: `rg -n "\]\??\.subclass\b|\['subclass'\]" client/src --glob '!*.test.js'` finds no `levelChoices[…].subclass` read outside `getSelected`). `relocateOrphanedChoices` still moves the mirror like any single-pick choice, which is harmless.
- **Editor section re-keying.** Twelve gates must map to the right names; one wrong mapping shows the wrong panel. The Increment 4 grep plus the click-through-every-section check covers this. Only the `section` state and these gates reference the index (verified with `rg -n "section\b" CharacterEdit.jsx`).
- **Never define components inside components** (Critical Bug 1). `renderSubclassTab`, `applySubclassPick`, `selectTab` and `openProgressionAt` are plain functions called during render or from handlers. Put no hooks after the early returns: `buildSubclassPanel` is a plain call, not a `useMemo`.
- **Feature/feat normalisation.** `buildSubclassPanel` reads `char.features` for the Champion style and the land. Both paths must accept `string | {name}` (tested with an object entry).
- **Tab persistence.** `ond-layout-{id}` / `ond-columns-{id}` are per widget and unaffected. `ond-tab-{id}` gains the value `'subclass'` and a fallback for unknown values. Opening a newer save in an older build would show an empty tab panel, which is harmless and unchanged behaviour.
- **Overflow.** An 8th tab plus a long subclass label ("Path of the Totem Warrior (2014 rules)") must wrap. Check at 900px (Increment 3 F), per *Horizontal overflow containment clips*.
- **Subclass-tied picks are not cleared on a change** (out of scope, as in v1.9.0). The UI says so; `dropChampionStyle` still handles the one case with combat numbers.
- **The Level Up modal** (`:4427-4497`) still sets a subclass through `applyLevelUp`, with Draconic HP inside the level-up gain. It is a separate event and deliberately not routed through `subclassPickPatch`, which would add the HP twice.
- **The build doesn't catch undefined identifiers.** After Increment 2, `rg -n "subclassRepickHp|hp\.apply|beforeEntry" client/src/pages/CharacterSheet.jsx` must only hit lines inside `applyLevelUp` (`:769` and `:771`).

## Verification

- **Unit and build:**
  - `cd client && npm test`: all suites, including the new `subclassPanel.test.js`.
  - `cd client && npx vite build` is clean.
- **Browser (isolated, never the user's play copy):**
  1. Start a client-only Vite: `npx vite --config /tmp/claude-1000/-mnt-Stuff-Stuff-DND-OND/08458957-b5f2-4ad1-bb1d-c775bd9372b4/scratchpad/vitecfg/vite.ui.config.mjs`. It serves port 5174 and proxies `/api` to a dead port.
  2. Run headless Brave with CDP on port 9333 and a throwaway `--user-data-dir` in the scratchpad.
  3. Drive it with the scratchpad helpers (`cdp.mjs`, `uihelpers.mjs`: `baseChar`, `openSheet`, `start`).
  4. Stub `window.alert` and `window.confirm` (confirm → `true`, and `false` for the cancel case in 3B).
  5. Seed only `local-uitest-*` characters, and delete them plus their `ond-tab-` / `ond-layout-` keys afterwards.

  **Do not** start the API server or touch ports 5173 or 3001.
- **Concrete cases** (details in each increment's Verify):
  - Sorcerer 3 (2014), first pick of Draconic Bloodline on Progression → Max HP 20 → 23. Then Wild Magic → notice "lower Max HP by 3", Max HP stays 23.
  - Sorcerer 5 Wild Magic → Draconic Bloodline on the Subclass tab → Max HP 30 → 35, with the notice "Max HP +5 (Draconic Resilience)…".
  - Fighter 3 (2014), no subclass: the header badge "Choose subclass" → pick Battle Master → the maneuvers choice deep-links to Progression row 3.
  - 2024 Cleric 5 Knowledge Domain → "(2014 rules)", with the 2014 domain spells to level 5 (6 spells).
  - Multiclass Fighter 10 Champion / Wizard 1: the Champion extra style shows "✓ Defense", and the Wizard card is locked at 2.
  - Editor, multiclass Fighter 5 / Wizard 3: both subclasses are set in the Subclass section and saved into `classes`.

## Docs & changelog

**CHANGELOG.md**, under `## vX.X.X — Unreleased` (no version bump):

```markdown
### Added
- **Subclass tab on the character sheet.** Everything about your subclass is now in one place: pick or change it, see what it does, the features you have and the ones still to come, the spells it always prepares for you, and the choices that come with it (like a Totem Spirit, Hunter options, your Circle of the Land or a Champion's extra fighting style) — each with a link to where you make that choice. Multiclass characters get one card per class, and a class that hasn't reached its subclass level shows when it unlocks. Clicking a class badge in the header opens the tab, and a "Choose subclass" badge appears when a class is ready for one.
- **Subclass section in the character editor**, right under Basic Info. Every class has its own subclass list — multiclass characters can now set the subclass of their second class in the editor too.

### Changed
- **The editor's Basic Info shows your subclass as a summary** with a button to the new Subclass section, instead of the dropdown.

### Fixed
- **The Progression tab shows the subclass you actually have.** After changing a subclass in the editor, the Progression card could still tick the old one.
```

**Docs/**
- `Docs/client-pages.md`
  - Sheet **Tabs** list: add a **Subclass** entry (per-class cards from `buildSubclassPanel`: pick/change via `applySubclassPick` with a confirm on change, locked state with unlock level, description, legacy/custom label, gained/upcoming features, always-prepared/expanded/upcoming spells, subclass-tied choices with "Choose in Progression" deep links; the header badges open it; an unknown `ond-tab-` value falls back to Actions).
  - In **Progression**, note that the subclass card routes through the same handler and ticks the live subclass.
  - Editor: add the **Subclass** section (per-class selects via `withClassSubclass`, notes, read-only features/spells/choices), change **Basic Info** (summary + link), and note that sections are name-keyed.
  - Update the line counts.
- `Docs/client-context-hooks-utils.md`
  - New `### subclassPanel.js` entry: `subclassPickPatch`, `subclassTiedChoices`, `buildSubclassPanel` (the Panel shape) and `withClassSubclass`. Say that only pages import it (it imports `subclassData`, `levelChoices`, `multiclass`, `spellAccess`).
  - Under `spellAccess.js`, add that `circleLand(char)` is now exported.
- `Docs/known-patterns-and-gotchas.md`
  - Under "Subclass data is ruleset-keyed", add a rule: **a sheet subclass pick goes through `subclassPickPatch` / `applySubclassPick`**, both from the Progression card and from the Subclass tab. Never re-implement the key, the Champion drop or Draconic HP in a new picker. The Level Up modal is the one deliberate exception (HP is part of the level-up gain).
  - Also add: **the live class subclass beats `levelChoices[*].subclass`**, which is only a mirror written by sheet picks. The editor and Level Up don't update it.
  - A short new entry: **editor sections are keyed by name** (`section === 'Spells'`), never by index. Inserting a section used to mean renumbering every gate.
  - In the localStorage keys list, note that `ond-tab-{charId}` may be `'subclass'` and that unknown values fall back to `'actions'`.
- `architecture.md`, `server.md`, `styles-and-theming.md` and `start-bat.md` need no change (no structure, server, CSS-variable or launcher change).

## Plan review log

- **2026-09-27, round 1 — APPROVED WITH FIXES (0 blocking).** Applied by the orchestrator:
  - MEDIUM: the editor's "choices stay saved" warning now reads the OLD subclass's choices from the load snapshot, matched by class name; browser step 6b added.
  - MEDIUM: overflow gate F measures against the tab bar and tab root (the sheet clips `overflowX`), at 2 and 3 columns, with screenshots.
  - LOW: Increment 1 import grep excludes `*.test.js`; the Risks grep expects `:769` and `:771`; deep-link indexes hardcoded (0/1/1/1); new "No options" card state; change-confirm text names the Champion style drop; CHANGELOG Fixed entry drops "Level Up window"; `getSelected` gets the `circleLand` fallback for `land-terrain` (Increment 2, with a browser check); tab-fallback check uses the active tab button on a Fighter seed.
