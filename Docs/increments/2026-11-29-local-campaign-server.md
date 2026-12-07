# Execution: Local Campaign Server (replace MongoDB with a host-run, password-protected server)

**Plan:** `Docs/plans/2026-11-29-local-campaign-server.md`
**Prepared:** 2026-11-29
**Overall status:** complete
**Test command (server):** `node --test server/*.test.js server/campaignServer/*.test.js scripts/*.test.js` (run from the repo root)
**Test command (client):** `cd client && npm test`
**Build command:** `cd client && npx vite build`

> The plan was reviewed twice (NEEDS REVISION, then APPROVED WITH FIXES). Its **"Revision 2"** and
> **"Revision 1"** sections are binding. Each fix is pinned in the increment it belongs to and tagged
> **[R2]** or **[R1]** in that increment's test spec or verify list:
>
> | Fix | Where it is pinned |
> |-----|--------------------|
> | [R2] Host's own connection is `http://127.0.0.1:<port>`; security curls use `127.0.0.1:3015` | Inc 6 (smoke check of the connection file), Inc 9 (E2E §5) |
> | [R2] E2E rate-limit: "until 429, within 5 distinct keys" | Inc 9 (E2E §5) |
> | [R2] E2E stale-link edits HP **and** another field after the clear | Inc 9 (E2E §4) |
> | [R2] `storage` handler early return compares both `campaignId` and `campaignServerId` | Inc 7 (pure helper test) |
> | [R2] `host.start()` while running → 409 `already-running`; E2E stops before restarting | Inc 4 (`host.test.js`), Inc 9 (E2E §4) |
> | [R2] 429 body `{ code: 'too-many-requests', … }`; code in `CONNECTION_CODES`; cached-password success calls `limiter.reset` | Inc 4 (`app.test.js`), Inc 7 (`campaignServer.test.js`), Inc 2 (`auth.test.js`) |
> | [R1] Stale-password lockout (failed-digest memory, in-flight dedupe, proxy rejected flag) | Inc 2, Inc 5, Inc 9 (E2E soak) |
> | [R1] Clearing stale links (`serverId`, `campaign-not-found`, header passthrough, `shouldClearCampaignLink`, sheet memory drop) | Inc 1, 3, 4, 5, 7, 9 |
> | [R1] Lock re-entrancy (`exclusive(tx)`, guard; leave/unlink in one `exclusive`) | Inc 1, Inc 3 |
> | [R1] Roll `tag` free text, trimmed, ≤ 20 | Inc 1, Inc 3 |
> | [R1] Non-Latin-1 passwords via base64 header (`пароль-ok-1`) | Inc 2, 4, 5 |
> | [R1] `serverVersionMismatch` catches 200 non-JSON; `/api/*` JSON 404 on :3001 | Inc 7, Inc 5 (smoke) |
> | [R1] Every smoke test before Inc 9 uses `--setenv=MONGODB_URI=` | Inc 5, 6, 8 |
> | [R1] Windows firewall + reserved-port texts | Inc 4 (`port-denied`), Inc 7 (`forwardingSteps`) |
> | [R1] Smaller fixes (grep-gate comments, 9 MB `http.request`, `describeFetchError` in `testConnection`, Join Test = `dryRun`, avatar before record, proxy limits, IPv6 /64, bounded scrypt queue, `load()` tmp cleanup, `POST /:id/sessions` kept, notes) | each listed in its increment |
> | [R1] Executor does **not** edit `CLAUDE.md` | Inc 10 |

## Standing safety rules (apply to every increment)

- **Never touch the user's real data:** the browser localStorage at `:5173`/`:3001`, `server/data/` (real
  `characters/`, `homebrew-inbox/`), `server/.env` and repo-root `atlas-credentials.env`. Do not edit, move
  or delete the two `.env` files at any point (they hold real Atlas credentials and are gitignored).
- **Unit tests use temp dirs only** (`fs.mkdtempSync(path.join(os.tmpdir(), 'ond-…'))`). Every factory that
  defaults to a path under `server/data/` (`createCampaignStore`, `createCampaignHost`,
  `createConnectionStore`) must be given an explicit temp path in tests, and must not create anything at
  `require` time. After each GREEN run: `ls server/data` still shows only `characters` and
  `homebrew-inbox`.
- **Every `systemd-run` smoke/UI test before Increment 9 passes `--setenv=MONGODB_URI=`** (and scratch
  `OND_CAMPAIGN_DIR` / `OND_CAMPAIGN_CONNECTION_FILE`), so `dotenv` cannot pick up the real Atlas URI from
  `server/.env`. Check `journalctl --user -u <unit>` shows "No MONGODB_URI set", never "Connected to MongoDB
  Atlas". Stop units with `systemctl --user stop <unit>` (never `kill` a PID read from a PPID column).
  Use spare ports only (3012/3013 app, 3015 campaign server, 3019 nothing-listening); never 3001/5173.
- **Do not edit `CLAUDE.md`.** Increment 10 only records the proposed wording for the user.
- **No version bump.** Changes go under `## vX.X.X — Unreleased` (`CHANGELOG.md:29`, currently empty);
  `client/src/version.js` stays as is.
- **Do not push or release between Increment 5 and Increment 8** (campaigns are unusable from the UI in that gap).

## Test-infrastructure facts that constrain every spec below

