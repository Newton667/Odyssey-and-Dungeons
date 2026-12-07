# Server Reference

The app's own server (`server/server.js`, one per player, port 3001) and — on the player who hosts —
the campaign server it can start (`server/campaignServer/`). MongoDB, Mongoose, the seed scripts and
`build-local-json.js` were removed in v1.12.0; a `MONGODB_URI` line in `server/.env` is ignored
(`dotenv` stays, for `PORT`).

## server.js (~205 lines)
Express entry point.

**Setup:**
- `express.json({ limit: '10mb' })` — Handles base64 character portraits
- CORS enabled for all origins
- Serves built client from `../client/dist` in production
- Static file serving for uploads

**Routes mounted:**
- `/api/characters` → routes/characters.js
- `/api/campaign-connection` → `createConnectionRouter` (campaignConnection.js) *(behind `requireLocal`)*
- `/api/campaigns` → `createCampaignProxy` (campaignProxy.js) *(behind `requireLocal`)* — forwarded to the saved campaign server
- `/api/campaign-host` → `createHostRouter` (campaignHostRoutes.js) *(behind `requireLocal`)*
- `/api/homebrew-inbox` → routes/homebrewInbox.js *(read-only files)*
- `/api/local-monsters` → routes/localMonsters.js *(behind `requireLocal`)* — this computer's own Monster Manual import
- **unknown `/api/*` → 404 `{ error: 'Not found' }` (JSON)**, before the SPA catch-all — a newer page asking for an endpoint this server does not have gets a recognisable answer, never `index.html` (servers before v1.12 still answer 200 `index.html`; the client's `serverVersionMismatch` handles that)

**Middleware / guards:**
- **Same-site guard** (before body parsing): a state-changing `/api` request (anything but GET/HEAD/OPTIONS) is refused with 403 unless `originAllowed(req)` (localOnly.js): no `Origin`, or the Origin's host equals the request `Host`, or is this machine's own address (localhost / an interface IP). Needed because `cors()` is open and the server listens on all interfaces; "this machine" is allowed because the Vite proxy shorthand uses `changeOrigin`.
- **`requireLocal`** (localOnly.js) on the campaign proxy, the connection endpoints and the host-control endpoints: loopback peer **and** a localhost `Host` header (DNS rebinding) **and** `originAllowed`, for every method. They act with the password stored on this machine.
- **`process.on('unhandledRejection')`** logs instead of letting Node exit; `app.listen` prints a clear message and exits on `EADDRINUSE`.
- The startup `git config --global --add safe.directory` only adds the path when it isn't already listed.
- On startup, after `app.listen`, `campaignHost.maybeAutoStart()` starts the campaign server when the host chose "Start automatically"; a failure is logged (`Campaign server did not start: …`) and this server keeps running.

**Special Endpoints:**
- `POST /api/upload` — Multipart image upload (multer, field name `image`, 5MB limit, jpg/jpeg/png/gif/webp only). Returns `{ url: '/uploads/...' }`. No client code calls it any more (portraits are data URLs); kept, out of scope.
- `GET /api/health` — `{ status: 'ok', version }`. `version` is read from `client/src/version.js` when the server starts. `Home.jsx` only checks that it answers.
- `GET /api/check-update` — Runs `git fetch origin main`; `updateAvailable` is true only when HEAD is **strictly behind** `origin/main` (ancestor and `rev-list --count HEAD..origin/main` > 0). Ahead/diverged → `updateAvailable: false` plus a `note`.
- `POST /api/pull-update` — Fetches, returns 409 unless strictly behind (never discards local commits), then `git reset --hard origin/main` and runs `node scripts/ensure-deps.js` asynchronously (10-minute timeout). A failed install returns 500 `{ ok: false, error, output }`. Untracked, gitignored `server/data/campaign-server/` and `campaign-connection.json` are untouched.

**Campaign connection** (`/api/campaign-connection`, loopback-only; campaignConnection.js):

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/campaign-connection` | `{ configured, url, rejected }` — never the password |
| PUT | `/api/campaign-connection` | `{ url, password, dryRun? }` → `normalizeServerUrl`, then `testConnection` (ping + whoami, the same path the proxy uses). Failure → 400 `{ ok: false, code, error }`; success → `{ ok: true, url, version, serverId }`. **`dryRun: true` saves nothing and leaves `rejected` alone** (Join's Test button); without it the connection is saved (which clears `rejected`). Bad address → 400 `bad-url`, empty password → 400 `no-password`, both before any test |
| POST | `/api/campaign-connection/test` | Tests the saved connection, **ignoring** `rejected`; clears `rejected` on success (the host may have changed the password back) |
| DELETE | `/api/campaign-connection` | Forget the connection |

**Campaign host** (`/api/campaign-host`, loopback-only; campaignHostRoutes.js):

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/campaign-host` | `{ running, port, hasPassword, autoStart, error, addresses: [{ address, iface }], platform, version }` — never the hash. The client compares `version` with its own (restart hint) |
| POST | `/api/campaign-host/start` | `{ port, password?, autoStart? }` → status. With a typed password the host's own connection is saved as **`http://127.0.0.1:<port>`** (not `localhost`, which can resolve to `::1` and would get a different rate-limit key). Errors keep their status: 400 (`bad-port`, `bad-new-password`, `no-password` "Choose a password."), 409 (`already-running`, `port-in-use`, `port-denied`) A blank password on a new port moves the own connection to the new port with the saved password, but only when it is exactly `http://127.0.0.1:<previous own port>`; any other connection (a friend's, or another server reached through 127.0.0.1) is never touched. |
| POST | `/api/campaign-host/stop` | → status |
| GET | `/api/campaign-host/public-ip` | `{ ip }` or 502 with the "search what is my IP" sentence. **Only called when the user presses Show public IP** (contacts an outside service) |

