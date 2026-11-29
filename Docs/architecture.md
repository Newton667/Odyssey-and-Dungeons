# OND Architecture Overview

## Tech Stack
- **Frontend**: React 18 + Vite + React Router
- **Backend**: Express.js + Mongoose
- **Database**: MongoDB Atlas (optional, app works fully offline)
- **3D Dice**: Three.js + Cannon.js physics engine
- **Deployment**: `start.bat` (Windows) / `start.sh` (Linux) launchers with git auto-updates; `scripts/ensure-deps.js` keeps `node_modules` matched to the running platform

## Project Structure
```
OND/
├── client/                  # React frontend
│   ├── src/
│   │   ├── components/      # Reusable UI components
│   │   ├── context/         # React context providers (Theme, Dice)
│   │   ├── data/            # Local JSON data (equipment, spells)
│   │   ├── hooks/           # Custom React hooks
│   │   ├── pages/           # Route-level page components
│   │   ├── utils/           # D&D constants, helpers, class data
│   │   ├── App.jsx          # Root component with routing
│   │   ├── main.jsx         # Entry point
│   │   └── index.css        # Global styles
│   ├── vite.config.js       # Vite config with API proxy
│   └── package.json
├── server/                  # Express backend
│   ├── models/              # Mongoose schemas
│   ├── routes/              # API route handlers
│   ├── data/characters/     # Local character JSON files
│   ├── seed-*.js            # Database seed scripts
│   ├── build-local-json.js  # Export DB data to local JSON
│   └── server.js            # Express entry point
├── Docs/                    # Documentation
├── scripts/
│   ├── ensure-deps.js       # Platform-aware dependency install (used by both launchers + root postinstall)
│   └── ond-desktop.sh       # Loads nvm, then runs start.sh — what OND.desktop executes
├── start.bat                # Launcher (Windows)
├── start.sh                 # Launcher (Linux)
├── OND.desktop              # Linux desktop entry: terminal + scripts/ond-desktop.sh (absolute paths)
├── .gitattributes           # Pins start.sh to LF and start.bat to CRLF on checkout
└── package.json             # Root workspace config
```

## Data Flow

### Local-First Architecture
1. **Characters**: Local only. The character list, sheet, and creation flow read/write `localStorage` and mirror to `server/data/characters/` JSON files when the server is reachable. There is **no MongoDB sync** for characters (see Sync Flow below).
2. **Equipment & Spells**: Bundled as static JSON in `client/src/data/`, loaded at import time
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

### Database Mode (Optional)
When a MongoDB URI is configured:
- Equipment/Spells can be served from the database
- Campaigns use MongoDB for multiplayer features
- Characters are **not** synced to MongoDB (local files only) — a campaign holds a read-only **copy** of a linked character, never the character

### Campaigns (multiplayer)
**Deployment shape:** every player runs their own copy of the app — their own browser *and* their own Express server — and all those servers point at **one shared MongoDB**. There is no central OND server and no login; a player is whoever their `ond-player-name` says they are. Anything "live" is therefore a document in MongoDB that every client polls (`GET /api/campaigns/:id/live`, every 3 s), and several servers may write the same campaign document in the same second.

**Sharing a character is one-way, local → campaign.** `utils/campaign.js` `buildShare(char, homebrew)` builds the copy: the character without its portrait (sent once, separately) and without the free-text `notes`, a small `summary` for lists, and the homebrew items/spells the character uses. It is uploaded (`PUT /api/campaigns/:id/sheets` → a `CampaignSheet` document) when the player links the character, by `useCampaignShare` while they have the sheet open (2 s after each change), and by the campaign page when their local copy is newer. Nothing is ever read back into a character — the copy cannot change it, and neither can the people looking at it.

**Viewing one:** `/campaigns/:id/sheet/:sheetId` → `SharedSheet.jsx` → the ordinary `CharacterSheet` with a `shared` prop. `useCharacter` then returns the copy and no-op mutators, the view runs under a `shared-<sheetId>` id so nothing keyed by id touches a real character, and the owner's homebrew is supplied through an in-memory overlay (`setSharedHomebrew`).

**Initiative:** an `encounter` sub-document on the campaign. The rules are pure functions in `server/initiative.js`; the routes load → change → save with a retry on Mongoose's `VersionError` (`mutateCampaign`). The character sheet posts its Initiative roll to the tracker and shows the turn order (`CampaignTurnBar`).

The link itself lives in two places that the campaign page keeps in step: `players[].characterId` on the campaign, and `campaignId` on the local character (which is what makes the sheet post rolls, share itself and show the turn bar).

## Versioning
- Version is defined in `client/src/version.js` as `export const VERSION = 'vX.Y.Z'`
- Home page imports and displays it automatically
- All changes are logged in `CHANGELOG.md` at the project root
- When bumping version: update both `version.js` and add a new section to `CHANGELOG.md`

## Key Design Decisions
- **Local-first**: App works fully offline, database is optional
- **No authentication**: Designed for local/trusted network use
- **Widget-based layout**: Character sheet sections are draggable/reorderable
- **Subclass data is ruleset-keyed, and legacy picks are preserved**: every subclass read goes through `client/src/utils/subclassData.js` (`getSubclasses`, `getSubclassFeatures`, `getSubclassSpells`, `thirdCasterSpellInfo`, …), which serves the untouched 2014 data (`CLASSES`, `SUBCLASS_FEATURES`) or the 2024 tables (`SUBCLASSES_2024`, `SUBCLASS_FEATURES_2024`, `subclassSpells.js`). A subclass from the other ruleset is never rewritten when the ruleset changes — it keeps its own edition's features, choices and spells and is labelled "(2014 rules)" / "(2024 rules)". Subclass spells are derived at render (never stored in `preparedSpells`); Draconic HP is applied on events
- **3D dice**: All rolls use Three.js physics-based dice for visual feedback
