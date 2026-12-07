# Execution: Monster Database (SRD 5.1 + SRD 5.2) with Initiative Tracker Integration, plus a local-only Monster Manual 2014 import

**Plan:** `Docs/plans/2026-12-07-monster-database.md`
**Prepared:** 2026-12-07
**Overall status:** complete
**Test command (client):** `cd client && npm test`
**Test command (server / scripts):** `node --test server/initiative.test.js server/campaignServer/routes.test.js server/localMonsters.test.js scripts/monsters/convert-srd-monsters.test.mjs scripts/monsters/mm-parser.test.mjs` (from the repo root; list only the files that exist so far)
**Build command:** `cd client && npx vite build`

> The plan passed review as APPROVED WITH FIXES, and the fixes are already in the plan text. Each one
> is pinned in the increment it belongs to:
>
> | Fix | Where it is pinned |
> |-----|--------------------|
> | Swap the `'monster'` placeholder in the existing homebrew tests **first**, before adding the type; assertions unchanged | Inc 3 (PRE gate) |
> | 2014 XP corrections (4 records changed to `XP_BY_CR[cr]`); 2024 Archmage keeps 8,000 | Inc 2 (converter + data tests) |
> | `canShareMonster`; `formToMonster(form, base)` carries `origin` over | Inc 1, Inc 5 |
> | OCR rule 3 applies to numeric-shaped tokens only; label words are never touched | Inc 8 (parser tests) |
> | `loadLocalMonsters` with an injectable `fetchImpl`, plus vitest cases | Inc 8 (vitest) |
> | `scripts/monsters/check-no-local-mm.mjs` leak check | Inc 8 (LEAK gate) |

## Standing rules (apply to every increment)

- **Monster Manual text never leaves `server/data/local-monsters/`.** Never quote it in `Docs/**`
  (this file and every **Log** entry included), `CHANGELOG.md`, commit messages, `Discord.md`, test
  fixtures or code comments. Refer to MM entries by page, name and counts only. Parser fixtures are
  synthetic. Intermediate output (bbox XHTML, debug dumps) goes to `os.tmpdir()` or
  `server/data/local-monsters/`, never elsewhere in the repo.
- **Never touch the user's real data:** browser localStorage on :5173/:3001, `server/data/characters/`,
  `server/data/homebrew-inbox/*.json` (except the temporary test file in Inc 5, deleted afterwards),
  `server/data/campaign-*`, `.env` files. Unit tests use stubbed `localStorage` and temp dirs
  (`fs.mkdtempSync(path.join(os.tmpdir(), 'ond-…'))`).
- **UI checks** run on an isolated port (`npx vite --port 5174 --strictPort`). Campaign E2E: app servers on
  :3012/:3013 with scratch `OND_CAMPAIGN_*` paths and the campaign server on :3015.
- **`client/src/utils/monsters.js` stays import-free.** `homebrew.js` imports it as `./monsters.js` (with the
  extension). Gate: `rg -n "^import" client/src/utils/monsters.js` comes back empty after every increment
  that touches it.
- Critical bugs #1–#3: module-scope components, `NumInput` for every number (`Number.isNaN`, never a
  falsy fallback), hooks before any early return.

## Progress

| # | Increment | Status | Red | Green |
|---|-----------|--------|-----|-------|
| 1 | Monster schema module (pure, import-free) | done | ☑ | ☑ |
| 2 | SRD conversion script, generated data and lazy loader | done | ☑ | ☑ |
| 3 | Homebrew type `'monster'` in the shared store | done | ☑ | ☑ |
| 4 | Monsters page (browse, stat block, edition switch, attribution) and navigation | done | ☑ | ☑ |
| 5 | Homebrew monsters: create, edit, customize, duplicate, delete, share, import, inbox | done | ☑ | ☑ |
| 6 | Server: npc combatants carry HP, max HP, AC and a monster reference | done | ☑ | ☑ |
| 7 | Initiative tracker: add monsters from the database; DM sees AC/HP and the stat block | done | ☑ | ☑ |
| 8 | Local-only import of the user's own 2014 Monster Manual PDF | done | ☑ | ☑ |
| 9 | Docs, attribution in README, CHANGELOG | done | n/a | ☑ |

---

## Increment 1: Monster schema module (pure, import-free)
**Status:** done
**Started:** 09:26

**What:** Add `client/src/utils/monsters.js`. It holds the single monster record shape for SRD, homebrew and local data: normaliser, validator, CR/XP tables, initiative modifier, usage labels, filters, attribution strings and the edition preference. No UI uses it yet.

**Where:** `client/src/utils/monsters.js` (new), `client/src/utils/monsters.test.js` (new).

**Details:**
- **No `import` statements.** Use a local `abilityMod = (s) => Math.floor((Number(s) - 10) / 2)`. Do not import `modVal`, because `dndHelpers.js:1-3` has extensionless imports that plain Node cannot resolve.
- **Record shape:** as in the plan (`key, name, edition, source, size, creatureType, subtype, alignment, ac, acNote, hp, hpFormula, speed{walk,fly,swim,climb,burrow,hover}, abilities{str..cha}, initiative, saves, skills, vulnerabilities, resistances, immunities, conditionImmunities, senses{…}, passivePerception, languages, cr, xp, xpInLair, pb, traits, actions, bonusActions, reactions, legendaryActions, legendaryUses, description, gear, forms`). There are also optional `page`, `parseWarnings`, `duplicateOfSrd` and `origin` fields. The creature type is **`creatureType`**, never `type`.
- **Feature shape:** `{ name, desc, attackBonus?, damage?: [{ dice, type }], dc?: { ability, value, success }, usage?: { kind:'recharge', min } | { kind:'perDay', times } | { kind:'rest', rests:[…] } }`.
- **Exports:**
  - CR and XP: `CR_VALUES`, `crLabel`, `parseCr`, `XP_BY_CR` (the full table in the plan), `xpMatchesCr`.
  - `hpAverage`, `initiativeModifier`, `usageLabel`.
  - `normalizeMonster`. A missing or unknown `edition` becomes `''`. It never throws, and returns `null` without a non-empty name.
  - `validateMonster` → `{ ok, errors, warnings }`, `canShareMonster`.
  - `filterMonsters` (literal `includes`), `sortMonsters` (returns a new array).
  - `SRD_ATTRIBUTION`, `MONSTER_CHANGES_NOTE`.
  - `getMonsterEditionPref` / `setMonsterEditionPref`: key `ond-monster-edition`, default `'2014'`, each in a try/catch.

**Test spec**
- **File:** `client/src/utils/monsters.test.js`
- **Asserts:**
  - **CR tables**
    - `CR_VALUES.length` → `34`; `CR_VALUES[0]` → `0`; `CR_VALUES[1]` → `0.125`; `CR_VALUES.at(-1)` → `30`.
    - `crLabel(0)` → `'0'`, `crLabel(0.125)` → `'1/8'`, `crLabel(0.25)` → `'1/4'`, `crLabel(0.5)` → `'1/2'`, `crLabel(1)` → `'1'`, `crLabel(30)` → `'30'`.
    - `parseCr('1/8')` → `0.125`, `parseCr('1/2')` → `0.5`, `parseCr('17')` → `17`; `CR_VALUES.includes(parseCr('7/3'))` → `false`.
    - `XP_BY_CR` at the boundaries: `[0.125]` → `25`, `[0.25]` → `50`, `[1]` → `200`, `[5]` → `1800`, `[11]` → `7200`, `[12]` → `8400`, `[17]` → `18000`, `[20]` → `25000`, `[30]` → `155000`.
    - `xpMatchesCr(0.25, 50)` → `true`; `xpMatchesCr(0.25, 25)` → `false`; `xpMatchesCr(0, 0)` → `true`; `xpMatchesCr(0, 10)` → `true`; `xpMatchesCr(0, 25)` → `false`; `xpMatchesCr(12, 8000)` → `false`.
  - **HP average**
    - `hpAverage('2d6')` → `7`; `hpAverage('7d10+21')` → `59`; `hpAverage('19d12 + 133')` → `256`; `hpAverage('d8')` → `4`; `hpAverage('3d6-1')` → `9`.
    - `hpAverage('abc')` → `null`; `hpAverage('')` → `null`.
  - **Initiative**
    - `initiativeModifier({ abilities: { dex: 14 }, initiative: null })` → `2`.
    - The same with `initiative: 12` → `12`, and with `initiative: 0` → `0` (0 is a real value, not "missing").
    - DEX 8 → `-1` (Ogre), DEX 9 → `-1` (floor), DEX 10 → `0`, DEX 11 → `0`, DEX 1 → `-5`, DEX 30 → `10`.
  - **Usage labels**
    - `usageLabel({ kind: 'recharge', min: 5 })` → `'Recharge 5–6'` (en dash); `{ kind: 'recharge', min: 6 }` → `'Recharge 6'`.
    - `{ kind: 'perDay', times: 3 }` → `'3/Day'`.
    - `{ kind: 'rest', rests: ['short', 'long'] }` → `'Recharges after a Short or Long Rest'`.
  - **`normalizeMonster`**
    - `normalizeMonster(null)`, `normalizeMonster('x')`, `normalizeMonster({})` and `normalizeMonster({ name: '   ' })` → `null`, and none of them throws.
    - `normalizeMonster({ name: 'X' }).edition` → `''`; `{ name: 'X', edition: '1999' }` → `''`; `{ name: 'X', edition: '2024' }` → `'2024'`.
    - `normalizeMonster({ name: 'X', hp: 0 }).hp` → `0` and `{ name: 'X', ac: '15' }` → `ac` `15` (`Number.isNaN` coercion, no falsy fallback).
    - `normalizeMonster({ name: 'X', actions: 'junk' }).actions` → `[]`; `.traits`, `.reactions`, `.legendaryActions`, `.forms` → `[]`; `.abilities` and `.speed` are objects.
    - String features become objects: `normalizeMonster({ name: 'X', actions: ['Bite'] }).actions` → `[{ name: 'Bite', desc: '' }]`. The mapping "string = name" is the incrementer's recommendation, since the plan only says "`{ name, desc }`"; pin whichever mapping is implemented.
    - The optional fields survive: `{ name: 'X', page: 12, parseWarnings: ['w'], duplicateOfSrd: 'goblin', origin: 'mm2014-local' }` keeps all four.
  - **`validateMonster`**
    - Start from a valid Goblin-shaped fixture → `ok: true`.
    - Then each of these is `ok: false` with an error: `ac: 0`, `ac: 31`, `hp: ''`, `hp: 0`, `hp: 10000`, `abilities.str: 0`, `abilities.dex: 31`, `cr: 0.3`, `hpFormula: 'abc'`, `initiative: 31`, `initiative: -11`, `initiative: 1.5`, and `actions: [{ name: '', desc: 'x' }]`.
    - Each of these is `ok: true`: `ac: 1`, `ac: 30`, `hp: 1`, `hp: 9999`, `initiative: -10`, `initiative: null`, `hpFormula: ''`, `hpFormula: 'd8'`.
    - Warnings only (still `ok: true`): `cr: 0.25, xp: 25` (CR/XP mismatch), `hp: 8, hpFormula: '2d6'` (average mismatch), `actions: []`.
  - **`canShareMonster`:** `canShareMonster({ origin: 'mm2014-local' })` → `false`; `canShareMonster({})` → `true`; `canShareMonster({ origin: 'something-else' })` → `true`.
  - **`filterMonsters`**
    - For each of `'+'`, `'('`, `'.'`, `'['`, `'\\'`, `filterMonsters(list, { search })` does not throw.
    - `'.'` returns only names that contain a dot.
    - `{ search: 'GOB' }` finds "Goblin" (case-insensitive).
    - `{ crMin: 1, crMax: 5 }` keeps CR 1 and CR 5 (inclusive), and drops CR 0.5 and CR 6.
    - `{ size: 'Small' }` matches the size `'Medium or Small'`.
    - `{ creatureType: 'humanoid' }` and `{ source: … }` filter as named.
  - **`sortMonsters`:** `sortMonsters(list, 'name')` is `not.toBe(list)`, and the input order is unchanged; `'cr'` sorts ascending.
  - **Attribution:** `SRD_ATTRIBUTION['2014']` and `SRD_ATTRIBUTION['2024']` equal the two statements in the plan's "Attribution" section **character for character** (including the curly quotes around “SRD 5.1” / “SRD 5.2”). `MONSTER_CHANGES_NOTE` equals the plan's quoted changes note exactly.
  - **Edition preference**
    - With no `localStorage` global: `getMonsterEditionPref()` → `'2014'`, and `setMonsterEditionPref('2024')` does not throw.
    - With a `vi.stubGlobal('localStorage', …)` stub (pattern: `homebrew.test.js:155-164`): set `'2024'`, then get → `'2024'`, stored under the key `ond-monster-edition`.
- **Must fail before implementation because:** `client/src/utils/monsters.js` does not exist, so the test file's import fails and the whole suite file is red.

