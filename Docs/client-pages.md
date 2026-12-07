# Client Pages Reference

## Home.jsx (~185 lines)
Landing page with navigation cards to Characters, Spells, Equipment, Monsters, etc.
- Shows app version from `client/src/version.js` (bottom right, styled as accent badge)
- "Check Updates" button fetches from GitHub and offers to pull latest
- "Changelog" button opens modal overlay with full version history (rendered from CHANGELOG.md via Vite `?raw` import, Unreleased section and HTML comments stripped)
- Health check indicator for server connection status
- Simple markdown-to-JSX renderer for changelog (headings, bullets, bold, dividers)

## Characters.jsx (~99 lines)
Character list page showing all saved characters as cards.
- Loads from localStorage (`ond-characters-*` keys)
- Falls back to server API if localStorage is empty
- Each card shows: portrait, name, race, class, level, HP bar
- Delete button with confirmation
- "Create New Character" link

## CharacterCreate.jsx (~2158 lines)
Multi-step character creation wizard with 8 steps:
1. **Race** — Select race/subrace, shows racial traits
2. **Class** — Select class, shows hit die/saves/proficiencies
3. **Ability Scores** — Point buy system (27 points) or manual entry
4. **Skills** — Toggle skill proficiencies (limited by class)
5. **Background** — Select background, shows feature/proficiencies
6. **Description** — Name, alignment, portrait (with ImageCropper)
7. **Equipment** — Browse/add equipment, class-recommended gear
8. **Spells** — Select known/prepared spells if spellcaster
- Back/forward navigation between steps
- Feat selection with hover tooltips (Tip component). Feats in `FEAT_PROFICIENCY_GRANTS` (Skilled) render a picker to choose their granted skills/tools; picks merge into skill/tool proficiencies on save. Half-feats in `FEAT_ABILITY_BONUSES` apply their `+1` to `abilityScores` (choice feats show an ability picker, fixed feats apply automatically with a confirmation line); Resilient also adds the save proficiency; `FEAT_HP_PER_LEVEL` (Tough) adds bonus max HP. **Magic Initiate** shows a picker (choose a class → 2 cantrips + 1 first-level spell) whose picks are added to `preparedSpells`; the sheet raises the cantrip/spell counters by the feat's allowance. The class options come from `MAGIC_INITIATE_CLASSES[ruleset]` (2014 = six lists, 2024 = Cleric/Druid/Wizard) and reset when the ruleset changes, and **the chosen class is persisted** as `featSpellLists: { 'Magic Initiate': ['Cleric'] }` so the sheet's and editor's spell browsers can offer that list later.
- **Stale picks never reach the save.** Changing an earlier step doesn't reset every later pick in state, so `submit` trims instead: spells through `trimSpellPicks` (current class list, max spell level, counts — the Review step shows the same trimmed list), tools to `toolChoiceCount`, languages to the allowance (deduplicated), subclass only when `offeredSubclass(cls, subclass, level, ruleset)` keeps it (the ruleset offers it and the class has reached its subclass level — multiclass rows get the same trim), fighting style only at/after `FIGHTING_STYLE_CLASSES[cls].level` (saved as both `fightingStyle` and the `Fighting Style: X` feature). Feats over the ASI allowance are trimmed in state (with their bonuses). Blank or duplicate multiclass rows don't count toward level, HP or `classes`.
- The spell list reloads when the class **starts casting** (`[cls, canCast]`) — level and ruleset are set on later steps, so keying on the class alone left Paladins/Rangers with an empty list. The Fighting Style picker shows on the Class step regardless of level.
- Class skill picks exclude skills already granted by background, race or Skilled; a stale pick can be cleared and doesn't count.
- Level, XP, manual scores and multiclass levels use `NumInput`; rolled HP is clamped to the class die.
- **Subclasses are ruleset-aware (`subclassData.js`).** The Class step has a compact **2014/2024 ruleset toggle** above the class grid (the same state as the Combat step's Ruleset card, which stays), because the subclass list and the level it unlocks at depend on it. The subclass chips, the Details select and the multiclass rows list `getSubclasses(cls, ruleset)`; a `useEffect` on `[cls, ruleset]` clears a subclass the new class/ruleset doesn't offer (main class and every row). **Multiclass rows are gated** like the main class: the select is disabled below `getSubclassLevel(row class, ruleset)` and shows "— Subclass (lvl N+) —". "Level 1 Features" (Class step and Review) come from `getLevel1Features(cls, ruleset)`, so a 2024 Cleric/Sorcerer/Warlock no longer lists a subclass choice that comes at 3.
- **Draconic HP/AC and EK/AT.** `activeSubclass = offeredSubclass(...)` drives HP (`subclassHpBonus`: +1 max HP per Sorcerer level for Draconic, main class and rows), AC (`unarmoredBaseAC` with the subclass — "Unarmored (Draconic)") and spells: `getSpellInfo(..., activeSubclass)` with `spellcastingAbilityFor`, the list from `spellListClassFor` (an Eldritch Knight / Arcane Trickster picks from the Wizard list, INT), plus a 2014 Warlock patron's expanded spells. The 2014 EK/AT school rule disables off-school picks once the any-school budget is used (`thirdCasterSchoolStatus`). An "Always prepared from <subclass>: …" line lists the subclass spells (display only — never saved into `preparedSpells`).
- Saves character to localStorage with `local-{uuid}` ID

## CharacterSheet.jsx (~4745 lines)
Full interactive character sheet — the main feature of the app.

### Key Components:
- **NumInput** — Number input that stores raw text while focused (prevents deselection bug)
- **DebouncedTextarea** — Textarea that syncs on blur only
- **wrapWidget()** — Function (not component) that wraps sections in draggable widgets
- **RollBtn / ProfDot / SkillRow / SaveRow / SpellCard** — module-scope components (never defined inside the sheet's render) that read per-render values from the `SheetCtx` context provided around the sheet

### Tabs:
- **Actions** — Weapon attacks (equipped), unarmed strike, **racial natural weapons** (Aarakocra Talons, Lizardfolk Bite, etc. from `NATURAL_WEAPONS` — rollable attack + damage), spell attacks with upcast support, and a **Class Features & Actions** list. Versatile weapons show both a **1H** and **2H** damage roll (the 2H die comes from the `versatile (…)` property); Great Weapon Fighting / Dueling apply to the correct grip. Rollable features (Second Wind, Sneak Attack, Divine Smite, Bardic Inspiration, Song of Rest — via `utils/featureRolls.js`) show an inline dice button. The feature list is *derived by level* from `getClassLevels` + `CLASSES` (descriptions) + unlocked subclass features from `listSubclassFeatures(cls, subclass, ruleset, level)` (e.g. Lay on Hands / Rage / Channel Divinity / Sneak Attack; a legacy pick's rows are labelled "(2014 rules)"), so it works for every class/level even when `char.features` is empty. Bookkeeping rows (ASI, generic subclass placeholders) are filtered; each row shows its unlock level and opens the full description in the side panel. Features descriptions fall back to `utils/featureDescriptions.js`. Limited-use features show a −/＋ **usage counter** (remaining/max from `utils/featureUses.js`) that resets on long rest (all) or short rest (short-recharge features). Unarmed Strike scales with Monk Martial Arts (die by **Monk** level via `martialArtsDie`; Monks use the better of STR/DEX for unarmed strikes and monk weapons) and the Tavern Brawler feat (1d4). Spell attacks/DCs here use `getSpellcastingClasses(char)[0].ability` (the creator never saves `spellcastingAbility`). The ammo a weapon uses must still be equipped; an emptied stack's count is removed so re-adding it starts full
- **Spells** — Spell list by level, preparation toggle, slot tracking with +/- buttons. Cantrip/spell **limits** are enforced (prepared casters = ability mod + level; known casters use `SPELLS_KNOWN`; cantrips use `CANTRIPS_KNOWN`; summed across multiclass) with X/Y counters (a caster class whose Spellcasting hasn't started — 2014 Paladin/Ranger at level 1 — has a real cap of 0 and no DC), and each leveled spell has a **Cast** button that spends a slot of its (upcast) level and disables when none remain. The **"+ Add / Remove Spells" browser** filters to every list the character can actually draw from — all of their classes (so multiclass characters see both) plus any feat-granted list from `char.featSpellLists` — via `allowedSpellClasses` / `spellMatchesClasses` in `utils/spellAccess.js`. Spells with no class list (homebrew/racial) always pass. It previously filtered to the primary class alone, which left a Paladin with Magic Initiate looking at an empty list. **Subclass spells:** domain / oath / circle (with the chosen land) / 2024 subclass spells and an Arcane Trickster's Mage Hand are derived (`getAlwaysPreparedSpells`, memoized before the early returns) and merged as tagged copies by `resolveSheetSpells` — each shows a source badge (e.g. "Life Domain"), has no unprepare button, and doesn't count (`spellLimitCounts`); in the browser they render as a disabled ✓ "Always prepared — <source>"; names missing from the spell data are listed in a dim "Always prepared (not in the spell list)" line. A 2014 Warlock's patron spells widen the browser (`extraSpellNames`). **Eldritch Knight / Arcane Trickster** get DC/attack (`getSpellcastingClasses`), slots (`THIRD_CASTER_SLOTS`) and limits from `thirdCasterSpellInfo`; the 2014 school rule disables an off-school pick once the any-school budget is used, with a tooltip ("Eldritch Knight spells must be Abjuration or Evocation (1 of 1 any-school picks used)")
- **Inventory** — Equipment list with equip toggle, weight, rarity colors, ammo tracking, browse/add
- **Features** — Subclass cards (one per class with a subclass, from `listSubclassFeatures` — a legacy pick is labelled "(2014 rules)" / "(2024 rules)", an unknown/homebrew subclass shows "No built-in feature data for this subclass"), class features, racial traits, feats, background feature
- **Subclass** — (between Features & Traits and Progression) one card per class entry from `buildSubclassPanel(char)` (`utils/subclassPanel.js`). A class below its subclass level shows "Unlocks at <Class> level N (M more levels)" with the options read-only and dimmed; a class ready to choose lists the options as clickable rows; a class with no built-in list (homebrew class name) says to enter one in the editor. A chosen subclass shows its description, the legacy "(2014 rules)" / "(2024 rules)" or "(custom)" label and note, the Draconic HP note, a **Change subclass** toggle (confirm first; the text names the Champion style drop when leaving Champion), **Gained** / **Upcoming** features, subclass spells (always prepared / added to your spell list / later, and "Choose your land" for a Circle of the Land without one), and the **subclass choices** (Totem, Hunter, land, Champion style, maneuvers) with their current pick and a **"Choose in Progression →"** deep link (`openProgressionAt` expands the row and card and scrolls to `#prog-<kp>lvl-N`). Picks and changes go through `applySubclassPick`, the same handler as the Progression card. The header's class badges open the tab, and a gold **"Choose subclass"** badge shows while any class `needsPick`. The saved tab (`ond-tab-{id}`) is validated: an unknown value falls back to Actions
- **Background** — Personality, ideals, bonds, flaws
- **Notes** — Free-text notes with DebouncedTextarea
- **Progression** — Level-up choices: ASI/feats, subclass, class features. Renders one section per class for multiclass characters (via `renderClassSection`), with choice storage namespaced by class so classes don't collide. Every card stores its pick under **its own level** (`getLevelChoices` stamps `level`; old saves are repaired on load with `relocateOrphanedChoices`); only subclass / pact boon / land terrain may show a pick from another level. ASI picks go through `asiChoiceEffect`; a chosen half-feat with a choice shows an ability picker (Resilient adds that save). Expertise cards list the character's proficient skills. **Subclass-aware:** the subclass card lists `getSubclasses(cls, char.ruleset)` and, for a legacy pick, notes "Kept from the 2014 rules — pick a 2024 subclass to switch"; Hunter and land cards use `getHunterOptions` / `getLandOptions` (a stored pick from the other edition is listed with its edition label); the Champion's Additional Fighting Style (L10 in 2014, L7 in 2024) is stored as `Fighting Style (Champion): X` beside the class style. Picking a subclass goes through the sheet-level `applySubclassPick` → `subclassPickPatch` (shared with the Subclass tab): the `levelChoices` mirror, the `classes` sync, the Champion style drop and Draconic HP — a gain is added to Max/current HP, a loss is never subtracted; a gold notice toast reminds the player to adjust Max HP in the editor (and warns when a switch back to Draconic may count twice). Re-picking the current subclass does nothing. The subclass card ticks the **live** class subclass (not the `levelChoices` mirror, which an editor or Level Up change leaves stale), and the land card falls back to a `Circle Land: X` feature (`circleLand`). The class-info card has a "Subclass tab →" link, and each row has the DOM id `prog-<kp>lvl-N` for the tab's deep links. Progression rows append the resolved subclass feature to a `<X> Feature` placeholder (`isSubclassPlaceholder`) or show it as its own "◆ name" line (2014 L1 domain features, 2024 L3 features)

### Major Systems:
- **Weapon Masteries** — 2024 PHB weapon masteries (Cleave, Graze, Nick, etc.) shown as purple badge on weapon attacks; full description in side panel; only active for classes with Weapon Mastery feature (Fighter, Barbarian, etc.)
- **AC Calculation** — Auto-calculates from equipped armor + DEX + shield; with no armor, Barbarian/Monk Unarmored Defense or a Draconic formula (13 + DEX / 10 + DEX + CHA) via `unarmoredBaseAC(getCharClasses(char), …)`; homebrew armor adds its `bonus` (built-in magic armor already includes it). The value is written back to `char.armorClass` only once equipment data has loaded
- **Skills / passives / initiative** — expertise doubles proficiency everywhere, including passive Perception/Investigation/Insight; Bards add Jack of All Trades (half proficiency, from the level the class table grants it) to non-proficient skills, passives and initiative
- **Level Up** — a header **Level Up** button (milestone characters; XP characters use the XP bar) opens the modal. HP gain = die/average + effective CON (min 1) + Tough + `subclassHpDelta` (Draconic: +1 per Sorcerer level, +3 for a 2024 pick at 3); the subclass prompt lists `getSubclasses(class, char.ruleset)`; current HP rises by the gain; one hit die is added. Cancel and Confirm are disabled while the HP die rolls. Adding a second class migrates the first class's Progression picks (`migrateSingleClassChoices`)
- **Roll System** — All rolls use 3D dice, logged to roll log with toast notifications. **One roll at a time:** `rollDice3D` returns `null` while dice are in the air and `RollBtn` renders disabled (50% opacity), so a second click can't swallow the first roll's result and leave a stale number showing
- **Weapon Damage Buttons** — Built by `weaponDamageFormula(wpn.damage, dmgBonus, riderSuffix)`. A magic weapon's `+N` is baked into both its damage string *and* its `bonus` field, so the damage string is sanitized at read time — otherwise the 1H button double-counted and disagreed with the 2H button. Flat-damage weapons (Blowgun, `damage: "1"`) roll their modifier instead of scoring 0; weapons with no damage value (Net, `"—"`) show no damage button at all. The button's label renders the exact string it rolls
- **Conditions** — Active conditions that auto-modify rolls (disadvantage, auto-fail)
- **Currency** — Compact horizontal widget with conversion system
- **Ammo Tracking** — Auto-subtracts ammo when ranged weapons are used
- **Rest System** — Short rest (spend hit dice modal; always opens so pact slots and short-rest features recover even at full HP; buttons disabled while a die rolls), Long rest (full HP, slots and features; regains half the hit dice, min 1, via `hitDiceAfterLongRest`)
- **Layout columns** — widgets saved in a column the current count doesn't render are folded into the right column (on the count change and at render)
- **Spell Slots** — Track usage with +/- buttons per spell level
- **Defenses** — Resistances, immunities, vulnerabilities editor. Class defenses come from `getClassDefenses(class, level, subclass, { features, levelChoices })` — a 2014 Totem Warrior with the Bear spirit resists all but psychic while raging
- **Death Saves** — Track successes/failures
- **Carrying Capacity** — STR x 15, shows current weight
- **Multiclassing** — All class-derived stats route through `utils/multiclass.js`. Spell slots use the combined caster level (Warlock pact shown separately, per-class DCs), Extra Attack takes the best class, hit dice show as per-class pools with a die picker on short rest, and features aggregate across all classes. The **Level Up modal** advances an existing class or multiclasses into a new one (enforcing ability requirements + granting reduced proficiencies). Header shows the "Fighter 5 / Wizard 5" breakdown

### State Management:
- `useCharacter(id)` hook for character data + auto-sync
- `equipCache` ref for caching equipment API data
- `rollLog` state for dice roll history
- `rollToast` state for roll notifications
- `conditions` state for active conditions
- `upcastLevels` state for spell upcasting
- `shortRestModal` state for hit dice spending UI

## CharacterEdit.jsx (~2252 lines)
Edit form for existing characters with tabbed sections. Sections are **keyed by name** (`SECTIONS` array; the `section` state holds the name and each panel is gated on `section === '<name>'`), so inserting a section never shifts the others:
- **Basic Info** — Name, race, class, level, alignment, portrait. **Subclass is a read-only summary** (`formatClasses(form, { withSubclass: true })` for multiclass, else the subclass or "— none —") with an **"Edit in Subclass section →"** button. Lv Up adds `subclassHpDelta` (Draconic +1 per Sorcerer level) and names it in the alert
- **Subclass** — (right under Basic Info) one block per class entry from `buildSubclassPanel({ ...char, ...form })`, so a multiclass character's **second class** gets a subclass select too. Each select lists `subclassSelectOptions(class, current, ruleset)` with "— None —": a value not in the ruleset's list is appended as "(2014 rules)" / "(2024 rules)" / "(custom)" and kept, with a note ("From the 2014 rules — its features are kept" / "Not a built-in subclass — no features will be listed"); it is disabled below the subclass level while empty ("<Class> chooses a subclass at level N."). Writes go through `withClassSubclass(prev, index, value)` (`subclass` for a single class; `classes` + the primary `subclass` for multiclass). A Draconic subclass shows a reminder to adjust Max HP (no HP is applied here). Read-only below: description, features ("Lv N — name", upcoming dimmed), "Always prepared: …", and the subclass choices ("Lv N · label — ✓ pick / Not chosen", made on the sheet's Progression tab). Switching away from a subclass whose choices were made warns "Choices made for <old> stay saved." (the old subclass read from the load snapshot `char`, matched by class name), adding that a Champion's extra fighting style is removed when the sheet next opens
- **Ability Scores** — Standard array / point-buy / manual entry for the base score, plus per-ability *Misc Bonus* boxes (`abilityBonuses`) for items/homebrew kept separate from the base and folded into the effective `scores` everywhere. Saving-throw proficiencies are class-locked by default; an *Override — edit any save* toggle makes them freely clickable.
- **Skills** — Toggle proficiency (click) / expertise (right-click), capped at the class/background/feat max; an *Override — ignore skill limit* toggle bypasses the cap.
- **Combat** — Max HP, Speed, Gold (writes `currency.gp`, which the sheet displays, as well as the legacy `gold`); *Initiative Bonus* (`initiativeBonus`); and an Armor Class block with a *Misc AC Bonus* (`acBonus`) and *Override AC* toggle (`acOverride`) — because the sheet auto-recomputes AC from equipped armor, a plain AC number can't stick, so these are the way to adjust/fix it
- **Equipment** — Manage inventory items
- **Spells** — Add/remove known spells (class list, limit-checked, **ruleset-aware** via `getSpellLimits` — a 2024 Paladin/Ranger can prepare spells from level 1). **Eldritch Knight / Arcane Trickster** are casters here too: caster classes filter on `spellcastingAbilityFor`, the list comes from `spellListClassFor` (Wizard), `getSpellLimits(…, subclass)` has a third-caster branch from `thirdCasterSpellInfo` (Magic Initiate stacks), and the 2014 school rule disables off-school picks unless Override is on. A 2014 Warlock's patron spells join the list (`extraSpellNames`); always-prepared subclass spells are listed on their own line and excluded from the counts. Limits are computed per **caster class at its own level** (summed for two or more casters), and the casting modifier falls back to the class's own ability when `spellcastingAbility` is unset. A **Magic Initiate picker** appears when the character has that feat (feat names normalized via `normalizeFeatNames`, since old saves store objects): choose a class from `MAGIC_INITIATE_CLASSES[form.ruleset]` and it is saved as `featSpellLists: { 'Magic Initiate': ['Cleric'] }`, which also unions that class's spells into the editor's own list — including for non-casters like a Fighter or a level-1 Paladin. An "Override — add any spell" toggle adds *any* spell by name or via a full-spell-list search, ignoring class/level/known-prepared limits; works on non-casters too (item/feat-granted spells, homebrew). Writes into `preparedSpells`.
- **Features & Feats** — Edit class features and feats (with Tip tooltips). An "Override — add any feat" toggle bypasses the ASI limit and allows adding a custom (homebrew) feat name. Feats with mechanical effects (proficiencies, `+1` ability, save proficiency, bonus HP) show a reminder note pointing to the section to set them; proficiency-granting feats also raise the Skills/Tools limits by their grant count. Editor stats stay manual (no auto-apply) to avoid double-counting a saved character's creation-time bonuses
- **Details** — Background, personality, bonds, flaws
- **Notes** — Free-text notes
- **Settings** — Level up, character-specific settings (ammo tracking)
- **Stat Breakdown** — Read-only provenance view: every derived number (ability scores = base + misc bonus, proficiency bonus, initiative, AC, max HP, passive Perception, spell save DC/attack, all saves, all skills) shown with its component parts, for debugging a too-high/too-low stat. Initiative shows the ruleset-aware Alert bonus (2014 +5 / 2024 +PB)
- Hover effect on tabs (cc-skill class)
- ImageCropper for portrait editing
- **Data flow:** local-first — load reads `localStorage` (`ond-char-{id}`) and only falls back to `/api/characters/:id` when there is no local copy. Save **re-reads the local copy at save time** (so sheet changes made in another tab since the editor opened survive), writes `{...latest, ...form, updatedAt}`, and then PUTs that merged object for non-local ids. If the local write fails (storage quota) the save stops and shows an error instead of "Saved!". A real multiclass `classes` array is loaded into the form; class edits update `classes[0]`, and the Subclass section updates the matching class entry (`withClassSubclass`). The standard-array tab is seeded from the scores and point buy writes only the clicked score. Portraits are stored as a data URL (like the creator), not via `/api/upload`. See `known-patterns-and-gotchas.md` → "localStorage is authoritative"

## Spells.jsx (~600 lines)
Spell browser/reference page.
- Filters: level, school, class, search text
- Uses local JSON data from `client/src/data/spells.json` only (the Database data source was removed in v1.12.0)
- **New Spell** saves a homebrew spell on this browser (`validateHomebrew` + `writeHomebrew`, `'cantrip'` scaling mapped to `''`)
- Shows homebrew spells, read through `readHomebrew({ type: 'spell' })` (`utils/homebrew.js`), which normalises old records on the way out
- Cantrip damage scales with the level box (5/11/17) via the shared `cantripDamage` helper — the page's local `scaledDice` is gone
- Expandable spell cards with full details
- Roll buttons for damage/healing spells (3D dice)
- Rarity coloring for magical spells
- Blue AOE badge showing shape and size (e.g., "AOE: 20ft Sphere")

## Equipment.jsx (~625 lines)
Equipment browser/reference page.
- Filters: category (weapons/armor/gear/tools), rarity, search
- Uses local JSON data from `client/src/data/equipment.json` only (the Database data source was removed in v1.12.0); empty result → "No equipment matches these filters."
- Shows homebrew items, read through `readHomebrew({ notType: 'spell' })` (`utils/homebrew.js`)
- The category filter uses `matchesEquipCategory`, so homebrew Item/Gear and Ammo appear under "Adventuring Gear" / "Tool" / "Pack" (they store `category: 'item'` / `'ammo'`)
- Homebrew rows render attunement (`(A)` badge and "(requires attunement)" when expanded), "Strength Required: N", and damage coloured by `DMG_COLORS` — which now covers all 13 damage types, not just the three physical ones
- Expandable cards with properties, damage, weight, cost
- Roll buttons for weapon damage
- Rarity color coding (common→artifact)

## Homebrew.jsx (~943 lines)
Custom content creator.
- Create: spells, weapons, armor, items, ammo
- **DiceFormulaBuilder** — Visual dice formula creator (choose die type + count + modifier) with "Test Roll" button that rolls the formula using 3D dice and shows the full equation inline. Module scope, not defined inside the page component.
- **Share System** — UTF-8-safe base64 via `encodeShareCode` / `decodeShareCode` (`utils/homebrew.js`). The code is always shown in a read-only, select-on-focus textarea under the item, so a blocked clipboard is not a dead end. Import decodes UTF-8 first and legacy Latin-1 second, then runs `sanitizeImported` and reports why a code was rejected.
- **All storage goes through `utils/homebrew.js`.** The page reads its list with `readHomebrew()` (normalising) but every mutation — save, delete, import, duplicate — reads `readHomebrewRaw()`, so a record the normaliser cannot understand is hidden from lists but never written out of existence.
- **Per-type validation** (`validateHomebrew`) blocks a save only where the sheet would otherwise mis-compute: name; weapon category/damage/damage type; armor type and base AC (1-30, shields 1-5); ammo type; spell level 0-9, school, and upcast scaling only on levelled spells. An `M` component with no material text is an **amber warning**, not a block, as is a name that collides with an existing item.
- **Type switching clears the old type's fields** (`resetFormForType`); `pruneToType` on save means junk keys from an earlier type cannot survive an edit.
- **Duplicate** button next to Edit; the list is sorted by type then name.
- A failed write (storage full) keeps the form open with the user's input and says so.
- All data saved to localStorage (`ond-homebrew` key)
- **Homebrew inbox.** On open and every 4 s while the tab is visible (`INBOX_POLL_MS`), `syncHomebrewInbox()` (`utils/homebrewInbox.js`) pulls `GET /api/homebrew-inbox` and merges new/changed files into `ond-homebrew`; a change bumps `inboxRev`, which re-runs `load()` with the current filter and search. A gold banner lists what was added / updated / incomplete / rejected until dismissed, and a red line lists inbox files that couldn't be read. An offline server or one without the route is silently ignored. Items show "by Claude" unless the file sets `createdBy`. Duplicate and the share code drop `_inboxId`, so a copy is the user's own
- Homebrew items appear in Spells/Equipment browsers, the character sheet, and the character editor's spell override search
- **Monsters are not listed here.** `load()` drops `type: 'monster'` and shows "Homebrew monsters are on the Monsters page" with a link to `/monsters?source=homebrew` (and the count). Importing a monster share code here says so too, and an inbox notice for a monster adds "(on the Monsters page)"

**Spell fields:** Level, school, casting time, range, duration, damage type, attack type (melee/ranged), saving throw (STR-CHA) + save effect, concentration, ritual, AOE (shape + size), components (V/S/M + material), classes (multi-select), damage formula + scaling, higher levels description

**Weapon fields:** Subcategory (Simple/Martial Melee/Ranged), damage formula + type, bonus (+1/+2/+3), ammo type, **Weapon Mastery (2024)**, properties, magical, attunement.
Properties are the ten real PHB entries (Ammunition, Finesse, Heavy, Light, Loading, Reach, Special, Thrown, Two-Handed, Versatile) — **"Range" was removed**, it is a glossary heading, not a property. Versatile, Thrown and Ammunition carry their parameters and are stored exactly as `equipment.json` stores them (`versatile (1d10)`, `thrown (20/60)`, `ammunition (80/320)`), which is what the sheet parses. An unrecognised property from an old save is shown as a read-only chip with an ✕.

**Armor fields:** Type (Light/Medium/Heavy/Shield), base AC, bonus (+1/+2/+3), STR requirement, stealth disadvantage, magical, attunement. The armor type shows its AC formula live (`Light → AC + DEX`, `Medium → AC + DEX (max 2)`, `Heavy → AC (no DEX)`, `Shield → +AC`).

**Item/Gear fields:** Subcategory (Adventuring Gear/Potion/Scroll/Wondrous Item/etc.), magical, attunement

**Ammo fields:** Ammo type, stack size, bonus, magical, extra damage formula. Stack size now sets the starting count on the sheet (via `defaultAmmoCount`, unless the item name carries its own `(N)`), and the extra damage dice are added to the weapon's damage roll.

## Monsters.jsx (~375 lines)
The monster database (`/monsters`, Navbar "Monsters", a Home card).
- **Edition switch** 2014 (SRD 5.1) / 2024 (SRD 5.2): `EditionToggle` (`components/EditionToggle.jsx`), stored in `ond-monster-edition`. It belongs to the page, not to a character's ruleset (no character in context). Loads the edition with `loadMonsters` (lazy chunk) and merges homebrew made for both editions or this one (`monstersForEdition`).
- **Filters:** search (literal), creature type, size, CR min/max, source (`all` / `srd` / `homebrew`, plus "MM 2014 (local)" when local entries exist), sort by name or CR. `?source=` preselects the source (the Homebrewer links `?source=homebrew`); `?edit=<id>` opens a homebrew monster in the form.
- **Rows** expand to `MonsterStatBlock`. Actions: SRD and local rows offer **Customize** (a homebrew copy, " (custom)"). Homebrew rows offer Edit, Duplicate, **Share code** and Delete. Share is disabled, with a tooltip, for a copy made from a local MM entry (`canShareMonster`). **New Monster** and **Import** (share code) are at the top. The form is `MonsterForm`, and saving goes through `utils/homebrew.js` (`readHomebrewRaw` → `upsertHomebrewRecord` → `pruneToType`).
- **Homebrew inbox:** one `syncHomebrewInbox()` on mount (the Homebrewer is the page that polls).
- **Local MM entries** (2014 only, when `loadLocalMonsters()` returns any): "MM 2014 (local)" badge (own colour, tooltip), a "check" marker on rows whose import produced `parseWarnings` (the stat block lists them), and a footer line saying they come from the user's own copy and are never uploaded.
- **Footer:** both SRD attribution statements and the changes note (`SRD_ATTRIBUTION`, `MONSTER_CHANGES_NOTE`).
- Module-level components: `MonsterActions`, `MonsterRow`.

## Campaigns.jsx (~270 lines)
Campaign list page, plus hosting / joining a campaign server.
- **On mount** loads `campaignConnectionApi.get()` + `campaignHostApi.status()` and switches on `campaignsPageView` (`utils/campaignServer.js`):
  - `'restart'` — `serverVersionMismatch`: the running server is another version than the page (404, 200 `index.html` from an old server, or a different `version`) → "close OND and start it again";
  - `'own-server-down'` / `'not-local'` (opened from another computer: the endpoints are this-computer-only) → one sentence each;
  - `'panels'` — not connected, **or connected but `rejected`** (the host changed the password) → `HostPanel` + `JoinPanel` (`components/CampaignServerPanel.jsx`) and **not** the list; when rejected, a "The host changed the password…" line and the address prefilled in Join. **Join's Test is a dry run** (`campaignConnectionApi.check`: nothing saved, the current connection untouched); Connect saves only after the same test passes;
  - `'list'` — `ConnectionBar` ("Hosting on port N" + Stop, or "Connected to <url>" + Disconnect) and today's list. When the host's own connection points at its stopped server, `HostPanel` replaces the bar so it can be started again (blank password = the saved one) or given a new password.
- Create / join a campaign and the list all go through `campaignRequest` (no direct `fetch`), so `code` and the server's sentence flow through. A list failure that is a connection problem shows `r.error` + **Change server** (back to the panels) + Retry.
- Shows existing campaigns as cards; links to CampaignView for details

## CampaignView.jsx (~520 lines)
Single campaign page. Tabs: **Players, Initiative, Rolls, Sessions, Notes** — the open tab is in the URL (`?tab=initiative`), so the sheet's turn bar can link straight to the tracker.

- **One refresh for everything live:** `GET /api/campaigns/:id/live` every 3 s (skipped while the browser tab is hidden) returns players, new rolls (`?after=<newest roll id it has>`), shared-sheet summaries and the encounter. A response that was in flight while this page changed something is dropped (`changeSeq`) — see the gotchas file, "Campaign sharing".
- **Connection banner:** two or more polls in a row that fail with a connection problem (`nextFailureCount` + `isConnectionProblem`) show `connectionBanner(r)` above the tabs — e.g. "Lost the connection to the campaign server — the host stopped it or went offline. Retrying…", "The host changed the campaign server password. Reconnect on the Campaigns page.", or, on the host's own machine, "Your campaign server is stopped. Start it on the Campaigns page."; the first good poll clears it. A load that fails with a connection problem shows the same sentence + the server's exact text + a Campaigns link, and retries every 3 s.
- **Server id:** `serverIdRef` remembers the `X-OND-Server-Id` of the last good answer and passes it to `setLocalCampaignLink` (`campaignServerId` on the character) on link and relink; the keep-current effect relinks when the mark is missing **or** was made on another server.
- **Players tab** — a `PlayerCard` per member, filled from the *shared sheet summary* (portrait, level, class, HP + temp HP, AC, initiative modifier, passive Perception, conditions, "Updated 3 min ago"). **View Sheet** opens `SharedSheet`; on your own card it is **Open My Sheet** (your real character). Your own card also has Link / Change Character, Stop Sharing and (non-DM) Leave Campaign with an inline confirm.
- **Link = share.** Picking a character uploads its copy (`shareCharacter(…, { link: true })` — the only place that links) and writes `campaignId` onto the local character (`setLocalCampaignLink`). The picker offers this browser's characters first; a server-backup copy only for a character this browser has never opened.
- **Keeps your copy current:** while the page is open, an effect re-uploads your linked character when the local one is newer than the shared one (`needsReshare`) or nothing is shared yet — which is also what brings a character linked before sheet sharing existed up to date — and makes sure the local character carries `campaignId`.
- **Initiative tab** — `components/InitiativeTracker.jsx` (see client-components.md). A red dot on the tab while an encounter runs. The DM adds creatures from the monster list (2014/2024 SRD, homebrew, local MM in 2014) or by hand, and sees AC, editable HP and the stat block.
- **Rolls tab** — shared roll log; each entry's portrait comes from the roller's shared sheet.
- **Not a member yet:** a banner with "Join as <name>".
- Module-level sub-components: `Portrait` (image with a fall-back initial), `Stat`, `PlayerCard`, `LinkCharacterBtn`.

## SharedSheet.jsx (~90 lines)
Route `/campaigns/:id/sheet/:sheetId` — another player's character, read-only.
- Fetches the shared copy (`GET /api/campaigns/:id/sheets/:sheetId`; a failure before the first copy shows the server's own sentence, `r.error`), re-checks every 5 s with `?ifNewer=` (the server answers `{ unchanged: true }`), and renders `<CharacterSheet shared={…} />`.
- Sets the owner's bundled homebrew as an in-memory overlay (`setSharedHomebrew`) **before** the sheet renders and clears it on unmount.
- Gives the sheet the character under the id `shared-<sheetId>`, with the portrait pointed at the campaign's avatar endpoint and no `campaignId`.
- Remounts the sheet (React `key`) when the inventory changes, because the sheet looks item details up once per mount.

### CharacterSheet in read-only mode (`shared` prop)
`shared = { char, viewId, backTo, playerName, updatedText }`. The sheet renders as usual, but: `useCharacter` returns no-op `setChar`/`updateField`/`updateHp`; nothing is written to localStorage (`ond-last-character`, `ond-tab-*`, and the layout/sidebar/column saves all skip a `shared-` id); rolls are not posted to the campaign; a blue "Read-only" banner replaces the action buttons (rests, Level Up, layout edit, editor are hidden); Back returns to the campaign. Controls further down the sheet still look live — they simply do nothing.

### CharacterSheet campaign hooks (your own sheet)
When the character has a `campaignId`: `useCampaignShare` keeps the shared copy fresh; `logRoll` posts each roll to the campaign's roll log and sends an **Initiative** roll (normal, advantage or disadvantage) to the tracker — which takes it while everyone is still rolling, and ignores it once turns are under way if you already have a number (reroll from the tracker instead); `CampaignTurnBar` shows the turn order above the header.

## Settings.jsx (~755 lines)
App settings with 2 tabs:
- **UI Themes** — 17 presets + custom color overrides for all CSS variables
- **Dice Themes** — Customize 3D dice appearance
- (The Database tab — MongoDB connection string, Test Connection, Upload Data — was removed in v1.12.0; the campaign server is set up on the Campaigns page.)
