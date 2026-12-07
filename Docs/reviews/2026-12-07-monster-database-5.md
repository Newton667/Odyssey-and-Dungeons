# Review: monster database, fifth review (leak-check fixes from review 4)

**Date:** 2026-12-07
**Scope:** working-tree diff vs `0decb1a` (v1.12.0). The only changes since review 4 are `scripts/monsters/check-no-local-mm.mjs` and its test (Resolution section of `Docs/reviews/2026-12-07-monster-database-4.md`); the rest of the diff got a quick sanity pass.
**Plan:** `Docs/plans/2026-12-07-monster-database.md` (tracking: `Docs/increments/2026-12-07-monster-database.md`, 9/9 done)
**Agents:** reviewer. DNDAuditor was skipped because the changes are tooling only, with no D&D rules logic.
**Verdict:** clean. No findings at any severity.

**Checks (run by the reviewer):**
- `node --test` (scripts/monsters, server, campaignServer, scripts): 281/281;
- client vitest: 561/561 (20 files);
- `vite build`: clean;
- `check-no-local-mm.mjs`: OK (1,764 passages, 19,740 shingles).

## Findings

### HIGH
None.

### MEDIUM
None.

### LOW
None.

## Verified correct
- **`unescape`, one pass:**
  - **Correct output:** surrogate pairs decode to the emoji. An escaped backslash stays a backslash (`\\u2019` → `’`, `\\n` → `\n`). `\n`/`\r`/`\t` become spaces, and escaped quotes become the plain character. Text without escapes is unchanged, and malformed `\u12` or a trailing `\` is left alone.
  - **Random JSON test:** 20,000 random strings, raw and with every non-ASCII character escaped, gave 0 mismatches.
  - **Speed:** about 108 ms for 5.5 MB with 1.3 M escapes, and 2 ms without escapes. There are no nested quantifiers.
- **The tests catch each regression,** checked on scratch copies:
  - without the shingle decoding, the count comparison fails (3 ≠ 10);
  - the old multi-pass `unescape` fails the backslash test;
  - with the `\u` alternative removed, both escape tests fail.
- **Fail-safe edges:** `\b`, `\f`, `\xNN` and `\u{…}` are not decoded. JSON does not write `\x` or `\u{}`, and the build contains none. If they did appear, the check would flag more text, never less.
- **Comments and docs:** the `scanText` comment describes the 3-in-a-row rule, and the gotcha entry matches the code.
- **Release state:**
  - CHANGELOG is under Unreleased, and the version is not bumped.
  - The local import is still ignored by git.
  - There are no raw number inputs outside `NumInput.jsx`.

## Not addressed
- **2024 Legendary Action Uses** stay `null`. The user deferred them to the combat menu (plan, Open question 6).
