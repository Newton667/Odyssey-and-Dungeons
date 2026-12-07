# OND Architecture Overview

## Tech Stack
- **Frontend**: React 18 + Vite + React Router
- **Backend**: Express.js (no database; MongoDB/Mongoose were removed in v1.12.0)
- **Campaigns**: a campaign server one player hosts from their own app — JSON files on the host, one password, every player's own server proxies to it
- **3D Dice**: Three.js + Cannon.js physics engine
- **Deployment**: `start.bat` (Windows) / `start.sh` (Linux) launchers with git auto-updates; `scripts/ensure-deps.js` keeps `node_modules` matched to the running platform

## Project Structure
```
OND/
├── client/                  # React frontend
│   ├── src/
│   │   ├── components/      # Reusable UI components
│   │   ├── context/         # React context providers (Theme, Dice)
│   │   ├── data/            # Local JSON data (equipment, spells; monsters-2014/2024.json lazy-loaded; MONSTERS-LICENSE.md)
│   │   ├── hooks/           # Custom React hooks
│   │   ├── pages/           # Route-level page components
│   │   ├── utils/           # D&D constants, helpers, class data
│   │   ├── App.jsx          # Root component with routing
│   │   ├── main.jsx         # Entry point
│   │   └── index.css        # Global styles
│   ├── vite.config.js       # Vite config with API proxy
│   └── package.json
├── server/                  # Express backend
│   ├── campaignServer/      # The host's campaign server: model, JSON file store, auth, routes, app, host controller
│   ├── routes/              # API route handlers (characters, homebrew inbox)
│   ├── data/characters/     # Local character JSON files
│   ├── data/local-monsters/ # (gitignored, this PC only) your own Monster Manual import: mm2014.json + mm2014-report.md
│   ├── data/campaign-server/        # (host only, gitignored) campaigns, shared sheets, config.json
│   ├── data/campaign-connection.json # (gitignored) the campaign server this player uses + its password
│   ├── campaignProxy.js     # /api/campaigns → the saved campaign server
│   ├── campaignConnection.js, campaignHostRoutes.js, localOnly.js, netInfo.js, publicIp.js
│   └── server.js            # Express entry point
├── Docs/                    # Documentation
├── scripts/
│   ├── ensure-deps.js       # Platform-aware dependency install (used by both launchers + root postinstall)
│   ├── monsters/            # build-srd-monsters.mjs (pinned SRD sources → monsters-*.json), import-mm2014.mjs + mm-parser.mjs (local MM import), check-no-local-mm.mjs (leak check)
│   └── ond-desktop.sh       # Loads nvm, then runs start.sh — what OND.desktop executes
├── start.bat                # Launcher (Windows)
├── start.sh                 # Launcher (Linux)
├── OND.desktop              # Linux desktop entry: terminal + scripts/ond-desktop.sh (absolute paths)
├── .gitattributes           # Pins start.sh to LF and start.bat to CRLF on checkout
└── package.json             # Root workspace config
```

## Data Flow

### Local-First Architecture
1. **Characters**: Local only. The character list, sheet, and creation flow read/write `localStorage` and mirror to `server/data/characters/` JSON files when the server is reachable. Characters are never uploaded anywhere else (see Sync Flow below).
2. **Equipment & Spells**: Bundled as static JSON in `client/src/data/`, loaded at import time — the only source of the built-in data (the MongoDB "Database" data source and the seed scripts were removed in v1.12.0)
3. **Homebrew**: Saved to `localStorage` under `ond-homebrew` key, accessed **only** through `client/src/utils/homebrew.js`. Consumers read via `readHomebrew()`, which normalises old records in memory (legacy field names, missing lists, text where a number belongs) and hides anything it cannot understand. Mutations (`save`/`delete`/`import`/`duplicate`) read via `readHomebrewRaw()` and rewrite only the record the user touched — everything else, including records the normaliser skips, is passed through untouched. There is no migration pass and no schema-version field.
4. **Settings/Preferences**: All in `localStorage` (themes, layouts, widget positions)

### Sync Flow (useCharacterSync hook)
The `useCharacterSync` hook still contains debounced POST-to-server plumbing, but **it is effectively disabled in the shipped app**: the only call site is `CharacterSheet.jsx` (~line 74), which passes `{ syncEnabled: false }`. This matches the CLAUDE.md rule *"Characters are local only (no sync toggle)"* — the sync toggle was removed in v1.1.0. Treat the debounce diagram below as historical; it does not run.

> **Deliberate:** `updateHp()` inside the hook fires `PATCH /api/characters/:id/hp` unconditionally — it does *not* check `syncEnabled` — so an HP change still attempts a background server write even though sync is "off." It keeps the local backup file's HP current; the load policy below makes the resulting `updatedAt` bump harmless. (It is **not** how a campaign sees HP — every player has their own server, so that never worked for anyone but yourself. Campaigns read the shared copy, see "Campaigns" below.)

