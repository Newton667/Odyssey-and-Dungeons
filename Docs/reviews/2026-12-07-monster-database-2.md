# Review: monster database: re-review after the fixes

**Date:** 2026-12-07
**Scope:** working-tree diff vs `0decb1a` (v1.12.0), including the fixes listed in the Resolution section of `Docs/reviews/2026-12-07-monster-database.md`
**Plan:** `Docs/plans/2026-12-07-monster-database.md` (tracking: `Docs/increments/2026-12-07-monster-database.md`, 9/9 done)
**Agents:** reviewer, DNDAuditor
**Verdict:** clean with minor fixes. All ten fixes from the first review hold, with no regressions. No HIGH or MEDIUM; 5 LOW (the reviewer's 5 plus one DNDAuditor wording note, merged). The orchestrator spot-checked LOW 1, 2 and 4 against the code and they hold.

**Checks (re-run by the reviewer):**
- client vitest 551/551;
- `node --test` (server, campaignServer, scripts, scripts/monsters) 270/270;
- `build-srd-monsters.mjs --check` exit 0, with 5 + 1 source fixes, 4 XP fixes and only the known Archmage warning;
- `check-no-local-mm.mjs` OK (1,772 passages checked);
- `consistencyWarnings` over all 675 records: 0 warnings (DNDAuditor).

## Findings

### HIGH
None.

### MEDIUM
None.

### LOW
- **[CONFIRMED · reviewer, verified by orchestrator]** `client/src/components/InitiativeTracker.jsx:270-277` (`setHpFor`) with `client/src/components/NumInput.jsx:8,14`: a cleared HP box stays empty while the server keeps the old HP.
  - **Cause:** NumInput's `commit()` runs `setRaw('')` and then `onChange(null)`, which `setHpFor` now ignores. NumInput only re-syncs when `value` changes, and `c.hp` has not changed.
  - **Failure case:** Goblin at 7/7. Clear the box and tab away: the row shows "HP [ ] / 7" while the server and every later poll still hold 7.
  - **Fix:** put the old value back on an ignored clear. Either add a NumInput prop such as `revertOnEmpty` (when the box is empty, `setRaw(String(value ?? ''))` and do not call `onChange`), or bump a reset counter in the tracker that is part of the box's `key`.
- **[CONFIRMED · reviewer, verified by orchestrator]** `client/src/utils/monsters.js:566` (`formToMonster`): Customize and Edit drop `forms` and `sensesText`. The first review missed this.
  - **Failure case:** 18 records per edition have `forms`, and 11 (2014) / 7 (2024) have `sensesText`.
    - Customize "Vampire, Bat Form" and save: its forms go from 2 to 0.
    - Customize Animated Armor and save: Senses loses "(blind beyond this radius)".
  - **Fix:** carry both over from `base`, as `origin` already is. Keep `sensesText` only while every sense number still equals `base`'s, or it would be stale.
- **[PLAUSIBLE · reviewer]** `scripts/monsters/check-no-local-mm.mjs:29-31` (`passages`): one sentence from inside a long run-on passage is not caught when pasted on its own.
  - **Cause:** passages split only at `.!?` followed by an uppercase letter, a digit, `"` or `(`. Stat-line runs and sentences starting with a curly quote or a lowercase letter stay glued to their neighbours, and PDF hyphenation ("wan- ders") defeats a cleaned-up copy.
  - **Counts:** 8 of the report's 841 passages are over 400 characters.
  - **Fix (hardening, optional):** also match overlapping shingles of about 8 words, or split report blocks on newlines as well.
- **[CONFIRMED · reviewer, verified by orchestrator]** `client/src/utils/monsters.js:411`: the old one-line doc comment ("Initiative as SRD 5.2 prints it …") was left above the new `formatInitiative` JSDoc. **Fix:** delete it.
- **[CONFIRMED · reviewer + DNDAuditor, wording]** The docs describe the new behaviour loosely:
  - `README.md:94` says "Restart OND" before local entries appear, but reloading the page is enough (`readLocalMonsters` reads the file on every GET).
  - `formatInitiative` also shows only the modifier for homebrew made for 2014 (`edition: '2014'`), while the review text and docs say "homebrew shows +X (10+X)". The behaviour is reasonable.
  - **Fix:** adjust the wording in both places.

### Notes (no action)
- **[PLAUSIBLE · DNDAuditor]** `rollMonsterHp` also returns `null` for a formula made only of `1d1` dice (d1 is folded into the static bonus), so HP falls back to the printed value. No SRD record or realistic homebrew uses that.
- **[reviewer]** `applySourceFix` appends fixed skill keys. Every current record has its skills in alphabetical order, so the display matches print order. Sorting the keys would protect a future fix that inserts a key before an existing one.
- The 2024 Young White Dragon has no CON save, like the other 2024 young dragons. DNDAuditor could not check this against the SRD 5.2 PDF.

## Verified correct
- **HIGH 1, form reuse: fixed.**
  - All three openers go through `openEditor`, and the form is keyed by `editor.seq`.
  - Safe with the `?edit=` deep link (including StrictMode's double effect), a failed save, Customize while the form is open, and an edition switch.
  - Tests cover both scenarios.
- **MEDIUM, leak check coverage: fixed.**
  - It covers every entry (SRD duplicates included), descriptions and the report's blocks, with no false positives.
  - The `client/dist` chunks are plain UTF-8, so `unescape()` is enough.
- **Source data:**
  - Black Bear, Swarm of Ravens, Half-Red Dragon Veteran, Blink Dog and Spider are corrected in the regenerated data.
  - The 2024 Young White Dragon now has only DEX and WIS saves, matching the other 2024 young dragons.
  - The passive Perception rule (10 + Perception, else WIS mod) and the save rule (mod + PB) are right for both editions.
- **Smaller fixes:**
  - `formatInitiative`: 2014 shows the modifier only.
  - `rollMonsterHp` falls back to the printed HP.
  - The parser normalises the minus sign.
  - The HP column no longer disappears.
  - The CR "—" option works, and choosing 0 fires.
  - The README/CHANGELOG wording is updated and the scratchpad paths are removed.
- **Rest of the diff:**
  - The campaign server stores only hp/maxHp/ac/monsterRef.
  - `buildShare` uses the allowlist, and the equipment readers use `EQUIPMENT_TYPES`.
  - The share code strips ids and timestamps and is blocked for `origin`.
  - The local route sits behind `requireLocal`.
  - React rules hold, and `monsters.js` is still import-free.

## Not addressed
- **2024 Legendary Action Uses** stay `null`. The user deferred them to the combat menu (plan, Open question 6).

## Resolution (2026-12-07, same day)
- **LOW 1, cleared HP box:** a new `NumInput` prop `revertOnEmpty` makes a blank box show `value` again without calling `onChange`. The tracker's creature HP box uses it. NumInput's parse/clamp step moved into the pure `commitNumber` (`utils/numInput.js`, 5 tests); the existing behaviour is unchanged.
- **LOW 2, Customize/Edit:** `formToMonster(form, base)` now carries `base.forms` over, and `base.sensesText` while every sense number is unchanged. 5 tests: forms survive, sensesText survives, sensesText is dropped after a sense change, both survive `pruneToType`, and a new monster has neither.
- **LOW 3, leak check:**
  - **How it matches:** besides sentences, `check-no-local-mm.mjs` now matches 8-word shingles. Words are lower-cased, any word containing a digit becomes `#`, and PDF hyphen breaks are joined.
  - **What is ignored:** shingles made only of stat lines (fewer than 4 non-label words), and shingles that also occur in the SRD text. For that comparison every SRD record is rendered as a full stat block (`statBlockText`), and the whole SRD legendary intro is in `SRD_BOILERPLATE`.
  - **When a file is flagged:** only for 3 consecutive matching shingles (a 10+ word run).
  - **Calibration:** the first versions flagged stock wording in the synthetic fixtures, `equipment.json`, the subclass files and the built app. Each was traced to stat-line layout, numbers or the OCR glitch `80f320`, and the rules above remove them. The check now runs clean over 19,740 shingles.
  - **Positive control** on the real import (counts only): 8/8 cleaned-up hyphen-broken passages are caught. A clause from inside a long run-on passage is caught when it is the book's own wording; the misses are SRD-identical text or stat lines, which are exempt on purpose. 9 new tests.
- **LOW 4:** the stale doc comment above `formatInitiative` is removed. The JSDoc now names the `edition: '2014'` homebrew case.
- **LOW 5:** the README says to reload the page, and to restart once after updating so the server has the route. `client-components.md` describes the 2014-homebrew initiative display.
- **After the fixes:** client vitest 561/561 (20 files); node --test 279/279; `vite build`, `--check`, `homebrew-inbox-check` and the leak check: clean.
