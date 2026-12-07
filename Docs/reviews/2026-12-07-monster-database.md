# Review: monster database (SRD 5.1 + 5.2), initiative integration, local-only Monster Manual import

**Date:** 2026-12-07
**Scope:** working-tree diff vs `0decb1a` (v1.12.0): 29 tracked files changed plus new `client/src/pages/Monsters.jsx`, `client/src/components/{MonsterStatBlock,MonsterForm,MonsterPicker,EditionToggle}.jsx`, `client/src/utils/{monsters,monsterEncounter}.js` (+ tests), `client/src/data/monsters-2014.json` / `monsters-2024.json` / `MONSTERS-LICENSE.md`, `scripts/monsters/`, `server/localMonsters.js`, `server/routes/localMonsters.js` (+ tests)
**Plan:** `Docs/plans/2026-12-07-monster-database.md` (tracking: `Docs/increments/2026-12-07-monster-database.md`, 9/9 done)
**Agents:** reviewer, DNDAuditor
**Verdict:** one HIGH, which the orchestrator checked against the code. It is a form-state bug that can also drop the "local Monster Manual" mark from a saved copy, which re-enables its share code. The leak checker under-covers (MEDIUM). DNDAuditor found the rules logic correct in both editions; its findings are source-data oddities and one gap the user had already chosen to defer.

**Checks run at review time (re-run by the orchestrator):**
- client `vitest`: 546/546 (19 files)
- server + scripts `node --test server/*.test.js server/campaignServer/*.test.js scripts/*.test.js scripts/monsters/*.test.mjs`: 263/263
- `vite build`: clean (separate `monsters-2014` / `monsters-2024` chunks)
- `node scripts/monsters/build-srd-monsters.mjs --check`: exit 0
- `node scripts/monsters/check-no-local-mm.mjs`: exit 0. Nothing staged; `server/data/local-monsters/` is ignored by git (`.gitignore:21`). This check has a coverage gap; see MEDIUM 1.
- The executor's E2E on scratch ports 3012/3013/3015 passed every case. The `/api/local-monsters` 403 checks ran against the test server on :3012.

## Findings

### HIGH
- **[CONFIRMED · reviewer, verified by orchestrator]** `client/src/pages/Monsters.jsx:298` (with `:156-161` and `:240-245`): a reused editor form keeps the previous monster's contents while `base` changes.
  - **Cause:**
    - `<MonsterForm key={editor.editingId || editor.title}>` is keyed by its title, and every Customize uses the title `Customize ${m.name}`.
    - `MonsterForm` takes its state once (`useState(initial)`, `MonsterForm.jsx:74`).
    - `changeEdition` does not close the editor.
    - So a second Customize of a monster with the same name keeps the first form's contents, while `editor.base` becomes the new draft. `save()` then runs `formToMonster(form, base)`, which takes `origin` from `base` only.
  - **Failure case (wrong data):** 293 names exist in both SRD editions.
    1. Customize 2014 Goblin.
    2. Switch to 2024 and Customize Goblin.
    3. The form still shows the 2014 Goblin's stats and edition.
  - **Failure case (Monster Manual text becomes shareable):** 4 local Monster Manual entries share a name with an SRD 5.2 monster (counts only).
    1. Customize the local entry in 2014.
    2. Switch to 2024 and Customize the SRD 5.2 monster with that name.
    3. Save. The record holds Monster Manual feature text but has no `origin`, so `canShareMonster` is true and Share code is enabled.
  - **Fix:**
    - Key each opening of the editor uniquely, with a `seq` counter in the `editor` state: `key={editor.seq}`.
    - Close the editor in `changeEdition`.
    - Add a test that `origin` survives when the form was filled from a local Monster Manual draft.

### MEDIUM
- **[CONFIRMED · reviewer, verified by orchestrator]** `scripts/monsters/check-no-local-mm.mjs:16,30`: the leak check skips most of the book text it should guard.
  - **Cause:**
    - It skips every `duplicateOfSrd` entry (`:30`).
    - It takes only feature `desc` of 40 or more characters (`MIN = 40`) and never `description`.
    - It never reads `mm2014-report.md`.
  - **What goes unchecked (counts only):**
    - 491 non-SRD passages in the 278 duplicate entries;
    - 15 shorter feature texts in the shown entries;
    - the report's 66 failed blocks, which hold the raw book text.
  - **Failure case:** paste a failed block from the report into a tracked doc; the check still prints "OK".
  - **Fix:**
    - Drop the duplicate skip; the existing SRD-identical filter already exempts shared passages.
    - Add `description`.
    - Add sentences of 40 or more characters from the report's fenced blocks.
    - In the README, say that a monster typed in by hand from the report is ordinary homebrew and can be shared.