**Gates**
- ☑ **RED**: `src/utils/monsters.test.js` written (30 cases); `npm test` → `FAIL src/utils/monsters.test.js` / `Error: Cannot find module './monsters.js' imported from .../monsters.test.js` / `Test Files  1 failed | 17 passed (18)`, `Tests  473 passed (473)`. Fails for the stated reason (module missing).
- ☑ **GREEN**: `npm test` → `Test Files  18 passed (18)` / `Tests  503 passed (503)`; `npx vite build` → `✓ built in 1.78s` (only the pre-existing chunk-size advisory); `rg -n "^import" client/src/utils/monsters.js` → no output (exit 1).

**Verify:** `cd client && npm test` + `npx vite build`; `rg -n "^import" client/src/utils/monsters.js` returns nothing.

**Log:**
**Finished:** 09:31

**Changed:**
- `client/src/utils/monsters.js` (new) — import-free schema module: `ABILITY_KEYS`, `MONSTER_SIZES`, `FEATURE_LISTS`, `abilityMod`, `CR_VALUES`, `crLabel`, `parseCr`, `XP_BY_CR` (CR 0 = 10), `xpMatchesCr`, `pbForCr`, `HP_FORMULA_RE`, `hpAverage`, `initiativeModifier`, `usageLabel`, `normalizeFeature`, `normalizeMonster`, `validateMonster`, `canShareMonster`, `filterMonsters`, `sortMonsters`, `SRD_ATTRIBUTION`, `MONSTER_CHANGES_NOTE`, `MONSTER_EDITION_KEY`, `get/setMonsterEditionPref`.
- `client/src/utils/monsters.test.js` (new) — 30 cases per the spec.

**Notes:**
- Concern 5: a string feature maps to `{ name: <string>, desc: '' }` (pinned by a test).
- `normalizeMonster` leaves missing `ac`/`hp`/`cr`/`xp`/`passivePerception` as `null` (no invented values); missing abilities become 10 and speeds/senses 0. `validateMonster` checks the record as given (not normalised), so `{ name: 'X' }` fails on AC/HP/abilities/CR — Increment 3 relies on this.
- `filterMonsters({ source })` accepts `'all'`, `'srd'` (any `SRD …` source), `'homebrew'`, or an exact source label.
- Extra exports beyond the plan list (`pbForCr`, `abilityMod`, `normalizeFeature`, `HP_FORMULA_RE`, `ABILITY_KEYS`, `MONSTER_SIZES`, `FEATURE_LISTS`, `MONSTER_EDITION_KEY`) are reused by later increments.

---

## Increment 2: SRD conversion script, generated data and lazy loader
**Status:** done
**Started:** 09:32

**What:** Commit the reproducible SRD converter with pinned, sha-checked sources. Generate `monsters-2014.json` (334) and `monsters-2024.json` (341) plus the license note, and add `loadMonsters(edition)`.

**Where:**
- New, in `scripts/monsters/`: `srd-sources.json`, `convert-srd-monsters.mjs` (pure), `convert-srd-monsters.test.mjs` (`node --test`), `build-srd-monsters.mjs`, `SOURCES.md`.
- `client/src/data/monsters-2014.json`, `client/src/data/monsters-2024.json`, `client/src/data/MONSTERS-LICENSE.md` (new).
- `client/src/data/localDataService.js:1-46` (add `MONSTER_EDITIONS`, `loadMonsters`) and `client/src/data/localDataService.test.js`.

**Details:**
- **Sources:** the URLs are pinned to commit hashes (never `main`), each with its sha256 and expected count (334 / 341 / 331). There is a **hard abort on a sha mismatch**, and `--from <dir>` input is still sha-checked. Downloads are only `JSON.parse`d and never committed.
- **Converter:**
  - `convertMonster(raw, { edition, initiativeByKey, baseSpellLevel })`.
  - `convertEdition(list, opts)` asserts the count and runs `validateMonster` on every record, imported from `../../client/src/utils/monsters.js`.
  - Also `acFromEntries`, `usageFrom`, `spellListText`, `serializeMonsters`.
- **AC:** the maximum over entries that are not `spell`/`condition`. The alternatives go into `acNote` (`'15 with mage armor'`, `'11 while prone'`), and `acNote` is `''` for 2024.
- **XP:** for 2014, a source XP that disagrees with the table is replaced by `XP_BY_CR[cr]` and printed. The 4 expected corrections are Brass Dragon Wyrmling 100→200, Deep Gnome 50→100, Dretch 25→50 and Riding Horse 25→50. 2024 keeps the source value (Archmage 8,000).
- **Initiative:** 2014 → `null`. 2024 → `initiativeByKey[index] ?? initiativeByKey[base]`, where forms take their base creature's value; a missing value fails the build.
- **`legendaryUses`:** 2014 → `3` when the monster has legendary actions; 2024 → `null`.
- **2024 spellcasting:** the spell list is appended to the description as `'At Will: …'` and `'2/Day Each: Fireball (level 4 version), Invisibility'`. "(level N version)" appears only when the listed level is above the spell's base level.
- **`serializeMonsters`:** `[\n` + one `JSON.stringify` per line joined by `,\n` + `\n]\n`, sorted by `name` with `localeCompare('en')`.
- **`loadMonsters(edition)`:** a cached dynamic `import()` that **returns `[...cached]`**. An unknown edition gives `[]`.

**Test spec**
- **File 1:** `scripts/monsters/convert-srd-monsters.test.mjs` (`node --test`; small inline 5e-bits-shaped fixtures written for the test. SRD content is CC-BY, so SRD-shaped fixtures are fine; **no MM text**).
- **Asserts (File 1):**
  - **Goblin fixture (2014):** `ac` → `15`, `acNote` → `'leather armor, shield'`, `hp` → `7`, `hpFormula` → `'2d6'`, `cr` → `0.25`, `xp` → `50`, `initiative` → `null`, `skills.stealth` → `6`, `creatureType` → `'humanoid'`, `subtype` → `'goblinoid'`, `speed.walk` → `30` (from `'30 ft.'`).
  - **AC entries:**
    - Azer-style entries (natural 15, armor 17) → `ac` `17`.
    - Ankheg-style (natural 14 + condition 11 prone) → `ac` `14`, with `acNote` containing `'11 while prone'`.
    - Archmage-style (dex 12 + spell 15 mage armor) → `ac` `12`, with `acNote` containing `'15 with mage armor'`.
  - **Size:** `'Medium or small'` → `'Medium or Small'`.
  - **Proficiencies:** `'Saving Throw: DEX'` +4 → `saves.dex` `4`; `'Skill: Sleight of Hand'` +5 → `skills['sleight of hand']` `5`.
  - **XP corrections (fix):**
    - 2014 Dretch-style, CR 0.25 with source XP 25 → `xp` `50`.
    - 2014 Brass-Dragon-Wyrmling-style, CR 1 with XP 100 → `200`.
    - 2014 CR 0 with XP **10** → stays `10`, and CR 0 with XP 0 → stays `0`. The correction must go through `xpMatchesCr`, not `!== XP_BY_CR[cr]`, or every 10-XP CR 0 creature would be "corrected".
    - 2024, CR 12 with XP 8000 → keeps `8000`.
  - **Initiative:**
    - 2024 red-dragon fragment with `initiativeByKey: { 'adult-red-dragon': 12 }` → `initiative` `12`.
    - `werewolf-wolf` with only `{ werewolf: 3 }` → `3`.
    - A 2024 record with no entry in `initiativeByKey` → `convertEdition` throws.
    - Any 2014 record → `null`.
  - **Usage:** recharge 5 → `{ kind: 'recharge', min: 5 }`; 3/day → `{ kind: 'perDay', times: 3 }`.
  - **Damage:** an action with a "choose" damage entry and no `damage_dice` → that entry is not in `damage[]`, and the `desc` text is unchanged.
  - **`legendaryUses`:** a 2014 fixture with `legendary_actions` → `3`; a 2014 fixture without them → `null`; a 2024 fixture with them → `null`.
  - **Spell list:** a 2024 Mage-style spellcasting fixture with `baseSpellLevel` giving Fireball 3 → the `desc` contains `'2/Day Each: Fireball (level 4 version), Invisibility'` and an `'At Will: '` line.
  - **Serialisation:** `serializeMonsters([{ name: 'b' }, { name: 'A' }])` starts with `'[\n'`, ends with `'\n]\n'`, has `'A'` on the line before `'b'`, and holds one record per line.
  - **`convertEdition` checks:** a count mismatch throws; a record that fails `validateMonster` (e.g. `ac` 0) throws.
  - **Sha check:** a sha mismatch throws. The plan names no function for it; export a pure `checkSha256(text, expected)` (or similar) from `convert-srd-monsters.mjs` so the test can reach it.
- **File 2:** `client/src/data/localDataService.test.js` (vitest, real generated data).
- **Asserts (File 2):**
  - `(await loadMonsters('2014')).length` → `334`; `(await loadMonsters('2024')).length` → `341`; `await loadMonsters('1999')` → `[]`; `MONSTER_EDITIONS` → `['2014', '2024']`.
  - **Copies:** two calls are `not.toBe` each other, and after `a.push({})` the next call still has length 334.
  - Every record in both editions gives `validateMonster(m).errors` empty, and every 2014 record has `initiative === null`.
  - **2014:**
    - Ogre → `hp 59`, `hpFormula '7d10+21'`, `ac 11`, `initiativeModifier` `-1`.
    - Goblin → `ac 15`, `acNote 'leather armor, shield'`, `xp 50`.
    - Azer → `ac 17`. Dretch → `xp 50` (the correction landed).
  - **2024:**
    - Adult Red Dragon → `ac 19`, `hp 256`, `initiative 12`, `cr 17`. Aboleth → `initiative 7`.
    - Archmage → `xp 8000`.
    - Mage → some action `desc` contains `'2/Day Each: Fireball (level 4 version), Invisibility'`.
- **Must fail before implementation because:** `convert-srd-monsters.mjs` does not exist, so File 1 fails at import. `loadMonsters`/`MONSTER_EDITIONS` are not exported by `localDataService.js` and the JSON files do not exist, so File 2 fails.

**Gates**
- ☑ **RED**: both files written (`convert-srd-monsters.test.mjs`, 15 tests; 5 new `loadMonsters` cases in `localDataService.test.js`; plus 1 `usageLabel` lair case in `monsters.test.js`). `node --test scripts/monsters/convert-srd-monsters.test.mjs` → `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../scripts/monsters/convert-srd-monsters.mjs'`, `ℹ fail 1`. `npm test` → `TypeError: loadMonsters is not a function`, `AssertionError: expected undefined to deeply equal [ '2014', '2024' ]`, `TypeError: MONSTER_EDITIONS is not iterable`; lair case `expected '3/Day' to be '3/Day, or 4/Day in Lair'`; `Test Files  2 failed | 16 passed (18)`, `Tests  6 failed | 503 passed (509)`. All fail for the stated reasons (module/exports/data missing).
- ☑ **GREEN**: `node --test scripts/monsters/convert-srd-monsters.test.mjs` → `ℹ tests 15` / `ℹ pass 15` / `ℹ fail 0`. `npm test` → `Test Files  18 passed (18)` / `Tests  509 passed (509)`. `npx vite build` → `✓ built in 1.92s`. Build CLI → the 4 corrections exactly (`Brass Dragon Wyrmling (CR 1) 100 → 200`, `Deep Gnome (Svirfneblin) (CR 1/2) 50 → 100`, `Dretch (CR 1/4) 25 → 50`, `Riding Horse (CR 1/4) 25 → 50`), one warning `warning (2024) Archmage: XP 8000 does not match CR 12 (8400 XP).`, `Wrote 334 (2014) + 341 (2024) monsters`; `--check` → `Check OK: 334 (2014) + 341 (2024) monsters match the committed files.` exit 0. `--from <dir> --check` → exit 0; with one byte appended to a source → `sha256 mismatch for open5e-srd-2024-creature.json … Refusing to use it.` exit 1. MM-name `rg` → no output (exit 1). `rg -n "^import" client/src/utils/monsters.js` → none. `node scripts/homebrew-inbox-check.mjs` → exit 0. Chunks: a scratch build (entry calling `loadMonsters`, output in the scratchpad) → `monsters-2024-….js 542.15 kB`, `monsters-2014-….js 602.11 kB`, separate from the entry.

**Verify:**
- `node --test scripts/monsters/convert-srd-monsters.test.mjs`
- `node scripts/monsters/build-srd-monsters.mjs` prints exactly the 4 XP corrections and only the 2024 Archmage XP warning; then `node scripts/monsters/build-srd-monsters.mjs --check` exits 0.
- `cd client && npm test` + `npx vite build` with **separate chunks** for `monsters-2014` and `monsters-2024` in the build output.
- `rg -i -l "beholder|mind flayer|displacer beast|githyanki|yuan-ti" client/src/data/monsters-*.json` returns nothing.
- `rg -n "^import" client/src/utils/monsters.js` is still empty.

**Log:**
**Finished:** 09:45

