# Review: monster database, third review (fixes from review 2)

**Date:** 2026-12-07
**Scope:** working-tree diff vs `0decb1a` (v1.12.0), focused on the fixes listed in the Resolution section of `Docs/reviews/2026-12-07-monster-database-2.md`
**Plan:** `Docs/plans/2026-12-07-monster-database.md` (tracking: `Docs/increments/2026-12-07-monster-database.md`, 9/9 done)
**Agents:** reviewer. DNDAuditor was skipped: this round's changes contain no D&D rules logic (a form field carry-over, a number-input option, the leak check's matching, comments and wording), and the two earlier audits covered the rules.
**Verdict:** clean with minor fixes. All five fixes from review 2 hold. The NumInput refactor behaves as before for every other caller. No HIGH or MEDIUM; 3 LOW, all in the leak-check script.

**Checks (run by the reviewer):**
- client vitest: 561/561 (20 files);
- `node --test` (server, campaignServer, scripts, scripts/monsters): 279/279;
- `vite build`: clean;
- `check-no-local-mm.mjs`: OK, with 1,764 passages and 19,740 shingles checked in 2.8 s at 287 MB peak.

## Findings

### HIGH
None.

### MEDIUM
None.

### LOW
- **[CONFIRMED · reviewer]** `scripts/monsters/check-no-local-mm.mjs:46` (`unescape`): `\uXXXX` escapes are not decoded before matching.
  - **Cause:** a JSON file written with ASCII escapes (Python's default `json.dump`) turns `moth’s` into `moth’s`. `words()` then turns that word into `#`, `findInText` misses every sentence that contains it, and shingle runs are split.
  - **Failure case:** the same invented text matched 2 sentences and 23 shingles as raw UTF-8, but 0 sentences and 4 shingles when escaped. Nothing in today's tracked files or `client/dist` has escaped curly punctuation, because Vite writes raw UTF-8.
  - **Fix:** decode `\\u([0-9a-fA-F]{4})` in `unescape` before the other replacements. The gotcha's "decodes JSON escapes" is then true.
- **[CONFIRMED · reviewer]** `check-no-local-mm.mjs:136,187,261`: shingle hits are reported as "N matching 8-word runs", but the number counts distinct shingles. One copied 10-word clause reports "3 matching 8-word runs". **Fix:** say "shingles", or count runs in `close()`.
- **[CONFIRMED · reviewer]** `check-no-local-mm.mjs:2-9`: the header comment describes only the sentence passages and leaves out the shingle check, which is now the main safety net. **Fix:** one line on shingles, the 3-in-a-row rule and the SRD exemption.

### Notes (no action)
- `InitiativeTracker.jsx:276`: `if (value === null) return;` can no longer be reached, because the HP box uses `revertOnEmpty`. It is harmless, documented belt-and-braces.
- A corrupt `mm2014.json` that does not start with JSON makes Node 24's parse error quote about 10 characters of the file. `check-no-local-mm.mjs:236` prints it to the console, and `server/localMonsters.js:34` sends it to the local browser only. This is negligible, because the importer always writes an array. To make it airtight, report only the error type and position.
- Optional: the gotcha "NumInput accepts 0 and negatives" could point at `utils/numInput.js`.

## Verified correct
- **NumInput:**
  - Behaviour without the new option is identical: an empty box still becomes 0 and is clamped, `allowEmpty` still sends `null`, 0 does not snap to `min`, and Enter and blur share one commit with the submit still blocked. The `[value]` sync effect is untouched.
  - `revertOnEmpty` does not reach `<input>`. The tracker's HP box reverts to the current HP (even one a poll changed while focused), and a box with no HP stays blank.
- **`formToMonster`:**
  - `forms` is always set and copied from `base`.
  - `sensesText` is kept only while all four sense numbers match.
  - Customize and Edit pass the right `base`; Duplicate, `pruneToType`/`TYPE_FIELDS`, share codes and the inbox keep both fields.
  - Local MM entries carry neither field.
- **Leak check:**
  - The word normalisation is symmetric, `shingles` has no off-by-one, and the run logic resets and flushes correctly.
  - The prose filter applies to the import side only.
  - Matched text is never printed (a test checks this), and speed and memory are fine.
- **Wording:** the `formatInitiative` JSDoc, the README, `client-components.md`, `client-context-hooks-utils.md` and the gotcha match the code, apart from LOW 1.
- **Project rules:** CHANGELOG entries are under Unreleased and the version is still 1.12.0. Components are at module scope, hooks come before the early return, and `monsters.js` is still import-free.

## Not addressed
- **2024 Legendary Action Uses** stay `null`. The user deferred them to the combat menu (plan, Open question 6).

## Resolution (2026-12-07, same day)
- **LOW 1:** `unescape` (now exported) decodes `\uXXXX` before the other escapes. New test: invented text with curly punctuation, written with ASCII escapes, is still caught both by sentence and by shingles.
- **LOW 2:** messages say "matching 8-word shingles". The summary line says "8-word shingles".
- **LOW 3:** the header comment describes the shingle check, the 3-in-a-row rule and the SRD exemption.
- **After the fixes:**
  - node --test 280/280;
  - client vitest 561/561;
  - `vite build` clean;
  - leak check OK.
