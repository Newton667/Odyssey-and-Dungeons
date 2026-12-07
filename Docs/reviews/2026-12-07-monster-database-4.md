# Review: monster database, fourth review (leak-check fixes from review 3)

**Date:** 2026-12-07
**Scope:** working-tree diff vs `0decb1a` (v1.12.0). The changes since review 3 are only `scripts/monsters/check-no-local-mm.mjs` and its test (Resolution section of `Docs/reviews/2026-12-07-monster-database-3.md`); the rest of the diff got a brief pass.
**Plan:** `Docs/plans/2026-12-07-monster-database.md` (tracking: `Docs/increments/2026-12-07-monster-database.md`, 9/9 done)
**Agents:** reviewer. DNDAuditor was skipped because the changes are tooling only, with no D&D rules logic.
**Verdict:** clean with minor fixes. All three fixes from review 3 hold. The new test fails with the fix removed; the reviewer checked this in a scratch copy, not the repo. No regressions, no HIGH or MEDIUM, and 3 LOW: one test assertion, one fail-safe edge case and one comment.

**Checks (run by the reviewer):**
- `node --test`: 280/280 (56 scripts/monsters + 224 server/campaignServer/scripts);
- client vitest: 561/561 (20 files);
- `vite build`: clean;
- `check-no-local-mm.mjs`: OK (1,764 passages, 19,740 shingles).

## Findings

### HIGH
None.

### MEDIUM
None.

### LOW
- **[CONFIRMED · reviewer]** `scripts/monsters/check-no-local-mm.test.mjs:146`: the new test's shingle assertion `>= 3` also passes without the fix.
  - Without the fix the result is 3 instead of 10, because a 10-word clause sits between the escaped characters.
  - The test still catches a regression through its `unescape` and `findInText` assertions, so only the shingle half of the fix is untested.
  - **Fix:** `assert.equal(shingleHits(escaped, set), shingleHits(JSON.stringify({ desc: text }), set))`.
- **[CONFIRMED · reviewer, fail-safe]** `check-no-local-mm.mjs:53-55`: an escaped backslash before `u`/`n` is decoded too far.
  - `moth\\u2019s` becomes `moth\’s`, and `a\\nb` becomes `a\ b`; the second predates this change.
  - Every case errs towards more matches, never fewer, so the check cannot miss a leak because of it.
  - **Fix (optional):** decode all escapes in one pass, with `/\\(u[0-9a-fA-F]{4}|[nrt"'`\\/])/g`.
- **[CONFIRMED · reviewer]** `check-no-local-mm.mjs:186-188`: the `scanText` comment says any single 8-word shingle is a hit. Since the 3-in-a-row rule, only shingles inside a run of `SHINGLE_MIN_RUN` count. **Fix:** update the wording.

### Notes (no action, carried over from review 3)
- `InitiativeTracker.jsx:276` can no longer be reached; it is a documented safety guard.
- A corrupt `mm2014.json` can make a parse error echo about 10 characters of it, to the console or the local browser only.

## Verified correct
- **`\uXXXX` decoding:**
  - Upper- and lower-case hex both work, and it runs before the other replacements.
  - Surrogate pairs decode to the exact emoji. A lone surrogate is harmless, because `words()` strips it.
  - `client/dist` has no `’` escapes, since Vite writes raw UTF-8.
- **Exporting `unescape`:** only the test imports it. Inside the module it shadows the deprecated global `unescape` only there.
- **Wording and comments:** "shingles" is used throughout, and the test regex matches. The header comment agrees with the gotcha entry, whose "decodes JSON escapes first" is now true.
- **Brief pass over the rest:**
  - NumInput keeps its old behaviour.
  - `/api/local-monsters` sits behind `requireLocal` and sends `no-store`.
  - No nested components and no raw number inputs.
  - CHANGELOG is under Unreleased, and the version is still v1.12.0.
- **Local import:** still ignored by git (`.gitignore:21`). The reviewer did not open it.

## Not addressed
- **2024 Legendary Action Uses** stay `null`. The user deferred them to the combat menu (plan, Open question 6).

## Resolution (2026-12-07, same day)
- **LOW 1:** the test now asserts that the escaped text matches as many shingles as the raw UTF-8 text (10, against 3 without the fix).
- **LOW 2:** `unescape` decodes every escape in one pass (`/\\(u[0-9a-fA-F]{4}|[nrt"'`\\/])/g`), so an escaped backslash stays a backslash. New test: `\\u2019`, `\\n` and the plain escapes.
- **LOW 3:** the `scanText` comment describes the 3-in-a-row rule.
- **After the fixes:**
  - node --test 281/281;
  - client vitest 561/561;
  - `vite build` clean;
  - leak check OK.
