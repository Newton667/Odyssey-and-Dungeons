# Local Campaign Server (replace MongoDB with a host-run, password-protected server)

**Status:** Draft
**Created:** 2026-11-29
**Scope:** The host (usually the DM) runs the campaign server on their own machine and forwards a router port by hand. Friends connect with the host's address and a password. Campaign data lives in JSON files on the host. MongoDB is removed completely: the Settings Database tab, the "Database" data source for equipment and spells, the Mongo models, routes, seed scripts, `mongoConnect.js` and the `mongoose` dependency. **Out of scope:** UPnP or automatic port forwarding, TLS/HTTPS, moving data over from Atlas (we start fresh), live push (polling stays), the unused `/api/upload` + `multer` on :3001, and the version bump (the release will be v1.12.0, done at push time).

## Revision 2 (second plan review: APPROVED WITH FIXES, applied by the orchestrator)

- The host's own connection is `http://127.0.0.1:<port>` (Increment 6), so the Risks/E2E "127.0.0.1" statements hold; security curls use `127.0.0.1:3015`.
- E2E rate-limit step: "until 429, within 5 distinct keys" instead of "the 6th".
- E2E stale-link step edits HP and another field after the clear, so the `ond-campaign-link-cleared` listener is actually exercised.
- `storage` handler early return compares both `campaignId` and `campaignServerId`.
- `host.start()` while already running → 409 `{ code: 'already-running' }`; the E2E stops before restarting with a new password.
- The request limiter's 429 body is `{ code: 'too-many-requests', error: 'Too many requests from your address. Wait a minute.' }`, and `too-many-requests` is in `CONNECTION_CODES`. A cached-password success also calls `limiter.reset(client)`.

## Revision 1 (plan review)

A plan review returned NEEDS REVISION. Changes made (2026-11-29):
- **Stale-password lockout (HIGH 1).** Increment 2: the authenticator remembers a small, bounded per-IP set of recently failed password digests. Sending the same wrong password again answers 401 `bad-password` at once, with no scrypt and no failure counted; only *distinct* wrong passwords count. Identical attempts that arrive together share one scrypt. Increment 5: after an upstream 401 `bad-password` the :3001 proxy marks the saved connection rejected in memory and answers further proxied requests itself until new credentials are saved. New unit tests and an E2E step cover this.
- **Clearing stale links (HIGH 2).** Open question #7 now has an implementation. Increment 4: a random `serverId` kept in the host's `config.json`, returned from `/ping` and sent as `X-OND-Server-Id` on every campaign-server response. Increment 3: a missing campaign answers 404 `{ code: 'campaign-not-found' }`. Increment 5: the proxy passes the header through and never invents it. Increment 7: links store `campaignServerId`; a new pure `shouldClearCampaignLink`; the turn bar and `useCampaignShare` clear a link only on a matching, authenticated `campaign-not-found`. The Risks line that forbade auto-clearing is gone. One addition beyond the review: `useCharacterSync` also drops the link from the open sheet's memory, so the sheet's next save cannot write the link back.
- **Lock re-entrancy.** Increment 1: `exclusive(async (tx) => …)` hands the callback a `tx` with unlocked variants. Public methods are `exclusive(tx => tx.x(...))`. Calling a public method inside `exclusive` throws instead of deadlocking. Increment 3: leave/unlink run `mutate` + `deleteSheets` in one `exclusive`.
- **Roll `tag`** is a trimmed string ≤ 20 characters (default `''`), not a whitelist. The sheet sends `'Short Rest'` (`CharacterSheet.jsx:699`) and `'Level Up'` (`:790`).
- **Non-Latin-1 passwords:** the key header carries `base64(utf8(password))`, which the host decodes. Tested with `пароль-ok-1`.
- **`serverVersionMismatch`** also catches a 200 non-JSON body: an old server's SPA catch-all (`server.js:319-324`). The new `server.js` answers unknown `/api/*` with a JSON 404 before that catch-all.
- **Smoke tests before Increment 9** pass `--setenv=MONGODB_URI=` so they can never reach the real Atlas through `server/.env`.
- **Windows firewall and reserved-port texts** reworded.
- **Smaller fixes:**
  - grep-gate comment edits listed in Increment 9;
  - the 9 MB no-key test uses `http.request`;
  - `testConnection` maps errors through `describeFetchError`;
  - Join's **Test** uses `dryRun`;
  - the avatar file is written before the sheet record;
  - proxy header, size and redirect limits;
  - IPv6 rate-limit keys use the /64;
  - a bounded scrypt queue (503 `busy`);
  - `load()` removes leftover tmp files;
  - `POST /:id/sessions` is kept and tested;
  - notes on the Increment 5–8 gap, `atlas-credentials.env`, `vite --host` and the host's plain-text connection file;
  - the `CLAUDE.md` rewrite now needs the user's confirmation, and the executor does not edit `CLAUDE.md`.

## Goal

Campaigns stop depending on MongoDB Atlas, which friends kept failing to reach (the SRV lookup, then Atlas's IP allow-list; see gotcha "`querySrv ECONNREFUSED` is the player's DNS"). One person presses **Start Campaign Server** on the Campaigns page and picks a port and a password. The app shows the port, the host's LAN address(es), the public IP (only when they press a button) and short router instructions. Friends enter the host's address and the password, then use campaigns exactly as today: join codes, shared read-only sheets, the initiative tracker and the roll log. Every connection failure says *why* it failed (wrong password, port not forwarded or host offline, wrong address, host stopped mid-session).

## Current state

**Deployment today.** Every player runs their own Express server (:3001) and Vite client. All servers write to one shared MongoDB (`Docs/architecture.md:77-86`; gotcha "Campaigns: every player has their own server — the database is the only shared thing", `known-patterns-and-gotchas.md:475-486`).

**Server.**
- `server/server.js:3` requires mongoose. `:20` requires `mongoConnect`. `:28-43` hold `dbProblem` and `connectDatabase`. `:114-116` is `requireDb`. `:119-125` mount the routes (`/api/campaigns`, `/api/spells`, `/api/equipment`, `/api/homebrew` behind `requireDb`). `:127-136` is `/api/health` with the db fields. `:218-250` is `POST /api/config/upload-data`. `:255-309` is `POST /api/config/database` (writes `server/.env`). `:312-317` is `GET /api/config/database`. `:319-324` is the SPA catch-all: `app.get('*')` sends `index.html` whenever `client/dist` exists, **including for unknown `/api/*` paths**, so an old server answers 200 HTML to any new endpoint. `:339-354` is the startup `MONGODB_URI` branch. `:1` is `require('dotenv').config()`.
- The cross-site guard is at `server/server.js:63-78`: state-changing `/api` requests must come from the same host or this machine. `isThisMachine` (`:64-69`) is what we reuse. `cors()` is open (`:48`) and the server listens on every interface (`:328`, `app.listen(PORT)` with no host).
- `express.json({ limit: '10mb' })` is at `:80`. The `/uploads` static folder and `POST /api/upload` are at `:88-110`. **No client code calls `/api/upload` any more** (verified with `rg "api/upload" client/src`: no hits; portraits are FileReader data URLs, `CharacterEdit.jsx:2245`). `server/uploads/` is empty on this machine.
- `server/routes/campaigns.js` (582 lines) is the whole campaign API. It uses:
  - Mongo-specific id checks at `:12-23` (`mongoose.isValidObjectId`).
  - `mutateCampaign` with `increment()` and a VersionError retry at `:40-56`.
  - Mongoose array helpers: `combatants.pull` at `:78` and `:537`, `combatants.id` at `:524` and `:534`.
  - `inlineUpload`, which reads a `/uploads/` file from *the machine handling the request* (`:83-95`).
  - An atomic `$push`/`$slice: -200` roll append at `:251-265`.
  - The E11000 retry on the sheet upsert at `:374-383`.
  - The sheet PUT race re-check at `:385-413`.
  - `new Campaign(req.body)` with schema filtering at `:119-127`.
  - The `/:id/live` endpoint at `:295-313`.
  - `POST /:id/sessions` at `:143`. **No client code calls it** (verified: `rg sessions client/src` shows only the Sessions tab *reading* `campaign.sessions`, `CampaignView.jsx:327-333`, and the count on `Campaigns.jsx:183`).
  - The "Campaign not found" 404s (`:13`, `:44`, `:111`, … `:325`, `:349`). Join's 404 is "Campaign not found. Check your join code." (`:176`). Separate 404s exist for "Player not found in campaign" (`:216`, `:239`), "Shared sheet not found" (`:17`, `:425`) and "Combatant not found" (`:21`).
- Mongoose also stamped an `_id` on every sub-document automatically (players, rollLog, sessions, combatants: `server/models/Campaign.js:3-60`), and generated `joinCode` in a pre-save hook (`:67-73`). `CampaignSheet` has a unique `(campaignId, playerName)` index (`server/models/CampaignSheet.js:38`).
- Pure modules we keep: `server/initiative.js` (tests in `initiative.test.js`) and `server/campaignSheets.js` (tests in `campaignSheets.test.js`). `cleanAvatarUrl` keeps `/uploads/` paths (`campaignSheets.js:45-49`, tested at `campaignSheets.test.js:75`). `DATA_IMAGE_RE` (`campaignSheets.js:17`) allows png/jpeg/jpg/gif/webp only, so `parseAvatar` (`:90-98`) only ever serves those four image types. `playerCombatants` returns objects **without** `_id` (`initiative.js:84-92`). Mongoose used to add them. `encounterView` needs them (`:111-124`).
- Comments that mention Mongo/`requireDb` in files we keep (they trip the Increment 9 grep gate): `initiative.js:1`, `campaignSheets.js:2` and `:9`, `campaignSheets.test.js:32` (a test *name*: "keys MongoDB dislikes survive…") and `routes/homebrewInbox.js:5` ("NOT behind requireDb").
- `server/build-local-json.js` does **not** read MongoDB, whatever `Docs/server.md:439-443` says. It parses the arrays out of the `seed-*.js` files (`:10-40`) and rewrites `client/src/data/*.json`. If the seeds are deleted, it has to go too.
- Launchers: `start.sh` and `start.bat` contain **no** `MONGODB`/`.env` handling (verified with `rg -i "mongo|\.env|database" start.sh start.bat`). The only related line is the `start.sh:196` comment that `dotenv` reads `.env` from cwd. That stays true: `dotenv` stays, for `PORT`.
- `server/.env` exists on this machine and holds a real Atlas URI. Repo-root `atlas-credentials.env` also exists. Both are gitignored (verified with `git check-ignore`) and are user data. **Do not delete or edit either.** Once this lands, both are simply ignored. `dotenv` does not override a variable that is already defined, even when it is defined as empty, so `--setenv=MONGODB_URI=` keeps a test server off Atlas.

**Client.**
- `client/src/utils/campaignApi.js:12-26`: `campaignRequest` → `fetch('/api/campaigns/' + path)`, which returns `{ ok, status, data, error }`. Used by `shareCharacter` (`:37-44`), `encounterApi` (`:47-62`) and `postCampaignRoll` (`:64`).
- `client/src/utils/campaign.js:126-129`: `sharedAvatarSrc` builds a same-origin `<img src="/api/campaigns/:id/sheets/:sid/avatar?v=…">`. An `<img>` cannot send custom headers.
- `client/src/utils/campaign.js:146-169`: `setLocalCampaignLink(storage, campaignId, characterId, fallbackChar)` is the only writer of `char.campaignId`. `characterId ''` only clears.
- Direct campaign fetches that bypass `campaignRequest`: `client/src/pages/Campaigns.jsx:23` (list), `:50` (create) and `:79` (join).
- MongoDB wording to replace: `CampaignView.jsx:183-187` (503 hint) and `SharedSheet.jsx:42` (503 text). `CampaignView.jsx:61-82` silently ignores failed polls, so a host that stops mid-session goes unnoticed.
- Other campaign callers:
  - `useCharacterSync.js:257` (unlink on delete);
  - `CharacterSheet.jsx:662-673` (rolls + initiative);
  - `InitiativeTracker.jsx`;
  - `CampaignTurnBar.jsx:30-41` polls every 2.5–8 s and **backs off to 30 s on any failure** (`:37-40`);
  - `useCampaignShare.js:27` marks a campaign "dead" for the page's lifetime on 404/403/409.
- **Same-tab link changes are invisible to the open sheet.** `useCharacterSync.js:135-150` picks up a changed `campaignId` from the `storage` event, but that event fires only in *other* tabs. If the turn bar or `useCampaignShare` (both run inside `CharacterSheet`) clears the link in localStorage, the sheet's in-memory `char` still has `campaignId`, and the next `updateChar` (`:153-159`) writes it back.
- CampaignView writes the link at `:137` (relink when `local.campaignId !== id`), `:161` (link), and `:165`/`:168` (unlink/leave).
- DB data-source mode:
  - `Spells.jsx:72` and `:86-133` (fetch `/api/spells`, fall back with an alert), `:178-191` (POST `/api/spells`), `:581-589` (`SpellForm` `useLocal` text).
  - `Equipment.jsx:93` and `:97-129`, plus the empty state at `:330-333` ("Seed the database").
  - `CharacterSheet.jsx:382`: `useLocalData` is declared and **never read** (dead state).
- Settings Database tab: `Settings.jsx:269` (tab comment), `:276-394` (state + `testServerConnection` + `saveServerSettings` + `uploadToDb`), `:445` (tab entry), `:872-1114` (tab body). The `VERSION` import at `:1` is only used at `:316`.
- localStorage keys `ond-data-source` and `ond-db-uri` (`known-patterns-and-gotchas.md:443`, `:453`).

**Relevant gotchas** (binding):
- "Server: ids from the URL never become paths unchecked; state-changing requests must be same-site" (`:385-390`)
- "Campaign sharing: the copy never flows back…" (`:464-473`)
- "Campaigns: every player has their own server…" (`:475-486`)
- "`querySrv ECONNREFUSED`…", in particular *"'Database not connected' must always come with a reason"* and *"The page and the server update separately"* (`:407-415`)
- "Express JSON Limit" (`:398-399`)
- Critical bug #1, "never define components inside components" (`:205-214`)
- NumInput (`:216-221`)

## Approach

**One process, two HTTP servers on the host.** The host's normal :3001 server owns a *campaign host controller*. **Start** creates a second, campaign-only Express app on a configurable port (default **3005**), listening on all interfaces.
- **What it mounts:**
  - `GET /api/campaign-server/ping` (unauthenticated: app id, protocol, `serverId`);
  - `GET /api/campaign-server/whoami` (authenticated, for "Test");
  - the ported `/api/campaigns/*` router.
- **Everything else** gets a JSON 404: no static files, no client, no characters, no config, no homebrew inbox, no uploads.
- **Every response** carries `X-OND-Server-Id`.
- **No CORS headers at all** (see below).
- **Storage:** a JSON file store under `server/data/campaign-server/` (gitignored, override `OND_CAMPAIGN_DIR`).
  - Writes are atomic: tmp + fsync + rename, retried on Windows `EPERM`/`EBUSY`.
  - **All mutations run under one in-process lock**, which hands its callback a transaction object so a critical section can do several steps without re-taking the lock. The lock replaces `increment()`/VersionError, E11000 and the sheet-PUT race re-checks.
- **The API shape stays the same as today:** 24-hex string ids, `_id` on every sub-document, the same response bodies.

**Recommendation: browsers talk to their own :3001, which proxies to the campaign server. Browsers do not call the campaign server directly.** Each player's :3001 mounts `/api/campaigns/*` as a forwarding proxy to the saved connection `{ url, password }`. The proxy adds the password header itself. For the host, that address is `http://localhost:<port>`. Reasons:
1. **Precise error messages.** That was the whole point of the v1.11.2–v1.11.4 work. A browser `fetch` to an unreachable or CORS-blocked host only ever gives `TypeError: Failed to fetch`. Node sees `ECONNREFUSED` / connect timeout / `ENOTFOUND` / `EHOSTUNREACH` / a non-OND reply / 401 / 429, and can turn each into a sentence.
2. **Portraits keep working unchanged.** `<img src="/api/campaigns/…/avatar">` cannot send a password header. Through the proxy it is a same-origin GET, and the proxy authenticates it. Direct calls would need a capability token in the query string or a blob-fetch rewrite of `Portrait`/`SharedSheet`.
3. **No CORS and no browser network policy.** The exposed port needs no CORS at all, which also means no web page can drive it from a visitor's browser. Browsers keep tightening page → private-network requests (Chrome's Private/Local Network Access work), but a Node-to-Node hop is not subject to any of that. Mixed content is a non-issue either way today (everything is plain `http`), and the proxy keeps it that way even if a host ever fronts the port with an https tunnel.
4. **Minimal client churn.** `campaignRequest`, `sharedAvatarSrc`, `encounterApi`, `postCampaignRoll`, `shareCharacter`, `useCampaignShare` and the pollers keep their same-origin paths.
5. **The legacy `/uploads/` portrait inlining still happens on the uploader's own machine.** The campaign server then refuses `/uploads/` paths. Leaving it on the host would make the host read files from its *own* uploads folder because a friend asked it to.
6. **One place to stop stale credentials.** After the host changes the password, every open poller on a player's machine would keep sending the old one. The proxy notices the first rejection and stops forwarding until the player reconnects, so the host's limiter never sees the flood.