### LOW
- **[CONFIRMED · DNDAuditor; downgraded from MEDIUM, the user deferred it]** `scripts/monsters/convert-srd-monsters.mjs:213`, `MonsterStatBlock.jsx:100`: 2024 Legendary Action Uses are `null` for all 32 legendary 2024 records.
  - The stat block shows legendary actions with no "3 (4 in Lair)" count.
  - The user chose (plan, Open question 6) to leave it for the combat menu. It is recorded here so it is not forgotten.
- **[PLAUSIBLE · DNDAuditor, upstream data]** Five 2014 records have a passive Perception that does not match their skills: Black Bear, Swarm of Ravens, Half-Red Dragon Veteran, Blink Dog and Spider.
  - **Fix:** add the parser's passive-Perception consistency check to `convertEdition` warnings, and patch the confirmed cases in the converter.
- **[PLAUSIBLE · DNDAuditor, upstream data]** 2024 Young White Dragon: the INT save is +2, but INT 6 (−2) with PB +3 gives +1. It is the only save in either file that is not modifier + PB. **Fix:** a converter warning for this mismatch.
- **[PLAUSIBLE · DNDAuditor]** `MonsterStatBlock.jsx:133` / `formatInitiative`: 2014 stat blocks show "Initiative +X (10+X)". The value is right, but 2014 books print no Initiative line. **Fix:** show "(10+X)", or the whole line, only for 2024.
- **[CONFIRMED · DNDAuditor]** `monsterEncounter.js:13-17`: `rollMonsterHp` returns 1 for an unparseable formula. **Fix:** fall back to `monster.hp` when the formula has no dice.
- **[PLAUSIBLE · DNDAuditor]** `monsters.js:79` `HP_FORMULA_RE` accepts only an ASCII `+`/`-`, so a Unicode minus from OCR gives a spurious parser warning. **Fix:** normalise `−`/`–` before the check.
- **[CONFIRMED · reviewer]** `InitiativeTracker.jsx:270-273` with `monsterEncounter.js:330-333`: clearing the only HP value hides the HP column for good.
  - **Failure case:** a Custom creature has HP and no AC. Clear its HP: PATCH `{hp:null}` gives `encounterSupportsHp` false, and every HP box disappears.
  - **Fix:** ignore `null` in `setHpFor`, or drop `allowEmpty` on the row's HP box.
- **[PLAUSIBLE · reviewer]** `MonsterForm.jsx:160`: `value={form.cr ?? 0}` shows CR 0 when `cr` is null (reachable from an inbox file or share code without `cr`). Save then fails, and choosing "0" fires no change. **Fix:** `form.cr ?? ''` with an empty "—" option.
- **[CONFIRMED · reviewer]** `README.md` ("Your own Monster Manual") and `CHANGELOG.md:35` say nothing from the book is uploaded. Adding a local entry to initiative does upload its name, HP, AC and the key `mm2014-<slug>`, which is the design. **Fix:** "no stat-block text; only the name, HP, AC and a reference key".
- **[CONFIRMED · reviewer]** `Docs/increments/2026-12-07-monster-database.md:402,638`: the increment log names session scratchpad paths (`/tmp/claude-1000/...`). Harmless noise in a committed file. **Fix:** drop or genericise those lines.

### Notes (no action)
- 2024 Archmage keeps 8,000 XP (CR 12 is 8,400 in the table). The planner checked that the SRD 5.2 PDF prints 8,000. DNDAuditor's recollection of 8,400 is unverified, so the value stays.
- The parser's "HP constant = N × CON mod" check stays a warning, which is correct; some official creatures legitimately break it.

