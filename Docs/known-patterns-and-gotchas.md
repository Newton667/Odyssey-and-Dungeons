# Known Patterns and Gotchas



## Never build a RegExp from text the user typed

`queryLocalEquipment`/`queryLocalSpells` did `new RegExp(search, 'i')`. Typing `+` (the start of
"+1 Longsword"), `(` or `?` threw "Invalid regular expression" **inside a load effect**, so the error
boundary replaced the whole page. `.` matched every name. **Rule:** filter text is matched literally —
`String(value).toLowerCase().includes(needle)`, or an escaped pattern
(`s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')`) wherever a regex is unavoidable. Regression tests in
`localDataService.test.js`.

## A one-element `classes` array is not authoritative

`getCharClasses(char)` used to prefer `char.classes` whenever it existed. The sheet's Level Up
writes through `syncPrimaryFromClasses`, which always returned `classes`, so a **single-class**
character levelled on the sheet left with `classes: [{…}]` — and from then on the editor's Lv Up,
a class change, and the Progression tab's subclass pick (which all write only
`class`/`level`/`subclass`) were silently ignored by every class-derived number on the sheet.

**Rules:**
- Only a real multiclass array (2+ entries with a class) wins; for one class the top-level fields
  are the source of truth. `getCharClasses` enforces this, which also repairs existing saves.
- Don't persist a one-element array: `applyLevelUp` sets `patch.classes = undefined` for a single
  class, and the editor drops a leftover one on save.
- The editor must carry a real multiclass array in its form (conditional spread — a plain
  `classes: data.classes` key would write `undefined` and delete it), and class/subclass edits must
  update `classes[0]` as well as the summary fields.

## Progression picks belong to the card's own level

`getLevelChoices` only stamped `level` on totem and hunter-option choices; everything else was stored
under `choice.level || currentLevel`, so every ASI card on a Fighter 8 read and wrote key `"8"`. And
`getSelected` fell back to *any* level's value for the same choice type, so `selectOption` "undid" a
different level's pick as if it were the previous one — two ASIs taken, one bonus left. Re-clicking
the selected ASI also re-applied it.

**Rules:**
- `getLevelChoices(cls, level, subclass, ruleset)` stamps `level` on **every** choice and places the
  subclass choice at `getSubclassLevel(cls, ruleset)`. Pass `char.ruleset`.
- Borrowing another level's pick is only allowed for once-per-class choices (`subclass`,
  `pact-boon`, `land-terrain`). Never for ASI, invocations, maneuvers, metamagic, expertise, favored
  enemy/terrain or totems.
- ASI/feat effects go through `asiChoiceEffect(selection, featAbility)` (`levelChoices.js`), which
  reads the shared `FEAT_ABILITY_BONUSES` — the sheet used to keep its own copy that always gave the
  first listed ability and never granted Resilient's save. The chosen ability is stored as
  `levelChoices[key].asiAbility`. Picks saved before that field existed are undone with the old
  behaviour (Resilient = +1 CON, no save).
- Going from one class to two, `migrateSingleClassChoices(char, cls)` re-keys bare level keys to
  `${cls}:${level}` and `Fighting Style: X` to `Fighting Style (${cls}): X`, or the multiclass
  sheet can't see them.
- **Old saves** hold picks under the level the class had when they were made. The sheet repairs them
  once on load with `relocateOrphanedChoices` (a pick whose key level has no choice of that type
  moves to the nearest free card of that type at or below it, else above). Without that, removing
  the cross-level fallback made those picks look unchosen and re-picking applied the ASI twice.
- **Some picks must never be relocated.** `relocateOrphanedChoices` skips
  `LEVEL_SPECIFIC_CHOICES = new Set(['totem', 'hunter-option'])`: their options differ per level (and,
  for the Hunter, per edition), and they were always stored under their own level, so they are never
  old-save orphans. It runs on every `char.ruleset` change — without the exclusion a 2014 Hunter's L11
  "Volley" moved onto the 2024 L7 Defensive Tactics card, whose options don't include it.
- **The Champion's Additional Fighting Style is its own card and its own feature.** `getLevelChoices`
  flags it `additional: true` (2014 at level 10, 2024 at 7). The sheet stores it as
  `Fighting Style (Champion): X` and leaves `fightingStyle` / the `Fighting Style: X` feature alone —
  it used to overwrite them, so the level-1 style was lost. The `fightingStyles` regex reads both.
  In relocation, `typesAt` and the stored entry share one key function
  (`type + (additional ? ':additional' : '')`, a `fighting-style` pick at 7 or 10 on a Champion being
  "additional"), so an additional-style orphan only moves to an additional card, never the L1 style
  card, and a correctly placed pick is recognised as its own card's.
  The style belongs to the subclass: once no class entry is a Fighter (Champion), `dropChampionStyle`
  (`levelChoices.js`) removes the feature and its pick at 7/10. The sheet runs it on a subclass pick and,
  before relocation, in the load effect (which covers editor changes); `fightingStyles` also ignores the
  feature without a Champion. Without this, a Battle Master kept Defense and relocation moved the pick onto
  the L1 card (v1.9.0 review M1).
- **Subclass-dependent choices follow the subclass's own edition.** Hunter options, the Champion level
  and the Circle of the Land card (at `getSubclassLevel('Druid', ruleset)`: 2 in 2014, 3 in 2024) go
  through `subclassEdition`, so a legacy 2014 pick on a 2024 character keeps its 2014 cards.
  `getHunterOptions(level, edition, current)` / `getLandOptions(edition, current)` append a stored pick
  from the other edition with an "(2014 rules)" / "(2024 rules)" label, so it stays visible and selected.

## Subclass data is ruleset-keyed — go through `subclassData.js`

Subclass lists, descriptions and feature tables used to exist only in 2014 form
(`CLASSES[cls].subclasses` / `subclassDescs`, `SUBCLASS_FEATURES`), read directly by every picker and
display, so 2024 characters got the 2014 subclasses at the 2014 levels. The 2014 data stays where it is;
2024 data lives in `SUBCLASSES_2024` (`subclassData.js`) and `SUBCLASS_FEATURES_2024`
(`subclassFeatures2024.js`).

**Rules:**
- A page never reads `CLASSES[cls].subclasses`, `subclassDescs` or `SUBCLASS_FEATURES` directly. Use
  `getSubclasses(cls, ruleset)`, `getSubclassDesc`, `getSubclassFeatures(cls, subclass, ruleset)` /
  `listSubclassFeatures(…, maxLevel)`, and for pickers `offeredSubclass` (creator save trim) or
  `subclassSelectOptions` (editor). Check: `rg -n "SUBCLASS_FEATURES|\.subclasses\b|subclassDescs" client/src/pages`
  returns nothing.
- `getSubclasses(cls, '2014')` returns the **same array reference** as `CLASSES[cls].subclasses`, and the
  resolver returns the same `SUBCLASS_FEATURES` objects — tests pin both with `toBe`, which is how
  "2014 is unchanged" stays provable. Artificer is `SAME_IN_BOTH_RULESETS`.
- **Legacy picks are kept, never rewritten.** `subclassEdition(cls, subclass, ruleset)` returns the ruleset
  when it offers the name, the *other* edition when only that one does, else `null`. A legacy pick uses its
  own edition's features, choices and spells and is labelled "(2014 rules)" / "(2024 rules)"; a `null`
  (homebrew / typo) shows "No built-in feature data" on the sheet and "(custom)" in the editor.
- **Subclass spells are derived, never stored.** `getSubclassSpells` / `getAlwaysPreparedSpells` produce
  domain/oath/circle/2024 subclass lists at render; the sheet merges them as tagged copies
  (`resolveSheetSpells`, `_alwaysPrepared`) and `spellLimitCounts` ignores them. Never write them into
  `preparedSpells` — old characters that added "Bless" by hand would double-count. 2014 Warlock patron
  lists are `expanded` (they only widen the browser, via `extraSpellNames`).
- **Draconic HP is event-applied** (creator, Level Up, Progression pick, editor Lv Up) through
  `SUBCLASS_HP_PER_LEVEL` / `subclassHpBonus` / `subclassHpDelta`, like `FEAT_HP_PER_LEVEL`. A subclass
  re-pick goes through `subclassRepickHp`: a gain is applied, a loss is **never** subtracted (older Draconic
  characters never got the bonus) — the sheet shows a notice instead. Draconic AC is render-time
  (`SUBCLASS_UNARMORED_AC` in `unarmoredBaseAC`), because AC is recomputed every render anyway.
- `unarmoredBaseAC` takes class-name strings **or** `getCharClasses` objects; it normalizes both, so the
  Barbarian/Monk branches keep working when you pass objects to get subclass formulas.
- **A sheet subclass pick goes through `subclassPickPatch` / `applySubclassPick`** (`subclassPanel.js`), both
  from the Progression subclass card and from the Subclass tab. It owns the `levelChoices` mirror key, the
  single/multiclass write, the Champion style drop and Draconic HP. Never re-implement any of those in a new
  picker — the old inline copy in `selectOption` was the only one, and a second copy would drift. The Level Up
  modal is the one deliberate exception: its Draconic HP is part of the level-up gain (`subclassHpDelta`),
  so routing it through the pick patch would add the HP twice.
- **The live class subclass beats `levelChoices[*].subclass`.** That entry is only a mirror written by sheet
  picks; the editor and Level Up change the subclass without touching it. The Progression card's `getSelected`
  returns the live subclass (from `getCharClasses`) first — reading the mirror first made the card tick the
  old subclass after an editor change.

## Editor sections are keyed by name, never by index

`CharacterEdit.jsx` gated every panel on a hard-coded index (`section === 5`), so inserting a section meant
renumbering every gate — and one missed number silently showed the wrong panel. **Rule:** the `section`
state holds the section **name** from `SECTIONS`, and each panel is gated on `section === '<name>'`
(`setSection('Subclass')` from a button). Check: `rg -n "section === [0-9]" client/src/pages/CharacterEdit.jsx`
returns nothing, and the count of `section === '` equals `SECTIONS.length`.

## `getClassLevels` 2024 de-dupe only drops promoted names

