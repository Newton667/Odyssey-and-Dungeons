# Execution: Subclass as its own category (sheet tab + editor section)

**Plan:** `Docs/plans/2026-09-27-subclass-category-ui.md`
**Prepared:** 2026-09-27
**Overall status:** complete
**Test command:** `cd client && npm test`
**Build command:** `cd client && npx vite build`

> The plan was reviewed **APPROVED WITH FIXES (0 blocking)**, and the fixes are already in it (see its
> "Plan review log"). **Do not re-derive it.** These fixed specs are binding. Each is carried into the
> increment it belongs to:
> 1. **Deep-link card indexes are hardcoded:** 0 / 1 / 1 / 1 (Champion 2014 @10, Battle Master 2014 @3,
>    Circle of the Land 2014 @2, Totem Warrior @3). See Increment 1, `subclassTiedChoices`.
> 2. **`land-terrain` fallback:** Progression `getSelected` falls back to `circleLand(char)`, which Increment 1
>    exports. Unit-pinned in Increment 1; wired and browser-checked in Increment 2.
> 3. **"No options" card state:** unlocked, no subclass, zero options. Data pinned in Increment 1, rendered in Increment 3.
> 4. **Change-confirm text** gets the Champion clause only when the old subclass is Champion (Increment 3, case B/D).
> 5. **Overflow gate F** measures against the tab bar and the Subclass tab root, not the document
>    (`st.sheet` clips `overflowX`). It runs at 2 and 3 columns, with screenshots (Increment 3).
> 6. **Editor warning** uses the **OLD** subclass's choices from the load snapshot `char`, matched by
>    **class name**, not index. It adds the Champion clause only when the old subclass is Champion.
>    The data it depends on is pinned in Increment 1; the UI is checked in Increment 4, step 6b.

## Test-infrastructure facts that constrain every spec below

- **Runner:** Vitest (`vitest run`), no DOM environment. Tests sit beside their source in `client/src/utils/`.
  Page components (`CharacterSheet.jsx`, `CharacterEdit.jsx`) have **no** component tests. Do not add render tests.
- **How a RED shows up:**
  - **Missing module:** `import … from './subclassPanel'` before the file exists. The whole test file fails at
    import resolution. This is an acceptable RED for Increment 1, but see the note in its spec.
  - **Missing named export from an existing module:** `circleLand` from `./spellAccess` today. The failure is
    **per test**, with `TypeError: circleLand is not a function`.
- **Hardcode every expected value.** Never compute an expectation with the module under test, such as
  reading `getSubclasses(...)` back to build the expected option list.
- **Only Increment 1 has unit-testable logic.** Increments 2–4 are page wiring over the Increment 1 helpers.
  Their RED gate is a **baseline**: grep checks observed dirty (or absent) on today's code before the edit.
  Their GREEN gate is those greps turning clean, plus the suite, the build and the isolated browser checks.

## Browser harness (isolated — required for every browser check below)

- **Client-only Vite on port 5174:**
  `cd client && npx vite --config /tmp/claude-1000/-mnt-Stuff-Stuff-DND-OND/08458957-b5f2-4ad1-bb1d-c775bd9372b4/scratchpad/vitecfg/vite.ui.config.mjs`
  (it proxies `/api` to a dead port).
- **Headless Brave** with CDP on **9333** and a throwaway `--user-data-dir` inside the scratchpad.
- **Drivers:** the scratchpad helpers `cdp.mjs` / `uihelpers.mjs` (`baseChar`, `openSheet`, `start`).
- **Stubs:** stub `window.alert` and `window.confirm` before each interaction. `confirm` returns `true`, or
  `false` for the cancel case in Increment 3 B.
- **Seeds:** seed only `local-uitest-*` characters. Afterwards delete every seed **and** its
  `ond-tab-` / `ond-layout-` / `ond-columns-` / `ond-sidebar-` keys. Case F writes `ond-columns-<id>`.
- **Never** start the API server, and never touch ports **5173** or **3001**; the user's play copy runs there.

## Progress

| # | Increment | Status | Red | Green |
|---|-----------|--------|-----|-------|
| 1 | Pure subclass-panel helpers | done | ☑ | ☑ |
| 2 | Route the Progression subclass pick through the shared handler | done | ☑ (baseline) | ☑ |
| 3 | Subclass tab on the character sheet | done | ☑ (baseline) | ☑ |
| 4 | Subclass section in the character editor | done | ☑ (baseline) | ☑ |
| 5 | Docs + changelog | done | n/a | ☑ |

---

## Increment 1: Pure subclass-panel helpers
**Status:** done
**Started:** 20:04  **Finished:** 20:06

**What:** Add `subclassPanel.js` with four pure functions:
- `subclassPickPatch`: the shared pick patch;
- `subclassTiedChoices`: finds the choices a subclass adds;
- `buildSubclassPanel`: the per-class view model;
- `withClassSubclass`: the editor's write helper.

Export `circleLand` from `spellAccess.js`. Nothing consumes these yet.

**Where:**
- `client/src/utils/subclassPanel.js` (new)
- `client/src/utils/subclassPanel.test.js` (new)
- `client/src/utils/spellAccess.js:46`: `function circleLand` → `export function circleLand`. Verified: the
  definition is at `:46` and its only caller is at `:89`.
- `client/src/utils/spellAccess.test.js`: add a `circleLand` describe and add `circleLand` to the import at `:2`.

**Details (from the plan):**
- **Imports:**
  - `getSubclassLevel` (classData);
  - `getCharClasses`, `syncPrimaryFromClasses` (multiclass);
  - `getSubclasses`, `getSubclassDesc`, `subclassEdition`, `getSubclassFeatures`, `listSubclassFeatures`,
    `getSubclassSpells`, `thirdCasterSpellInfo`, `subclassRepickHp` (subclassData);
  - `getLevelChoices`, `dropChampionStyle`, `CHAMPION_STYLE_PREFIX` (levelChoices);
  - `circleLand` (spellAccess);
  - `SUBCLASS_HP_PER_LEVEL` (dndConstants).

  Add **no** import to `subclassData.js`. Its header forbids it.
- **`subclassPickPatch(char, cls, name)` → `{ updates, notice } | null`.** This is a move of
  `CharacterSheet.jsx:3132-3163`. Verified: that block is the subclass branch, and it currently starts at `:3132`.
  1. Return `null` when `!char || !cls || !name`, when `cls` is not in `getCharClasses(char)`, or when
     that entry's `subclass === name`.
  2. `multi = getCharClasses(char).length > 1`; `L = getSubclassLevel(cls, char.ruleset)`;
     `key = multi ? `${cls}:${L}` : String(L)`.
  3. `lc = { ...char.levelChoices }`; `lc[key] = { ...lc[key], subclass: name }`; `updates = { levelChoices: lc }`.
  4. Multiclass: `Object.assign(updates, syncPrimaryFromClasses(getCharClasses(char).map(c => c.class === cls ? { ...c, subclass: name } : c)))`.
     Single class: `updates.subclass = name`.
  5. Run `dropChampionStyle({ features: char.features, levelChoices: lc }, getCharClasses({ ...char, ...updates }))`.
     When `changed`, copy its `features` and `levelChoices` into `updates`.
  6. `hp = subclassRepickHp(before, { ...before, subclass: name })`, where
     `before = { class: cls, subclass: cur.subclass || '', level: cur.level }`. When `hp.apply > 0`:
     - `maxHp = (char.maxHp || 0) + apply`;
     - `currentHp = min(newMax, max(0, (char.currentHp ?? char.maxHp ?? 0) + apply))`.
  7. `notice` uses the **exact** strings at `CharacterSheet.jsx:3154` (remind) and `:3156` (apply + switched), or `null`.