## Verified correct (both agents)
- **Rules logic:**
  - CR→XP (CR 0 = 0 or 10), `pbForCr` (0 mismatches over 675 records), `abilityMod`, and `hpAverage` (every record's HP matches its formula);
  - HP rolling (minimum 1);
  - initiative: 2014 from DEX, 2024 from the printed bonus with DEX as the fallback, one shared roll per group, and a typed 0 wins;
  - multi-entry AC: Azer 17, Lizardfolk 15, Mage 12 with the note "15 with mage armor";
  - usage labels, and 2024 spell text "(level N version)";
  - the four 2014 XP corrections.
- **Monster Manual boundary:**
  - no `import`/`import.meta.glob` of local monsters, so none of it is in `client/dist`;
  - `/api/local-monsters` sits behind `requireLocal` on :3001 only and is not mounted on the campaign server;
  - the importer's temp files go to `os.tmpdir()`;
  - parser fixtures carry the synthetic-provenance header, which a test checks.
- **Campaign boundary:**
  - `buildShare` uses the `[...EQUIPMENT_TYPES, 'spell']` allowlist;
  - combatants store only `hp`/`maxHp`/`ac`/`monsterRef`, added only when set;
  - old servers and clients are tolerated (`encounterSupportsHp`, and an old `readHomebrew` hides `type: 'monster'`).
- **React and project rules:**
  - all new components are at module scope, and every number field is a `NumInput`;
  - hooks come before returns, and async loads have `alive` guards;
  - the overlay is `position: fixed`, and grids use `minmax(0, 1fr)`;
  - every write path uses `readHomebrewRaw()`;
  - `monsters.js` is import-free.

## Project requirements
- CHANGELOG Unreleased has Added / Changed entries. The version is not bumped (still v1.12.0), as required.
- Docs updated: architecture, server, client-pages, client-components, client-context-hooks-utils, known-patterns-and-gotchas, README, `server/data/homebrew-inbox/README.md`, and `client/src/data/MONSTERS-LICENSE.md` (new).

## Resolution (2026-12-07, same day)
- **HIGH, form reuse:** `openEditor(prev, fields)` in `monsters.js` gives every opening a new `seq`, and `Monsters.jsx` keys `MonsterForm` by `editor.seq`. The editor stays open across an edition switch (an open homebrew edit is not thrown away); the bug was only the stale key. Tests: a new `seq` per opening with the same title, and a form filled from a local Monster Manual draft saves with `origin` and cannot be shared. New gotcha: "Key a reusable form by its opening, never by its title". Not re-checked in a browser.
- **MEDIUM, leak check coverage:** `check-no-local-mm.mjs` now matches sentence by sentence (40+ characters) over every entry's feature text and description, the hidden SRD duplicates included, plus the fenced blocks of `mm2014-report.md`. It checks 1,772 passages, up from 195. The wider check found one false positive: SRD 5.1's legendary-actions intro sentence, which `MonsterStatBlock` writes itself. That sentence is now exempt as `SRD_BOILERPLATE`. The README says a monster typed in from the report is ordinary, shareable homebrew. 5 new tests.
- **LOW, source data:** `SOURCE_FIXES` in the converter pins each correction, checked against a second source:
  - 2014, against the printed stat blocks: Black Bear Perception +3, Swarm of Ravens Perception +5, Half-Red Dragon Veteran Athletics +5 and Perception +2, Blink Dog passive Perception 13, Spider passive Perception 10.
  - 2024, against Open5e's transcription: the Young White Dragon's INT save is dropped (not proficient, −2).

  `consistencyWarnings` now reports any passive-Perception or save mismatch at build time; none remain. Both data files were regenerated, and `--check` passes.
- **LOW, initiative display:** `formatInitiative` shows only the modifier for 2014 (`+2`) and `+X (10+X)` for 2024 and homebrew.
- **LOW, HP rolling:** `rollMonsterHp` returns `null` for a formula without dice, so rolled HP falls back to the printed HP.
- **LOW, parser minus sign:** the parser turns `−`/`–` in the HP formula into `-`.
- **LOW, cleared HP:** clearing a tracker HP box sends nothing.
- **LOW, missing CR:** `MonsterForm`'s CR select has a "—" option for a missing CR.
- **LOW, wording:** README and CHANGELOG now say adding a local entry to initiative sends its name, HP, AC and a reference key. The CHANGELOG lists the data corrections.
- **LOW, increment log:** the scratchpad screenshot paths are removed from the log.
- **After the fixes:**
  - client vitest: 551/551;
  - node --test: 270/270;
  - `vite build`, `build-srd-monsters.mjs --check` and `homebrew-inbox-check`: clean;
  - leak check: OK.

## Not addressed
- **2024 Legendary Action Uses** stay `null`. The user deferred them to the combat menu (plan, Open question 6).