- **Two runners.** Server code uses Node's built-in runner (`const test = require('node:test');
  const assert = require('node:assert/strict');`), as in `server/initiative.test.js` and
  `server/campaignSheets.test.js`. Client utils use Vitest (`client/src/utils/*.test.js`, pattern:
  `client/src/utils/dndHelpers.test.js`). Node is v24 here: global `fetch`, `AbortSignal.timeout`,
  `server.closeAllConnections` and `AsyncLocalStorage` are all available.
- **No DOM/component tests.** `Campaigns.jsx`, `CampaignView.jsx`, `CharacterSheet.jsx`, `SharedSheet.jsx`,
  the hooks and `CampaignServerPanel.jsx` get no render tests. Logic they need goes into pure helpers
  (`client/src/utils/campaignServer.js`, `client/src/utils/campaign.js`) that are tested.
- **How a RED shows up for a new module:** `require('./model.js')` / `import … from './campaignServer'`
  before the file exists makes the whole test file fail with `MODULE_NOT_FOUND` / an import resolution
  error. That is an acceptable RED for a brand-new module, **but** after creating an empty stub
  (exporting the names with `throw new Error('not implemented')` bodies, or returning `undefined`), the
  executor should re-run and see the individual assertions fail. Record both observations in the Log.
- **Network tests listen on port 0** (`server.listen(0)` then `server.address().port`) — never a fixed
  port — and close every server in `test.after`/`t.after`, so no test can collide with the user's running app.
- **Hanging-regression guard:** any test that could deadlock (the lock, the scrypt gate) wraps its promise in
  `Promise.race([p, timeout(1000)])` so a regression fails instead of hanging the suite.
- **The build does not catch undefined identifiers.** The grep gates in Increments 5, 7, 8 and 9 are mandatory.

## Progress

| # | Increment | Status | Red | Green |
|---|-----------|--------|-----|-------|
| 1 | Campaign data model and JSON file store | done | ☑ | ☑ |
| 2 | Password hashing, authenticator and rate limiter | done | ☑ | ☑ |
| 3 | Port the campaign routes to the store | done | ☑ | ☑ |
| 4 | Campaign-server app, host controller, network helpers | done | ☑ | ☑ |
| 5 | Proxy, connection store and loopback guard on :3001; retire the Mongo campaign router | done | ☑ | ☑ |
| 6 | Host control endpoints, auto-start, public IP | done | ☑ | ☑ |
| 7 | Client connection helpers, server-id-guarded link clearing | done | ☑ | ☑ |
| 8 | Campaigns page host/join UI and connection-lost messages | done | ☑ | ☑ |
| 9 | Remove MongoDB everywhere else | done | n/a | ☑ |
| 10 | Docs, README and changelog (CLAUDE.md change proposed, not applied) | done | n/a | ☑ |

---

## Increment 1: Campaign data model and JSON file store
**Status:** done
**Started:** 20:53  **Finished:** 20:54

**What:** Two new server modules: the campaign record rules (ids, defaults, field cleaning, caps,
`HttpError`, `campaignNotFound`) and a JSON file store with atomic writes and one transaction-style
mutation lock. Not wired into anything yet.

**Where:**
- new `server/campaignServer/model.js` + `server/campaignServer/model.test.js`
- new `server/campaignServer/store.js` + `server/campaignServer/store.test.js`
- reference only: `server/routes/campaigns.js:60` (`EDITABLE`), `:428` (`ifNewer` equality), `server/routes/characters.js:23-30` (`charFile` path check), `client/src/pages/CampaignView.jsx:12-13` (`isCampaign`), `client/src/pages/CharacterSheet.jsx:699` / `:790` (roll tags). All verified 2026-11-29.

**Details:**
- `model.js` (no express, no fs): `newId()` (12 random bytes hex), `newServerId()` (16 bytes hex), `ID_RE = /^[a-f0-9]{24}$/`,
  `newCampaign(body, existingJoinCodes)`, `cleanEditable(body)`, `newPlayer(...)`, `newSession(body, n)`,
  `newRoll(body)`, `withId(obj)`, caps (`MAX_CAMPAIGNS 50`, `MAX_PLAYERS 50`, `MAX_SESSIONS 1000`,
  `ROLL_LOG_MAX 200`, `LIVE_ROLLS 50`), `HttpError(status, message, code = '')`, `campaignNotFound()`.
  Field caps and enums exactly as the plan lists (name ≤120 required, setting ≤120, dmName ≤80,
  description ≤5000, status `active|paused|completed` default `active`, notes ≤200 000, imageUrl ≤2000;
  playerName trimmed ≤80 required; role `dm|player`).
- `store.js`: `createCampaignStore(dir, opts?)` with the method list from the plan; layout
  `<dir>/campaigns/<id>.json`, `<dir>/sheets/<cid>/<sid>.json`, `<dir>/sheets/<cid>/<sid>.avatar.txt`;
  `writeJsonAtomic` (tmp + `fh.sync()` + rename, 5 retries on `EPERM`/`EBUSY`/`EACCES`, tmp removed on
  failure); promise-chain mutex; `exclusive(async tx => …)`; `tx.*` unlocked variants; public mutators are
  one-liners over `exclusive`; `AsyncLocalStorage` re-entrance guard rejecting with
  `Error('store: use tx inside exclusive')`; `tx.mutate` clones, skips the write when unchanged, writes
  before replacing the cache; `tx.upsertSheet` strictly increasing `updatedAt` (+1 ms on a tie);
  **avatar file written/removed before the sheet record [R1]**; `load()` deletes `*.tmp-*` first **[R1]**,
  skips (never rewrites) corrupt files.
- **Testability addition:** the avatar-ordering test needs an injectable fs. Give `createCampaignStore` an
  optional second argument `{ fs }` (default `require('fs')`, promise API used through it) so a test can
  make writes to `*.avatar.txt` throw. The plan names the test but not the injection point.

**Test spec**
- **Files:** `server/campaignServer/model.test.js`, `server/campaignServer/store.test.js` (node:test)
- **Asserts — model.test.js:**
  - `ID_RE.test(newId())` → `true` (run 20×); `newServerId()` matches `/^[a-f0-9]{32}$/`.
  - `newCampaign({ name: 'Test', rollLog: [{}], _id: 'x', encounter: { active: true }, bogus: 1, players: [{ playerName: ' DM ', role: 'dm' }] }, new Set())`:
    `rollLog` → `[]`, `_id` matches `ID_RE` and is not `'x'`, `encounter` → `{ active: false, round: 0, currentId: '', combatants: [], startedAt: null }`,
    no `bogus` key, `players[0].playerName` → `'DM'`, `players[0]._id` matches `ID_RE`, `players[0].joinedAt` is set, `status` → `'active'`, `sessions` → `[]`, `joinCode` matches `/^[A-Z0-9]{6}$/`.
  - `newCampaign({ name: '' }, new Set())` throws an `HttpError` with `status` `400`; `newCampaign({ name: 'X', status: 'bogus' }, new Set())` throws status `400`.
  - A name of 200 characters is cut to 120 (or rejected — assert whichever the implementation picks, but it must never store > 120).
  - Join-code uniqueness: stub `crypto.randomInt` (or pass a set containing the first generated code) so the first candidate collides → returned `joinCode` is not in `existingJoinCodes`.
  - **[R1] roll tag:** `newRoll({ tag: 'Short Rest' }).tag` → `'Short Rest'`; `'Level Up'` → `'Level Up'`; `'  ADV  '` → `'ADV'`; a 50-character tag → its first 20 characters (length `20`); `5` → `''`; `null` → `''`; missing → `''`.
  - `newRoll({ total: 'abc' }).total` → `0`; `newRoll({}).timestamp` parses as a date; `newRoll({})._id` matches `ID_RE`.
  - `newSession({ summary: 'x', xpAwarded: -5 }, 3)` → `sessionNumber` `3`, `xpAwarded` `0` (finite ≥ 0), `_id` matches `ID_RE`.
  - `cleanEditable({ name: 'N', rollLog: [], status: 'paused' })` → `{ name: 'N', status: 'paused' }` only; `status: 'bogus'` throws status `400`.
  - `withId({ a: 1 })._id` matches `ID_RE`; `withId({ _id: 'keep' })._id` → `'keep'`.
  - `campaignNotFound()` → `status` `404`, `message` `'Campaign not found'`, `code` `'campaign-not-found'`; `new HttpError(400, 'x').code` → `''`.
- **Asserts — store.test.js** (each test makes its own temp dir):
  - `mutate` whose `fn` throws: rejects with that error, and the campaign file's bytes (`fs.readFileSync`) are identical before and after.
  - No-op `mutate(id, () => {})`: file `mtimeMs` unchanged (read mtime, wait ≥ 20 ms, mutate, read again) and `updatedAt` unchanged.
  - 50 concurrent `mutate`s each pushing one roll → `getCampaign(id).rollLog.length` → `50`, and a fresh store on the same dir after `load()` also reports `50`.
  - **[R1] nested work inside `exclusive`:** `exclusive(async tx => { await tx.mutate(id, d => { d.notes = 'x'; }); await tx.upsertSheet(id, 'Pip', { characterId: 'c1', characterName: 'Pip', sheetJson: '{}', homebrewJson: '{}', summary: {} }); await tx.deleteSheets(id, 'Pip'); return 'done'; })` resolves to `'done'` within 1 s (`Promise.race`); afterwards `getCampaign(id).notes` → `'x'` and `listSheets(id)` → `[]`.
  - **[R1] re-entrance guard:** `exclusive(async () => store.mutate(id, () => {}))` rejects within 1 s with a message containing `'use tx inside exclusive'` (`Promise.race` with a 1 s timer that rejects with `'deadlock'`, so a regression fails, not hangs). Also: after that rejection the lock is released — a following `store.mutate(id, d => { d.notes = 'y'; })` resolves.
  - After any write, `fs.readdirSync(<dir>/campaigns)` contains no name matching `/\.tmp-/`.
  - **[R1] tmp cleanup on load:** plant `<dir>/campaigns/<realId>.json.tmp-123-abc` and `<dir>/sheets/<realId>/x.json.tmp-1-z`; new store `load()` → both files gone, `getCampaign(realId)` still returns the campaign.
  - Reload: new store on the same dir returns deep-equal `listCampaigns()` and `getCampaign(id)`.
  - Corrupt file: write `{nope` to `<dir>/campaigns/<validHexId>.json`; `load()` resolves, the corrupt id is not listed, and the file still contains `{nope` (not rewritten, not deleted).
  - Path safety: `getSheet(id, '../x')`, `getSheet('../../etc', newId())`, `getCampaign('ZZZ')` each return `null` or throw, and with an fs spy (via `{ fs }`) no fs call is made with a path outside `<dir>`.
  - Two immediate `upsertSheet(id, 'Pip', …)` calls → the second `updatedAt` is strictly greater than the first (string comparison of ISO times).
  - `mutate('000000000000000000000000', () => {})` rejects with `status` `404` and `code` `'campaign-not-found'`.
  - **[R1] avatar ordering:** upsert a sheet with avatar A (record has `avatarSig` S1); then with an injected fs whose write to any `*.avatar.txt` path throws, `upsertSheet(id, 'Pip', { …, avatarUrl: 'data:image/png;base64,QUJD' })` rejects, and the sheet record file on disk is byte-identical (still S1, no new `avatarSig`).
  - `deleteCampaign(id)` removes `<dir>/campaigns/<id>.json` and `<dir>/sheets/<id>/`.
- **Must fail before implementation because:** neither `server/campaignServer/model.js` nor `store.js`
  exists (`MODULE_NOT_FOUND`); with export stubs, every assertion fails (stubs return `undefined`/throw).
  The re-entrance test in particular must fail by the 1 s timer or the stub error, not hang.

**Gates**
- ☑ **RED** — both test files written, run, and observed failing (missing module, then stub assertions)
- ☑ **GREEN** — implementation done; `node --test server/campaignServer/model.test.js server/campaignServer/store.test.js` passes; full server suite + `cd client && npm test` + `npx vite build` pass

**Verify:** `node --test server/campaignServer/model.test.js server/campaignServer/store.test.js`; full suites; `ls server/data` → only `characters`, `homebrew-inbox`.

**Log:**
- **RED (1/2, missing modules):** `node --test server/campaignServer/model.test.js server/campaignServer/store.test.js` → `Error: Cannot find module './model.js'` / `'./store.js'`, `code: 'MODULE_NOT_FOUND'`; `ℹ tests 2 ℹ pass 0 ℹ fail 2`.
- **RED (2/2, export stubs throwing "not implemented"):** `ℹ tests 29 ℹ pass 1 ℹ fail 28`. Every model and store assertion failed on the stub; the re-entrance test failed on the stub error (no hang). The one pass is "constructing a store creates nothing until load" — a safety property a do-nothing stub trivially has; kept as a guard against `require`/construct-time side effects.
- **GREEN:** the two files → `ℹ tests 29 ℹ pass 29 ℹ fail 0`. Full server suite `node --test server/*.test.js server/campaignServer/*.test.js scripts/*.test.js` → `ℹ tests 89 ℹ pass 89 ℹ fail 0`. Client `npm test` → `Test Files 16 passed (16)`, `Tests 432 passed (432)`. `npx vite build` → `✓ built in 1.68s`. `ls server/data` → `characters homebrew-inbox`.

**Changed:**
- `server/campaignServer/model.js` (new) — ids, `HttpError`, `campaignNotFound`, `cleanEditable`/`newCampaign`/`newPlayer`/`newSession`/`newRoll`/`withId`, caps, `makeJoinCode`.
- `server/campaignServer/store.js` (new) — `createCampaignStore(dir, { fs })`, `writeFileAtomic`/`writeJsonAtomic` (exported for host.js), promise-chain mutex + `AsyncLocalStorage` guard, `tx.*`.
- `server/campaignServer/model.test.js` (13 tests), `server/campaignServer/store.test.js` (16 tests).

**Notes:**
- Adopted testability addition: `createCampaignStore(dir, { fs })` — the store uses only `fs.promises` through it.
- `newCampaign(body, existingJoinCodes, { randomInt })` takes an optional injectable `randomInt` for the join-code collision test (the spec allowed stubbing it).
- A 200-char name is cut to 120 (not rejected). `cleanEditable` with an empty `name` throws 400 (a campaign must keep a name).
- The guard lives in `exclusive()` itself, so a nested `exclusive` and every public mutator (all one-liners over `exclusive`) reject alike.
- `upsertSheet` uses `now <= previous` (not only equality) before adding 1 ms, so a clock step backwards also keeps `updatedAt` increasing. It throws `campaignNotFound()` for an unknown campaign. Reads return clones so callers cannot mutate the cache.
- `deleteCampaign` of an unknown id throws `campaignNotFound()` (the route answers 404 as before).

---

## Increment 2: Password hashing, authenticator and rate limiter
**Status:** done
**Started:** 20:54  **Finished:** 20:59

**What:** Auth building blocks for the exposed port, with an injectable clock and `verify`, including the
repeat-wrong-password memory, in-flight dedupe and bounded scrypt queue that prevent the stale-poller lockout.

**Where:**
- new `server/campaignServer/auth.js` + `server/campaignServer/auth.test.js`
- new `server/campaignServer/rateLimit.js` + `server/campaignServer/rateLimit.test.js`

**Details:**
- `auth.js`: `encodeKey`, `decodeKey` (empty → missing), `hashPassword` (`{ algo: 'scrypt', salt, hash, N: 16384, r: 8, p: 1 }`),
  `verifyPassword` (async scrypt + `timingSafeEqual`; length mismatch → `false`, no throw),
  `validateNewPassword` (string, 8–200 chars, not whitespace-only → `{ ok, error }`),
  `clientKey(req)` (strip `::ffff:`; IPv6 expanded, first four hextets + `::/64`),
  `createAuthenticator({ getRecord, limiter, now, verify = verifyPassword, maxWaiting = 32 })` →
  `{ middleware, reset }` with the 7 steps in the plan's order: (1) missing → 401 `no-password`, not counted;
  (2) digest in client's failed set → 401 `bad-password`, no verify, no `limiter.fail` (before the block check);
  (3) blocked → 429 `too-many-attempts` + `Retry-After` + `retryAfter`; (4) no record → 503 `not-ready`;
  (5) cached verified digest → `limiter.reset(client)` + `next()` **[R2]**; (6) in-flight dedupe per `(client, d)`;
  (7) scrypt behind a gate of 2 with `maxWaiting` queue → 503 `busy` + `Retry-After: 1`; failure →
  `limiter.fail`, add digest to failed set, 401; success → `limiter.reset`, cache, `next()`.
  Failed-digest memory: ≤ 8 digests per client FIFO, ≤ 10 000 clients (oldest dropped), 1 h expiry.
  `reset()` clears verified cache **and** failed memory.
- `rateLimit.js`: `createFailureLimiter({ max: 5, windowMs: 600000, baseBlockMs: 60000, maxBlockMs: 3600000, now })`
  → `{ fail, reset, blockedFor }` (doubling blocks, pruning, ≤ 10 000 entries);
  `createRequestLimiter({ perMinute: 600, now })` → `hit(key)` (true when over).

**Test spec**
- **Files:** `server/campaignServer/auth.test.js`, `server/campaignServer/rateLimit.test.js` (node:test).
  Helpers: a fake clock `let t = 0; const now = () => t;`, a fake `req` `{ headers: { 'x-ond-campaign-key': encodeKey(pw) }, socket: { remoteAddress: '1.2.3.4' } }`,
  a fake `res` that records `status`, headers (`set`/`setHeader`) and the `json` body and resolves a promise, and a `verify` spy wrapping the real `verifyPassword` (or a fake comparing to a known password).
- **Asserts — auth.test.js:**
  - `JSON.stringify(hashPassword('correct horse'))` does not contain `'correct horse'`; record has `algo` `'scrypt'`, `N` `16384`, `r` `8`, `p` `1`.
  - `verifyPassword('correct horse', rec)` → `true`; `'wrong horse!'` → `false`; with `rec.hash` replaced by a shorter base64 → `false` (no throw).
  - `validateNewPassword('short')` → `ok: false`; `'        '` (8 spaces) → `ok: false`; `'correct horse'` → `ok: true`; 201 chars → `ok: false`.
  - **[R1] non-Latin-1:** `decodeKey(encodeKey('пароль-ok-1'))` → `'пароль-ok-1'`; `encodeKey('пароль-ok-1')` matches `/^[A-Za-z0-9+/=]+$/`; the middleware with a record from `hashPassword('пароль-ok-1')` and that encoded header calls `next()`.
  - `decodeKey('')` / a header that decodes to `''` → treated as missing → 401 `no-password`.
  - **[R1] clientKey:** `{ remoteAddress: '::ffff:1.2.3.4' }` → `'1.2.3.4'`; `'2001:db8:1:2:aaaa::1'` and `'2001:db8:1:2:bbbb::9'` → the same key; `'2001:db8:1:3::1'` → a different key; `'::1'` → a stable non-empty key.
  - No header → 401 `{ code: 'no-password' }`; `limiter.fail` spy not called.
  - Five distinct wrong keys (`'wrong-1'`…`'wrong-5'`) → 401 `bad-password` each; a 6th distinct (`'wrong-6'`) → 429, body `code` `'too-many-attempts'`, `retryAfter > 0`, `Retry-After` header set.
  - **[R1] "same wrong key 20× leaves the client unblocked and the right key then passes":** `'wrong-1'` sent 20 times sequentially → twenty 401 `bad-password`; `verify` spy call count → `1`; `limiter.blockedFor('1.2.3.4')` → `0`; then the right key → `next()` called.
  - **[R1] failed-set check before block check:** after the client is blocked (5 distinct failures), re-sending `'wrong-1'` → 401 `bad-password` (not 429) and no `verify` call.
  - **[R1] concurrent identical wrong keys:** 5 simultaneous `middleware` calls with `'wrong-1'` (use a `verify` that resolves `false` after a tick) → all five 401; `verify` call count → `1`; `limiter.fail` call count → `1`.
  - Fake clock advanced past the block (`t += 60001`) → right key → `next()`.
  - **[R2] cached success resets the limiter:** with a `limiter.reset` spy, first right request (scrypt path) → `reset` called once, `verify` called once; second right request (cache path) → `next()`, `verify` still `1`, `reset` call count → `2`.
  - **Cache order:** while blocked, the right password → 429 (the block check runs before the cache).
  - `reset()` → the next right request calls `verify` again (count goes up by 1); and a digest that was in the failed set before `reset()` is verified for real afterwards (`verify` called for it).
  - Failed set is bounded at 8: send 9 distinct wrong keys spaced so the client never blocks (or use a limiter fake that never blocks), then re-send the 1st → `verify` is called for it again (it was evicted); re-send the 9th → no `verify` call.
  - Failed set expires: re-send a failed key after `t += 3600001` → `verify` called again.
  - No record (`getRecord` → `null`) → 503 `{ code: 'not-ready' }`.
  - **[R1] bounded queue:** `maxWaiting: 1`, `verify` that never resolves, four distinct concurrent keys → the 4th gets 503 `{ code: 'busy' }` with `Retry-After` `'1'` (2 running + 1 waiting); wrapped in `Promise.race` with a 1 s timer.
- **Asserts — rateLimit.test.js:**
  - `fail('k')` ×4 → `blockedFor('k')` → `0`; 5th → `blockedFor('k')` → `60000` (fake clock at 0).
  - After the block expires and 5 more failures → block `120000`; again → `240000`; …; never exceeds `3600000`.
  - `reset('k')` → `blockedFor('k')` → `0` and the next 4 failures do not block.
  - Failures older than `windowMs` are pruned: 4 failures, `t += 600001`, 1 failure → not blocked.
  - Map bounded: 10 001 distinct keys failing once → internal size ≤ 10 000 (expose a `size()` for tests, or assert the first key was dropped: `fail` it 4 more times and it is not blocked).
  - `createRequestLimiter({ perMinute: 3, now })`: `hit('k')` ×3 → `false`, 4th → `true`; after `t += 60001` → `false`.
- **Must fail before implementation because:** `auth.js` and `rateLimit.js` do not exist; with stubs,
  `encodeKey` returns `undefined`, the middleware never answers, and the spy counts are wrong.

**Gates**
- ☑ **RED** — tests written, run, observed failing (missing module, then stub assertions)
- ☑ **GREEN** — `node --test server/campaignServer/auth.test.js server/campaignServer/rateLimit.test.js` passes; full suites + build pass

**Verify:** the two test files; full server + client suites; `npx vite build`.

**Log:**
- **RED (1/2, missing modules):** `node --test server/campaignServer/auth.test.js server/campaignServer/rateLimit.test.js` → `Error: Cannot find module './auth.js'` / `'./rateLimit.js'`; `ℹ tests 2 ℹ pass 0 ℹ fail 2`.
- **RED (2/2, stubs returning undefined; middleware never answers):** with `--test-timeout=3000` → `ℹ tests 27 ℹ pass 0 ℹ fail 15 ℹ cancelled 12` — hashing/validation/clientKey/limiter assertions failed on `undefined`; every middleware test was cancelled because the stub never answered. That showed a regression could hang the suite, so the test's `run()` helper now rejects after 2 s ("middleware never answered") and the bounded-queue test's three never-answering calls swallow that rejection.
- **GREEN:** the two files → `ℹ tests 27 ℹ pass 27 ℹ fail 0 ℹ cancelled 0`. Full server suite → `ℹ tests 116 ℹ pass 116 ℹ fail 0`. Client → `Tests 432 passed (432)`. `npx vite build` → `✓ built in 1.68s`. `ls server/data` → `characters homebrew-inbox`.

**Changed:**
- `server/campaignServer/auth.js` (new) — `encodeKey`/`decodeKey`, `hashPassword` (scrypt N16384 r8 p1, 64-byte key), `verifyPassword`, `validateNewPassword`, `clientKey` (IPv6 /64), `createAuthenticator` (7 steps in plan order, failed-digest memory 8/client, 10 000 clients, 1 h; in-flight dedupe; gate 2 + `maxWaiting` → 503 busy `Retry-After: 1`; cached success calls `limiter.reset` [R2]; `reset()` clears cache + failed memory).
- `server/campaignServer/rateLimit.js` (new) — `createFailureLimiter` (doubling blocks capped at 1 h, window pruning, ≤ 10 000 entries, `size()` for tests) and `createRequestLimiter` (fixed 1-minute window per key, ≤ 10 000 entries).
- `server/campaignServer/auth.test.js` (19 tests), `server/campaignServer/rateLimit.test.js` (8 tests).

**Notes:**
- A verify result that finishes after `reset()` (password changed mid-check) is neither cached nor remembered as failed (generation counter), so it cannot poison the new password's state.
- A failure-limiter entry keeps its strike count until it has had no failure inside the window **and** its last block ended more than `maxBlockMs` ago; then it is forgotten (the doubling survives a short pause, not forever).
- 429 body: `{ code: 'too-many-attempts', error: 'Too many wrong passwords. Try again in N seconds.', retryAfter: N }` + `Retry-After: N`.

---

## Increment 3: Port the campaign routes to the store
**Status:** done
**Started:** 20:59  **Finished:** 21:02

**What:** `createCampaignRouter(store)` serving every endpoint of today's `server/routes/campaigns.js`
(same paths and response shapes) on the Increment 1 store. Every "Campaign not found" 404 carries
`code: 'campaign-not-found'`. Not mounted yet; the Mongo router stays live until Increment 5.

**Where:**
- new `server/campaignServer/routes.js` + `server/campaignServer/routes.test.js`
- source being ported: `server/routes/campaigns.js` (581 lines; refs verified 2026-11-29: param checks `:12-23`,
  `EDITABLE` `:60`, `pull` `:78`, `inlineUpload` `:83-95`, list `:100`, sessions `:143`, join `:170-192` with the
  join 404 at `:176`, rolls `:251-265`, live `:295-313`, avatar handshake `:362-371`, upsert retry `:374-383`,
  post-save re-check `:385-413`, `ifNewer` `:428`, encounter `:461-579`)
- reads `server/initiative.js` and `server/campaignSheets.js` unchanged

**Details:** as the plan's Increment 3: `router.param` with `ID_RE` (bad `:id` → `campaignNotFound()`; bad sheet/combatant ids keep their texts, no code);
join's 404 gets `code: 'bad-join-code'`; "Player not found in campaign", "Shared sheet not found", "Combatant not found" get no code;
`POST /` and `POST /join` inside `exclusive(tx => …)`; 409 `'Too many campaigns on this server.'` at 50; 409 at `MAX_PLAYERS`;
**[R1] leave/unlink each one `exclusive` doing `tx.mutate` + `tx.deleteSheets`**; `removePlayerCombatant` via `turnAfterRemoval` + `filter`;
`POST /:id/rolls` pushes `newRoll`, slices to 200, answers `{ roll }`; **[R1] `POST /:id/sessions` kept** with `newSession(body, sessions.length + 1)`, capped at `MAX_SESSIONS`;
`PUT /:id/sheets` whole body in one `exclusive` using only `tx.*` (403 membership, 409 refresh-vs-link, avatar handshake minus `inlineUpload`, `tx.upsertSheet`, link + combatant update via `tx.mutate`);
avatar GET with `Content-Type`, `Cache-Control: private, max-age=86400`, `nosniff`, 302 for web links, 404 when none;
every pushed combatant through `withId`; `combatants.id(cid)` → `find`;
errors: `HttpError` → status + `{ error, code? }`, anything else → 500 `{ error: 'Server error' }` + `console.error`, never `err.message`.

**Test spec**
- **File:** `server/campaignServer/routes.test.js` (node:test). Mount `createCampaignRouter(store)` at `/api/campaigns` in a bare `express()` with `express.json({ limit: '8mb' })`, `listen(0)`, talk with global `fetch`; temp-dir store per suite; close in `after`.
- **Asserts:**
  - create (`POST /` `{ name: 'Test', dmName: 'DM', players: [{ playerName: 'DM', role: 'dm' }] }`) → 201; list → 1 item with exactly the keys `_id, name, setting, dmName, status, sessions, imageUrl, joinCode, players`; `GET /:id` → has `joinCode` (`/^[A-Z0-9]{6}$/`), `players[0]._id` matches `ID_RE`, `rollLog` → `[]`.
  - `POST /` with `{ name: '' }` → 400.
  - 50 campaigns exist → 51st `POST /` → 409 `{ error: 'Too many campaigns on this server.' }` (own temp dir).
  - `POST /join` with the code lower-cased and `{ playerName: 'Pip' }` → 200, player added with `_id`; unknown code `'ZZZZZZ'` → 404 `{ error: 'Campaign not found. Check your join code.', code: 'bad-join-code' }`.
  - 3 rolls → `GET /:id/live?after=<first roll _id>` → exactly 2 rolls (the 2nd and 3rd, in order).
  - **[R1]** a roll posted with `tag: 'Short Rest'` → response `roll.tag` `'Short Rest'` and the same in `GET /:id` `rollLog`.
  - 205 rolls → `GET /:id` `rollLog.length` → `200`, and the first kept roll is the 6th posted.
  - **[R1] sessions:** `POST /:id/sessions` twice → `sessions[0].sessionNumber` `1`, `sessions[1].sessionNumber` `2`, each `_id` matches `ID_RE`.
  - Sheets: `PUT /:id/sheets` without `link` for a joined player with no linked character → 409, and `GET /:id/sheets` → `[]` (no sheet left behind — the dropped post-save re-check is covered by the lock); with `link: true` → 200 + `needAvatar` per the handshake; 2nd PUT with `avatarUrl: 'data:image/png;base64,iVBORw0KGgo='` → stored; `GET /:id/sheets/:sheetId/avatar` → `Content-Type` `image/png`, `Cache-Control` `private, max-age=86400`, `X-Content-Type-Options` `nosniff`, body bytes equal to the decoded base64.
  - `PUT /:id/sheets` from a non-member → 403.
  - `GET /:id/sheets/:sheetId?ifNewer=<its updatedAt>` → `{ unchanged: true, … }`.
  - `encounter/start` with 2 linked players → every `encounter.combatants[i]._id` matches `ID_RE` (Mongoose used to add these); `encounter/next` with a stale `{ from }` → `currentId` unchanged.
  - Adding npc combatants (`combatants` add, npc group) → each new `_id` matches `ID_RE`.
  - `DELETE` the combatant whose turn it is → `currentId` moves to the next combatant.
  - **[R1]** unlink → the player's sheet is gone **and** the player's link fields cleared (both asserted); leave → the player is removed from `players` **and** their combatant from `encounter.combatants` **and** their sheet is gone.
  - **[R1] campaign-not-found** for valid unknown id `000000000000000000000000`: `GET /:id`, `GET /:id/encounter`, `GET /:id/live`, `PUT /:id/sheets`, `POST /:id/rolls` → each 404 with body `code` `'campaign-not-found'` and `error` `'Campaign not found'`.
  - `GET /zzz` → 404 `{ error: 'Campaign not found', code: 'campaign-not-found' }`; `GET /%2E%2E%2Fconfig` → 404.
  - Unknown (valid-hex) sheet id → 404 `{ error: 'Shared sheet not found' }` with **no** `code` key; unknown combatant id on `DELETE …/combatants/:cid` → 404 `Combatant not found`, no `code`; `PATCH` an unknown player → 404 `Player not found in campaign`, no `code`.
  - Router given a store whose `getCampaign` throws `new Error('secret detail')` → 500 `{ error: 'Server error' }`, and the response body does not contain `'secret detail'`.
  - Old suites still pass: `node --test server/initiative.test.js server/campaignSheets.test.js`.
- **Must fail before implementation because:** `server/campaignServer/routes.js` does not exist; with a stub
  router that mounts nothing, every request answers express's default 404 HTML, so every status/body assertion fails.

**Gates**
- ☑ **RED** — test written, run, observed failing (missing module / stub router)
- ☑ **GREEN** — `node --test server/campaignServer/routes.test.js server/initiative.test.js server/campaignSheets.test.js` passes; full suites + build pass

**Verify:** the commands above; `npx vite build`.

**Log:**
- **RED (1/2, missing module):** `node --test server/campaignServer/routes.test.js` → `Error: Cannot find module './routes.js'`; `ℹ tests 1 ℹ pass 0 ℹ fail 1`.
- **RED (2/2, stub router mounting nothing):** `ℹ tests 24 ℹ pass 0 ℹ fail 24 ℹ cancelled 0` — every request got express's default 404 HTML, so every status/body assertion failed (none hung).
- **GREEN:** `node --test server/campaignServer/routes.test.js server/initiative.test.js server/campaignSheets.test.js` → `ℹ tests 50 ℹ pass 50 ℹ fail 0`. Full server suite → `ℹ tests 140 ℹ pass 140 ℹ fail 0`. Client → `Tests 432 passed (432)`. `npx vite build` → `✓ built in 1.65s`. `ls server/data` → `characters homebrew-inbox`.

**Changed:**
- `server/campaignServer/routes.js` (new) — `createCampaignRouter(store)` (+ exported `linkedSheets`), every endpoint of `server/routes/campaigns.js` on the store; `sendError` maps `HttpError` → `{ error, code? }`, anything else → 500 `Server error` + `console.error`.
- `server/campaignServer/routes.test.js` (new) — 24 tests (one suite with 20 subtests + 3 standalone).

**Notes:**
- **Deviation (keeps 1:1 behaviour):** the spec's "unknown combatant id on `DELETE …/combatants/:cid` → 404 Combatant not found" is asserted with a malformed id (`zzz`, the `router.param` check). A *valid-hex* id that is already gone keeps the old router's idempotent behaviour (200 with the encounter, `// already gone`) — a double-press Remove must not error. `PATCH` on an unknown valid-hex combatant → 404 `{ error: 'Combatant not found' }` (asserted), as before.
- `PUT /:id/sheets`: the link + combatant write is always a `tx.mutate` (it skips the write itself when nothing changed), so the old `linkChanged || combatantChanged` pre-check is unnecessary.
- `POST /join` now validates `joinCode`/`playerName` as strings (old code 500'd on a non-string `joinCode`); 409 `This campaign is full.` at `MAX_PLAYERS`. `POST /:id/sessions` → 409 at `MAX_SESSIONS`.
- `GET /:id/sheets/:sheetId` for an unknown campaign still answers `Shared sheet not found` (no code), as the old `findOne({ _id, campaignId })` did.
- Also tested: `PUT /:id` whitelist (`rollLog`/`joinCode` ignored, bad status 400), the 302 for a web-link portrait, and that `DELETE /:id`, `GET /:id/sheets` and `POST …/encounter/next` on an unknown id also carry `campaign-not-found`.

---

## Increment 4: Campaign-server app, host controller, network helpers
**Status:** done
**Started:** 21:02  **Finished:** 21:04

**What:** The exposed Express app (server-id header on every response, request limiter, ping, auth before
the body parser, only campaign routes, JSON 404, safe error handler), the controller that starts, stops and
persists it (port, hash, `autoStart`, stable `serverId`), and the pure LAN-address and URL helpers.
Still not wired into `server.js`.

**Where:**
- new `server/campaignServer/app.js` + `app.test.js`
- new `server/campaignServer/host.js` + `host.test.js`
- new `server/netInfo.js` + `server/netInfo.test.js`
- `.gitignore` (add `server/data/campaign-server/` and `server/data/campaign-connection.json`; verified neither is ignored today — only `*.env` matched in the check)

**Details:** as the plan's Increment 4, middleware order 1–9 exactly:
(1) `X-OND-Server-Id` on every response; (2) request limiter → 429 `{ code: 'too-many-requests', error: 'Too many requests from your address. Wait a minute.' }` + `Retry-After` **[R2]**;
(3) `GET /api/campaign-server/ping` → `{ app: 'ond-campaign-server', protocol: 1, version, serverId }`; (4) authenticator; (5) `express.json({ limit: '8mb' })`;
(6) `GET /api/campaign-server/whoami` → `{ ok: true, serverId }`; (7) campaigns router; (8) 404 `{ error: 'Not found' }` (no code);
(9) error handler (413 `{ error: 'Too large' }`, 400 JSON parse, else 500 `'Server error'`). No `cors()`, no static, `x-powered-by` off.
`host.js`: `createCampaignHost({ dir, version, onStarted })` → `{ status, start, stop, maybeAutoStart, serverId }`;
`serverId` written once to `config.json`, never changed; **[R2] `start` while running → `HttpError(409, …, 'already-running')`**;
port integer 1024–65535 and not `process.env.PORT || 3001`; new password → `validateNewPassword` + `hashPassword` + atomic write + `authenticator.reset()`;
no password and no saved hash → `HttpError(400, 'Choose a password.')`; timeouts `headersTimeout 10000`, `requestTimeout 30000`, `maxConnections 100`;
listen errors `port-in-use` / **[R1] `port-denied`** with the exact plan texts; `status()` never includes the hash.
`netInfo.js`: `lanAddresses(interfaces)`, `normalizeServerUrl(input, defaultPort = 3005)`, `formatHostAddress(ip, port)`.
- **Testability addition:** `EACCES` cannot be provoked portably in a test. Export the listen-error mapping
  from `host.js` (e.g. `listenErrorBody(code, port)`) so the `port-denied` text is asserted directly.

**Test spec**
- **Files:** `server/campaignServer/app.test.js`, `server/campaignServer/host.test.js`, `server/netInfo.test.js` (node:test). All keys sent as `encodeKey(pw)`. Ports via `listen(0)` probing; temp dirs only.
- **Asserts — app.test.js** (app built with a temp store, a real authenticator over `hashPassword('correct horse')`, a request limiter, `version: '9.9.9'`, `serverId: 'a'.repeat(32)`, served on port 0):
  - `GET /api/campaign-server/ping` with no key → 200, body `app` `'ond-campaign-server'`, `protocol` `1`, `version` `'9.9.9'`, `serverId` equal to the `X-OND-Server-Id` response header (`'a'.repeat(32)`).
  - A 401 response (no key, `GET /api/campaigns`) also carries `X-OND-Server-Id` `'a'.repeat(32)`; so does a 404.
  - `GET /api/campaigns`: no key → 401 `code` `'no-password'`; wrong key → 401 `code` `'bad-password'`; right key → 200 `[]`.
  - `GET /api/campaign-server/whoami` with the right key → `{ ok: true, serverId: 'a'.repeat(32) }`.
  - **[R1]** an app whose record is `hashPassword('пароль-ok-1')`: `GET /api/campaigns` with `encodeKey('пароль-ok-1')` → 200.
  - `GET /api/characters` and `GET /` with the right key → 404, `Content-Type` JSON, body `{ error: 'Not found' }` with no `code` key.
  - A 9 MB JSON body with the right key (`PUT /api/campaigns/<id>/sheets`) → 413 `{ error: 'Too large' }`.
  - **[R1] auth before parser:** a 9 MB body with **no** key, sent with `http.request` (not `fetch`): write the body, resolve on the `'response'` event, assert `statusCode` → `401`; swallow `EPIPE`/`ECONNRESET` on the request stream.
  - A malformed JSON body with the right key → 400.
  - No response has `Access-Control-Allow-Origin` or `X-Powered-By` headers (check the ping and a 401).
  - **[R2] request limiter:** app built with `createRequestLimiter({ perMinute: 2 })` → 3rd ping → 429, body `{ code: 'too-many-requests', error: 'Too many requests from your address. Wait a minute.' }`, `Retry-After` header present, `X-OND-Server-Id` present.
- **Asserts — host.test.js** (temp `dir`, never the default path):
  - `start({ port: P, password: 'correct horse' })` → `status().running` `true`, `status().port` `P`, `status().hasPassword` `true`; `status()` has no `hash`/`salt` keys.
  - `config.json` text contains `"salt"`, `"hash"` and `"serverId"`, and does not contain `correct horse`.
  - **[R2]** `start(...)` again while running → rejects with `status` `409` and `code` `'already-running'`.
  - A second host (other temp dir) `start({ port: P, password: 'correct horse' })` → rejects with `code` `'port-in-use'`, message `'Port P is already in use by another program. Pick another port.'`.
  - `stop()` → a TCP connect to `P` gets `ECONNREFUSED`.
  - Restart without a password → running, and the old password still authenticates (ping + `GET /api/campaigns` with the key → 200).
  - **[R1/R2] stable serverId:** `serverId()` before, after stop + start, and after stop + start with `password: 'new horse 22'` → all equal, 32 hex chars; a new host object on the same dir reports the same id.
  - Fresh dir, `start({ port: P })` with no password → rejects `status` `400`, message `'Choose a password.'`.
  - Port validation: `1023`, `65536`, `'abc'`, `3.5`, and `Number(process.env.PORT || 3001)` → each rejects with status `400`.
  - New password `'short'` → rejects 400 (`validateNewPassword`).
  - **[R1] port-denied text:** `listenErrorBody('EACCES', 3005)` → `code` `'port-denied'`, `error` contains `'Pick another port'` and `'netsh interface ipv4 show excludedportrange protocol=tcp'`; `listenErrorBody('EADDRINUSE', 3005)` → `code` `'port-in-use'`.
  - The running server has `headersTimeout` `10000`, `requestTimeout` `30000`, `maxConnections` `100` (expose the server for tests, or assert through `onStarted`).
  - `maybeAutoStart()` (pinned here because it lives in `host.js`; wired in Increment 6): saved hash + `autoStart: true` → running on the saved port; `autoStart: false` → not running; saved port occupied → resolves without throwing, `status().running` `false`, `status().error` set, and a `console.error`/`console.log` spy saw `'Campaign server did not start:'`.
- **Asserts — netInfo.test.js:**
  - `normalizeServerUrl('1.2.3.4')` → `{ ok: true, url: 'http://1.2.3.4:3005' }`; `'1.2.3.4:3005'` → same; `'http://host:3005/'` → `'http://host:3005'`; `'name.duckdns.org'` → `'http://name.duckdns.org:3005'`; `'[2001:db8::1]:3005'` → `'http://[2001:db8::1]:3005'`; `'https://x.example'` → `{ ok: true }` with an `https://` url.
  - Rejections (`ok: false` + `error`): `'ftp://1.2.3.4'`, `'http://user@1.2.3.4'`, `'http://1.2.3.4/path'`, `'http://1.2.3.4/?q=1'`, `''`.
  - `formatHostAddress('1.2.3.4', 3005)` → `'1.2.3.4:3005'`; `formatHostAddress('2001:db8::1', 3005)` → `'[2001:db8::1]:3005'`.
  - `lanAddresses(fixture)` with `lo` (127.0.0.1, internal), `docker0` 172.17.0.1, `wlan0` 192.168.1.20, `eth1` 169.254.3.4, an IPv6 entry and a public `100.64.0.5` (`tailscale0`) → excludes loopback, `169.254.*` and IPv6; RFC1918 first; each item `{ address, iface }` (e.g. `{ address: '192.168.1.20', iface: 'wlan0' }`).
- **Must fail before implementation because:** `app.js`, `host.js` and `netInfo.js` do not exist; and the
  `.gitignore` check prints nothing today (verified: neither path is ignored).

**Gates**
- ☑ **RED** — tests written, run, observed failing (missing modules / stubs); `git check-ignore` gate observed printing nothing
- ☑ **GREEN** — `node --test server/campaignServer/app.test.js server/campaignServer/host.test.js server/netInfo.test.js` passes; full suites + build pass

**Verify:** the tests above; `git check-ignore server/data/campaign-server/x server/data/campaign-connection.json` prints both paths; `ls server/data` unchanged (the test never created the default dir).

**Log:**
- **RED (1/2, missing modules):** `node --test server/campaignServer/app.test.js server/campaignServer/host.test.js server/netInfo.test.js` → `Cannot find module './app.js'` / `'./host.js'` / `'./netInfo.js'`; `ℹ tests 3 ℹ pass 0 ℹ fail 3`. `git check-ignore server/data/campaign-server/x server/data/campaign-connection.json` → printed nothing (exit 1).
- **RED (2/2, stubs: empty express app, no-op host, empty helpers):** `ℹ tests 31 ℹ pass 0 ℹ fail 31 ℹ cancelled 0`.
- **GREEN:** the three files → `ℹ tests 31 ℹ pass 31 ℹ fail 0 ℹ cancelled 0`. `git check-ignore …` → prints both `server/data/campaign-server/x` and `server/data/campaign-connection.json`. Full server suite → `ℹ tests 171 ℹ pass 171 ℹ fail 0`. Client → `Tests 432 passed (432)`. `npx vite build` → `✓ built in 1.68s`. `ls server/data` → `characters homebrew-inbox` (no default dir created).

**Changed:**
- `server/campaignServer/app.js` (new) — `createCampaignServerApp({ store, authenticator, requestLimiter, version, serverId })`, middleware order 1–9; also `etag` off; exports `PROTOCOL = 1`.
- `server/campaignServer/host.js` (new) — `createCampaignHost({ dir, version, onStarted, appPort })` → `{ status, start, stop, maybeAutoStart, serverId, httpServer }`; exported `listenErrorBody(code, port)` and `DEFAULT_PORT`.
- `server/netInfo.js` (new) — `lanAddresses`, `normalizeServerUrl`, `formatHostAddress`.
- `.gitignore` — `server/data/campaign-server/`, `server/data/campaign-connection.json`.
- Tests: `app.test.js` (7 subtests + 2), `host.test.js` (8 subtests + 4 + 3 subtests), `netInfo.test.js` (4).

**Notes:**
- Adopted testability addition: `listenErrorBody` exported. Also `httpServer()` getter so the timeouts are asserted directly.
- `serverId()` is async (it writes the id into `config.json` on first use). Listen errors become `HttpError(409, text, 'port-in-use' | 'port-denied' | 'listen-failed')`; validation errors are 400 (`bad-port`, `bad-new-password`, `no-password`).
- `start()` saves port / password hash / `autoStart` to `config.json` before listening (plan order), so a failed listen still remembers a newly typed password.
- `normalizeServerUrl`: an `https://` address without a port keeps the scheme default (443, for a tunnel) instead of getting `:3005`; an explicit `http://host:80` keeps `:80` (the URL parser would otherwise drop it).
- `lanAddresses` also ranks virtual adapters (`docker*`, `virbr*`, `br-*`, `tailscale*`, …) after physical ones within each group.
- Failure and request limiters live on the host object, so a stop/start does not wipe an address's block.

---

## Increment 5: Proxy, connection store and loopback guard on :3001; retire the Mongo campaign router
**Status:** done
**Started:** 21:04  **Finished:** 21:09

**What:** Each player's :3001 forwards `/api/campaigns/*` to the saved campaign server with precise errors,
stops forwarding after a wrong-password reply until new credentials are saved, passes `X-OND-Server-Id`
through (never invents it), inlines legacy `/uploads/` avatars, and limits response headers/size/redirects.
Loopback-only connection endpoints save and test the connection (`dryRun` saves nothing). Unknown `/api/*`
gets a JSON 404. The Mongo campaign router and both campaign models are deleted.

**Where** (refs verified 2026-11-29):
- new `server/localOnly.js` + `server/localOnly.test.js`
- new `server/campaignConnection.js` + `server/campaignConnection.test.js`
- new `server/campaignProxy.js` + `server/campaignProxy.test.js`
- `server/server.js`: guard `:63-78` (`isThisMachine` `:64-69`, predicate `:71-77`) → `localOnly.js`; `:15` (`require('./routes/campaigns')`) and `:120` (`app.use('/api/campaigns', requireDb, campaignRoutes)`) → proxy behind `requireLocal`; new connection endpoints; `/api` JSON 404 before the SPA catch-all `:319-324`
- `server/campaignSheets.js:45-49` (`cleanAvatarUrl`, `UPLOAD_PATH_RE` branch at `:47`) + `server/campaignSheets.test.js:75`
- **delete** `server/routes/campaigns.js`, `server/models/Campaign.js`, `server/models/CampaignSheet.js`

**Details:** as the plan's Increment 5.
- `localOnly.js`: `isThisMachine(hostname, interfaces)`, `originAllowed(req)`, `isLoopbackPeer(req)`, `isLocalHostHeader(req)`, `requireLocal` (all three, every method, 403 `{ error: 'Only this computer can do that.' }`). Document the **[R1] `vite --host` blind spot** in a code comment; no code for it.
- `campaignConnection.js`: `createConnectionStore(file)` with `get/set/clear/generation/isRejected/markRejected(gen)/clearRejected`; `describeFetchError(err, url)`; `testConnection({ url, password }, fetchImpl)` (**[R1] thrown errors through `describeFetchError`**; ping → `not-ond`/`protocol`; whoami with `encodeKey` → `bad-password`/`too-many-attempts`/`busy`).
- `campaignProxy.js`: as the plan, incl. local 401 when rejected (no fetch), `markRejected(gen)` on upstream 401 `bad-password`, `redirect: 'manual'`, timeouts (30 s `PUT …/sheets`, else 10 s), **[R1] response limits** (Content-Type allow-list else `application/octet-stream`, always `nosniff`, pass `Cache-Control`/`Retry-After`/`X-OND-Server-Id`, `Location` only for absolute http(s) on 3xx else 502 `bad-reply`, 16 MB cap → 502 `bad-reply`), never sets `X-OND-Server-Id` itself, inlines `/uploads/` avatars on `PUT /:id/sheets`.
- Connection endpoints: `GET` `{ configured, url, rejected }` (never the password); `PUT { url, password, dryRun? }` (**[R1] `dryRun` saves nothing, leaves `rejected` untouched**); `POST /test` bypasses `rejected` and `clearRejected()` on success; `DELETE`.
- **Testability addition (recommended):** put the four connection endpoints in a router factory exported from
  `campaignConnection.js`, e.g. `createConnectionRouter({ connections, testConnection })`, mounted by `server.js`
  at `/api/campaign-connection` behind `requireLocal`. Then the binding `dryRun`/`clearRejected` behaviour gets
  real unit tests (below). If the executor keeps them inline in `server.js`, those asserts move to the smoke test.

**Test spec**
- **Files:** `server/localOnly.test.js`, `server/campaignConnection.test.js`, `server/campaignProxy.test.js`, `server/campaignSheets.test.js` (edited) — node:test; temp dirs for the connection file and uploads dir.
- **Asserts — campaignSheets.test.js:**
  - `:75` changes to: `cleanSheetUpload(body({ avatarUrl: '/uploads/1-a.png' })).value.avatarUrl` → `''`.
  - `UPLOAD_PATH_RE` is still exported and `UPLOAD_PATH_RE.test('/uploads/1-a.png')` → `true`.
- **Asserts — localOnly.test.js:**
  - `isLoopbackPeer` true for `127.0.0.1`, `::1`, `::ffff:127.0.0.1`; false for `192.168.1.20`.
  - `isLocalHostHeader` true for `localhost:3012`, `127.0.0.1:3012`, `[::1]:3012`, `localhost`; false for `evil.example:3012` and `192.168.1.20:3012`.
  - `requireLocal` (fake req/res): remote peer `192.168.1.20` → 403 `{ error: 'Only this computer can do that.' }`; loopback peer + `Host: evil.example` → 403; loopback + localhost Host + `Origin: http://evil.example` on a **GET** → 403; loopback + localhost Host + no Origin → `next()`; loopback + `Origin: http://localhost:3012` → `next()`.
  - `isThisMachine('192.168.1.20', fixtureInterfaces)` true when the fixture has that address; `'evil.example'` false.
- **Asserts — campaignConnection.test.js:**
  - `describeFetchError` with undici-shaped errors (`Object.assign(new TypeError('fetch failed'), { cause: { code } })`, url `http://1.2.3.4:3005`): `ECONNREFUSED` → `{ status: 502, code: 'refused' }` and `error` contains `1.2.3.4:3005`; `UND_ERR_CONNECT_TIMEOUT` → 504 `timeout`; an `AbortError`/`TimeoutError` (`err.name`) → 504 `timeout`; `ENOTFOUND` and `EAI_AGAIN` → 502 `bad-address`; `EHOSTUNREACH` and `ENETUNREACH` → 502 `unreachable`; `EWHATEVER` → 502 `unreachable` with `'EWHATEVER'` in the error text.
  - **[R1]** `testConnection({ url, password }, fakeFetchThatThrowsECONNREFUSED)` → `{ ok: false, code: 'refused' }` with the same sentence as `describeFetchError`.
  - `testConnection` where ping returns `{ app: 'something-else' }` → `code: 'not-ond'`; ping `{ app: 'ond-campaign-server', protocol: 2 }` → `code: 'protocol'`; whoami 401 → `bad-password`; 429 → `too-many-attempts`; 503 `{ code: 'busy' }` → `busy`; success → `{ ok: true, version, serverId }`. The whoami call's `X-OND-Campaign-Key` header → `encodeKey(password)`.
  - Connection store: `get()` → `null` initially; `set({ url, password })` → `get()` returns it and the file on disk parses to it; `clear()` → `null`; `generation()` increments on each `set`/`clear`.
  - **[R1]** `const g = generation(); set(newCreds); markRejected(g)` → `isRejected()` → `false`; `markRejected(generation())` → `true`; `set(...)` → `false` again; `clearRejected()` → `false`.
  - (if `createConnectionRouter` is added) with a fake `testConnection`:
    - **[R1] dryRun:** `PUT { url: '127.0.0.1:3015', password: 'x', dryRun: true }` with a passing test → 200 `{ ok: true, url: 'http://127.0.0.1:3015', … }`; the connection file does not exist afterwards; with a prior saved + rejected connection, `isRejected()` is still `true` and `get()` is still the old one.
    - Without `dryRun` → saved, `isRejected()` → `false`.
    - Failing test → 400 `{ ok: false, code: 'refused', error }`, nothing saved.
    - Invalid url `'ftp://x'` → 400, `testConnection` not called.
    - `POST /test` while rejected and the test passes → `isRejected()` → `false`; `testConnection` was called even though rejected.
    - `GET` → keys exactly `configured`, `url`, `rejected`; the body text does not contain the password.
- **Asserts — campaignProxy.test.js** (fake `fetchImpl` spy for most cases; one real throwaway campaign-server app from Increment 4 on port 0):
  - **[R1]** real app with password `пароль-ok-1`; proxy connection `{ url: http://127.0.0.1:<p>, password: 'пароль-ok-1' }` → `GET /api/campaigns` → 200 `[]`; with the fake fetch, the forwarded `X-OND-Campaign-Key` → `encodeKey(password)`.
  - **[R1]** `PUT /api/campaigns/<id>/sheets` with `avatarUrl: '/uploads/x.png'` and a temp uploads dir holding a 4-byte `x.png` → the forwarded body's `avatarUrl` starts with `'data:image/png;base64,'`.
  - No connection → 503 `{ code: 'not-connected' }`, fetch not called, no `X-OND-Server-Id` header.
  - **[R1] "after one upstream bad-password the fake fetch is not called again":** fake answers 401 `{ code: 'bad-password' }` once → that 401 passes through; next 3 requests → 401 `code` `'bad-password'`, fetch call count stays `1`, no `X-OND-Server-Id` on the local answers; `connections.set(newCreds)` → next request calls fetch (count `2`).
  - Upstream 401 `{ code: 'no-password' }` does **not** mark rejected (next request calls fetch).
  - Upstream `text/html` → `Content-Type` `application/octet-stream`, `X-Content-Type-Options` `nosniff`; upstream `image/png` → `image/png`; upstream `application/json; charset=utf-8` → JSON passes.
  - **[R1]** upstream 302 `Location: javascript:alert(1)` → 502 `{ code: 'bad-reply' }`, no `Location`; 302 `Location: https://example.com/a.png` → 302 with that `Location`; fetch was called with `redirect: 'manual'`.
  - **[R1]** upstream `Content-Length: 20000000` → 502 `code` `'bad-reply'`; a streamed body exceeding 16 MB without a length → 502 `bad-reply`.
  - **[R1]** upstream `Retry-After: 30` and `X-OND-Server-Id: S1` → both pass through; upstream with no `X-OND-Server-Id` → the proxy response has none.
  - Fake fetch throwing `ECONNREFUSED` → 502 `code` `'refused'`, no `X-OND-Server-Id`.
  - Timeout choice: `PUT /api/campaigns/<id>/sheets` passes a signal/timeout of 30 s; `GET /api/campaigns` 10 s (assert via the options the fake fetch received, e.g. a test hook or a `timeoutFor(method, path)` export).
  - A non-GET with a JSON body forwards `JSON.stringify(req.body)` and `Content-Type: application/json`.
- **Must fail before implementation because:** the three new modules do not exist; `campaignSheets.test.js:75`
  fails because `cleanAvatarUrl` (`campaignSheets.js:47`) currently keeps `UPLOAD_PATH_RE` paths and returns `'/uploads/1-a.png'`.

**Gates**
- ☑ **RED** — tests written, run, observed failing (missing modules; `/uploads/` test returns the path, not `''`)
- ☑ **GREEN** — `node --test server/localOnly.test.js server/campaignConnection.test.js server/campaignProxy.test.js server/campaignSheets.test.js server/initiative.test.js` passes; full suites + build pass

**Verify:**
1. The unit command above.
2. `rg -n "routes/campaigns|models/Campaign|CampaignSheet\b" server --glob '!node_modules'` → nothing.
3. Smoke test (scratch `S=<scratchpad>/cs-smoke`; **[R1] `--setenv=MONGODB_URI=`**), from `server/`:
   `systemd-run --user --unit=ond-cs-a --working-directory=$PWD --setenv=MONGODB_URI= --setenv=PORT=3012 --setenv=OND_CAMPAIGN_DIR=$S/a-cs --setenv=OND_CAMPAIGN_CONNECTION_FILE=$S/a-conn.json $(command -v node) server.js`
   - ☑ `journalctl --user -u ond-cs-a` shows "No MONGODB_URI set", not "Connected to MongoDB Atlas"
   - ☑ `curl -s localhost:3012/api/campaigns` → 503 `not-connected`
   - ☑ **[R1]** `curl -s -i localhost:3012/api/nope` → 404, JSON body `{ "error": "Not found" }` (not `index.html`)
   - ☑ `curl -s -H 'Host: evil.example:3012' localhost:3012/api/campaign-connection` → 403
   - ☑ `curl -s http://<own LAN IP>:3012/api/campaign-connection` → 403
   - ☑ (if endpoints stay inline) `PUT /api/campaign-connection` with `dryRun: true` to `127.0.0.1:3019` → 400 `refused` and `$S/a-conn.json` not created
   - ☑ `systemctl --user stop ond-cs-a`; `ls server/data` unchanged
4. `git status --short server/.env atlas-credentials.env` prints nothing.

**Log:**
- **RED (1/2):** `node --test server/localOnly.test.js server/campaignConnection.test.js server/campaignProxy.test.js server/campaignSheets.test.js server/initiative.test.js` → `Cannot find module './localOnly.js'` / `'./campaignConnection.js'` / `'./campaignProxy.js'`, and `✖ cleanSheetUpload: avatar …` with `+ '/uploads/1-a.png'  - ''` (`campaignSheets.test.js:76`) — `cleanAvatarUrl` still kept the `/uploads/` path; `ℹ tests 30 ℹ pass 26 ℹ fail 4`.
- **RED (2/2, export stubs):** the three new files → `ℹ tests 32 ℹ pass 0 ℹ fail 32 ℹ cancelled 0`.
- First GREEN attempt: `ℹ tests 59 ℹ pass 57 ℹ fail 2` — `isLoopbackPeer`/`isLocalHostHeader` "expected false, actual true" for the `undefined` cases. Test bug (a default parameter turned an explicit `ip: undefined` into `'127.0.0.1'`); fixed the helper, not the code.
- **GREEN:** unit command → `ℹ tests 59 ℹ pass 59 ℹ fail 0 ℹ cancelled 0`. Full server suite → `ℹ tests 204 ℹ pass 204 ℹ fail 0`. Client → `Tests 432 passed (432)`. `npx vite build` → `✓ built in 1.67s`.
- **Verify 2:** `rg -n "routes/campaigns|models/Campaign|CampaignSheet\b" server --glob '!node_modules'` → nothing (exit 1).
- **Verify 3 — smoke** (`ond-cs-a`, `--setenv=MONGODB_URI=`, PORT=3012, `S=<scratchpad>/cs-smoke`):
  - ☑ journal: `No MONGODB_URI set — starting server without database.` / `Server running on http://localhost:3012` (no "Connected to MongoDB Atlas")
  - ☑ `curl -s localhost:3012/api/campaigns` → `{"code":"not-connected","error":"Not connected to a campaign server. Open Campaigns to host one or join one."} [503]`
  - ☑ `curl -s -i localhost:3012/api/nope` → `HTTP/1.1 404 Not Found`, `Content-Type: application/json; charset=utf-8`, `{"error":"Not found"}`
  - ☑ `-H 'Host: evil.example:3012' …/api/campaign-connection` → `{"error":"Only this computer can do that."} [403]`
  - ☑ `http://192.168.1.6:3012/api/campaign-connection` (own LAN IP) → `[403]`
  - ☑ `PUT /api/campaign-connection {"url":"127.0.0.1:3019","password":"x","dryRun":true}` → `{"ok":false,"code":"refused","error":"127.0.0.1:3019 refused the connection: …"} [400]`; `$S` stayed empty (no `a-conn.json`)
  - ☑ `systemctl --user stop ond-cs-a` → inactive; `ls server/data` → `characters homebrew-inbox`
- **Verify 4:** `git status --short server/.env atlas-credentials.env` → nothing.

**Changed:**
- `server/localOnly.js` (new) — `isThisMachine(hostname, interfaces)`, `originAllowed(req)`, `isLoopbackPeer`, `isLocalHostHeader`, `requireLocal`; `vite --host` blind spot documented in the header comment.
- `server/campaignConnection.js` (new) — `createConnectionStore(file)` (generation, in-memory `rejected`, atomic writes), `describeFetchError`, `testConnection` (ping → whoami; thrown errors via `describeFetchError`), `createConnectionRouter({ connections, testConnection })`.
- `server/campaignProxy.js` (new) — `createCampaignProxy({ connections, uploadsDir, fetchImpl })`, exported `timeoutFor`, `inlineUpload` (moved from the old router), 16 MB cap, Content-Type allow-list, nosniff, `Location` check, local `bad-password` after a rejection, never sets `X-OND-Server-Id`.
- `server/server.js` — guard now calls `originAllowed` (unused `os` require removed); `require('./routes/campaigns')` and the `requireDb` campaign mount replaced by `/api/campaign-connection` (connection router) and `/api/campaigns` (proxy), both behind `requireLocal`; `/api` JSON 404 before the SPA catch-all.
- `server/campaignSheets.js` — `cleanAvatarUrl` drops `/uploads/` paths; `UPLOAD_PATH_RE` still exported.
- `server/campaignSheets.test.js` — `:75` now expects `''`; new test that `UPLOAD_PATH_RE` is exported and still matches.
- **Deleted:** `server/routes/campaigns.js`, `server/models/Campaign.js`, `server/models/CampaignSheet.js` (working tree only; nothing staged).
- New tests: `localOnly.test.js` (5), `campaignConnection.test.js` (5 + 8 subtests), `campaignProxy.test.js` (14).

**Notes:**
- Adopted testability addition: `createConnectionRouter` lives in `campaignConnection.js`, so the dryRun / clearRejected rules have unit tests (the inline-endpoint smoke item was still run as an extra check).
- `PUT /api/campaign-connection` also refuses an empty password up front (400 `no-password`, "Enter the password.") and a bad address (400 `bad-url`) before any test call.
- `connections.set()` bumps the generation and updates memory synchronously, then writes the file; that is what makes `markRejected(oldGen)` safe even while the write is still in flight.
- The proxy answers with `res.end(buffer)` (not `res.send`), so Express adds no ETag/304 handling of its own to forwarded replies.
- `testConnection` also maps a 429 `too-many-requests` from the request limiter and a 503 `not-ready`.

---

## Increment 6: Host control endpoints, auto-start, public IP
**Status:** done
**Started:** 21:09  **Finished:** 21:11

**What:** Loopback-only endpoints on :3001 to start, stop and inspect the campaign server, an on-demand
public-IP lookup, and auto-start on launch when enabled.

**Where** (refs verified 2026-11-29):
- `server/server.js` (new routes next to the connection endpoints; startup block `:326-354` — `startServer()`/`app.listen` at `:328`, Mongo branch `:339-354` — gets `host.maybeAutoStart()` after `startServer()` in both branches until Increment 9 removes the Mongo one)
- `server/campaignServer/host.js` (`maybeAutoStart`, already unit-tested in Increment 4)
- new `server/publicIp.js` + `server/publicIp.test.js`

**Details:** all behind `requireLocal`. `GET /api/campaign-host` → `{ ...host.status(), addresses: lanAddresses(), platform: process.platform, version: APP_VERSION }`;
`POST /api/campaign-host/start { port, password?, autoStart? }` → on success with a typed password,
**[R2] `connections.set({ url: 'http://127.0.0.1:<port>', password })`** (not `localhost`); errors → 400/409 `{ code, error }`;
`POST /api/campaign-host/stop` → status; `GET /api/campaign-host/public-ip` → `publicIp.lookup(fetchImpl)`: ipify JSON then icanhazip text, 5 s each, must parse as IPv4, else 502 with the plan's sentence.
Only called when the user presses the button. `maybeAutoStart()` failure logged as `Campaign server did not start: <reason>`; :3001 keeps running.

**Test spec**
- **File:** `server/publicIp.test.js` (node:test, fake fetch; never hits the network)
- **Asserts:**
  - First service returns `{ ip: '203.0.113.7' }` → `lookup` → `'203.0.113.7'`; the second service is not called.
  - First service throws → second returns text `'203.0.113.8\n'` → `'203.0.113.8'` (trimmed).
  - First returns 500 → falls back to the second.
  - First `{ ip: '<html>' }`, second `'not an ip'` → rejects/returns an error; the endpoint body would be `'Could not look up your public address. Search "what is my IP" in a browser instead.'` (assert the exported message constant or the error's message).
  - IPv6 text `'2001:db8::1'` from both → error (must be IPv4); `'999.1.1.1'` → error.
  - Each call is made with a 5 s timeout signal (assert the fake fetch received a `signal`).
- **Must fail before implementation because:** `server/publicIp.js` does not exist.

**Gates**
- ☑ **RED** — test written, run, observed failing (missing module / stub)
- ☑ **GREEN** — `node --test server/publicIp.test.js` passes; full suites + build pass; smoke checks below pass

**Verify:** smoke test as Increment 5 (**[R1] `--setenv=MONGODB_URI=`**, PORT=3012, scratch `OND_CAMPAIGN_DIR`/`OND_CAMPAIGN_CONNECTION_FILE`), `K=$(printf 'correct horse' | base64)`:
- ☑ `curl -s -X POST -H 'Content-Type: application/json' -d '{"port":3015,"password":"correct horse"}' localhost:3012/api/campaign-host/start` → `running: true`
- ☑ **[R2]** `$S/a-conn.json` parses with `url` exactly `http://127.0.0.1:3015` (`node -e "console.log(require('$S/a-conn.json').url)"`)
- ☑ **[R2]** the same start again → 409 `code: 'already-running'`
- ☑ `curl -s -i localhost:3015/api/campaign-server/ping` → `protocol: 1`, a `serverId`, and `X-OND-Server-Id` with the same value
- ☑ `curl -s localhost:3015/api/campaigns` → 401
- ☑ `curl -s -H "X-OND-Campaign-Key: $K" localhost:3015/api/campaigns` → `[]`
- ☑ `curl -s localhost:3012/api/campaigns` → `[]` (through the host's own proxy)
- ☑ `curl -s http://<LAN IP>:3012/api/campaign-host` → 403
- ☑ `GET localhost:3012/api/campaign-host` has `version`, `platform`, `addresses`, and no `hash`/`salt`
- ☑ stop → `curl -s localhost:3012/api/campaigns` → 502 `refused`
- ☑ start again with `"autoStart": true` (blank password), `systemctl --user restart ond-cs-a` → :3015 answers ping with no click, **same `serverId`** as before
- ☑ `public-ip` is **not** called in the automated smoke (it contacts an outside service)
- ☑ `systemctl --user stop ond-cs-a`; `ls server/data` unchanged; `git status --short server/.env atlas-credentials.env` empty

**Log:**
- **RED (1/2):** `node --test server/publicIp.test.js server/campaignHostRoutes.test.js` → `Cannot find module './publicIp.js'` / `'./campaignHostRoutes.js'`; `ℹ tests 2 ℹ pass 0 ℹ fail 2`.
- **RED (2/2, stubs):** `ℹ tests 14 ℹ pass 1 ℹ fail 13`. The one pass was "every call carries a timeout signal" — vacuous with a stub that makes no calls; tightened it (`f.calls.length === 2` first) and re-ran publicIp alone → `ℹ tests 6 ℹ pass 0 ℹ fail 6`.
- **GREEN:** the two files → `ℹ tests 14 ℹ pass 14 ℹ fail 0`. Full server suite → `ℹ tests 218 ℹ pass 218 ℹ fail 0`. Client → `Tests 432 passed (432)`. `npx vite build` → `✓ built in 1.68s`.
- **Smoke** (`ond-cs-a`, `--setenv=MONGODB_URI=`, PORT=3012, `S=<scratchpad>/cs-smoke6`; journal: `No MONGODB_URI set — starting server without database.`):
  - ☑ `POST /api/campaign-host/start {"port":3015,"password":"correct horse"}` → `{"running":true,"port":3015,"hasPassword":true,"autoStart":false,"error":""} [200]`
  - ☑ **[R2]** `node -e "console.log(require('$S/a-conn.json').url)"` → `http://127.0.0.1:3015`
  - ☑ **[R2]** same start again → `{"code":"already-running","error":"The campaign server is already running. Stop it first."} [409]`
  - ☑ `curl -s -i localhost:3015/api/campaign-server/ping` → `X-OND-Server-Id: adc0f794c510247d1422800fee4f90e7`, body `{"app":"ond-campaign-server","protocol":1,"version":"v1.11.4","serverId":"adc0f794c510247d1422800fee4f90e7"}`
  - ☑ `curl -s localhost:3015/api/campaigns` → `{"code":"no-password",…} [401]`
  - ☑ with `X-OND-Campaign-Key: $K` → `[] [200]`
  - ☑ `curl -s localhost:3012/api/campaigns` (host's own proxy) → `[] [200]`
  - ☑ `http://192.168.1.6:3012/api/campaign-host` → `{"error":"Only this computer can do that."} [403]`
  - ☑ `GET localhost:3012/api/campaign-host` → `{…,"addresses":[{"address":"192.168.1.6","iface":"enp7s0"},{"address":"100.104.168.47","iface":"tailscale0"}],"platform":"linux","version":"v1.11.4"}`; `grep -cE "hash|salt"` → `0`
  - ☑ stop → `curl -s localhost:3012/api/campaigns` → `{"code":"refused","error":"127.0.0.1:3015 refused the connection: …"} [502]`
  - ☑ start `{"port":3015,"password":"","autoStart":true}` → `autoStart: true`; `systemctl --user restart ond-cs-a` → journal `Campaign server started on port 3015`; ping → same `serverId` `adc0f794c510247d1422800fee4f90e7`
  - ☑ `public-ip` not called in the smoke (unit-tested with a fake fetch only)
  - ☑ `systemctl --user stop ond-cs-a` → inactive; `ls server/data` → `characters homebrew-inbox`; `git status --short server/.env atlas-credentials.env` → empty

**Changed:**
- `server/publicIp.js` (new) — `lookup(fetchImpl)`: ipify JSON then icanhazip text, 5 s each, IPv4 only; `PUBLIC_IP_ERROR`.
- `server/campaignHostRoutes.js` (new) — `createHostRouter({ host, connections, lookupPublicIp, lanAddresses, platform, version })`.
- `server/server.js` — `createCampaignHost({ version: APP_VERSION })`, `/api/campaign-host` behind `requireLocal`; `maybeAutoStart()` in the `app.listen` callback of `startServer()` (so it runs in both the Mongo and no-Mongo branches).
- Tests: `server/publicIp.test.js` (6), `server/campaignHostRoutes.test.js` (7 subtests).

**Notes:**
- Adopted Concern 3: the host-control routes are a router factory (`campaignHostRoutes.js`), so the **[R2]** `http://127.0.0.1:<port>` rule has a unit test, not only the smoke check.
- `version` is `APP_VERSION` as read from `client/src/version.js`, which includes the leading `v` (`v1.11.4`) — Increment 7's `serverVersionMismatch` must compare against the client's `VERSION` constant as-is.
- A blank password with `autoStart: true` updates the saved `autoStart` flag without touching the saved connection.

---

## Increment 7: Client connection helpers, server-id-guarded link clearing
**Status:** done
**Started:** 21:11  **Finished:** 21:14

**What:** Client wrappers for the new endpoints; a pure util for connection codes, banners, router steps,
version mismatch and the stale-link decision; `campaignRequest` passes `code` and `serverId` through; links
remember `campaignServerId`; the turn bar and share hook clear a stale link only on a matching authenticated
`campaign-not-found`; the open sheet drops the link from memory so it is not written back.

**Where** (refs verified 2026-11-29):
- `client/src/utils/campaignApi.js:12-26` (`campaignRequest`)
- new `client/src/utils/campaignServer.js` + `client/src/utils/campaignServer.test.js`
- `client/src/utils/campaign.js:146-169` (`setLocalCampaignLink`) + `client/src/utils/campaign.test.js:156-200` (existing suite, file is 229 lines)
- `client/src/hooks/useCharacterSync.js:135-150` (storage listener; early return at `:143`)
- `client/src/hooks/useCampaignShare.js:27`
- `client/src/components/CampaignTurnBar.jsx:15` (signature), `:10` header comment, `:36-40` failure branch
- `client/src/pages/CharacterSheet.jsx:3782` (`<CampaignTurnBar …>`; gated by `!readOnly` at `:3781`; share hook gated at `:349`)
- `client/src/pages/CampaignView.jsx:61-66` (refresh), `:85-110` (load), `:137`, `:161`

**Details:** as the plan's Increment 7: `campaignRequest` → `{ ok, status, data, error, code, serverId }` (status 0 → `own-server-down`);
`campaignHostApi`, `campaignConnectionApi` (incl. **[R1] `check` = PUT with `dryRun: true`**) over one `jsonRequest` with `json: boolean`;
`campaignServer.js`: **[R2] `CONNECTION_CODES` including `'too-many-requests'`**, `isConnectionProblem`, `connectionBanner(r, { hosting })`,
`forwardingSteps({ port, lanAddress, platform })` (**[R1] Windows firewall wording**), **[R1] `serverVersionMismatch(r, clientVersion)`** (200 non-JSON → true),
`shouldClearCampaignLink(char, r)`; `setLocalCampaignLink(…, serverId = '')`; `dropStaleCampaignLink(campaignId, { storage, target })`;
`useCharacterSync` storage handler copies `campaignServerId` and **[R2] returns `prev` only when both fields are equal**; a same-tab `ond-campaign-link-cleared` listener; both skipped when `isShared`;
`useCampaignShare` and `CampaignTurnBar` call `dropStaleCampaignLink` only when `shouldClearCampaignLink` is true; `CampaignView` keeps `serverIdRef` and passes it on link/relink.
- **Testability addition (recommended):** the two `setChar` updaters in `useCharacterSync.js` are real logic
  (the [R2] early-return fix lives there) but hooks get no tests. Put them in `campaign.js` as pure functions and
  call them from the hook:
  - `applyStoredCampaignLink(prev, stored)` → `prev` (same reference) when both `campaignId` and `campaignServerId` match, otherwise `prev` with both fields copied from `stored` (absent fields removed);
  - `withoutCampaignLink(prev, campaignId)` → `prev` without `campaignId`/`campaignServerId` when `prev.campaignId === campaignId`, else `prev`.

**Test spec**
- **Files:** `client/src/utils/campaignServer.test.js` (new), `client/src/utils/campaign.test.js` (extended) — Vitest.
- **Asserts — campaignServer.test.js:**
  - **[R2]** `CONNECTION_CODES.has('too-many-requests')` → `true`; `isConnectionProblem({ ok: false, status: 429, code: 'too-many-requests' })` → `true`.
  - `isConnectionProblem` → `true` for each of `not-connected`, `refused`, `timeout`, `bad-address`, `unreachable`, `bad-password`, `too-many-attempts`, `busy`, `bad-reply`, `not-ond`, `protocol`, `own-server-down`; `false` for `{ ok: false, status: 404, code: 'campaign-not-found', error: 'Campaign not found' }` and for `{ ok: true }`.
  - `connectionBanner({ code: 'refused' })` and `({ code: 'timeout' })` → `'Lost the connection to the campaign server — the host stopped it or went offline. Retrying…'`; `({ code: 'bad-password' })` → `'The host changed the campaign server password. Reconnect on the Campaigns page.'`; `({ code: 'busy' })` → `'The campaign server is busy. Retrying…'`; `({ code: 'refused' }, { hosting: true })` → `'Your campaign server is stopped. Start it on the Campaigns page.'`.
  - **[R1]** `forwardingSteps({ port: 3005, lanAddress: '192.168.1.20', platform: 'win32' })` → some step contains `'3005'` and `'192.168.1.20'`; some step contains `'Allow an app through Windows Firewall'` and `'Public'`; no step contains `firewall-cmd`. With `platform: 'linux'` → a step contains `'sudo firewall-cmd --add-port=3005/tcp --permanent && sudo firewall-cmd --reload'` and none mentions `Windows Firewall`. Both include a CGNAT step mentioning `'Tailscale'` and a hairpin step ("from outside your home").
  - **[R1] serverVersionMismatch** (`clientVersion '1.12.0'`): `{ status: 404, json: true, data: { error: 'Not found' } }` → `true`; `{ ok: true, status: 200, json: false, data: null }` → `true`; `{ ok: true, status: 200, json: true, data: {} }` → `true`; `data: { version: '1.11.4' }` → `true`; `data: { version: '1.12.0' }` → `false`; `{ ok: false, status: 0 }` → `false`.
  - **[R1] shouldClearCampaignLink** with `r = { status: 404, code: 'campaign-not-found', serverId: 'S1' }`: `char.campaignServerId 'S1'` → `true`; no `campaignServerId` (Atlas-era) → `true`; `'S2'` → `false`; same r with status `401`, `429`, `502`, `503`, `0` → each `false`; `{ status: 404, code: '', serverId: 'S1' }` → `false`; `code: 'bad-join-code'` → `false`; `serverId: ''` → `false`; `serverId` missing → `false`.
- **Asserts — campaign.test.js (additions; existing `:156-200` cases unchanged and still passing):**
  - `setLocalCampaignLink(st, 'camp1', 'a', undefined, 'S1')` → `ond-char-a` has `campaignId 'camp1'` and `campaignServerId 'S1'`.
  - Target already linked to `'camp1'` with no server id, called with `'S1'` → rewritten with `campaignServerId 'S1'` (rewritten when either differs).
  - Another character `b` linked to `camp1` with `campaignServerId 'S1'` → after linking `a`, `b` has neither field.
  - `setLocalCampaignLink(st, 'camp1', '')` on a character with both fields → neither field remains.
  - 4-argument form `setLocalCampaignLink(st, 'camp1', 'a')` → `campaignId 'camp1'`, `campaignServerId` key absent (`'campaignServerId' in c` → `false`).
  - Fallback-char path with `'S1'` → the written char has `campaignServerId 'S1'`.
  - `dropStaleCampaignLink('camp1', { storage: st, target: new EventTarget() })` → `ond-char-a` loses both fields; a listener on the target received one `ond-campaign-link-cleared` event with `detail.campaignId` `'camp1'`.
  - (with the recommended helpers) **[R2]** `applyStoredCampaignLink(prev, stored)`: `prev { campaignId: 'C', campaignServerId: 'S1' }`, `stored` same → returns `prev` (`toBe`); `stored { campaignId: 'C', campaignServerId: 'S2' }` → new object with `campaignServerId 'S2'` (this is the case today's `:143` early return gets wrong); `stored { campaignId: 'C' }` → `campaignServerId` removed; `stored {}` → both removed; `prev null` → `null`.
  - `withoutCampaignLink({ _id: 'a', campaignId: 'C', campaignServerId: 'S1', hp: 5 }, 'C')` → `{ _id: 'a', hp: 5 }`; with `'D'` → same reference returned.
- **Must fail before implementation because:** `campaignServer.js` does not exist (import fails); today's
  `setLocalCampaignLink` ignores a 5th argument (no `campaignServerId` written) and clears only `campaignId`;
  `dropStaleCampaignLink`, `applyStoredCampaignLink` and `withoutCampaignLink` are not exported.

**Gates**
- ☑ **RED** — tests written, run, observed failing for the reasons above
- ☑ **GREEN** — `cd client && npx vitest run src/utils/campaignServer.test.js src/utils/campaign.test.js` passes; full client + server suites + `npx vite build` pass

**Verify:**
- `rg -n "dropStaleCampaignLink|shouldClearCampaignLink" client/src --glob '!*.test.js'` → the definitions plus the calls in `useCampaignShare.js` and `CampaignTurnBar.jsx` only.
- `git diff client/src/pages/CharacterSheet.jsx` adds only the `campaignServerId={char.campaignServerId}` prop; `rg -n "localStorage|fetch\(" client/src/pages/CharacterSheet.jsx` shows no new lines.
- `rg -n "setChar\(prev" client/src/hooks/useCharacterSync.js` — the storage and link-cleared updaters call the new pure helpers (if adopted).
- `npx vite build` succeeds.

**Log:**
- **RED (1/2):** `npx vitest run src/utils/campaignServer.test.js src/utils/campaign.test.js` → `FAIL src/utils/campaignServer.test.js … Error: Cannot find module './campaignServer'`; in `campaign.test.js` 9 failed: `setLocalCampaignLink` ignored the 5th argument (`expected undefined to be 'S1'`), clearing left `campaignServerId` (`expected true to be false`), the fallback char lacked it, and `dropStaleCampaignLink` / `applyStoredCampaignLink` / `withoutCampaignLink` were not exported (`is not a function`). The "4-argument form writes no server id" case passed — it pins today's behaviour (regression guard), as intended.
- **RED (2/2, `campaignServer.js` stub):** `Test Files 2 failed (2)`, `Tests 20 failed | 28 passed (48)`.
- **GREEN:** the two files → `Test Files 2 passed (2)`, `Tests 48 passed (48)`. Full client → `Test Files 17 passed (17)`, `Tests 453 passed (453)`. Full server → `ℹ tests 218 ℹ pass 218 ℹ fail 0`. `npx vite build` → `✓ built in 1.70s`.
- **Verify:**
  - `rg -n "dropStaleCampaignLink|shouldClearCampaignLink" client/src --glob '!*.test.js'` → the definitions (`campaign.js:201`, `campaignServer.js:89`), the imports + calls in `useCampaignShare.js:30` and `CampaignTurnBar.jsx:42/46`, and two comment mentions (the hook comment in `useCharacterSync.js:136`, the prop doc in `CampaignTurnBar.jsx:15`). No other caller.
  - `git diff client/src/pages/CharacterSheet.jsx` → only `campaignServerId={char.campaignServerId}` added on the `<CampaignTurnBar>` line; no new `localStorage`/`fetch`.
  - `rg -n "setChar\(prev" client/src/hooks/useCharacterSync.js` → `:145 setChar(prev => applyStoredCampaignLink(prev, stored))`, `:150 setChar(prev => withoutCampaignLink(prev, campaignId))` (+ the two unrelated `updateChar`/`updateHp` updaters).
  - `npx vite build` ✓.

**Changed:**
- `client/src/utils/campaignServer.js` (new) — `CONNECTION_CODES` (incl. `too-many-requests` [R2]), `isConnectionProblem`, `connectionBanner(r, { hosting })`, `forwardingSteps({ port, lanAddress, platform })`, `serverVersionMismatch(r, clientVersion)`, `shouldClearCampaignLink(char, r)`.
- `client/src/utils/campaign.js` — `setLocalCampaignLink(…, serverId = '')`; new `withoutCampaignLink`, `applyStoredCampaignLink`, `dropStaleCampaignLink`.
- `client/src/utils/campaignApi.js` — internal `jsonRequest` → `{ ok, status, data, error, code, serverId, json }` (status 0 → `own-server-down`); `campaignRequest` over it; new `campaignHostApi`, `campaignConnectionApi` (`check` = PUT with `dryRun: true` [R1]).
- `client/src/hooks/useCharacterSync.js` — storage handler uses `applyStoredCampaignLink` (returns `prev` only when both fields match [R2]); new same-tab `ond-campaign-link-cleared` listener using `withoutCampaignLink`; both still skipped when `isShared`.
- `client/src/hooks/useCampaignShare.js` — `shouldClearCampaignLink` → `dropStaleCampaignLink` before the unchanged `dead` marking.
- `client/src/components/CampaignTurnBar.jsx` — `campaignServerId` prop (documented); matching campaign-not-found → `dropStaleCampaignLink` and stop polling; otherwise the 30 s back-off.
- `client/src/pages/CharacterSheet.jsx:3782` — passes `campaignServerId`.
- `client/src/pages/CampaignView.jsx` — `serverIdRef` set from successful load/refresh/action results; relink when the mark is missing **or** on another server id; link passes the id.
- Tests: `campaignServer.test.js` (11 new), `campaign.test.js` (+10).

**Notes:**
- Adopted testability addition: `applyStoredCampaignLink` / `withoutCampaignLink` in `campaign.js`, called by the hook.
- `serverVersionMismatch` applies the "missing/different version" rule only to 2xx answers; a 403 (e.g. the page opened from another LAN device, refused by `requireLocal`) is not a version mismatch. All spec cases hold.
- `forwardingSteps` also has a macOS line (`platform === 'darwin'`); any other platform gets the firewalld line.
- `applyStoredCampaignLink` never keeps a `campaignServerId` without a `campaignId`.
- No ESLint config exists in `client/` (ESLint 10 found no `eslint.config.*`), so undefined-identifier checks were done by reading every changed import; the build passes.

---

## Increment 8: Campaigns page host/join UI and connection-lost messages
**Status:** done
**Started:** 21:14  **Finished:** 21:18

**What:** The Campaigns page shows Host/Join panels when not connected or when the saved connection was
rejected, a connection bar otherwise, and the restart hint on a server/page version mismatch. CampaignView,
SharedSheet and the turn bar say what went wrong instead of mentioning MongoDB.

**Where** (refs verified 2026-11-29):
- new `client/src/components/CampaignServerPanel.jsx` (`HostPanel`, `JoinPanel`, `ConnectionBar`, all at module scope)
- `client/src/pages/Campaigns.jsx:22-35` (load; `fetch` at `:23`), `:41-69` (create; `fetch` at `:50`), `:71-100` (join; `fetch` at `:79`), `:102-116`
- `client/src/pages/CampaignView.jsx:61-82` (refresh), `:179-190` (503 hint at `:183-187`), `:252`
- `client/src/pages/SharedSheet.jsx:41-43` (database text at `:42`)
- `client/src/components/CampaignTurnBar.jsx:38` (comment)

**Details:** as the plan's Increment 8. `HostPanel` uses **`NumInput`** for the port; password `type="password"` with Show toggle;
autostart checkbox; status line with `port-in-use`/`port-denied` sentences verbatim; LAN list with iface names;
**Show public IP** only on click, shown via `formatHostAddress` logic in a select-on-focus read-only input; `forwardingSteps` list; reuse warning.
`JoinPanel`: **[R1] Test → `campaignConnectionApi.check` (dryRun)**, Connect → `connect`; server `error` shown verbatim; prefilled `url` when rejected.
`Campaigns.jsx`: switch the three direct fetches to `campaignRequest`; rejected → panels + "The host changed the password" line.
`CampaignView.jsx`: ≥ 2 consecutive connection-problem polls → `connectionBanner(r)`; first success clears; keep the `changeSeq` rule.
No `localStorage.setItem`/`fetch` added to `CharacterSheet.jsx`.
- **Testability addition (recommended):** the page's mode decision is real logic with a binding rule
  ("configured but `rejected` → panels, not the list"). Put it in `client/src/utils/campaignServer.js` as
  `campaignsPageView({ conn, hostStatus, version })` → `'restart' | 'panels' | 'list'` and have `Campaigns.jsx`
  switch on it. The poll-failure counter in CampaignView can likewise be a pure
  `nextFailureCount(prevCount, r)` (connection problem → `prev + 1`, success → `0`, other failures → `prev`).
  Both are optional; if not adopted, this increment falls back to `Test: n/a` with the UI check below.

**Test spec**
- **File:** `client/src/utils/campaignServer.test.js` (extended) — Vitest. Only if the recommended helpers are adopted.
- **Asserts:**
  - `campaignsPageView({ hostStatus: { ok: true, status: 200, json: false }, conn: …, version: '1.12.0' })` → `'restart'` (mismatch wins over everything).
  - `hostStatus` matching version, `conn.data { configured: false }` → `'panels'`.
  - `conn.data { configured: true, rejected: true }` → `'panels'`.
  - `conn.data { configured: true, rejected: false }` → `'list'`.
  - `hostStatus { ok: false, status: 0 }` (own server down) → not `'restart'` (assert `'panels'` or a dedicated `'own-server-down'` value — whichever the implementation defines, but not the restart hint).
  - `nextFailureCount(1, { ok: false, code: 'refused' })` → `2`; `nextFailureCount(3, { ok: true })` → `0`; `nextFailureCount(1, { ok: false, status: 404, code: 'campaign-not-found' })` → `1`.
- **Must fail before implementation because:** the helpers do not exist in `campaignServer.js` (import of an undefined export → `TypeError: … is not a function`).

**Gates**
- ☑ **RED** — helper tests written, run, observed failing (or, if helpers are not adopted, mark RED n/a and say why in the Log)
- ☑ **GREEN** — helper tests pass; full suites + `npx vite build` pass; greps clean; UI check passes

**Verify:**
- `cd client && npx vite build` succeeds.
- `rg -n "MongoDB|shared database|Settings → Database" client/src/pages/CampaignView.jsx client/src/pages/SharedSheet.jsx client/src/pages/Campaigns.jsx client/src/components/CampaignTurnBar.jsx` → nothing.
- `rg -n "fetch\('/api/campaigns" client/src` → nothing.
- `rg -n "^function (HostPanel|JoinPanel|ConnectionBar)|^export function (HostPanel|JoinPanel|ConnectionBar)" client/src/components/CampaignServerPanel.jsx` → all three at column 0 (critical bug #1).
- `rg -n "NumInput" client/src/components/CampaignServerPanel.jsx` → the port input uses it.
- `git diff --stat client/src/pages/CharacterSheet.jsx` → no change in this increment.
- UI check on an isolated instance (built `client/dist` served by the PORT=3012 unit, **started with `--setenv=MONGODB_URI=`** and scratch dirs; browser at `http://localhost:3012`, headless; stub `confirm`/`alert`):
  - ☑ Campaigns shows the two panels
  - ☑ **[R1]** Join → Test with `127.0.0.1:3019` shows the `refused` sentence and `<scratch>/a-conn.json` is **not** created
  - ☑ Start with port 3015 + `correct horse` → bar says "Hosting on port 3015"
  - ☑ the LAN address is listed with its interface name
  - ☑ New Campaign works (card with a join code)
  - ☑ Stop → opening the campaign shows the connection banner within ~6 s
  - ☑ stop the unit; `ls server/data` unchanged

**Log:**
- **RED:** helpers adopted. `npx vitest run src/utils/campaignServer.test.js` → 6 failed: `TypeError: campaignsPageView is not a function` (and `nextFailureCount`).
- **GREEN:** `campaignServer.test.js` → `Tests 17 passed (17)`. Full client → `Test Files 17 passed (17)`, `Tests 459 passed (459)`. Full server → `ℹ tests 218 ℹ pass 218 ℹ fail 0`. `npx vite build` → `✓ built in 1.71s`.
- **Greps:** `rg "MongoDB|shared database|Settings → Database"` over CampaignView/SharedSheet/Campaigns/CampaignTurnBar → nothing; `rg "fetch\('/api/campaigns" client/src` → nothing; `HostPanel` `:36`, `JoinPanel` `:173`, `ConnectionBar` `:221` all `export function` at column 0; `NumInput` imported (`:2`) and used for the port (`:85`); `git diff --stat client/src/pages/CharacterSheet.jsx` → still only Increment 7's one-line prop (nothing in this increment).
- **UI check** (built `client/dist`, `ond-cs-a` with `--setenv=MONGODB_URI=`, PORT=3012, `S=<scratchpad>/cs-ui8`, headless chrome-headless-shell via playwright-core):
  - ☑ Campaigns shows the two panels (`panels: host true join true`)
  - ☑ **[R1]** Join → Test `127.0.0.1:3019` → "127.0.0.1:3019 refused the connection: the host's campaign server is not running, or the port is forwarded to the wrong computer."; `a-conn.json exists after Test: false`
  - ☑ Start, port 3015 + `correct horse` → bar "Hosting on port 3015"
  - ☑ LAN list: `192.168.1.6:3005 (enp7s0)`, `100.104.168.47:3005 (tailscale0)`
  - ☑ New Campaign "Test" → card with `Join Code: 9GB194`
  - ☑ With the campaign open, Stop → banner after 6.3 s: "Your campaign server is stopped. Start it on the Campaigns page." (hosting variant); Start (blank password) → banner cleared 2.8 s later. Also: opening the campaign while stopped shows the same sentence + the `refused` detail and retries; it loaded by itself once the server was back.
  - ☑ `systemctl --user stop ond-cs-a`; `ls server/data` → `characters homebrew-inbox`
  - (The first script run timed out on my own selector — `text=Test` clicked the wrong element before navigation; a corrected run clicked the card's link and passed. Not an app fault.)

**Changed:**
- `client/src/components/CampaignServerPanel.jsx` (new) — `HostPanel` (NumInput port, password + Show, auto-start checkbox, status line with the server's `port-in-use`/`port-denied` text verbatim, LAN list with interface names, Show public IP on click only → select-on-focus read-only input, `forwardingSteps`, reuse warning), `JoinPanel` (Test = `check`/dryRun, Connect = `connect`, server error verbatim, address prefilled when rejected), `ConnectionBar` ("Hosting on port N" + Stop / "Connected to url" + Disconnect).
- `client/src/pages/Campaigns.jsx` — loads connection + host status, switches on `campaignsPageView` (restart / own-server-down / not-local / panels / list); rejected → panels + "The host changed the password…" line; the three direct `fetch('/api/campaigns…')` calls → `campaignRequest`; a connection-problem list error shows `r.error` + Change server + Retry; host's own stopped server shows `HostPanel` instead of the bar.
- `client/src/pages/CampaignView.jsx` — `nextFailureCount` + `connectionBanner` banner (≥ 2 failed polls, cleared by the first success; `hosting` from a one-off local check); load failure on a connection problem shows the banner text + the server's sentence + a Campaigns link and retries every 3 s; MongoDB 503 hint removed; `changeSeq` untouched.
- `client/src/pages/SharedSheet.jsx:42` — shows `r.error` (no database text).
- `client/src/components/CampaignTurnBar.jsx` — comment "No campaign server, or the campaign is gone".
- `client/src/utils/campaignServer.js` — `campaignsPageView`, `nextFailureCount`; `campaignServer.test.js` +6 tests.

**Notes:**
- Adopted both optional helpers. `campaignsPageView` has two extra states beyond the spec: `'own-server-down'` (the spec allowed it) and `'not-local'` (a 403 from `requireLocal`, i.e. the page opened from another LAN device), each with its own sentence instead of panels that could only fail.
- When the host's own connection (`http://127.0.0.1:<port>`) points at its stopped server, the list view shows `HostPanel` (so the host can Start, or set a new password) instead of `ConnectionBar`.

---

## Increment 9: Remove MongoDB everywhere else
**Status:** done
**Started:** 21:18  **Finished:** 21:31

**What:** Delete every remaining Mongo piece (server endpoints, routes, models, seeds, scripts, the
`mongoose` dependency, the Settings Database tab, the Database data source in Spells/Equipment), reword the
comments that still mention Mongo, then run the full E2E.

**Where** (refs verified 2026-11-29 against the pre-Increment-5 file; Increments 5–6 shift `server.js`, so locate blocks by content):
- `server/server.js`: mongoose `:3`, mongoConnect `:20`, `dbProblem`/`connectDatabase` `:28-43`, spells/equipment/homebrew requires `:16-18` + mounts `:121-122`, `:125`, `requireDb` `:112-116`, upload-data `:217-250`, `/api/config/database` POST `:255-309` and GET `:312-317`, startup branch `:339-354` → plain `startServer()` + `maybeAutoStart()`, `/api/health` `:127-136` → `{ status: 'ok', version: APP_VERSION }`
- **delete** `server/routes/spells.js`, `equipment.js`, `homebrew.js`; `server/models/Character.js`, `Equipment.js`, `Homebrew.js`, `Spell.js` and the then-empty `server/models/`; `server/mongoConnect.js`, `server/mongoConnect.test.js`; all 14 `server/seed-*.js`; `server/update-descriptions.js`; `server/build-local-json.js`
- **[R1] comment/test-name rewording:** `server/initiative.js:1`, `server/campaignSheets.js:2` and `:9`, `server/campaignSheets.test.js:32` (test name only), `server/routes/homebrewInbox.js:5`
- `server/package.json` + `server/package-lock.json`: `cd server && npm uninstall mongoose` (the one permitted package change; `dotenv`, `cors`, `multer`, `express` stay)
- `client/src/pages/Settings.jsx`: `:1` (`VERSION` import, only used at `:316`), `:269` comment, `:276-394`, tab entry `:445`, tab body `:872-1114`
- `client/src/pages/Spells.jsx`: `:72`, `:80-84`, `:86-133` DB branch (`:94-125`), `:136-141`, `:178-191`, `:243`, `:581-589`
- `client/src/pages/Equipment.jsx`: `:93`, DB branch `:103-122`, empty state `:332` → "No equipment matches these filters."
- `client/src/pages/CharacterSheet.jsx:382` (dead `useLocalData` state)
- launchers: no change (`node --test scripts/launchers.test.js` must still pass)

**Test spec:** **Test:** n/a — this increment only deletes code and rewords comments; there is no new
behaviour to assert, and a test written for "the code is gone" cannot go red in a meaningful way. The
reworded `campaignSheets.test.js:32` keeps its assertions. Verification is the grep gates, the full suites,
the build and the E2E.

**Gates**
- ☑ **GREEN** — all verify items below pass

**Verify:**
1. ☑ `rg -n -i "mongoose|mongodb|mongoConnect|requireDb|dbProblem|MONGODB_URI|upload-data|config/database" server client/src --glob '!node_modules'` → nothing.
2. ☑ `rg -n "useLocal|setUseLocal|useLocalData|ond-data-source|ond-db-uri|dbUri|dbStatus|setDbStatus|maskedUri|uploadToDb|uploadResult|chooseDataSource|dataSource|testServerConnection|saveServerSettings|showDbUri|api/spells|api/equipment|api/homebrew[^-]" client/src` → nothing.
3. ☑ `ls server/models server/routes/spells.js server/mongoConnect.js server/build-local-json.js server/seed-level1.js 2>&1` → every one missing.
4. ☑ `node --test server/*.test.js server/campaignServer/*.test.js scripts/*.test.js` passes.
5. ☑ `cd client && npx vitest run && npx vite build` passes.
6. ☑ `git status --short server/.env atlas-credentials.env` → nothing (untouched, still ignored).
7. ☑ **End-to-end** — plan § Verification → E2E, isolated ports, scratch `S=<scratchpad>/cs-e2e`. Both units started with `--setenv=MONGODB_URI=` (harmless now, kept for safety), scratch `OND_CAMPAIGN_DIR`, `OND_CAMPAIGN_CONNECTION_FILE`, `HOMEBREW_INBOX_DIR`. Headless browsers at `http://localhost:3012` (A, host) and `:3013` (B, player); `local-` characters only; `ond-player-name` `DM`/`Pip`; stub `confirm`/`alert`. If screenshots need a nested KWin, follow the user's global rules (`dbus-run-session`, stop only that instance).
   - ☑ A hosts on 3015 with `correct horse` → "Hosting on port 3015"; LAN address listed; **Show public IP** skipped in automation
   - ☑ A: New Campaign "Test" → card with join code
   - ☑ B: `127.0.0.1:3015` + `wrong pass` → Connect → "Wrong password."; `$S/b-conn.json` absent
   - ☑ B: `127.0.0.1:3019` → **Test** → `refused` message; `$S/b-conn.json` absent
   - ☑ B: `10.255.255.1:3015` → `timeout` message within ~10 s
   - ☑ B: `127.0.0.1:3015` + right password → connected; list shows "Test"
   - ☑ B joins + links → A's Players tab shows Pip's HP/AC within ~3 s; View Sheet read-only with portrait; B has no `ond-char-shared-…`/`ond-layout-shared-…` keys; **[R1]** B's character `campaignServerId` equals `$S/a-cs/config.json` `serverId`
   - ☑ A Start Encounter; B rolls Initiative → order updates on A; Next Turn from both at once advances once
   - ☑ B rolls 3× → A's Rolls tab shows 3 entries with portraits
   - ☑ **[R1]** B Short Rest + Hit Die → A's Rolls tab entry tagged `Short Rest`
   - ☑ A Stop → B's CampaignView shows "Lost the connection to the campaign server…" within ~6 s; A Start (blank password) → banner clears
   - ☑ **[R2]** A **Stop**, then Start with `new horse 22` (never start-while-running; that is 409 `already-running`) → B's next poll shows the "host changed the password" banner
   - ☑ **[R1] stale-password soak (60 s):** B keeps CampaignView + a sheet tab with the turn bar open; then `curl -s localhost:3012/api/campaigns` on A still answers; B → Campaigns shows Join with the address prefilled; B reconnects with `new horse 22` → connected, no 429, list loads
   - ☑ **[R1/R2] stale link:** B's character `campaignId` → `000000000000000000000000`, `campaignServerId` removed; open the sheet; within ≤ 10 s the stored character has neither field; **then change HP (saves via `updateHp`) and change another field (saves via `updateChar`)**, re-read `ond-char-<id>` → still neither field. Repeat with `campaignServerId: 'someotherserver'` → after 10 s and an HP change both fields remain
   - ☑ **Security (§5)** with `K=$(printf 'new horse 22' | base64)`, **[R2] against `127.0.0.1:3015`**: `/api/campaigns` no key → 401 `no-password`; `/api/characters` → 401 unauthenticated / 404 with key; `'127.0.0.1:3015/api/campaigns/..%2F..%2Fconfig'` with key → 404; `head -c 9000000 /dev/zero | curl -i -X PUT --data-binary @- 127.0.0.1:3015/api/campaigns/x/sheets` → 401 at once; `http://<LAN IP>:3012/api/campaign-host` → 403; `-H 'Origin: http://evil.example' localhost:3012/api/campaigns` → 403; `$S/a-cs/config.json` has `hash`/`salt`/`serverId` and neither password
   - ☑ **[R2] rate-limit (run last):** the same wrong key 20× → all 401, never 429; then new distinct wrong keys one at a time **until one answers 429 with `Retry-After`, which must happen within 5 distinct keys**; afterwards wait out the 1-minute block before anything else uses 127.0.0.1
   - ☑ Cleanup: `systemctl --user stop ond-e2e-a ond-e2e-b`; `git status` shows no changes under `server/data/`; `ls server/data` → no `campaign-server/`, no `campaign-connection.json`

**Log:**
- **Test: n/a** (deletion + rewording). GREEN = the verify items:
  1. ☑ `rg -n -i "mongoose|mongodb|mongoConnect|requireDb|dbProblem|MONGODB_URI|upload-data|config/database" server client/src --glob '!node_modules'` → nothing (first run found two hits in this run's own new files — a "MongoDB router" comment in `campaignServer/routes.js:4` and `/api/config/database` as a sample unknown path in `campaignServer/app.test.js:86`; reworded / switched to `/api/check-update`).
  2. ☑ `rg -n "useLocal|setUseLocal|useLocalData|ond-data-source|ond-db-uri|dbUri|dbStatus|setDbStatus|maskedUri|uploadToDb|uploadResult|chooseDataSource|dataSource|testServerConnection|saveServerSettings|showDbUri|api/spells|api/equipment|api/homebrew[^-]" client/src` → nothing.
  3. ☑ `ls server/models server/routes/spells.js server/mongoConnect.js server/build-local-json.js server/seed-level1.js` → "No such file or directory" for all five.
  4. ☑ `node --test server/*.test.js server/campaignServer/*.test.js scripts/*.test.js` → `ℹ tests 203 ℹ pass 203 ℹ fail 0` (218 before − the 15 tests of the deleted `mongoConnect.test.js`).
  5. ☑ `cd client && npx vitest run` → `Test Files 17 passed (17)`, `Tests 459 passed (459)`; `npx vite build` → `✓ built in 1.67s`.
  6. ☑ `git status --short server/.env atlas-credentials.env` → nothing.
  7. ☑ **E2E** (`S=<scratchpad>/cs-e2e`; units `ond-e2e-a` :3012 / `ond-e2e-b` :3013 with `--setenv=MONGODB_URI=`, scratch `OND_CAMPAIGN_DIR`, `OND_CAMPAIGN_CONNECTION_FILE`, `HOMEBREW_INBOX_DIR`; headless chrome-headless-shell via playwright-core, one persistent profile per player; `local-` characters only; stubbed dialogs). Script output, verbatim lines:
     - ☑ `OK A: LAN address listed with interface: 192.168.1.6:3005 (enp7s0)100.104.168.47:3005 (tailscale0)` / `OK A: "Hosting on port 3015"` (Show public IP not pressed)
     - ☑ `OK A: campaign card with join code 5IZ7TE`
     - ☑ `OK B: wrong password → "Wrong password.", b-conn.json absent`
     - ☑ `OK B: 127.0.0.1:3019 Test → "127.0.0.1:3019 refused the connection: …", absent`
     - ☑ `OK B: 10.255.255.1:3015 → "No answer from 10.255.255.1:3015. The port is probably not forwarded on the host's router, a firewall blocks it, or the host is offline." after 8.3 s`
     - ☑ `OK B: connected, list shows "Test", b-conn.json saved`
     - ☑ `OK A: Players tab shows Pip with HP 10/20 (0.1 s)`, `AC 14`; `OK A: View Sheet opens with the portrait loaded (<img> through A's proxy)`; `OK A: no shared-sheet keys in localStorage ()`; `OK B: View Sheet with portrait; no ond-char-shared-/ond-layout-shared- keys ()`; **[R1]** `OK B: char campaignServerId f04338bf… === config serverId f04338bf…`
     - ☑ `OK A: order updated with Pip's initiative 5 (5.1 s)`; `OK Next Turn from A and B at once advanced exactly one step (2049 → 3e43, round 1→1)` (a Goblin was added first so the step is visible; with a single combatant both presses legitimately match `{ from }`)
     - ☑ `OK B rolled 3× → 3 new roll-log entries`; `OK A: Rolls tab shows the entries with Pip's portrait (4 portrait images)`
     - ☑ **[R1]** `OK B Short Rest + Hit Die → A's Rolls tab entry tagged "Short Rest" (Short Rest Hit Die)`
     - ☑ `OK B: "Lost the connection to the campaign server — the host stopped it or went offline. Retrying…" 5.5 s after Stop`; `OK B: banner cleared 3.0 s after Start with a blank password`
     - ☑ **[R2]** Stop, then Start with `new horse 22`: `OK A: own connection updated to the new password on 127.0.0.1:3015`; `OK B: "The host changed the campaign server password. Reconnect on the Campaigns page." after 5.8 s`
     - ☑ **[R1] soak (60 s, B's CampaignView + sheet with turn bar open):** `OK A: curl localhost:3012/api/campaigns still answers: [{"_id":…,"name":"Test",…`; `OK the old password straight at the host after the soak: {"code":"bad-password","error":"Wrong password."} [401] (401, not 429)`; `OK B: Campaigns shows Join with the address prefilled ("127.0.0.1:3015") and the changed-password line`; `OK B: reconnected with "new horse 22" — no 429, the list loads`
     - ☑ **[R1/R2] stale link:** `OK B: Atlas-era link (no campaignServerId) cleared 0.0 s after opening the sheet` (the turn bar's first poll); `OK B: HP change saved (updateHp, 10→9) and the link stays gone`; `OK B: Long Rest saved (updateChar) and the link stays gone`; `OK B: a link from another campaign server (someotherserver) survives 10 s and an HP change`
     - ☑ **Security (§5), `K=$(printf 'new horse 22' | base64)`, against 127.0.0.1:3015:** no key → `{"code":"no-password",…} [401]`; `/api/characters` → `[401]` without key, `{"error":"Not found"} [404]` with it; `'/api/campaigns/..%2F..%2Fconfig'` with key → `{"error":"Campaign not found","code":"campaign-not-found"} [404]`; 9 MB PUT without key → `[401] in 0.001088s`; `http://192.168.1.6:3012/api/campaign-host` → `[403]`; `-H 'Origin: http://evil.example' localhost:3012/api/campaigns` → `{"error":"Only this computer can do that."} [403]`; `config.json` keys `serverId,port,autoStart,password` (password: `algo,salt,hash,N,r,p`), contains neither `correct horse` nor `new horse 22`.
     - ☑ **[R2] rate limit (last, browsers closed):** same wrong key ×20 → twenty `401`, no 429; distinct keys 1–4 → `401 bad-password`; distinct key 5 → `429 Retry-After: 60 {"code":"too-many-attempts",…,"retryAfter":60}` (within 5 keys).
     - ☑ Cleanup: `systemctl --user stop ond-e2e-a ond-e2e-b` → inactive; `ls server/data` → `characters homebrew-inbox`; `git status --short server/data server/.env atlas-credentials.env` → nothing; no headless browser left running.

**Changed:**
- `server/server.js` — removed mongoose, mongoConnect, `dbProblem`/`connectDatabase`, `requireDb`, the spells/equipment/homebrew routers, `POST /api/config/upload-data`, `POST`/`GET /api/config/database`; `/api/health` → `{ status: 'ok', version }`; startup is a plain `app.listen` + `maybeAutoStart()`.
- **Deleted:** `server/routes/{spells,equipment,homebrew}.js`, `server/models/{Character,Equipment,Homebrew,Spell}.js` (+ the now-empty `server/models/`), `server/mongoConnect.js`, `server/mongoConnect.test.js`, all 14 `server/seed-*.js`, `server/update-descriptions.js`, `server/build-local-json.js` (working tree only, nothing staged).
- Comment/test-name rewording: `server/initiative.js:1`, `server/campaignSheets.js:2` + `:8-10`, `server/campaignSheets.test.js:32`, `server/routes/homebrewInbox.js:5`; also `client/src/hooks/useCharacterSync.js:260` ("without the database" → "without a campaign server connection").
- `server/package.json` / `server/package-lock.json` — `npm uninstall mongoose --no-audit --no-fund` ("removed 20 packages"; `node_modules/.ond-platform` still `linux-x64`).
- `client/src/pages/Settings.jsx` — `VERSION`/`useEffect` imports, all db state + `testServerConnection`/`saveServerSettings`/`uploadToDb`/`chooseDataSource`, the Database tab entry and body removed; tab comment fixed.
- `client/src/pages/Spells.jsx` — `useLocal`, the DB fetch/POST branches, `requestIdRef`/`controllerRef` + the unmount effect, `useRef` import and `SpellForm`'s `useLocal` prop removed (local text kept).
- `client/src/pages/Equipment.jsx` — `useLocal` + DB branch removed; empty state "No equipment matches these filters."
- `client/src/pages/CharacterSheet.jsx` — dead `useLocalData` state removed.

**Notes:**
- E2E harness scripts (not part of the repo): `<scratchpad>/e2e-lib.js`, `e2e-1.js`, `e2e-2.js`, `e2e-reset.sh`. Several early runs failed on my own selectors/checks (the own player card says "Open My Sheet", the DM tracker shows initiatives in inputs, clicking a die while one is still rolling is ignored); each was fixed in the script, then the whole E2E was re-run from a fresh scratch dir.
- In two of the aborted runs (killed with `process.exit` mid-run) B's stored character had lost its link afterwards. An instrumented run (wrapping `Storage.prototype.setItem` to log any write of `ond-char-local-1-pip` without `campaignId`) showed **no** app-side unlink writes during normal use, and after a graceful close the link was intact. The likely cause is the killed browser dropping uncommitted localStorage writes. Not an app defect as far as I can tell, but noted.
- `/api/health` now has only `status` and `version`; `Home.jsx` only checks that it answers.

---

## Increment 10: Docs, README and changelog (CLAUDE.md change proposed, not applied)
**Status:** done
**Started:** 21:31  **Finished:** 21:36

**What:** Bring every doc in line with the new design and add the release notes under
`## vX.X.X — Unreleased`. **No version bump** (v1.12.0 happens at push time). **The executor does not edit
`CLAUDE.md` [R1]**: it records the proposed `CLAUDE.md:30` wording in its handback so the orchestrator can ask
the user.

**Where** (refs verified 2026-11-29):
- `CHANGELOG.md:29` (empty Unreleased block)
- `Docs/architecture.md`, `Docs/server.md`, `Docs/known-patterns-and-gotchas.md` (sections at `:5`, `:205`, `:249`, `:328`, `:385`, `:395`, `:398`, `:407-415`, `:443`, `:453`, `:464-473` incl. `:470`, `:475-486`, `:584`), `Docs/client-pages.md`, `Docs/client-components.md`, `Docs/client-context-hooks-utils.md`
- `README.md:11`, `:18-19`, `:66-76`, `:91`
- `Docs/start-bat.md`: no change
- `CLAUDE.md:30`: **not edited** (proposal only)
- the plan's **Status** → Done (v1.12.0) only after release (not in this run)

**Test spec:** **Test:** n/a — documentation.

**Gates**
- ☑ **GREEN** — CHANGELOG entry present under `## vX.X.X — Unreleased` with Added/Changed/Removed per the plan's "Docs & changelog"; every named Docs/ file and README updated; `CLAUDE.md` untouched; proposed wording recorded

**Verify:**
- ☑ `rg -n -i "mongo|atlas|mongoose|seed-|build-local-json|ond-data-source|ond-db-uri|Database tab" Docs/architecture.md Docs/server.md Docs/client-pages.md Docs/client-components.md Docs/client-context-hooks-utils.md README.md` → only intentional historical mentions, each saying "removed in v1.12.0".
- ☑ `git diff --name-only` does not list `CLAUDE.md`; `client/src/version.js` unchanged.
- ☑ `Docs/known-patterns-and-gotchas.md` has the three new/replaced sections ("Campaigns: one host runs the campaign server; every player's own server proxies to it", "A campaign-server connection problem must always come with a reason", "The campaign server is exposed to the internet"), the loopback/DNS-rebinding + `vite --host` note under "Server: ids from the URL…", the 8 MB / 16 MB lines under "Express JSON Limit", and no `ond-data-source`/`ond-db-uri` keys.
- ☑ `Docs/server.md` notes that the host's `campaign-connection.json` holds the password in plain text next to the hashed `config.json` [R1 note], and keeps the "Character shape" block from the deleted `Character.js`.
- ☑ CHANGELOG Removed entry says spells/items added in Database mode are gone and a `MONGODB_URI` line in `server/.env` is ignored.
- ☑ Handback includes the proposed `CLAUDE.md:30` text verbatim from the plan.

**Log:**
- **Test: n/a** (documentation). GREEN = the verify items:
  - ☑ `rg -n -i "mongo|atlas|mongoose|seed-|build-local-json|ond-data-source|ond-db-uri|Database tab" Docs/architecture.md Docs/server.md Docs/client-pages.md Docs/client-components.md Docs/client-context-hooks-utils.md README.md` → only historical mentions, each saying "removed in v1.12.0": `architecture.md:5, :50, :74`, `server.md:4-5, :221`, `client-pages.md:192`, `client-context-hooks-utils.md:62`, `README.md:18, :83`. (Two first-pass hits without that wording — "Atlas-era link" in the hooks doc and "(no more MongoDB hint)" in client-pages — were reworded.)
  - ☑ `git diff --name-only` lists neither `CLAUDE.md` nor `client/src/version.js` (still `v1.11.4`).
  - ☑ `Docs/known-patterns-and-gotchas.md`: new sections "Campaigns: one host runs the campaign server; every player's own server proxies to it" (replaces the old every-player/database section), "A campaign-server connection problem must always come with a reason" (replaces the `querySrv` section, keeps the page/server-update bullet via `/api/campaign-host`'s `version` + the 200 `index.html` note), "The campaign server is exposed to the internet"; loopback + DNS-rebinding + `vite --host` paragraph under "Server: ids from the URL…"; 8 MB / 16 MB lines under "Express JSON Limit"; `ond-data-source` / `ond-db-uri` removed from the localStorage keys; Critical #6 and "Seed scripts…" reduced to historical lines; weapon-damage reason and cantrip-scaling `'cantrip'` sentence updated; the RegExp section's server/database-mode sentences dropped; Campaign-sharing bullets updated (`/uploads/` inlined by the uploader's own proxy, JSON-text reason, link fields).
  - ☑ `Docs/server.md`: rewritten — server.js routes/guards, `/api/campaign-connection*` (incl. `dryRun`, `rejected`), `/api/campaign-host*`, `/api/health` shape, the `/api` JSON 404; sections for `campaignServer/model.js`, `store.js`, `auth.js`, `rateLimit.js`, `app.js`, `host.js`, `routes.js` (endpoint tables moved from the old campaigns section, `code` values, no `mutateCampaign`/VersionError/E11000, `POST /:id/sessions` kept without a client caller), `campaignProxy.js` (codes table, rejected flag, limits), `campaignConnection.js` (**the host's own connection file holds its password in plain text next to the hashed `config.json`** [R1 note]), `campaignHostRoutes.js`, `localOnly.js`, `netInfo.js`, `publicIp.js`; `campaignSheets.js` (`cleanAvatarUrl` no longer keeps `/uploads/`); the **"Character shape"** block kept from the deleted `Character.js` (with `campaignId`/`campaignServerId`); Mongo/models/seed/`build-local-json` sections deleted.
  - ☑ `CHANGELOG.md` `## vX.X.X — Unreleased`: `### Added` (host/join, connection messages, auto-start), `### Changed` (no MongoDB, everyone needs this version, old links cleared), `### Removed` (Database tab + Database data source — "Spells or items that were added while the Database source was selected … are gone"; seed scripts, `build-local-json.js`, `update-descriptions.js`, `mongoose` — "A `MONGODB_URI` line left in `server/.env` is ignored and can be deleted").
  - ☑ Proposed `CLAUDE.md:30` wording recorded in the handback (verbatim from the plan); `CLAUDE.md` not edited.
- Final suites after the docs: server `ℹ tests 203 ℹ pass 203 ℹ fail 0 ℹ cancelled 0`; client `Test Files 17 passed (17)`, `Tests 459 passed (459)`; `npx vite build` → `✓ built in 1.79s`; `ls server/data` → `characters homebrew-inbox`; `git status --short server/.env atlas-credentials.env` → nothing.

**Changed:** `CHANGELOG.md`, `Docs/architecture.md`, `Docs/server.md`, `Docs/known-patterns-and-gotchas.md`, `Docs/client-pages.md`, `Docs/client-components.md` (new `CampaignServerPanel.jsx` section, `CampaignTurnBar` prop + stale-link clear), `Docs/client-context-hooks-utils.md` (`campaignApi.js` fields + `campaignHostApi`/`campaignConnectionApi`, new `campaignServer.js` section, `campaign.js` link helpers, `useCharacterSync` listeners, `useCampaignShare` stale-link clear), `README.md` (`:11` features line, stack, "Offline-First" + new "Campaigns: host or join a campaign server" section, structure, server.md description). `Docs/start-bat.md`: no change (launchers untouched).

**Notes:**
- The plan's **Status** line (→ Done (v1.12.0)) is left for after the release, as the increment says.
- The user's auto-memory note `e2e-testing-isolated-port.md` still describes campaign E2E with a throwaway podman MongoDB; that recipe no longer applies (this run's E2E used two app servers + scratch `OND_CAMPAIGN_DIR`/`OND_CAMPAIGN_CONNECTION_FILE`). Not edited here — flagged for the orchestrator.

---

## Concerns

1. **Two runners, one header.** Most specs are server tests on `node --test`, not Vitest. The standard
   `cd client && npm test` covers only Increments 7–8. Every GREEN gate needs the server command too
   (`node --test server/*.test.js server/campaignServer/*.test.js scripts/*.test.js`). Until Increment 1 creates
   `server/campaignServer/`, that glob matches nothing; run it from Increment 1 onward.
2. **Small testability additions, beyond the plan's wording but inside the files it already lists.** None of
   them re-slices the plan, but the executor should know they are recommendations, not plan text:
   - Inc 1: `createCampaignStore(dir, { fs })`. The plan's avatar-ordering test needs an injected fs and gives
     it no injection point.
   - Inc 4: export the listen-error mapping, because `EACCES`/`port-denied` cannot be provoked portably.
   - Inc 5: `createConnectionRouter(...)` in `campaignConnection.js`, so the binding `dryRun` / `clearRejected`
     behaviour gets unit tests rather than only a curl.
   - Inc 7: pure `applyStoredCampaignLink` / `withoutCampaignLink` in `campaign.js`. This is the only way to give
     the [R2] early-return fix a red/green test without a hook test.
   - Inc 8: `campaignsPageView` / `nextFailureCount` in `campaignServer.js`.
3. **[R2] host connection URL has no unit test.** The `127.0.0.1` rule lives in `server.js` endpoint code, so it
   is checked only by the Increment 6 smoke check that reads the connection file. If the executor wants a real
   test, factor the host-control routes the same way as the connection router. That would be a new export, so it
   is the executor's call.
4. **Increment 9 is large and mixes deletion with the full E2E.** That matches the plan, so it is not re-sliced.
   But a failing E2E step will be found only at the very end, after all the deletions. If the executor wants an
   earlier signal, it can run the campaign E2E steps (everything but the Mongo-removal greps) at the end of
   Increment 8. This is allowed because those steps already use `--setenv=MONGODB_URI=`.
5. **Rate-limit E2E blocks 127.0.0.1 for a minute or more.** In the E2E every client, including the host's own
   proxy, is 127.0.0.1. Keep that step last, as Increment 9 orders it.
6. **No blockers to starting execution.** The one open item that needs the user is the `CLAUDE.md:30` rewrite.
   It blocks only the final doc step, and the executor must not apply it. Every `file:line` reference in the plan
   was checked against today's tree and still resolves (2026-11-29).