---

## Campaign server (`server/campaignServer/`)

The host's campaign server: a second HTTP server in the host's Node process, on its own port
(default 3005), reachable from the internet once the host forwards the port. Tests:
`node --test server/campaignServer/*.test.js`.

### campaignServer/model.js
Record rules, pure. `newId()` (12 random bytes hex — the old ObjectId shape), `newServerId()` (32 hex), `ID_RE = /^[a-f0-9]{24}$/`.
- `newCampaign(body, existingJoinCodes, { randomInt }?)` — whitelists `name` (required, ≤ 120), `setting` (≤ 120), `dmName` (≤ 80), `description` (≤ 5000), `status` (`active|paused|completed`), `notes` (≤ 200 000), `imageUrl` (≤ 2000); `players` only from `[{ playerName, role }]`, each with `_id` + `joinedAt`; `sessions: []`, `rollLog: []`, an empty `encounter`, `createdAt`/`updatedAt`, a unique 6-character `joinCode` (`crypto.randomInt` over `A-Z0-9`).
- `cleanEditable(body)` — the `PUT /:id` whitelist with the same caps (an empty `name` or a bad `status` → 400).
- `newPlayer`, `newSession(body, n)` (`xpAwarded` finite ≥ 0), `newRoll(body)` (**`tag` is free text**, trimmed, ≤ 20 characters, `''` when not a string; `avatarUrl` through `cleanRollAvatar`; the host stamps `timestamp`), `withId(obj)`.
- Caps: `MAX_CAMPAIGNS 50`, `MAX_PLAYERS 50`, `MAX_SESSIONS 1000`, `ROLL_LOG_MAX 200`, `LIVE_ROLLS 50`.
- `HttpError(status, message, code = '')`; `campaignNotFound()` → 404 `Campaign not found`, code `campaign-not-found` — the single source of that code, and the only answer a client may clear a local link for.

**Campaign record** (`campaigns/<id>.json`):
```js
{
  _id, name, setting, dmName, description, status, notes, imageUrl,
  joinCode,                  // 6 chars, unique on this server
  players: [{ _id, playerName, characterId, characterName, role: 'dm'|'player', joinedAt }],
  sessions: [{ _id, sessionNumber, date, summary, xpAwarded }],
  rollLog: [{ _id, playerName, characterName, avatarUrl, label, formula, total, tag, timestamp }],  // last 200
  encounter: {               // initiative tracker; rules in server/initiative.js
    active, round,           // round 0 = still rolling, nobody's turn yet
    currentId,               // the combatant whose turn it is, by _id — never an index
    combatants: [{ _id, name, kind: 'player'|'npc', playerName, initiative: Number|null, bonus, order }],
    startedAt
  },
  createdAt, updatedAt
}
```

**Shared-sheet record** (`sheets/<campaignId>/<sheetId>.json`, one per (campaign, player); the portrait in `<sheetId>.avatar.txt`):
```js
{ _id, campaignId, playerName, characterId, characterName,
  summary: { race, classLabel, level, currentHp, maxHp, temporaryHp, armorClass, initiativeBonus, passivePerception, speed, conditions },
  sheetJson,      // the character as JSON TEXT (no portrait, no notes)
  homebrewJson,   // the homebrew items/spells that character uses, as JSON text
  avatarSig, hasAvatar, charUpdatedAt, createdAt, updatedAt }
```