### The server is a backup, never a source of truth
`localStorage` (`ond-char-{id}`) holds the only complete copy of a character. The server's role is exactly two things:
1. a **write-only backup** (editor saves, HP PATCHes, and pushes when the local copy is newer), and
2. a **discovery source** for a character this browser has never seen.

A server record is adopted **only when there is no local copy at all**. Whenever a local copy exists it wins — regardless of `updatedAt`, and even if the local record has no timestamp. The decision lives in one place, `resolveLoadAction(local, server)` in `utils/charSync.js`, called by both `useCharacter`'s load effect and `useCharacterList`'s merge loop (opening the character list was a second, independent path to the same overwrite).

This matters because the sheet writes fields that the server backup historically never held — equipped items, ammo, spent spell slots, feature uses, conditions, attunement, death saves, multiclass `classes`. Adopting a "newer" server record over a local one destroyed them. Correspondingly, the editor now `PUT`s the **merged** character rather than the bare form body, so the backup is no longer lossy.

> **`CharacterEdit.jsx` data flow:** it is **local-first**, matching the sheet (which uses `useCharacter` with sync disabled and treats `localStorage` `ond-char-{id}` as the master copy). Load reads the local copy first and only falls back to the server (`GET /api/characters/:id`) when there is no local copy; local-only characters (id prefixed `local-`) read straight from localStorage. Save writes the merged local copy first (`{...char, ...body, updatedAt}`, so fields the form doesn't manage survive), then `PUT`s **that same merged object** to the server for non-local ids, tolerating an offline server. Loading local-first is what keeps the editor in sync with edits made on the sheet (e.g. prepared spells) — a server-first load showed the stale server copy and could clobber sheet-only changes on save.

### Multiclass Data Shape
Characters may hold a `classes` array (`[{class, subclass, level}]`) alongside the summary fields `class`/`subclass` (primary = `classes[0]`) and `level` (total). Single-class characters omit `classes` — and a stored one-element array (written by older sheet level-ups) is ignored in favour of the top-level fields. All class-derived math (spell slots, features, extra attack, hit dice, proficiency bonus) flows through `utils/multiclass.js`, which normalizes both shapes via `getCharClasses(char)` so existing single-class saves need no migration. See `known-patterns-and-gotchas.md` → "Multiclassing."

### Campaign server
One player (usually the DM) hosts the campaigns from their own app; MongoDB is gone (removed in v1.12.0).
- **Two HTTP servers in the host's one Node process.** The normal app server (:3001) owns a campaign-host controller (`server/campaignServer/host.js`). **Start Campaign Server** on the Campaigns page creates a second, campaign-only Express app (`campaignServer/app.js`) on its own port (default **3005**), listening on all interfaces; the host forwards that port on their router. It mounts only `GET /api/campaign-server/ping`, `GET /api/campaign-server/whoami` and `/api/campaigns/*` — no static files, no characters, no config, no CORS.
- **Storage:** JSON files under `server/data/campaign-server/` (`OND_CAMPAIGN_DIR` overrides; gitignored): `campaigns/<id>.json`, `sheets/<campaignId>/<sheetId>.json` and `.avatar.txt`, and `config.json` (port, scrypt password hash, `autoStart`, `serverId`). Atomic writes; every change runs under one in-process lock (`store.exclusive(tx => …)`).
- **Password:** one per server, stored only as a scrypt hash; sent by players' servers as `X-OND-Campaign-Key` (base64 of UTF-8), checked before the body is parsed, with per-address limits.
- **Every player's own :3001 proxies `/api/campaigns/*`** to the campaign server saved in `server/data/campaign-connection.json` (`OND_CAMPAIGN_CONNECTION_FILE`) — `server/campaignProxy.js`. The browser never talks to the campaign server: Node can say *why* a connection failed, `<img>` portraits need no header, and the exposed port needs no CORS. The proxy, `/api/campaign-connection*` and `/api/campaign-host*` are **loopback-only** (`localOnly.js` `requireLocal`). The host's own connection is `http://127.0.0.1:<port>`.
- **`serverId` / `X-OND-Server-Id`:** a random id made once per host (in `config.json`), sent on every campaign-server response and passed through (never invented) by the proxy. Local links remember it as `char.campaignServerId`, so a "campaign not found" from a *different* host never clears a link.

### Campaigns (multiplayer)
**Deployment shape:** every player runs their own copy of the app — their own browser *and* their own Express server. The campaigns live on one player's campaign server (above); every player's server forwards campaign requests to it. There is no login beyond the server's password; a player is whoever their `ond-player-name` says they are. Anything "live" is polled (`GET /api/campaigns/:id/live`, every 3 s), and several players may change the same campaign in the same second — the host's store serialises them.

**Sharing a character is one-way, local → campaign.** `utils/campaign.js` `buildShare(char, homebrew)` builds the copy: the character without its portrait (sent once, separately) and without the free-text `notes`, a small `summary` for lists, and the homebrew items/spells the character uses. It is uploaded (`PUT /api/campaigns/:id/sheets` → a shared-sheet record on the campaign server) when the player links the character, by `useCampaignShare` while they have the sheet open (2 s after each change), and by the campaign page when their local copy is newer. Nothing is ever read back into a character — the copy cannot change it, and neither can the people looking at it.

**Viewing one:** `/campaigns/:id/sheet/:sheetId` → `SharedSheet.jsx` → the ordinary `CharacterSheet` with a `shared` prop. `useCharacter` then returns the copy and no-op mutators, the view runs under a `shared-<sheetId>` id so nothing keyed by id touches a real character, and the owner's homebrew is supplied through an in-memory overlay (`setSharedHomebrew`).

**Initiative:** an `encounter` object on the campaign. The rules are pure functions in `server/initiative.js`; the routes change it through the store's lock (`store.mutate`), and every combatant gets an `_id` (`withId`) because whose turn it is is a combatant id. The character sheet posts its Initiative roll to the tracker and shows the turn order (`CampaignTurnBar`).

The link itself lives in two places that the campaign page keeps in step: `players[].characterId` on the campaign, and `campaignId` (+ `campaignServerId`) on the local character (which is what makes the sheet post rolls, share itself and show the turn bar).

### Monsters
- **SRD monsters are bundled, generated data.** `scripts/monsters/build-srd-monsters.mjs` downloads pinned, sha256-checked SRD 5.1 / 5.2 JSON (5e-bits + Open5e for the 2024 initiative values), converts it (`convert-srd-monsters.mjs`, which also applies the pinned `SOURCE_FIXES` and the 2014 XP corrections) and writes `client/src/data/monsters-2014.json` (334) and `monsters-2024.json` (341) plus `MONSTERS-LICENSE.md`. `--check` regenerates in memory and fails on any difference. `loadMonsters(edition)` imports each file on first use, so each is its own build chunk.
- **Homebrew monsters** are `type: 'monster'` records in `ond-homebrew` (same store, share codes and inbox as other homebrew), shown only on the Monsters page.
- **Your own Monster Manual (2014) stays on your computer.** `scripts/monsters/import-mm2014.mjs` runs `pdftotext -bbox-layout` on the user's PDF and writes `server/data/local-monsters/mm2014.json` (gitignored). The app server serves it only through `GET /api/local-monsters`, behind `requireLocal`. The client asks for it with `loadLocalMonsters()`. It is never imported into the client bundle, never mounted on the campaign server, and never share-coded.
- **Initiative tracker:** a creature added from the monster list carries `hp`, `maxHp`, `ac` and a `monsterRef { edition: '2014'|'2024'|'homebrew'|'mm2014', key }`, never the stat block. Each DM's machine looks the stat block up locally (`findMonsterByRef`).

## Versioning
- Version is defined in `client/src/version.js` as `export const VERSION = 'vX.Y.Z'`
- Home page imports and displays it automatically
- All changes are logged in `CHANGELOG.md` at the project root
- When bumping version: update both `version.js` and add a new section to `CHANGELOG.md`

## Key Design Decisions
- **Local-first**: App works fully offline; campaigns need a campaign server (one player hosts it)
- **No accounts; the campaign server is protected by one password**: the rest of the app is designed for local use (the campaign proxy and host controls are this-computer-only)
- **Widget-based layout**: Character sheet sections are draggable/reorderable
- **Subclass data is ruleset-keyed, and legacy picks are preserved**: every subclass read goes through `client/src/utils/subclassData.js` (`getSubclasses`, `getSubclassFeatures`, `getSubclassSpells`, `thirdCasterSpellInfo`, …), which serves the untouched 2014 data (`CLASSES`, `SUBCLASS_FEATURES`) or the 2024 tables (`SUBCLASSES_2024`, `SUBCLASS_FEATURES_2024`, `subclassSpells.js`). A subclass from the other ruleset is never rewritten when the ruleset changes — it keeps its own edition's features, choices and spells and is labelled "(2014 rules)" / "(2024 rules)". Subclass spells are derived at render (never stored in `preparedSpells`); Draconic HP is applied on events
- **3D dice**: All rolls use Three.js physics-based dice for visual feedback
- **Monster data: SRD only ships** (5.1 + 5.2, CC-BY-4.0, attributed in the Monsters page footer, `MONSTERS-LICENSE.md` and the README). A user's own Monster Manual 2014 can be imported locally and is never bundled, committed or shared. Combatants carry only HP/AC and a `{ edition, key }` reference.
