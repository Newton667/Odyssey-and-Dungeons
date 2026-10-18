# Review: Subclass tab on the sheet + Subclass section in the editor

**Date:** 2026-09-27
**Scope:** working-tree diff vs `4ef3bec` (v1.9.1): `CharacterSheet.jsx`, `CharacterEdit.jsx`, `spellAccess.js` (+test), new `client/src/utils/subclassPanel.js` (+test), `CHANGELOG.md`, `Docs/client-pages.md`, `Docs/client-context-hooks-utils.md`, `Docs/known-patterns-and-gotchas.md`
**Plan:** `Docs/plans/2026-09-27-subclass-category-ui.md` (tracking: `Docs/increments/2026-09-27-subclass-category-ui.md`, 5/5 done)
**Agents:** reviewer, DNDAuditor
**Verdict:** clean with minor fixes — no HIGH or MEDIUM findings from either agent; 4 LOW (UI polish)

**Checks run at review time:** `npm test` 369/369 (13 files); `vite build` clean; undeclared-identifier scan (with the file list) clean; executor browser checks on the isolated :5174 origin 47/47 (Increment 2: 10, Increment 3: 23, Increment 4: 14), re-run against the final code. The orchestrator re-ran the suite, build and scan independently.

## Findings

### HIGH
None.

### MEDIUM
None.

### LOW
- **[CONFIRMED · reviewer, verified by orchestrator]** `client/src/pages/CharacterSheet.jsx:2970-2972` (`switchTo`) — after a confirmed switch in the Subclass tab's "Change subclass" list, `expandedChoices['subclass-tab-<cls>']` is never cleared, so the list stays open with the new subclass ticked and the button still reads "Cancel change".
  - **Failure case:** Fighter 3 Champion → Change subclass → Battle Master → OK: the option list is still expanded.
  - **Fix:** after `applySubclassPick(p.class, name)`, `setExpandedChoices(prev => ({ ...prev, [changeKey]: false }))`.
- **[CONFIRMED · reviewer, verified by orchestrator]** `client/src/pages/CharacterSheet.jsx:3021` and `:3036` — a custom subclass sets both `p.custom` and `p.noData` (`subclassPanel.js:148`), so the card shows "Not a built-in subclass — no features are listed." and then "No built-in feature data for this subclass."
  - **Failure case:** Fighter 3 with homebrew subclass "Rune Smith".
  - **Fix:** gate the Features note on `p.noData && !p.custom`.
- **[PLAUSIBLE · DNDAuditor]** Subclass tab "Change subclass" list (`optionRows(p, p.subclass, switchTo)`, fed by `buildSubclassPanel`'s `options = getSubclasses(cls, rs)`) — a legacy or custom current subclass isn't listed as a row, so nothing is ticked while the list is open. The editor's select (via `subclassSelectOptions`) does include it. Not a rules error (the card header still names it with its edition label); an inconsistency between the two pickers.
  - **Fix (optional):** append the current legacy/custom value to the tab's rows as `subclassSelectOptions` does.
- **[CONFIRMED · reviewer, optional]** `CHANGELOG.md` — the Progression land card's new fallback to a `Circle Land: X` feature isn't mentioned. Edge-case only; leaving it out is defensible.

## Verified correct
- **Pick parity:** `subclassPickPatch` reproduces the deleted inline block (HEAD `:3132-3163`) — same `levelChoices` key (`getSubclassLevel(cls, char.ruleset)`, namespaced for multiclass), same `syncPrimaryFromClasses`, same `dropChampionStyle` input, identical Draconic notice strings. Only the two intended deltas differ: re-clicking the current subclass is a no-op; `currentHp ?? maxHp ?? 0`.
- **Editor sections:** 12 name-keyed gates = `SECTIONS.length`, each mapped to the right panel; no numeric `section` use left; `section` is never persisted.
- **`getSelected`:** live subclass first (nothing else reads the `levelChoices[*].subclass` mirror); `land-terrain` falls back to `circleLand(char)` after the class-scoped scan, matching `buildSubclassPanel`.
- **Deep links:** expand keys and row ids match `renderChoiceCard` / the row wrapper; tied-choice indexes (Champion 2014@10 → 0, Battle Master 2014@3 → 1, Land 2014@2 → 1, Totem@3 → 1) hand-traced by the auditor.
- **Tab persistence:** unknown stored tab falls back to Actions; layouts are per widget and unaffected.
- **React rules:** no components inside components, no new hooks, nothing after early returns, no TDZ; no import cycles (`subclassPanel` is imported only by the two pages and its test).
- **Rules (DNDAuditor):** unlock levels per class and edition (2014 Cleric/Sorcerer/Warlock 1, Druid/Wizard 2, others 3; 2024 all 3); multiclass uses per-class levels; features gained at exactly the class level; Battle Master maneuvers at 3/7/10/15 (PHB p.73), Champion style 2014 L10 / 2024 L7, Totem 3/6/14, Hunter 3/7/11/15 (2014) / 3/7 (2024), land at the subclass level; spells split now vs upcoming correctly, 2014 Warlock lists stay "expanded"; Mage Hand level-invariant from AT 3; Draconic HP totals match both editions.
- **Docs:** CHANGELOG entries under Unreleased, Docs line counts current, version still v1.9.1.

## Not addressed
- Out of scope by plan (unchanged from v1.9.0): subclass-tied picks (totem, Hunter, land) are not cleared on a subclass change — only the Champion style is; the UI says so. Wild Heart / Beast Master pickers; the Level Up modal's own subclass prompt (deliberately not routed through `subclassPickPatch`, which would double-count Draconic HP).
- Incrementer concerns (non-blocking): the deep-link key strings and the editor's old-subclass warning condition are browser-checked only (a pure `subclassChangeWarning` helper would make the latter unit-testable); after an editor save the warning compares against the saved subclass.