- **`subclassTiedChoices(cls, subclass, ruleset)` → `[{ level, type, label, additional, edition, count, index }]`.**
  - For `l` in 1..20, diff `getLevelChoices(cls, l, subclass, ruleset)` against
    `getLevelChoices(cls, l, '', ruleset)` by key `type + (additional ? ':additional' : '')`.
  - Skip `type === 'subclass'`.
  - `index` is the card's position in the **with-subclass** row. The sheet's deep-link key is
    `${type}-${kp}lvl${l}-${index}` (verified at `CharacterSheet.jsx:3076` and `:3490`).
  - Return `[]` when `!subclass`.
- **`buildSubclassPanel(char)` → `Panel[]`**, one per `getCharClasses(char)` entry, with
  `rs = char.ruleset === '2024' ? '2024' : '2014'`. Fields:
  - `class`, `level`, `index`, `unlockLevel`, `unlocked`, `levelsToUnlock`, `subclass`, `needsPick`;
  - `edition`, `legacy`, `custom`, `label`, `desc`, `options[{name, desc}]`, `noData`;
  - `features{gained, upcoming}`;
  - `spells{alwaysPrepared, expanded, upcoming, needsLand}`;
  - `choices[… + available, selected[]]`;
  - `hpPerLevel`.

  `choices[].selected` is read as follows:
  - the Champion additional style comes from the `CHAMPION_STYLE_PREFIX` feature (`string | {name}`), else `raw`;
  - `land-terrain` is `raw ?? circleLand(char)`;
  - every value is normalised to name strings, and empty values are dropped.
- **`withClassSubclass(char, index, value)`:**
  - `{}` for a missing index;
  - `{ subclass: value }` for a single class;
  - otherwise `{ classes: next, subclass: next[0].subclass }`, where `next` maps over `getCharClasses(char)`,
    as in today's editor write at `CharacterEdit.jsx:768-770`.