**Where the connection lives:** a file on the player's own server, `server/data/campaign-connection.json` (gitignored, override `OND_CAMPAIGN_CONNECTION_FILE`).
- **Why not localStorage, as the brief suggested:** it cannot work with a proxy, because `<img>` requests carry no headers and the proxy must already know the password.
- **Loopback-only.** The proxy, the connection endpoints and the host-control endpoints all require:
  - the TCP peer is 127.0.0.1/::1;
  - the `Host` header is localhost/127.0.0.1/[::1] (defeats DNS rebinding);
  - the existing Origin guard passes, for GET too.

  Without that, anyone on a player's LAN who can reach :3001 could act as that player using the stored password.
- Identity stays `ond-player-name`.

**Auth on the exposed port.**
- The password is stored on the host as a scrypt hash (`config.json`: salt, hash, N/r/p) and compared with `crypto.timingSafeEqual`.
- The proxy sends it in `X-OND-Campaign-Key` as **base64 of its UTF-8 bytes**. Node rejects header values outside Latin-1, so a raw `пароль` would fail before leaving the player's machine. The host decodes it before hashing or comparing.
- **The auth middleware runs before the body parser**, so an unauthenticated 8 MB body is never parsed.
- Running scrypt on every 3-second poll would cost ~50 ms CPU each time. So a verified password's SHA-256 digest is cached in memory. The cache is cleared when the password changes, and later requests compare digests in constant time.
- **Repeated identical wrong passwords are not new guesses.** Each IP keeps the last 8 failed digests. A repeat answers 401 `bad-password` at once: no scrypt, no failure counted. Only *distinct* wrong passwords count toward a block. This is what stops stale pollers from locking a player out after a password change.
- Failed attempts are counted per client address taken from `req.socket.remoteAddress` (never `X-Forwarded-For`): IPv4 per address, IPv6 per /64. After 5 distinct failures in 10 minutes the address is blocked for 1 minute, doubling up to 1 hour. Blocked requests get `429` with `Retry-After`.
- At most 2 scrypt computations run at once and at most 32 wait. Beyond that the answer is `503 busy` with `Retry-After: 1`.
- A coarse per-address request cap (600/min) applies to everything.
- The Node server timeouts are set: `headersTimeout` 10 s, `requestTimeout` 30 s, `maxConnections` 100.
- Errors never echo `err.message`/stacks. Only deliberate `HttpError` texts are sent; anything else is `{ error: 'Server error' }` and is logged on the host.

**Remember and auto-start.**
- `config.json` keeps the port, the password hash, `autoStart` (default **off**) and `serverId`. The `serverId` is made once and survives restarts and password changes.
- When :3001 starts and `autoStart` is on with a saved hash, it starts the campaign server. A failure is logged and :3001 keeps running.
- When the host starts with a typed password, the host's own connection is set to `{ url: 'http://127.0.0.1:<port>', password }` (not `localhost`: Node resolves `localhost` to `::1` first on this machine, which would give the host a different rate-limit key from the E2E's other clients), so the host's browser uses campaigns at once.

