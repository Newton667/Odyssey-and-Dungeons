# Monster Database (SRD 5.1 + SRD 5.2) with Initiative Tracker Integration, plus a local-only Monster Manual 2014 import

**Status:** Draft
**Created:** 2026-12-07
**Scope:**
- **Ships in the repo:**
  - a bundled, searchable monster database for both editions (SRD 5.1 = 2014, SRD 5.2 = 2024);
  - a Monsters page with stat blocks and a 2014/2024 switch;
  - homebrew monsters (create, edit, duplicate, import, share code, homebrew inbox);
  - adding monsters to the campaign initiative tracker (numbered copies, initiative rolled from the monster's modifier, HP and AC filled in).
- **This PC only:** an importer script that reads the user's own 2014 *Monster Manual* PDF and writes a **gitignored, local-only** monster file that the app shows when present. It is never committed, never bundled into the client build, and never sent to the campaign server.
- **Out of scope:**
  - the combat menu (damage/heal buttons, conditions, attack and damage roll buttons on stat blocks, legendary-action counters);
  - monster portraits, encounter building and XP budgets;
  - any 2024 *Monster Manual* import (the user has none; 2024 stays SRD 5.2 only);
  - the version bump (the push decides it).

## Goal

The DM wants "a database of all enemies from the edition we use" for the initiative tracker now and a combat menu later. Only the openly licensed SRD sets can ship (decided by the user): SRD 5.1 (2014) and SRD 5.2 (2024), both CC-BY-4.0, as local JSON.

A new **Monsters** page lists them with search and filters (CR, type, size, source), an edition switch and full stat blocks. Homebrew monsters live alongside them.

In a campaign, the DM picks a monster in the Initiative tab and chooses how many. The copies enter the fight as "Goblin 1", "Goblin 2", …, with initiative rolled from the monster's modifier and HP and AC filled in.

**Local Monster Manual (user decision, added 2026-12-07).** The user owns the 2014 *Monster Manual* PDF and chose a **local-only** import of it. A script in the repo (code only) turns the PDF's OCR text into monster records on this PC. The app shows them, labelled **"MM 2014 (local)"**, next to the SRD entries. When the file is absent, the app works exactly as without it.

The data schema already carries what the later combat menu needs: attack bonus, damage dice and types, save DCs, and recharge/per-day usage.

## Current state

**Local data.** Built-in spells and equipment are static JSON imported at module load by `client/src/data/localDataService.js:1-2`. Search is literal (`containsText`, `:6`). The getters return copies (`:35-46`), which is the fix for gotcha "Never hand out a module's own data array — return a copy". `spells.json` (648 KB) sits in the main bundle. There is no monster data anywhere. `client/vite.config.js` has no special config, and Vite code-splits a dynamic `import()` of a JSON file by default.

**Routing and navigation.** Routes are in `client/src/App.jsx:53-66` and imports in `:7-18`. The navbar link list is `client/src/components/Navbar.jsx:4-11`: six links, plus the conditional "My Sheet" at `:72-90` and Settings at `:94-113`. The Home cards are at `client/src/pages/Home.jsx:103-107`. Adding a link is exactly what the navbar-overflow gotcha warns about ("Horizontal overflow containment clips", the "Count the conditional links" paragraph).

**Initiative (server).** The pure rules are in `server/initiative.js`:
- `cleanInitiative`/`cleanBonus`/`cleanName` (`:15-30`);
- `npcNames(name, count, existingNames)` (`:95-108`): "Goblin 1..N", continuing past existing names, at most `MAX_GROUP = 20` (`:9`);
- `encounterView` (`:111-124`): whitelists `_id, name, kind, playerName, initiative, bonus`.

The endpoints are in `server/campaignServer/routes.js`:
- `POST /:id/encounter/combatants` (`:334-354`) takes `{ name, count?, initiative?, bonus? }`, and the group shares one initiative.
- `PATCH /:id/encounter/combatants/:cid` (`:356-364`) takes `{ initiative?, name?, bonus? }`.

A combatant carries **no HP or AC** today.

**Initiative (client).** `client/src/components/InitiativeTracker.jsx` has:
- `CombatantRow` (`:12-54`, module scope);
- `AddCreatureForm` (`:58-96`, module scope; a blank initiative becomes `quickD20(bonus)`);
- `rollFor` (`:151-162`): the DM's roll for a creature is a quiet `quickD20`.

Supporting code:
- `quickD20` is in `client/src/utils/campaign.js:233-235`.
- `encounterApi` is in `client/src/utils/campaignApi.js:87-102`; `add`/`update` pass the body through untouched.
- `isDm` is decided at `client/src/pages/CampaignView.jsx:236` (`players[].role === 'dm'`), and the tracker is rendered at `:326-327`.

There is no server-side role check (`Docs/client-components.md:104`).

**Homebrew.** Everything goes through `client/src/utils/homebrew.js`. That module has **no imports at all**, which is why the plain-Node `scripts/homebrew-inbox-check.mjs` can import it (verified: exit 0). The parts this plan touches:
- `HOMEBREW_TYPES` (`:57`) and `TYPE_FIELDS` (`:66-78`);
- `readHomebrew(opts)` with `type`/`notType` (`:101-111`);
- `normalizeHomebrewItem` (`:172-195`; an unknown `type` returns `null`, so an older app hides a monster record and its raw write path keeps it);
- `pruneToType` (`:202-218`), `validateHomebrew` (`:235-277`) and `sanitizeImported` (`:390-411`, 64 KB cap).

**Collision:** on a homebrew record, `type` is the record kind, so a monster's creature type cannot live under `type`.

Equipment readers that would pick up monsters, all `readHomebrew({ notType: 'spell' })`: `client/src/pages/Equipment.jsx:103` and `client/src/pages/CharacterSheet.jsx:543` and `:564`.

`Homebrew.jsx` reads `readHomebrew()` unfiltered (`load()`, `:266-276`), and its form knows only the five `TYPES` (`:20-26`). `buildShare` (`client/src/utils/campaign.js:97-123`) uploads homebrew whose **name** a character references (`referencedNames`, `:81-88`). A homebrew monster that shares a name with an inventory item would therefore go to the campaign server.

**Homebrew inbox.** `server/homebrewInbox.js` and `client/src/utils/homebrewInbox.js` are generic over `HOMEBREW_TYPES` (`:55-57`). Only the Homebrewer polls (`Homebrew.jsx:282-301`). The inbox route is mounted at `server/server.js:95-96`, and its format is in `server/data/homebrew-inbox/README.md`.

**App server exposure (matters for the Monster Manual data).**
- The :3001 server listens on every interface (`server/server.js:193`, `app.listen(PORT)`).
- It serves `client/dist` with `express.static` whenever that folder exists (`:48-51`), with no auth.
- `requireLocal` (`server/localOnly.js:55-58`) restricts a route to this computer and answers 403 "Only this computer can do that." otherwise.
- Unknown `/api/*` paths answer a JSON 404 (`server.js:183`).
- `.gitignore:4` ignores `*.pdf`, and `:13-18` hold the existing local-data entries.

**Helpers.** `modVal` is in `client/src/utils/dndHelpers.js:7`, but that module has extensionless imports (`:1-3`) that plain Node cannot resolve. `parseDiceFormula` (`client/src/utils/diceFormula.js:16`) has no imports. `NumInput` (`allowEmpty`) is at `client/src/components/NumInput.jsx:5`.

**The Monster Manual PDF.** `/mnt/Stuff/Stuff/DND/OND/Monster Manual.pdf`: 354 pages, the 2014 MM, gitignored by `.gitignore:4` (verified with `git check-ignore`).
- **Text layer:** a scan with an OCR layer, in two columns, with lore between stat blocks.
- **OCR errors seen:** `lnt` for INT, `(l0d8)`, `11 ,500 XP`, split words (`fa iled`, `Th is`), `7.` for a list's `1.`, `GO ft.` for 60 ft., `80f320` for 80/320, `(- 1)`, and small-caps names in mixed case.
- **Layout varies:** page widths differ (569 pt on a stat-block page against 612 pt on page 1), and a stat block's name line can be missing from the OCR layer.
- **`pdftotext -layout`** puts the columns side by side, and a half-page crop leaks the other column's first letters. **`pdftotext -bbox-layout`** gives every line with coordinates, which splits columns cleanly.
- **Tooling:** poppler `pdftotext` 26.01 is installed on this PC.

**SRD data quirks found while researching.**
- The 5e-bits XP for four 2014 records (Brass Dragon Wyrmling, Deep Gnome, Dretch, Riding Horse) and one 2024 record (Archmage, 8,000 at CR 12) differ from the CR→XP table. The SRD 5.2 PDF itself prints 8,000 for that one.
- The HP average formula `floor(N*(M+1)/2) + K` matches all 334 SRD 5.1 records.

## Approach

**SRD data source (researched and verified on 2026-12-07; there is no `Docs/research/` document for this topic).**
- **SRD 5.1 and SRD 5.2 stat blocks** come from the 5e-bits project (MIT code with SRD content). The old `5e-bits/5e-database` repo was archived on 2026-10-02. Its data now lives in `5e-bits/5e-srd-api` under `packages/5e-database/src/{2014,2024}/en/5e-SRD-Monsters.json`. Pinned at commit `a2a71c47850b401b1b125c3fddae12aa1e83e4f9`:
  - **2014:** 334 records (316 creatures + 18 lycanthrope/vampire form entries), sha256 `51edf634e1a9abefa259895b0799e22a788606df56f56e03fe24e130c76c2000`.
  - **2024:** 341 records (323 + 18 forms), sha256 `71c37d1a8ec3a91180fc9f416ed3b0f39bc634d45bd687bd4c39159b3ba8a284`.
- **SRD-only check.**
  - **2014:** the list matches Open5e's SRD 5.1 list apart from naming (Drow, Deep Gnome) and Open5e's Donkey.
  - **2024:** the list matches SRD 5.2's monster chapter, and the text is 5.2 text.
  - **No Monster Manual creatures:** a scan for Beholder, Mind Flayer, Displacer, Githyanki, Yuan-ti, Slaad, Kuo-toa and Umber Hulk found none.
  - **Version:** the 2024 file lacks *Octopus*, which SRD **5.2.1** added (a word diff of the official PDFs shows it), so the data is **SRD 5.2**.
- **2024 initiative modifiers.** The 5e-bits 2024 file has no initiative field. The SRD 5.2 printed value differs from the DEX modifier for **118 of 341** records (Adult Red Dragon DEX 10 → +12; Aboleth DEX 9 → +7). One extra pinned file supplies only that number:
  - **File:** Open5e `open5e/open5e-api`, `data/v2/wizards-of-the-coast/srd-2024/Creature.json`, commit `50dbe59810ddfeed79b74ee8b434f57202f09ef5`, sha256 `9069f262a1e447efcf191079a52f48708f2d4e64bbb77deb2e8cb2c5e9d9d78d`, field `initiative_bonus`.
  - **Join:** by key; forms use their base creature. Coverage is 341/341.
  - **Spot-checked against the SRD 5.2 PDF:** Aboleth +7, Adult Red Dragon +12, Mage +2.
- **Not chosen:**
  - Open5e as the primary source: its data is split over four relational files.
  - Parsing the SRD PDFs: the columns interleave.

**SRD conversion.** A committed, reproducible Node script (`scripts/monsters/`):
1. downloads the three pinned URLs and refuses any whose sha256 differs;
2. converts each record into OND's monster schema;
3. validates each one with the app's own `validateMonster`;
4. writes `client/src/data/monsters-2014.json` / `monsters-2024.json` (one record per line, sorted, deterministic) and a license note.

`--check` regenerates in memory and compares with the committed files. Downloads are untrusted input: they are only `JSON.parse`d and never committed.

**App shape.**
- **Loading:** SRD monster data is lazy-loaded (`loadMonsters(edition)`, a cached dynamic `import()`).
- **Shared module:** schema helpers sit in a new **import-free** `client/src/utils/monsters.js`, which `homebrew.js`, the plain-Node inbox check and the converters can all load.
- **Homebrew monsters:** a new homebrew type `'monster'` in `ond-homebrew`, which reuses share codes, the inbox, the raw/normalised split and downgrade safety. The creature type is stored in **`creatureType`**.
- **Leak guards:** equipment readers switch to an explicit `EQUIPMENT_TYPES`, and `buildShare` excludes monsters.
- **Campaign server:** stores per combatant only `hp`, `maxHp`, `ac` and an opaque `monsterRef` `{ edition, key }`, and never monster data.
- **Rejected:** a separate homebrew key (duplicated plumbing), and keeping 2024 initiative at DEX (wrong for a third of 2024 monsters; see Open questions).

**Local Monster Manual import (separate increment; the SRD work never depends on it).**
- **Parsing:** `scripts/monsters/import-mm2014.mjs` runs `pdftotext -bbox-layout`, puts each line in a column by its x position against that page's own width, reads left then right, cleans known OCR errors, finds and parses stat blocks, runs consistency checks, and drops entries whose name matches an SRD 5.1 monster.
- **Output (local only):**
  - `server/data/local-monsters/mm2014.json`;
  - a hand-fix report `server/data/local-monsters/mm2014-report.md`;
  - both inside a new gitignored folder.
- **Loading:** through a new **loopback-only** endpoint `GET /api/local-monsters` (`requireLocal`) on the local app server. The client fetches it and gets an empty list when the file or the route is missing.

**Why a server route and not a client file.** A file under `client/src/data/` fails one way or another:
- **Static `import`:** breaks the build when the file is missing.
- **`import.meta.glob` (or any bundling):** handles a missing file, but bakes the MM text into `client/dist/assets/*.js`. `server.js:48-51` serves that folder to anyone on the LAN with no auth (the server listens on every interface, `:193`), and the file would ship with any build copied off this PC. It also needs a Vite reload after each import.

The route has none of these problems. Nothing is bundled, a re-import shows up on the next page load, and `requireLocal` keeps it to this computer, the same as the campaign proxy.

## Increments

### Increment 1: Monster schema module (pure, import-free)
**Status:** not active
**What:** Add `client/src/utils/monsters.js`: the single monster record shape for SRD, homebrew and local data, with its normaliser, validator, CR/XP tables, initiative modifier, filters, attribution strings and edition preference. No UI uses it yet.
**Where:** `client/src/utils/monsters.js` (new), `client/src/utils/monsters.test.js` (new).
**Details:**
- **No `import` statements at all.** The module is loaded by `homebrew.js` (plain Node via `scripts/homebrew-inbox-check.mjs`) and by both converters. Use a local `abilityMod = (s) => Math.floor((Number(s) - 10) / 2)` (do not import `modVal`: `dndHelpers.js:1-3` has extensionless imports).
- **Record shape:**
  ```js
  {
    key: 'goblin',               // SRD: source index; homebrew: _id; local MM: 'mm2014-<slug>'
    name: 'Goblin',
    edition: '2014',             // '2014' | '2024' | '' (homebrew: shown under both)
    source: 'SRD 5.1',           // 'SRD 5.1' | 'SRD 5.2' | 'Homebrew' | 'MM 2014 (local)'
    size: 'Small',               // free text ('Medium or Small' exists in 2024)
    creatureType: 'humanoid',    // NOT `type` — on homebrew records `type` is 'monster'
    subtype: 'goblinoid',
    alignment: 'neutral evil',
    ac: 15, acNote: 'leather armor, shield',
    hp: 7, hpFormula: '2d6',
    speed: { walk: 30, fly: 0, swim: 0, climb: 0, burrow: 0, hover: false },
    abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 },
    initiative: null,            // printed modifier; null → DEX modifier
    saves: { dex: 4 }, skills: { stealth: 6 },
    vulnerabilities: [], resistances: [], immunities: [], conditionImmunities: [],
    senses: { darkvision: 60, blindsight: 0, tremorsense: 0, truesight: 0 },
    passivePerception: 9, languages: 'Common, Goblin',
    cr: 0.25, xp: 50, xpInLair: null, pb: 2,
    traits: [], actions: [], bonusActions: [], reactions: [], legendaryActions: [],
    legendaryUses: null,
    description: '', gear: '', forms: [],
    // optional, local import only: page, parseWarnings: [], duplicateOfSrd: ''
    // optional, homebrew copies: origin: 'mm2014-local'
  }
  // Feature: { name, desc, attackBonus?, damage?: [{ dice, type }],
  //            dc?: { ability, value, success }, usage?: { kind:'recharge', min }
  //            | { kind:'perDay', times } | { kind:'rest', rests:[...] } }
  ```
- **Exports:**
  - **CR and XP:**
    - `CR_VALUES` (`[0, 0.125, 0.25, 0.5, 1 … 30]`), `crLabel`, `parseCr`;
    - `XP_BY_CR`: the standard table. 0→0 (or 10), 1/8→25, 1/4→50, 1/2→100, 1→200, 2→450, 3→700, 4→1,100, 5→1,800, 6→2,300, 7→2,900, 8→3,900, 9→5,000, 10→5,900, 11→7,200, 12→8,400, 13→10,000, 14→11,500, 15→13,000, 16→15,000, 17→18,000, 18→20,000, 19→22,000, 20→25,000, 21→33,000, 22→41,000, 23→50,000, 24→62,000, 25→75,000, 26→90,000, 27→105,000, 28→120,000, 29→135,000, 30→155,000;
    - `xpMatchesCr(cr, xp)` (CR 0 accepts 0 or 10).
  - **HP:** `hpAverage(formula)` → `floor(N*(M+1)/2) + K` or `null` (the formula matches all 334 SRD 5.1 records).
  - **Initiative:** `initiativeModifier(m)`: `Number.isFinite(m.initiative) ? m.initiative : abilityMod(m.abilities.dex)`.
  - **Usage:** `usageLabel(usage)` gives `'Recharge 5–6'`, `'Recharge 6'`, `'3/Day'` or `'Recharges after a Short or Long Rest'`.
  - **`normalizeMonster(raw)`:** tolerant and never throws; returns `null` without a non-empty `name`.
    - Numbers are coerced with `Number.isNaN` checks, never a falsy fallback.
    - Missing arrays and objects are filled.
    - Feature entries may be strings or objects and come out as `{ name, desc }`.
    - It keeps the optional `page`, `parseWarnings`, `duplicateOfSrd` and `origin`.
  - **`validateMonster(m)`** → `{ ok, errors, warnings }`.
    - **Blocking errors:**
      - name missing;
      - `ac` not an integer 1–30;
      - `hp` not an integer 1–9999;
      - any ability not an integer 1–30;
      - `cr` not in `CR_VALUES`;
      - a non-empty `hpFormula` that does not match `/^\s*\d*d\d+(\s*[+-]\s*\d+)?\s*$/`;
      - `initiative` neither null nor an integer −10..30;
      - a feature without a name.
    - **Warnings:**
      - no actions;
      - `!xpMatchesCr`;
      - `hpAverage(hpFormula) !== hp`.

      Warnings, because SRD 5.2 itself prints one XP outlier (Archmage, 8,000 at CR 12) and a homebrew HP may differ on purpose.
  - **`normalizeMonster` edition default:** a missing or unknown `edition` normalises to `''` (shown under both editions), never `'2014'`, so inbox and imported homebrew without the field stays visible in 2024.
  - **`canShareMonster(record)`:** pure; `false` when `record.origin === 'mm2014-local'`, else `true`. The Share button (Increment 5) uses it.
  - **Filtering and sorting:**
    - `filterMonsters(list, { search, creatureType, size, crMin, crMax, source })`: literal `includes` search (gotcha "Never build a RegExp from text the user typed"); size matches when the size text contains the option;
    - `sortMonsters(list, 'name'|'cr')` returns a new array.
  - **Attribution:** `SRD_ATTRIBUTION = { '2014': …, '2024': … }`, verbatim (see Rules & data notes), plus `MONSTER_CHANGES_NOTE`.
  - **Edition preference:** `getMonsterEditionPref()` / `setMonsterEditionPref(e)` use key `ond-monster-edition` (`'2014'` default), with try/catch so Node without `localStorage` works.

**Verify:** `cd client && npx vitest run src/utils/monsters.test.js` passes. Tests:
- `crLabel(0.125) === '1/8'`;
- `initiativeModifier`: DEX 14 with `initiative: null` → 2, `initiative: 12` → 12, `initiative: 0` → 0;
- `hpAverage('7d10+21') === 59`, and `hpAverage('19d12 + 133') === 256`;
- `xpMatchesCr(0.25, 50)` is true, and `(0.25, 25)` is false;
- `validateMonster` rejects `ac 0`, `hp ''`, `cr 0.3` and `hpFormula 'abc'`; a CR/XP mismatch is a warning only;
- `filterMonsters` with search `'+'`, `'('` or `'.'` does not throw;
- `normalizeMonster({ name: 'X' }).edition === ''`;
- `canShareMonster({ origin: 'mm2014-local' })` is false, and `canShareMonster({})` is true;
- the `SRD_ATTRIBUTION` strings are pinned exactly.

`rg -n "^import" client/src/utils/monsters.js` returns nothing.

### Increment 2: SRD conversion script, generated data and lazy loader
**Status:** not active
**What:** Commit the reproducible SRD converter with pinned sources, generate both monster JSON files, and add `loadMonsters(edition)`.
**Where:**
- **Converter** (all new, in `scripts/monsters/`):
  - `srd-sources.json`;
  - `convert-srd-monsters.mjs` (pure);
  - `convert-srd-monsters.test.mjs` (`node --test`);
  - `build-srd-monsters.mjs`;
  - `SOURCES.md`.
- **Generated data:** `client/src/data/monsters-2014.json` and `client/src/data/monsters-2024.json`, plus `client/src/data/MONSTERS-LICENSE.md` (new).
- **Loader:** extend `client/src/data/localDataService.js:1-46` and `client/src/data/localDataService.test.js`.

**Details:**
- **`srd-sources.json`:** the three entries from Approach. Each has a url on raw.githubusercontent.com with the **commit hash** (never `main`), its sha256, the expected count (334 / 341 / 331), `srd` (`'SRD 5.1'`/`'SRD 5.2'`), license `CC-BY-4.0`, and the upstream repo license (5e-bits: MIT; Open5e: "Modified MIT, excepting SRD content").
- **`build-srd-monsters.mjs`:**
  - global `fetch` (Node 24), then `node:crypto` sha256, with a **hard abort on mismatch**;
  - `--from <dir>` reads local copies instead (still sha-checked);
  - downloads are only `JSON.parse`d;
  - `serializeMonsters` writes `[\n` + one `JSON.stringify(record)` per line joined by `,\n` + `\n]\n`, sorted by `name` (`localeCompare('en')`);
  - `--check` compares with the committed files and exits 1 on any difference;
  - prints the 2014 XP corrections (expected: the 4 listed under XP) and the `validateMonster` warnings (expected: only the 2024 Archmage XP).
- **`convert-srd-monsters.mjs`** exports:
  - `convertMonster(raw, { edition, initiativeByKey, baseSpellLevel })`;
  - `convertEdition(list, opts)`, which asserts the count and that every record passes `validateMonster` (imported from `../../client/src/utils/monsters.js`);
  - `acFromEntries`, `usageFrom`, `spellListText` and `serializeMonsters`.
- **Basic fields:**
  - `key = index`; `creatureType = type` lower-cased; `subtype` (2014) or `''`.
  - `size`: each word title-cased except "or" (`'Medium or small'` → `'Medium or Small'`).
  - **XP:** 2024 keeps the source value (SRD 5.2 prints the Archmage's 8,000). For **2014**, when the source XP disagrees with `XP_BY_CR[cr]`, the converter sets `xp = XP_BY_CR[cr]` and prints each correction. The four expected ones are 5e-bits transcription errors, because SRD 5.1 prints the table values: Brass Dragon Wyrmling 100→200, Deep Gnome 50→100, Dretch 25→50 and Riding Horse 25→50. The correction is deterministic, so `--check` stays stable.
- **AC:**
  - `ac` = the **maximum** value over entries whose type is not `spell`/`condition`. The first entry is wrong for Azer (natural 15 / armor 17 → 17) and Lizardfolk (13 / 15 → 15).
  - `acNote` joins `'natural armor'`, lower-cased armor names, a `desc`, and the alternatives (`'15 with mage armor'`, `'11 while prone'`). It is `''` for 2024.
- **HP, speed and senses:**
  - `hpFormula = hit_points_roll` trimmed.
  - Speeds and senses: `'30 ft.'` → `30`; `hover` stays a boolean; `passivePerception` from `passive_perception`.
- **Proficiencies and lists:**
  - `Saving Throw: DEX` → `saves.dex`; `Skill: Sleight of Hand` → `skills['sleight of hand']`.
  - Condition immunities → names.
- **Other fields:**
  - `xp_in_lair` → `xpInLair`;
  - `desc` → `description`; `gear` → `gear`;
  - `forms` → the names of the form entries.
- **Features:**
  - **Sources:** `special_abilities` → `traits`, `bonus_actions` → `bonusActions`; `actions`, `reactions` and `legendary_actions` (→ `legendaryActions`).
  - **Text:** `desc` is trimmed and otherwise verbatim.
  - **Attacks:** `attack_bonus` → `attackBonus`. `damage` → `[{ dice, type }]` for entries with `damage_dice`; the 16 2014 "choose" entries are skipped, and their text stays in `desc`.
  - **Saves:** `dc` → `{ ability, value, success }`.
  - **Usage:** recharge → `{ kind:'recharge', min }`; per day → `{ kind:'perDay', times }`; after rest → `{ kind:'rest', rests }`.
- **2024 Spellcasting** (60 actions + 3 traits): the spell list exists only in structured data. Append it, grouped by usage: `'At Will: …'` and `'2/Day Each: Fireball (level 4 version), Invisibility'`. "(level N version)" is added when the listed level exceeds the spell's base level in `client/src/data/spells.json`.
- **Initiative:**
  - **2014:** `null`.
  - **2024:** `initiativeByKey[index] ?? initiativeByKey[index.replace(/-[a-z]+$/, '')]`. The build fails if one is missing.
- **`legendaryUses`:** 2014 → `3` when there are legendary actions; 2024 → `null` (not in the source).
- **Loader:**
  - `MONSTER_EDITIONS = ['2014', '2024']`;
  - `async loadMonsters(edition)`: dynamic `import('./monsters-2014.json')` or `import('./monsters-2024.json')`, cached in a module `Map`, **returns `[...cached]`** (gotcha "Never hand out a module's own data array"). An unknown edition returns `[]`.
- **`MONSTERS-LICENSE.md`:**
  - both statements verbatim and the changes note;
  - the pinned sources;
  - "Only SRD content is included in OND; no other Wizards of the Coast product (including the Monster Manual) is part of this repository."

**Verify:**
- `node --test scripts/monsters/convert-srd-monsters.test.mjs` passes, using small inline fixtures written for the test. Assertions:
  - Goblin → `ac 15`, `acNote 'leather armor, shield'`, `hp 7`, `hpFormula '2d6'`, `cr 0.25`, `xp 50`, `initiative null`, `skills.stealth 6`;
  - Azer-style → `ac 17`; Ankheg-style → `ac 14` with `'11 while prone'`;
  - a red-dragon fragment → `initiative 12`; `werewolf-wolf` takes `werewolf`'s value;
  - a sha mismatch throws;
  - a 2014 Dretch-style fixture with CR 1/4 and source XP 25 → `xp 50`; a 2024 fixture with CR 12 and XP 8000 keeps 8000.
- `node scripts/monsters/build-srd-monsters.mjs` writes the files; `--check` then exits 0.
- `cd client && npx vitest run src/data/localDataService.test.js` passes:
  - lengths 334 / 341;
  - copies (`not.toBe`, push does not persist);
  - every record passes `validateMonster`;
  - Ogre: `hp 59`, `hpFormula '7d10+21'`, `ac 11`, DEX modifier −1;
  - 2024 Adult Red Dragon: `ac 19`, `hp 256`, `initiative 12`, `cr 17`; Aboleth: `initiative 7`.
- `rg -i -l "beholder|mind flayer|displacer beast|githyanki|yuan-ti" client/src/data/monsters-*.json` returns nothing.
- `cd client && npx vite build` succeeds with separate chunks for the two monster files.

### Increment 3: Homebrew type `'monster'` in the shared store
**Status:** not active
**What:** Let `ond-homebrew` hold monsters safely: normalise, prune and validate them; keep them out of equipment readers and campaign shares; hide them on the Homebrewer page with a pointer to the Monsters page.
**Where:**
- `client/src/utils/homebrew.js`: `:57` (`HOMEBREW_TYPES` + `'monster'`), `:66-78` (`TYPE_FIELDS.monster`), `:101-111` (`types` option), `:172-195` (normaliser branch), `:235-277` (validator branch);
- `client/src/pages/Equipment.jsx:103`, `client/src/pages/CharacterSheet.jsx:543` and `:564`;
- `client/src/pages/Homebrew.jsx:266-276` (`load`) and `:420-449` (`doImport` message);
- `client/src/utils/campaign.js:119`;
- `server/data/homebrew-inbox/README.md`;
- tests: `client/src/utils/homebrew.test.js`, `client/src/utils/campaign.test.js`, `client/src/utils/homebrewInbox.test.js`.

**Details:**
- **In `homebrew.js`:**
  - `import { normalizeMonster, validateMonster } from './monsters.js';`, **with the `.js` extension**.
  - `export const EQUIPMENT_TYPES = ['weapon', 'armor', 'item', 'ammo'];`.
  - `TYPE_FIELDS.monster` = `[...COMMON, …every schema key from Increment 1 (except name/description, already in COMMON), 'edition', 'origin']`.
  - `readHomebrew`: `opts.types` (an array filter). `notType` stays, because tests use it (`homebrew.test.js:182-204`).
  - `normalizeHomebrewItem`: right after the name check, `if (raw.type === 'monster') { const m = normalizeMonster(raw); return m && { ...raw, ...m, type: 'monster', homebrew: true, source: 'Homebrew', key: raw._id ?? m.key }; }`. Monsters get none of the equipment coercions.
  - `validateHomebrew`: merges `validateMonster` for `type === 'monster'`.
- **Call sites:**
  - Replace the three `readHomebrew({ notType: 'spell' })` calls with `readHomebrew({ types: EQUIPMENT_TYPES })`, and import it.
  - `Homebrew.jsx` `load()` drops monsters and shows a plain-text line "Homebrew monsters are on the Monsters page." (Increment 4 turns it into `<Link to="/monsters?source=homebrew">` once the route exists). Its `doImport` says "Imported monster "<name>" — find it on the Monsters page." for monsters, and the inbox notice adds "(on the Monsters page)" after monster names.
  - `buildShare`: an allowlist, `.filter(h => h && [...EQUIPMENT_TYPES, 'spell'].includes(h.type) && used.has(h.name))`, so no future non-sheet type can reach the campaign server by default.
- **Existing tests that use `'monster'` as the "unknown type" placeholder (do this FIRST, before adding the type):**
  - `client/src/utils/homebrew.test.js` uses `{ type: 'monster', name: 'Beholder' }` as its unrecognised record at about lines 77-111, 118, 174, 199, 269 and 358 (B1 guard, hide-unrecognised, the overlay, `sanitizeImported`). Change that placeholder to a type that stays unknown (`'vehicle'`, which the inbox test already uses) and **leave every assertion unchanged**. These tests are the only coverage of unknown-type pass-through and hiding; never flip their expectations.
  - `homebrewInbox.test.js:55` pins the type-list error text; update it to the new list including `monster`.
  - Add the monster-positive assertions as new tests next to them, not in their place.
- **Inbox README:** add a `monster` row (required: `name`, `ac`, `hp`, `abilities`, `cr`; `creatureType`, not `type`) with an example.

**Verify:**
- `cd client && npx vitest run src/utils/homebrew.test.js src/utils/campaign.test.js src/utils/homebrewInbox.test.js` passes:
  - a monster survives `pruneToType` → `normalizeHomebrewItem` with `creatureType`, `abilities`, `actions` and `_inboxId`, and without `stackSize`/`bonus`;
  - `types: EQUIPMENT_TYPES` excludes it, and `type: 'monster'` returns it;
  - `validateHomebrew({ type: 'monster', name: 'X' })` is not ok;
  - `buildShare` with equipment `"Goblin"` and a homebrew monster "Goblin" uploads no monster, and a record of unknown type `'vehicle'` whose name is referenced is not uploaded either;
  - the placeholder-swapped unknown-type tests pass with their original assertions;
  - `mergeInboxEntries` imports a valid monster.
- `rg -n "notType" client/src/pages` returns nothing.
- `node scripts/homebrew-inbox-check.mjs` exits 0.
- `cd client && npx vite build` succeeds.

### Increment 4: Monsters page (browse, stat block, edition switch, attribution) and navigation
**Status:** not active
**What:** A read-only `/monsters` page listing SRD and homebrew monsters with filters and expandable stat blocks, linked from the navbar and the Home page.
**Where:**
- new: `client/src/components/MonsterStatBlock.jsx` and `client/src/pages/Monsters.jsx`;
- `client/src/App.jsx:7-18` and `:53-66` (route `/monsters`);
- `client/src/components/Navbar.jsx:4-11` (`{ to: '/monsters', label: 'Monsters' }` after Equipment);
- `client/src/pages/Home.jsx:103-107` (card `{ to: '/monsters', icon: '🐉', label: 'Monsters', desc: 'SRD bestiary & homebrew' }`).

**Details:**
- **`MonsterStatBlock({ monster })`** (module scope) shows:
  - **Header:** name; size, type (subtype) and alignment.
  - **Defences and movement:** AC (+ note); HP `hp (hpFormula)`; Speed.
  - **Initiative:** `+X (10+X)`.
  - **Abilities and proficiencies:** abilities with modifiers; Saves; Skills (title case).
  - **Damage and conditions:** vulnerabilities, resistances and immunities; condition immunities.
  - **Senses and languages:** Senses + passive Perception; Languages (`'—'` when empty).
  - **Challenge:** CR (XP, "or N in lair"; PB +N).
  - **Features:** Traits, Actions, Bonus Actions, Reactions and Legendary Actions. The 2014 intro appears when `legendaryUses` is set; usage suffixes come from `usageLabel`; `whiteSpace: 'pre-wrap'`.
  - **Extras:** description and gear; `forms`.
  - **Source badge:** `SRD 5.1` / `SRD 5.2` / `Homebrew` (and, from Increment 8, `MM 2014 (local)`).

  It has **no roll buttons**. Grids use `minmax(0, 1fr)` and long text gets `minWidth: 0` (gotcha "Grid tracks must be `minmax(0, 1fr)`").
- **`Monsters.jsx` state and loading:**
  - **State:** `edition` (`getMonsterEditionPref`; changes call `setMonsterEditionPref`), `search`, `creatureType`, `size`, `crMin`, `crMax`, `source` (`'all'|'srd'|'homebrew'`, seeded from `?source=` via `useSearchParams`), `sort` and `expandedKey`.
  - **SRD data:** a `useEffect` on `[edition]` awaits `loadMonsters(edition)`, with an `alive` guard.
  - **Homebrew:** `readHomebrew({ type: 'monster' })`, filtered to `edition === '' || edition === <current>`, merged with `concat` (never `push`).
- **`Monsters.jsx` display:**
  - **Filter options:** the creature type options come from the loaded list; CR min/max use `CR_VALUES` + `crLabel`; sizes run Tiny…Gargantuan; the 2014/2024 toggle looks like the creator's ruleset toggle.
  - **Rows:** name · CR · size + type · AC · HP · source badge; clicking a row expands the stat block.
  - **Counts and empty state:** a result count, and "No monsters match these filters."
  - **Footer "Monster data":** both `SRD_ATTRIBUTION` statements and `MONSTER_CHANGES_NOTE`.
- **Homebrewer link:** turn Increment 3's plain-text line in `Homebrew.jsx` into `<Link to="/monsters?source=homebrew">`.
- **Hooks:** all hooks come before any early return (critical bug #3).

**Verify:**
- `cd client && npx vite build` succeeds, and `npm test` is green.
- **UI on an isolated port** (`npx vite --port 5174 --strictPort`):
  1. 2014, "goblin" → CR 1/4 · AC 15 · HP 7. The stat block shows "Armor Class 15 (leather armor, shield)", "Hit Points 7 (2d6)", DEX 14 (+2), Initiative +2 (12) and Stealth +6.
  2. 2024, "adult red" → AC 19, HP 256 (19d12 + 133), Initiative +12 (22), CR 17. The switch survives a reload.
  3. Typing `(` causes no crash.
  4. The footer shows both statements.
- **Navbar:** with `ond-last-character` set and the page on `/monsters`, at widths 900/1101/1249/1251/1280, `document.body.scrollWidth === document.documentElement.clientWidth`, and a screenshot shows no clipped or overlapping links (gotcha "Horizontal overflow containment clips — … Count the conditional links").

### Increment 5: Homebrew monsters — create, edit, customize, duplicate, delete, share, import, inbox
**Status:** not active
**What:** Monster creation and editing on the Monsters page through the same raw write path as all homebrew.
**Where:** `client/src/components/MonsterForm.jsx` (new); `client/src/pages/Monsters.jsx`; `client/src/utils/monsters.js` (form helpers); `client/src/utils/monsters.test.js`.
**Details:**
- **Pure helpers** (still import-free):
  - `emptyMonsterForm()`;
  - `monsterToForm` / `formToMonster(form, base)`, with skills and saves as text via `parseBonusList` / `formatBonusList` and the damage/condition lists via `parseList`. **`formToMonster` carries `origin` over from `base`** (the record being edited), because the form has no control for it. The save path passes the raw record as `base`.
  - `customizeMonster(m)`: a deep copy with `name + ' (custom)'`, the same `edition`, `source: 'Homebrew'` and no `key`. When `m.source === 'MM 2014 (local)'` it also sets **`origin: 'mm2014-local'`** and drops `page`/`parseWarnings`/`duplicateOfSrd`.
- **`MonsterForm({ initial, onSave, onCancel, errors })`** and the `FeatureRows` sub-component are **module scope** (critical bug #1).
  - **Every number is a `NumInput`** (critical bug #2), `allowEmpty` for the optional saves, initiative (placeholder "DEX") and attack bonus.
  - **Selects:** CR, size and creature type.
  - **Edition:** Both / 2014 / 2024.
  - **Feature rows:** name, desc, optional attack bonus, damage dice + type, and usage.
- **Page actions:**
  - New Monster;
  - **Customize** on any non-homebrew stat block;
  - Edit / Duplicate / Delete (`confirm`) / Share code on homebrew rows;
  - **Import** a share code: `decodeShareCode` → `sanitizeImported`, which must give `type === 'monster'`, else "That share code is not a monster — import it on the Homebrewer page." → `appendImportedRecord(readHomebrewRaw(), record)`.
- **Save** follows `Spells.jsx`'s `create`: `validateHomebrew` (block and keep the form open) → `upsertHomebrewRecord(readHomebrewRaw(), pruneToType(body), editingId)` → `writeHomebrew`, with a "storage is full" message on false.
- **Write-path rules:**
  - Every mutation reads `readHomebrewRaw()` (gotcha "Homebrew: normalise on read, and never let a normaliser run on a write path").
  - Duplicate and share strip `_inboxId`. **Duplicate keeps `origin`.**
  - A share code is always shown in a read-only textarea before the clipboard is tried (gotcha "`btoa`/`atob` are Latin-1").
  - **The Share button is disabled when `!canShareMonster(record)`** (records with `origin: 'mm2014-local'`), with the title "Made from your own Monster Manual import — it stays on this computer." (The `origin` field only appears once Increment 8 exists; the guard is harmless before that.)
- **Deep link and inbox:**
  - `/monsters?edit=<_id>` opens the form.
  - On mount the page runs `syncHomebrewInbox()` **once** (no polling) and shows a dismissible notice when it changed something.

**Verify:**
- `cd client && npx vitest run src/utils/monsters.test.js` passes:
  - `formToMonster(monsterToForm(goblin))` round-trips;
  - `parseBonusList('Perception +4, Stealth +6')` → `{ perception: 4, stealth: 6 }`, and `'Stealth -1'` → −1;
  - `customizeMonster` leaves a deep-frozen input untouched and sets `origin` only for local MM input;
  - `formToMonster(monsterToForm(x), x)` keeps `origin: 'mm2014-local'`;
  - an upsert through the save path (`upsertHomebrewRecord(raw, pruneToType(formToMonster(form, base)), id)`) keeps `origin`, and so does the Duplicate helper;
  - `canShareMonster` of the saved record is false.
- `npx vite build` succeeds.
- **UI:**
  1. Create "Bog Hag Test" (AC 14, HP 30, CR 2) → it is listed in both editions with a Homebrew badge.
  2. HP 0 blocks the save.
  3. Customize Goblin → "Goblin (custom)".
  4. Share → Import makes a copy.
  5. The Homebrewer hides it and links to `?source=homebrew`.
  6. A valid `server/data/homebrew-inbox/test-monster.json` appears with a notice (delete the file afterwards).
  7. The sheet's inventory search for "Bog" finds nothing.

### Increment 6: Server — npc combatants carry HP, max HP, AC and a monster reference
**Status:** not active
**What:** Encounters store and return per-creature `hp`, `maxHp`, `ac` and `monsterRef`, and the DM can change HP/AC. No monster data is stored.
**Where:** `server/initiative.js:8-30`, `:111-124`, `:126-129`; `server/campaignServer/routes.js:334-354` and `:356-364`; `server/initiative.test.js`; `server/campaignServer/routes.test.js`.
**Details:**
- **Cleaners:**
  - `MAX_HP = 9999`, `MAX_AC = 99`.
  - `cleanHp(v)`: blank, boolean or non-finite → `null`; otherwise `Math.trunc` and clamp 0..MAX_HP (not `cleanInitiative`, whose cap is 999).
  - `cleanAc(v)`: the same, 0..MAX_AC.
- **`cleanMonsterRef(v)`:** returns `{ edition, key }` only when `edition` is in `MONSTER_REF_EDITIONS = ['2014', '2024', 'homebrew']` and `key` trims to 1..80 characters; otherwise `null`. It is a pointer, not data.
- **`encounterView`:** adds the keys **only when set**: `...(c.hp != null && { hp: c.hp })`, and the same for `maxHp`, `ac` and `monsterRef`. The existing deep-equal (`initiative.test.js:130-148`) stays valid, and old clients see the same shape.
- **POST combatants (npc):** `hp` is a number or a per-copy array, with `maxHp = hp` at creation. An array shorter than `count` leaves the missing copies at `null`; extra entries are ignored. `ac` and `monsterRef` are cleaned. Numbering and the shared initiative are unchanged.
- **PATCH:** `hp`, `maxHp` and `ac` (when `!== undefined`) apply only when `kind === 'npc'`.
- An old campaign server drops the new fields (tolerated by Increment 7).

**Verify:** `node --test server/initiative.test.js server/campaignServer/routes.test.js` passes:
- `cleanHp('')` → `null`, `0` → `0`, `12000` → `9999`, `true` → `null`;
- `cleanMonsterRef({ edition: '2024', key: 'goblin-warrior', extra: 1 })` → `{ edition: '2024', key: 'goblin-warrior' }`, and edition `'mm'` → `null`;
- `encounterView` omits an unset `hp` and keeps `hp: 0`;
- POST `{ name: 'Goblin', count: 3, initiative: 14, bonus: 2, hp: [5, 7, 9], ac: 15, monsterRef: { edition: '2014', key: 'goblin' } }` → "Goblin 1..3" with HP 5/7/9, `maxHp` the same, AC 15 and the ref;
- PATCH `{ hp: 3 }` keeps `maxHp`; PATCH on a player adds no `hp`.

The existing tests stay green.

### Increment 7: Initiative tracker — add monsters from the database; DM sees AC/HP and the stat block
**Status:** not active
**What:** The DM's Add Creatures form searches monsters (2014/2024) and adds N numbered copies with initiative, HP and AC. DM rows show AC and editable HP and open the stat block.
**Where:** `client/src/utils/monsterEncounter.js` (new) and `client/src/utils/monsterEncounter.test.js` (new); `client/src/components/MonsterPicker.jsx` (new); `client/src/components/InitiativeTracker.jsx:12-54`, `:58-96` and `:112-232`.
**Details:**
- **`monsterEncounter.js`** (imports allowed; no Node script loads it):
  - **`rollMonsterHp(formula, rng)`:** `parseDiceFormula`, one `floor(rng()*sides)+1` per die, plus the static bonus, minimum 1.
  - **`buildMonsterCombatant(monster, { name, count, bonus, initiative, hpMode }, rng)`** → `{ name, count, bonus, initiative, hp, ac, monsterRef }`:
    - `bonus` defaults to `initiativeModifier`;
    - `initiative` is the typed value, else `quickD20(bonus, rng)`, shared by the group;
    - `hp` is the average, or a per-copy array for `'roll'`;
    - `count` is clamped 1..20;
    - `monsterRef = { edition: monster.source === 'Homebrew' ? 'homebrew' : monster.edition, key }`. Increment 8 adds the local-MM case.
  - **`findMonsterByRef(ref)`:** `'homebrew'` → `readHomebrew({ type: 'monster' })` by `_id`; otherwise `loadMonsters(ref.edition)` by `key`; else `null`.
- **`MonsterPicker({ edition, onEdition, onPick })`** (module scope):
  - an edition toggle (`ond-monster-edition`), search, and up to 30 `filterMonsters` matches ("Goblin · CR 1/4 · AC 15 · HP 7 · init +2") with source badges;
  - the note "Monsters: SRD 5.1 / SRD 5.2, CC-BY-4.0 — see the Monsters page." with a link.
- **`AddCreatureForm`** has two modes:
  - **From monster list** (default): the picker, then name, how many (`NumInput` 1–20), init modifier (prefilled), initiative (`allowEmpty`, blank = roll), HP Average/Roll, and AC shown. Submits `buildMonsterCombatant(...)`.
  - **Custom:** today's fields plus optional HP/AC (`NumInput allowEmpty`).
  - The hint "Leave Initiative empty to roll it. A group shares one roll." stays.
- **`CombatantRow`** for `isDm && c.kind === 'npc'`:
  - "AC {c.ac}";
  - HP `NumInput` (0–9999, `allowEmpty`) "/ {maxHp}" → `encounterApi.update(..., { hp })`, ignoring an unchanged value as `setFor` does (`:163-167`); the row is dimmed at 0. The HP box shows on every npc row once the server reports support (any combatant in the encounter carries `hp`, `maxHp` or `ac`), so a Custom creature added without HP can get one later. On an old server (no such fields anywhere) rows look as they do today;
  - a "Stat block" button when there is a `monsterRef`.
- **Players and old servers:** players see no creature HP/AC (UI only). Rows from an old server without these fields look as they do today.
- **`MonsterOverlay({ monsterRef, onClose })`** (module scope) is **`position: fixed`** (gotcha "Horizontal overflow containment clips"). It shows "This monster's stat block is not on this computer." when the lookup gives `null`.

**Verify:**
- `cd client && npx vitest run src/utils/monsterEncounter.test.js` passes, with rng `() => 0.5`:
  - `rollMonsterHp('2d6')` → 8;
  - Goblin ×3 average → bonus 2, initiative 13, HP 7, AC 15, ref `{ edition: '2014', key: 'goblin' }`;
  - `'roll'` → an HP array of length 3;
  - the 2024 Adult Red Dragon fixture → bonus 12;
  - count 50 → 20;
  - a homebrew ref uses `'homebrew'` + `_id`.
- `npm test` and `npx vite build` are green.
- **E2E** (A :3012, B :3013, campaign server :3015, scratch `OND_CAMPAIGN_*` paths, per the memory note):
  1. Goblin ×3 average → "Goblin 1/2/3", one shared d20+2, AC 15, HP 7 each.
  2. Goblin 2 HP 0 persists across polls, and B sees no HP/AC.
  3. 2024 Adult Red Dragon → +12, AC 19, HP 256.
  4. The overlay shows Initiative +12 (22).
  5. `rg -c "Nimble Escape" <scratch>/a-camp` finds nothing.

### Increment 8: Local-only import of the user's own 2014 Monster Manual PDF
**Status:** not active
**What:** A script reads `Monster Manual.pdf` on this PC and writes a gitignored local monster file plus a hand-fix report. The local app server serves that file to this computer only, and the app shows its entries labelled "MM 2014 (local)" when it exists. Nothing from the book is committed, bundled or sent to the campaign server. Increments 1–7 never depend on this one.
**Where:**
- **Importer** (all new, in `scripts/monsters/`):
  - `mm-parser.mjs` (pure);
  - `mm-parser.test.mjs` (`node --test`);
  - `fixtures/mm-synthetic-page.xhtml` and `fixtures/mm-synthetic-blocks.txt` (synthetic, written by hand);
  - `import-mm2014.mjs` (CLI);
  - `check-no-local-mm.mjs` (leak check, see Details).
- **Server:**
  - new: `server/localMonsters.js` (pure reader), `server/localMonsters.test.js`, `server/routes/localMonsters.js`;
  - `server/server.js` next to `:95-96`: mount `app.use('/api/local-monsters', requireLocal, localMonstersRoutes)` (`requireLocal` is already imported at `:14`).
- **Gitignore:** `.gitignore`, new lines after `:14`.
- **Client:**
  - `client/src/data/localDataService.js`: `loadLocalMonsters`;
  - `client/src/utils/monsters.js`: `LOCAL_MM_SOURCE = 'MM 2014 (local)'`;
  - `client/src/utils/monsterEncounter.js`: ref case;
  - `client/src/pages/Monsters.jsx`, `client/src/components/MonsterPicker.jsx`, `client/src/components/MonsterStatBlock.jsx`.
- **Campaign server allowlist:** `server/initiative.js` (`MONSTER_REF_EDITIONS` + `'mm2014'`) and `server/initiative.test.js`.

**Details:**
- **`.gitignore` entry (exact):**
  ```
  # Monsters imported from your own Monster Manual PDF (scripts/monsters/import-mm2014.mjs) — this computer only, never commit
  server/data/local-monsters/
  ```
  That folder holds `mm2014.json` and `mm2014-report.md`. The report contains raw OCR text from the book, so it must be ignored too.
- **Loading decision:** loopback-only server route, not a client file. See Approach, "Why a server route and not a client file":
  - a static import breaks the build when the file is missing;
  - `import.meta.glob` bundles the book into `client/dist`, which `server.js:48-51` serves to the LAN without auth.
- **Server route:**
  - `server/localMonsters.js`: `readLocalMonsters(dir = DEFAULT_DIR)` → `{ present: false, entries: [] }` when the file is missing; `{ present: true, entries }` for a JSON array; `{ present: true, entries: [], error }` when it is unreadable or over 20 MB. It never throws, and `OND_LOCAL_MONSTERS_DIR` overrides the folder for tests.
  - The route answers `GET /` with `Cache-Control: no-store` and that object.
  - **It is mounted on the :3001 app server only, behind `requireLocal`. It is never added to `campaignServer/app.js`** (gotcha "The campaign server is exposed to the internet": only `/api/campaign-server/*` and `/api/campaigns/*` may be mounted there).
  - It needs a server restart the first time; an old server answers a JSON 404 (`server.js:183`), which the client treats as "none".
- **Client:**
  - **`loadLocalMonsters({ refresh, fetchImpl = fetch } = {})`:** `fetchImpl('/api/local-monsters', { cache: 'no-store' })` (injectable like `syncHomebrewInbox(fetchImpl)`). A non-OK, non-JSON or thrown response, or `present: false`, gives `[]`. It keeps entries without `duplicateOfSrd`, runs `normalizeMonster` and forces `source: LOCAL_MM_SOURCE`, `edition: '2014'`. It caches per page session and **returns a copy**.
  - **Monsters page (2014 only):**
    - merges `srd.concat(local, homebrew)`;
    - the source filter offers "MM 2014 (local)" only when entries exist;
    - a distinct badge with the title "From your own Monster Manual PDF on this computer — not part of OND, never shared.";
    - entries with `parseWarnings` show a "check" marker that lists the warnings in the stat block;
    - when local entries are present, a footer line: "MM 2014 (local) entries come from your own copy of the Monster Manual on this computer. They are not part of OND, are never uploaded, and are only visible here.";
    - **Customize** works on them; the copy gets `origin: 'mm2014-local'` and its Share code is disabled (Increment 5).
  - **`MonsterPicker`:** includes local entries under 2014 with the badge. `buildMonsterCombatant` gives them `monsterRef { edition: 'mm2014', key }`, and `findMonsterByRef` resolves `'mm2014'` through `loadLocalMonsters`. Another player's machine shows "not on this computer".
  - **What goes to the campaign server** for such a creature: only what a DM would type by hand — the combatant name, HP, AC and an opaque key such as `mm2014-goblin-boss`. No stat-block text.
- **`import-mm2014.mjs [pdfPath]`** (default `<repo>/Monster Manual.pdf`):
  - checks `pdftotext -v` (with a clear message naming poppler-utils if it is missing);
  - runs `execFile('pdftotext', ['-bbox-layout', pdfPath, tmpFile])` (no shell; the temp file goes in `os.tmpdir()` and is deleted afterwards);
  - builds the vocabulary from **SRD data only** (`client/src/data/spells.json` descriptions + `monsters-2014.json` texts);
  - parses, then writes `server/data/local-monsters/mm2014.json` (one record per line) and `mm2014-report.md`, creating the folder;
  - prints the counts: blocks found / written / skipped as SRD duplicates / failed / with warnings.
- **Pure `mm-parser.mjs`, step 1: columns.** `linesFromBbox(xhtml)` reads each `<page width height>` and each `<line xMin yMin xMax>`. The line text is its `<word>` contents, HTML-unescaped and joined with spaces.
  - A line belongs to the **left column when `xMin < width / 2`**, using each page's own width. A line starting left of the middle and ending past `width/2 + 20` is a full-width heading and counts as left.
  - Each column is sorted by `yMin`, and lines in the bottom 5 % of the page with at most 4 characters (page numbers) are dropped.
  - Output: `[{ page, column, text }]` in reading order: page 1 left, page 1 right, page 2 left, ….
- **Step 2: `cleanOcrLine(text)`**, deterministic, each rule its own small function, applied in order:
  1. `−`/`–` in modifier contexts → `-`; `\(\s*([+-])\s*(\d+)\s*\)` → `($1$2)` (`(- 1)`).
  2. `(\d)\s+,(\d{3})` → `$1,$2` (`11 ,500`).
  3. Digit look-alikes inside **numeric-shaped** tokens only. A token qualifies only when it consists solely of digits, the look-alike characters (`l I | i O o G S`) and `+ - − ( ) , /`, **contains at least one real digit**, and is not one of the six ability abbreviations. Within that, it must also be a dice group (a digit on at least one side of `d`, e.g. `(l0d8)`), a token directly before ` ft.`/`ft.` (`GO` before `ft.` is the one allowed digit-free case, since `ft.` pins it as a number), or a token on the ability row or the Armor Class / Hit Points / Challenge lines. Label words ("Armor", "Class", "Hit", "Points", "Challenge", "XP", "natural", "armor", the ability names) are never changed. In a qualifying token, `l I | i` → `1`, `O o` → `0`, `G` → `6`, `S` → `5` (`(l0d8)` → `(10d8)`, `GO ft.` → `60 ft.`, `l8` → `18`).
  4. `(\d+)ft\.` → `$1 ft.`; `range (\d+)f(\d+)` → `range $1/$2`.
  5. In the ability header row: `lnt`/`lNT`/`1NT` → `INT` (and the same for the other five abbreviations).
  6. A space before `.`/`,`/`;` is removed.
- **Step 2, then: `rejoinSplitWords(text, vocab)`** joins adjacent tokens `a b` when `vocab.has((a+b).toLowerCase())` and `!vocab.has(a) || !vocab.has(b)` (`fa iled` → `failed`, `Th is` → `This`, `slash ing` → `slashing`). It never joins across numbers or punctuation.
- **Step 2, last: `fixNumberedList(desc)`.** In a run of lines starting with `N. `, an item whose number breaks the sequence but fits its position is renumbered (`7.` before `2.` → `1.`), and a warning is added.
- **Step 3: `findStatBlocks(lines)`.**
  - **Start:** a line matching `^(Tiny|Small|Medium|Large|Huge|Gargantuan)\b[^,]*,\s*\S` followed within 3 lines by `^Armor Class`.
  - **Name:** the nearest preceding line in the same column, within 2 lines, at most 40 characters, not ending in `.`, converted to Title Case (`GoBLIN Boss` → `Goblin Boss`). If none, the name is `''` and the block gets the error "name not found (page N)".
  - **End:** the next block start, or a line that is all caps after cleanup and is not `ACTIONS`/`REACTIONS`/`LEGENDARY ACTIONS` (a lore heading).
- **Step 3, then: `parseStatBlock(block)`** → `{ monster, errors, warnings }`. It reads:
  - **The basics:** Armor Class (+ note), Hit Points `N (formula)`, Speed (walk + `fly/swim/climb/burrow N ft.`, `(hover)`).
  - **The ability row:** six `score (mod)` pairs, which may span several lines.
  - **The remaining lines:** Saving Throws, Skills, the damage lines, Condition Immunities, Senses + passive Perception, Languages, Challenge `cr (xp XP)`.
  - **Features:** a feature starts at a line beginning `Title Words(optional parenthetical). `; other lines join the open one. The `(Recharge 5–6)` / `(3/Day)` / `(Recharges after a Short or Long Rest)` suffix becomes `usage`. `+N to hit` gives `attackBonus`, `Hit: N (XdY + Z) type damage` gives `damage`, and `DC N <Ability> saving throw` gives `dc`. A legendary intro `can take (\d) legendary actions` sets `legendaryUses`.
  - A feature longer than 1,200 characters gets the warning "may include lore text".
  - The record has `key: 'mm2014-' + slug(name)`, `edition '2014'`, `source LOCAL_MM_SOURCE`, `initiative null`, `pb` from the CR, and `page`.
- **Step 4: `checkMonster(m)`.**
  - **Errors** (the entry is *not* written; it goes in the report with its page and cleaned raw text): no name; fewer than six abilities, or any outside 1–30; AC not an integer 1–30; HP missing; CR not in `CR_VALUES`.
  - **Warnings** (the entry is written with `parseWarnings`):
    - a printed modifier differs from `floor((score−10)/2)`;
    - `hpAverage(formula) !== hp`, or the formula's constant `≠ N × CON mod`;
    - `!xpMatchesCr`;
    - passive Perception differs from 10 + WIS mod (+ the Perception skill bonus when listed);
    - no actions.
- **Step 5: `dedupeAgainstSrd(list, srdNames)`.** **The SRD entry wins.** Names are compared after normalising (lower case, punctuation stripped, spaces collapsed). A match is written with `duplicateOfSrd: '<srd key>'`, so nothing is silently lost, and is hidden by the client. The report counts them.
- **Report (`mm2014-report.md`):**
  - summary counts;
  - "Failed" (page, name or `?`, reasons, and the cleaned block text in a fenced block, so it can be re-entered as homebrew);
  - "Imported with warnings" (name, page, warnings);
  - "Skipped (SRD 5.1 has this monster)".
- **Tests use only synthetic text.**
  - The fixtures are invented creatures ("Lantern Moth", "Brass Kettle Imp", …) with invented text. They are written in the stat-block *layout* with each OCR error injected on purpose: `lnt`, `(l0d8)`, `11 ,500 XP`, `fa iled`, `Th is`, a `7.` list item, `GO ft.`, `80f320`, `(- 1)` and a mixed-case name.
  - They also include a lore paragraph between blocks, a block missing its ability row (the failure path), one with an inconsistent HP average, and one named "Goblin" (dedupe).
  - Each fixture starts with the comment "Synthetic test text written for OND; not from any book." **No excerpt of Monster Manual text is ever committed.**
  - The test vocabulary is a small inline `Set`.
- **Binding rule: Monster Manual text never leaves `server/data/local-monsters/`.**
  - MM-derived text is never quoted in `Docs/**` (plans, increment logs, reviews), CHANGELOG, commit messages, `Discord.md`, test fixtures or code comments. Refer to entries by page, name and counts only.
  - Any intermediate output (bbox XHTML, debug dumps, parser experiments) goes to `os.tmpdir()` or `server/data/local-monsters/`, never elsewhere in the repo.
- **Leak check script: `scripts/monsters/check-no-local-mm.mjs`.** When `server/data/local-monsters/mm2014.json` exists, it takes every feature `desc` of 40 or more characters from its entries (excluding `duplicateOfSrd` entries) and exits 1, naming the file but not quoting the text, if any of them appears in:
  - (a) any file under `client/dist/`;
  - (b) any `git ls-files` tracked file;
  - (c) the staged diff (`git diff --cached`).

  It exits 0 with a note when the file is missing. Run it after the manual import, before the increment log for Increment 8 is written, before the review, and before any commit.

**Verify:**
- `node --test scripts/monsters/mm-parser.test.mjs server/localMonsters.test.js server/initiative.test.js` passes:
  - **Columns:** the left column is read before the right, and page numbers are dropped.
  - **Cleanup:** each OCR rule is fixed (`(l0d8)` → `(10d8)`, `11 ,500` → `11,500`, `fa iled` → `failed`, `GO ft.` → `60 ft.`, `80f320` → `80/320`, `lnt` → `INT`, `7.`/`2.` → `1.`/`2.`).
  - **Labels untouched:** `cleanOcrLine('Hit Points 45 (6d8 + l8)') === 'Hit Points 45 (6d8 + 18)'`; `'STR DEX CON lnt WIS CHA'` → `'STR DEX CON INT WIS CHA'`; `'Armor Class 15 (natural armor)'` and `'Challenge 5 (1,800 XP)'` are unchanged; a word like `Idol` is not treated as dice.
  - **CR error:** a block with CR `7/3` lands in `failed`.
- `cd client && npx vitest run src/data/localDataService.test.js` passes `loadLocalMonsters` with an injected `fetchImpl`: a 404 gives `[]`; a thrown fetch gives `[]`; non-JSON gives `[]`; `present: false` gives `[]`; an entry with `duplicateOfSrd` is dropped; `source` and `edition` are forced to `LOCAL_MM_SOURCE` / `'2014'`; the result is a copy (a `push` does not persist into the next call).
- **Route gate:** `rg -n "/api/local-monsters', requireLocal" server/server.js` finds the mount.
  - **Parsing:** "Lantern Moth" parses to the expected AC/HP/abilities/CR/actions; the lore paragraph is not in any feature.
  - **Failure and warning paths:** the broken block lands in `failed`, and the HP-inconsistent one carries a warning.
  - **Dedupe:** "Goblin" gets `duplicateOfSrd`.
  - **Reader:** `readLocalMonsters` handles missing, valid and corrupt files.
  - **Allowlist:** `cleanMonsterRef({ edition: 'mm2014', key: 'mm2014-x' })` is kept.
- **Gitignore:** `git check-ignore -v server/data/local-monsters/mm2014.json server/data/local-monsters/mm2014-report.md` prints the new rule for both.
- **Route placement:** `rg -n "local-monsters" server/campaignServer` returns nothing.
- **Missing file:** with no local file, `cd client && npm test` and `npx vite build` pass, and `/monsters` shows no MM source option.
- **Manual run on this PC** (not part of the suite):
  1. Run `node scripts/monsters/import-mm2014.mjs`. It prints counts; open `server/data/local-monsters/mm2014-report.md`.
  2. Restart the app server. In 2014, a monster not in the SRD appears with the "MM 2014 (local)" badge, while "Goblin" appears once, as SRD 5.1.
  3. `npx vite build` with the file present, then `node scripts/monsters/check-no-local-mm.mjs` exits 0 (the book is not bundled, tracked or staged). Do not grep `client/dist` for monster names: the shipped spells already mention "Beholderkin".
  4. From another LAN device (or `curl -H 'Host: <lan-ip>:3001' http://<lan-ip>:3001/api/local-monsters` from this PC), the answer is 403 "Only this computer can do that." Also run `curl -H 'Host: localhost:3001' http://<lan-ip>:3001/api/local-monsters`, which isolates the TCP peer check: it must also be 403.
  5. Add a local MM monster to a scratch-campaign encounter. `rg -c "<one of its action names>" <scratch>/a-camp` finds nothing; only the name, HP, AC and key are stored.
  6. A Customize copy of it has the Share code button disabled.
  7. `git status --porcelain` shows nothing under `server/data/local-monsters/`.

### Increment 9: Docs, attribution in README, CHANGELOG
**Status:** not active
**What:** Document the feature, the data provenance, the local-only import and the new rules; add the license statements to the README; write the CHANGELOG entry.
**Where:** `CHANGELOG.md` (the `## vX.X.X — Unreleased` section, line 28), `README.md`, `Docs/architecture.md`, `Docs/client-pages.md`, `Docs/client-components.md`, `Docs/client-context-hooks-utils.md`, `Docs/server.md`, `Docs/known-patterns-and-gotchas.md`.
**Details:** The content is under "Docs & changelog" below. No version bump (no push was requested).
**Verify:**
- `rg -n "Monsters" CHANGELOG.md | head -3` shows the entry under Unreleased.
- `rg -n "System Reference Document 5.1|System Reference Document 5.2" README.md client/src/data/MONSTERS-LICENSE.md client/src/utils/monsters.js` finds both statements in all three files.
- `rg -n "ond-monster-edition|local-monsters" Docs/known-patterns-and-gotchas.md` finds both.
- `cd client && npm test`, `npx vite build`, `node --test server/initiative.test.js server/campaignServer/routes.test.js server/localMonsters.test.js scripts/monsters/convert-srd-monsters.test.mjs scripts/monsters/mm-parser.test.mjs` and `node scripts/monsters/build-srd-monsters.mjs --check` all pass.

## Rules & data notes

**Edition handling.** The monster edition comes from the page/picker switch (`ond-monster-edition`), not from `char.ruleset`. Neither page has a character in context, like the Homebrewer (gotcha "Weapon Mastery is 2024-only and the gate belongs on the consumer"). Nothing hardcodes an edition. SRD records carry `edition`; homebrew is `''`/`'2014'`/`'2024'`; local MM entries are always `'2014'`.

**Initiative.**
- **2014** (SRD 5.1 Combat): a Dexterity check, d20 + DEX modifier. 2014 stat blocks (SRD and MM) print no initiative. Goblin DEX 14 → +2; Ogre DEX 8 → −1.
- **2024** (SRD 5.2): still a Dexterity check, but stat blocks print their own modifier, which includes PB for some creatures: Adult Red Dragon **+12 (22)**, Aboleth **+7 (17)**, Goblin Warrior +2, Mage +2. `initiative` holds the printed value, and DEX is the fallback.
- **Groups:** identical creatures added together share one roll (existing `InitiativeTracker.jsx:56-57`; the group-initiative option in both editions).

**Hit points.** Both editions give an average and dice. Average is the default; rolling per copy is optional (quiet, minimum 1). Average = `floor(N × (M+1) / 2) + K`, which matches all 334 SRD 5.1 records; the MM importer checks it as a warning.

**Armor class.** As printed. For 2014 multi-entry data, the base is the highest non-conditional entry, and spell/condition entries become notes.

**XP.** The standard CR→XP table (Increment 1). 5e-bits XP disagrees with it for four 2014 records (Brass Dragon Wyrmling, Deep Gnome, Dretch, Riding Horse) and one 2024 record (Archmage, 8,000 at CR 12). The four 2014 ones are transcription errors (SRD 5.1 prints the table values), so the converter corrects them to `XP_BY_CR[cr]` and prints each correction. The 2024 one is what SRD 5.2 itself prints, so it is kept and reported as a warning. The MM importer only warns.

**Duplicates between the local MM import and SRD 5.1.** The SRD entry wins. The MM copy is kept in the local file with `duplicateOfSrd` and hidden in the app.

**Source labels in the UI.** `SRD 5.1`, `SRD 5.2`, `Homebrew`, and **`MM 2014 (local)`** (a distinct badge colour, with a tooltip saying it comes from the user's own PDF on this computer). They appear on list rows, stat blocks and the initiative picker.

**Attribution (verbatim from the official PDFs' Legal Information pages, checked 2026-12-07).**
- **SRD 5.1** (`SRD_CC_v5.1.pdf`):
  > This work includes material taken from the System Reference Document 5.1 (“SRD 5.1”) by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.
- **SRD 5.2** (`SRD_CC_v5.2.pdf`):
  > This work includes material from the System Reference Document 5.2 (“SRD 5.2”) by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.
- **What Wizards asks:** "Please do not include any other attribution to Wizards … other than that provided above." "Compatible with fifth edition" / "5E compatible" is allowed. CC-BY also asks that changes be indicated, which is the separate `MONSTER_CHANGES_NOTE` ("Stat blocks were converted into OND's data format by OND; the wording is unchanged apart from formatting, and 2024 spell lists are written out from the source's structured data.").
- **Where the statements appear:**
  1. the Monsters page footer (both, always);
  2. the source badge on every stat block;
  3. the initiative picker note and link;
  4. `client/src/data/MONSTERS-LICENSE.md`;
  5. a "Licenses & attribution" section in `README.md`.
- **The local MM entries are not covered by CC-BY.** They are the user's own copy and are labelled as such; no attribution statement applies or is shown for them.

**Known data gaps (documented, not fixed in v1).**
- 2024 "Legendary Action Uses" (`null`).
- 2024 type tags such as "(Chromatic)".
- The 16 2014 damage "choose" entries keep their text only.
- 18 form rows per edition.
- SRD 5.2.1's Octopus.
- The MM import is heuristic: expect a report of failed and warned blocks to fix by hand.

## Risks & gotchas

- **Monster Manual content never ships.**
  - Only `import-mm2014.mjs` reads the PDF, and only to write into the gitignored `server/data/local-monsters/`.
  - The SRD converter reads only the three pinned, sha-checked URLs.
  - Parser fixtures are synthetic.
  - The MM data reaches the browser only through a `requireLocal` route, so it is never in `client/dist` (which `server.js:48-51` serves to the LAN) and never on the campaign server (`buildShare` excludes monsters; combatants carry only name/HP/AC/key).
  - Share codes are disabled for MM-derived homebrew copies (`origin: 'mm2014-local'`).
  - MM-derived text is never quoted in Docs, CHANGELOG, commits, Discord.md, fixtures or comments; debug output goes to `os.tmpdir()` or the ignored folder.
  - Gate: `git status --porcelain` and `node scripts/monsters/check-no-local-mm.mjs` (Increment 8; also before every commit of this feature).
- **`type` collision:** the creature type is `creatureType`; `type` is `'monster'`. The normaliser branch returns before the equipment coercions run.
- **Monsters in inventories:** every equipment reader uses `types: EQUIPMENT_TYPES` (the grep in Increment 3). **The build does not catch undefined variables:** grep that `EQUIPMENT_TYPES` is imported in `Equipment.jsx` and `CharacterSheet.jsx`.
- **Campaign server rule** (CLAUDE.md): only `{hp, maxHp, ac, monsterRef}` per combatant; the E2E greps the scratch campaign files.
- **Plain-Node import chain:** `homebrew.js` → `./monsters.js` stays import-free, with the `.js` extension, or the inbox check and both converters break.
- **Getters return copies** (`loadMonsters`, `loadLocalMonsters`); merge with `concat`.
- **Literal search** (gotcha "Never build a RegExp from text the user typed"). The OCR rules use fixed patterns, never user text.
- **Homebrew write path** (gotcha "Homebrew: normalise on read …"); `_inboxId` stripped on Duplicate and share.
- **Module-scope components** (critical bug #1): `MonsterStatBlock`, `MonsterForm`, `FeatureRows`, `MonsterPicker` and `MonsterOverlay`. **`NumInput`** everywhere (critical bug #2), parsed with `Number.isNaN` (HP 0 is real). **Hooks before returns** (critical bug #3); async loads use an `alive` guard.
- **Overlay clipping:** the overlay is `position: fixed` (gotcha "Horizontal overflow containment clips").
- **Navbar width:** one more link plus My Sheet; measure as the gotcha prescribes.
- **Bundle size:** the SRD JSON stays a dynamic import; check the build chunks.
- **Mixed versions:** an old campaign server or client ignores the new fields; HP/AC appear only when the host runs this version. An old app server lacks `/api/local-monsters` (JSON 404 → no local entries).
- **`requireLocal` blind spot** (documented gotcha): a dev server started with `vite --host` lets LAN devices reach :3001 through Vite's proxy. The launchers never pass `--host`; keep it that way.
- **Attribution is verbatim** and pinned by a test; there is no other Wizards attribution or logo.
- **Upstream pins:** commit hashes, not branches (5e-database is archived; the data lives in 5e-srd-api).
- **OCR parsing is heuristic:** never "fix" a failed block by guessing silently. A guess adds a warning, and anything that fails is reported, not written.

## Verification

**Commands (all must pass):**
- `cd client && npm test`
- `cd client && npx vite build` (separate monster chunks)
- `node --test server/initiative.test.js server/campaignServer/routes.test.js server/localMonsters.test.js`
- `node --test scripts/monsters/convert-srd-monsters.test.mjs scripts/monsters/mm-parser.test.mjs`
- `node scripts/monsters/build-srd-monsters.mjs --check`
- `node scripts/homebrew-inbox-check.mjs`
- `rg -n "notType" client/src/pages` → empty; `rg -n "^import" client/src/utils/monsters.js` → empty; `rg -n "local-monsters" server/campaignServer` → empty
- `node scripts/monsters/check-no-local-mm.mjs` exits 0

**UI walkthrough** (isolated port 5174; campaign E2E on 3012/3013 + 3015 with scratch `OND_CAMPAIGN_*`):

| Case | Expected |
|---|---|
| 2014 "goblin" | AC 15 (leather armor, shield), HP 7 (2d6), CR 1/4 (50 XP), DEX 14 (+2), Initiative +2 (12), Stealth +6 — one row only, SRD 5.1, even with the local MM file present |
| 2014 "azer" | AC 17 (natural armor, shield) |
| 2014 "archmage" | AC 12 (15 with mage armor) |
| 2024 "adult red" | AC 19, HP 256 (19d12 + 133), Initiative +12 (22), CR 17 |
| 2024 "aboleth" | Initiative +7 (17) |
| 2024 "mage" | "At Will: …" and "2/Day Each: Fireball (level 4 version), Invisibility" |
| Counts, all filters, no local file | 334 (2014) / 341 (2024) plus homebrew |
| Tracker: 2014 Goblin ×3 average | Goblin 1–3, one shared d20+2, AC 15, HP 7 each |
| Tracker: 2024 Adult Red Dragon | +12, AC 19, HP 256/256 |
| Player's tracker | no creature AC/HP |
| Homebrew "Bog Hag Test" | both editions; absent from the Homebrewer list and inventory search |
| Local MM present (manual) | non-SRD creatures with the "MM 2014 (local)" badge in 2014 only; footer local note; no MM text in `client/dist`; LAN request → 403 |

## Docs & changelog

**CHANGELOG.md** — under `## vX.X.X — Unreleased`:

```markdown
### Added
- **Monsters page.** Every monster from the free D&D rules (SRD 5.1 for the 2014 rules, SRD 5.2 for the 2024 rules), with a 2014/2024 switch, search, filters for challenge rating, creature type, size and source, and full stat blocks. Monsters outside the SRD can be added as homebrew.
- **Homebrew monsters.** Create, edit, duplicate, delete and share monsters on the Monsters page, or start from an existing monster with **Customize**. Monster share codes and homebrew-inbox files work like other homebrew.
- **Add monsters to the initiative tracker.** In a campaign's Initiative tab the DM searches the monster list (2014 or 2024), picks how many, and the copies join as "Goblin 1", "Goblin 2", … with initiative rolled from the monster's modifier and its HP and AC filled in. The DM can change a creature's HP and open its stat block from the tracker; players don't see creature HP or AC. The host needs this version for HP and AC to show.
- **Use your own Monster Manual (2014) on your computer.** If you own the PDF, `node scripts/monsters/import-mm2014.mjs` reads it and adds its monsters to the Monsters page and the tracker on your computer only, marked "MM 2014 (local)". Nothing from the book is uploaded, shared or included in OND. A report lists the stat blocks that need fixing by hand.

### Changed
- Homebrew monsters are kept off the Homebrewer list (they live on the Monsters page) and never appear in character inventories or in the copy of a character shared with a campaign.
```

**Docs/ files:**
- `architecture.md`:
  - **project tree:** `client/src/data/monsters-2014.json` / `monsters-2024.json` (lazy-loaded) and `MONSTERS-LICENSE.md`; `scripts/monsters/`; `server/data/local-monsters/` (gitignored, this PC only).
  - **Data Flow:** SRD monsters are bundled from pinned sources; local MM monsters are served by the loopback-only `/api/local-monsters`.
  - **Key Design Decisions:** "SRD-only data ships (5.1 + 5.2, CC-BY-4.0); a user's own MM 2014 can be imported locally and is never bundled, committed or shared; combatants carry only HP/AC and a `{edition, key}` reference".
- `client-pages.md`:
  - `Monsters.jsx`: filters, the edition switch and its key, the stat block, homebrew actions, `?edit=` / `?source=`, inbox sync on mount, local MM entries and badge, the attribution footer;
  - `Homebrew.jsx`: monsters hidden, plus the link and the import message;
  - `CampaignView.jsx`: monsters in Initiative.
- `client-components.md`: `MonsterStatBlock`, `MonsterForm` (+ `FeatureRows`) and `MonsterPicker`; `InitiativeTracker` gains the monster/custom modes, the DM AC/HP column, `MonsterOverlay` and the old-server tolerance.
- `client-context-hooks-utils.md`:
  - new `monsters.js` section (schema, import-free rule, CR/XP, attribution, `ond-monster-edition`, `LOCAL_MM_SOURCE`);
  - new `monsterEncounter.js` section;
  - `homebrew.js`: the monster type, `EQUIPMENT_TYPES`, `types`, and `origin` blocking share;
  - `campaign.js`: `buildShare` excludes monsters;
  - `localDataService.js`: `loadMonsters`, `loadLocalMonsters`.
- `server.md`:
  - the combatant shape `{ …, hp?, maxHp?, ac?, monsterRef? }`;
  - the POST/PATCH bodies;
  - `cleanHp`/`cleanAc`/`cleanMonsterRef` with editions `2014|2024|homebrew|mm2014`;
  - the new `GET /api/local-monsters` (`requireLocal`, `{ present, entries, error? }`, `OND_LOCAL_MONSTERS_DIR`, never on the campaign server);
  - `server/localMonsters.js`.
- `known-patterns-and-gotchas.md`, new entries:
  - "Monster data: SRD ships, the Monster Manual never does": pinned SRD sources regenerated with `build-srd-monsters.mjs` (never hand-edit, `--check`); the MM PDF only through `import-mm2014.mjs` into gitignored `server/data/local-monsters/`, served only by the `requireLocal` route; never `import`/`import.meta.glob` it into the client (it would land in `dist`, which the LAN can read); never commit MM text as a test fixture, and never quote it in Docs, CHANGELOG, commits, Discord.md or comments (run `check-no-local-mm.mjs` before committing); MM-derived homebrew cannot be share-coded (`canShareMonster`).
  - "A homebrew monster's creature type is `creatureType`".
  - "Equipment readers ask for `types: EQUIPMENT_TYPES`".
  - "`monsters.js` stays import-free".
  - "2014 multi-entry AC: highest non-conditional entry (Azer 17)".
  - Add `ond-monster-edition` to the localStorage key list.
- `styles-and-theming.md`: update only if a new CSS class is added.
- **Also:**
  - `server/data/homebrew-inbox/README.md` (monster row, Increment 3);
  - `README.md`: "Licenses & attribution" with both SRD statements, the changes note, a line that `LICENSE` does not cover SRD content, and a short "Your own Monster Manual (local only)" paragraph explaining the importer and that its output is never committed or shared.

**Version:** not bumped here. When the user says push, `/ond-push-update` finalises it; `### Added` entries make it a **minor** bump (v1.13.0).

## Open questions — resolved by the user (2026-12-07)

1. **2024 initiative modifier:** use the printed 2024 value (from Open5e's pinned file), with DEX as the fallback. 2014 rolls from DEX.
2. **Initiative source version:** attributing SRD 5.2 only is accepted; the spot-checked values match SRD 5.2.
3. **Groups:** one shared initiative roll per group of copies (current behaviour).
4. **Creature HP/AC visibility:** hiding it from players in the UI is enough.
5. **Roll buttons on stat blocks:** deferred to the combat menu; none in v1.
6. **2024 Legendary Action Uses:** left without a count in v1; fill in with the combat menu.
7. **Local MM duplicates:** hidden (the SRD entry wins); no "Show MM version" toggle in v1.
8. **`pdftotext`:** acceptable as a manual, this-PC-only (Linux) tool; not added to the launchers.

**Scope note for the hand-off:** DM-editable creature HP (Increment 6's PATCH plus Increment 7's HP box) goes slightly past "HP filled in" toward the deferred combat menu. It is kept because it is cheap and the combat menu needs it.