### campaignServer/store.js
`createCampaignStore(dir, { fs }?)` → `{ load, listCampaigns, getCampaign, createCampaign, deleteCampaign, mutate, exclusive, listSheets, getSheet, findSheetByPlayer, upsertSheet, deleteSheets, getAvatar }`. Nothing is created until `load()`.
- **Layout:** `<dir>/campaigns/<id>.json`, `<dir>/sheets/<cid>/<sid>.json`, `<dir>/sheets/<cid>/<sid>.avatar.txt` (the portrait apart, so HP refreshes never rewrite up to 2 MB). Paths only from validated 24-hex ids; `playerName` is never part of a file name; `resolveInside` refuses anything outside `dir`.
- **Atomic writes** (`writeFileAtomic` / `writeJsonAtomic`, also used by host.js and the connection store): `<file>.tmp-<pid>-<rand>`, write, `fsync`, close, `rename` — retried up to 5× on Windows `EPERM`/`EBUSY`/`EACCES`; the tmp file is removed on failure.
- **One lock:** a promise-chain mutex. `exclusive(async tx => …)` runs a critical section; `tx` has the unlocked `getCampaign`/`createCampaign`/`deleteCampaign`/`mutate`/`upsertSheet`/`deleteSheets` (+ reads). Public mutators are one-liners over `exclusive`. The mutex is **not re-entrant**: a public mutator (or `exclusive`) called inside a critical section rejects at once with `store: use tx inside exclusive` (an `AsyncLocalStorage` flag) instead of hanging the server. Reads come from memory without the lock.
- **Deleting a campaign:** the campaign file goes first and the campaign is dropped from memory before its `sheets/<id>/` folder is removed (with `maxRetries`). A folder Windows will not let go of (EBUSY) is only logged; it can no longer let a later `mutate` write the campaign back, and `load()` removes sheet folders whose campaign **file** is gone (an unreadable campaign file keeps its sheets for recovery).
- `tx.mutate(id, fn)` clones the campaign, runs `fn(draft)`, writes nothing when unchanged or when `fn` throws, stamps `updatedAt`, writes, **then** replaces the cache. Unknown id → `campaignNotFound()`.
- `tx.upsertSheet` — `updatedAt` strictly increasing (`?ifNewer=` compares by equality); `set.avatarUrl` (when given) is written or removed **before** the record.
- `load()` deletes leftover `*.tmp-*` files first, then reads every campaign and the sheet summaries (`sheetJson`/`homebrewJson` are read from disk by `getSheet`); a corrupt file is logged and skipped, never rewritten.

### campaignServer/auth.js
- `encodeKey(pw)` / `decodeKey(header)` — the `X-OND-Campaign-Key` header is **base64 of the UTF-8 password** (Node refuses non-Latin-1 header values); an empty decode counts as missing.
- `hashPassword(pw)` → `{ algo: 'scrypt', salt, hash, N: 16384, r: 8, p: 1 }`; `verifyPassword` (async scrypt + `timingSafeEqual`; a length mismatch is `false`); `validateNewPassword` (8–200 characters, not only spaces).
- `clientKey(req)` — `req.socket.remoteAddress` only (never `X-Forwarded-For`), `::ffff:` stripped, IPv6 grouped per **/64**.
- `createAuthenticator({ getRecord, limiter, now, verify, maxWaiting = 32 })` → `{ middleware, reset }`. Order: (1) no key → 401 `no-password` (not counted); (2) a key this client already got wrong (its **failed-digest memory**: ≤ 8 SHA-256 digests per client, ≤ 10 000 clients, 1 h) → 401 `bad-password` at once, no scrypt, not counted — before the block check; (3) blocked → 429 `too-many-attempts` + `Retry-After` + `retryAfter`; (4) no password set → 503 `not-ready`; (5) the verified-digest cache → `limiter.reset`, `next()`; (6) the same (client, key) already being checked → share that result (**in-flight dedupe**); (7) scrypt behind a gate of 2 with ≤ `maxWaiting` queued, else 503 `busy` + `Retry-After: 1`; failure → `limiter.fail` + remember the digest + 401, success → `limiter.reset` + cache + `next()`. `reset()` (password changed) clears the cache and the failed memory.
- Only **distinct** wrong passwords count toward a block: that is what stops a player's stale pollers locking them out after the host changes the password (the proxy's `rejected` flag is the other half).

### campaignServer/rateLimit.js
`createFailureLimiter({ max: 5, windowMs: 600000, baseBlockMs: 60000, maxBlockMs: 3600000, now })` → `{ fail, reset, blockedFor, size }` — 5 failures in 10 minutes block for 1 minute, doubling per block in a row up to 1 hour; pruned, ≤ 10 000 entries. `createRequestLimiter({ perMinute: 600, now })` → `hit(key)` (true when over). `reset` (a correct password) clears the count and any block but **keeps the strikes**, so a guesser sharing a real player's address (CGNAT, same household) still sees the block double.