**Clearing stale campaign links (answer #7).**
- Characters linked to Atlas-era (or deleted) campaigns are unlinked **on this device only**, and only when all of these hold:
  - the connected campaign server is reachable and authenticated;
  - it answers 404 `campaign-not-found` for that campaign;
  - the response carries a server id (only a real campaign server sets it; the proxy never invents one);
  - the character has no recorded `campaignServerId`, or it is the same one.
- Network errors, 401, 429, 502, 503 and 504 never clear anything.
- A player who switches between two hosts keeps the links made on the other host, because those carry the other `serverId`.

**Alternatives considered:**
- *Browser → campaign server directly, with CORS.* Lost on reasons 1–3 above.
- *Proxy with browser-held credentials (headers to :3001).* Breaks `<img>` portraits.
- *SQLite or another embedded DB.* A new native dependency, which collides with the platform-specific `node_modules` gotcha (`ensure-deps.js`); JSON files are enough at this size.
- *A separate Node process for the campaign server.* Harder to start/stop from the UI and needs launcher changes.
- *Keeping the Mongo `/api/spells`/`/api/equipment` routes dormant.* The user decided to remove them.
- *Clearing a link on any 404.* Lost: it wipes valid links when a player points their app at a different host for a while.

No `Docs/research/` document covers this.

## Increments

### Increment 1: Campaign data model and JSON file store
**Status:** not active
**What:** Two new pure-ish server modules: the campaign record rules (ids, defaults, field cleaning, caps) and a JSON file store with atomic writes and one transaction-style mutation lock. Not wired into anything yet.
**Where:**
- new `server/campaignServer/model.js`
- new `server/campaignServer/model.test.js`
- new `server/campaignServer/store.js`
- new `server/campaignServer/store.test.js`
**Details:**
- `model.js` (no express, no fs):
  - `newId()` = `crypto.randomBytes(12).toString('hex')`. This keeps today's ObjectId shape, so ids already stored in `char.campaignId` stay well-formed, and the client's `isCampaign` check (`CampaignView.jsx:12-13`, `typeof _id === 'string'`) holds.
  - `newServerId()` = `crypto.randomBytes(16).toString('hex')` (32 hex characters). It is persisted by `host.js` in Increment 4.
  - `ID_RE = /^[a-f0-9]{24}$/`.
  - `newCampaign(body, existingJoinCodes)`:
    - Whitelists `name` (required, ≤120), `setting` (≤120), `dmName` (≤80), `description` (≤5000), `status` (enum `active|paused|completed`, default `active`), `notes` (≤200 000), `imageUrl` (≤2000).
    - `players` comes only from the body's `[{ playerName, role }]` (playerName trimmed ≤80 and required; role `dm|player`), each stamped `_id` + `joinedAt`.
    - Sets `sessions: []`, `rollLog: []`, `encounter: { active: false, round: 0, currentId: '', combatants: [], startedAt: null }`, `createdAt`/`updatedAt`.
    - Gives a unique 6-char `joinCode` from `crypto.randomInt` over `[A-Z0-9]`, retrying against `existingJoinCodes`.
    - Throws `HttpError(400)` on a missing name or a bad status.
  - `cleanEditable(body)`: the `EDITABLE` whitelist from `routes/campaigns.js:60`, with the same caps and status validation.
  - `newPlayer({ playerName, characterId, characterName, role })`.
  - `newSession(body, n)`: `sessionNumber = n`, `date`, `summary` ≤5000, `xpAwarded` a finite number ≥0.
  - `newRoll(body)`: `_id`, `playerName` ≤80, `characterName` ≤80, `avatarUrl: cleanRollAvatar(...)`, `label` ≤200, `formula` ≤200, `total` a finite number or 0, `tag` = the body's `tag` **if it is a string, trimmed and cut to 20 characters, else `''`**, and `timestamp` (ISO, stamped by the host: one clock for everyone). The tag is free text: the sheet sends `'Short Rest'` (`CharacterSheet.jsx:699`), `'Level Up'` (`:790`) and `''`.
  - `withId(obj)`: adds `_id` when missing.
  - Caps: `MAX_CAMPAIGNS = 50`, `MAX_PLAYERS = 50`, `MAX_SESSIONS = 1000`, `ROLL_LOG_MAX = 200`, `LIVE_ROLLS = 50`.
  - `HttpError` class: `(status, message, code = '')`. `code` is sent as `{ error, code }` when set.
  - `campaignNotFound()` → `new HttpError(404, 'Campaign not found', 'campaign-not-found')`. It is the single source of that code, used by the store and the router.
- `store.js`: `createCampaignStore(dir)` → `{ load(), listCampaigns(), getCampaign(id), createCampaign(rec), deleteCampaign(id), mutate(id, fn), exclusive(fn), listSheets(campaignId), getSheet(campaignId, sheetId), findSheetByPlayer(campaignId, playerName), upsertSheet(campaignId, playerName, set), deleteSheets(campaignId, playerName?), getAvatar(campaignId, sheetId) }`.
  - Layout: `<dir>/campaigns/<id>.json`, `<dir>/sheets/<campaignId>/<sheetId>.json` (the record without the avatar), `<dir>/sheets/<campaignId>/<sheetId>.avatar.txt` (the cleaned avatar string: a data URL or an http(s) link). The avatar is a separate file so the frequent HP-change refreshes don't rewrite up to 2 MB of portrait.
  - Every path comes from validated 24-hex ids only. `playerName` is **never** part of a file name. A `resolveInside(dir, …)` check backs this up, like `charFile` in `routes/characters.js:23-30`.
  - `writeJsonAtomic(file, value)`: `<file>.tmp-<pid>-<rand>`, write, `fh.sync()`, close, `rename`, retried up to 5× on `EPERM`/`EBUSY`/`EACCES` with 20–100 ms backoff (Windows antivirus/indexer). The tmp file is removed on failure.
  - **Lock: one promise-chain mutex, which is not re-entrant, so the API is shaped so nothing re-takes it.**
    - `exclusive(async (tx) => …)` runs the callback under the lock and resolves to its return value.
    - `tx` has the unlocked mutating variants: `tx.getCampaign`, `tx.createCampaign`, `tx.deleteCampaign`, `tx.mutate`, `tx.upsertSheet`, `tx.deleteSheets`, plus the read methods.
    - Every public mutating method is a one-liner: `mutate(id, fn) = exclusive(tx => tx.mutate(id, fn))`, and the same for `createCampaign`, `deleteCampaign`, `upsertSheet` and `deleteSheets`.
    - **Re-entrance guard:** an `AsyncLocalStorage` flag is set while a callback runs. A *public* mutating method called inside `exclusive` rejects at once with `Error('store: use tx inside exclusive')` instead of deadlocking.
    - Reads come from memory without the lock.
  - `tx.mutate(id, fn)`: `structuredClone`s the cached campaign, `await fn(draft)`, and if `JSON.stringify` is unchanged returns without writing. Otherwise it stamps `updatedAt`, writes, and **only then** replaces the cache. A throw writes nothing and propagates. A missing campaign throws `campaignNotFound()`.
  - `tx.upsertSheet`: one sheet per (campaign, playerName). It creates `_id` on the first insert. `updatedAt` is strictly increasing: if the new ISO equals the old one, add 1 ms. `?ifNewer=` compares by equality (`routes/campaigns.js:428`), so this matters.
  - When `set.avatarUrl !== undefined`, **the avatar file is written (or removed) first, and the sheet record (with its `avatarSig`) only after that succeeds.** A failed avatar write therefore never leaves a record whose `avatarSig` claims an image that is not there; the handshake simply asks again.
  - `load()`:
    - first deletes leftover `*.tmp-*` files under `campaigns/` and `sheets/*/` (from a crash mid-write);
    - then reads every campaign file and the sheet records (summary index in memory; `sheetJson`/`homebrewJson` read from disk on `getSheet`);
    - a corrupt file is logged and skipped, **never** rewritten.
  - `deleteCampaign` removes the campaign file and its sheets folder.
**Verify:** `node --test server/campaignServer/model.test.js server/campaignServer/store.test.js` passes. Tests must cover:
- `newId` matches `ID_RE`; `newServerId` is 32 hex characters.
- `newCampaign` drops unknown fields (e.g. `rollLog`, `_id`, `encounter` in the body), stamps `_id` on players, and rejects an empty name and `status: 'bogus'`.
- `newRoll` keeps `tag: 'Short Rest'` and `'Level Up'`, trims `'  ADV  '` to `'ADV'`, cuts a 50-character tag to 20, and turns a non-string tag (`5`, `null`) into `''`.
- Join codes are unique against a provided set.
- A `mutate` that throws leaves the file byte-identical.
- A no-op `mutate` does not change the file's mtime.
- 50 concurrent `mutate`s that each push one roll end with exactly 50 rolls.
- **Nested work inside `exclusive` completes:** `exclusive(async tx => { await tx.mutate(id, d => { d.notes = 'x'; }); await tx.upsertSheet(id, 'Pip', {...}); await tx.deleteSheets(id, 'Pip'); return 'done'; })` resolves to `'done'` within 1 s, with both effects visible.
- **The re-entrance guard:** `exclusive(async () => store.mutate(id, () => {}))` rejects with `use tx inside exclusive` within 1 s (wrap in `Promise.race` with a 1 s timer so a regression fails instead of hanging the suite).
- After a write, no `*.tmp-*` file is left.
- A `*.tmp-123-abc` file planted in `campaigns/` before `load()` is gone afterwards, and the real campaign still loads.
- A reload (new store on the same temp dir) returns the same data.
- A corrupt campaign file is skipped and left untouched.
- `getSheet('../x')` / a non-hex id throws or returns null without touching the filesystem.
- Two quick `upsertSheet`s give different `updatedAt`s.
- A missing campaign in `mutate` rejects with `status 404` and `code 'campaign-not-found'`.
- **Avatar ordering:** with the avatar write made to fail (inject an fs that throws for `*.avatar.txt`), `upsertSheet` rejects, and the sheet record on disk is unchanged (no new `avatarSig`).

All tests use `fs.mkdtempSync(os.tmpdir())`, never `server/data`.

### Increment 2: Password hashing, authenticator and rate limiter
**Status:** not active
**What:** Auth building blocks for the exposed port, with an injectable clock so they can be tested. Includes the repeat-wrong-password memory that prevents the stale-poller lockout.
**Where:**
- new `server/campaignServer/auth.js`
- new `server/campaignServer/auth.test.js`
- new `server/campaignServer/rateLimit.js`
- new `server/campaignServer/rateLimit.test.js`
**Details:**
- `auth.js`:
  - `encodeKey(pw)` = `Buffer.from(pw, 'utf8').toString('base64')` (used by the proxy and tests). `decodeKey(header)` = `Buffer.from(header, 'base64').toString('utf8')`. A header that decodes to `''` counts as missing.
  - `hashPassword(pw)` → `{ algo: 'scrypt', salt (16 random bytes, base64), hash (64-byte key, base64), N: 16384, r: 8, p: 1 }`.
  - `verifyPassword(pw, rec)`: async `crypto.scrypt`, then `timingSafeEqual` (a length mismatch counts as false, without throwing).
  - `validateNewPassword(pw)`: string, 8–200 characters, not only whitespace → `{ ok, error }`.
  - `clientKey(req)`: `req.socket.remoteAddress` with `::ffff:` stripped. IPv4 is used as-is. IPv6 is expanded and cut to its first four hextets + `::/64`, because one home connection usually gets a whole /64. Used by every limiter and by the failed-digest memory.
  - `createAuthenticator({ getRecord, limiter, now, verify = verifyPassword, maxWaiting = 32 })` → `middleware(req, res, next)` plus `reset()` (called when the password changes). Steps, in this order:
    1. Decode `x-ond-campaign-key`. If it is missing or decodes to empty: `401 { code: 'no-password', error: 'This campaign server needs a password.' }`. This does **not** count as a failure.
    2. `d = sha256(pw)`. If `d` is in this client's **recently failed set**: `401 { code: 'bad-password', error: 'Wrong password.' }` at once. No scrypt, no `limiter.fail`. This check comes before the block check, so a stale poller gets the precise answer even while its address is blocked, and it reveals nothing new (the client already sent that password).
    3. If the client is blocked: `429 { code: 'too-many-attempts', error, retryAfter }` with a `Retry-After` header.
    4. If no record is configured: `503 { code: 'not-ready' }`.
    5. Compare `d` against the verified-digest cache in constant time → `limiter.reset(client)`, `next()` (only the correct password reaches this, so clearing earlier typos is safe). This comes **after** the block check, so a blocked client cannot test guesses against the cheap cache.
    6. **In-flight dedupe:** if a scrypt for the same `(client, d)` is already running, await that result instead of starting another. Five pollers firing the same stale password at once cost one scrypt and count at most once.
    7. Otherwise run scrypt behind a concurrency gate of 2. If 2 are running and `maxWaiting` are already queued: `503 { code: 'busy', error: 'The campaign server is busy. Try again in a moment.' }` with `Retry-After: 1`.
       - On a failure: `limiter.fail(client)`, add `d` to the client's failed set, then `401 bad-password`.
       - On a success: `limiter.reset(client)`, cache `d`, `next()`.
  - **Failed-digest memory:**
    - It holds digests only, never passwords: a `Map<client, string[]>` of hex digests, at most 8 per client (first in, first out).
    - It holds at most 10 000 clients; when full, the oldest entry is dropped (insertion order).
    - Entries expire after 1 hour.
  - `reset()` clears the verified cache **and** the failed-digest memory. A password that was wrong yesterday may be the right one after a change back.
- `rateLimit.js`: `createFailureLimiter({ max: 5, windowMs: 600000, baseBlockMs: 60000, maxBlockMs: 3600000, now })` → `{ fail(key), reset(key), blockedFor(key) }`. Blocks double for repeat offenders. Entries older than the window are pruned on access so the map stays bounded (and capped at 10 000 entries). Also `createRequestLimiter({ perMinute: 600, now })` → `hit(key)`, true when the key is over the limit. Both take the `clientKey` string.
**Verify:** `node --test server/campaignServer/auth.test.js server/campaignServer/rateLimit.test.js` passes. Tests must cover:
- The hash record does not contain the password text.
- Verify is true for the right password, false for a wrong one and false for a different length.
- `encodeKey`/`decodeKey` round-trip `пароль-ok-1`, and the middleware accepts the encoded header for a record made from `пароль-ok-1`.
- `clientKey`: `::ffff:1.2.3.4` → `1.2.3.4`; `2001:db8:1:2:aaaa::1` and `2001:db8:1:2:bbbb::9` give the same key; `2001:db8:1:3::1` gives a different one.
- The middleware, driven with fake `req`/`res`:
  - no header → 401 `no-password`, and it is not counted;
  - five *distinct* wrong keys → 401 each; a 6th distinct one → 429 with `retryAfter` > 0;
  - **"same wrong key 20× leaves the client unblocked and the right key then passes":** one wrong key sent 20 times → twenty 401 `bad-password`, `verify` spy called exactly once, `limiter.blockedFor` is 0, then the right key → `next()`;
  - **concurrent identical wrong keys:** 5 simultaneous requests with the same wrong key → `verify` called once, `limiter.fail` called once;
  - after the fake clock passes the block, a right password → `next()`;
  - a second right request does not call scrypt again (spy on the injected `verify`);
  - `reset()` forces scrypt again, and a digest from the failed set before `reset()` is verified for real afterwards;
  - with `maxWaiting: 1` and a `verify` that never resolves, the 4th distinct concurrent key gets 503 `busy` with `Retry-After`.
- The limiter's doubling and pruning.

### Increment 3: Port the campaign routes to the store
**Status:** not active
**What:** A `createCampaignRouter(store)` that serves every endpoint of today's `server/routes/campaigns.js` with the same paths and response shapes, backed by the store from Increment 1. A missing campaign is marked with `code: 'campaign-not-found'`. Not mounted yet. The old Mongo router stays in use until Increment 5.
**Where:**
- new `server/campaignServer/routes.js`
- new `server/campaignServer/routes.test.js`
- reads `server/initiative.js` and `server/campaignSheets.js` (unchanged)
**Details:**
- `router.param('id' | 'sheetId' | 'cid')` → `ID_RE` test, with the same 404 texts as `routes/campaigns.js:12-23`. A bad `:id` answers `campaignNotFound()` (`{ error: 'Campaign not found', code: 'campaign-not-found' }`). Bad sheet and combatant ids keep their own texts and **no** code.
- **Every "Campaign not found" 404** (each place `routes/campaigns.js` answers it, plus the store's `mutate`) goes through `campaignNotFound()`, so it carries `code: 'campaign-not-found'`.
  - Not covered: join's "Campaign not found. Check your join code." gets `code: 'bad-join-code'`.
  - Not covered: "Player not found in campaign", "Shared sheet not found" and "Combatant not found" get no code.
  - Only `campaign-not-found` may ever clear a local link (Increment 7).
- `GET /`: list items `{ _id, name, setting, dmName, status, sessions, imageUrl, joinCode, players }` (the same field set as `:100`).
- `GET /:id`: the whole record, including `rollLog` (the client reads `r.data.rollLog`, `CampaignView.jsx:102`).
- `POST /`: `newCampaign` inside `exclusive(tx => …)` (the join-code set and the count are read under the lock). 400 on a validation error, 409 `'Too many campaigns on this server.'` at `MAX_CAMPAIGNS`. Answers 201 with the record.
- `PUT /:id`: `mutate` with `cleanEditable`.
- `POST /:id/sessions`: ported 1:1 onto `mutate` with `newSession(body, sessions.length + 1)`, capped at `MAX_SESSIONS`. **Decision: keep and test it.** It has no client caller today (the Sessions tab only reads), but it is part of the existing API, the tab displays its output, and keeping it costs one test.
- `DELETE /:id`: `deleteCampaign`.
- `POST /join`: the same semantics as `:170-192`, inside `exclusive(async tx => …)` using `tx.getCampaign` + `tx.mutate`. A case-insensitive join code. 409 at `MAX_PLAYERS`.
- `leave` and `unlink`: **one** `exclusive(async tx => { await tx.mutate(...); await tx.deleteSheets(...); })` each, so the player/link change and the sheet removal happen together. `removePlayerCombatant` uses `turnAfterRemoval` + `filter` instead of `pull`.
- `PATCH player` is ported 1:1 onto `mutate`.
- `POST /:id/rolls`: `mutate` that pushes `newRoll` and slices to the last 200; answers `{ roll }`.
- `GET /:id/rolls`: `?since=` is kept for compatibility.
- `GET /:id/players`.
- `GET /:id/live`: the same `after=<rollId>` positional logic as `:305-307`, `linkedSheets`, `init.encounterView`, `no-store`.
- Sheets:
  - `GET /:id/sheets`: summaries only.
  - `PUT /:id/sheets`: `cleanSheetUpload`, then **the whole handler body inside `store.exclusive(async tx => …)`**, using only `tx.*` methods:
    - membership check (403);
    - refresh-vs-link (409);
    - the avatar handshake exactly as `:362-371`, minus `inlineUpload`, which moves to the proxy in Increment 5;
    - `tx.upsertSheet`;
    - then the player link and combatant name/bonus updated through `tx.mutate` in the same critical section.

    The post-save `stillLinked` re-check (`:385-413`) is no longer needed under the lock. Keep one test proving that a refresh for an unlinked character answers 409 and leaves no sheet behind.
  - `GET /:id/sheets/:sheetId`: `?ifNewer` → `{ unchanged: true }`.
  - `GET …/avatar`: `parseAvatar` → bytes with `Content-Type`, `Cache-Control: private, max-age=86400`, `X-Content-Type-Options: nosniff`; a 302 for a web link; 404 when there is none.
- Encounter: every endpoint from `:461-579`, ported on `mutate`. **Every pushed combatant goes through `withId`**: `start` maps `init.playerCombatants(...)` through `withId`; the `combatants` add, the `initiative` auto-add and npc groups do the same. `combatants.id(cid)` becomes `find(c => c._id === cid)`.
- Errors: `HttpError` → its status + `{ error: message, code }` (code only when set). Anything else → 500 `{ error: 'Server error' }` and `console.error` on the host. **Never** `err.message`.
**Verify:** `node --test server/campaignServer/routes.test.js` passes. The test mounts the router in a bare `express()` app with `express.json()`, listens on port 0, and talks to it with the global `fetch` against a temp-dir store. Cases:
- create → list → get (has `joinCode`, players have `_id`);
- join by a lower-case code; join with an unknown code → 404 with `code: 'bad-join-code'`;
- 3 rolls, then `live?after=<first id>` returns exactly 2;
- a roll with `tag: 'Short Rest'` comes back with that tag;
- 205 rolls → `GET /:id` has 200;
- `POST /:id/sessions` twice → `sessions` has `sessionNumber` 1 and 2, each with an `_id`;
- `PUT sheets` without `link` → 409; with `link: true` → 200 + `needAvatar` per the handshake, then a 2nd PUT with `avatarUrl` stores it and `GET …/avatar` returns `image/png` bytes;
- `encounter/start` → every combatant `_id` matches `ID_RE`; `next` with a stale `from` does nothing;
- `DELETE` a combatant whose turn it is passes the turn on;
- unlink removes the sheet; leave removes the player and the combatant (each in one `exclusive`; the test asserts both effects);
- **campaign-not-found:** for a valid but unknown id `000000000000000000000000`, `GET /:id`, `GET /:id/encounter`, `GET /:id/live`, `PUT /:id/sheets` and `POST /:id/rolls` each answer 404 with `code: 'campaign-not-found'`;
- `GET /zzz` → 404 `Campaign not found` with `code: 'campaign-not-found'`; `GET /%2E%2E%2Fconfig` → 404;
- an unknown sheet id → 404 `Shared sheet not found` with **no** `code`;
- a route that hits an unexpected error answers `{ error: 'Server error' }` (inject a store whose `getCampaign` throws).

The old suites must also still pass: `node --test server/initiative.test.js server/campaignSheets.test.js`.

### Increment 4: Campaign-server app, host controller, network helpers
**Status:** not active
**What:** The exposed Express app (server-id header, auth before body parsing, only campaign routes) and the controller that starts, stops and persists it (including the `serverId`), plus the pure LAN-address and URL helpers. Still not wired into `server.js`.
**Where:**
- new `server/campaignServer/app.js`
- new `server/campaignServer/app.test.js`
- new `server/campaignServer/host.js`
- new `server/campaignServer/host.test.js`
- new `server/netInfo.js`
- new `server/netInfo.test.js`
- `.gitignore` (add `server/data/campaign-server/` and `server/data/campaign-connection.json`)
**Details:**
- `app.js`: `createCampaignServerApp({ store, authenticator, requestLimiter, version, serverId })`, in this order:
  1. A middleware that sets `X-OND-Server-Id: <serverId>` on **every** response (including 401/429/404).
  2. The request-limiter middleware (429 `{ code: 'too-many-requests', error: 'Too many requests from your address. Wait a minute.' }` with `Retry-After`), keyed by `clientKey(req)`. Test: the 429 body carries that code.
  3. `GET /api/campaign-server/ping` → `{ app: 'ond-campaign-server', protocol: 1, version, serverId }`, no auth.
  4. `authenticator.middleware` for everything else.
  5. `express.json({ limit: '8mb' })`. The largest legal body: sheet ≤1.5 MB + homebrew ≤1.5 MB + avatar ≤2 MB of data URL.
  6. `GET /api/campaign-server/whoami` → `{ ok: true, serverId }`.
  7. `app.use('/api/campaigns', createCampaignRouter(store))`.
  8. A final 404 `{ error: 'Not found' }` (no `code`: this is never `campaign-not-found`).
  9. An error handler that maps `PayloadTooLargeError` → 413 `{ error: 'Too large' }` and a JSON parse error → 400, and otherwise gives 500 `'Server error'`.
  - No `cors()`, no static files. `app.disable('x-powered-by')`.
- `host.js`: `createCampaignHost({ dir = process.env.OND_CAMPAIGN_DIR || <server>/data/campaign-server, version, onStarted })` → `{ status(), start({ port, password, autoStart }), stop(), maybeAutoStart(), serverId() }`.
  - On first use, if `config.json` has no `serverId`, it writes `newServerId()` into it (atomic write). The id **never changes afterwards**: not on restart, not on a password change, not on a port change.
  - `start` while already running → `HttpError(409, …)` with `code: 'already-running'` (the UI stops first; tested).
  - `start` validates the port (integer 1024–65535, not `process.env.PORT || 3001`).
  - A new password goes through `validateNewPassword` and `hashPassword`, then into `config.json` (atomic write, same helper as the store), and `authenticator.reset()` runs.
  - Without a password, the saved hash is used; if there is none: `HttpError(400, 'Choose a password.')`.
  - Then `store.load()`, `http.createServer(app)`, `server.headersTimeout = 10000`, `server.requestTimeout = 30000`, `server.maxConnections = 100`, `listen(port)` (all interfaces, dual-stack).
  - Listen errors:
    - `EADDRINUSE` → `{ code: 'port-in-use', error: 'Port N is already in use by another program. Pick another port.' }`;
    - `EACCES` → `{ code: 'port-denied', error: 'This computer refused to open port N. Pick another port. On Windows some ports are reserved by the system (Hyper-V, WSL, Docker); "netsh interface ipv4 show excludedportrange protocol=tcp" lists them.' }`.
  - `stop()`: `server.close()` + `server.closeAllConnections()`.
  - `status()` → `{ running, port, hasPassword, autoStart, error }`. **Never** the hash.
- `netInfo.js`:
  - `lanAddresses(interfaces = os.networkInterfaces())` → `[{ address, iface }]`: IPv4, not internal, not `169.254.*`, sorted with RFC1918 first. The interface name is kept so docker/virbr/tailscale entries are recognisable.
  - `normalizeServerUrl(input, defaultPort = 3005)` → `{ ok, url }` / `{ ok: false, error }`. It accepts `1.2.3.4`, `1.2.3.4:3005`, `http://host:3005/`, `name.duckdns.org`, `[2001:db8::1]:3005` and `https://…`. It rejects other schemes, credentials (`user@`), and paths/queries other than `/`. It adds `http://` and the default port and strips the trailing slash.
  - `formatHostAddress(ip, port)`: brackets IPv6.
**Verify:** `node --test server/campaignServer/app.test.js server/campaignServer/host.test.js server/netInfo.test.js` passes.
- `app.test.js` (keys are sent as `encodeKey(pw)`):
  - ping without a key → 200, `protocol: 1`, and a `serverId` equal to the `X-OND-Server-Id` header;
  - a 401 response also carries `X-OND-Server-Id`;
  - `GET /api/campaigns` without a key → 401 `no-password`, with a wrong key → 401 `bad-password`, with the right key → 200 `[]`;
  - a password `пароль-ok-1` works end to end;
  - `GET /api/characters` and `GET /` with the right key → 404 JSON without a `code`;
  - a 9 MB body with the right key → 413;
  - **a 9 MB body with no key → 401** (auth before the parser). Use `http.request` (not `fetch`): write the 9 MB body, assert `statusCode === 401` in the `'response'` event, and ignore `EPIPE`/`ECONNRESET` errors on the request stream, because the server may answer and close before the upload finishes;
  - the response has no `Access-Control-Allow-Origin` header and no `X-Powered-By`.
- `host.test.js` (temp dir, port from `get-port`-style `listen(0)` probing or a high random port):
  - start → `status().running`;
  - `config.json` contains `salt`/`hash`/`serverId` and not the password text;
  - starting a 2nd host on the same port → `port-in-use`;
  - stop → a connect gives `ECONNREFUSED`;
  - restart without a password uses the saved hash;
  - **`serverId` is the same** after stop + start and after a start with a new password.
- `netInfo.test.js`: the normalisation table above, including the rejections, and `lanAddresses` on a fixture object.
- `git check-ignore server/data/campaign-server/x server/data/campaign-connection.json` prints both paths.

### Increment 5: Proxy, connection store and loopback guard on :3001; retire the Mongo campaign router
**Status:** not active
**What:**
- Each player's :3001 forwards `/api/campaigns/*` to the saved campaign server and gives precise errors.
- After a wrong-password reply it stops forwarding until new credentials are saved.
- It passes the upstream `X-OND-Server-Id` through.
- New loopback-only endpoints save and test the connection.
- Unknown `/api/*` paths get a JSON 404.
- The Mongo campaign router and models are deleted.
- The legacy `/uploads/` portrait inlining moves into the proxy, and the campaign server refuses `/uploads/` paths.
**Where:**
- new `server/localOnly.js`
- new `server/localOnly.test.js`
- new `server/campaignConnection.js`
- new `server/campaignConnection.test.js`
- new `server/campaignProxy.js`
- new `server/campaignProxy.test.js`
- `server/server.js`:
  - `:63-78`: factor the guard predicate into `localOnly.js`;
  - `:15` and `:120`: swap the router for the proxy;
  - before the SPA catch-all at `:319-324`: add the `/api` JSON 404.
- `server/campaignSheets.js:45-49` + `server/campaignSheets.test.js:75`
- **delete** `server/routes/campaigns.js`, `server/models/Campaign.js`, `server/models/CampaignSheet.js`
**Details:**
- **Campaigns are unusable from the UI between this increment and Increment 8.** The old Mongo route is gone, and the host/join panels arrive in Increment 8. That is acceptable: nothing ships mid-build, and the release happens after Increment 10.
- `localOnly.js`:
  - `isThisMachine(hostname, interfaces)` (moved from `server.js:64-69`, interfaces injectable).
  - `originAllowed(req)`: the guard predicate from `:71-77`.
  - `isLoopbackPeer(req)`: remoteAddress ∈ {127.0.0.1, ::1, ::ffff:127.0.0.1}.
  - `isLocalHostHeader(req)`: the `Host` hostname ∈ {localhost, 127.0.0.1, [::1]}.
  - `requireLocal` middleware = all three. It applies to **every** method, so it also blocks cross-site GETs, which open `cors()` would otherwise let a web page read. It answers 403 `{ error: 'Only this computer can do that.' }`.
    - Known limit: a LAN device that reaches this machine through a dev server started with `vite --host` arrives via Vite's proxy from 127.0.0.1, and `requireLocal` cannot tell it apart. The launchers never use `--host`. Document it, do not engineer around it.
  - `server.js` keeps its global guard, now calling `originAllowed`.
- `campaignConnection.js`:
  - `createConnectionStore(file = process.env.OND_CAMPAIGN_CONNECTION_FILE || <server>/data/campaign-connection.json)` → `{ get() → { url, password } | null, set(conn), clear(), generation(), isRejected(), markRejected(gen), clearRejected() }`. Writes are atomic.
    - `generation()` is an in-memory counter, bumped by every `set`/`clear`.
    - `rejected` is in memory only (a restart forgets it, which is fine).
    - `set`/`clear` reset `rejected`.
    - `markRejected(gen)` is ignored when `gen !== generation()`, so a slow request that left with the *old* password cannot mark freshly saved credentials as rejected.
  - `describeFetchError(err, url)` → `{ status, code, error }` lives here (the proxy imports it):
    - `ECONNREFUSED` → 502 `refused`: "`<addr>` refused the connection: the host's campaign server is not running, or the port is forwarded to the wrong computer."
    - Connect timeout (`UND_ERR_CONNECT_TIMEOUT`, `AbortError`/`TimeoutError`) → 504 `timeout`: "No answer from `<addr>`. The port is probably not forwarded on the host's router, a firewall blocks it, or the host is offline."
    - `ENOTFOUND`/`EAI_AGAIN` → 502 `bad-address`.
    - `EHOSTUNREACH`/`ENETUNREACH` → 502 `unreachable`.
    - Anything else → 502 `unreachable`, with the raw code in brackets.
  - `testConnection({ url, password }, fetchImpl)` → `{ ok: true, version, serverId }` or `{ ok: false, code, error }`:
    - It calls `GET <url>/api/campaign-server/ping` (8 s timeout). A thrown fetch error goes through `describeFetchError`, so Join shows the same `refused`/`timeout`/`bad-address` sentences as the proxy.
    - Not OND / wrong `protocol` → `{ code: 'not-ond' | 'protocol' }`.
    - Then `GET <url>/api/campaign-server/whoami` with `X-OND-Campaign-Key: encodeKey(password)`: 401 → `bad-password`, 429 → `too-many-attempts`, 503 `busy` → `busy`.
  - **"Connect" saves only after this passes.** It is the same request path the proxy uses, so Test succeeds exactly when real use would (same rule as the Mongo gotcha).
- `campaignProxy.js`: `createCampaignProxy({ connections, uploadsDir, fetchImpl = fetch })` → an express router mounted at `/api/campaigns` behind `requireLocal`.
  - No connection → 503 `{ code: 'not-connected', error: 'Not connected to a campaign server. Open Campaigns to host one or join one.' }`.
  - `connections.isRejected()` → 401 `{ code: 'bad-password', error: 'Wrong password. The host may have changed it: reconnect on the Campaigns page.' }` **answered locally, without calling `fetchImpl`.**
  - Otherwise it captures `gen = connections.generation()` and forwards method + `req.originalUrl` to `<url>`:
    - with `X-OND-Campaign-Key: encodeKey(password)`;
    - with the JSON body (`JSON.stringify(req.body)` for non-GET/HEAD when a body was sent);
    - with `redirect: 'manual'`;
    - with a timeout of 30 s for `PUT …/sheets` and 10 s for everything else.
  - If the upstream answers 401 with body `code === 'bad-password'`, it calls `connections.markRejected(gen)` and then passes that 401 through.
  - **The response passes through with limits:**
    - the status;
    - `Content-Type` **only** when it matches `application/json` or `image/(png|jpeg|gif|webp)`, else `application/octet-stream`; `X-Content-Type-Options: nosniff` is always set, so a non-OND server at that address can never get HTML rendered on the :3001 origin;
    - `Cache-Control`, `Retry-After` and `X-OND-Server-Id`;
    - `Location` only on a 3xx and only when it parses as an absolute `http:`/`https:` URL (else the answer becomes 502 `bad-reply` with no `Location`);
    - the body as a buffer, **capped at 16 MB**: a larger `Content-Length`, or a stream that passes 16 MB, is aborted and answered 502 `{ code: 'bad-reply', error: 'The campaign server sent an unexpectedly large reply.' }`.
  - **The proxy never sets `X-OND-Server-Id` itself.** Its own answers (`not-connected`, the local `bad-password`, the `describeFetchError` codes, `bad-reply`) carry none, so they can never trigger link clearing.
  - **Before forwarding `PUT /:id/sheets`**, a body `avatarUrl` matching `UPLOAD_PATH_RE` is inlined from the local `uploadsDir`: `inlineUpload`, moved here from `routes/campaigns.js:83-95` with its 1.5 MB cap.
  - The host's 401/429 bodies pass through unchanged.
- Connection endpoints in `server.js` (all behind `requireLocal`):
  - `GET /api/campaign-connection` → `{ configured, url, rejected }` (never the password).
  - `PUT /api/campaign-connection` `{ url, password, dryRun? }`:
    - runs `normalizeServerUrl`, then `testConnection`;
    - on failure → 400 `{ ok: false, code, error }`;
    - on success → `{ ok: true, url, version }`;
    - **with `dryRun: true` nothing is saved and `rejected` is untouched** (Join's Test button);
    - without it, the connection is saved (`set` clears `rejected`).
  - `POST /api/campaign-connection/test`: tests the saved one. It **bypasses** the rejected flag, and `clearRejected()` on success (the host may have changed the password back).
  - `DELETE /api/campaign-connection`.
- **Unknown `/api/*` → JSON 404.** Insert `app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }))` after the last `/api` route and **before** the SPA catch-all (`server.js:319-324`). A future page talking to this server then gets a recognisable JSON 404 instead of `index.html`. Old servers still send HTML; Increment 7's `serverVersionMismatch` handles that.
- `campaignSheets.js`: `cleanAvatarUrl` no longer keeps `UPLOAD_PATH_RE` paths (they become `''`). The proxy has already inlined them. `UPLOAD_PATH_RE` stays exported for the proxy. Change the test at `campaignSheets.test.js:75` to expect `''` and add a proxy test for the inlining.
- After the swap, `server.js` no longer `require`s `./routes/campaigns`.
**Verify:**
1. `node --test server/localOnly.test.js server/campaignConnection.test.js server/campaignProxy.test.js server/campaignSheets.test.js server/initiative.test.js` passes.
   - `campaignConnection.test.js` covers:
     - each error code from `describeFetchError`, using error objects shaped like undici's (`{ cause: { code } }`);
     - `testConnection` with a fake fetch that throws `ECONNREFUSED` → `{ ok: false, code: 'refused' }`;
     - `markRejected(oldGen)` after a `set` does not mark the new connection.
   - `campaignProxy.test.js` uses a fake `fetchImpl` and a real throwaway campaign-server app on port 0. It covers:
     - the forwarded key header is `encodeKey(password)`, and a `пароль-ok-1` connection reaches the real app and gets 200;
     - an `/uploads/x.png` avatar from a temp uploads dir arrives inlined as `data:image/png;base64,`;
     - no connection → 503 `not-connected`;
     - **"after one upstream bad-password the fake fetch is not called again":** the fake answers 401 `{ code: 'bad-password' }` once; the next 3 proxied requests get 401 `bad-password` and the fetch spy's call count stays at 1; after `connections.set(newCreds)` the next request calls fetch again;
     - an upstream `text/html` reply comes out as `application/octet-stream` with `nosniff`;
     - a 302 to `javascript:alert(1)` → 502 `bad-reply` without `Location`; a 302 to `https://example.com/a.png` passes through;
     - an upstream `Content-Length: 20000000` → 502 `bad-reply`;
     - `Retry-After` and `X-OND-Server-Id` pass through from the upstream; a local 503 `not-connected` has no `X-OND-Server-Id`.
   - `localOnly.test.js` covers a remote peer, a `Host: evil.example` header and a foreign `Origin` on a GET, each refused.
2. `rg -n "routes/campaigns|models/Campaign|CampaignSheet\b" server --glob '!node_modules'` returns nothing.
3. Smoke test on spare ports with scratch dirs (never the real `server/data`; `MONGODB_URI` forced empty so `server/.env` cannot connect to Atlas), from `server/`:
   ```
   systemd-run --user --unit=ond-cs-a --working-directory=$PWD --setenv=MONGODB_URI= --setenv=PORT=3012 --setenv=OND_CAMPAIGN_DIR=<scratch>/a-cs --setenv=OND_CAMPAIGN_CONNECTION_FILE=<scratch>/a-conn.json $(command -v node) server.js
   ```
   Then:
   - `journalctl --user -u ond-cs-a` shows the "No MONGODB_URI set" line, not "Connected to MongoDB Atlas";
   - `curl -s localhost:3012/api/campaigns` → 503 `not-connected`;
   - `curl -s -i localhost:3012/api/nope` → 404 with a JSON body;
   - `curl -s -H 'Host: evil.example:3012' localhost:3012/api/campaign-connection` → 403;
   - `curl -s http://<own LAN IP>:3012/api/campaign-connection` → 403.

   Stop it with `systemctl --user stop ond-cs-a`.

### Increment 6: Host control endpoints, auto-start, public IP
**Status:** not active
**What:** Loopback-only endpoints on :3001 to start, stop and inspect the campaign server, look up the public IP on demand, and auto-start on launch when enabled.
**Where:**
- `server/server.js` (new routes next to the connection endpoints; startup block `:326-354` gets `host.maybeAutoStart()` after `startServer()`)
- `server/campaignServer/host.js` (`maybeAutoStart`)
- new `server/publicIp.js`
- new `server/publicIp.test.js`
**Details** (all behind `requireLocal`):
- `GET /api/campaign-host` → `{ ...host.status(), addresses: lanAddresses(), platform: process.platform, version: APP_VERSION }`.
- `POST /api/campaign-host/start` `{ port, password?, autoStart? }`. On success with a typed password, `connections.set({ url: 'http://127.0.0.1:<port>', password })`, which also clears `rejected`. Answers the status. Errors → 400/409 `{ code, error }`.
- `POST /api/campaign-host/stop` → status.
- `GET /api/campaign-host/public-ip`: **only called when the user presses "Show public IP"** (user decision #2). `publicIp.lookup(fetchImpl)` tries `https://api.ipify.org?format=json` (IPv4), then `https://ipv4.icanhazip.com` (text). 5 s timeout each. The result must parse as an IPv4 address. Answers `{ ip }` or 502 `{ error: 'Could not look up your public address. Search "what is my IP" in a browser instead.' }`.
- `maybeAutoStart()`: if `config.autoStart` and a hash exist, start on the saved port. A failure is logged as `Campaign server did not start: <reason>` and :3001 keeps running.
**Verify:**
1. `node --test server/publicIp.test.js` passes: fake fetch for the first service failing → falls back to the second; a non-IP body → error.
2. Smoke test as in Increment 5 (`--setenv=MONGODB_URI=`, PORT=3012, scratch env dirs). `K=$(printf 'correct horse' | base64)`:
   - `curl -s -X POST -H 'Content-Type: application/json' -d '{"port":3015,"password":"correct horse"}' localhost:3012/api/campaign-host/start` → `running: true`;
   - `curl -s -i localhost:3015/api/campaign-server/ping` → `protocol: 1`, a `serverId`, and an `X-OND-Server-Id` header with the same value;
   - `curl -s localhost:3015/api/campaigns` → 401;
   - `curl -s -H "X-OND-Campaign-Key: $K" localhost:3015/api/campaigns` → `[]`;
   - `curl -s localhost:3012/api/campaigns` → `[]` (through the host's own proxy);
   - `curl -s http://<LAN IP>:3012/api/campaign-host` → 403;
   - stop → `curl -s localhost:3012/api/campaigns` → 502 `refused`.
3. Restart the unit with `autoStart: true` saved → :3015 answers ping without a click, with the **same** `serverId` as before.

### Increment 7: Client connection helpers, server-id-guarded link clearing
**Status:** not active
**What:**
- Client wrappers for the new endpoints.
- A small pure util for classifying connection errors, version mismatches and the router instructions.
- `campaignRequest` passes the proxy's `code` and the upstream `serverId` through.
- Links remember which campaign server they belong to.
- The turn bar and the share hook clear a stale link only when the server that owns it says the campaign does not exist. The open sheet drops it from memory too, so it is not written back.
**Where:**
- `client/src/utils/campaignApi.js:12-26` (add `code` and `serverId` to every result)
- new `client/src/utils/campaignServer.js`
- new `client/src/utils/campaignServer.test.js`
- `client/src/utils/campaign.js:146-169` (`setLocalCampaignLink` gets a `serverId` parameter; new `dropStaleCampaignLink`) + `client/src/utils/campaign.test.js:156-200`
- `client/src/hooks/useCharacterSync.js:135-150` (also sync `campaignServerId`; listen for the same-tab event)
- `client/src/hooks/useCampaignShare.js:27`
- `client/src/components/CampaignTurnBar.jsx:15`, `:36-40`
- `client/src/pages/CharacterSheet.jsx:3782` (pass `campaignServerId` as a prop; no new `localStorage`/`fetch` in this file)
- `client/src/pages/CampaignView.jsx:61-66`, `:137`, `:161` (remember the server id from responses and pass it when linking)
**Details:**
- **`campaignRequest`** returns `{ ok, status, data, error, code, serverId }`:
  - `code = data?.code || ''`;
  - `serverId = res.headers.get('X-OND-Server-Id') || ''`;
  - `status 0` → `code: 'own-server-down'`, `error: 'Could not reach your own OND server. Is the app still running?'`.
- **API wrappers.** Add `campaignHostApi = { status, start(body), stop(), publicIp() }` and `campaignConnectionApi = { get, connect({ url, password }), check({ url, password }) /* PUT with dryRun: true */, test(), disconnect() }`. They reuse one internal `jsonRequest(method, path, body)` with the same never-throw contract. Its result also has `json: boolean`: true when the body parsed as JSON.
- `campaignServer.js` (pure):
  - `CONNECTION_CODES = new Set(['not-connected', 'refused', 'timeout', 'bad-address', 'unreachable', 'bad-password', 'too-many-attempts', 'busy', 'bad-reply', 'too-many-requests', 'not-ond', 'protocol', 'own-server-down'])` and `isConnectionProblem(r)`.
  - `connectionBanner(r, { hosting })`: the text CampaignView shows when polls fail, e.g.:
    - `refused`/`timeout`: "Lost the connection to the campaign server — the host stopped it or went offline. Retrying…";
    - `bad-password`: "The host changed the campaign server password. Reconnect on the Campaigns page.";
    - a host whose own server is stopped: "Your campaign server is stopped. Start it on the Campaigns page.";
    - `busy`: "The campaign server is busy. Retrying…".
  - `forwardingSteps({ port, lanAddress, platform })` → an array of short strings:
    - open the router's admin page;
    - forward TCP `port` to `lanAddress`, same port;
    - allow it through the firewall:
      - **Windows:** "Open Allow an app through Windows Firewall and make sure Node.js is ticked for the network type you are on (Private, or Public if Windows calls your network public)."
      - **Linux/firewalld:** `sudo firewall-cmd --add-port=<port>/tcp --permanent && sudo firewall-cmd --reload`;
    - give friends `<public IP>:<port>` and the password;
    - test from outside your home (a friend, or a phone on mobile data), because testing your own public address from inside often fails even when forwarding works;
    - if the router's WAN address differs from the public IP, the provider uses CGNAT and forwarding cannot work (Tailscale is the alternative, per answer #8).
  - `serverVersionMismatch(r, clientVersion)` where `r` is a `jsonRequest` result for `GET /api/campaign-host`. It is true when any of these hold (gotcha "The page and the server update separately"):
    - `r.status === 404`;
    - `r.status` is 2xx but `!r.json` (an old server's SPA catch-all answers 200 `index.html`, `server.js:319-324`);
    - `r.json` and `r.data.version` is missing or differs from `clientVersion`.

    It is false for `status 0` (that is `own-server-down`, a different message).
  - **`shouldClearCampaignLink(char, r)`** → true only when all hold:
    - `r.status === 404`;
    - `r.code === 'campaign-not-found'`;
    - `r.serverId` is a non-empty string;
    - `!char.campaignServerId || char.campaignServerId === r.serverId`.
- **Link storage** in `campaign.js`:
  - **`setLocalCampaignLink(storage, campaignId, characterId, fallbackChar, serverId = '')`:**
    - When linking the target, it writes `campaignId` and, when `serverId` is given, `campaignServerId`. The target is rewritten when either differs.
    - When clearing (non-target characters with that `campaignId`, or `characterId ''`), it removes **both** `campaignId` and `campaignServerId`.
    - The fallback-char write also stores `campaignServerId`.
    - Existing callers that pass four arguments behave exactly as today.
  - **`dropStaleCampaignLink(campaignId, { storage = localStorage, target = window } = {})`:** calls `setLocalCampaignLink(storage, campaignId, '')`, then `target.dispatchEvent(new CustomEvent('ond-campaign-link-cleared', { detail: { campaignId } }))`.
- **The open sheet.** In `useCharacterSync.js:135-150`:
  - The `storage` handler also copies `campaignServerId` alongside `campaignId` (add it, remove it), and its early return (`useCharacterSync.js:143`) returns `prev` only when **both** `campaignId` and `campaignServerId` are equal.
  - A second listener, for `ond-campaign-link-cleared`, runs `setChar(prev => prev?.campaignId === detail.campaignId ? <prev without campaignId and campaignServerId> : prev)`.
  - It uses no `writeLocal` and no `updatedAt` bump: the storage write already happened.
  - Without this, the `storage` event never fires in the same tab, and the sheet's next `updateChar` (`:153-159`) would write the link back.
  - Skip both when `isShared` (unchanged guard).
- **The two callers.** Shared sheets never reach either: both are gated by `!readOnly` in `CharacterSheet.jsx:349`/`:3781`.
  - `useCampaignShare.js:27`: before the existing `dead` marking, `if (shouldClearCampaignLink(c, r)) { dropStaleCampaignLink(c.campaignId); }`. Keep `dead.current = c.campaignId` for every 404/403/409 as today.
  - `CampaignTurnBar.jsx`:
    - add a `campaignServerId` prop (documented in the header comment at `:10`);
    - in the failure branch (`:36-40`), `if (shouldClearCampaignLink({ campaignServerId }, r)) { dropStaleCampaignLink(campaignId); return; }` (the sheet re-renders without `campaignId` and unmounts the bar); otherwise keep the 30 s back-off;
    - `CharacterSheet.jsx:3782` passes `campaignServerId={char.campaignServerId}`.
- **`CampaignView.jsx`:**
  - keep `serverIdRef = useRef('')`, set from every successful `campaignRequest` result's `serverId` (the load at `:85-110` and `refresh` at `:61-66`);
  - `:137` relinks when `local.campaignId !== id || (serverIdRef.current && local.campaignServerId !== serverIdRef.current)`, and passes `serverIdRef.current` as the 5th argument;
  - `:161` passes it too;
  - unlink/leave (`:165`, `:168`) are unchanged (clearing removes both fields).
**Verify:** `cd client && npx vitest run src/utils/campaignServer.test.js src/utils/campaign.test.js` passes. Tests cover:
- `isConnectionProblem` for each code, and false for a 404 `Campaign not found`;
- the `connectionBanner` texts per code;
- `forwardingSteps` includes the port and the LAN address, and its Windows line mentions "Allow an app through Windows Firewall" and "Public", switched by `platform`;
- `serverVersionMismatch`: 404 → true; **200 with `json: false` → true**; missing `version` → true; a different version → true; the same version → false; status 0 → false;
- **`shouldClearCampaignLink`:**
  - 404 + `campaign-not-found` + `serverId 'S1'` with `char.campaignServerId 'S1'` → true;
  - the same with no `char.campaignServerId` (an Atlas-era link) → true;
  - `char.campaignServerId 'S2'` → false;
  - status 401, 429, 502, 503 and 0 with that code → false;
  - 404 without a `code` → false;
  - 404 with `code: 'bad-join-code'` → false;
  - 404 + code but `serverId ''` → false;
- `setLocalCampaignLink` with a `serverId` stores `campaignServerId`; clearing removes both fields; the 4-argument form leaves `campaignServerId` absent (existing tests at `campaign.test.js:156-200` still pass);
- `dropStaleCampaignLink` with a fake storage and an `EventTarget` clears the link and dispatches `ond-campaign-link-cleared` with the `campaignId`.

Also:
- `rg -n "dropStaleCampaignLink|shouldClearCampaignLink" client/src --glob '!*.test.js'` shows the definitions plus the calls in `useCampaignShare.js` and `CampaignTurnBar.jsx`, and nothing else.
- `rg -n "localStorage|fetch\(" client/src/pages/CharacterSheet.jsx` shows no new lines compared with `git diff` (only the prop was added).
- `npx vite build` succeeds.

### Increment 8: Campaigns page host/join UI and connection-lost messages
**Status:** not active
**What:** The Campaigns page shows **Host a campaign server** and **Join a campaign server** when not connected (or when the saved connection was rejected), and a connection bar (with Stop/Disconnect) when connected. CampaignView, SharedSheet and the turn bar say what went wrong instead of mentioning MongoDB.
**Where:**
- new `client/src/components/CampaignServerPanel.jsx`
- `client/src/pages/Campaigns.jsx:22-35`, `:41-69`, `:71-100`, `:102-116`
- `client/src/pages/CampaignView.jsx:61-82`, `:179-190`, `:252`
- `client/src/pages/SharedSheet.jsx:41-43`
- `client/src/components/CampaignTurnBar.jsx:38`
**Details:**
- `CampaignServerPanel.jsx` exports `HostPanel`, `JoinPanel` and `ConnectionBar`, **all at module scope** (critical bug #1).
  - `HostPanel`:
    - port via **`NumInput`** (default from status, else 3005; Number.isNaN parsing);
    - password `type="password"` with a Show toggle; placeholder "Leave blank to keep the saved password" when `hasPassword`;
    - an "Start automatically when OND starts" checkbox;
    - Start/Stop;
    - the status line (running on port N / stopped / error text, including the `port-in-use`/`port-denied` sentences verbatim);
    - LAN address list with interface names;
    - a **Show public IP** button (calls `publicIp()` only on click) that then shows `formatHostAddress(ip, port)` with a select-on-focus read-only input (clipboard is not guaranteed on http: gotcha "a clipboard write is not a guarantee");
    - the `forwardingSteps` list;
    - "Use a password you do not use anywhere else — it travels unencrypted."
  - `JoinPanel`: address (placeholder `1.2.3.4:3005`), password, **Test** and **Connect**.
    - **Test** calls `campaignConnectionApi.check({ url, password })` (`dryRun`: nothing saved, the current connection untouched).
    - **Connect** calls `connect`, which saves on success.
    - The `error` text from the server is shown verbatim.
    - When the saved connection is `rejected`, the address field is prefilled with the saved `url`.
  - `ConnectionBar`: "Connected to `<url>`" + Disconnect. When hosting: "Hosting on port N" + Stop.
- `Campaigns.jsx`:
  - On mount, load `campaignConnectionApi.get()` + `campaignHostApi.status()`. If `serverVersionMismatch(hostStatus, VERSION)`, show the restart hint and skip the rest.
  - Not configured, **or configured but `rejected`** → render the two panels (with a "The host changed the password" line when rejected) and **not** the campaign list or the New/Join buttons.
  - Configured → `ConnectionBar` + today's list.
  - Switch the three direct `fetch('/api/campaigns…')` calls (`:23`, `:50`, `:79`) to `campaignRequest` so `code` and the messages flow through.
  - A list failure with `isConnectionProblem` shows `r.error` plus a "Change server" link back to the panels.
- `CampaignView.jsx`:
  - `refresh` counts consecutive failed polls where `isConnectionProblem(r)`. At 2 or more it shows `connectionBanner(r)` above the tabs. The first success clears it.
  - Replace the 503 MongoDB hint at `:183-187` with: `loadStatus` ∈ {502, 503, 504} or a connection code → `r.error` + a link to `/campaigns`.
  - Keep the `changeSeq` stale-poll rule untouched (gotcha "A poll that was in flight during a local action is stale").
- `SharedSheet.jsx:42`: drop the 503 database text and show `r.error`.
- `CampaignTurnBar.jsx:38`: the comment says "no campaign server, or the campaign is gone" instead of "no database". Behaviour stays as Increment 7 left it (stale-link clear, else 30 s back-off).
- Do **not** add any `localStorage.setItem`/`fetch` to `CharacterSheet.jsx` (shared-sheet read-only rule).
**Verify:**
- `cd client && npx vite build` succeeds.
- `rg -n "MongoDB|shared database|Settings → Database" client/src/pages/CampaignView.jsx client/src/pages/SharedSheet.jsx client/src/pages/Campaigns.jsx client/src/components/CampaignTurnBar.jsx` returns nothing.
- `rg -n "fetch\('/api/campaigns" client/src` returns nothing.
- `rg -n "^function (HostPanel|JoinPanel|ConnectionBar)|^export function (HostPanel|JoinPanel|ConnectionBar)" client/src/components/CampaignServerPanel.jsx` finds all three at column 0 (module scope).
- UI check on an isolated instance (built `client/dist` served by the PORT=3012 unit from Increment 5, **started with `--setenv=MONGODB_URI=`**, browser at `http://localhost:3012`):
  - Campaigns shows the two panels;
  - Join → Test with `127.0.0.1:3019` shows the `refused` sentence and `<scratch>/a-conn.json` is not created;
  - Start with port 3015 and password `correct horse` → the bar says "Hosting on port 3015";
  - the LAN address is listed;
  - New Campaign works;
  - Stop → opening the campaign shows the connection banner within ~6 s.

### Increment 9: Remove MongoDB everywhere else
**Status:** not active
**What:** Delete every remaining Mongo piece: server endpoints, routes, models, seeds, scripts, the dependency, the Settings Database tab, and the Database data source in Spells/Equipment. Reword the comments that still mention Mongo.
**Where** (line numbers are as of plan writing; Increments 5–6 shift `server.js`, so locate each block by its content):
- `server/server.js`:
  - remove `:3` (mongoose), `:20` (mongoConnect) and `:22-43` (`dbProblem`, `connectDatabase`);
  - remove `:16-18` + `:121-122` + `:125` (the spells/equipment/homebrew routers) and `:112-116` (`requireDb`);
  - remove `:217-317` (upload-data and both `/api/config/database` routes);
  - replace the startup branch `:339-354` with a plain `startServer()` (+ `maybeAutoStart`);
  - `/api/health` (`:127-136`) → `{ status: 'ok', version: APP_VERSION }` (`Home.jsx:82-86` only checks that it answers).
- **delete** `server/routes/spells.js`, `server/routes/equipment.js`, `server/routes/homebrew.js`
- **delete** `server/models/Character.js`, `Equipment.js`, `Homebrew.js`, `Spell.js` (the `server/models/` folder is then empty, so remove it)
- **delete** `server/mongoConnect.js`, `server/mongoConnect.test.js`
- **delete** `server/seed-cantrips.js`, `seed-equipment.js`, `seed-level1.js` … `seed-level9.js` (9 files), `seed-magic-items.js`, `seed-missing.js`, `seed-racial-abilities.js`
- **delete** `server/update-descriptions.js`
- **delete** `server/build-local-json.js`: it parses the seed files (`:10-40`) and cannot run without them. `client/src/data/*.json` becomes the only source of the built-in data.
- **comment/test-name rewording** (these files stay; each line trips gate 1 below):
  - `server/initiative.js:1`: "Pure functions over plain data (no mongoose, no …" → "(no express, no file access, …" (keep the rest of the sentence's meaning);
  - `server/campaignSheets.js:2`: "(no mongoose, no express)" → "(no express)";
  - `server/campaignSheets.js:9`: the sentence about MongoDB/Mongoose treating `.`/`$` in keys → say the sheet is stored as JSON text so any key survives and the size check is simple;
  - `server/campaignSheets.test.js:32`: rename the test from "keys MongoDB dislikes survive because the sheet is text" to "keys with `.` and `$` survive because the sheet is text" (the assertions stay);
  - `server/routes/homebrewInbox.js:5`: "deliberately NOT behind requireDb" → "Read-only: the inbox is plain files, and homebrew itself is local-first." (keep the `HOMEBREW_INBOX_DIR` sentence).
- `server/package.json`: `cd server && npm uninstall mongoose` (updates the tracked `server/package-lock.json`). `dotenv`, `cors`, `multer` and `express` stay.
- `client/src/pages/Settings.jsx`: remove `:276-394` (all db state + `testServerConnection`, `saveServerSettings`, `uploadToDb`, `chooseDataSource`), the `database` entry at `:445`, the tab body `:872-1114`, and the now-unused `VERSION` import `:1`. Fix the `:269` comment.
- `client/src/pages/Spells.jsx`: drop the `useLocal` state (`:72`), the DB fetch branch (`:94-125`), the `requestIdRef`/`controllerRef` refs and the unmount effect that only served the DB fetch (`:80-84`, `:136-141`), the DB POST branch (`:178-191`), and `SpellForm`'s `useLocal` prop (`:243`, `:581-589`, keeping the local text).
- `client/src/pages/Equipment.jsx`: drop `:93` and the DB branch `:103-122`. The empty state at `:332` becomes "No equipment matches these filters."
- `client/src/pages/CharacterSheet.jsx:382`: remove the dead `useLocalData` state.
- Launchers: **no change needed.** Verified: no Mongo/`.env` handling in `start.sh`/`start.bat`, and the `start.sh:196` dotenv comment stays true. `node --test scripts/launchers.test.js` must still pass.
**Details:**
- The build does **not** catch undefined variables, so the grep gates below are mandatory.
- Leave `server/.env` and repo-root `atlas-credentials.env` alone: user data with real credentials, gitignored.
- Stale `ond-data-source`/`ond-db-uri` keys in browsers are simply never read again. No cleanup code.
**Verify:**
1. `rg -n -i "mongoose|mongodb|mongoConnect|requireDb|dbProblem|MONGODB_URI|upload-data|config/database" server client/src --glob '!node_modules'` returns nothing. At plan time its hits outside the deleted files were `server.js`, `package.json`, `initiative.js`, `campaignSheets.js`, `campaignSheets.test.js`, `routes/homebrewInbox.js`, `Spells.jsx`, `Settings.jsx`, `Equipment.jsx` and `CampaignView.jsx` (the last is handled in Increment 8).
2. `rg -n "useLocal|setUseLocal|useLocalData|ond-data-source|ond-db-uri|dbUri|dbStatus|setDbStatus|maskedUri|uploadToDb|uploadResult|chooseDataSource|dataSource|testServerConnection|saveServerSettings|showDbUri|api/spells|api/equipment|api/homebrew[^-]" client/src` returns nothing.
3. `ls server/models server/routes/spells.js server/mongoConnect.js server/build-local-json.js server/seed-level1.js 2>&1` reports every one missing.
4. `node --test server/*.test.js server/campaignServer/*.test.js scripts/*.test.js` passes.
5. `cd client && npx vitest run && npx vite build` passes.
6. `git status --short server/.env atlas-credentials.env` prints nothing (both untouched and still ignored).
7. **End-to-end (isolated ports; see Verification §E2E)**: all cases there pass.

### Increment 10: Docs, README and changelog (CLAUDE.md change proposed, not applied)
**Status:** not active
**What:** Bring every doc in line with the new design and record the release notes under `## vX.X.X — Unreleased`. No version bump (that happens at push time: v1.12.0, minor). The `CLAUDE.md` rule change is **proposed only**.
**Where:**
- `CHANGELOG.md:29`
- `Docs/architecture.md`
- `Docs/server.md`
- `Docs/known-patterns-and-gotchas.md`
- `Docs/client-pages.md`
- `Docs/client-components.md`
- `Docs/client-context-hooks-utils.md`
- `README.md:11`, `:18-19`, `:66-76`, `:91`
- `CLAUDE.md:30`: **needs the user's confirmation. The executor must NOT edit `CLAUDE.md`.** The orchestrator raises the proposed wording (under "Docs & changelog") with the user and applies it only after a yes. `CLAUDE.md:30` is a binding project rule: it currently forbids writing equipment/spells to "the MongoDB database", and after this change that database no longer exists.
- set this plan's **Status** to Done (v1.12.0) after release
**Details:** See "Docs & changelog" below for the exact content.
**Verify:**
- `rg -n -i "mongo|atlas|mongoose|seed-|build-local-json|ond-data-source|ond-db-uri|Database tab" Docs/architecture.md Docs/server.md Docs/client-pages.md Docs/client-components.md Docs/client-context-hooks-utils.md README.md` returns only intentional historical mentions (each one says "removed in v1.12.0"). `CLAUDE.md` is deliberately not in this list.
- `git diff --name-only` does not list `CLAUDE.md`.
- `Docs/known-patterns-and-gotchas.md` has the new sections listed below.
- `CHANGELOG.md`'s Unreleased block has Added/Changed/Removed entries.

## Rules & data notes

No D&D rules change. Ruleset (2014/2024) is untouched. Campaign rules that must survive the port unchanged:
- initiative ordering, ties and turn stepping (`server/initiative.js`);
- the `{ from }` double-press guard;
- refresh-never-links (409);
- linked-only sheet listing (`linkedSheets`);
- the avatar handshake (`avatarSig`/`needAvatar`/`hasAvatar`);
- roll-log positional `after=<id>`;
- the `PUT /:id` field whitelist.

Timestamps are now all made by the host's clock, but keep the id-based `after=` logic anyway: the gotcha still holds for anything a client stamps.

Roll `tag` values are free text from the client (`'Short Rest'`, `'Level Up'`, `''` today). The server only trims and caps them (20 characters).

## Risks & gotchas

- **Exposing a port to the internet.** Mitigations built into the plan:
  - auth before body parsing;
  - 8 MB body cap (413), plus the existing size caps in `cleanSheetUpload`;
  - string caps in `model.js` and count caps (campaigns, players, sessions, 200 rolls);
  - failure back-off per address (IPv6 per /64) plus a request cap;
  - a scrypt concurrency gate with a bounded wait queue (503 `busy`);
  - Node header/request timeouts and `maxConnections`;
  - no CORS, no static files, no other routes;
  - ids validated by regex before any filesystem use, `playerName` never in a path, `resolveInside` backstop;
  - generic 500s;
  - `x-powered-by` off.

  Anyone with the password can still delete campaigns or spam rolls, as with Atlas. The password is the trust boundary.
- **Stale-password lockout.** After the host changes the password, every open poller on a player's machine still has the old one: CampaignView every 3 s, the turn bar every 2.5–30 s, SharedSheet, `useCampaignShare` re-sends and the Campaigns list. Naively each is a failure, the address escalates to a 1-hour block, and then the player's reconnect with the *new* password gets 429 before it is even checked. Two layers stop this:
  - the host ignores repeats of an identical wrong password (Increment 2);
  - the player's proxy stops forwarding after the first rejection (Increment 5).

  Keep both. Removing either brings the lockout back for players with several tabs or an older client. Note that in the E2E setup every client, including the host's own proxy, is `127.0.0.1`, so a block there would also lock out the host; the E2E password-change step checks this.
- **Stale-link clearing must stay conservative.** A link is cleared only by `shouldClearCampaignLink`: 404 + `campaign-not-found` + an upstream `X-OND-Server-Id` + a matching or absent `campaignServerId`.
  - The proxy must never synthesise that header.
  - The app's catch-all 404 and the join-code 404 must never carry `campaign-not-found`.
  - Clearing must go through `dropStaleCampaignLink`, so the open sheet drops the link from memory. Otherwise its next save writes the link back: the `storage` event does not fire in the same tab.
  - Shared (read-only) sheets never clear anything: both callers are gated by `!readOnly`.
- **Lock re-entrancy.** The store's mutex is a promise chain and is not re-entrant. Inside `exclusive` only `tx.*` may be used. The `AsyncLocalStorage` guard turns a mistake into an immediate error instead of a hung server, and the Increment 1 test keeps it that way.
- **The password travels in plain text over HTTP** (base64 is encoding, not encryption), and campaign data is unencrypted on the wire. Acceptable for a friends' D&D table; the UI says not to reuse a password. See Open questions for an HMAC follow-up.
- **The connection file stores the password in plain text** on each player's machine (`server/data/campaign-connection.json`, gitignored), like a saved Wi-Fi password. This includes **the host's own machine**: when the host starts with a typed password, the host's connection file holds that password in plain text right next to `config.json`, which holds only the scrypt hash. The hash protects against a leaked `config.json` alone, not against someone who can read the whole `server/data/` folder. Say so in `Docs/server.md`.
- **`requireLocal` cannot see through `vite --host`.** A LAN device browsing a dev server started with `vite --host` reaches :3001 through Vite's proxy, so it arrives from 127.0.0.1 with `Host: localhost`. The launchers never pass `--host`; document this in the gotcha rather than adding code.
- **Every player must update to v1.12.0.** A v1.11 app talks to Atlas and cannot see the new server. The reverse also holds: a v1.12 page with an un-restarted v1.11 server gets 200 `index.html` (or a 404 when `client/dist` is absent) from `/api/campaign-host`, and the UI shows the restart hint (gotcha "The page and the server update separately").
- **Atlas-era links** are cleared on this device the first time the connected server says 404 `campaign-not-found` for them (they have no `campaignServerId`). Until then the turn bar backs off and rolls fail silently, as today. Links made on another host (a different `campaignServerId`) are kept.
- **Spells and equipment added in Database mode lived only in Atlas.** After this change the Spells/Equipment pages use the built-in JSON plus local homebrew only. Anything a user had POSTed to `/api/spells` is no longer visible. The changelog says so.
- **Campaigns are unusable from the UI between Increment 5 and Increment 8** (old route gone, new panels not yet built). Acceptable because nothing ships mid-build. Do not push or release between those increments.
- **Windows file replacement.** `rename` over an open file can throw `EPERM`/`EBUSY` (antivirus/indexer), hence the retry loop. `git reset --hard` (Check Updates) does not touch untracked, gitignored `server/data/campaign-server/`.
- **Router/ISP/OS realities** that the app cannot fix and the instructions must name:
  - firewalld on Fedora/Nobara blocks inbound by default;
  - Windows Firewall: Node.js must be allowed for the active network type (Private, or Public if Windows classed the network as public);
  - Windows reserved port ranges (Hyper-V/WSL/Docker) make some ports fail with `EACCES`; the `port-denied` text points at `netsh interface ipv4 show excludedportrange protocol=tcp`;
  - hairpin NAT (testing your own public IP from inside fails);
  - CGNAT (forwarding impossible);
  - dynamic public IPs.
- **Mongoose stamped sub-document `_id`s silently.** Every push into `players`, `sessions`, `rollLog` and `encounter.combatants` must go through `withId`/the model constructors, or the tracker breaks (`currentId` is an `_id`; gotcha "Whose turn it is is a combatant id"). The Increment 3 test gate checks this.
- **Smoke tests must not reach Atlas.** Until Increment 9 removes the Mongo branch, `server.js` still reads `MONGODB_URI` from `server/.env` via `dotenv`. Every `systemd-run` line passes `--setenv=MONGODB_URI=`. `dotenv` does not override an already-defined key, even an empty one.
- **Preserve:**
  - shared sheets never write (`known-patterns-and-gotchas.md:464-473`);
  - `setLocalCampaignLink` is the only writer of `campaignId` (and now `campaignServerId`); `dropStaleCampaignLink` goes through it;
  - `changeSeq` stale-poll drops;
  - `express.json({ limit: '10mb' })` on :3001 (CLAUDE.md);
  - the existing cross-site guard;
  - `HOMEBREW_INBOX_DIR`-style env overrides for tests;
  - `server/.env` and `atlas-credentials.env` untouched.
- **Grep after renames and deletions.** The build doesn't catch undefined identifiers (CLAUDE/planner rule). The Increment 9 gates are mandatory.
- **Node ≥ 18 required.** Needed for global `fetch`, `AbortSignal.timeout` and `server.closeAllConnections` (18.2). The launchers install the current LTS; this machine has v24.

## Verification

**Unit gates (all increments):**
- `node --test server/*.test.js server/campaignServer/*.test.js scripts/*.test.js`
- `cd client && npx vitest run && npx vite build`

**E2E on isolated ports.** Never use the user's localStorage at :5173, their `server/data/characters` real files, their `server/.env` connection, or Atlas. Follow the memory note "E2E testing on an isolated port".
1. `cd client && npx vite build`. Each test server serves `client/dist`, so each browser origin has its own localStorage.
2. Make a scratch dir, `S=<scratchpad>/cs-e2e`. Start two app servers. `MONGODB_URI=` is harmless after Increment 9 and keeps this safe if it is ever run earlier:
   ```
   systemd-run --user --unit=ond-e2e-a --working-directory=<repo>/server --setenv=MONGODB_URI= --setenv=PORT=3012 --setenv=OND_CAMPAIGN_DIR=$S/a-cs --setenv=OND_CAMPAIGN_CONNECTION_FILE=$S/a-conn.json --setenv=HOMEBREW_INBOX_DIR=$S/inbox $(command -v node) server.js
   systemd-run --user --unit=ond-e2e-b --working-directory=<repo>/server --setenv=MONGODB_URI= --setenv=PORT=3013 --setenv=OND_CAMPAIGN_DIR=$S/b-cs --setenv=OND_CAMPAIGN_CONNECTION_FILE=$S/b-conn.json --setenv=HOMEBREW_INBOX_DIR=$S/inbox $(command -v node) server.js
   ```
3. Headless browser A at `http://localhost:3012` (host), browser B at `http://localhost:3013` (player). Seed one `local-` character in each origin's localStorage (`local-` ids never touch `server/data/characters`). Set `ond-player-name` to `DM` and `Pip`. Stub `window.confirm`/`alert`.
4. Cases, with expected results:
   - A: Campaigns → Host: port **3015**, password `correct horse` → "Hosting on port 3015"; LAN address listed. **Show public IP** is pressed once at most (it calls an outside service); skip it in automated runs.
   - A: New Campaign "Test" → card with a join code.
   - B: Join panel, `127.0.0.1:3015` + `wrong pass` → Connect → "Wrong password." and nothing saved (`$S/b-conn.json` absent).
   - B: `127.0.0.1:3019` (nothing listening) → **Test** → the `refused` message; `$S/b-conn.json` still absent.
   - B: `10.255.255.1:3015` (non-routable) → the `timeout` message within ~10 s.
   - B: `127.0.0.1:3015` + the right password → connected; the list shows "Test".
   - B: join with the code; link the character → A's Players tab shows Pip's card with HP/AC within ~3 s, and **View Sheet** opens read-only with the portrait loaded (`<img>` through B's/A's proxy). After it, B's localStorage has no `ond-char-shared-…`/`ond-layout-shared-…` keys, and B's character has `campaignServerId` equal to `$S/a-cs/config.json`'s `serverId`.
   - A: Start Encounter; B rolls Initiative on its sheet → the order on A updates; Next Turn from both at once advances once.
   - B: roll 3 times → A's Rolls tab shows 3 entries, each with the roller's portrait.
   - B: take a Short Rest and roll a Hit Die → A's Rolls tab shows the entry with tag `Short Rest`.
   - A: Stop → within ~6 s B's CampaignView shows "Lost the connection to the campaign server…"; A: Start (blank password = saved) → the banner clears on the next poll.
   - A: Stop, then Start with a new password `new horse 22` → B's next poll shows the "host changed the password" banner.
   - **Stale-password soak:** B leaves CampaignView (and a character sheet tab with the turn bar) open for **60 s** with the old password still saved. Then:
     - `curl -s localhost:3012/api/campaigns` on A still answers (the host's own proxy, same `127.0.0.1`, is not blocked);
     - B → Campaigns shows the Join panel with the address prefilled;
     - B reconnects with `new horse 22` → connected (no 429), and the list loads.
   - **Stale link:** in B's localStorage, set the character's `campaignId` to `000000000000000000000000` and remove `campaignServerId`, then open its sheet and wait until the stored character has neither `campaignId` nor `campaignServerId` (≤ 10 s). Then change HP on the sheet (saves via `updateHp`) and change any other field (saves via `updateChar`), re-read `ond-char-<id>`: it must still have neither field (this is what proves the `ond-campaign-link-cleared` listener works). Repeat with `campaignServerId: 'someotherserver'` → after 10 s and an HP change, both fields are still there.
5. Security checks with curl against :3015 and :3012 (`K=$(printf 'new horse 22' | base64)`):
   - `curl -i 127.0.0.1:3015/api/campaigns` → 401 `no-password`;
   - `curl -i 127.0.0.1:3015/api/characters` → 401 (unauthenticated) / 404 (with `-H "X-OND-Campaign-Key: $K"`);
   - `curl -i -H "X-OND-Campaign-Key: $K" '127.0.0.1:3015/api/campaigns/..%2F..%2Fconfig'` → 404;
   - `head -c 9000000 /dev/zero | curl -i -X PUT --data-binary @- 127.0.0.1:3015/api/campaigns/x/sheets` → 401 at once;
   - the same wrong key 20 times → all 401, never 429; then send new distinct wrong keys one at a time until one answers 429 with `Retry-After`; that must happen within 5 keys (earlier steps already counted failures; the exact threshold is checked by the Increment 2 unit test). Run this last, or wait out the block afterwards, because it blocks 127.0.0.1 for a minute;
   - `curl -i http://<LAN IP>:3012/api/campaign-host` → 403;
   - `curl -i -H 'Origin: http://evil.example' localhost:3012/api/campaigns` → 403;
   - `cat $S/a-cs/config.json` has `hash`/`salt`/`serverId` and neither `correct horse` nor `new horse 22`.
6. Cleanup: `systemctl --user stop ond-e2e-a ond-e2e-b`. `git status` shows no changes under `server/data/` and the real `server/data/campaign-server/` was never created (`ls server/data`).

## Docs & changelog

**CHANGELOG.md**, under `## vX.X.X — Unreleased`:
- `### Added`
  - **Host campaigns on your own computer.** On the Campaigns page, the DM (or anyone) presses **Start Campaign Server**, picks a port (3005 by default) and a password, and forwards that port on their router. The page shows the port, your computer's network address, your public address (when you press Show public IP) and short router and firewall steps. Friends enter your address and the password under **Join a campaign server**, and everything works as before: join codes, shared character sheets, the initiative tracker and the roll log. The campaigns are saved on the host's computer.
  - **Clear connection messages:** wrong password, nothing listening at that address (the server is stopped or the port is forwarded to the wrong computer), no answer at all (port not forwarded, firewall, or host offline), a mistyped address, and too many wrong passwords. If the host stops the server mid-session, the campaign page says so and reconnects by itself once it is back. If the host changes the password, open pages stop retrying the old one, so reconnecting with the new password works straight away.
  - Optional: start the campaign server automatically when OND starts.
- `### Changed`
  - **Campaigns no longer use MongoDB.** Everyone in a group needs this version. Campaigns from the old shared database are not carried over; start a new one on the host. A character still linked to an old campaign is unlinked on your device the first time the campaign server says that campaign does not exist.
- `### Removed`
  - The Settings → Database tab (MongoDB connection string, Test Connection, "Upload Data to Database") and the Database data source for the Spells and Equipment pages. They always use the data built into the app. Spells or items that were added while the Database source was selected were saved only in the shared database, so they are gone; re-create them as homebrew if you still need them.
  - The MongoDB seed scripts, `build-local-json.js`, `update-descriptions.js` and the `mongoose` dependency. A `MONGODB_URI` line left in `server/.env` is ignored and can be deleted.

**Docs/** (update these files only):
- `architecture.md`:
  - Tech Stack: Express (no Mongoose); campaigns = a host-run JSON-file campaign server.
  - Project Structure: `server/campaignServer/`; remove `models/`, `seed-*.js`, `build-local-json.js`.
  - Replace "Database Mode (Optional)" with "Campaign server": two servers in the host's process, every player's :3001 proxies `/api/campaigns`, loopback-only control, the files under `server/data/campaign-server/`, the `serverId` and `X-OND-Server-Id`.
  - Rewrite the Campaigns "Deployment shape" paragraph and the `mutateCampaign` mention in "Initiative".
  - Key Design Decisions: "No authentication" → "No accounts; the campaign server is protected by one password".
- `server.md`:
  - Rewrite the `server.js` section (routes, guards, new endpoints `/api/campaign-host*` and `/api/campaign-connection*` including `dryRun` and `rejected`, `/api/health` shape, the JSON 404 for unknown `/api/*`).
  - Delete the MongoDB Connection, `mongoConnect.js`, Models (Spell/Equipment/Homebrew/Campaign/CampaignSheet), spells/equipment/homebrew route, Seed Scripts and `build-local-json.js` sections.
  - Keep the character-shape block that `Character.js` documented, as a plain "Character shape" reference, since the model file is deleted.
  - Add sections for:
    - `campaignServer/model.js` (record shape, caps, free-text roll `tag`, `campaignNotFound`);
    - `store.js` (layout, atomic writes, tmp cleanup on load, the `exclusive(tx)` lock and its re-entrance guard, avatar-before-record);
    - `auth.js` (base64 key header, failed-digest memory, in-flight dedupe, `busy`, `/64` keys);
    - `rateLimit.js`;
    - `app.js` (mounted routes, order, `X-OND-Server-Id`);
    - `host.js` (`config.json` fields incl. `serverId`, port errors);
    - `routes.js` (the endpoint tables moved from the old campaigns section, the `code` values; drop `mutateCampaign`/VersionError/E11000 text; `POST /:id/sessions` kept without a client caller);
    - `campaignProxy.js` (error codes table, the rejected flag, response header/size/redirect limits);
    - `campaignConnection.js`;
    - `localOnly.js`;
    - `netInfo.js`;
    - `publicIp.js`.
  - Note that the host's own `campaign-connection.json` holds its password in plain text next to the hashed `config.json`.
  - Update `campaignSheets.js`: `cleanAvatarUrl` no longer keeps `/uploads/`.
- `known-patterns-and-gotchas.md`:
  - Replace `:475-486` with **"Campaigns: one host runs the campaign server; every player's own server proxies to it"**. Rules:
    - all mutations go through `store.mutate`/`exclusive`, and inside `exclusive` only `tx.*` (the mutex is not re-entrant);
    - every sub-document gets an `_id` via the model helpers;
    - ids are 24-hex strings, validated before any path;
    - never accept a whole campaign back (keep);
    - turn = combatant id, with `{ from }` (keep);
    - background refresh never links (keep);
    - stale-poll drop (keep);
    - keep `after=<id>` even though the host stamps times;
    - players on different versions: v1.12 is incompatible with v1.11;
    - a local link is cleared only via `shouldClearCampaignLink` + `dropStaleCampaignLink` (404 + `campaign-not-found` + upstream server id + matching/absent `campaignServerId`), never on network errors/401/429/5xx, and the proxy never invents `X-OND-Server-Id`.
  - Replace the `querySrv` section (`:407-415`) with **"A campaign-server connection problem must always come with a reason"**:
    - the proxy's `describeFetchError` codes, also used by `testConnection`;
    - Connect tests with the same ping + whoami path the proxy uses and saves only on success; Test uses `dryRun`;
    - add a code + sentence for any new failure;
    - keep the "page and server update separately" bullet, now checked via `/api/campaign-host`'s `version`, and note that an old server answers unknown `/api/*` with 200 `index.html`.
  - Add **"The campaign server is exposed to the internet"**:
    - auth before the body parser;
    - nothing but `/api/campaign-server/*` and `/api/campaigns/*` may ever be mounted on it;
    - no CORS;
    - generic 500s;
    - `remoteAddress` only, never `X-Forwarded-For`; IPv6 per /64;
    - the scrypt digest cache and its reset on a password change;
    - **a repeated identical wrong password must not count**, and the proxy stops forwarding after a rejection. Both exist so stale pollers cannot lock a player out after a password change.
  - Add to "Server: ids from the URL…" (`:385-390`): the proxy, connection and host-control endpoints are loopback-only + Host-header-checked (DNS rebinding), and the reason (the stored password). Also the known `vite --host` blind spot.
  - Campaign sharing (`:470`): `/uploads/` portraits are inlined by the uploader's own proxy, and the campaign server refuses them. Drop the "16 MB per document" wording. Keep "store the sheet as JSON text", with the new reason (size checks + compatibility).
  - Remove `ond-data-source` and `ond-db-uri` from the localStorage keys (`:443`, `:453`).
  - Rewrite Critical #6 (`:249-254`) and "Seed scripts delete only their own records" (`:395-396`) as one historical line: seeds removed in v1.12.0; `client/src/data/*.json` is the source of the built-in data.
  - Weapon damage (`:328`): the reason no longer mentions `seed-magic-items.js`; the JSON is the source now and saved characters depend on the read-time sanitising.
  - Cantrip scaling (`:584`): the DB seeds no longer exist; the `'cantrip'` sentinel only survives in `Spells.jsx`'s form option and is mapped to `''` on save.
  - "Never build a RegExp…" (`:5-13`): drop the server-route/database-mode sentences.
  - Add the campaign server's own JSON limit (8 MB) and the proxy's 16 MB response cap to "Express JSON Limit".
- `client-pages.md`:
  - `Campaigns.jsx` (`:150-154`): host/join panels (Test = dry run), connection bar, rejected state, restart hint.
  - `CampaignView.jsx` (`:156-166`): the connection banner; the server id remembered on link.
  - `SharedSheet` (`:169-172`): error text.
  - `Settings.jsx` (`:181-187`): 2 tabs, no Database.
  - Spells/Equipment: local data only.
- `client-components.md`:
  - new `CampaignServerPanel.jsx` (HostPanel/JoinPanel/ConnectionBar props);
  - `CampaignTurnBar` (`:112`): the new `campaignServerId` prop; "no campaign server / campaign gone"; clears a stale link via `dropStaleCampaignLink`.
- `client-context-hooks-utils.md`:
  - `campaignApi.js` (`:227-232`): the `code` and `serverId` fields, `campaignHostApi`, `campaignConnectionApi` (incl. `check`);
  - new `campaignServer.js` section (incl. `shouldClearCampaignLink`, `serverVersionMismatch`);
  - `campaign.js`: `setLocalCampaignLink`'s `serverId` parameter, `campaignServerId`, `dropStaleCampaignLink` and its `ond-campaign-link-cleared` event;
  - `useCharacterSync`: the same-tab clear listener and `campaignServerId` sync;
  - `useCampaignShare`: the stale-link clear.
- `start-bat.md`: no change (launchers untouched; verified).
- `README.md`: features line (`:11`, "requires MongoDB" → "hosted by one player"), the stack (`:18-19`), the "Offline-First / Optional MongoDB" section (`:66-76`) → "Campaigns: host or join a campaign server", the structure (`:91`).
- **`CLAUDE.md:30`: proposal for the user, not an executor step.** The orchestrator asks the user before anything changes, because it is a binding project rule. Proposed wording: "**Do not save equipment or spell lists to the campaign server.** The only exception is what a shared character sheet needs: the read-only copy of a character shared with a campaign, including the homebrew items and spells that character uses." Drop the Upload Data/seed-script sentence (both are gone).

## Open questions — answers used (2026-11-29)

These recommendations were shown to the user, who replied "just continue on". The build proceeds with them; the user can override any of them:

1. Proxy through each player's own :3001, connection in the gitignored server file.
2. Plain-text password header for v1; HMAC-signed requests are a later follow-up, not in this plan.
3. Loopback-only proxy is fine; a second LAN device runs its own app.
4. No Settings mirror of the host panel; the Database tab is removed.
5. Auto-start kept, default off.
6. Delete `build-local-json.js` with the seeds.
7. Stale `char.campaignId` links: clear the local link only on a definite 404 for that campaign from a reachable, authenticated server (never on a network error, 401 or 429). **Implemented in Increments 3, 4, 5 and 7** via `code: 'campaign-not-found'`, the host's `serverId`/`X-OND-Server-Id`, `campaignServerId` on the link, and `shouldClearCampaignLink`.
8. CGNAT hint names Tailscale in one line as the alternative.

**Still needs the user:** the `CLAUDE.md:30` rewrite (Increment 10). It changes a binding project rule, so it is applied only after the user confirms the wording.

### Original questions

1. **Proxy instead of the browser-held connection in the brief.** The plan recommends routing campaigns through each player's own :3001, with `{ url, password }` stored in a gitignored server file rather than localStorage (reasons under Approach: error messages, `<img>` portraits, no CORS/browser network policy). Confirm, or say if you want the direct browser → campaign-server design (it needs CORS and a capability token for portraits, and gives poorer error messages).
2. **Plain-text password on the wire.** v1 sends it in a header over HTTP. A follow-up could sign each request with an HMAC so the password never travels (needs server time from `/ping` to avoid cross-machine clock comparisons). Worth doing now, later, or never?
3. **Loopback-only proxy.** A second device on a player's LAN that opens that player's `:3001` page (for example a tablet) cannot use campaigns through it; it has to run its own app. Fine?
4. **Settings mirror.** The plan removes the Database tab and does **not** mirror the host panel in Settings (one UI, no drift). Want a small "Campaign server" section there too?
5. **Auto-start** is included, default off. Keep it, or drop it to save scope?
6. **`build-local-json.js` is deleted with the seeds.** The two bundled JSON files become the only copy of the built-in spells and equipment. Fine, or keep the seed files as plain data (no Mongo code) so the generator survives?
7. **Stale Atlas-era `char.campaignId` links** stay on characters and fail quietly against the new server. Leave them, or clear a link once the connected server answers 404 for it?
8. **CGNAT hint.** The instructions say forwarding cannot work behind CGNAT. Should they also name a VPN alternative (e.g. Tailscale, whose address then works as the "host address"), or stay neutral?