The 2024 branch of `getClassLevels` de-duplicated **every** name that repeated across levels, keeping the
earliest. It was meant for the features 2024 promotes (Paladin/Ranger `Spellcasting` moving to level 1),
but it also deleted every later `'ASI'` (so the creator allowed one feat at any level ≥ 4 and the
Progression tab lost later ASI rows) and every repeated `'<X> Feature'` subclass placeholder.
**Rule:** the de-dupe is restricted to `promoted` = the names in `RULESET_2024_ADD[cls]` plus
`RULESET_2024_SUBCLASS[cls].name`. Placeholders a 2024 class really no longer has are removed explicitly
in `RULESET_2024_REMOVE` (the Cleric's `Domain Feature` at 2 and 8). A catch-all test in
`classData.test.js` checks that every other repeated name keeps all its levels.

## Store the whole value where the reader looks — `spellcastingAbility` is not saved by the creator

The creator never writes `char.spellcastingAbility`, so every reader that used it alone was wrong
for new characters: the Actions tab and spell side panel fell back to INT for every caster, and
the editor's prepared-spell limit used a modifier of 0. **Rule:** derive the ability from the class —
`getSpellcastingClasses(char)[0]?.ability` on the sheet, `spellcastingAbilityFor(cls, subclass)` in the
editor (it also gives an Eldritch Knight / Arcane Trickster INT) — and treat the stored field as an override. Same family: `getSpellcastingClasses` now skips a 2014
Paladin/Ranger below class level 2 (`spellcastingStartLevel`); a limit of 0 from a caster class that
hasn't started casting is a real cap, not "uncapped".

## Built-in magic armour bakes its bonus into `ac`; homebrew keeps it separate

`equipment.json`'s `+1 Chain Mail` is `{ ac: '17', bonus: 1 }` — the +1 is **already** in `ac`. The
Homebrewer stores the base AC and the +N separately. `calcAC` therefore adds `bonus` only for
`item.homebrew` records. Adding it for every item double-counts built-in magic armour.

## Never hand out a module's own data array — return a copy

`localDataService`'s `getAllLocalSpells()` / `getAllLocalEquipment()` used to `return spellsData`
— the imported JSON array itself. `CharacterSheet` then did:

```js
const all = getAllLocalSpells();
all.push(...readHomebrew({ type: 'spell' }));   // mutates the SHARED list, permanently
```

Because the effect re-ran on every debounced spell-browser keystroke and on every change to
prepared spells, each run appended the homebrew spells again. Custom spells showed up ten or
more times and kept climbing until a page reload. It also leaked across pages — the Spells page
imports the same module.

Two rules:

1. **A getter that exposes module state returns a shallow copy** (`[...data]`). `queryLocalEquipment`
   and `queryLocalSpells` already did this, which is why only the `getAll*` path was affected.
2. **Merge with `concat`, never `push`**, when combining built-in data with homebrew — the intent is
   a new list, not a mutation of someone else's.

Regression tests live in `client/src/data/localDataService.test.js`; they fail if the spread is removed.

## A two-key alias makes a control inert unless it writes BOTH keys

Homebrew attunement is stored under two names: `attunement` (canonical, matching
`equipment.json`) and `requiresAttunement` (legacy, still written so a downgrade doesn't
lose the flag). `pruneToType` resolves them as `attunement ?? requiresAttunement`, and
`normalizeHomebrewItem` puts `attunement` on **every** record.

That combination is a trap. A checkbox bound to `requiresAttunement` alone works on a
brand-new item (no `attunement` key yet, so the `??` falls through) and is **completely
inert** on every subsequent edit, because `startEdit` spreads a normalized item whose stale
`attunement` always wins. It fails in both directions — unticking can't clear it, ticking
can't set it — and `??` only falls through on `null`/`undefined`, so `false` still wins.

Use `attunementChecked(form)` / `setAttunement(f, on)` from `utils/homebrew.js`; they read
the canonical key first and write both. The general rule: **when a stored value has an alias,
the UI must write every key the resolver reads** — testing only the both-agree case will not
catch this, so assert the disagreement case explicitly.

## Two copies of one character must never overwrite each other with stale data

Every open sheet tab and every open editor holds its own copy of the character in memory, and each write saves the **whole** document. The result was "levelling up resets the level" (fixed in v1.12.0). Three rules prevent it:
- **Sheet (`useCharacterSync.js`).** The `storage` listener adopts a copy another tab wrote when its `updatedAt` is newer (`newerStoredCopy` in `utils/charSync.js`), using raw `setChar` with no write-back. Writes that only change the campaign link keep `updatedAt`, so for those only the link fields are taken. Anything that writes a character to localStorage **as an edit** must bump `updatedAt`.
- **Editor save (`CharacterEdit.jsx`).** Save merges three ways: `mergeEditorForm(formBase, form, editFormFromChar(latest))`. A field the user changed keeps the form value; every other field comes from the copy stored **now**. `formBase` is the form as last loaded or saved. A new field must be added to `editFormFromChar` (the form is the save body).
- **Editor Lv Up only changes the form.** Leaving with an unsaved level asks first (`unsavedLevelWarning`, plus `beforeunload`). The navbar links are not guarded: `BrowserRouter` has no `useBlocker`.

## Monster data: SRD ships, the Monster Manual never does
- **SRD monsters are generated.** `client/src/data/monsters-2014.json` / `monsters-2024.json` come from pinned, sha256-checked sources through `scripts/monsters/build-srd-monsters.mjs`. Never hand-edit them; change the converter and re-run. Upstream transcription slips are fixed in the converter: 2014 XP that disagrees with the CR table is set to `XP_BY_CR`, and `SOURCE_FIXES` pins each checked correction (missing Perception skills, wrong passive Perception, a stray save). `consistencyWarnings` reports any new passive-Perception or save mismatch at build time. `node scripts/monsters/build-srd-monsters.mjs --check` fails on any difference. The attribution text (`SRD_ATTRIBUTION`, `MONSTERS-LICENSE.md`, the README) must stay verbatim.
- **The user's own Monster Manual PDF** is read only by `scripts/monsters/import-mm2014.mjs`, which writes only into the gitignored `server/data/local-monsters/`. That data reaches the browser only through the `requireLocal` route `/api/local-monsters` → `loadLocalMonsters()`.
  - **Never `import` it, and never `import.meta.glob` it, into the client.** It would land in `client/dist`, which `server.js` serves to the LAN without auth, and a static import breaks the build when the file is missing.
  - Never mount the route on the campaign server.
- **Never commit Monster Manual text**, not even as a test fixture. Parser fixtures are synthetic: invented creatures, starting with "Synthetic test text written for OND; not from any book." Never quote it in Docs, CHANGELOG, commit messages, Discord.md or code comments. Refer to entries by page, name and counts only. Debug output goes to `os.tmpdir()` or `server/data/local-monsters/`.
- **Run `node scripts/monsters/check-no-local-mm.mjs` before committing** anything in this area. It looks for every sentence of 40+ characters from the import (feature text and descriptions of **all** entries, the hidden SRD duplicates included, plus the raw text of failed blocks in `mm2014-report.md`) in `client/dist`, in tracked and committable files and in the staged diff. It also matches 8-word shingles: words lower-cased, any word with a digit as `#`, PDF hyphen breaks joined, stat-line-only shingles ignored. A file is flagged for a run of 3 consecutive matching shingles (10+ words), which catches a clause copied out of a long run-on passage or a cleaned-up hyphenated line. Shingles that also occur in the SRD text, rendered as full stat blocks (`statBlockText`), are exempt. It skips passages that SRD 5.1/5.2 prints word for word (many MM features are SRD text; `SRD_BOILERPLATE` covers SRD wording OND writes itself, such as the legendary-actions intro) and decodes JSON escapes first. A monster typed in by hand from the report is ordinary homebrew, without `origin`, and can be share-coded.
- MM-derived homebrew (`customizeMonster` of a local entry → `origin: 'mm2014-local'`) cannot be share-coded (`canShareMonster`). The initiative tracker sends only name/HP/AC and `{ edition: 'mm2014', key }`.
- **The importer is heuristic.** The PDF's text layer drops some names, ability cells and the ACTIONS / LEGENDARY ACTIONS headings, and is noisy. A block that cannot be read is written to the report for hand entry, never guessed. A nameless block counts as an SRD duplicate only when its AC, HP and all six scores match exactly one SRD 5.1 monster. Guessing the name from a nearby heading was measured (right in 10 of 66 checkable cases) and rejected.

## Key a reusable form by its opening, never by its title
The Monsters page keeps one `MonsterForm` open and replaces its `initial` and `base` when another monster is opened. `MonsterForm` takes `initial` once (`useState(initial)`), so its `key` must change on every opening. It used to be keyed by the title (`Customize ${name}`), which 293 names share across the two editions. Customizing a second monster with the same name then kept the first form's contents while `base` changed underneath it, and could save Monster Manual text without its `origin`, making it share-codable. Open the editor with `setEditor((prev) => openEditor(prev, fields))` and key the form by `editor.seq`.

## A homebrew monster's creature type is `creatureType`
On homebrew records `type` is the homebrew type (`'monster'`), so the creature type (beast, dragon, …) is stored as `creatureType`, on SRD records too. Filtering or displaying `m.type` on a monster gives `'monster'` or `undefined`.

## Equipment readers ask for `types: EQUIPMENT_TYPES`
`ond-homebrew` now holds monsters too. Anything that treats homebrew as equipment (the Equipment page, the character sheet's inventory and its add-item search) must read `readHomebrew({ types: EQUIPMENT_TYPES })`, an allowlist, never "everything except spells". `buildShare` likewise allows only `[...EQUIPMENT_TYPES, 'spell']`, so a monster can never reach the campaign server inside a shared sheet. A new homebrew type is therefore invisible to those readers until it is deliberately added.

## `monsters.js` stays import-free
`utils/monsters.js` is imported by `homebrew.js` as `./monsters.js` (with the extension), and plain Node loads `homebrew.js` and the monster scripts. An extensionless import, or any import at all, in `monsters.js` breaks `scripts/homebrew-inbox-check.mjs` and the converters. Gate: `rg -n "^import" client/src/utils/monsters.js` must be empty.

## 2014 multi-entry AC: the highest non-conditional entry
Some 5e-bits 2014 records list several AC entries (armour, natural armour, a spell-dependent value). The converter picks the highest entry that has no condition (Azer → 17), and `acNote` names the armour / natural armour behind it. Taking the first entry gives wrong ACs.

## Critical Bugs (Fixed) — Don't Reintroduce These

### 1. Widget Component Inside Render (FOCUS LOSS BUG)
**Problem:** Defining a `Widget` React component inside the `CharacterSheet` render function caused all inputs (search boxes, number fields) to lose focus after every keystroke.

**Why:** React compares component types by reference. A component defined inside render creates a new function reference each render, so React treats it as a new component type, unmounting and remounting all children.

**Fix:** Converted `Widget` from an inline component to a plain `wrapWidget()` function that returns JSX directly.

The same mistake survived in `RollBtn`, `ProfDot`, `SkillRow`, `SaveRow` and `SpellCard` (an open upcast `<select>` snapped shut on every toast or roll). They now live at **module scope** in `CharacterSheet.jsx` and read the sheet's per-render values from `SheetCtx` (a context provided around the sheet's returned tree). Add any new value they need to the `sheetCtx` object, not a closure.

**Rule:** NEVER define React components inside other components' render functions.

### 2. NumInput — Controlled Number Input Deselection
**Problem:** Standard pattern `onChange={e => setValue(parseInt(e.target.value))}` causes the input to deselect because parsing empty string or partial input produces NaN/0, which differs from the raw text, causing React to re-render with a different value.

**Fix:** `NumInput` component stores raw text string while focused, only parses on blur — **and on Enter**. Committing only on blur meant Enter submitted the enclosing form with the previous value; Enter now commits and prevents the implicit submit.

**Rule:** For number inputs, always use `NumInput` or the same raw-text-while-focused pattern.

### 3. React Hooks Order
**Problem:** `useMemo`/`useCallback` accessing `char.equippedItems` before the `if (!char) return` guard caused crash on null.

**Fix:** All hooks must be called before any conditional returns. Move guards after hooks, use `char?.field` in hook bodies.

**Rule:** Never put hooks after conditional returns. Use optional chaining inside hooks.

### 4. Feat Objects vs Strings
**Problem:** `char.feats` array can contain either strings (`"Athlete"`) or objects (`{name: "Athlete", prereq: "...", desc: "..."}`). Rendering an object directly crashes React.

**Fix:** Always extract the name: `typeof f === 'string' ? f : f.name`

### 5. Feat Objects vs Strings — Multiple Sources
**Problem:** `{prereq, desc}` objects leak into React rendering from multiple sources:
1. `Object.entries(FEATS)` returns `[name, {prereq, desc}]` — destructuring as `[name, desc]` gives the whole object
2. `char.feats` array can contain objects from old saves instead of name strings
3. `char.features` array can contain objects instead of strings
4. `char.levelChoices` can store full option objects

**Fix:**
- When iterating `FEATS`, destructure as `[name, featInfo]` and access `featInfo.desc`
- Always check `typeof value === 'string'` before rendering feat data
- Normalize arrays with `typeof f === 'object' ? f.name : f` before rendering

**Rule:** Never render any value from feat/feature arrays without checking its type first. Always extract string fields explicitly.

### 6. (Historical) Equipment seed script wiped everything
The MongoDB seed scripts (and this bug — an unscoped `deleteMany({})`) were removed in v1.12.0. `client/src/data/*.json` is the only source of the built-in spells and equipment; edit those files directly.

---

## Patterns to Follow

### Local-First Data Access
```js
// Always try local first, server is backup
const data = queryLocalEquipment(filters);
// Only hit server if explicitly in database mode
```

### Character Data Updates
```js
const { char, setChar, updateField, updateHp } = useCharacter(id);
// Always spread to create new object
setChar({ ...char, currentHp: newHp });
// Or use updateField/updateHp for specific updates
// Never mutate char directly
```

### 3D Dice Rolls
```js
const { rollDice3D, diceForce, setDiceForce } = useDice();
const { results, total } = await rollDice3D('2d6+3', 'Greatsword — Damage');
// results = [{die:'d6',sides:6,value:4}, {die:'d6',sides:6,value:2}], total = 9
// diceForce is global (1-4) and applies to ALL rolls automatically
// Change force: setDiceForce(3) — persists to localStorage
```

### Equipment Cache
```js
// Cache equipment data to avoid repeated fetches
const equipCache = useRef({});
// Check cache before fetching
if (equipCache.current[itemName]) { /* use cached */ }
```

### Rarity Colors
```js
// Use rarityColor() for text, rarityBg() for backgrounds
style={{ color: rarityColor(item.rarity), background: rarityBg(item.rarity) }}
```

---

## Architecture Gotchas

### localStorage is authoritative — the server never overwrites a local character
`localStorage` (`ond-char-{id}`) holds the only complete copy of a character. The server is a **write-only backup** plus a **discovery source** for characters this browser has never seen. The policy lives in one place, `utils/charSync.js`'s `resolveLoadAction(local, server)` → `'adopt' | 'push' | 'keep' | 'none'`, and both `useCharacter`'s load effect and `useCharacterList`'s merge loop call it.

- `'adopt'` (write the server copy to local) is reachable **only when there is no local copy at all**.
- If the local copy exists, it wins — even when the server's `updatedAt` is newer, and even when the local record has **no** `updatedAt`.
- `'push'` sends local → server when local is newer (a no-op while `syncEnabled` is false).

This used to be a timestamp race, and it silently destroyed data: the sheet writes fields the editor's `PUT` body never carried, the server stamped a fresh `updatedAt` on every save *and* every HP PATCH, and the next load replaced localStorage with the lossy server copy. Symptoms were ammo refilling itself and gear unequipping after a level-up.

`CharacterEdit.jsx` still loads server-then-local and tolerates an offline server; local-only ids (prefixed `local-`) read straight from localStorage. Its save writes the merged local copy `{ ...char, ...body, updatedAt }` **and PUTs that same merged object** — never the bare form body, or the backup goes lossy again. `updateHp()` deliberately still PATCHes `/api/characters/:id/hp` unconditionally: `CampaignView.jsx` reads player HP from the server, and with the read-side overwrite gone the `updatedAt` bump is harmless.

**Rules:** never replace the local document wholesale from any remote source. When a page can operate on `local-`prefixed characters, always provide a localStorage path; never assume a server file exists.

### Sheet-owned fields live only in localStorage
These are written by the character sheet and are **not** part of the editor's form, so they exist only in the local document: `equippedItems`, `ammo`, `usedSpellSlots`, `featureUses`, `activeBuffs`, `activeConditions`, `hitDiceRemaining`, `temporaryHp`, death saves, `attunedItems`, `classes` (multiclass levels) and `levelChoices`.

**Rule:** any code that writes a whole character object must start from the current local copy and spread over it. A payload built only from form fields will drop every field in this list. This is why the editor PUTs `merged`, not `body`.

### Weapon damage strings carry the magic bonus twice
`equipment.json` stores a `+1 Longsword` as `{damage: "1d8+1", bonus: 1}` — the modifier is in **both** fields (65 weapon entries have a flat modifier baked into `damage`). The sheet already folds `wpn.bonus` into its damage modifier, so rolling `damage` raw counts it twice.

**Rule:** whenever `wpn.bonus` is added separately, run the damage string through `weaponDamageDice()` (or build the whole roll with `weaponDamageFormula(damage, dmgBonus, riderSuffix)`) from `dndHelpers.js`. Same family as the versatile-parsing note below. Two more traps in that helper:
- The strip regex must **not** eat a second dice group — `Flame Tongue` is `"1d8 + 2d6 fire"`, `Oathbow` `"1d8 + 3d6"`, `Frost Brand` `"1d8 + 1d6 cold"`. The lookahead is `(?![\d\s]*d)`, not a plain `(?!d)`, or `+ 12d6` gets partially stripped.
- Truthiness is not a damage check. `Net`'s damage is the em dash `'—'`, which is truthy — guard on "has dice **or** has a digit", or the Net grows a dead damage button.
- The button's **label must render the same sanitized string it rolls**, or the text and the result disagree.
- Read-time sanitising is deliberate: `equipment.json` is the source of the built-in data now, and saved characters (and homebrew copied from it) already carry `"1d8+1"`-style strings — "fixing" the JSON would not fix them, the read-time sanitising does.

### The number recorded must be the number showing on the die
A roll's value is **read off the settled die** — `readDie(def, quaternion)` in `utils/diceGeometry.js` — and the glow goes on the labels that show that value. Never produce the value any other way.

What went wrong before: the d10 and d100 were drawn as a stretched d8 with eight faces numbered 0–7 (00–70), and because that could not produce 1–10, `getTopFace` threw the face away and returned `Math.random()`. The die on screen and the roll history then disagreed almost every time. Two quieter cases of the same thing: a d2, d3 or d5 had no numbers at all and **always recorded 1**; and a d4, which never lands face-up, lit an arbitrary one of its three upward faces.

Rules:
- A die's mesh, physics body, labels and result all come from one definition (`getDieDef`). To add or change a die, change the definition — do not special-case a size inside `Dice3D.jsx`.
- If a size has no fair solid, do **not** fall back to a random number behind a die that shows something else: print the pre-rolled number on the die (the `default` branch of `build`), or use a real construction (d3 = cube with each number twice, d100 = two d10s).
- `onSettled` reports one result per *requested* die. A d100 is two physical dice; `combineParts` folds them (00 + 0 = 100).
- A d10 shows **0 for ten**, as real ones do. The history says 10. This is the one place the digit on the face and the recorded number differ on purpose. **Owner's decision (2026-11-29): the dice follow real D&D dice** — do not "fix" this by printing 10, and keep the d100 as a tens die plus a ones die (00 + 0 = 100).
- The no-WebGL fallback has no dice to read, so there it *is* a plain random number — nothing on screen can contradict it.

### One roll at a time — `rollDice3D` can return `null`
`DiceContext` holds the pending `resolve` and the roll's static bonus in single-slot refs, and a new roll clears the previous roll's delivery timer. A second roll started mid-flight therefore used to swallow the first roll's result, leaving a stale number on the button.

`rollDice3D` now guards on a `rollingRef` and returns `Promise.resolve(null)` while dice are in the air. **Rule:** every caller must guard — `const r = await rollDice3D(...); if (!r) return;` — before touching the result. Never `const { total } = await rollDice3D(...)`; that throws `TypeError: Cannot destructure property … of 'null'`. There are 12 call sites across `CharacterSheet`, `DiceRoller`, `Equipment`, `Homebrew` and `Spells`; grep for `= await rollDice3D` after any change. Callers with their own local `rolling` state must also clear it on the null path, or their button latches. Note the build does **not** catch this class of error.

The guard needs a **watchdog** to be safe. `rollingRef` is cleared inside `onDiceSettled`, and `Dice3D` arms its own 6 s safety timeout — but only *after* the `THREE.WebGLRenderer` is constructed. If that setup bails (no canvas, context lost on a GPU switch), `onDiceSettled` never fires, the guard is never released, and **every subsequent roll in the session returns `null`** until a page reload. `DiceContext` therefore arms a 10 s watchdog alongside the promise (comfortably past Dice3D's 6 s) that releases the guard and resolves `null`, cleared at the top of `onDiceSettled`. **Rule:** any code path that sets `rollingRef.current = true` must have a guaranteed release — don't rely on the renderer's own timeout.

**A renderer that throws is a different failure, and the watchdog does not cover it.** `new THREE.WebGLRenderer()` *throws* when WebGL is unavailable (hardware acceleration off, VMs, remote desktops), inside a `useEffect`. `Dice3D` is rendered by `DiceProvider`, which used to sit **outside** the `ErrorBoundary`, so React unmounted the whole app on the first roll. Now the constructor is in a `try/catch` that leaves `stateRef` null, the launch effect settles the roll with fair random values and no animation, and `ErrorBoundary` wraps `DiceProvider`. `Dice3D` remounts for every roll, so its cleanup must dispose scene resources and `mesh.clear()` each die (the glow `pulse()` loop runs until its label loses its parent). **Never call `renderer.forceContextLoss()` in that cleanup:** in dev, StrictMode runs the cleanup and then mounts again on the *same* canvas, which gets the lost context back — three.js then throws (`reading 'precision'`) and every roll silently falls back to no animation. The launchers run the dev server, so that is what every user sees.

### `CLASSES[cls].hitDice` is a bare `'d10'` — always add an explicit count
Hit dice are stored **without** a leading count: `hitDice: 'd10'`, and `HIT_DICE[cls]` is the same shape. A formula built by interpolating one directly (`` rollDice3D(hd) ``) is not a valid dice string.

This silently produced the wrong result rather than an error: `parseDiceFormula`'s dice regex required a digit before the `d`, so `'d10'` matched no dice group, fell through to the bare-integer branch, and the `10` was summed as a **flat modifier**. The level-up "Roll for HP" button therefore granted the maximum die every time and threw no dice at all — build clean, tests green, and in the player's favour, so nobody reported it.

Two defences, both in place:
- **Call sites interpolate a count** — `` `1${hd}` `` — as the short-rest hit-die spend has always done. Match that when adding a new one.
- **The parser tolerates a countless die** — the regex is `/(\d*)d(\d+)/g` with `count = Number(m[1] || 1)`, so `'d10'` is one d10. The strip pattern is widened to match (`/\d*d\d+/g`), or the leftover digits would be read as a modifier.

**Rule:** never pass a raw `hitDice`/`HIT_DICE` value to anything that parses dice. `weaponDamageDice` still uses the narrower `/\d+d\d+/` — a hand-edited `damage: 'd6'` would fall to its flat branch and drop the die; widen it if that ever becomes reachable.

### Grid tracks must be `minmax(0, 1fr)`
A bare `1fr` is `minmax(auto, 1fr)`, which **cannot shrink below its content** — one long feature description, spell name or homebrew item name then pushes the whole page wider than the viewport. Use `minmax(0, 1fr)` for every track (`repeat(6, minmax(0, 1fr))`, `'minmax(0, 2fr) minmax(0, 1fr) …'`), and add `minWidth: 0` to grid/flex children that hold long text — especially cells containing a `<select>`, which carries its own intrinsic width. `body { overflow-wrap: break-word }` and `.page { overflow-x: hidden }` back this up in `index.css`; `.wrap-text` is the opt-in for aggressive breaking. Do **not** apply a blanket `overflow-wrap: anywhere` — it breaks words mid-character even when the line has room. Check: `rg -n "gridTemplateColumns" client/src/pages/CharacterSheet.jsx | rg -v minmax` should return nothing.

### Horizontal overflow containment clips — it does not make things fit
Several containers set `overflow-x: hidden` to stop long text widening the page — `.page`, and the character sheet's own `st.sheet`. That has a cost: anything that still doesn't fit is **silently cut off** instead of producing a scrollbar. A truncated label is therefore a *layout* bug, not a text bug — the element needs room, not a shorter string.

Know which container is actually clipping. The sheet's header is clipped by **`st.sheet`'s** `overflowX: 'hidden'` (`CharacterSheet.jsx:847`), not by `.page`. The navbar is a sibling of `<Routes>` in `App.jsx` and is **not inside `.page` at all** — it overflowed the *document* instead.

This bit the character sheet header: the action row (Heroic Inspiration / Short Rest / Long Rest) exceeded the width and the labels were sliced off. The fix was to let the row move, not to shrink it — `st.header` gained `flexWrap: 'wrap'` so the buttons drop to their own line, and each button got `whiteSpace: 'nowrap'` so its label never breaks.

The navbar had the same failure (`⚙ Settings` clipped, document overflowing 18px). It now scales `padding`/`gap`/link-padding with `clamp(min, Nvw, max)` sized to resolve to the original pixel value at 1280px, keeps `.nav-link { white-space: nowrap }`, pins Settings with `flexShrink: 0`, lets `.nav-links` shrink and scroll (`minWidth: 0; overflow-x: auto`, scrollbar hidden) so its `nowrap` children can never spill out and overlap, and drops both the wordmark and the conditional **"My Sheet"** link below 1250px.

**This clips popovers too, not just labels.** A `position: absolute` tooltip/dropdown is clipped by any ancestor whose overflow is not `visible`, and `z-index` cannot rescue it — stacking order does not defeat clipping. Worse, setting `overflow-x: hidden` alone makes CSS compute the *other* axis to `auto`, so the sheet's horizontal containment silently started clipping vertically as well and cropped every tooltip inside it. `components/Tip.jsx` therefore renders its box `position: fixed`, placed from the trigger's `getBoundingClientRect()` on hover (flipping below when there is no room above, and clamping horizontally to stay on screen). **Rule:** any overlay that must escape a scroll/overflow container has to be `fixed` (or portalled) — never `absolute` inside it.

**Count the conditional links.** `Navbar` renders a 7th "My Sheet" link whenever `localStorage['ond-last-character']` exists *and* you are not currently on a sheet — which is every returning user on every other page. A width budget measured on a character sheet (where it is suppressed) or with a fresh profile will pass and still overlap in real use. That is exactly how the first attempt at this fix shipped an overlap at 900px and 1101px.

**Rules:**
- A fixed-height, non-wrapping bar (`height: 72px`, no `flexWrap`) will clip rather than reflow. Give it either `flexWrap` or viewport-scaled spacing.
- `whiteSpace: 'nowrap'` on a label plus `flexWrap` on its container is the pair that works; `nowrap` alone just moves the overflow.
- `minWidth: 0` lets a flex child shrink **below its content** — good for a text block that should wrap, wrong for a row of buttons, where it produces overlap.
- `scrollWidth` alone missed a clipped link: `.nav-links` scrolls (scrollbar hidden), so a link can be cut off inside it while the document has no overflow. When the Monsters link was added, the check also compares each `.nav-links` child's `getBoundingClientRect()` with the container's own rect (zero hidden overflow at 10 widths), and the link padding/font now scale too (`clamp(8px, 1.09375vw, 14px)` / `clamp(14px, 1.25vw, 16px)`).
- Verify by measuring **and** by eye, in the state a real user is in (conditional links present, on a page where they render). `document.body.scrollWidth` must equal `document.documentElement.clientWidth`, and no element's `getBoundingClientRect().right` may exceed it. Check the breakpoint boundaries too — the width *just above* a `max-width` media query is the worst case, since everything it hides is back.
- **Rect maths alone gives false positives** once a scroll container is involved: a child scrolled out of an `overflow-x: auto` row still reports an unclipped rect that appears to overlap its neighbours, while painting nothing. Confirm with a screenshot before believing an overlap.

### Server: ids from the URL never become paths unchecked; state-changing requests must be same-site
`routes/characters.js` built ``path.join(LOCAL_DIR, `${id}.json`)`` straight from `req.params.id`, and Express decodes `%2F` — so `GET/PUT/DELETE /api/characters/..%2F..%2Fpackage` read, rewrote or deleted arbitrary `.json` files. Ids are now validated with `router.param` (`/^[A-Za-z0-9_-]+$/`, which fits UUIDs and `local-<ts>-<rand>`) **and** the resolved path must stay inside `LOCAL_DIR`.

`cors()` is open and the server listens on every interface, so any web page in the user's browser could POST `/api/pull-update` or `/api/config/database`. A guard in `server.js` refuses state-changing `/api` requests whose `Origin` is neither the request's own host nor this machine's own address. **The Vite proxy shorthand `'/api': 'http://localhost:3001'` turns on `changeOrigin`** — a dev request arrives with `Origin: http://localhost:5173` but `Host: localhost:3001` — which is why "this machine" is allowed and a strict Origin == Host check would break every write in dev.

Related: an `async` Express 4 handler that throws outside its `try` is an unhandled rejection, and Node exits on those — validate `req.body` fields' **types** inside the `try` (a non-string field used to kill the server). `server.js` also logs `unhandledRejection` as a backstop.

**Endpoints that act with a stored secret are this-computer-only.** The campaign proxy (`/api/campaigns`), `/api/campaign-connection*` and `/api/campaign-host*` use the campaign-server password saved on this machine, so anyone on the player's LAN who could reach :3001 could otherwise act as that player. `requireLocal` (`server/localOnly.js`) needs all three: a loopback TCP peer, a `Host` header of localhost / 127.0.0.1 / [::1] (a DNS-rebinding page arrives with its own host name), and `originAllowed` — **for GET too** (open `cors()` would let a web page read the answers). Known blind spot, documented rather than engineered around: a LAN device browsing a dev server started with `vite --host` reaches :3001 through Vite's proxy (from 127.0.0.1, `Host: localhost`) and cannot be told apart; the launchers never pass `--host`. Unknown `/api/*` paths answer a JSON 404 before the SPA catch-all.

### Updates: only when strictly behind `origin/main`
`/api/check-update`, `/api/pull-update`, `start.sh` and `start.bat` all compared `HEAD != origin/main` and then offered `git reset --hard origin/main` — which, on a checkout with unpushed commits (a developer's), silently threw them away. An update is offered only when `git merge-base --is-ancestor HEAD origin/main` succeeds **and** `git rev-list --count HEAD..origin/main` > 0. Use `git rev-parse --verify --quiet origin/main`: without `--verify`, a missing ref prints the literal string `origin/main`, so the "no remote" branch never ran.

### (Historical) Seed scripts
The `server/seed-*.js` scripts, `update-descriptions.js` and `build-local-json.js` were removed in v1.12.0 with MongoDB; `client/src/data/*.json` is the source of the built-in data.

### Express JSON Limit
`express.json({ limit: '10mb' })` is required because character data includes base64 portrait images. Default 100KB limit causes `PayloadTooLargeError`.
- The **campaign server** (`campaignServer/app.js`) parses at most **8 MB** (sheet ≤ 1.5 MB + homebrew ≤ 1.5 MB + portrait ≤ 2 MB of data URL, with room), and only **after** the password check — an oversized body answers 413 `{ error: 'Too large' }`.
- The **campaign proxy** (`campaignProxy.js`) refuses a reply over **16 MB** (`Content-Length` or streamed) with 502 `bad-reply`.

### Git Safe Directory
Windows users cloning via `start.bat` may hit "dubious ownership" errors. The auto-update endpoint adds `safe.directory` config before any git operations. Both launchers do the same (`start.bat` and `start.sh`) — keep it before any other `git` call; a FUSE-mounted NTFS partition on Linux is a classic trigger too.

### `node_modules` is platform-specific — never share it across OSes without rebuilding
Vite's rollup and esbuild install a native binary for the current OS as optional dependencies; a tree built on Windows fails on Linux with `Cannot find module @rollup/rollup-linux-x64-gnu` (and vice versa). This checkout lives on a shared NTFS partition and is used from both. `scripts/ensure-deps.js` owns the fix: it writes a marker `node_modules/.ond-platform` (`linux-x64`, `win32-x64`, …) and wipes + reinstalls the tree when the marker is missing or does not match the running `process.platform-process.arch`. Both launchers (`start.bat`, `start.sh`) and the root `postinstall` call it; **do not add a bare `npm install` to a launcher** — it does not repair a foreign tree. `node --test scripts/ensure-deps.test.js` covers the decision logic (it deliberately runs on Node's built-in runner, because vitest itself cannot start on a foreign tree).

### A campaign-server connection problem must always come with a reason
Players report the red text verbatim, and a bare "not connected" sends everyone round in circles (it did with MongoDB Atlas, 2026-11-29: first the SRV lookup, then Atlas's IP allow-list). Every way to fail has a `code` and a sentence:
- **The proxy's `describeFetchError`** (`server/campaignConnection.js`): `refused` ("… refused the connection: the host's campaign server is not running, or the port is forwarded to the wrong computer."), `timeout` ("No answer from … The port is probably not forwarded on the host's router, a firewall blocks it, or the host is offline."), `bad-address`, `unreachable` (anything else, with the raw code in brackets). `testConnection` (Join's Test/Connect) maps thrown errors through the same function, so Join and the running pages say the same thing.
- **Connect tests with the same ping + whoami path the proxy uses** and saves only on success; **Test is a dry run** (`dryRun: true`: nothing saved, the current connection and its `rejected` flag untouched). Further codes: `not-ond` (something else answered), `protocol`, `bad-password`, `too-many-attempts`, `too-many-requests`, `busy`, `not-ready`, `not-connected`, `bad-reply`, and the client's own `own-server-down` (status 0 — also produced for Vite's empty `500 text/plain` when :3001 is down, see `ownServerDownReply`; under the launchers' dev server fetch never throws for a dead own server). They are all in the client's `CONNECTION_CODES` — **a new way to fail needs a code, a sentence and an entry there.**
- `campaign-not-found` is **not** a connection problem; it is the one answer that may clear a local link (see "Campaigns: one host runs the campaign server").
- **The page and the server update separately.** "Check Updates" replaces the files and the Vite page picks the new code up, but the running Node server keeps the old code until the app is restarted. The Campaigns page compares `GET /api/campaign-host`'s `version` with its own `VERSION` (`serverVersionMismatch`) and shows the restart hint. An old server answers that unknown path with **200 `index.html`** (its SPA catch-all), so "2xx but not JSON" counts as a mismatch too; the new server answers unknown `/api/*` with a JSON 404.

### Launchers: a retry loop must never open a window per pass, and must end without a key press
`pause` (bat) and `read` (sh) are not guaranteed to wait: with no keyboard attached they return at once. `start.bat`'s Node.js check was "not found → open the download page → `pause` → `goto START`"; opened on Linux, where `.bat` runs in Wine with no console, it opened nodejs.org about 13 times a second until the session was killed. Rules, for both launchers:
- open a URL **once** per run (first-pass branch in the bat, the `asked` flag in the sh), never inside the part of a loop that repeats;
- count the passes and give up (`NODE_TRIES` / `GIT_TRIES` / `CLONE_TRIES` → `:GIVE_UP`), or leave when the prompt fails (`read … || exit 1`);
- do not expect a retry in the same Windows window to see a fresh install — the window's `PATH` is older than the install. Look in the installers' folders (`:FIND_NODE`, `:FIND_GIT`);
- `start.bat` checks for Wine first and hands over to `start.sh`.

`node --test scripts/launchers.test.js` guards all of this, plus `start.bat`'s CRLF line endings and ASCII-only text. Details: `Docs/start-bat.md`.

### Batch: `%VAR%` inside a parenthesised block is expanded when the block is parsed
`if %ERRORLEVEL% neq 0` after a command inside `( … )` tests the value from *before* the block was entered, not the command's result. Use `!ERRORLEVEL!` (`setlocal enabledelayedexpansion` is on in `start.bat`) or restructure with `goto` labels so the check is on its own line. This is what made `start.bat`'s "Download failed" branch unreachable — `git clone` could fail and the script carried on as if it had succeeded.

### Batch: `%~dp0` never changes
It is the script file's own directory, not the current directory; `cd` + `goto START` cannot relaunch "from another folder" — the next `cd /d "%~dp0"` goes straight back, and that was the infinite "Downloading… / Download complete!" loop. To hand off to a copy elsewhere, `start "" /D "<dir>" "<dir>\start.bat"` and then either `exit /b` or, as `start.bat` does on purpose, fall into a `timeout`-paced message loop. **The `:DELETE_ME` loop in `start.bat` is intentional** — it repeats "you can delete this start.bat now" every 3 s so the outer window cannot be mistaken for a stalled download. Do not "fix" it into a single message, and the `start "OND Launcher" …` line must stay outside (before) the loop so the inner launcher is spawned exactly once. In bash the equivalent hand-off is `exec`, which cannot loop afterwards because it replaces the process — that is why `start.sh` shows the message once.

### Batch: cmd.exe reads a running `.bat` by byte offset — never keep running a file you just rewrote
cmd.exe does not load a batch file into memory; after each parsed statement (or parenthesised block) it reopens the file by path and seeks to the next byte offset. So when the update block in `start.bat` runs `git reset --hard origin/main`, the file under cmd's feet is replaced, and execution resumes at the old offset inside the **new** file — 12 bytes into an `echo` line this time (one harmless "'Checking' is not recognized"), but a future layout change above that block could just as easily land inside a `start "OND Server" cmd /k …` fragment. The rule: after any in-place update of the running `.bat`, `start "" /D "%~dp0" "%~f0"` and `exit` immediately so the fresh file runs from the top. bash is **not** exposed — it keeps the old inode open and finishes the old contents — so `start.sh` needs no equivalent.

### Vite Proxy
In dev mode, the Vite dev server proxies `/api/*` requests to `localhost:3001`. In production, Express serves both the API and the built client from `client/dist/`.

### localStorage Keys
- `ond-char-{id}` — Character data
- `ond-char-index` — Character ID index. Written by `createCharacter`'s local fallback, but the character list is actually rebuilt by scanning `ond-char-` prefixed keys, so this index is effectively **write-only / dead** — don't rely on it.
- `ond-homebrew` — Array of homebrew items
- `ond-theme` — Theme state object `{ preset, overrides, activeCustomName }`
- `ond-custom-presets` — Custom UI theme presets
- `ond-dice-theme` — Dice theme selection and settings
- `ond-custom-dice-presets` — Custom dice theme presets
- `ond-layout-{charId}` — Widget layout/positions, per character
- `ond-columns-{charId}` — Column count, per character (default 2)
- `ond-sidebar-{charId}` — Side-panel width in px, per character (default 340)
- `ond-tab-{charId}` — Last active character-sheet tab, per character (`actions`, `spells`, `inventory`, `features`, `subclass`, `progression`, `background`, `notes`); an unknown value falls back to `actions` (`shownTab`) instead of rendering an empty panel
- `ond-last-character` — Last viewed character ID
- `ond-dice-force` — Dice throw force level (1-4, default 2)
- `ond-monster-edition` — The Monsters page / initiative picker edition switch (`'2014'` | `'2024'`, default `'2014'`; `utils/monsters.js` `MONSTER_EDITION_KEY`). Independent of any character's ruleset
- `ond-player-name` — Player display name used for campaign join / roll-log attribution. **It is the player's whole identity in a campaign** (no accounts): the campaign's `players[].playerName`, the shared sheet and the initiative combatant are all matched by this exact string

### Heavy Armor AC
Heavy armor does NOT add DEX modifier. The `calcAC` useMemo must check subcategory. Subcategory strings are inconsistent — DB has "Heavy Armor" but local data may use "heavy". Always do case-insensitive matching with `.toLowerCase().includes('heavy')`.

### `char.features` Is Not Populated for Most Classes
**Gotcha:** At creation, `CharacterCreate` only sets `char.features` when the character has a **fighting style** (see the `...(fightingStyle && { features: [...] })` spread). A fresh Barbarian/Wizard/Cleric/Rogue/**level-1 Paladin** has **no `features` array at all** — which is why class features (e.g. Lay on Hands) historically showed up nowhere.

**Rule:** For display, derive class features from class data by level (`getClassLevels(class, ruleset)` for names, `CLASSES[class].features` + `listSubclassFeatures(class, subclass, ruleset, level)` for descriptions) rather than trusting `char.features`. The Actions tab's "Class Features & Actions" list does exactly this and merges any stored `char.features` extras on top. Filter bookkeeping rows with the `isNoise()` predicate: `ASI`, `Fighting Style`, and generic `<X> Feature` subclass placeholders (`Oath Feature`, `Domain Feature`, etc. — matched by `isSubclassPlaceholder`), which are replaced by the resolved subclass features. On the Progression rows, match placeholders with `isSubclassPlaceholder` **only**, never the whole noise predicate: it also matches `ASI` and would append the subclass feature twice on the 2014 Cleric 8 row.

### Campaign sharing: the copy never flows back, and a shared sheet never writes
Characters are local only (CLAUDE.md). A campaign holds a **read-only copy** of a linked character (a shared-sheet record on the campaign server), built by `buildShare` and uploaded by the owner's app. Rules that keep it that way:

- **Never read a shared sheet into a character.** Not on load, not as a "restore", not to fill a missing field. It lacks `notes` and the portrait by design, and it can be older than the local copy. The only consumers are the Players tab (summary) and `SharedSheet` (view).
- **A sheet opened from a campaign must not write anything.** `CharacterSheet` gets it through `useCharacter(id, { sharedChar })`, whose mutators are no-ops, under the id `shared-<sheetId>`. Any **new** `localStorage.setItem` or `fetch` in `CharacterSheet.jsx` must be skipped for it — check `readOnly` (or `isSharedId(charId)` in the module-level layout helpers). The E2E check is: open a shared sheet, then confirm `localStorage` has no `ond-char-`, `ond-layout-`, `ond-columns-`, `ond-sidebar-`, `ond-tab-` or `ond-last-character` key for it.
- **The shared homebrew overlay is memory-only.** `setSharedHomebrew` feeds `readHomebrew()` (consumption) and nothing else. Never route it through `readHomebrewRaw`/`writeHomebrew`, and always clear it on unmount, or another player's items leak into the viewer's own pages.
- **The portrait travels separately, and never inside a roll.** A portrait is a base64 data URL inside the character. Sending it with every roll put up to 200 copies in the campaign record. It is uploaded once per change (`avatarSig` handshake) into the shared sheet (stored in its own `.avatar.txt` file on the host), and pages load it from `GET …/sheets/:sheetId/avatar`. An `/uploads/…` portrait is a file on its owner's machine — other players cannot load it; **the uploader's own proxy inlines it** before forwarding, and the campaign server refuses `/uploads/` paths (`cleanAvatarUrl`), so it never reads files because a friend asked.
- **Store the sheet as JSON text.** Character maps are keyed by item/feature names (`"Arrows, +1"`, `"$x"`); as text every key survives untouched, the size check is one string length, and old copies stay readable.
- **Linking is two writes that must agree:** `players[].characterId` on the campaign and `campaignId` on the local character. The sheet posts rolls, shares itself and shows the turn bar **only** when the local character has `campaignId` — until sheet sharing was added nothing ever set it, so the roll log stayed empty for everyone. `setLocalCampaignLink` is the one function that writes it — and `campaignServerId`, the campaign server it belongs to (and clears both from every other character); it does not bump `updatedAt`, because linking is not an edit.
- **`char.campaignId` can change from outside the sheet** (the campaign page, possibly in another tab; or the sheet's own turn bar / share hook clearing a stale link). `useCharacter` adopts the link fields from the `storage` event (`applyStoredCampaignLink`, which compares **both** `campaignId` and `campaignServerId`) and drops them on the same-tab `ond-campaign-link-cleared` event (`withoutCampaignLink`); without these the open sheet's next save restores the old value.

### Campaigns: one host runs the campaign server; every player's own server proxies to it
There is no central OND server. One player (usually the DM) runs the campaign server from their app (`server/campaignServer/`, a second HTTP server on its own port, default 3005); every player's own :3001 forwards `/api/campaigns/*` to it (`server/campaignProxy.js`). `fetch('/api/characters/<someone else's id>')` still asks **your own** machine, which has never seen that character — anything other players must see has to go through the campaign server. Rules for campaign code:
- **All changes go through the store's lock** — `store.mutate(id, fn)` or `store.exclusive(async tx => …)`. Several players change the same campaign in the same second (a roll, an initiative, "next turn"); the lock serialises them. **Inside `exclusive` use only `tx.*`**: the mutex is a promise chain and is not re-entrant — a public mutator there would deadlock, so it rejects at once with `store: use tx inside exclusive`. Leave/unlink do the player change and the sheet removal in one `exclusive`.
- **Every sub-document gets an `_id`** — players, sessions, rolls, combatants — via `newPlayer`/`newSession`/`newRoll`/`withId` (Mongoose used to do this silently). The tracker depends on it: whose turn it is is a combatant id.
- **Ids are 24-hex strings, validated (`ID_RE`) before any file path**; a player name is never part of a file name.
- **Never accept a whole campaign back from a client.** `PUT /:id` whitelists its fields (`cleanEditable`); a page that loaded the campaign a minute ago would otherwise overwrite the players, the roll log and the encounter.
- **Whose turn it is is a combatant id, not an index.** The order re-sorts every time someone rolls, joins or is removed.
- **Turn changes carry the turn the caller saw** (`{ from }`). The DM and the player whose turn it is can both press at once; without the check the turn skips somebody. (With a single combatant both presses legitimately match `from`.)
- **A background refresh must never be able to link.** `PUT …/sheets` links a character only with `link: true`, which only the campaign page's picker sends. A refresh is accepted only for the character that is already linked, and answers 409 otherwise.
- **Never compare timestamps made on different machines.** The host stamps rolls now, but the page still asks for what comes *after roll id X* in the log — keep it that way for anything a client stamps.
- **A poll that was in flight during a local action is stale.** `CampaignView` drops it (`changeSeq`). Applying it once showed a just-unlinked character as linked again — and the keep-my-sheet-current effect then re-shared it, undoing the unlink on the server.
- **Players on different versions:** v1.12 and later cannot talk to v1.11 (which used MongoDB Atlas) at all; everyone in a group needs the same version.
- **A local link is cleared only by `shouldClearCampaignLink` + `dropStaleCampaignLink`:** 404 + `code: 'campaign-not-found'` + an upstream `X-OND-Server-Id` + the character's `campaignServerId` matching or absent (an old link). **Never** on a network error, 401, 429 or 5xx. The proxy **never invents `X-OND-Server-Id`** (its own answers carry none), the campaign server's catch-all 404 and the join-code 404 never carry `campaign-not-found`, and shared (read-only) sheets never clear anything (both callers are gated by `!readOnly`). Clearing must go through `dropStaleCampaignLink`, so the open sheet in the same tab drops the link from memory too.

### The campaign server is exposed to the internet
Once the host forwards the port, anyone can reach it. The password is the trust boundary (anyone with it can delete campaigns or spam rolls, as with Atlas). Rules:
- **Only `/api/campaign-server/*` and `/api/campaigns/*` may ever be mounted on it** (`campaignServer/app.js`). No static files, no client, no characters, no config, no homebrew inbox, no uploads. **No CORS** — no web page can drive it from a visitor's browser.
- **Auth runs before the body parser**, so an unauthenticated 8 MB body is never parsed. Errors are generic (`{ error: 'Server error' }`, logged on the host) — never `err.message` or a stack.
- Limits are keyed by `req.socket.remoteAddress` only, **never `X-Forwarded-For`**; IPv6 per **/64**. 5 distinct wrong passwords in 10 minutes block for 1 minute, doubling up to an hour; a 600/minute request cap; at most 2 scrypt checks at once and 32 waiting (else 503 `busy`); `headersTimeout`/`requestTimeout`/`maxConnections` set.
- The verified password's SHA-256 digest is cached (scrypt costs ~50 ms per poll otherwise); `authenticator.reset()` clears it — and the failed-digest memory — whenever the password changes.
- **A repeated identical wrong password must not count** (the per-client failed-digest memory answers it at once, with no scrypt), identical attempts in flight share one check, **and** the player's proxy stops forwarding after a `bad-password` reply until new credentials are saved (`connections.isRejected()`). Both exist so a player's stale pollers (CampaignView every 3 s, the turn bar, SharedSheet, the share hook) cannot lock them out after the host changes the password. Keep both.
- The password travels in plain text over HTTP (base64 is encoding, not encryption) — the host panel says not to reuse one. Each player's `campaign-connection.json` stores it in plain text, including the host's own (next to the hashed `config.json`).

### Feat Effects on the Character Sheet
Feats affect the sheet through two channels:
1. **Additive derived-stat bonuses** — data-driven via the `FEAT_EFFECTS` table in `dndConstants.js` (e.g. `Alert: { initiative: 5 }`, `Observant: { passivePerception: 5, passiveInvestigation: 5 }`). `CharacterSheet` sums them in the `featEffects` useMemo (keyed on the normalized `featSet`; the summing itself is `featEffectTotals(char)` in `utils/campaign.js`, shared with the campaign's sheet summary and the initiative tracker — as are `jackOfAllTradesBonus` and `initiativeModifier`) and adds them into `initiative` / `passivePerception` / `passiveInvestigation`.
2. **Context-conditional effects** — evaluated inline where the sheet already knows the condition: `Medium Armor Master` raises the medium-armor DEX cap 2→3 in `calcAC` (only when medium armor is equipped; `featSet` is a `calcAC` dependency), and `Tavern Brawler` makes the Actions-tab Unarmed Strike die 1d4.

**Rules:**
- Only add a feat to `FEAT_EFFECTS` if its bonus is **unconditional** AND the target stat is recomputed from scratch each render.
- Do **not** apply bonuses to **stored** stats like `char.speed` or `char.maxHp` (Mobile, Tough) at render — those are persisted/editable and a display-time bonus would double-count; handle them in the level-up/edit flow instead.
- Ability-score feat bonuses (`+1 STR`, etc.) are applied to `abilityScores` **in the creator** via `FEAT_ABILITY_BONUSES` (fixed abilities apply automatically; choice/half-feats like Resilient/Observant show a picker). They flow into every derived stat from there, so never add them again at render. The **editor** does NOT auto-apply them (its scores are manually edited and a saved character already includes the bonus) — it shows a reminder note. Same split for `FEAT_HP_PER_LEVEL` (Tough) and Resilient's save proficiency.
- Most feats (advantage, resistances, reactions, proficiency grants, situational combat riders) have **no flat sheet number** — do not invent one; applying a conditional bonus unconditionally is a correctness bug.
- Always read feat names through the normalized `featSet` (handles `string | {name}` entries from old saves).
- **A feat in the `FEATS` table is descriptive-only until it is explicitly wired.** Adding a feat's text does not make its mechanics happen. The wiring maps: `FEAT_EFFECTS` (unconditional derived-stat numbers), `FEAT_ABILITY_BONUSES` (+1 ability, fixed or choice), `FEAT_HP_PER_LEVEL` (Tough), `FEAT_PROFICIENCY_GRANTS` (Skilled → skill/tool picker), `MAGIC_INITIATE_CLASSES` (which spell lists Magic Initiate may draw from, **per ruleset**) plus the per-character `char.featSpellLists` that records the choice. A feat not in any of these grants nothing mechanically — which is correct for the many conditional/situational feats (advantage, reactions, riders) that have no flat sheet number, but was a bug for Skilled/half-feats which do. Armor/weapon-proficiency feats (Heavily/Lightly/Moderately Armored, Weapon Master) are intentionally left descriptive because the character model has no armor/weapon-proficiency field and the sheet doesn't enforce it — they still grant their `+1` via `FEAT_ABILITY_BONUSES`.

### Feat-granted spell lists (`char.featSpellLists`)
Magic Initiate grants spells from **another class's** list, so the character must record which list they chose or every spell browser filters them out. That choice lives in `char.featSpellLists`, shaped `{ 'Magic Initiate': ['Cleric'] }` — **array-valued**, because the 2024 feat is repeatable and this avoids a later data migration. The allowed classes per ruleset are in `MAGIC_INITIATE_CLASSES` (`dndConstants.js`): 2014 = Bard/Cleric/Druid/Sorcerer/Warlock/Wizard, 2024 = Cleric/Druid/Wizard. Never hardcode either list — route through `char.ruleset` / `form.ruleset`.

**Rules:**
- Read through `allowedSpellClasses(char)` / `spellMatchesClasses(spell, allowed)` (`utils/spellAccess.js`), which union all of the character's classes (via `getCharClasses`, so multiclass works) with the feat lists. Never filter a spell browser on `char.class` alone.
- Normalise values with `[].concat(v)` at every read site — old data may hold a bare string.
- The field is only persisted if it is in the editor's **form object**; the form *is* the save body, so a field missing there is silently dropped on every save.
- Non-casters must not be short-circuited out of the spell list when a feat list is present — a Fighter or level-1 Paladin is exactly the character this serves.
- Paladins and Rangers still have no cantrips of their own; the feat's `+2 cantrips / +1 spell` cap on the sheet is the only reason a Paladin has any.

### Normalizing feat names — use `normalizeFeatNames`
`dndHelpers.normalizeFeatNames(feats)` returns names only, handling the `string | {name, prereq, desc}` mix from old saves and dropping nulls. Use it before any `.includes('Feat Name')` test — a bare `includes` silently fails on the object form, which shows up as a UI control that never appears. (Components still carry older inline copies of this normalisation; prefer the helper in new code.)

### `NumInput` accepts 0 and negatives — never fall back on falsy
`NumInput` (used for every numeric field) commits on blur. Parsing must treat **empty/NaN** as the "no value" case, not falsy — `parseInt('0')` is `0`, which is falsy, so `parseInt(raw) || min` wrongly snaps a legitimate `0` (or a cleared field) to `min`. With the misc-bonus boxes (`min: -10`/`-20`) that surfaced as every score dropping by 10 and the field refusing to hold `0`. Correct pattern: `let v = parseInt(raw, 10); if (Number.isNaN(v)) v = 0; then clamp to [min, max]`. Any new min/max defaulting must key off `Number.isNaN`, not truthiness.

### AC is auto-recomputed — use `acBonus` / `acOverride`, not `armorClass`
The sheet's `calcAC` memo recomputes AC from equipped armor + DEX every render and writes it back to `char.armorClass` via a `useEffect`. So **directly editing `char.armorClass` does nothing** — it's overwritten on the next load. To adjust AC, use `char.acBonus` (a misc modifier added to the calc) or `char.acOverride` (a fixed value that short-circuits the calc when non-null/non-empty). Both are set in the editor's Combat section. Same idea applies to any future "stored" stat the sheet derives — add a bonus/override field rather than expecting a plain edit to persist.

### Effective ability scores = base + `abilityBonuses`
The sheet and editor read ability scores through an effective `scores` object = `char.abilityScores[ab] + char.abilityBonuses[ab]`. `abilityScores` is the **base** (what the ability-entry UI and ASI level-ups write); `abilityBonuses` is a separate per-ability misc layer (items/homebrew). Keep them separate so switching entry method or applying an ASI doesn't clobber the bonus, and so nothing double-counts. `char.initiativeBonus` is the analogous misc layer for initiative.

### Ruleset (2014/2024) must be threaded through spell math in three places
Spell limits live in **three parallel spots** that all take a `ruleset` argument and must stay in sync: `maxSpellLevel` and `getSpellInfo` (in `dndHelpers.js`, used by the **creator**), and `getSpellLimits` (local to `CharacterEdit.jsx`, used by the **editor**). The sheet derives its own limits inline (search `PREPARED_HALF`/`rangerPrepared2024` in `CharacterSheet.jsx`) and reads slots via ruleset-aware `getSpellSlots`/`getMulticlassSpellSlots`. The 2024 differences: **Paladin & Ranger gain Spellcasting at level 1** (2014 = level 2 — don't `return null` below level 2 when `ruleset === '2024'`), and **2024 Ranger is a prepared caster** (WIS + ½ level) instead of known. Paladins/Rangers have **no cantrips** in either edition (no `CANTRIPS_KNOWN` entry) — that's correct, not a gap. If you change one copy, change all of them, or "switching ruleset" silently fails to propagate.

**Eldritch Knight / Arcane Trickster** are subclass casters, so all four sites (`maxSpellLevel`, `getSpellInfo`, the editor's `getSpellLimits`, the sheet's inline limits) call `thirdCasterSpellInfo(cls, subclass, level, ruleset)` (`subclassData.js`) **before** any class gate — the numbers live once, in `THIRD_CASTER_PROGRESSION` (`subclassSpells.js`; the 2024 counts are the least-certain data). Each takes a trailing `subclass` argument. `isThirdCaster(cls, subclass)` keys on the subclass; `getSpellSlots(cls, level, ruleset, subclass)` uses `THIRD_CASTER_SLOTS`, `spellcastingAbilityFor` gives INT and `spellListClassFor` the Wizard list. The 2014 school rule (Abjuration/Evocation or Enchantment/Illusion, plus any-school picks at 3/8/14/20) is `thirdCasterSchoolStatus`. The sheet and editor pass `otherListClasses: allowedSpellClasses(char)` — every class list plus feat lists — so a Wizard spell another class also offers isn't off-school (the editor passed only feat lists before v1.9.1 and disagreed for multiclass). The creator passes `[]`: it only offers the primary class's own list, so it can be stricter but never looser.

### Versatile weapons — two grips, two rolls
A versatile weapon stores its one-handed die in `damage` (e.g. `1d8`) and its two-handed die inside a property string, `"versatile (1d10)"` (magic weapons may read `"versatile (1d10+1)"` — parse only the `\d+d\d+`, the `+N` is already in `wpn.bonus`). The sheet renders both a 1H and a 2H damage button. Fighting-style riders are grip-specific: **Great Weapon Fighting** reroll applies to the two-handed grip only (and to pure two-handed weapons), **Dueling** to the one-handed grip only — so the 2H roll's damage bonus drops the Dueling +2.

### Action Side Panel — Guard Optional Fields
The `type: 'action'` side panel is reused for weapon-style actions **and** for class features (which have no `toHit`/`proficient`). The stat grid must guard those fields (`sidePanel.data.toHit != null && {...}`) and filter with `.filter(i => i && i.value)`, otherwise features render "To Hit: +undefined" or a spurious "Proficient: No".

### Multiclassing
Multiclass characters carry a canonical `char.classes = [{class, subclass, level}]` (per-class levels); `char.class/subclass` = primary (classes[0]) and `char.level` = **total** level. Single-class characters have **no** `classes` array.

**Rules:**
- Never read `char.class`/`char.level` directly for class-derived math — go through `getCharClasses(char)` (from `utils/multiclass.js`), which synthesizes a one-element array for single-class characters (and ignores a *stored* one-element array — see "A one-element `classes` array is not authoritative"). This keeps existing single-class saves working and all code uniform.
- **Spell slots:** use `getMulticlassSpellSlots(getCharClasses(char))` → `{ standard, pact }`. A single standard caster uses its own class table (a pure Paladin 5 has 2nd-level slots — the combined formula would be wrong); 2+ casters use the combined-caster-level multiclass table. Warlock Pact Magic is **always** separate (`pactData`), and can coexist with standard slots — render both blocks independently, never `spellSlotData.pact`.
- **Extra Attack does not stack** across classes — use `getMulticlassExtraAttacks` (max, not sum).
- **Hit dice** are per-class pools (`getHitDicePools` / `formatHitDice`), not a single `NdX` string. `char.hitDice` is a display fallback only.
- After any level change, run `syncPrimaryFromClasses(classes)` to keep `class/subclass/level/proficiencyBonus` consistent with the `classes` array. Proficiency bonus is based on **total** level.
- The sheet's **Level Up modal** (header button for milestone characters, XP bar when ready in XP mode) advances an existing class or adds a new one (enforcing `MULTICLASS_REQS` for the new class **and every current class**, against effective scores; applying `MULTICLASS_PROFICIENCIES`), and **prompts for a subclass** when the advanced/added class hits its `subclassLevel` without one. Levelling raises current HP by the HP gained (it does not heal to full) and adds one hit die. CharacterEdit's simple "Lv Up" advances the **primary** class only when multiclass, and disables the raw total-level input to avoid desyncing from `classes`.
- **Progression tab** renders one `renderClassSection(ctx)` per class from `charClasses`. When multiclass, level-choice storage (`char.levelChoices`) and expand-state keys are **namespaced by class** (`${cls}:${level}` / `${cls}-...`) so two classes never collide; `getSelected` scopes its scan to the current class. Subclass picks update the matching entry in `char.classes` via `syncPrimaryFromClasses`; fighting styles are stored per-class as `Fighting Style (Cls): X` features. Single-class characters keep the original un-namespaced keys — do not change that or existing saves lose their choices.

### Fighting Styles
`CharacterSheet` reads the character's fighting styles from `char.fightingStyle` (single-class) **and** from features named `Fighting Style (Cls): X` (multiclass) into the `fightingStyles` set. Combat effects: Archery (+2 ranged hit), Dueling (+2 one-handed melee damage), Defense (+1 AC in armor, in `calcAC`), Great Weapon Fighting (reroll damage dice ≤2 for two-handed/versatile melee), Two-Weapon Fighting (light melee — the app already adds the ability mod to all weapon damage, so this is a badge only). **GWF reroll gotcha:** it's applied numerically in `doRollWithResult` via the `rerollLow` option (post-processing `result.results`), not in the 3D physics — the reported total reflects the reroll but the settled 3D die faces show the original roll.

### Ruleset (2014 / 2024)
Characters carry a `ruleset` field (`'2014'` default, or `'2024'`). Class-derived data must flow through the ruleset-aware helpers so revised-rules characters compute correctly: use `getClassLevels(cls, ruleset)` (not `CLASS_LEVELS[cls]` directly) for features/progression, `getSubclassLevel(cls, ruleset)` (not `CLASSES[cls].subclassLevel`) for when a subclass unlocks, and pass `ruleset` to `getSpellSlots(cls, level, ruleset)` / `getMulticlassSpellSlots(classes, ruleset)`. 2024 level-1 additions live in the `RULESET_2024_ADD` table (classData); descriptions for the new feature names live in `featureDescriptions.js`. Current 2024 coverage: Weapon Mastery at L1 (Barbarian/Fighter/Monk/Paladin/Ranger/Rogue), Spellcasting at L1 (Paladin/Ranger with L1 slots), Divine Order/Primal Order/Innate Sorcery/Eldritch Invocations@1/Ritual Adept, and subclass choice at level 3 for all classes. Extend `RULESET_2024_ADD` (and `RULESET_2024_ADD` descriptions) to add more; keep 2014 behavior untouched and write feature text in the app's own words. **Subclass** lists, features and spells are ruleset-keyed too — never read `CLASSES[cls].subclasses` or `SUBCLASS_FEATURES` from a page; see "Subclass data is ruleset-keyed — go through `subclassData.js`".

**Weapon Mastery is 2024-only and the gate belongs on the consumer.** The Actions-row mastery badge checks `mastery && WEAPON_MASTERY_CLASSES[char.class] && char.ruleset === '2024'`; without that last term a **2014** Fighter also saw the badge. The Homebrewer itself is deliberately **not** ruleset-aware — it has no character in context, `ond-homebrew` is global across every character on the browser, and the same custom weapon may be used by a 2014 and a 2024 character at the same table. Homebrew weapons therefore always offer the mastery field; the consumer decides whether to honour it.

### `btoa`/`atob` are Latin-1 — never base64 user text directly
`btoa` throws `InvalidCharacterError` on any codepoint above 255, and `atob` returns Latin-1 code units. The Homebrewer's "Copy Share Code" was `btoa(JSON.stringify(data))` with no `try/catch`, so it threw inside the `onClick` and **did nothing at all** for any spell whose description contained an em dash, a curly quote, a bullet or an ellipsis — which is exactly what a pasted description contains. Use `encodeShareCode` / `decodeShareCode` in `utils/homebrew.js`.

**The decode order is load-bearing: UTF-8 first, Latin-1 second.** A legacy Latin-1 code containing e.g. `é` (0xE9) is a lone high byte, which `TextDecoder('utf-8', { fatal: true })` rejects, so it correctly falls through to `JSON.parse(bin)`. A pure-ASCII code decodes identically either way. **Reversing the order would silently mojibake every newly generated code.** Two tests guard this: a legacy fixture and an em-dash round trip on a *freshly generated* code.

Related: **a clipboard write is not a guarantee.** `navigator.clipboard.writeText` rejects outside a secure context (`http://` on a LAN IP is a real deployment shape here) and when permission is denied. Always give the user the text as well — the Homebrewer reveals the code in a read-only, select-on-focus textarea before it even tries the clipboard.

### Homebrew: normalise on read, and never let a normaliser run on a write path
`utils/homebrew.js` has **two** read functions and the split is a safety property:
- `readHomebrew(opts)` — normalises and **drops** records it cannot understand. For consumers only.
- `readHomebrewRaw()` — parses, coerces a non-array to `[]`, and does nothing else. For `save`, `deleteItem`, `doImport` and Duplicate **only**.

Every mutation rewrites the **whole array**, so a null-dropping read on a write path is a silent delete: saving or deleting one item would erase every record with an unrecognised `type` or a non-string `name` — exactly the records a hand-edited or badly imported share code creates. The correct statement of the policy is *"normalise on read; on write, rewrite only the record the user touched and pass everything else through untouched"*. An unrecognised record is hidden from every list and left on disk; **there is no repair UI, and it should not be "helpfully" surfaced or cleaned**.

The array-level mutations (`upsertHomebrewRecord`, `removeHomebrewRecord`, `appendImportedRecord`) are exported pure functions rather than inline component logic, so the preservation property can actually be asserted — this repo has no jsdom and no testing-library, and a test cannot render the page or "perform a save". `charSync.js`'s `resolveLoadAction` is the same pattern.

`requiresAttunement` is the legacy key; `attunement` (the `equipment.json` name) is canonical. `normalizeHomebrewItem` reads either and writes both, and `requiresAttunement` stays in `TYPE_FIELDS`' equipment list on purpose — `pruneToType` runs on every save, so removing it would strip the legacy key on the first re-save and break the downgrade path the alias exists to protect.

**Homebrew inbox items are tracked by `_inboxId`, not `_id`.** The inbox sync (`utils/homebrewInbox.js`) finds the copy of a file by `_inboxId` and remembers each file's content hash in `ond-homebrew-inbox-seen`. Keep `_inboxId` in `META_FIELDS` (or an edit severs the link and the next file change adds a second copy), strip it from Duplicate and share codes (or a copy gets overwritten by the file), and never clear the seen-map to "fix" something — that re-imports every inbox item the user deleted. The server needs a restart to pick up a new route; an old server just 404s and the page ignores it.

**A field rename is not a fix if nothing renders the field.** `Equipment.jsx` has two item lists and homebrew items only ever render through the thin one; canonicalising the attunement key was invisible until that block actually rendered it. Check *which* list reads a field before claiming a fix is user-visible.

### Cantrips scale by character level, with exceptions
Cantrip damage scales on the **5/11/17** tiers by **character** level, in both 2014 and 2024 (PHB p.211, Acid Splash). It is not slot-based — neither edition upcasts a cantrip with a slot, so `getUpcastDamage` correctly returns early on level 0. Use `cantripDamage(spell, char.level || 1)` (`dndHelpers.js`); `char.level` is the **total** level, kept in sync by `syncPrimaryFromClasses`.

**A blanket "any level-0 spell with dice damage scales" rule is wrong** and mis-scales at least 19 `spells.json` entries. The exclusions:
- **`CANTRIP_NO_SCALE`** — Eldritch Blast (gains *beams*: 1/2/3/4 separate attack rolls at 5/11/17, each still 1d10 — a blanket rule makes it one 4d10 hit), Magic Stone and Shillelagh (no level progression at all), Green-Flame Blade (its stored `1d8` is already the 5th-level value, so scaling runs one die high at every tier). **Booming Blade is deliberately not excluded** — its `1d8` is the movement damage and really does go 1d8/2d8/3d8/4d8.
- **`source: 'race'`** — all 15 racial pseudo-spells with level-0 damage, including the ten Dragonborn Breath Weapons, which progress 2d6/3d6/4d6/5d6 at levels **1/6/11/16**, a different tier set entirely.
- Homebrew cantrips have no `source`, so they scale by design. Corollary, accepted: because the set is name-keyed, a homebrew spell *named* "Eldritch Blast" is excluded too.

**Do not key cantrip scaling on `scaling`.** Measured in `spells.json`: `scaling` is `''` on 382 entries, absent on 68, and a dice string on 71. There is **no** `"None"` value anywhere in the file — that string is only the label of an `<option value="">` in `Spells.jsx`. The `'cantrip'` sentinel never appears in the local JSON (the DB seeds that wrote it were removed in v1.12.0); it survives only as an option in `Spells.jsx`'s "+ Add Spell" form, which maps it to `''` on save (homebrew cantrips scale by level without it, and `validateHomebrew` rejects `scaling` on a level-0 spell).

### Active Weapon-Buff Spells
`SPELL_WEAPON_RIDERS` (dndConstants) maps spells like Hunter's Mark/Hex to `{ die, type }`. `char.activeBuffs` holds the currently-active ones; the Spells tab's Activate toggle spends a slot and adds the name, `doLongRest` clears them, and the Actions tab appends `+die` to weapon damage formulas and shows a badge. To add a spell, add it to `SPELL_WEAPON_RIDERS` — no other change needed.

### Spell Slot Types
Four slot systems coexist:
1. **Full casters** (Wizard, Cleric, etc.) — Standard slot progression
2. **Half casters** (Paladin, Ranger) — Half the slots; 2014 from level 2, 2024 from level 1 (Artificer: rounded-up half caster from 1)
3. **Third casters** (Eldritch Knight Fighter, Arcane Trickster Rogue) — `THIRD_CASTER_SLOTS` from class level 3 (max 1st/2nd/3rd/4th at 3/7/13/19), the same in both rulesets; they add ⌊level ÷ 3⌋ to a multiclass caster level
4. **Pact Magic** (Warlock) — Few slots, all at highest level, recharge on short rest