**Changed:**
- `scripts/monsters/srd-sources.json` (new) — 3 pinned URLs (commit hashes), sha256, counts 334/341/331, SRD and repo licenses, local `file` names for `--from`.
- `scripts/monsters/convert-srd-monsters.mjs` (new) — `checkSha256`, `acFromEntries`, `usageFrom`, `spellListText`, `convertMonster`, `convertEdition` (count + `validateMonster`, returns `{ monsters, corrections, warnings }`), `serializeMonsters`.
- `scripts/monsters/convert-srd-monsters.test.mjs` (new) — 15 `node --test` cases (SRD-shaped inline fixtures).
- `scripts/monsters/build-srd-monsters.mjs` (new) — fetch / `--from` / `--check`; writes the two JSON files and `MONSTERS-LICENSE.md`.
- `scripts/monsters/SOURCES.md` (new) — provenance, what the converter changes, known gaps.
- `client/src/data/monsters-2014.json` (334), `monsters-2024.json` (341), `MONSTERS-LICENSE.md` (generated).
- `client/src/data/localDataService.js` — `MONSTER_EDITIONS`, `loadMonsters(edition)` (cached dynamic import, returns `[...cached]`, unknown → `[]`).
- `client/src/data/localDataService.test.js` — 5 `loadMonsters` cases; `client/src/utils/monsters.js` + test — `usageLabel`/`normalizeMonster` keep `timesInLair`; `normalizeMonster` keeps optional `sensesText`.

**Notes:**
- Concern 1 honoured: the correction is `!xpMatchesCr` → exactly 4 corrections; CR 0 records with 10 XP untouched (pinned by a test).
- Concern 6 resolved: Open5e's 331 = 323 joined directly + 8 records 5e-bits lacks (Vampire and the 5 lycanthrope bases, which the 18 form rows join through, plus Giant Fly and Octopus). Coverage 341/341.
- Deviation (small): the build prints the 6 SRD creatures that genuinely have no actions (2014: Frog, Sea Horse, Shrieker, Vampire Mist Form; 2024: Shrieker Fungus, Vampire Mist Form) as one `info` line per edition rather than as warnings, so the warning output is only the Archmage XP, as the plan expects.
- Additions beyond the plan's schema (fidelity, not redesign): optional `sensesText` (11 2014 + 7 2024 records print words after a sense range, e.g. "blind beyond this radius"); `usage.timesInLair` for the 29 2024 "3/Day, or 4/Day in Lair" uses. Spell notes from the source (e.g. "Included in AC") are kept in parentheses in the written-out 2024 list.
- 48 2024 Spellcasting actions lack their spell list in `desc` (not 60 + 3 as the plan estimated); the list is appended only when the `desc` names none of the feature's spells. 4 listed spells are missing from `spells.json` (Acid Arrow, Commune, Elementalism, Teleport); the build has a small base-level table for them.
- `vite build` of the real app shows no monster chunks yet because nothing calls `loadMonsters` until Increment 4 (tree-shaken); the scratch build proves the split. Re-check in Increment 4.

---

## Increment 3: Homebrew type `'monster'` in the shared store
**Status:** done
**Started:** 09:46

**What:** Let `ond-homebrew` hold monsters safely: normalise, prune and validate them. Keep them out of equipment readers and campaign shares, and hide them on the Homebrewer page with a pointer to the Monsters page.

**Where:**
- `client/src/utils/homebrew.js`:
  - `:57` `HOMEBREW_TYPES` + `'monster'`;
  - new `EQUIPMENT_TYPES`;
  - `:66-77` `TYPE_FIELDS.monster`;
  - `:101-110` `opts.types`;
  - `:172-194` the monster branch after the name check;
  - `:235-270` merge `validateMonster`.
- `client/src/pages/Equipment.jsx:103`, `client/src/pages/CharacterSheet.jsx:543` and `:564`: `readHomebrew({ types: EQUIPMENT_TYPES })`, and import `EQUIPMENT_TYPES`.
- `client/src/pages/Homebrew.jsx:266-276` (`load()` drops monsters, plus the plain-text line) and `:420-450` (the `doImport` message), and the inbox notice.
- `client/src/utils/campaign.js:119`: the `buildShare` allowlist `[...EQUIPMENT_TYPES, 'spell']`.
- `server/data/homebrew-inbox/README.md`: a monster row.
- Tests: `client/src/utils/homebrew.test.js`, `client/src/utils/campaign.test.js`, `client/src/utils/homebrewInbox.test.js`.

**Details:**
- `import { normalizeMonster, validateMonster } from './monsters.js';`, **with the `.js` extension**, because `scripts/homebrew-inbox-check.mjs` loads `homebrew.js` in plain Node.
- **Normaliser branch:** `if (raw.type === 'monster') { const m = normalizeMonster(raw); return m && { ...raw, ...m, type: 'monster', homebrew: true, source: 'Homebrew', key: raw._id ?? m.key }; }`. Monsters get none of the equipment coercions.
- `notType` stays (`homebrew.test.js:182-204` uses it).

**PRE-STEP (do this FIRST, before `'monster'` is added to `HOMEBREW_TYPES`):** in `client/src/utils/homebrew.test.js`, the unknown-type placeholder `type: 'monster'` appears at lines **77, 85, 95, 103, 111, 118, 174, 199, 269, 358** (verified 2026-12-07). Change it to `type: 'vehicle'`, and keep the names (`'Beholder'`, `'Unreadable'`, `'x'`) and **every assertion unchanged**. Run the suite: it must be green. These tests are the only coverage of unknown-type pass-through and hiding; never flip their expectations.

**Test spec**
- **Files:** `client/src/utils/homebrew.test.js`, `client/src/utils/campaign.test.js`, `client/src/utils/homebrewInbox.test.js`
- **Asserts (new tests, added next to the swapped ones, not in their place):**
  - **Store round trip:** a raw monster `{ _id: 'hb-1', _inboxId: 'inbox-a', type: 'monster', name: 'Bog Hag Test', creatureType: 'fey', ac: 14, hp: 30, abilities: {…}, cr: 2, actions: [{ name: 'Claw', desc: '…' }], stackSize: 5, bonus: 2 }` → `normalizeHomebrewItem(pruneToType(raw))`:
    - keeps `creatureType: 'fey'`, `abilities`, `actions` and `_inboxId: 'inbox-a'`;
    - has `type: 'monster'`, `source: 'Homebrew'`, `key: 'hb-1'`;
    - has **no** `stackSize` and **no** `bonus`.
  - **Readers:** with a stubbed store holding an Axe (weapon), a Fire Bolt-style spell and the monster:
    - `readHomebrew({ types: EQUIPMENT_TYPES }).map(n)` → `['Axe']`;
    - `readHomebrew({ type: 'monster' }).map(n)` → `['Bog Hag Test']`;
    - `EQUIPMENT_TYPES` → `['weapon', 'armor', 'item', 'ammo']`.
  - **Validation:**
    - `validateHomebrew({ type: 'monster', name: 'X' }).ok` → `false` (AC/HP/abilities/CR missing).
    - The full Bog Hag record → `ok: true`.
    - The same with `hp: 0` → `ok: false`.
  - **Share codes:** `sanitizeImported({ type: 'monster', name: 'Bog Hag Test', …, evil: 1 })` → `ok: true`, `item.creatureType` `'fey'`, no `evil` key.
  - **`buildShare`** (`campaign.test.js`): a character with `equipment: ['Goblin']`, given homebrew `[{ type: 'monster', name: 'Goblin' }, { type: 'vehicle', name: 'Goblin' }, { type: 'weapon', name: 'Goblin' }]` → `homebrew.map(h => h.type)` → `['weapon']`.
  - **Inbox** (`homebrewInbox.test.js`):
    - line 55's expected text becomes `'type must be one of weapon, armor, item, ammo, spell, monster (got "vehicle")'`;
    - new: `mergeInboxEntries([], [entry('m', validMonster)], {}, opts())` → `changed: true`, one `added`, and the stored record has `type: 'monster'` and `_inboxId: 'm'`.
  - **Unchanged:** the placeholder-swapped unknown-type tests pass with their original assertions.
- **Must fail before implementation because:**
  - `'monster'` is not in `HOMEBREW_TYPES`, so `normalizeHomebrewItem` returns `null` and `sanitizeImported` rejects it;
  - `EQUIPMENT_TYPES` is undefined;
  - `readHomebrew` ignores `types`, so the Axe test returns all three;
  - `validateHomebrew` has no monster branch, so `{ type: 'monster', name: 'X' }` is `ok: true`;
  - `buildShare` filters only by name, so the `'vehicle'` and `'monster'` "Goblin" are uploaded;
  - the inbox error text lacks `monster`.

**Gates**
- ☑ **PRE**: `sed "s/type: 'monster'/type: 'vehicle'/g"` on `homebrew.test.js` → 10 lines changed (77, 85, 95, 103, 111, 118, 174, 199, 269, 358); reversing the swap reproduces the original byte for byte, so names and assertions are untouched. `git diff --stat src/utils/homebrew.js` → empty. `npm test` → `Test Files  18 passed (18)` / `Tests  509 passed (509)`.
- ☑ **RED**: 5 new cases in `homebrew.test.js` (`homebrew monsters`), 1 in `campaign.test.js`, 1 new + the line-55 text in `homebrewInbox.test.js`. `npm test` → `Tests  8 failed | 508 passed (516)`: `expected [ 'monster', 'vehicle', 'weapon' ] to deeply equal [ 'weapon' ]` (buildShare name-only); `expected null not to be null` (normaliser rejects 'monster'); `expected undefined to deeply equal [ 'weapon', 'armor', 'item', 'ammo' ]` (no `EQUIPMENT_TYPES`); `expected true to be false` (no monster validation); `expected false to be true` (sanitizeImported rejects); `expected [ 'Axe', 'Fire Spark' ] to deeply equal [ 'Axe' ]` (`types` ignored); inbox error text lacks `monster`; inbox monster `changed` false. All for the stated reasons.
- ☑ **GREEN**: `npm test` → `Test Files  18 passed (18)` / `Tests  516 passed (516)`; `npx vite build` → `✓ built in 1.88s`; `rg -n "notType" client/src/pages` → none; `rg -n "EQUIPMENT_TYPES"` shows the import line in `Equipment.jsx:4` and `CharacterSheet.jsx:21` plus the 3 call sites; `node scripts/homebrew-inbox-check.mjs` → exit 0; `rg -n "^import" client/src/utils/monsters.js` → none.

**Verify:**
- `cd client && npm test` + `npx vite build`
- `rg -n "notType" client/src/pages` returns nothing.
- `rg -n "EQUIPMENT_TYPES" client/src/pages/Equipment.jsx client/src/pages/CharacterSheet.jsx` shows the **import** line in both. The build does not catch an undefined variable.
- `node scripts/homebrew-inbox-check.mjs` exits 0 (this proves the plain-Node import chain `homebrew.js` → `./monsters.js`).
- `rg -n "^import" client/src/utils/monsters.js` is still empty.

**Log:**
**Finished:** 09:58

**Changed:**
- `client/src/utils/homebrew.test.js` — PRE swap `'monster'` → `'vehicle'` (10 lines, assertions untouched); new `homebrew monsters` block (5 cases).
- `client/src/utils/homebrew.js` — imports `./monsters.js`; `HOMEBREW_TYPES` + `'monster'`; `EQUIPMENT_TYPES`; `TYPE_FIELDS.monster` (all schema keys + `edition`, `origin`, `sensesText`); `readHomebrew({ types })`; monster branch in `normalizeHomebrewItem` (before the equipment coercions); `validateHomebrew` merges `validateMonster` (each message is its own key; the duplicate "Name is required" is skipped since `errors.name` covers it).
- `client/src/utils/campaign.js` — `buildShare` allowlist `[...EQUIPMENT_TYPES, 'spell']` (imports `EQUIPMENT_TYPES` from `./homebrew`); `campaign.test.js` +1 case.
- `client/src/utils/homebrewInbox.test.js` — line-55 text includes `monster`; +1 monster import case.
- `client/src/pages/Equipment.jsx:4,103`, `client/src/pages/CharacterSheet.jsx:21,543,564` — `readHomebrew({ types: EQUIPMENT_TYPES })`.
- `client/src/pages/Homebrew.jsx` — `load()` drops monsters and counts them; plain line "Homebrew monsters are on the Monsters page." (shown only when there are any); `doImport` of a monster → "Imported monster "<name>" — find it on the Monsters page."; inbox notice appends "(on the Monsters page)" to monster names.
- `server/data/homebrew-inbox/README.md` — `monster` row and an example (invented creature).

**Notes:**
- Every other `readHomebrew(` consumer was checked: Spells/CharacterEdit/CharacterSheet spell lookups use `type: 'spell'`; `campaignApi.js:79` passes everything to `buildShare`, which now filters by type.
- `node scripts/homebrew-inbox-check.mjs` only reads the user's inbox (1 existing item, untouched).

---

## Increment 4: Monsters page (browse, stat block, edition switch, attribution) and navigation
**Status:** done
**Started:** 09:59

**What:** A read-only `/monsters` page listing SRD and homebrew monsters with filters and expandable stat blocks, linked from the navbar and the Home page.

**Where:**
- New: `client/src/components/MonsterStatBlock.jsx`, `client/src/pages/Monsters.jsx`.
- `client/src/App.jsx:7-18` (import) and `:53-66` (route `/monsters`).
- `client/src/components/Navbar.jsx:4-11`: the Monsters link after Equipment.
- `client/src/pages/Home.jsx:102-108`: the card `{ to: '/monsters', icon: '🐉', label: 'Monsters', desc: 'SRD bestiary & homebrew' }`.
- `client/src/pages/Homebrew.jsx`: the Increment 3 line becomes `<Link to="/monsters?source=homebrew">`.