### campaignServer/app.js
`createCampaignServerApp({ store, authenticator, requestLimiter, version, serverId })`, in this order:
1. `X-OND-Server-Id: <serverId>` on **every** response (401/429/404 included);
2. request cap per `clientKey` → 429 `{ code: 'too-many-requests', error: 'Too many requests from your address. Wait a minute.' }` + `Retry-After`;
3. `GET /api/campaign-server/ping` → `{ app: 'ond-campaign-server', protocol: 1, version, serverId }` (no password);
4. the authenticator — **before** the body parser, so an unauthenticated 8 MB body is never parsed;
5. `express.json({ limit: '8mb' })`;
6. `GET /api/campaign-server/whoami` → `{ ok: true, serverId }`;
7. `/api/campaigns` → routes.js;
8. 404 `{ error: 'Not found' }` (no code);
9. errors: 413 `{ error: 'Too large' }`, 400 for bad JSON, else 500 `Server error` — never `err.message`.
No CORS, no static files, `x-powered-by` and ETags off.

### campaignServer/host.js
`createCampaignHost({ dir = OND_CAMPAIGN_DIR || server/data/campaign-server, version, onStarted, appPort })` → `{ status, start, stop, maybeAutoStart, serverId, httpServer }`; `listenErrorBody(code, port)`.
- **`config.json`:** `port`, `autoStart` (default off), `password: { algo, salt, hash, N, r, p }`, `serverId` — made once with `newServerId()` and **never changed** (not on restart, password change or port change).
- `start({ port, password, autoStart })`: 409 `already-running` while running; port an integer 1024–65535 and not the app's own `PORT`; a typed password → `validateNewPassword` + `hashPassword` + atomic save + `authenticator.reset()`; no password and none saved → 400 `Choose a password.`; then `store.load()`, `http.createServer`, `headersTimeout 10000`, `requestTimeout 30000`, `maxConnections 100`, `listen(port)` on every interface. Two overlapping starts: the second gets `already-running` (a `starting` flag). A failed `listen` puts the previous `config.json` back (a new password that never went live is not kept). The host keeps **one store** for its whole life and reuses it across restarts, so handlers still finishing after a Stop share the lock with the next Start.
- Listen errors: `EADDRINUSE` → `port-in-use` "Port N is already in use by another program. Pick another port."; `EACCES` → `port-denied` "This computer refused to open port N. Pick another port. On Windows some ports are reserved by the system (Hyper-V, WSL, Docker); "netsh interface ipv4 show excludedportrange protocol=tcp" lists them."
- `stop()` closes the server and every connection. `status()` → `{ running, port, hasPassword, autoStart, error }` — never the hash.
- The failure and request limiters live on the host object, so stop/start does not clear a block.