**Test spec**
- **Files:** `src/utils/subclassPanel.test.js` (new) and `src/utils/spellAccess.test.js` (the `circleLand` block).
- **Asserts.** All values are hardcoded. Fixtures omit `ruleset` for 2014 unless stated; that is how old saves look.
  - **`circleLand`** (in `spellAccess.test.js`):
    - `circleLand({ features: [{ name: 'Circle Land: Forest' }] })` → `'Forest'` (object-form feature)
    - `circleLand({ features: ['Circle Land: Coast'] })` → `'Coast'`
    - `circleLand({ features: [], levelChoices: { 2: { 'land-terrain': 'Arctic' } } })` → `'Arctic'`
      (the stored-choice fallback, which is what Increment 2's `getSelected` fallback relies on)
    - `circleLand({})` → `''`
  - **`subclassPickPatch`**:
    - 2014 Fighter 3, `subclass: ''`, pick `'Battle Master'`:
      - `updates.subclass` → `'Battle Master'`;
      - `updates.levelChoices['3'].subclass` → `'Battle Master'`;
      - `'classes' in updates` → `false`;
      - `notice` → `null`.
    - The same character with `subclass: 'Battle Master'`, pick `'Battle Master'` again → `null`.
    - `subclassPickPatch(fighter3, 'Wizard', 'School of Evocation')` (class not on the character) → `null`;
      `subclassPickPatch(fighter3, 'Fighter', '')` → `null`; `subclassPickPatch(null, 'Fighter', 'Champion')` → `null`.
    - 2024 Cleric 5 (`ruleset: '2024'`), pick `'Life Domain'` → `Object.keys(updates.levelChoices)` includes `'3'`,
      and `updates.levelChoices['3'].subclass` → `'Life Domain'`. This is the 2024 unlock at 3; under 2014, Cleric unlocks at 1.
    - **Boundary level 1 (2014):** Sorcerer 1, `subclass: ''`, `maxHp: 8`, `currentHp: 8`, pick `'Draconic Bloodline'`:
      - key `'1'`;
      - `updates.maxHp` → `9`;
      - `updates.currentHp` → `9`;
      - `notice` → `null`.
    - **Multiclass Champion fixture.** `classes: [{ class: 'Fighter', subclass: 'Champion', level: 10 }, { class: 'Wizard', subclass: '', level: 3 }]`,
      `features: ['Fighting Style (Fighter): Archery', 'Fighting Style (Champion): Defense']`,
      `levelChoices: { 'Fighter:10': { 'fighting-style': 'Defense' } }`. Pick `'Battle Master'` for `'Fighter'`:
      - `updates.classes[0].subclass` → `'Battle Master'`; `updates.classes[1].subclass` → `''`;
      - `updates.subclass` → `'Battle Master'`;
      - `updates.features` → `['Fighting Style (Fighter): Archery']`;
      - `updates.levelChoices['Fighter:10']` → `undefined`;
      - `updates.levelChoices['Fighter:3'].subclass` → `'Battle Master'`.
    - 2014 Sorcerer 5, `subclass: ''`, `maxHp: 30`, `currentHp: 20`, pick `'Draconic Bloodline'` → `maxHp 35`, `currentHp 25`, `notice null`.
    - Sorcerer 5 `'Draconic Bloodline'` → pick `'Wild Magic'`:
      - `'maxHp' in updates` → `false`;
      - `notice` → exactly `'Draconic Resilience no longer applies — lower Max HP by 5 in the editor if it was added.'`
    - Sorcerer 5 `'Wild Magic'`, `maxHp 30`, `currentHp 30` → pick `'Draconic Bloodline'`:
      - `maxHp 35`, `currentHp 35`;
      - `notice` starts with `'Max HP +5 (Draconic Resilience).'` and contains `'lower it by 5 in the editor'`.
    - `currentHp` undefined, `maxHp 30`, Sorcerer 5 picks Draconic → `currentHp 35` (the `?? maxHp` change).
    - Clamp: `maxHp 30`, `currentHp 0`, Sorcerer 5 picks Draconic → `currentHp 5`.
    - **Boundary level 20:** 2014 Sorcerer 20, `maxHp 100`, `currentHp 100` → Draconic → `maxHp 120`, `currentHp 120`.
  - **`subclassTiedChoices`** (use `toHaveLength` and `toMatchObject`; the objects also carry `label`):
    - `('Fighter','Champion','2014')` → length `1`, `[0]` matches `{ level: 10, type: 'fighting-style', additional: true, index: 0 }`
    - `('Fighter','Champion','2024')` → length `1`, `[0].level` → `7`
    - `('Fighter','Battle Master','2014')`:
      - `.map(c => c.level)` → `[3, 7, 10, 15]`;
      - every `type` is `'maneuvers'`, so there is no `asi` and no level-1 `fighting-style`;
      - `[0].index` → `1`.
    - `('Barbarian','Path of the Totem Warrior','2014')` → levels `[3, 6, 14]`, every type `'totem'`, and `[0].index` → `1`
    - `('Ranger','Hunter','2014')` → levels `[3, 7, 11, 15]`, every type `'hunter-option'`; `('Ranger','Hunter','2024')` → levels `[3, 7]`
    - `('Druid','Circle of the Land','2014')` → `[{ level: 2, type: 'land-terrain', index: 1 }]` (toMatchObject); `'2024'` → level `3`
    - `('Wizard','School of Evocation','2014')` → `[]`; `('Fighter','','2014')` → `[]`
    - **The hardcoded deep-link indexes, asserted as one explicit block:**
      - Champion 2014 @10 → `0`
      - Battle Master 2014 @3 → `1`
      - Circle of the Land 2014 @2 → `1`
      - Totem Warrior 2014 @3 → `1`
  - **`buildSubclassPanel`**:
    - **Boundary level 2 (2014):** Fighter 2, no subclass → one panel with:
      - `unlockLevel 3`, `unlocked false`, `levelsToUnlock 1`, `needsPick false`;
      - `options.map(o => o.name)` → `['Champion', 'Battle Master', 'Eldritch Knight']`;
      - every option has a non-empty `desc`.
    - **Boundary level 3:** Fighter 3, no subclass → `unlocked true`, `levelsToUnlock 0`, `needsPick true`.
    - **Boundary level 1, rulesets differ:**
      - 2014 Cleric 1, no subclass → `unlockLevel 1`, `unlocked true`, `needsPick true`;
      - 2024 Cleric 2 (`ruleset: '2024'`) → `unlockLevel 3`, `unlocked false`, `levelsToUnlock 1`.
    - 2024 Cleric 5 `'Life Domain'`:
      - `features.gained.map(f => f.level)` → `[3]`;
      - `features.upcoming.map(f => f.level)` → `[6, 17]`;
      - `spells.alwaysPrepared` → `['Aid', 'Bless', 'Cure Wounds', 'Lesser Restoration', 'Mass Healing Word', 'Revivify']`;
      - `spells.upcoming` contains `'Greater Restoration'` and does not contain `'Aid'`;
      - `legacy false`, `custom false`, `label 'Life Domain'`.
    - **Boundary level 17:** 2024 Cleric 17 `'Life Domain'` → `features.gained` levels `[3, 6, 17]`, `features.upcoming` → `[]`.
    - 2024 Cleric 5 `'Knowledge Domain'`:
      - `legacy true`, `edition '2014'`, `label 'Knowledge Domain (2014 rules)'`;
      - `spells.alwaysPrepared` → `['Command', 'Identify', 'Augury', 'Suggestion', 'Nondetection', 'Speak with Dead']`.
    - 2014 Wizard 2 `'Chronurgy'` → `custom true`, `edition null`, `noData true`, `label 'Chronurgy (custom)'`, `features.gained` → `[]`.
    - 2014 Warlock 5 `'The Fiend'`:
      - `spells.alwaysPrepared` → `[]`;
      - `spells.expanded` contains `'Fireball'`;
      - `spells.upcoming` contains `'Flame Strike'`.
    - 2014 Rogue 3 `'Arcane Trickster'` → `spells.alwaysPrepared` contains `'Mage Hand'`.
    - 2014 Druid 2 `'Circle of the Land'`, no land → `spells.needsLand true`, and the `land-terrain` choice has `selected []`.
    - The same Druid with `features: [{ name: 'Circle Land: Forest' }]` (object form) →
      `spells.needsLand false`, and the land choice has `selected ['Forest']`.
    - 2014 Druid 2 `'Circle of the Land'`, `levelChoices: { 2: { 'land-terrain': 'Coast' } }`, no feature →
      the land choice has `selected ['Coast']`.
    - 2014 Barbarian 6 `'Path of the Totem Warrior'`, `levelChoices: { 3: { totem: 'Bear' } }`:
      - totem@3 → `selected ['Bear']`, `available true`;
      - totem@6 → `selected []`, `available true`;
      - totem@14 → `available false`.
    - **Boundary level 11:** 2014 Ranger 11 `'Hunter'` → `choices.map(c => c.available)` → `[true, true, true, false]`.
    - **Boundary level 20:** 2014 Fighter 20 `'Battle Master'` → every choice has `available true`.
    - **Multiclass Champion fixture** (as above) → panels length `2`:
      - `[0].class 'Fighter'`, and its level-10 choice has `selected ['Defense']`;
      - `[1]`: `class 'Wizard'`, `index 1`, `unlockLevel 2`, `unlocked true`, `needsPick true`.
    - **Data for the Increment 4 warning** (the old-subclass snapshot). A 2014 single-class Fighter 10 `'Champion'` with
      `features: ['Fighting Style: Archery', 'Fighting Style (Champion): Defense']` and
      `levelChoices: { 10: { 'fighting-style': 'Defense' } }`:
      - `buildSubclassPanel(c).find(p => p.class === 'Fighter')` has `subclass 'Champion'`;
      - `choices.some(ch => ch.selected.length)` → `true`.

      A 2014 Wizard 2 `'School of Evocation'` → `choices` → `[]`, so it would give no warning.
    - **"No options" state:** `{ class: 'Blood Hunter', level: 5 }` (homebrew class name) →
      `unlockLevel 3`, `unlocked true`, `options []`, `needsPick false`, `subclass ''`.
    - Sorcerer 5 `'Draconic Bloodline'` → `hpPerLevel 1`; Sorcerer 5 `'Wild Magic'` → `hpPerLevel 0`.
  - **`withClassSubclass`**:
    - Single-class Fighter 3, `(c, 0, 'Champion')` → `{ subclass: 'Champion' }` (toEqual, no `classes` key).
    - Multiclass `[Fighter 5 'Champion', Wizard 3 '']`, index `1`, `'School of Evocation'`:
      - `classes[1].subclass` → `'School of Evocation'`;
      - `classes[0].subclass` → `'Champion'`;
      - `subclass` → `'Champion'`.
    - The same, index `0`, `'Battle Master'` → `classes[0].subclass` → `'Battle Master'`, and `subclass` → `'Battle Master'`.
    - The same, index `0`, `''` ("— None —") → `classes[0].subclass` → `''`, and `subclass` → `''`.
    - Index `5` → `{}`.
- **Must fail before implementation because:**
  - `subclassPanel.js` does not exist, so `subclassPanel.test.js` fails at import resolution (the whole file).
    Optionally, create a one-line stub exporting the four names as `() => null` before the RED run. Then
    each test fails on its own assertion, which is more informative.
  - `circleLand` is not exported today, so each `circleLand` test fails with `TypeError: circleLand is not a function`.
  - Every other existing suite must stay green at RED.

**Gates**
- ☑ **RED**: tests written and run. Baseline before any change: `Test Files  12 passed (12)`, `Tests  321 passed (321)`.
  - With a one-line stub (`() => null` for all four): `Test Files  2 failed | 11 passed (13)`, `Tests  46 failed | 323 passed (369)`.
    Failures: 42 in `subclassPanel.test.js` (`TypeError: Cannot read properties of null (reading 'updates' / 'map' / 'classes' / 'find')`)
    and 4 `TypeError: circleLand is not a function` in `spellAccess.test.js`. All 321 pre-existing tests pass.
    Two new tests ("re-picking the current subclass is a no-op", "returns null for a class the character lacks…") pass
    against the stub because they assert `null`, which the stub happens to return.
  - So RED was re-run with the module absent: `Error: Cannot find module './subclassPanel' imported from …/subclassPanel.test.js`
    (the whole file fails, including those two) plus the 4 `circleLand is not a function`; `Test Files  2 failed | 11 passed (13)`.
- ☑ **GREEN**: `npm test` → `Test Files  13 passed (13)`, `Tests  369 passed (369)` (321 pre-existing + 48 new).
  `npx vite build` → `✓ built in 1.76s` (only the pre-existing chunk-size warning).
  `rg -n "from './subclassPanel'" client/src/utils --glob '!*.test.js'` → no output.
  `git diff --stat client/src/utils/subclassData.js` → no output.
  `rg -n "^export function circleLand" client/src/utils/spellAccess.js` → `46:export function circleLand(char) {`.
  Undeclared check → `no undeclared identifiers`.

**Verify:** `cd client && npm test` + `npx vite build`
- `rg -n "from './subclassPanel'" client/src/utils --glob '!*.test.js'` returns nothing.
- `git diff --stat client/src/utils/subclassData.js` is empty (no new import there).
- `rg -n "^export function circleLand" client/src/utils/spellAccess.js` returns one hit.

**Log:**

**Changed:**
- `client/src/utils/subclassPanel.js` (new) — `subclassPickPatch`, `subclassTiedChoices`, `buildSubclassPanel`, `withClassSubclass`.
  `subclassPickPatch` is the sheet's `selectOption` subclass branch moved over verbatim (same key, multiclass sync,
  Champion drop, HP, exact notice strings), plus the two intended differences (same-name no-op, `currentHp ?? maxHp`).
- `client/src/utils/subclassPanel.test.js` (new) — 44 cases across the four functions.
- `client/src/utils/spellAccess.js:46` — `circleLand` exported (body unchanged).
- `client/src/utils/spellAccess.test.js` — `circleLand` added to the import, new 4-case `describe('circleLand')`.

**Notes:**
- `subclassTiedChoices` entries carry `additional` as a boolean and `edition` / `count` as `null` when absent (so
  every entry has the same shape).