**Details:** As in the plan.
- `MonsterStatBlock` is module scope and has no roll buttons. Grids use `minmax(0, 1fr)`, long text gets `minWidth: 0`, and features use `whiteSpace: 'pre-wrap'`.
- The page state is seeded from `getMonsterEditionPref` and `?source=`. The SRD load is a `useEffect` on `[edition]` with an `alive` guard.
- Homebrew comes from `readHomebrew({ type: 'monster' })`, filtered to `edition === '' || edition === current` and merged with `concat`.
- The footer shows both `SRD_ATTRIBUTION` statements and `MONSTER_CHANGES_NOTE`.
- All hooks come before any early return.

**Test spec** (incrementer recommendation: the plan puts this logic inside the JSX, so pull it into pure, import-free exports in `monsters.js` where it can be asserted. The names are suggestions; the logic must not live only in the component.)
- **File:** `client/src/utils/monsters.test.js`
- **Asserts:**
  - **`formatModifier(n)`:** `2` → `'+2'`, `0` → `'+0'`, `-1` → `'-1'`.
  - **`formatInitiative(m)`:**
    - Goblin (DEX 14, `initiative: null`) → `'+2 (12)'`;
    - 2024 Adult Red Dragon (`initiative: 12`) → `'+12 (22)'`;
    - Aboleth (`initiative: 7`) → `'+7 (17)'`;
    - Ogre (DEX 8) → `'-1 (9)'`.
  - **`formatAbility(score)`:** `14` → `'14 (+2)'`, `10` → `'10 (+0)'`, `8` → `'8 (-1)'`.
  - **`monstersForEdition(srd, homebrew, edition)`** (the page's merge):
    - With homebrew editions `''`, `'2014'` and `'2024'`: edition `'2014'` keeps `''` + `'2014'` and drops `'2024'`; edition `'2024'` keeps `''` + `'2024'`.
    - The result is a new array (`not.toBe(srd)`), and `srd.length` is unchanged afterwards (`concat`, never `push`).
- **Must fail before implementation because:** none of these helpers exist in `monsters.js` yet.
- If the executor decides against the helpers, mark this spec `**Test:** n/a — pure UI and wiring` and rely on the verification below. Do not write a test that passes without the helpers.

**Gates**
- ☑ **RED**: 5 cases added to `monsters.test.js`; `npm test` → `TypeError: formatModifier is not a function`, `formatInitiative is not a function`, `formatAbility is not a function`, `monstersForEdition is not a function` (×2); `Test Files  1 failed | 17 passed (18)`. Fails for the stated reason (helpers not exported).
- ☑ **GREEN**: `npm test` → `Test Files  18 passed (18)` / `Tests  521 passed (521)`; `npx vite build` → `dist/assets/monsters-2024-….js 542.15 kB`, `dist/assets/monsters-2014-….js 602.11 kB` (separate chunks), `✓ built in 1.92s`; `rg -n "^import" client/src/utils/monsters.js` → none. Headless UI run on :5174 (results below) all PASS.

**Verify:**
- `cd client && npm test` + `npx vite build`; `rg -n "^import" client/src/utils/monsters.js` is empty.
- **UI on :5174:**
  1. 2014, "goblin" → the row shows CR 1/4 · AC 15 · HP 7. The stat block shows "Armor Class 15 (leather armor, shield)", "Hit Points 7 (2d6)", DEX 14 (+2), Initiative +2 (12) and Stealth +6.
  2. 2024, "adult red" → AC 19, HP 256 (19d12 + 133), Initiative +12 (22), CR 17. The edition switch survives a reload.
  3. Typing `(` in search causes no crash.
  4. The footer shows both SRD statements and the changes note.
  5. Counts with all filters cleared: 334 (2014) / 341 (2024).
- **Navbar:** set `ond-last-character` and stay on `/monsters`. At widths 900, 1101, 1249, 1251 and 1280, `document.body.scrollWidth === document.documentElement.clientWidth`, and a screenshot shows no clipped or overlapping links (gotcha "Count the conditional links").
- The Homebrewer's monster line links to `/monsters?source=homebrew`, which opens with the Homebrew source selected.

**Log:**
**Finished:** 10:22

**Changed:**
- `client/src/utils/monsters.js` — `formatModifier`, `formatInitiative`, `formatAbility`, `monstersForEdition` (+5 tests in `monsters.test.js`).
- `client/src/components/MonsterStatBlock.jsx` (new) — module-scope `MonsterStatBlock`, `SourceBadge` (title = the matching SRD attribution), `Line`, `FeatureList`; no roll buttons; `repeat(6, minmax(0, 1fr))`; `pre-wrap` features; 2014 legendary intro when `legendaryUses` is set; `sensesText` shown when present.
- `client/src/pages/Monsters.jsx` (new) — edition toggle (`ond-monster-edition`), search/type/size/CR min-max/source/sort filters, `?source=` seed, `loadMonsters` effect with an `alive` guard, homebrew merged via `monstersForEdition` (concat), count, empty state, "Monster data" footer. Module-scope `EditionToggle` (exported for reuse) and `MonsterRow`.
- `client/src/App.jsx` (route `/monsters`), `client/src/components/Navbar.jsx` (link after Equipment), `client/src/pages/Home.jsx` (card), `client/src/pages/Homebrew.jsx` (the line now links to `/monsters?source=homebrew`).

**UI results (headless Chromium via playwright-core, Vite on :5174 as user unit `ond-test-vite`, fresh browser profile):**
- 2014: count `334 monsters`; Goblin row `CR 1/4 · Small humanoid · AC 15 · HP 7 · SRD 5.1`; stat block has "Armor Class 15 (leather armor, shield)", "Hit Points 7 (2d6)", "14 (+2)", "Initiative +2 (12)", "Stealth +6", "Challenge 1/4 (50 XP; PB +2)"; Azer "Armor Class 17 (natural armor, shield)"; Archmage "Armor Class 12 (15 with mage armor)".
- 2024: count `341 monsters`; Adult Red Dragon "Armor Class 19", "Hit Points 256 (19d12 + 133)", "Initiative +12 (22)", "Challenge 17"; Aboleth "Initiative +7 (17)"; Mage "2/Day Each: Fireball (level 4 version), Invisibility". Reload keeps 2024 (`aria-pressed=true`, stored `2024`).
- Typing `(`, `+`, `[`, `.`, `\` → no crash, no page errors; "No monsters match these filters." shows; footer has both SRD statements and the changes note.
- Homebrewer with one homebrew monster: the monster is not listed, the link is present, and clicking it opens `/monsters` with Source = Homebrew and the monster listed.
- Navbar (with `ond-last-character` set, on `/monsters`): body `scrollWidth === clientWidth` at 900/950/1000/1101/1200/1249/1251/1260/1280/1400, **and** the `.nav-links` row has 0px hidden overflow at each; screenshots at 900/1251/1280 checked by eye (every label whole; My Sheet shows from 1251 up).

**Notes:**
- Deviation (needed for the navbar check): with the Monsters link added, the first screenshots showed real clipping that the plan's `scrollWidth` measurement does not catch (the link row scrolls internally): "Homebrewer" cut to "H" at 900px, "My Sheet" cut at 1251px and 1280px. Fixed the way the gotcha prescribes — viewport-scaled spacing: link padding `clamp(9px, 1.40625vw, 18px)` → `clamp(8px, 1.09375vw, 14px)` and link font `16px` → `clamp(14px, 1.25vw, 16px)` (both links and My Sheet; Settings unchanged). 16px font is unchanged at 1280. Worth adding to the gotcha in Increment 9: also measure the `.nav-links` row's `scrollWidth <= clientWidth`.
- Screenshots were taken in a session scratch folder (not in the repo).

---

## Increment 5: Homebrew monsters: create, edit, customize, duplicate, delete, share, import, inbox
**Status:** done
**Started:** 10:23

**What:** Create and edit monsters on the Monsters page through the same raw write path as all homebrew.

**Where:** `client/src/components/MonsterForm.jsx` (new; `MonsterForm` and `FeatureRows` at module scope), `client/src/pages/Monsters.jsx`, `client/src/utils/monsters.js` (form helpers), `client/src/utils/monsters.test.js`.

**Details:**
- **Pure helpers** (still import-free): `emptyMonsterForm`, `monsterToForm`, `formToMonster(form, base)` (**carries `origin` from `base`**), `parseBonusList`, `formatBonusList`, `parseList`, `customizeMonster(m)`.
- **Duplicate helper:** the plan's tests mention "the Duplicate helper" without naming it. Add a pure `duplicateMonsterRecord(raw)` to `monsters.js`. It deep-copies, strips `_inboxId`, gives a new `_id`, **keeps `origin`**, and appends `' (Copy)'` like `Homebrew.jsx:360-372`. Remember that `monsters.js` must not import `homebrew.js`.
- **Save:** `validateHomebrew` → `upsertHomebrewRecord(readHomebrewRaw(), pruneToType(formToMonster(form, base)), editingId)` → `writeHomebrew`.
- **Share and import:** the Share button is disabled when `!canShareMonster(record)`. Import must yield `type === 'monster'`, else it shows the "not a monster" message.
- **Inbox:** `syncHomebrewInbox()` runs once on mount.

**Test spec**
- **File:** `client/src/utils/monsters.test.js` (it may import `homebrew.js` for the save-path case; only `monsters.js` itself must stay import-free)
- **Asserts:**
  - **`parseBonusList`:**
    - `'Perception +4, Stealth +6'` → `{ perception: 4, stealth: 6 }`; `'Stealth -1'` → `{ stealth: -1 }`; `'Stealth +0'` → `{ stealth: 0 }` (0 kept); `''` → `{}`.
    - `'Sleight of Hand +5'` → `{ 'sleight of hand': 5 }` (the same key shape as the SRD data); `'Dex +4, Wis +2'` → `{ dex: 4, wis: 2 }`.
  - **`formatBonusList` round trip:** `parseBonusList(formatBonusList({ perception: 4, stealth: -1 }))` deep-equals the input.
  - **`parseList`:** `'fire, cold ,  poison'` → `['fire', 'cold', 'poison']`; `''` → `[]`.
  - **Form round trip:** the loaded 2014 Goblin through `formToMonster(monsterToForm(goblin))` keeps `name`, `ac`, `hp`, `hpFormula`, `abilities`, `skills`, `cr`, `actions[].name` and `edition`.
  - **Empty form:** `validateMonster(formToMonster(emptyMonsterForm())).ok` → `false` (no name).
  - **`customizeMonster`:**
    - On a `deepFreeze`d Goblin it does not throw and returns `name 'Goblin (custom)'`, `source 'Homebrew'`, `edition '2014'`, no `key`, and no `origin`. Mutating `result.actions[0].name` leaves the input unchanged (deep copy).
    - On `{ …goblinShape, source: 'MM 2014 (local)', page: 1, parseWarnings: ['w'], duplicateOfSrd: '' }` it returns `origin: 'mm2014-local'` and no `page`, `parseWarnings` or `duplicateOfSrd`.
  - **`origin` on edit:** with `x = { …monster, origin: 'mm2014-local' }`, `formToMonster(monsterToForm(x), x).origin` → `'mm2014-local'`.
  - **Save path keeps `origin`:** `upsertHomebrewRecord([raw], pruneToType({ ...formToMonster(monsterToForm(raw), raw), type: 'monster' }), raw._id)`; the record with `raw._id` has `origin: 'mm2014-local'`, and `canShareMonster` of it → `false`.
  - **`duplicateMonsterRecord`:** on `{ _id: 'hb-1', _inboxId: 'in-1', origin: 'mm2014-local', name: 'X', … }` it returns `origin: 'mm2014-local'`, no `_inboxId`, an `_id` other than `'hb-1'`, and `name: 'X (Copy)'`; the input is unchanged.
- **Must fail before implementation because:** none of `parseBonusList`, `formatBonusList`, `parseList`, `emptyMonsterForm`, `monsterToForm`, `formToMonster`, `customizeMonster` or `duplicateMonsterRecord` exist in `monsters.js`.

**Gates**
- ☑ **RED**: 10 cases added to `monsters.test.js`; `npm test` → 10 failures, each `TypeError: <helper> is not a function` (`parseBonusList`, `formatBonusList`, `parseList`, `monsterToForm`, `emptyMonsterForm`, `customizeMonster`, `duplicateMonsterRecord`). Fails for the stated reason (helpers missing).
- ☑ **GREEN**: `npm test` → `Test Files  18 passed (18)` / `Tests  531 passed (531)`; `npx vite build` → `✓ built in 1.92s`; `rg -n "^import" client/src/utils/monsters.js` → none; `readHomebrew(` in `Monsters.jsx` only on display reads (lines 100, 122, 247), every write path reads `readHomebrewRaw()`. Headless UI run all PASS (below).

**Verify:**
- `cd client && npm test` + `npx vite build`; `rg -n "^import" client/src/utils/monsters.js` is empty.
- `rg -n "readHomebrew\(" client/src/pages/Monsters.jsx`: every write path uses `readHomebrewRaw()` instead.
- **UI on :5174:**
  1. Create "Bog Hag Test" (AC 14, HP 30, CR 2) → it is listed in **both** editions with the Homebrew badge.
  2. HP 0 blocks the save and the form stays open.
  3. Customize Goblin → "Goblin (custom)".
  4. Share → Import makes a copy, and the share code shows in a read-only textarea.
  5. The Homebrewer hides the monster and links to `?source=homebrew`.
  6. A valid `server/data/homebrew-inbox/test-monster.json` appears with a notice. **Delete the file afterwards.**
  7. The character sheet's inventory search for "Bog" finds nothing.

**Log:**
**Finished:** 10:52

**Changed:**
- `client/src/utils/monsters.js` — `parseBonusList`, `formatBonusList`, `parseList`, `FEATURE_USAGE_KINDS`, `emptyFeatureRow`, `emptyMonsterForm`, `monsterToForm`, `formToMonster(form, base)` (carries `origin`; drops `sensesText` since the form edits the senses), `customizeMonster`, `duplicateMonsterRecord` (+10 tests).
- `client/src/components/MonsterForm.jsx` (new) — module-scope `MonsterForm`, `FeatureRows`, `F`; every number a `NumInput` (`allowEmpty` for initiative "DEX", to-hit, usage value, XP in lair, legendary uses); CR select auto-fills XP; feature rows carry `dc`/`timesInLair` through untouched; damage as text "1d6+2 slashing, 2d4 fire" (keeps multi-damage SRD features on Customize).
- `client/src/pages/Monsters.jsx` — New Monster, Import (non-monster codes refused with the plan's message), Customize on non-homebrew rows, Edit / Duplicate / Share code (disabled with the plan's title when `!canShareMonster`) / Delete (`confirm`) on homebrew rows, share code in a read-only textarea before the clipboard, `?edit=<_id>`, one `syncHomebrewInbox()` on mount with a dismissible notice. Save = `validateHomebrew` → `upsertHomebrewRecord(readHomebrewRaw(), pruneToType(body), editingId)` → `writeHomebrew`, keeping `createdAt`, `createdBy` and `_inboxId` of the edited record.

**UI results (headless Chromium; app server unit `ond-test-a` on :3012 serving the fresh build, scratch `OND_CAMPAIGN_DIR`, `OND_CAMPAIGN_CONNECTION_FILE` and `HOMEBREW_INBOX_DIR`):**
1. "Bog Hag Test" (AC 14, HP 30, CR 2) saved, listed in 2014 and 2024 with the Homebrew badge.
2. Edit → HP 0 → "Hit Points must be a whole number from 1 to 9999.", form stays open, stored HP still 30.
3. Customize Goblin → form "Customize Goblin", name "Goblin (custom)", saved with Goblin's AC/HP/Stealth.
4. Share code shown in a read-only textarea (1120 chars); Import → a second "Bog Hag Test"; a weapon code → "That share code is not a monster — import it on the Homebrewer page."; Duplicate → "Bog Hag Test (Copy)".
5. Homebrewer hides the monsters and links to `?source=homebrew`.
6. `test-monster.json` in the **scratch** inbox → notice "New homebrew from the inbox: Inbox Wisp" and the row; file deleted afterwards (scratch inbox empty). `?edit=<_id>` opens it; editing keeps `_inboxId: 'test-monster'`; Delete removes it.
7. Inventory search "Bog" on a `local-` test character's sheet: the homebrew weapon "Bogwood Club" (positive control) shows, the monster does not. Equipment page: "Homebrew (1)" for "Bog".
- No page errors. `server/data/characters/` unchanged (same single file and mtime before and after).

**Notes:**
- Deviation (safer, same code path): the inbox check used a scratch folder via the server's existing `HOMEBREW_INBOX_DIR` override instead of writing into the real `server/data/homebrew-inbox/`.
- The Share button's disabled state for `origin: 'mm2014-local'` is unit-tested here (`canShareMonster`); the UI check runs in Increment 8.

---

## Increment 6: Server: npc combatants carry HP, max HP, AC and a monster reference
**Status:** done
**Started:** 10:53

**What:** Encounters store and return per-creature `hp`, `maxHp`, `ac` and `monsterRef`, and the DM can change HP/AC. No monster data is stored.

**Where:**
- `server/initiative.js:8-30` (cleaners, `MAX_HP`, `MAX_AC`, `MONSTER_REF_EDITIONS`), `:111-124` (`encounterView`), `:126-129` (exports).
- `server/campaignServer/routes.js:334-354` (POST) and `:356-364` (PATCH).
- `server/initiative.test.js`, `server/campaignServer/routes.test.js`.

**Details:**
- `cleanHp`: 0..9999; `cleanAc`: 0..99. Both turn blank, boolean or non-finite input into `null` and apply `Math.trunc`.
- `cleanMonsterRef`: editions `['2014', '2024', 'homebrew']` (Increment 8 adds `'mm2014'`); the key is trimmed and must be 1..80 characters.
- `encounterView` adds each key **only when set**. POST `hp` is a number or a per-copy array, with `maxHp = hp`. PATCH `hp`/`maxHp`/`ac` applies only when `kind === 'npc'`.

**Test spec**
- **File:** `server/initiative.test.js`, `server/campaignServer/routes.test.js` (`node --test`)
- **Asserts:**
  - **`cleanHp`:**
    - `''` → `null`, `null` → `null`, `undefined` → `null`, `true` → `null`, `NaN` → `null`, `'abc'` → `null`;
    - `0` → `0`, `'12'` → `12`, `12.9` → `12`, `-5` → `0`, `9999` → `9999`, `12000` → `9999`.
  - **`cleanAc`:** `''` → `null`, `0` → `0`, `15.7` → `15`, `99` → `99`, `100` → `99`, `-1` → `0`.
  - **`cleanMonsterRef`:**
    - `{ edition: '2024', key: 'goblin-warrior', extra: 1 }` → `{ edition: '2024', key: 'goblin-warrior' }`;
    - `{ edition: 'homebrew', key: '  hb-1  ' }` → `{ edition: 'homebrew', key: 'hb-1' }`;
    - `'2014'` + an 80-character key → kept; an 81-character key → `null`; key `'   '` → `null`;
    - edition `'mm'` → `null`; `null` → `null`; `'goblin'` (a string) → `null`.
    - Do **not** assert `'mm2014'` → `null` here; Increment 8 adds it to the allowlist.
  - **`encounterView`:**
    - a combatant without `hp` has no `hp` key (`'hp' in c` → `false`);
    - one with `hp: 0` keeps `hp: 0`;
    - one with `ac: 15, maxHp: 7, monsterRef: {…}` shows all three;
    - the existing deep-equal at `initiative.test.js:130-148` still passes unchanged.
  - **Routes, POST:**
    - `{ name: 'Goblin', count: 3, initiative: 14, bonus: 2, hp: [5, 7, 9], ac: 15, monsterRef: { edition: '2014', key: 'goblin' } }` → "Goblin 1", "Goblin 2", "Goblin 3" with `hp` 5/7/9, `maxHp` 5/7/9, `ac` 15, that `monsterRef`, and initiative 14 on all three.
    - `hp: 7, count: 2` → both `hp 7`, `maxHp 7`.
    - `hp: [5], count: 3` → the first has `hp 5`, and the 2nd and 3rd have no `hp` key.
    - `hp: [1, 2, 3, 4], count: 2` → two combatants, `hp` 1/2.
    - `monsterRef: { edition: 'mm', key: 'x' }` → no `monsterRef` key.
    - A body without `hp`/`ac`/`monsterRef` → combatants with exactly today's keys.
  - **Routes, PATCH:**
    - `{ hp: 3 }` on Goblin 1 → `hp 3`, `maxHp` still `5`.
    - `{ ac: 200 }` → `ac 99`.
    - `{ hp: 5 }` on a **player** combatant → that combatant still has no `hp` key.
    - The existing PATCH `{ initiative: 7 }` test still passes.
- **Must fail before implementation because:** `cleanHp`, `cleanAc` and `cleanMonsterRef` are not exported from `server/initiative.js` (undefined → TypeError). `encounterView` whitelists only `_id, name, kind, playerName, initiative, bonus`, so `hp`/`ac`/`monsterRef` never appear in POST/PATCH answers.

**Gates**
- ☑ **RED**: 4 tests in `initiative.test.js` + 1 route test (fresh store) in `routes.test.js`. `node --test server/initiative.test.js server/campaignServer/routes.test.js` → `ℹ tests 45` / `ℹ pass 40` / `ℹ fail 5`: `TypeError: cleanHp is not a function`, `cleanAc is not a function`, `cleanMonsterRef is not a function`; `encounterView` → `actual: undefined` for `hp: 0`; POST → `actual: [ undefined, undefined, undefined ], expected: [ 5, 7, 9 ]`. Fails for the stated reasons.
- ☑ **GREEN**: `node --test server/initiative.test.js server/campaignServer/routes.test.js` → `ℹ tests 45` / `ℹ pass 45` / `ℹ fail 0` (the existing `encounterView` deep-equal and PATCH `{ initiative: 7 }` tests unchanged and passing); `npm test` → `Tests  531 passed (531)`; `npx vite build` → `✓ built in 1.95s`.

**Verify:** `node --test server/initiative.test.js server/campaignServer/routes.test.js` + `cd client && npm test` + `npx vite build`

**Log:**
**Finished:** 11:02

**Changed:**
- `server/initiative.js` — `MAX_HP` 9999, `MAX_AC` 99, `MONSTER_REF_EDITIONS ['2014','2024','homebrew']`; `cleanHp`, `cleanAc` (shared `cleanWhole`: blank/boolean/non-finite → null, `Math.trunc`, clamp from 0), `cleanMonsterRef` (only `{ edition, key }`, key trimmed 1..80); `encounterView` adds `hp`/`maxHp`/`ac`/`monsterRef` only when set (0 kept).
- `server/campaignServer/routes.js` — POST creatures: `hp` number or per-copy array (missing copies unset, extras ignored), `maxHp = hp`, cleaned `ac` and `monsterRef`, all only when set; PATCH `hp`/`maxHp`/`ac` only for `kind === 'npc'`.
- `server/initiative.test.js` (+4 tests), `server/campaignServer/routes.test.js` (+1 test on a fresh store covering every POST/PATCH case in the spec, including a body without the new fields → exactly today's six keys).

**Notes:** `campaignServer/model.js`/`store.js` do not whitelist combatant fields, so the new keys persist in the campaign JSON as-is.

---

## Increment 7: Initiative tracker: add monsters from the database; DM sees AC/HP and the stat block
**Status:** done
**Started:** 11:03

**What:** The DM's Add Creatures form searches monsters (2014/2024) and adds N numbered copies with initiative, HP and AC. DM rows show AC and editable HP, and open the stat block.

**Where:**
- New: `client/src/utils/monsterEncounter.js`, `client/src/utils/monsterEncounter.test.js`, `client/src/components/MonsterPicker.jsx`.
- `client/src/components/InitiativeTracker.jsx`:
  - `:12-54` `CombatantRow`;
  - `:58-96` `AddCreatureForm` (two modes);
  - `:112-232` the main component.
  - `MonsterOverlay` is new, at module scope, `position: fixed`.

**Details:**
- `rollMonsterHp(formula, rng)` uses `parseDiceFormula` with a minimum of 1.
- `buildMonsterCombatant(monster, opts, rng)`:
  - `bonus` defaults to `initiativeModifier`;
  - a typed initiative is kept (including 0), else `quickD20(bonus, rng)` (`campaign.js:233-235`);
  - HP is the average or a per-copy array;
  - `count` is clamped 1..20;
  - `monsterRef = { edition: source === 'Homebrew' ? 'homebrew' : edition, key }`.
- `findMonsterByRef(ref)` resolves homebrew by `_id` and SRD by `key`, else `null`.
- **Incrementer recommendation:** the plan's "server supports HP" rule (show the HP box on every npc row once any combatant carries `hp`, `maxHp` or `ac`) is logic inside `CombatantRow`/the tracker. Put it in a pure `encounterSupportsHp(combatants)` in `monsterEncounter.js` so it is tested.

**Test spec**
- **File:** `client/src/utils/monsterEncounter.test.js` (rng `() => 0.5` unless stated; stub `localStorage` with `vi.stubGlobal` for homebrew cases)
- **Asserts:**
  - **`rollMonsterHp`:**
    - `rollMonsterHp('2d6', () => 0.5)` → `8` (4 + 4);
    - `rollMonsterHp('19d12 + 133', () => 0.5)` → `266` (19 × 7 + 133);
    - `rollMonsterHp('1d4-3', () => 0)` → `1` (the raw roll is −2, clamped to the minimum of 1).
  - **`buildMonsterCombatant`:**
    - 2014 Goblin, `{ count: 3, hpMode: 'average' }` → `{ name: 'Goblin', count: 3, bonus: 2, initiative: 13, hp: 7, ac: 15, monsterRef: { edition: '2014', key: 'goblin' } }`.
    - Goblin with `hpMode: 'roll'`, count 3 → `hp` deep-equals `[8, 8, 8]`.
    - 2024 Adult Red Dragon fixture (`initiative: 12`) → `bonus` `12`, `initiative` `23` (10 + 1 + 12), `hp` `256`.
    - `{ initiative: 0 }` → `initiative` `0` (not rolled); `{ initiative: 17 }` → `17`.
    - `{ bonus: 5 }` → `bonus 5`, `initiative` `16`.
    - `count: 0` → `1`; `count: 20` → `20`; `count: 50` → `20`.
    - A homebrew monster `{ source: 'Homebrew', _id: 'hb-9', key: 'hb-9', edition: '' }` → `monsterRef` `{ edition: 'homebrew', key: 'hb-9' }`.
  - **`findMonsterByRef`:**
    - `{ edition: '2014', key: 'goblin' }` → a record named `'Goblin'`;
    - `{ edition: '2024', key: 'adult-red-dragon' }` → `initiative` `12`;
    - `{ edition: '2014', key: 'no-such' }` → `null`;
    - with a stubbed store holding homebrew `hb-9`, `{ edition: 'homebrew', key: 'hb-9' }` → that record;
    - `{ edition: 'xyz', key: 'a' }` → `null`; `null` → `null`.
  - **`encounterSupportsHp`:**
    - `[{ kind: 'npc' }, { kind: 'player' }]` → `false` (an old server);
    - `[{ kind: 'npc' }, { kind: 'npc', ac: 15 }]` → `true`;
    - `[{ kind: 'npc', hp: 0 }]` → `true` (0 counts as set).
- **Must fail before implementation because:** `client/src/utils/monsterEncounter.js` does not exist, so the import fails.

**Gates**
- ☑ **RED**: `src/utils/monsterEncounter.test.js` written (11 `it` blocks); `npm test` → `FAIL src/utils/monsterEncounter.test.js` / `Error: Cannot find module './monsterEncounter' imported from …/monsterEncounter.test.js` / `Test Files  1 failed | 18 passed (19)`. Fails for the stated reason.
- ☑ **GREEN**: `npm test` → `Test Files  19 passed (19)` / `Tests  542 passed (542)` (531 before + 11 new `it` blocks); `npx vite build` → `✓ built in 2.01s`; server suites unchanged `ℹ tests 45` / `ℹ pass 45` / `ℹ fail 0`; module-scope `rg` → `MonsterPicker.jsx:15:export default function MonsterPicker(` and `InitiativeTracker.jsx:83:function MonsterOverlay(`.

**Verify:**
- `cd client && npm test` + `npx vite build`
- `rg -n "^function (MonsterPicker|MonsterOverlay)|^export default function MonsterPicker" client/src/components` confirms they are at module scope.
- **E2E** (A :3012, B :3013, campaign server :3015, scratch `OND_CAMPAIGN_*`):
  1. Goblin ×3 average → "Goblin 1/2/3", one shared d20+2, AC 15, HP 7 each.
  2. Goblin 2 at HP 0 persists across polls, and player B sees no creature HP/AC.
  3. 2024 Adult Red Dragon → +12, AC 19, HP 256/256.
  4. The overlay shows Initiative +12 (22).
  5. `rg -c "Nimble Escape" <scratch>/a-camp` finds nothing (no stat-block text on the campaign server).
  6. Against an old campaign-server shape (no `hp`/`ac` anywhere), rows look as they do today.

**Log:**
**Finished:** 09:54 (system clock, EST). The Started/Finished times recorded for Increments 1–7 before this line were not read from the clock and are only approximate. From Increment 8 on, every time comes from `date`.

**Changed:**
- `client/src/utils/monsterEncounter.js` (new) — `rollMonsterHp`, `monsterRefFor`, `buildMonsterCombatant`, `findMonsterByRef`, `encounterSupportsHp`.
- `client/src/utils/monsterEncounter.test.js` (new) — 11 `it` blocks covering every assert in the spec.
- `client/src/components/MonsterPicker.jsx` (new) — edition toggle + search, up to 30 matches as "Name · CR · AC · HP · init" with the source badge, SRD attribution line linking to /monsters.
- `client/src/components/EditionToggle.jsx` (new) — `EditionToggle` moved out of `pages/Monsters.jsx` so the Monsters page and the picker share it (Monsters.jsx now imports it).
- `client/src/components/InitiativeTracker.jsx` — `CombatantRow` gains DM-only AC, editable HP (`NumInput allowEmpty`, 0..9999) with "/ max", a "Stat block" button, and a dimmed row at HP 0; the HP box shows only when `encounterSupportsHp(combatants)`. `AddCreatureForm` has two modes, "From monster list" (default; picker, HP Average/Roll, AC shown) and "Custom" (optional HP/AC). New module-scope `MonsterOverlay` (`position: fixed`) resolves the ref with `findMonsterByRef` on this machine, or says the stat block is not on this computer. `overlayRef` state sits above the early return.

**E2E** (A :3012 `ond-test-a`, B :3013 `ond-test-b`, campaign server :3015 hosted by A; all data in scratch `OND_CAMPAIGN_DIR`s under the scratchpad; headless chromium, two contexts). Script output:
```
PASS picker line shows "Goblin · CR 1/4 · AC 15 · HP 7 · init +2"
PASS Goblin 1/2/3 added
PASS one shared d20+2 initiative — initiatives=19
PASS AC 15 and HP 7 / 7 each — 7,7,7
PASS Goblin 2 HP 0 persists across polls (row dimmed) — hp=0 opacity=0.55
PASS player B sees the goblins but no creature HP/AC or stat block button
PASS 2024 Adult Red Dragon → +12, AC 19, HP 256/256 — … bonusBox=12
PASS overlay shows Initiative +12 (22), position fixed — fixed
PASS no HP/AC anywhere → rows look as before (no HP box, no AC, no stat block)
PASS once a creature has HP, every npc row gets the HP box
PASS no page errors (A, B)
```
- Step 5: `rg -c "Nimble Escape" <scratch>/a-camp` → no match (exit 1). Also no match for other stat-block phrases or for extra fields injected into a raw POST body; the stored combatants carry only `_id, ac, bonus, hp, initiative, kind, maxHp, monsterRef, name, order, playerName`, and `monsterRef` is only `{edition, key}`.
- Step 6 was checked by starting a fresh encounter whose only creature was added by hand without HP/AC. Nothing in the payload carries `hp`, `maxHp` or `ac`, which is the same shape an old server returns. A real pre-Increment-6 server binary was not run.
- Screenshots of the DM rows, the overlay and the player view were taken in a session scratch folder (not in the repo).

**Notes:**
- In the first screenshot the overlay's close button sat on top of the source badge. I moved it into its own row and re-checked: the two bounding boxes no longer overlap.
- Player-side hiding of creature HP/AC happens in the UI only: `GET encounter` still returns those values to every member, as the plan decided.
- `EditionToggle` extraction is a small structural deviation: the plan had it in Monsters.jsx. I moved it so the picker can share it.

---

## Increment 8: Local-only import of the user's own 2014 Monster Manual PDF
**Status:** done
**Started:** 09:54

**What:** A script reads `Monster Manual.pdf` on this PC and writes a gitignored local monster file plus a hand-fix report. The :3001 app server serves that file to this computer only (`requireLocal`), and the app shows its entries labelled "MM 2014 (local)" when the file exists. Nothing from the book is committed, bundled or sent to the campaign server.

**Where:**
- New, in `scripts/monsters/`: `mm-parser.mjs` (pure), `mm-parser.test.mjs`, `fixtures/mm-synthetic-page.xhtml`, `fixtures/mm-synthetic-blocks.txt`, `import-mm2014.mjs`, `check-no-local-mm.mjs`.
- **Server:**
  - new `server/localMonsters.js`, `server/localMonsters.test.js` and `server/routes/localMonsters.js`;
  - `server/server.js`: mount next to `:95-96` as `app.use('/api/local-monsters', requireLocal, localMonstersRoutes)` (`requireLocal` is already imported at `:14`).
- `.gitignore`: the exact two-line entry from the plan, after `:14`.
- **Client:**
  - `client/src/data/localDataService.js` (`loadLocalMonsters`), `client/src/data/localDataService.test.js`;
  - `client/src/utils/monsters.js` (`LOCAL_MM_SOURCE`);
  - `client/src/utils/monsterEncounter.js` (the `'mm2014'` ref);
  - `Monsters.jsx`, `MonsterPicker.jsx`, `MonsterStatBlock.jsx`.
- `server/initiative.js` (`MONSTER_REF_EDITIONS` + `'mm2014'`) and `server/initiative.test.js`.

**Details:** As in the plan.
- **Parser steps:** `linesFromBbox`, then `cleanOcrLine` (rules 1–6, with rule 3 **numeric-shaped tokens only**), then `rejoinSplitWords`, then `fixNumberedList`, then `findStatBlocks`, then `parseStatBlock`, then `checkMonster`, then `dedupeAgainstSrd`.
- **`readLocalMonsters(dir)`** never throws. `OND_LOCAL_MONSTERS_DIR` overrides the folder.
- **`loadLocalMonsters({ refresh, fetchImpl = fetch })`** returns a copy and caches per page session.
- `pdftotext` 26.01 is at `/usr/bin/pdftotext`.

**BINDING RULE (applies to every artefact of this increment):** Monster Manual text is **never** quoted in `Docs/**` (this file and its **Log** below included), `CHANGELOG.md`, commit messages, `Discord.md`, test fixtures or code comments. Parser fixtures are **synthetic only**: invented creatures with invented text, in the stat-block *layout*, with the OCR errors injected by hand. The Log for this increment may record **page numbers, entry names and counts only**, never a line of the report or of `mm2014.json`. Debug output goes to `os.tmpdir()` or `server/data/local-monsters/`.

**Test spec**
- **File 1:** `scripts/monsters/mm-parser.test.mjs` (`node --test`; fixtures are synthetic, and the test vocabulary is a small inline `Set`)
- **Asserts (File 1):**
  - **Fixture provenance:** both `fixtures/mm-synthetic-page.xhtml` and `fixtures/mm-synthetic-blocks.txt` contain `'Synthetic test text written for OND; not from any book.'` within their first 3 lines.
  - **Columns (`linesFromBbox`):**
    - On the synthetic page (width 600), a line at `xMin` 50 comes before a line at `xMin` 320 even when its `yMin` is larger. Output order: page 1 left, page 1 right, page 2 left.
    - A line in the bottom 5 % with text `'12'` is dropped.
    - A heading from `xMin` 50 to `xMax` 400 (past `width/2 + 20`) counts as left.
    - `&amp;` in a `<word>` becomes `&`.
  - **`cleanOcrLine`, rule by rule:**
    - `'(- 1)'` → `'(-1)'`; `'11 ,500 XP'` → `'11,500 XP'`; `'(l0d8)'` → `'(10d8)'`; `'GO ft.'` → `'60 ft.'`; `'30ft.'` → `'30 ft.'`; `'range 80f320'` → `'range 80/320'`; `'word .'` → `'word.'`.
    - `'Hit Points 45 (6d8 + l8)'` → `'Hit Points 45 (6d8 + 18)'`.
    - `'STR DEX CON lnt WIS CHA'` → `'STR DEX CON INT WIS CHA'`.
  - **`cleanOcrLine`, labels untouched (rule 3 is numeric-shaped only):**
    - `'Armor Class 15 (natural armor)'` and `'Challenge 5 (1,800 XP)'` are unchanged.
    - `'Idol'`, `'Imp'` and `'GOO'` (no digit, not before `ft.`) are unchanged.
    - `'Speed 30 ft., fly 60 ft.'` is unchanged.
  - **`rejoinSplitWords`** with vocab `new Set(['failed', 'this', 'slashing', 'in', 'to', 'into'])`:
    - `'fa iled'` → `'failed'`; `'Th is'` → `'This'`; `'slash ing'` → `'slashing'`;
    - `'in to'` is unchanged (both parts are known words);
    - `'1 0'` and `'a, b'` are unchanged (never across numbers or punctuation).
  - **`fixNumberedList`:** `'7. Alpha\n2. Beta'` → `'1. Alpha\n2. Beta'` with one warning; `'1. Alpha\n2. Beta'` is unchanged with no warning.
  - **`findStatBlocks` / `parseStatBlock`** on `fixtures/mm-synthetic-blocks.txt`:
    - "Lantern Moth" (written with a mixed-case name in the fixture) → `name 'Lantern Moth'`, `key 'mm2014-lantern-moth'`, `edition '2014'`, `source 'MM 2014 (local)'`, `initiative null`, and the fixture's exact AC, HP, `hpFormula`, six abilities, CR, XP, `pb` and action names.
    - The lore paragraph between blocks is in no feature's `desc`.
    - A `(Recharge 5–6)` feature → `usage { kind: 'recharge', min: 5 }`; `(3/Day)` → `{ kind: 'perDay', times: 3 }`.
    - `'+4 to hit'` → `attackBonus 4`; `'Hit: 7 (2d4 + 2) piercing damage'` → `damage [{ dice: '2d4+2', type: 'piercing' }]` (same no-space dice format as the SRD data; pin the chosen format).
    - `'DC 13 Dexterity saving throw'` → `dc { ability: 'dex', value: 13 }`.
    - `'can take 3 legendary actions'` → `legendaryUses 3`.
    - `pb` from CR: CR 4 → `2`, CR 5 → `3`, CR 17 → `6`.
    - A block with no name line → error `'name not found (page N)'` with that block's page.
    - A feature longer than 1,200 characters gets the warning `'may include lore text'`.
  - **`checkMonster`:**
    - The block missing its ability row → `failed`, not written.
    - A block with CR `7/3` → `failed`.
    - The HP-inconsistent block → written, with an HP warning in `parseWarnings`.
    - A printed ability modifier that differs from the score → a warning.
  - **`dedupeAgainstSrd`:** a synthetic block named "Goblin" (the name only; its body text is invented) against an SRD map containing `goblin` → `duplicateOfSrd: 'goblin'`. `' GOBLIN. '` matches after normalising, and "Lantern Moth" gets no `duplicateOfSrd`. The second argument should map normalised name → SRD key; the plan calls it `srdNames`.
- **File 2:** `server/localMonsters.test.js` (`node --test`, temp dir via `OND_LOCAL_MONSTERS_DIR` or the `dir` argument)
- **Asserts (File 2):**
  - An empty temp dir → `{ present: false, entries: [] }`.
  - `mm2014.json` holding `[{ "name": "Lantern Moth" }]` → `{ present: true, entries: [ … 1 item ] }`.
  - The text `'{ not json'` → `present: true`, `entries: []`, and a non-empty `error`; none of these throws.
  - A JSON object instead of an array → `entries: []` with an `error`.
- **File 3:** `server/initiative.test.js`: `cleanMonsterRef({ edition: 'mm2014', key: 'mm2014-x' })` → `{ edition: 'mm2014', key: 'mm2014-x' }`.
- **File 4:** `client/src/data/localDataService.test.js` (`loadLocalMonsters` with an injected `fetchImpl`; pass **`refresh: true`** on every case so the per-session cache does not leak between cases)
- **Asserts (File 4):**
  - A `{ ok: false, status: 404 }` response → `[]`.
  - `fetchImpl` that throws → `[]`.
  - `ok: true` with `json()` rejecting (non-JSON) → `[]`.
  - `{ present: false, entries: [] }` → `[]`.
  - Entries `[{ name: 'Lantern Moth', ac: 12, … }, { name: 'Goblin', duplicateOfSrd: 'goblin', … }]` → one entry, `name 'Lantern Moth'`, `source` `LOCAL_MM_SOURCE` (`'MM 2014 (local)'`) and `edition` `'2014'`, even when the payload says `source: 'x', edition: '2024'`.
  - **Copy:** after `result.push({})`, the next call **without** `refresh` returns length 1, and `fetchImpl` was called only once (the cache is hit, and it is a copy).
  - **Encounter case** (`monsterEncounter.test.js`): after seeding the cache with that payload, `buildMonsterCombatant(localMoth, { count: 1 }, rng).monsterRef` → `{ edition: 'mm2014', key: 'mm2014-lantern-moth' }`, and `findMonsterByRef({ edition: 'mm2014', key: 'mm2014-lantern-moth' })` → the entry.
- **Must fail before implementation because:**
  - `mm-parser.mjs` and `server/localMonsters.js` do not exist (import fails);
  - `cleanMonsterRef` rejects `'mm2014'` (not in `MONSTER_REF_EDITIONS`), giving `null`;
  - `loadLocalMonsters` is not exported;
  - `buildMonsterCombatant` gives a local entry `edition '2014'`, and `findMonsterByRef` sends `'mm2014'` to `loadMonsters`, which returns `[]`, so the lookup gives `null`.

**Gates**
- ☑ **RED**: `scripts/monsters/mm-parser.test.mjs` (13 tests, synthetic fixtures `fixtures/mm-synthetic-page.xhtml` + `fixtures/mm-synthetic-blocks.txt`), `server/localMonsters.test.js` (5), +1 in `server/initiative.test.js`, +3 in `client/src/data/localDataService.test.js`, +1 in `client/src/utils/monsterEncounter.test.js`. `node --test scripts/monsters/mm-parser.test.mjs server/localMonsters.test.js server/initiative.test.js` → `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '…/scripts/monsters/mm-parser.mjs'`, `Error: Cannot find module './localMonsters.js'`, and for the mm2014 ref `actual: null, expected: { edition: 'mm2014', key: 'mm2014-x' }`. Result: `ℹ tests 22 / ℹ pass 19 / ℹ fail 3`. `npm test` → 4 × `TypeError: loadLocalMonsters is not a function` (the encounter case fails on that too, since the loader is missing), `Tests  4 failed | 542 passed (546)`. Each failure has the stated reason.
- ☑ **GREEN**: with **no local file present** (`ls server/data/local-monsters` → `No such file or directory`): `node --test scripts/monsters/mm-parser.test.mjs server/localMonsters.test.js server/initiative.test.js` → `ℹ tests 46` / `ℹ pass 46` / `ℹ fail 0`; `npm test` → `Test Files  19 passed (19)` / `Tests  546 passed (546)`; `npx vite build` → `✓ built in 2.08s`. Final run with the file present and the extra leak-check test file: `node --test scripts/monsters/mm-parser.test.mjs scripts/monsters/check-no-local-mm.test.mjs server/localMonsters.test.js server/initiative.test.js` → `ℹ tests 49` / `ℹ pass 49` / `ℹ fail 0`; `Tests  546 passed (546)`; `✓ built in 1.95s`.
- ☑ **GITIGNORE**: `.gitignore:21:server/data/local-monsters/	server/data/local-monsters/mm2014.json` and `.gitignore:21:server/data/local-monsters/	server/data/local-monsters/mm2014-report.md`; `git status --porcelain --ignored server/data/local-monsters` → `!! server/data/local-monsters/`.
- ☑ **ROUTE**: `server/server.js:100:app.use('/api/local-monsters', requireLocal, localMonstersRoutes);`; `rg -n "local-monsters" server/campaignServer` → no output (exit 1).
- ☑ **LEAK** (run after the import and before this Log was written): with the file absent → `No local Monster Manual import (server/data/local-monsters/mm2014.json) — nothing to check.` (exit 0). With the file present, after `npx vite build` → `Checked 195 passages from the local import against client/dist, tracked and committable files and staged changes (24 more are printed word for word in the bundled SRD text and were not counted).` / `OK — no Monster Manual text outside server/data/local-monsters/.` (exit 0). `git status --porcelain | grep local-monsters` → nothing (exit 1). `git diff --cached --name-only` → 0 files. A positive control (a synthetic local file in `/tmp` whose "feature" is a sentence copied from a tracked repo file) → exit 1, naming that file. The first run, before the fix described in Notes, exited 1 on 21 SRD-identical passages.
- ☑ **NO-QUOTE**: this Log has pages, names and counts only. Both fixtures start with `# Synthetic test text written for OND; not from any book.` / `<!-- Synthetic test text written for OND; not from any book. -->` (asserted by a test). Every creature and sentence in the fixtures and in the inline test lines is invented. The leak check (exit 0) also covers this file, since it scans untracked, not-ignored files.

**Verify:**
- **Missing file:** with no local file, `cd client && npm test` and `npx vite build` pass, and `/monsters` shows no "MM 2014 (local)" source option.
- **Manual run on this PC** (not part of the suite):
  1. `node scripts/monsters/import-mm2014.mjs` prints its counts (blocks found / written / SRD duplicates / failed / with warnings). Record **only the counts** in the Log.
  2. Restart the app server. In 2014 a non-SRD monster shows the "MM 2014 (local)" badge, and "Goblin" appears once, as SRD 5.1.
  3. Run `npx vite build` with the file present, then `node scripts/monsters/check-no-local-mm.mjs` exits 0. Do not grep `client/dist` for monster names (the shipped spells mention "Beholderkin").
  4. `curl -H 'Host: <lan-ip>:3001' http://<lan-ip>:3001/api/local-monsters` → 403 "Only this computer can do that."; `curl -H 'Host: localhost:3001' http://<lan-ip>:3001/api/local-monsters` → 403 as well.
  5. Add a local MM monster to a scratch-campaign encounter. `rg -c "<one of its action names>" <scratch>/a-camp` finds nothing; only the name, HP, AC and key are stored. Do **not** write the action name into the Log.
  6. A Customize copy of it has the Share code button disabled.
  7. `git status --porcelain` shows nothing under `server/data/local-monsters/`.

**Log:** <!-- pages, entry names and counts only; never MM text -->
**Finished:** 10:12

**Changed:**
- `scripts/monsters/mm-parser.mjs` (new, pure): `linesFromBbox`, `cleanOcrLine` (rules 1–6 plus added rules 7–8, below), `buildVocab`, `rejoinSplitWords`, `fixNumberedList`, `cleanMonsterName`, `findStatBlocks`, `parseStatBlock`, `checkMonster`, `dedupeAgainstSrd`, `parseMonsterLines`.
- `scripts/monsters/mm-parser.test.mjs` (new): 21 tests. `fixtures/mm-synthetic-page.xhtml` and `fixtures/mm-synthetic-blocks.txt` (new, synthetic): 8 invented blocks (Lantern Moth, Brass Kettle Imp, Thornback Wyrm, Gravel Hound, Mire Wisp, Copper Gnat, a nameless one, Goblin).
- `scripts/monsters/import-mm2014.mjs` (new CLI), `scripts/monsters/check-no-local-mm.mjs` (new leak check, pure core exported) and `scripts/monsters/check-no-local-mm.test.mjs` (new, 3 tests).
- `server/localMonsters.js`, `server/localMonsters.test.js` (5 tests), `server/routes/localMonsters.js` (all new); `server/server.js:13,98-100` adds the require and the mount behind `requireLocal`; `.gitignore:19-21` adds the exact two-line entry.
- `server/initiative.js`: `MONSTER_REF_EDITIONS` gains `'mm2014'`. `server/initiative.test.js`: +1 test.
- `client/src/utils/monsters.js`: `LOCAL_MM_SOURCE`, `LOCAL_MM_TITLE` and `LOCAL_MM_NOTE`; `customizeMonster` now uses the constant.
- `client/src/data/localDataService.js`: `loadLocalMonsters` (+3 tests).
- `client/src/utils/monsterEncounter.js`: the `'mm2014'` ref in `monsterRefFor`/`findMonsterByRef` (+1 test).
- `client/src/components/MonsterStatBlock.jsx`: the local badge style and title, and a "Check:" box listing `parseWarnings`.
- `client/src/pages/Monsters.jsx`: local entries in 2014 only, the "MM 2014 (local)" source option only when entries exist, a "check" marker on rows, and the footer note.
- `client/src/components/MonsterPicker.jsx`: local entries under 2014.

**Manual import run on this PC** (`node scripts/monsters/import-mm2014.mjs`, 354-page PDF). Counts only:
- Blocks found: 392. Written (shown in OND): 48. SRD duplicates: 278 (kept with `duplicateOfSrd`, hidden). Failed: 66. With warnings: 14.
- SRD duplicates by method: 192 by name, 68 nameless blocks matched by stats, 18 named blocks whose stats match one SRD entry under another name.
- Failure reasons (one block can have several): name not in the text layer 53; fewer than six ability scores 13 (the cells are missing from the text layer); challenge rating not recognised 2.
- The pdftotext temp folder in `os.tmpdir()` was removed (`ls /tmp/ond-mm-import-*` → no match).

**Manual checks** (test server :3012 `ond-test-a`, rebuilt client, scratch campaign data; the user's :3001 was not touched):
1. Counts above.
2. 2014 list shows `382 monsters` (334 + 48 local). The source filter offers "MM 2014 (local)", there are 48 local badges and the badge title is correct, and the footer note is present. "Goblin" appears once, with the SRD 5.1 badge. Every warned entry (14/14) has a "check" marker. 2024 shows `341 monsters` and 0 local badges. No page errors. Without the file: source options `All sources | SRD | Homebrew`, `334 monsters`, no note, `{"present":false,"entries":[]}`.
3. `npx vite build` with the file present, then the leak check → exit 0 (see LEAK). I did not grep `client/dist` for names.
4. Run against :3012, which serves the same code as :3001. `curl -H 'Host: <lan-ip>:3012' http://<lan-ip>:3012/api/local-monsters` → `HTTP/1.1 403 Forbidden` `{"error":"Only this computer can do that."}`. `-H 'Host: localhost:3012'` over the LAN address → also 403. The campaign server :3015 has no such route (401 without a password; its router has no `local-monsters`).
5. In a scratch encounter I added Goblin Boss (page 167, local) from the picker, which shows it with the local badge. The DM overlay resolves the `mm2014` ref. The stored combatant keys are exactly `_id, ac, bonus, hp, initiative, kind, maxHp, monsterRef, name, order, playerName`. `rg -c -F "<its longest action name>" <scratch>/a-camp` → exit 1 (no match). A scripted scan of its feature names and the first 40 characters of each feature found 0 hits.
6. A Customize copy saved as homebrew has `origin: 'mm2014-local'` and its Share code button is disabled.
7. `git status --porcelain` shows nothing under `server/data/local-monsters/`.

**Notes / deviations:**
- **Gate order.** I drafted `mm-parser.mjs` before its tests. During RED I moved it out of the repo into the scratchpad, so RED ran against a missing module, as the spec states, and moved it back afterwards. Each later heuristic below had its test written first and seen failing.
- **Column split.** A line is left when `xMin < width/2 - 12`, not `< width/2`. Across the book, right-column lines start 0–5 pt left of the middle; a histogram shows an empty gap at -10..-15. Bbox lines in one column within 3 pt of each other's `yMin` merge into one line, so the ability row's cells read as one line.
- **Extra cleanup rules** (each with tests on invented text):
  - rule 7: `/` read as `j`, `J` or `f` in `N/Day`;
  - rule 8: a 1–2 character fragment before a stat label, a label glued to its number, `1/ 2`, a digit-free CR, and `17d1 2`-style split hit dice on the Hit Points line;
  - on score rows: `{`→`(`, `~`→`-`, `(+S)`, a stray `.`/`,` after a score, and all-look-alike scores (`ll`);
  - `CO N`-style split abbreviations.
- **Ability row.** It is parsed from any header row of abbreviations, so wide blocks that split STR–CON and INT–CHA across columns are handled.
- **Missing headings.** In the text layer the ACTIONS and LEGENDARY ACTIONS headings, and many names, are absent. With no ACTIONS heading, actions start at Multiattack or the first weapon/spell attack, with a warning. The "can take N legendary actions" intro opens the legendary section. A run-in ALL-CAPS heading (`SOME LORE. …`) ends the features.
- **Names.** `cleanMonsterName` joins a split drop cap, trims stray punctuation, rejects noise, and warns "name may be misread" on odd characters. For nameless blocks I measured guessing the name from the nearest ALL-CAPS heading: it was right in 10 of the 66 blocks that could be checked, so I rejected it. A block that matches exactly one SRD 5.1 entry on AC, HP and all six scores becomes that SRD duplicate (the SRD entry wins). This covers the 68 nameless and 18 misnamed blocks counted above. Both cases are tested with synthetic SRD records.
- **Leak check.**
  - The plan's version flagged 21 passages in `client/dist/assets/monsters-2014-*.js`. All 21 occur word for word in the parsed SRD data, i.e. CC-BY SRD 5.1 text that MM shares, so they are not leaks.
  - The check now skips passages that the bundled SRD monster or spell text prints, and reports how many it skipped.
  - It decodes `\n`/`\t`/`\"` before matching. Tracked JSON stores line breaks escaped, so a leak containing a line break could have slipped past the plan's version.
  - It also scans untracked, not-ignored files, which a commit could pick up; the plan's version scanned `git ls-files` only.
- **Debug output.** Parser experiments and the debug bbox dump went only to `/tmp/mm-debug/` (= `os.tmpdir()`). It is deleted at the end of the run.
- **Report.** `mm2014-report.md` holds the 66 failed blocks' cleaned text for hand entry as homebrew. It is gitignored with the JSON.

---

## Increment 9: Docs, attribution in README, CHANGELOG
**Status:** done
**Started:** 10:12

**What:** The CHANGELOG entry (the plan's "Docs & changelog" block) under `## vX.X.X — Unreleased` (`CHANGELOG.md:29`); the "Licenses & attribution" section and the "Your own Monster Manual (local only)" paragraph in `README.md`; updates to `Docs/architecture.md`, `client-pages.md`, `client-components.md`, `client-context-hooks-utils.md`, `server.md` and `known-patterns-and-gotchas.md` (including `ond-monster-edition` in the localStorage key list); `styles-and-theming.md` only if a CSS class was added. No version bump.

**Test spec:** n/a: documentation. MM text stays out of every file (binding rule).

**Gates**
- ☑ **GREEN**: `rg -n "Monsters" CHANGELOG.md | head -3` → lines 32, 33, 35 under `## vX.X.X — Unreleased` (line 29). `rg -c "System Reference Document 5.1|System Reference Document 5.2" README.md client/src/data/MONSTERS-LICENSE.md client/src/utils/monsters.js` → 2 / 2 / 2. `rg -n "ond-monster-edition|local-monsters" Docs/known-patterns-and-gotchas.md` → both found (lines 211, 214, 478). The final commands all pass (see the Log).

**Verify:**
- `rg -n "Monsters" CHANGELOG.md | head -3` shows the entry under `## vX.X.X — Unreleased`.
- `rg -n "System Reference Document 5.1|System Reference Document 5.2" README.md client/src/data/MONSTERS-LICENSE.md client/src/utils/monsters.js` finds both statements in all three files.
- `rg -n "ond-monster-edition|local-monsters" Docs/known-patterns-and-gotchas.md` finds both.
- **Final run:**
  - `cd client && npm test`
  - `npx vite build`
  - `node --test server/initiative.test.js server/campaignServer/routes.test.js server/localMonsters.test.js scripts/monsters/convert-srd-monsters.test.mjs scripts/monsters/mm-parser.test.mjs`
  - `node scripts/monsters/build-srd-monsters.mjs --check`
  - `node scripts/homebrew-inbox-check.mjs`
  - `node scripts/monsters/check-no-local-mm.mjs`
  - `rg -n "notType" client/src/pages`, `rg -n "^import" client/src/utils/monsters.js` and `rg -n "local-monsters" server/campaignServer` all come back empty.

**Log:**
**Finished:** 10:16

**Changed:**
- `CHANGELOG.md` — under `## vX.X.X — Unreleased`: `### Added` ×4 (the plan's text verbatim) and `### Changed` ×2 (the plan's line, plus one for the navbar scaling from Increment 4).
- `README.md` — a Monsters key-feature bullet, the "Your own Monster Manual (local only)" section, and "Licenses & attribution" (both SRD statements verbatim, the changes note, `LICENSE` does not cover SRD content, a pointer to the pinned sources). The project tree gains `data/local-monsters/` and `scripts/monsters/`.
- `Docs/architecture.md` — the tree (monster data, `scripts/monsters/`, `server/data/local-monsters/`), a "Monsters" data-flow section, and a key design decision.
- `Docs/client-pages.md` — new `Monsters.jsx` section; the Homebrewer hides monsters; the CampaignView Initiative tab; the Home card.
- `Docs/client-components.md` — Navbar links; `InitiativeTracker` (two modes, DM creature columns, `MonsterOverlay`, old-server tolerance); new `MonsterStatBlock`, `MonsterForm`, `MonsterPicker` and `EditionToggle` sections.
- `Docs/client-context-hooks-utils.md` — `homebrew.js` (`types`, `EQUIPMENT_TYPES`, the monster type); `campaign.js` (`buildShare` allowlist); new `monsters.js` and `monsterEncounter.js` sections; `localDataService.js` (`loadMonsters`, `loadLocalMonsters`).
- `Docs/server.md` — the `/api/local-monsters` mount; the initiative combatant shape and the POST/PATCH bodies; `cleanHp`/`cleanAc`/`cleanMonsterRef`; a new `routes/localMonsters.js + localMonsters.js` section.
- `Docs/known-patterns-and-gotchas.md` — new entries:
  - "Monster data: SRD ships, the Monster Manual never does";
  - "A homebrew monster's creature type is `creatureType`";
  - "Equipment readers ask for `types: EQUIPMENT_TYPES`";
  - "`monsters.js` stays import-free";
  - "2014 multi-entry AC";
  - `ond-monster-edition` in the localStorage keys;
  - the `.nav-links` hidden-overflow measurement.
- `Docs/styles-and-theming.md` — not changed: no CSS class was added (`git status --porcelain -- '*.css'` → nothing).

**Final gate** (plan `## Verification`, run 10:16, local MM file present):
- `cd client && npm test` → `Test Files  19 passed (19)` / `Tests  546 passed (546)`.
- `npx vite build` → `✓ built in 1.97s`, separate chunks `monsters-2014-*.js 602.11 kB` and `monsters-2024-*.js 542.15 kB`.
- `node --test server/initiative.test.js server/campaignServer/routes.test.js server/localMonsters.test.js` → `ℹ tests 51` / `ℹ pass 51` / `ℹ fail 0`.
- `node --test scripts/monsters/convert-srd-monsters.test.mjs scripts/monsters/mm-parser.test.mjs scripts/monsters/check-no-local-mm.test.mjs` → `ℹ tests 39` / `ℹ pass 39` / `ℹ fail 0`.
- `node scripts/monsters/build-srd-monsters.mjs --check` (downloads the pinned sources) → `Check OK: 334 (2014) + 341 (2024) monsters match the committed files.`, exit 0. I first ran it with `--from` and a scratch folder holding a different Open5e file; the sha guard refused that file ("Refusing to use it"), which is correct behaviour. That run is not counted.
- `node scripts/homebrew-inbox-check.mjs` → exit 0 (read-only; `1 item(s)`).
- `rg -n "notType" client/src/pages`, `rg -n "^import" client/src/utils/monsters.js` and `rg -n "local-monsters" server/campaignServer` → all empty (exit 1).
- `node scripts/monsters/check-no-local-mm.mjs` → `OK — no Monster Manual text outside server/data/local-monsters/.`, exit 0. `git status --porcelain` shows nothing under `server/data/local-monsters/`.
- **UI walkthrough** on the test server :3012 (built client) plus :3013 and campaign server :3015, all with scratch data:
  - goblin, azer, archmage, adult red, aboleth, mage, edition persistence, the footer and the navbar at 5 widths: all PASS (`ui-final-inc4.cjs`). "count 2014 = 334" read `382 monsters` because the local file is present (334 + 48). With no file, `334 monsters` was confirmed in Increment 8. Goblin shows as one row, SRD 5.1, with the file present.
  - Bog Hag Test in both editions; absent from the Homebrewer, the Equipment search and the inventory search; Customize, share/import, duplicate, inbox, `?edit=`, delete: 18/18 PASS (`ui-inc5.cjs`).
  - Tracker, two browsers: Goblin ×3, the HP 0 poll, the player view, Adult Red Dragon, the overlay and the old-server shape: 11/11 PASS (`e2e-inc7.cjs`).
  - Local MM: see Increment 8 (badge in 2014 only, footer note, leak check, LAN 403).

**Notes:**
- After the final gate, `server/localMonsters.test.js` was changed to remove its temp folders (`test.after`). It still passes (`ℹ tests 5 / ℹ pass 5`), and the leak check was run again (exit 0).
- **Cleanup:**
  - stopped my test units `ond-test-a` and `ond-test-b`; ports 3012/3013/3015 are free;
  - `ond-claude-resume.service` was not touched;
  - the debug dump `/tmp/mm-debug/` (book text, in `os.tmpdir()`) is deleted;
  - no headless browsers are left.
- The local import (`server/data/local-monsters/mm2014.json` + report) is left in place for the user: gitignored, and served only to this computer.
- No commit, no push, no version bump.

---

## Concerns

1. **CR 0 XP correction (Inc 2): a real trap.** The plan says the converter replaces 2014 XP "when the source XP disagrees with `XP_BY_CR[cr]`". SRD 5.1 prints **10 XP** for many CR 0 creatures, and `XP_BY_CR[0]` is listed as "0 (or 10)". A plain `!==` check would therefore "correct" dozens of records rather than the expected 4. The converter must decide with `xpMatchesCr`; the spec pins this with a CR 0 / 10 XP case.
2. **Helpers the plan's tests rely on but never name:**
   - the sha check (Inc 2; suggested: `checkSha256`);
   - the Duplicate helper (Inc 5; suggested: `duplicateMonsterRecord` in `monsters.js`);
   - the shape of `dedupeAgainstSrd`'s second argument (Inc 8; it needs the SRD key, not just names).

   These are naming gaps, not re-slicing.
3. **Testability additions, flagged as incrementer recommendations:**
   - Inc 4 has no assertable logic as planned. The spec moves the stat-block formatting and the page's edition merge into pure exports in `monsters.js` (`formatModifier`, `formatInitiative`, `formatAbility`, `monstersForEdition`).
   - Inc 7 likewise gains `encounterSupportsHp`.

   If the user prefers to keep the plan's exact export list, Inc 4 falls back to `Test: n/a` with the UI and navbar checks as verification.
4. **`loadLocalMonsters` cache vs. tests (Inc 8).** The per-page-session cache means test cases must pass `refresh: true`, or the first case's result leaks into the rest. The plan does not say whether a failed fetch (`[]`) is cached for the session. If it is, a server restarted after page load needs a page reload, which the plan accepts ("needs a server restart the first time").
5. **`normalizeMonster` string features (Inc 1).** The plan says string entries "come out as `{ name, desc }`" but not which field the string goes to. The spec recommends name (matching the feat/feature normalisation elsewhere); the executor pins whichever is implemented.
6. **Open5e expected count 331 (Inc 2)** cannot be checked offline. It does not obviously match "323 creatures + forms joined to the base". The build asserts it, so a wrong number fails loudly at generation time rather than silently. Confirm it when the file is first downloaded.
7. **Plan formatting nit (Inc 8 Verify):** the parsing/dedupe/reader/allowlist bullets sit under the "Route gate" bullet in the plan. They belong to the `node --test` run, and this document places them there.
8. **Line drift (checked 2026-12-07):** all `file:line` references resolve. Minor offsets: the `CHANGELOG.md` Unreleased heading is at line 29 (the plan says 28); `validateHomebrew` ends at `:270`; the Home cards array spans `:102-108`. None affects the work.