### campaignServer/routes.js
`createCampaignRouter(store)` — every campaign endpoint (tables below). `router.param` checks `:id`/`:sheetId`/`:cid` against `ID_RE`; a bad `:id` answers `campaign-not-found`, bad sheet/combatant ids keep their own texts with no code. Join's unknown code → 404 `Campaign not found. Check your join code.`, code `bad-join-code`; "Player not found in campaign", "Shared sheet not found" and "Combatant not found" carry no code. `POST /` and `POST /join` run inside `exclusive` (the count and the join codes are read under the lock); leave and unlink each do the player change and the sheet removal in **one** `exclusive`. Errors: `HttpError` → `{ error, code? }`, anything else → 500 `{ error: 'Server error' }` + a log line on the host.

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/campaigns` | List all campaigns |
| GET | `/api/campaigns/:id` | Get single campaign |
| POST | `/api/campaigns` | Create campaign (auto-generates a unique join code; 409 `Too many campaigns on this server.` at 50) |
| PUT | `/api/campaigns/:id` | Update campaign |
| DELETE | `/api/campaigns/:id` | Delete campaign |
| POST | `/api/campaigns/join` | Join campaign (body: `joinCode`, `playerName`, `characterId?`, `characterName?`) — looked up by join code, no `:id` |
| POST | `/api/campaigns/:id/leave` | Remove a player from the campaign (body: `playerName`, required: a missing or blank name is a 400, because `deleteSheets(id, undefined)` means every sheet; `/unlink` checks it the same way) — also deletes their shared sheet and takes them out of a running encounter |
| POST | `/api/campaigns/:id/unlink` | Stop sharing (body: `playerName`, `characterId?`): clears the player's character, deletes their shared sheet, takes them out of a running encounter. They stay a member. With `characterId`, does nothing unless that is the linked character (sent when a character is deleted) |
| PATCH | `/api/campaigns/:id/player` | Update a player's linked character (body: `playerName`, `characterId?`, `characterName?`) |
| POST | `/api/campaigns/:id/sessions` | Add session log entry (auto-numbers `sessionNumber`, max 1000). Kept for API completeness — no client calls it today (the Sessions tab only reads) |
| POST | `/api/campaigns/:id/rolls` | Add roll to shared roll log (trims to last 200); answers `{ roll }`. `tag` is free text, trimmed, ≤ 20 characters (`'Short Rest'`, `'Level Up'`, `''`); the host stamps `timestamp` |
| GET | `/api/campaigns/:id/rolls` | Get rolls (`?since=` timestamp for polling, else last 50) |
| GET | `/api/campaigns/:id/players` | Get player list |
| GET | `/api/campaigns/:id/live` | Everything the campaign page refreshes, in one request: `{ players, rolls, sheets, encounter }`. `?after=<roll _id>` returns only the rolls that come after that one **by position in the log** (all of the last 50 when the id is unknown) — never by timestamp (the host stamps rolls now, but the rule stays). `sheets` only includes copies whose player is still linked to that character. `no-store` |

**Shared character sheets** (validation: `server/campaignSheets.js`)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/campaigns/:id/sheets` | Summaries only — no sheet body, no portrait; only copies whose player is still linked to that character |
| PUT | `/api/campaigns/:id/sheets` | Share or refresh the caller's character (body: `playerName, characterId, characterName, summary, sheet, homebrew, charUpdatedAt, avatarSig, avatarUrl?, link?`). 403 unless `playerName` is a member. **`link: true`** makes it the player's character (sent only by the campaign page's picker). **Without it the call is a refresh and is accepted only for the character already linked — 409 otherwise.** The whole handler runs under the store's lock, so no post-save re-check is needed. In a running encounter the player's combatant name and modifier follow; the campaign file is only written when something actually changed. Answers `{ sheet, needAvatar }` |
| GET | `/api/campaigns/:id/sheets/:sheetId` | The whole copy: `{ …, character, homebrew }`. `?ifNewer=<updatedAt>` → `{ unchanged: true }` |
| GET | `/api/campaigns/:id/sheets/:sheetId/avatar` | The portrait as an image with `Cache-Control: private, max-age=86400` and `nosniff` (or a 302 to its web link; 404 when none). Cacheable — the page asks with `?v=<avatarSig>` |

*Portrait handshake:* the body always carries `avatarSig`. `avatarUrl` present → stored (the fingerprint is kept even when the image is refused — too large, not a raster image — so it is not re-sent on every refresh; `hasAvatar` says whether there is an image). Absent and the stored fingerprint matches → kept. Absent and different → `needAvatar: true`, and the client sends it again with the image. The portrait file is written **before** the sheet record, so a failed write never leaves an `avatarSig` claiming an image that is not there. An `/uploads/…` path is inlined by the uploader's own proxy (`campaignProxy.js`); the campaign server itself refuses such paths (`cleanAvatarUrl`).

**Initiative** (rules: `server/initiative.js`; every answer is the encounter in turn order: `{ active, round, currentId, combatants: [{ _id, name, kind, playerName, initiative, bonus, hp?, maxHp?, ac?, monsterRef? }] }`. The last four appear only on creatures that have them, so an old client sees the old shape. `monsterRef` is a pointer `{ edition, key }`, and the campaign server never stores monster data)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/campaigns/:id/encounter` | Current encounter (`active: false` + empty when none) |
| POST | `/api/campaigns/:id/encounter/start` | Start with every member who has a character (modifier from their shared sheet); every combatant gets an `_id` (`withId`). A running encounter is left alone unless `{ restart: true }` |
| POST | `/api/campaigns/:id/encounter/end` | End and clear |
| POST | `/api/campaigns/:id/encounter/combatants` | `{ name, count?, initiative?, bonus?, hp?, ac?, monsterRef? }` adds creatures (1–20, numbered, sharing the initiative), or `{ playerName }` puts that member's character in. `hp` is one number for every copy or a per-copy array (extra entries ignored, missing copies get none); `maxHp` starts equal to `hp`. Everything is cleaned (`cleanHp` 0–9999, `cleanAc` 0–99, `cleanMonsterRef`), and keys are stored only when set. 409 when no encounter runs |
| PATCH | `/api/campaigns/:id/encounter/combatants/:cid` | `{ initiative?, name?, bonus?, hp?, maxHp?, ac? }` — `initiative: null` clears it; `hp`/`maxHp`/`ac` apply to creatures (`kind: 'npc'`) only, `null` clears |
| DELETE | `/api/campaigns/:id/encounter/combatants/:cid` | Remove; if it was their turn, the turn passes on. An id that is already gone answers the encounter (200) |
| POST | `/api/campaigns/:id/encounter/initiative` | A player's own roll: `{ playerName, initiative, bonus?, force? }`. Adds their character if it is not in the fight. **Does nothing, with 200, when no encounter runs** — the sheet calls it on every Initiative roll. Once turns are under way, an initiative that is already set is kept unless `force: true` (the tracker's own Reroll / typed value); a stray Initiative click on the sheet must not re-sort the order mid-fight |
| POST | `/api/campaigns/:id/encounter/next` · `/prev` | Step the turn. `{ from }` names the turn the caller saw; if the turn has already moved, nothing happens (a double press advances once). 409 when no encounter runs |

---

## Each player's side

### campaignProxy.js
`createCampaignProxy({ connections, uploadsDir, fetchImpl })` → the router at `/api/campaigns` (behind `requireLocal`). Forwards method + `req.originalUrl` to the saved `url` with `X-OND-Campaign-Key: encodeKey(password)`, the JSON body for non-GET/HEAD, `redirect: 'manual'`, and a timeout of 30 s for `PUT …/sheets` (`timeoutFor`), 10 s otherwise. Before forwarding `PUT /:id/sheets`, an `/uploads/` `avatarUrl` is inlined from this machine's uploads folder (`inlineUpload`, 1.5 MB cap).

| Answer | When |
|--------|------|
| 503 `not-connected` | no saved connection |
| 401 `bad-password` (local) | the saved password was rejected earlier — **answered without contacting the host** until new credentials are saved |
| 502 `refused` / 504 `timeout` / 502 `bad-address` / 502 `unreachable` | `describeFetchError` (connection refused; connect timeout or abort; DNS failure; host/network unreachable, or anything else with the raw code in brackets) |
| 502 `bad-reply` | a reply over 16 MB (`Content-Length` or streamed), or a 3xx whose `Location` is not an absolute http(s) URL |
| the host's status + body | everything else, with limits: `Content-Type` only `application/json` or `image/(png|jpeg|gif|webp)` (else `application/octet-stream`), always `nosniff`; `Cache-Control`, `Retry-After`, `X-OND-Server-Id` passed through |

An upstream 401 with `code: 'bad-password'` calls `connections.markRejected(gen)` (the generation the request left with) and passes through. **The proxy never sets `X-OND-Server-Id` itself**: its own answers carry none, so they can never clear a local link.

### campaignConnection.js
- `createConnectionStore(file = OND_CAMPAIGN_CONNECTION_FILE || server/data/campaign-connection.json)` → `{ get, set, clear, generation, isRejected, markRejected(gen), clearRejected }`. Atomic writes; `generation` and `rejected` are memory only; `set`/`clear` bump the generation and clear `rejected`; `markRejected` is ignored for an old generation.
- **The file holds the password in plain text** (like a saved Wi-Fi password). That includes **the host's own machine**: when the host starts with a typed password, its connection file holds it in plain text right next to `campaign-server/config.json`, which holds only the scrypt hash. The hash protects against a leaked `config.json` alone, not against someone who can read the whole `server/data/` folder.
- `describeFetchError(err, url)` → `{ status, code, error }` (table above). `testConnection({ url, password }, fetchImpl)` → `{ ok: true, version, serverId }` or `{ ok: false, code, error }`: ping (8 s) → `not-ond` / `protocol`, then whoami → `bad-password` / `too-many-attempts` / `too-many-requests` / `busy` / `not-ready`; thrown errors through `describeFetchError`.
- `createConnectionRouter({ connections, testConnection })` — the `/api/campaign-connection` endpoints (above).

### campaignHostRoutes.js
`createHostRouter({ host, connections, lookupPublicIp, lanAddresses, platform, version })` — the `/api/campaign-host` endpoints (above).

### localOnly.js
`isThisMachine(hostname, interfaces)`, `originAllowed(req)` (the cross-site guard), `isLoopbackPeer(req)` (127.0.0.1, ::1, ::ffff:127.0.0.1), `isLocalHostHeader(req)` (localhost, 127.0.0.1, [::1]), `requireLocal` → 403 `{ error: 'Only this computer can do that.' }`. Known blind spot: a LAN device browsing a dev server started with `vite --host` reaches :3001 through Vite's proxy (from 127.0.0.1, `Host: localhost`) and cannot be told apart; the launchers never pass `--host`.

### netInfo.js
`lanAddresses(interfaces)` → `[{ address, iface }]` (IPv4, not internal, not 169.254.*, private ranges first, virtual adapters after physical); `normalizeServerUrl(input, defaultPort = 3005)` (accepts `1.2.3.4`, `1.2.3.4:3005`, `http://host:3005/`, `name.duckdns.org`, `[2001:db8::1]:3005`, `https://…`; refuses other schemes, `user@`, paths and queries); `formatHostAddress(ip, port)` (brackets IPv6).

### publicIp.js
`lookup(fetchImpl)` — `https://api.ipify.org?format=json`, then `https://ipv4.icanhazip.com`, 5 s each, must be IPv4; else `PUBLIC_IP_ERROR`.

---

## Character shape
`routes/characters.js` stores characters as raw JSON files and validates nothing against a schema. This is the shape `CharacterCreate.jsx`/`CharacterEdit.jsx`/the sheet read and write (kept from `server/models/Character.js`, removed in v1.12.0 — it was only ever a reference):
```js
{
  name: String (required),
  race: String,
  class: String,
  subclass: String,
  level: Number (default: 1, 1-30),
  background: String,
  alignment: String,
  experiencePoints: Number (default: 0),
  levelingMethod: String,       // 'milestone' | 'xp' (default: 'milestone')

  // Multiclassing
  classes: [{ class: String, subclass: String, level: Number }],

  // Physical description
  age: String, height: String, weight: String,
  eyes: String, hair: String, skin: String,
  faith: String,

  // Ability Scores (full names)
  abilityScores: { strength, dexterity, constitution, intelligence, wisdom, charisma },
  abilityBonuses: { strength, …, charisma } (misc per-ability bonuses, default 0; layered on top of abilityScores),

  // Combat
  maxHp: Number (default: 10),
  currentHp: Number (default: 10),
  temporaryHp: Number (default: 0),
  armorClass: Number (default: 10),        // auto-recomputed by the sheet from equipped armor
  acBonus: Number (default: 0),            // misc AC modifier added to the calc
  acOverride: Number (default: null),      // fixed AC that replaces the calc when set
  speed: Number (default: 30),
  initiative: Number (default: 0),
  initiativeBonus: Number (default: 0),    // misc initiative modifier
  proficiencyBonus: Number (default: 2),
  hitDice: String (default: 'd8'),
  hitDiceRemaining: Number (default: 1),
  deathSaveSuccesses: Number (default: 0),
  deathSaveFailures: Number (default: 0),

  // Proficiencies
  skillProficiencies: [String],
  skillExpertise: [String],
  savingThrowProficiencies: [String],
  toolProficiencies: [String],
  languages: [String],

  // Equipment & inventory
  equipment: [String],          // flat array of item names
  equippedItems: [String],
  ammo: Map<String, Number>,    // { "Arrows": 20, ... }
  gold: Number (default: 0),
  currency: { cp, sp, ep, gp, pp },
  attunedItems: [String],       // max 3

  // Spells
  spellcastingAbility: String,
  spellSlots: Map<String, { total, used }>,
  usedSpellSlots: Map<String, Number>,   // slots used per level
  preparedSpells: [String],

  // Features & traits
  feats: [String],
  features: [String],
  traits: String,               // personality traits
  ideals: String,
  bonds: String,
  flaws: String,
  notes: String,

  // Homebrew levels 21+
  homebrewLevels: Map<String, [String]>,

  // State
  inspiration: Boolean (default: false),   // Heroic Inspiration
  activeConditions: [String],
  customResistances: [String],
  customImmunities: [String],
  customVulnerabilities: [String],

  // Progression / campaign
  levelChoices: Map<String, Object>,       // choices made at each level
  campaignId: String,           // the campaign this character is linked to (24-hex), set only by setLocalCampaignLink
  campaignServerId: String,     // the campaign server that link was made on (its serverId); absent on pre-v1.12 links
  avatarUrl: String,            // '/uploads/...' path (not base64)

  // Settings
  trackAmmo: Boolean (default: true),
  // timestamps: createdAt, updatedAt
}
```


---

## Routes

### routes/characters.js (~117 lines)
Character CRUD with local JSON file backend.

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/characters` | List all characters (reads from `data/characters/` dir) |
| GET | `/api/characters/:id` | Get single character by ID |
| POST | `/api/characters` | Create new character (saves as JSON file) |
| PUT | `/api/characters/:id` | Full update character |
| PATCH | `/api/characters/:id` | Partial update (HP, conditions, etc.) |
| DELETE | `/api/characters/:id` | Delete character JSON file |

**Storage:** `server/data/characters/{id}.json` — one file per character.

**Id safety:** `router.param('id')` rejects ids not matching `/^[A-Za-z0-9_-]+$/` (400), and `charFile(id)` resolves the path and refuses anything outside `data/characters/`. Express decodes `%2F` in params, so without this `..%2F..%2Fpackage` reached files outside the folder. POST and PUT set `_id` **after** spreading the body, so a body `_id` can't desync the stored id from the filename.

### initiative.js
Pure turn-order rules, no express, no file access. Tests: `node --test server/initiative.test.js`.
- `sortCombatants(list)` — highest initiative first; not rolled (`null`) last; entries that are not objects are dropped; ties → higher modifier, then whoever was added first. (The rulebooks leave ties to the DM and the players; the DM can always type a different number.)
- `advanceTurn(enc, dir)` → `{ currentId, round }` — no turn yet → top of the order, round 1; forward off the end → top, round + 1; backward off the top → bottom, round − 1, never before round 1; an unknown `currentId` restarts from the top without counting a round.
- `turnAfterRemoval(enc, id)` — the pointer only moves when it was that combatant's turn
- `playerCombatants(players, sheets)`, `npcNames(name, count, existingNames)` (never collides with a name already in the fight), `encounterView(enc)` (what the API sends; `hp`/`maxHp`/`ac`/`monsterRef` only when set), `cleanInitiative` (−99…999 or `null`), `cleanBonus`, `cleanName`.
- `cleanHp` (whole number 0–9999), `cleanAc` (0–99): blank, boolean or non-finite → `null`. `cleanMonsterRef(v)` → exactly `{ edition, key }` with `edition` in `MONSTER_REF_EDITIONS` (`'2014' | '2024' | 'homebrew' | 'mm2014'`) and `key` trimmed to 1–80 characters, else `null`.

### campaignSheets.js
Pure validation for shared sheets (no express). Tests: `node --test server/campaignSheets.test.js`.
- `cleanSheetUpload(body)` → `{ ok, value }` / `{ ok: false, error }` — strips an `avatarUrl` embedded in the sheet, serialises sheet and homebrew to text, caps sizes (sheet 1.5 MB, 200 homebrew entries), builds the summary from a fixed field list.
- `cleanAvatarUrl` — keeps embedded **raster** images (png/jpeg/gif/webp — not SVG, which can carry script and is served back from this origin) and http(s) links; anything else → `''`. **`/uploads/` paths are no longer kept** (v1.12.0): the uploader's own proxy inlines them before sending, so the campaign server never serves a file path. `UPLOAD_PATH_RE` stays exported for the proxy.
- `parseAvatar(avatarUrl)` → bytes + mime, a redirect target, or `null`. `cleanRollAvatar` — a roll may carry a short link, never a `data:` URL.
- **Why JSON text:** a character carries maps keyed by item and feature names (`ammo`, `featureUses`, `levelChoices`) — `"Arrows, +1"`, `"$x"`; as text every key survives untouched and the size check is one string length.

### routes/homebrewInbox.js + homebrewInbox.js
The homebrew inbox: JSON files in `server/data/homebrew-inbox/` (or `HOMEBREW_INBOX_DIR`) that the Homebrewer page imports (client `utils/homebrewInbox.js`). Item files are gitignored (`server/data/homebrew-inbox/*.json`), so updates (`git reset --hard`) leave them alone; the folder's `README.md` documents the format.

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/homebrew-inbox` | `{ entries: [{ id, hash, item }], errors: [{ file, error }] }`, `Cache-Control: no-store` |

`readInbox(dir)` reads every `*.json` (skipping names starting with `_` or `.`, and files over 1 MB). A file holds one item or an array; the id is the file name without `.json`, plus `#<n>` for array entries; `hash` is a sha1 of the item's JSON. Never throws: a missing folder is empty, bad JSON and non-object entries go to `errors`. Validation is the client's (`sanitizeImported`). Tests: `node --test server/homebrewInbox.test.js`. Check files the way the page will with `node scripts/homebrew-inbox-check.mjs`.

### routes/localMonsters.js + localMonsters.js
The user's own Monster Manual (2014) import: `server/data/local-monsters/mm2014.json`, written by `scripts/monsters/import-mm2014.mjs` (gitignored, with its `mm2014-report.md`). **This computer only.**

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/local-monsters` | `{ present, entries, error? }`, `Cache-Control: no-store`. Mounted behind `requireLocal`: another device, or a non-localhost `Host`, gets 403 "Only this computer can do that." |

`readLocalMonsters(dir)` (`OND_LOCAL_MONSTERS_DIR` overrides the folder) never throws:
- no file → `{ present: false, entries: [] }`;
- a JSON array → `{ present: true, entries }`;
- unreadable, not an array, or over 20 MB → `{ present: true, entries: [], error }`.

**Never mount this on the campaign server** (`campaignServer/app.js`), which is reachable from the internet. An app server older than this feature answers the JSON 404, which the client treats as "no local monsters". Tests: `node --test server/localMonsters.test.js`.