- `spells.upcoming` excludes everything already in `alwaysPrepared` (including the AT's Mage Hand) and `expanded`.
- `label` is `''` when no subclass is chosen.

---

## Increment 2: Route the Progression subclass pick through the shared handler
**Status:** done
**Started:** 20:07  **Finished:** 20:14

**What:**
- Replace the inline subclass branch of `selectOption` with a sheet-level plain function `applySubclassPick(cls, name)`,
  which wraps `subclassPickPatch`.
- Make the Progression card tick the **live** subclass.
- Give `land-terrain` a `circleLand(char)` fallback in `getSelected`.
- Give Progression rows DOM ids for the deep links.

**Where:** `client/src/pages/CharacterSheet.jsx`. All references verified:
- imports `:14-15`: `subclassRepickHp` sits in the `:15` subclassData import. Also import `circleLand` from `../utils/spellAccess`.
- `applySubclassPick` goes right after `charClasses` / `charIsMulticlass` (`:1051-1052`).
- `getSelected` `:3082-3100`: the subclass fallback is currently at `:3095`.
- `selectOption` `:3109-3163`: the ASI guard is at `:3113`, and the subclass block is at `:3132-3163`.
- row wrapper `<div key={l}>` at `:3432`. `kp` is defined at `:3027`.

**Details:**
- `applySubclassPick` is a plain function, not a component and not a hook. It:
  1. runs `subclassPickPatch(char, cls, name)` and returns on `null`;
  2. calls `updateChar(prev => ({ ...prev, ...r.updates }))`;
  3. when there is a `notice`, shows the gold "Subclass HP" toast through `setNoticeToast` / `noticeTimer`
     (`:408`, `:424`) with a 5000 ms timer.
- `selectOption`: right after the ASI guard, add `if (choiceKey === 'subclass') { applySubclassPick(cls, name); return; }`.
  Delete the block at `:3132-3163`.
- `getSelected`: move `if (choiceKey === 'subclass') return subclass || null;` to the **top**. For `land-terrain`,
  when nothing is found in `levelChoices`, return `circleLand(char) || null`.
- Row wrapper: `id={`prog-${kp}lvl-${l}`}`.
- Keep the `dropChampionStyle` import, because the load effect at `:435` uses it. Remove `subclassRepickHp` from the import.
- **Intended differences:** re-clicking the current subclass is a no-op, and `currentHp ?? maxHp` replaces `|| 0`.

**Test spec**
- **Test:** n/a. This is page wiring inside nested render closures (`renderProgressionTab` → `renderClassSection` → `renderChoiceCard`),
  and there is no component-test setup. The moved pick logic is fully pinned by Increment 1's `subclassPickPatch` tests
  (key, multiclass sync, Champion drop, HP, exact notice strings), and the land fallback source by the `circleLand` tests.
- **Baseline (observed on today's code before editing):**
  - `rg -n "subclassRepickHp" client/src/pages` → **2 hits** (`CharacterSheet.jsx:15`, `:3146`);
  - `rg -n "dropChampionStyle\(" client/src/pages/CharacterSheet.jsx` → **2 hits** (`:435`, `:3140`);
  - `rg -n 'id=\{`prog-' client/src/pages/CharacterSheet.jsx` → **0 hits**.

**Gates**
- ☑ **RED (baseline)**: observed before any edit —
  `rg -n "subclassRepickHp" client/src/pages` → 2 hits (`CharacterSheet.jsx:15` import, `:3146` `const hp = subclassRepickHp(beforeEntry, …)`);
  `rg -n "dropChampionStyle\(" …CharacterSheet.jsx` → 2 hits (`435:    const champ = dropChampionStyle(char, classes);`, `3140:` the selectOption one);
  `rg -n 'id=\{`prog-' …CharacterSheet.jsx` → no output (0 hits).
- ☑ **GREEN**:
  - `npm test` → `Test Files  13 passed (13)`, `Tests  369 passed (369)`; `npx vite build` → `✓ built in 1.78s`;
    undeclared check → `no undeclared identifiers`;
  - `rg -n "subclassRepickHp" client/src/pages` → no output;
  - `rg -n "dropChampionStyle\(" …CharacterSheet.jsx` → only `436:    const champ = dropChampionStyle(char, classes);` (the load effect);
  - `rg -n "choiceKey === 'subclass'" …CharacterSheet.jsx` → exactly 3: `3098` (getSelected early return), `3131` (selectOption redirect), `3289` (legacy note);
  - `rg -n "subclassRepickHp|hp\.apply|beforeEntry" …CharacterSheet.jsx` → only `770` / `772` inside `applyLevelUp`
    (the expected `:769` / `:771`, shifted by one by the new `subclassPanel` import line);
  - `rg -n 'id=\{`prog-'` → `3418:                <div key={l} id={`prog-${kp}lvl-${l}`}>`;
  - browser (`scratchpad/uisc2.mjs`, isolated 5174/9333) → `10/10 passed`:
    ```
    PASS  sc2: first pick → badge "Sorcerer · Draconic Bloodline"  → "Sorcerer · Draconic Bloodline"
    PASS  sc2: maxHp 23 / currentHp 23  → {"max":23,"cur":23}
    PASS  sc2: levelChoices['1'].subclass === 'Draconic Bloodline'  → {"1":{"subclass":"Draconic Bloodline"}}
    PASS  sc2: no toast on a first pick  → null
    PASS  sc2: → Wild Magic shows "Subclass HP" toast with "lower Max HP by 3"  → "SUBCLASS HP\nDraconic Resilience no longer applies — lower Max HP by 3 in the editor if it was added."
    PASS  sc2: maxHp still 23, subclass Wild Magic  → {"max":23,"sub":"Wild Magic"}
    PASS  stale mirror: L3 subclass card shows "✓ Battle Master", not Champion  → "Choose a Subclass✓ Battle Master"
    PASS  land fallback: L2 land card shows "✓ Forest"  → "Choose Your Land✓ Forest"
    PASS  no page exceptions  → []
    PASS  cleanup: no test keys left  → []
    ```

**Verify:** `cd client && npm test` + `npx vite build`, then in the isolated browser harness:
- **Seed `local-uitest-sc2`:** 2014 Sorcerer 3, no subclass, `maxHp 20`, `currentHp 20`. On Progression, expand row 1 and the
  "Choose a Subclass" card, then click "Draconic Bloodline". Expect:
  - the header badge "Sorcerer · Draconic Bloodline";
  - localStorage `maxHp 23`, `currentHp 23`;
  - `levelChoices['1'].subclass === 'Draconic Bloodline'`;
  - **no** toast.

  Then click "Wild Magic". Expect the gold "Subclass HP" toast containing "lower Max HP by 3", with `maxHp` still `23`.
- **Stale-mirror fix:** 2014 Fighter 3, `subclass: 'Battle Master'`, `levelChoices: { 3: { subclass: 'Champion' } }`. The level-3
  subclass card shows "✓ Battle Master", not Champion.
- **Land fallback:** 2014 Druid 2 `'Circle of the Land'`, `features: ['Circle Land: Forest']`, no `levelChoices`. The level-2
  land card shows "✓ Forest".
- Delete the seeds and their `ond-*-<id>` keys.

**Log:**

**Changed:**
- `client/src/pages/CharacterSheet.jsx:15` — `subclassRepickHp` removed from the subclassData import.
- `:18-19` — `circleLand` added to the spellAccess import; new `import { subclassPickPatch, buildSubclassPanel } from '../utils/subclassPanel'`
  (`buildSubclassPanel` is used from Increment 3).
- `:1054-1065` — `applySubclassPick(cls, name)`, a plain function after `charClasses` / `charIsMulticlass`.
- `getSelected` (`:3098`) — the subclass early return moved to the top; `land-terrain` falls back to `circleLand(char) || null`
  after the single-pick borrow loop.
- `selectOption` (`:3131`) — subclass redirects to `applySubclassPick`; the old 32-line subclass block is deleted.
- Progression row wrapper (`:3418`) — `id={`prog-${kp}lvl-${l}`}`.

**Notes:** Behaviour preserved per the Increment 1 tests; the only differences are the intended ones (same-name re-click is a
no-op; `currentHp ?? maxHp`). `syncPrimaryFromClasses` stays imported (still used by `applyLevelUp`).

---

## Increment 3: Subclass tab on the character sheet
**Status:** done
**Started:** 20:15  **Finished:** 20:31

**What:**
- Add a `subclass` tab (label "Subclass") between Features & Traits and Progression, rendered by a plain `renderSubclassTab()`.
- Add a validated `shownTab`, and the helpers `selectTab` and `openProgressionAt`.
- Make the header class badges open the tab, and add a "Choose subclass" badge.
- Add a "Subclass tab →" link on the Progression class-info card.

**Where:** `client/src/pages/CharacterSheet.jsx`. All references verified; line numbers shift after Increment 2:
- `activeTab` init `:334`
- helpers near `:1052`
- `tabs` `:1178`
- tab bar `:1896-1914`, with the inline `onClick` at `:1901`
- `renderSubclassTab` next to `renderFeaturesTab` (`:2884`)
- Progression class-info card `:3402-3410` (the "Subclass:" span is at `:3408`)
- header badges `:3554-3560`

**Details (binding, from the plan):**
- **Tabs:**
  - `tabs = ['actions','spells','inventory','features','subclass','progression','background','notes']`, with the label `subclass → 'Subclass'`.
  - `shownTab = tabs.includes(activeTab) ? activeTab : 'actions'`. Use it for the highlight and for every render check.
- **Helpers:**
  - `selectTab(t)` sets state and writes `ond-tab-${id}`.
  - `openProgressionAt(cls, level, type, index)`:
    - sets `expandedChoices` keys `${kp}lvl-${level}` and `${type}-${kp}lvl${level}-${index}` to `true`;
    - selects the Progression tab;
    - `setTimeout(…scrollIntoView({ block: 'center', behavior: 'smooth' }), 60)` on `prog-${kp}lvl-${level}`.
- `const subclassPanels = buildSubclassPanel(char)` is a plain call after the early returns, **not** `useMemo`.
- **Card states**, in order:
  1. header;
  2. **Locked**: unlock text, dimmed read-only options, and a Level Up hint;
  3. **Needs pick**: clickable `cc-skill` rows that call `applySubclassPick`;
  4. **No options** (`unlocked && !subclass && options.length === 0`):
     "No built-in subclasses for <Class> under the <rs> rules — enter one in the editor.";
  5. **Chosen**: desc, the legacy / custom / Draconic notes, and a "Change subclass" toggle stored in
     `expandedChoices['subclass-tab-<Class>']`. Clicking a different option runs `window.confirm(...)`, and
     `applySubclassPick` only on true. The confirm text appends
     `" (a Champion's extra fighting style is removed)"` **only** when the old subclass is Champion.
     Clicking the ticked option does nothing.

  Then the Features section (gained / upcoming, or `noData`), the Spells section (alwaysPrepared / expanded /
  upcoming / needsLand with a link), and the Subclass choices ("✓ …", "Not chosen" or "At level N", and
  "Choose in Progression →" for available choices).
- Rows holding long names use `minWidth: 0` / `flexWrap: 'wrap'`. Any `gridTemplateColumns` uses `minmax(0, …)`.
- **No nested components.** `renderSubclassTab`, `selectTab` and `openProgressionAt` are plain functions (Critical Bug 1).

**Test spec**
- **Test:** n/a. This is JSX layout and tab/scroll wiring in `CharacterSheet.jsx`, and there is no component-test setup.
  Every value the tab shows comes from `buildSubclassPanel`, whose output is pinned in Increment 1: unlock, options,
  "No options", legacy / custom labels, features, spells, choices with `selected` / `available`, and the
  deep-link indexes 0/1/1/1.
- **Baseline (observed on today's code before editing):**
  - `rg -n "const tabs = \[.*'subclass'" client/src/pages/CharacterSheet.jsx` → **0 hits**;
  - `rg -n "renderSubclassTab|openProgressionAt|shownTab" client/src/pages/CharacterSheet.jsx` → **0 hits**;
  - `rg -n "gridTemplateColumns" client/src/pages/CharacterSheet.jsx | rg -v minmax` → **0 hits** (must stay 0);
  - `rg -n "SUBCLASS_FEATURES|\.subclasses\b|subclassDescs" client/src/pages` → **0 hits** (must stay 0).

**Gates**
- ☑ **RED (baseline)**: observed before any edit — all four greps printed no output (0 hits):
  `const tabs = [.*'subclass'` → 0; `renderSubclassTab|openProgressionAt|shownTab` → 0;
  `gridTemplateColumns` without `minmax` → 0; `SUBCLASS_FEATURES|\.subclasses\b|subclassDescs` in pages → 0.
- ☑ **GREEN**:
  - `npm test` → `Test Files  13 passed (13)`, `Tests  369 passed (369)`; `npx vite build` → `✓ built in 1.71s`;
    undeclared check → `no undeclared identifiers`;
  - `rg -n "gridTemplateColumns" …CharacterSheet.jsx | rg -v minmax` → no output; `rg -n "SUBCLASS_FEATURES|\.subclasses\b|subclassDescs" client/src/pages` → no output;
  - `rg -n "activeTab"` → only the state line (`:335`) and the `shownTab` line (`:1204`), so every render check uses `shownTab`;
  - browser (`scratchpad/uisc3.mjs`, isolated 5174/9333) → `23/23 passed`:
    ```
    PASS  A1: "Choose subclass" badge → Subclass tab active, ond-tab = subclass  → {"hasBadge":true,"act":"Subclass","stored":"subclass"}
    PASS  A2: lists the three options; Battle Master pick → badge gone, header "Fighter · Battle Master"
    PASS  A3: Gained has "Combat Superiority & Student of War" (Lv 3); Upcoming has "Know Your Enemy" (Lv 7)
    PASS  A4: "Lv 3 · Choose 3 Maneuvers — Not chosen" → Progression active, row 3 expanded, maneuvers options visible  → {…"act2":"progression","idRow":true,"row3":"3\nMartial Archetype … Choose 3 Maneuvers\nSelec…"}
    PASS  A5: levelChoices['3'].subclass === 'Battle Master'  → {"3":{"subclass":"Battle Master"}}
    PASS  B-cancel: confirm false → nothing changes  → {"hitNo":true,"sub":"Wild Magic","max":30,"confNo":["Switch Sorcerer from Wild Magic to Draconic Bloodline? Its features, spells and choices change; picks made for the old subclass stay on the Progression tab."]}
    PASS  B-tick: clicking the ticked option asks nothing  → {"confTick":0}
    PASS  B: confirm true → maxHp 35, currentHp 35, toast "Max HP +5 (Draconic Resilience)"  → {"sub":"Draconic Bloodline","max":35,"cur":35,"t":"SUBCLASS HP\nMax HP +5 (Draconic Resilience). If you switched away …"}
    PASS  B: confirm text has no Champion clause
    PASS  B: Draconic resilience note shown
    PASS  C: label "Knowledge Domain (2014 rules)" + "Kept from the 2014 rules" note
    PASS  C: Always prepared = Command, Identify, Augury, Suggestion, Nondetection, Speak with Dead
    PASS  D: two cards
    PASS  D: Fighter card "Lv 10 · Additional Fighting Style ✓ Defense"
    PASS  D: Wizard card "Unlocks at Wizard level 2 (1 more level)"
    PASS  D: clicking a locked Wizard option changes nothing
    PASS  D: Champion confirm text ends with the Champion clause; cancel changes nothing  → ["Switch Fighter from Champion to Battle Master? … on the Progression tab (a Champion's extra fighting style is removed)."]
    PASS  E: ond-tab 'subclass' → Subclass tab active  → "Subclass"
    PASS  E: ond-tab 'bogus' → Actions tab active (gold) with content  → {"a2":"actions","actionsBtnStyle":{"w":"700","c":"var(--gold)"},"panel":578}
    PASS  F (2 columns): tabs inside the bar, root not scrolling, no descendant past the root  → {"tabsOut":[],"sw":506,"cw":506,"desc":[],"barW":506,"rootW":506,"rows":2}
    PASS  F (3 columns): tabs inside the bar, root not scrolling, no descendant past the root  → {"tabsOut":[],"sw":245,"cw":245,"desc":[],"barW":245,"rootW":245,"rows":5}
    PASS  no page exceptions  → []
    PASS  cleanup: no test keys left  → []
    ```
  - F screenshots (`scratchpad/sc3-F-2col.png`, `sc3-F-3col.png`, with the "Change subclass" list open) checked by eye:
    at 3 columns the tab bar wraps onto several rows and the cards reflow inside the 245px column; nothing is clipped at either width.
  - First run was 18/23: the B/D change-flow checks never reached `confirm` because the harness's `__clickLeaf` picked the
    wrapper `<div>` of "Change subclass" (same text, earlier in the DOM) instead of the `<button>`. Harness fixed to click
    the button / `.cc-skill` row directly; no app change.

**Verify:** `cd client && npm test` + `npx vite build`, then in the isolated browser harness. Delete each seed afterwards.
- **A. 2014 Fighter 3, no subclass** (`local-uitest-sc3a`):
  1. The header shows the "Choose subclass" badge. Click it: "Subclass" is active, and
     `localStorage['ond-tab-local-uitest-sc3a'] === 'subclass'`.
  2. The tab lists Champion / Battle Master / Eldritch Knight. Click Battle Master. The badge disappears, and the header
     shows "Fighter · Battle Master".
  3. "Gained" shows "Combat Superiority & Student of War" (Lv 3). "Upcoming" includes "Know Your Enemy" (Lv 7).
  4. "Subclass choices" shows "Lv 3 · Choose 3 Maneuvers — Not chosen". Click "Choose in Progression →". Expect:
     - the Progression tab is active;
     - row 3 is expanded;
     - the maneuvers card's option list is visible (expand key `maneuvers-lvl3-1`: index **1**).
  5. localStorage `levelChoices['3'].subclass === 'Battle Master'`.
- **B. 2014 Sorcerer 5 `'Wild Magic'`, `maxHp 30` / `currentHp 30`:**
  - With confirm stubbed to true: "Change subclass" → "Draconic Bloodline". Expect `maxHp 35`, `currentHp 35`,
    and a toast containing "Max HP +5 (Draconic Resilience)". The captured confirm text does **not** contain "Champion".
  - With confirm stubbed to false: nothing changes in localStorage.
- **C. 2024 Cleric 5 `'Knowledge Domain'`:**
  - the label reads "Knowledge Domain (2014 rules)", with the "Kept from the 2014 rules" note;
  - "Always prepared" lists Command, Identify, Augury, Suggestion, Nondetection, Speak with Dead.
- **D. Multiclass 2014 `[Fighter 10 Champion, Wizard 1]`**, with
  `features ['Fighting Style (Fighter): Archery', 'Fighting Style (Champion): Defense']` and
  `levelChoices { 'Fighter:10': { 'fighting-style': 'Defense' } }`:
  - There are two cards.
  - The Fighter card shows "Lv 10 · Additional Fighting Style ✓ Defense".
  - The Wizard card shows "Unlocks at Wizard level 2 (1 more level)". Clicking an option name changes nothing in localStorage.
  - Champion-clause check (confirm stubbed false, text captured): on the Fighter card, "Change subclass" → "Battle Master".
    The captured text ends with "(a Champion's extra fighting style is removed)." and nothing changes.
- **E. Tab persistence:**
  - Seed `ond-tab-<id> = 'subclass'` and reload: the Subclass tab is active.
  - Seed `'bogus'` on a 2014 Fighter: the Actions tab renders, and the "actions" tab button has the active (gold) style.
- **F. Overflow.** Case D, Subclass tab open, 900px-wide viewport. Run it with the default 2 columns and again with
  `ond-columns-<id> = '3'`. Measure against the containers, **not** the document (`st.sheet` has `overflowX: 'hidden'`, `:1191`):
  - every tab button has `rect.right <= tabBar.getBoundingClientRect().right + 1`;
  - the Subclass tab root has `scrollWidth <= clientWidth`;
  - no descendant of the tab root has `rect.right > root.getBoundingClientRect().right + 1`.

  Take a screenshot of each column setting and confirm by eye.

**Log:**

**Changed** (`client/src/pages/CharacterSheet.jsx`):
- `:1066-1077` — `subclassPanels = buildSubclassPanel(char)` (plain call after the early returns), `selectTab(t)`, `openProgressionAt(cls, level, type, index)`.
- `:1203-1204` — `tabs` gains `'subclass'` between features and progression; `shownTab` validates the stored tab.
- tab bar (`tabs-section`) — `onClick={() => selectTab(t)}`, highlight and every render check on `shownTab`, label `Subclass`, `renderSubclassTab()` added.
- `:2915` — new plain `renderSubclassTab()` (with local plain render helpers `optionRows` / `featureBox`, called as functions, not components):
  header, Locked, Needs pick, No options, Chosen (desc, legacy/custom/Draconic notes, Change subclass toggle in
  `expandedChoices['subclass-tab-<Class>']` with the confirm), Gained / Upcoming, Subclass spells (always prepared /
  added to list / later / needsLand link), Subclass choices with "Choose in Progression →".
- `:3622` — Progression class-info card: "Subclass tab →" button.
- header — class badges open the tab (`cursor: pointer`, `title`); "Choose subclass" badge while any panel `needsPick`.

**Notes:**
- The "Subclass tab →" button on the Progression class-info card is shown for every class section, including one with no
  subclass yet (the plan places it "next to Subclass: …", which only renders when a subclass exists). Minor placement choice.
- The Change toggle reads "Cancel change" while open (plan says only "a small Change subclass toggle button").
- The "Change subclass" toggle is hidden when the class has no built-in options (homebrew class name with a custom subclass).

---

## Increment 4: Subclass section in the character editor
**Status:** done
**Started:** 20:32  **Finished:** 20:44

**What:**
- Key editor sections by name.
- Insert a "Subclass" section right after Basic Info, with a select per class entry.
- Replace Basic Info's subclass select with a read-only summary and an "Edit in Subclass section →" button.

**Where:** `client/src/pages/CharacterEdit.jsx`. All references verified:
- imports `:13-15`
- `SECTIONS` `:113`
- `section` state `:125`
- nav `:606-611`, which today uses `i === section` / `setSection(i)`
- panel gates at `:617` 0, `:908` 1, `:1089` 2, `:1148` 3, `:1218` 4, `:1407` 5, `:1748` 6, `:1887` 7, `:1921` 8, `:1933` 9, `:1950` 10
- Basic Info subclass block `:747-792`
- load snapshot `const [char, setChar]` at `:126`

**Details (binding, from the plan):**
- `SECTIONS` inserts `'Subclass'` after `'Basic Info'`. `useState('Basic Info')`. The nav uses `s === section` / `setSection(s)`.
- Gates are keyed by the **old** mapping:
  0 Basic Info, 1 Ability Scores, 2 Skills, 3 Combat, 4 Equipment, 5 Spells, 6 Features & Feats, 7 Details,
  8 Notes, 9 Settings, 10 Stat Breakdown.
- **Subclass section:**
  - `panels = buildSubclassPanel({ ...char, ...form })`.
  - One select per panel:
    - `value = p.subclass`;
    - options `subclassSelectOptions(p.class, p.subclass, form.ruleset || '2014')`, plus "— None —";
    - `disabled = !p.unlocked && !p.subclass`;
    - `onChange` → `setForm(prev => ({ ...prev, ...withClassSubclass(prev, p.index, e.target.value) }))`.
  - The notes move over from Basic Info: locked / legacy / custom / Draconic reminder.
  - Read-only lines: desc, features, "Always prepared", and the choices list with its footnote.
- **Warning (fixed spec):**
  - `before = buildSubclassPanel(char).find(b => b.class === p.class)`: the **load snapshot**, matched by **class name**.
  - Show "Choices made for <before.subclass> stay saved." when
    `before?.subclass && before.subclass !== p.subclass && before.choices.some(c => c.selected.length)`.
  - When `before.subclass === 'Champion'`, append " The Champion's extra fighting style is removed when the sheet next opens."
- No Draconic HP is applied in the editor.
- Before removing the `subclassEdition` / `SUBCLASS_HP_PER_LEVEL` imports, run `rg`. Today `SUBCLASS_HP_PER_LEVEL` sits
  in the `:9` import block, and both are still used by the moved notes if you keep them inline.

**Test spec**
- **Test:** n/a. This is editor JSX and section-gate re-keying, with no component-test setup. The pure parts are pinned
  in Increment 1:
  - `withClassSubclass`: single / index 0 / index 1 / "None" / missing index;
  - the panel data the selects and notes read;
  - the snapshot data the warning condition reads (Champion `choices.some(selected)` → true; Evocation → `[]`).
- **Baseline (observed on today's code before editing):**
  - `rg -n "section === [0-9]" client/src/pages/CharacterEdit.jsx` → **11 hits**;
  - `rg -n "section === '" client/src/pages/CharacterEdit.jsx` → **0 hits**;
  - `rg -n "setSection\(i\)" client/src/pages/CharacterEdit.jsx` → **1 hit**.

**Gates**
- ☑ **RED (baseline)**: observed before any edit —
  `rg -n "section === [0-9]"` → 11 hits (`617` 0, `908` 1, `1089` 2, `1148` 3, `1218` 4, `1407` 5, `1748` 6, `1887` 7, `1921` 8, `1933` 9, `1950` 10);
  `rg -n "section === '"` → no output (0); `rg -n "setSection\(i\)"` → 1 hit (`609`, the nav).
- ☑ **GREEN**:
  - `npm test` → `Test Files  13 passed (13)`, `Tests  369 passed (369)`; `npx vite build` → `✓ built in 1.71s`;
    undeclared check → `no undeclared identifiers`;
  - `rg -n "section === [0-9]"` → no output;
  - `rg -n "section === '" client/src/pages/CharacterEdit.jsx | wc -l` → `12` (Basic Info `619`, Subclass `874`, Ability Scores `947`,
    Skills `1128`, Combat `1187`, Equipment `1257`, Spells `1446`, Features & Feats `1787`, Details `1926`, Notes `1960`,
    Settings `1972`, Stat Breakdown `1989`). A first count was 13 because the new `SECTIONS` comment quoted
    `section === 'Spells'`; the comment was reworded;
  - `rg -n "setSection\([0-9]"` → no output;
  - browser (`scratchpad/uisc4.mjs`, isolated 5174/9333) → `14/14 passed`:
    ```
    PASS  1: sidebar second item is "Subclass"  → ["Basic Info","Subclass","Ability Scores","Skills","Combat","Equipment","Spells","Features & Feats","Details","Notes","Settings","Stat Breakdown"]
    PASS  2: every sidebar item opens its own panel, in order  → ["Basic Info","Subclass","Ability Scores","Skill Proficiencies","Combat Stats","Equipment","Spells","Features & Feats","Character Details","Notes","Settings","Stat Breakdown"]
    PASS  3: two selects; Fighter → Eldritch Knight, Wizard → School of Evocation saved into classes + subclass  → {"n":2,"classes":[{"class":"Fighter","subclass":"Eldritch Knight","level":5},{"class":"Wizard","subclass":"School of Evocation","level":3}],"subclass":"Eldritch Knight"}
    PASS  4: Basic Info summary line, and its button opens the Subclass section  → {"hasLine":true,"h":"Subclass"}
    PASS  6b counter: Wizard Evocation → Abjuration shows no "stay saved" warning  → "School of Abjuration"
    PASS  7: sheet Subclass tab shows both subclasses
    PASS  7: Progression cards tick "✓ Eldritch Knight" / "✓ School of Evocation"  → {"f":"Choose a Subclass✓ Eldritch Knight","w":"Choose a Subclass✓ School of Evocation"}
    PASS  5: Fighter 2 select disabled with "Fighter chooses a subclass at level 3."  → {"d":true}
    PASS  6: "Knowledge Domain (2014 rules)" selected with the "From the 2014 rules" note  → {"v":"Knowledge Domain","label":"Knowledge Domain (2014 rules)"}
    PASS  6b: → Battle Master warns "Choices made for Champion stay saved." + the Champion clause  → "Choices made for Champion stay saved. The Champion's extra fighting style is removed when the sheet next opens."
    PASS  6b: back to Champion → warning gone  → null
    PASS  6b: Champion shows "Lv 10 · Additional Fighting Style — ✓ Defense"  → "Lv 10 · Additional Fighting Style — ✓ Defense"
    PASS  no page exceptions  → []
    PASS  cleanup: no test keys left  → []
    ```
    (Step 7 has no `levelChoices` mirror for either class — the editor never writes one — so the ticks come from the Increment 2 live-subclass fix.)

**Verify:** `cd client && npm test` + `npx vite build`, then in the isolated browser harness. Open
`http://localhost:5174/characters/local-uitest-ed1/edit`, seeded as 2014 multiclass
`classes: [{ class: 'Fighter', subclass: '', level: 5 }, { class: 'Wizard', subclass: '', level: 3 }]`,
`class: 'Fighter'`, `level: 8`:
1. The sidebar's second item is "Subclass".
2. Click every item in turn. The panel headings read, in order:
   Basic Info / Subclass / Ability Scores / Skill Proficiencies / Combat Stats / Equipment / Spells /
   Features & Feats / Character Details / Notes / Settings / Stat Breakdown.
3. The Subclass section shows two selects. Set Fighter → Eldritch Knight and Wizard → School of Evocation, then Save. localStorage has:
   - `classes[0].subclass === 'Eldritch Knight'`;
   - `classes[1].subclass === 'School of Evocation'`;
   - `subclass === 'Eldritch Knight'`.
4. Basic Info shows "Fighter (Eldritch Knight) 5 / Wizard (School of Evocation) 3". Its button switches to the Subclass section.
5. 2014 Fighter 2: the select is disabled, with "Fighter chooses a subclass at level 3."
6. 2024 Cleric 5 "Knowledge Domain": "Knowledge Domain (2014 rules)" is selected, with the "From the 2014 rules" note.
6b. **Warning (fixed spec).** 2014 Fighter 10 Champion,
    `features: ['Fighting Style: Archery', 'Fighting Style (Champion): Defense']`,
    `levelChoices: { 10: { 'fighting-style': 'Defense' } }`:
    - Switch to Battle Master without saving. The warning reads "Choices made for Champion stay saved." plus
      "The Champion's extra fighting style is removed when the sheet next opens."
    - Switch back to Champion: the warning is gone.
    - Counter-check on the multiclass seed from step 3, after the save: switch Wizard from School of Evocation to
      another school. **No** warning appears, because the old subclass has no tied choices.
7. Open the sheet for the saved multiclass character. The Subclass tab shows both subclasses, and the Progression subclass
   cards tick them (the Increment 2 live-subclass fix).

Delete the seeds and their `ond-*-<id>` keys.

**Log:**

**Changed** (`client/src/pages/CharacterEdit.jsx`):
- imports — added `import { buildSubclassPanel, withClassSubclass } from '../utils/subclassPanel'`; removed `SUBCLASS_HP_PER_LEVEL`
  (dndConstants), `getSubclassLevel` (classData) and `subclassEdition` (subclassData), which `rg` showed were no longer used
  after the Basic Info select moved.
- `:114-115` — `SECTIONS` gains `'Subclass'` after `'Basic Info'`; `:127` `useState('Basic Info')`; nav uses `s === section` / `setSection(s)`.
- all 11 old gates re-keyed by name with the old mapping.
- Basic Info — the subclass select block is replaced by a read-only line (`formatClasses(form, { withSubclass: true })` for
  multiclass, else `form.subclass || '— none —'`) and an "Edit in Subclass section →" button; the grid cell stays, so
  Background keeps its place.
- `:874` — new Subclass section (IIFE, no nested component): per class entry a select over `subclassSelectOptions` + "— None —",
  disabled when locked, `onChange` → `withClassSubclass(prev, p.index, v)`; locked / legacy / custom / Draconic notes; the
  old-subclass warning from `buildSubclassPanel(char)` matched by class name; desc, features (gained / upcoming dimmed),
  "Always prepared", and the choices list with its footnote.

**Notes:**
- Also removed `getSubclassLevel` from the import (plan named only `subclassEdition` / `SUBCLASS_HP_PER_LEVEL`); it was unused too.
- In the choices list an unavailable choice reads "At level N" (dimmed) instead of "Not chosen", matching the sheet tab.
- Added a "Choose a class in Basic Info first." line for a character with no class (zero panels).

---

## Increment 5: Docs & changelog
**Status:** done
**Started:** 20:45  **Finished:** 20:53

**What:** Add the CHANGELOG entry and the Docs updates, exactly as in the plan's "Docs & changelog" section. There is **no version bump**.
**Where** (all references verified):
- `CHANGELOG.md:29` (`## vX.X.X — Unreleased`, with `## v1.9.1` at `:31`): Added ×2, Changed ×1, Fixed ×1.
  The Fixed entry does **not** mention the Level Up window.
- `Docs/client-pages.md`:
  - sheet Tabs list `:48-55`: add Subclass, and note in Progression that the card uses the shared handler and the live subclass;
  - editor sections `:84-99`: Subclass section, Basic Info summary, name-keyed sections;
  - line counts `:39` (`~3593`) and `:84` (`~1603`): set them to the new `wc -l`.
- `Docs/client-context-hooks-utils.md`:
  - a new `### subclassPanel.js` entry after `subclassData.js` (`:352-365`);
  - the `circleLand` export under `spellAccess.js` (`:209`).
- `Docs/known-patterns-and-gotchas.md`:
  - "Subclass data is ruleset-keyed" (`:82-114`): the rule that sheet picks go through
    `subclassPickPatch` / `applySubclassPick`, with Level Up as the exception;
  - the rule that the live subclass beats the `levelChoices[*].subclass` mirror;
  - a new entry on name-keyed editor sections;
  - the localStorage keys list (`ond-tab-{charId}` at `:401`): `'subclass'` is a value, and unknown values fall back to `'actions'`.

**Test spec:** n/a. This increment is documentation only.

**Gates**
- ☑ **GREEN**: the CHANGELOG entries are present under the correct headings in the Unreleased block, and every named doc is updated.
  - `rg -n "Subclass tab|subclassPanel" CHANGELOG.md Docs/client-pages.md Docs/client-context-hooks-utils.md Docs/known-patterns-and-gotchas.md`
    → hits in all four: `CHANGELOG.md:32`, `Docs/client-pages.md:53`/`:56`, `Docs/client-context-hooks-utils.md:213`/`:369-371`,
    `Docs/known-patterns-and-gotchas.md:115-116`;
  - `rg -n "^## v" CHANGELOG.md` → `29:## vX.X.X — Unreleased`, `41:## v1.9.1 — 2026-09-27` (still the first versioned heading);
  - `git diff --stat client/src/version.js` → no output.

**Verify:**
- `rg -n "Subclass tab|subclassPanel" CHANGELOG.md Docs/client-pages.md Docs/client-context-hooks-utils.md Docs/known-patterns-and-gotchas.md` hits all four files.
- `rg -n "^## v1.9.1" CHANGELOG.md` is still the first versioned heading after `## vX.X.X — Unreleased`.
- `git diff --stat client/src/version.js` is empty.

**Log:**

**Changed:**
- `CHANGELOG.md:29-40` — Unreleased: Added ×2 (Subclass tab, editor Subclass section), Changed ×1 (Basic Info summary),
  Fixed ×1 (Progression shows the live subclass), text verbatim from the plan.
- `Docs/client-pages.md` — sheet Tabs list gains **Subclass**; Progression notes the shared `applySubclassPick` handler, the
  live-subclass tick, the land fallback, the "Subclass tab →" link and the `prog-<kp>lvl-N` ids; editor intro notes name-keyed
  sections; Basic Info is now the summary + button; new **Subclass** section entry; data-flow line updated (subclass edits
  go through `withClassSubclass`, not only `classes[0]`); line counts `~4745` / `~2252`.
- `Docs/client-context-hooks-utils.md` — `circleLand` export under spellAccess.js; new `### subclassPanel.js` entry after subclassData.js.
- `Docs/known-patterns-and-gotchas.md` — two rules under "Subclass data is ruleset-keyed" (sheet picks go through
  `subclassPickPatch` / `applySubclassPick`, Level Up is the exception; the live subclass beats the `levelChoices` mirror);
  new section "Editor sections are keyed by name, never by index"; `ond-tab-{charId}` entry lists `subclass` and the fallback.

**Notes:** The old line counts in client-pages.md (`~3593` / `~1603`) were already stale before this plan.

---

## Final gate (20:56)

- All 5 increments `done`, every gate ticked (RED/baseline + GREEN; Increment 5 GREEN only).
- `cd client && npm test` → `Test Files  13 passed (13)`, `Tests  369 passed (369)` (321 before + 48 new).
- `cd client && npx vite build` → `✓ built in 1.77s`.
- Undeclared check over pages/components/context/utils/hooks/data/App/main → `no undeclared identifiers`.
- Plan `## Verification` (browser, isolated 5174/9333, re-run against the final tree): `uisc2.mjs` 10/10, `uisc3.mjs` 23/23,
  `uisc4.mjs` 14/14. Every `local-uitest-*` seed and its `ond-char/tab/layout/columns/sidebar` keys removed; Vite and headless Brave
  stopped; throwaway profile deleted. Ports 5173 / 3001 (play copy) never touched.
- CHANGELOG Unreleased entry and the four named Docs files updated; `client/src/version.js` unchanged. Nothing committed.

## Concerns

None of these block execution.

1. **Increments 2–4 have no unit tests (by design).** All of their logic that can be asserted is already in Increment 1.
   Two small pieces of page logic stay untested and are covered only in the browser. Both could be extracted later if wanted:
   - the deep-link key strings in `openProgressionAt` (`${type}-${kp}lvl${level}-${index}` / `${kp}lvl-${level}`),
     which must stay in step with `CharacterSheet.jsx:3076/3430/3490`;
   - the editor warning condition (old snapshot by class name, plus the Champion clause).

   A pure `subclassChangeWarning(beforePanels, cls, newSubclass)` in `subclassPanel.js` would make the warning unit-testable.
   It is not in the plan, so it is **not** specified as an increment. Its data inputs are pinned in Increment 1.
2. **Editor warning after Save.** `setChar(merged)` (`CharacterEdit.jsx:538/544`) refreshes the "load snapshot" on save.
   After a save, the warning compares against the **saved** subclass, not the one loaded at page open. This is
   acceptable, since the sheet's `dropChampionStyle` still runs on the next open, but the executor should know it.
   Step 6b tests before saving, so it is unaffected.
3. **Edge-case disagreement on land.** The tab reads `levelChoices[exactKey]['land-terrain'] ?? circleLand(char)`, and
   `circleLand` prefers the feature. The Progression card borrows any key's land pick first. The two can only disagree
   for a character with a `Circle Land: X` feature **and** a different land stored under a non-matching key. That is
   pathological; it is noted, not specced.
4. **Minor plan inaccuracy.** "Current state" says the editor save merges `{ ...latest, ...form }` (`:513`); the code is
   `{ ...latest, ...body, updatedAt }`. The conclusion ("sheet picks survive") still holds. Not load-bearing.
5. **Cleanup list.** The plan's cleanup names `ond-tab-` / `ond-layout-` keys, but case F also writes `ond-columns-<id>`.
   The harness section above extends cleanup to `ond-columns-` and `ond-sidebar-`.
