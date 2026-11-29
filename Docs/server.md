# Server Reference

## server.js (~203 lines)
Express entry point.

**Setup:**
- `express.json({ limit: '10mb' })` — Handles base64 character portraits
- CORS enabled for all origins
- Serves built client from `../client/dist` in production
- Static file serving for uploads

**Middleware:**
- JSON body parser (10MB limit)
- CORS
- Multer for file uploads

**Routes mounted:**
- `/api/characters` → routes/characters.js
- `/api/campaigns` → routes/campaigns.js *(behind `requireDb`)*
- `/api/spells` → routes/spells.js *(behind `requireDb`)*
- `/api/equipment` → routes/equipment.js *(behind `requireDb`)*
- `/api/homebrew-inbox` → routes/homebrewInbox.js *(no DB; read-only files)*
- `/api/homebrew` → routes/homebrew.js *(behind `requireDb`)*

**Middleware / guards:**
- **Same-site guard** (before body parsing): a state-changing `/api` request (anything but GET/HEAD/OPTIONS) with an `Origin` header is refused with 403 unless the Origin's host equals the request `Host` or is this machine's own address (localhost / an interface IP). Needed because `cors()` is open and the server listens on all interfaces; "this machine" is allowed because the Vite proxy shorthand uses `changeOrigin` (dev requests arrive with `Origin: …:5173`, `Host: localhost:3001`). Requests without `Origin` (curl, launchers) pass.
- **`requireDb`**: answers 503 `{ error: 'Database not connected' }` immediately when mongoose isn't connected, instead of letting queries buffer for ~10 s.
- **`process.on('unhandledRejection')`** logs instead of letting Node exit; `app.listen` prints a clear message and exits on `EADDRINUSE`.
- The startup `git config --global --add safe.directory` only adds the path when it isn't already listed.
- Mongo `/:id` routes return 404 for a malformed ObjectId (`router.param` + `mongoose.isValidObjectId`); search/filter text is regex-escaped (`escapeRegex`) and equality filters are coerced to strings.

**Special Endpoints:**
- `POST /api/upload` — Multipart image upload (multer, field name `image`, 5MB limit, jpg/jpeg/png/gif/webp only). Returns `{ url: '/uploads/...' }`. Used by `CharacterEdit.jsx` for character portraits.
- `GET /api/health` — Returns `{ status: 'ok'|'no-db', db: 'connected'|'disconnected'|..., version, configured, error }` for Settings → Test Connection. `version` is read from `client/src/version.js` when the server starts (so a running server that predates an update reports the old one); `configured` = a `MONGODB_URI` is set; `error` = `friendlyError` of the last failed connection — at startup, or a Save whose string could not connect (nothing is written then, so `configured` can be `false` while `error` is set) — `''` once connected
- `GET /api/check-update` — Runs `git fetch origin main`; `updateAvailable` is true only when HEAD is **strictly behind** `origin/main` (ancestor and `rev-list --count HEAD..origin/main` > 0). Ahead/diverged → `updateAvailable: false` plus a `note`.
- `POST /api/pull-update` — Fetches, returns 409 unless strictly behind (never discards local commits), then `git reset --hard origin/main` and runs `node scripts/ensure-deps.js` asynchronously (10-minute timeout). A failed install returns 500 `{ ok: false, error, output }`.
- `POST /api/config/upload-data` — Bulk upload local JSON to MongoDB (body: `{ type: 'spells'|'equipment'|'both' }`); reads from `client/src/data/*.json` files
- `POST /api/config/database` — Validates `mongoUri` (string, `mongodb://` or `mongodb+srv://`, no CR/LF), **tests it on a separate connection first**, and only then writes `server/.env` (function replacer — `$` in passwords is safe) and reconnects. A failing URI returns 400 and leaves `.env` and the live connection untouched.
- `GET /api/config/database` — Read current MongoDB URI from .env (masked)

**MongoDB Connection:**
- Reads `MONGODB_URI` from `.env` file
- Connection is optional — server starts without it
- If connection fails, API routes that need MongoDB return errors but server stays up
- Every connection — startup, the Settings test connection, and the reconnect after saving — goes through `connectWithFallback` (`mongoConnect.js`, below), so a computer that cannot do the SRV lookup still connects

### mongoConnect.js
Works around `querySrv ECONNREFUSED _mongodb._tcp.<cluster>` — a computer that cannot look up a `mongodb+srv://` string's servers. Tests: `node --test server/mongoConnect.test.js`.
- `connectWithFallback(uri, connect, deps?)` → `{ result, via }`. Calls `connect(uri)`; **only** on an address-lookup failure of an SRV string it (2) points Node's DNS queries at public servers (`dns.setServers(PUBLIC_DNS)` — left in place on success, restored on failure) and tries again, then (3) looks the SRV and TXT records up over HTTPS (`resolveOverHttps`: Cloudflare, then Google) and calls `connect` with the equivalent plain `mongodb://host1,host2,host3/db?…` string. `via` is `'direct'`, `'public-dns'` or `'https-lookup'`. Any other error (wrong password, IP not allowed) is thrown at once, untouched. `connect` may be called up to three times and must close what it opened when it throws.
- `isSrvLookupFailure(err)` — `err.syscall` is `querySrv`/`queryTxt`, or the message says so
- `buildStandardUri(srvUri, hosts, txt)` — credentials and database copied verbatim, `tls=true` unless the string sets `tls`/`ssl`, the string's own options win over the TXT record's
- `parseDohAnswers(json, type)` — SRV (33) → `[{ name, port }]`, TXT (16) → option strings
- `friendlyError(err)` — what the Settings page shows. Explained, with the original text in brackets: an address-lookup failure (what to try), Atlas refusing the computer's IP (the DM must use Network Access → Allow Access from Anywhere), and a wrong username/password. Anything else passes through

---

## Models

### Character.js (~135 lines)
> **Note:** `routes/characters.js` persists characters as raw JSON files (see Routes below) and does **not** `require` or validate against this Mongoose model — the model file is kept as the canonical reference for the character shape. The field names below match what `CharacterCreate.jsx`/`CharacterEdit.jsx` actually read and write.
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
  campaignId: ObjectId (ref: Campaign, default: null),
  avatarUrl: String,            // '/uploads/...' path (not base64)

  // Settings
  trackAmmo: Boolean (default: true),
  // timestamps: createdAt, updatedAt
}
```

### Campaign.js (~75 lines)
```js
{
  name: String (required),
  setting: String,
  dmName: String,
  description: String,
  status: String,             // 'active' | 'paused' | 'completed' (default: 'active')
  notes: String,
  imageUrl: String,
  joinCode: String,           // auto-generated 6-char, unique
  players: [{
    playerName: String (required),
    characterId: String,      // Character _id or local id
    characterName: String,
    role: String,             // 'dm' | 'player' (default: 'player')
    joinedAt: Date
  }],
  sessions: [{ sessionNumber, date, summary, xpAwarded }],
  rollLog: [{ playerName, characterName, avatarUrl, label, formula, total, tag, timestamp }],
  // tag = '' | 'ADV' | 'DIS' | 'CRIT' | 'FAIL'
  // avatarUrl: a short link at most — never an embedded image (cleanRollAvatar)
  encounter: {                // initiative tracker; rules in server/initiative.js
    active: Boolean,
    round: Number,            // 0 = still rolling, nobody's turn yet
    currentId: String,        // the combatant whose turn it is, by _id — never an index
    combatants: [{ name, kind: 'player'|'npc', playerName, initiative: Number|null, bonus, order }],
    startedAt: Date
  },
  // timestamps: createdAt, updatedAt
}
```

### CampaignSheet.js (~40 lines)
A read-only **copy** of one player's character, shared with their campaign. One per (campaign, player) — unique index `{ campaignId, playerName }`. The character itself is not here and is never rebuilt from this.
```js
{
  campaignId: ObjectId (ref: Campaign, required, indexed),
  playerName: String (required),
  characterId: String,        // the owner's local character id
  characterName: String,
  summary: { race, classLabel, level, currentHp, maxHp, temporaryHp, armorClass,
             initiativeBonus, passivePerception, speed, conditions: [String] },
  sheetJson: String,          // the character as JSON TEXT (no portrait, no notes)
  homebrewJson: String,       // the homebrew items/spells that character uses, as JSON text
  avatarUrl: String,          // data:image/(png|jpeg|gif|webp);base64,… or an http(s) link
  avatarSig: String,          // the client's fingerprint of the portrait it last sent
  hasAvatar: Boolean,         // a usable portrait is stored (a refused one keeps its sig but has no image)
  charUpdatedAt: String,      // the character's own updatedAt when it was shared
  // timestamps: createdAt, updatedAt
}
```
> **Why JSON text:** a character carries maps keyed by item and feature names (`ammo`, `featureUses`, `levelChoices`), and MongoDB/Mongoose treat `.` and `$` in field names specially. Text round-trips anything.

### Spell.js (~33 lines)
```js
{
  name: String (required),
  level: Number (0-9, required),  // 0 = cantrip
  school: String,
  castingTime: String (default: '1 action'),
  range: String (default: 'Self'),
  components: [String],       // ['V', 'S', 'M']
  materialComponent: String,
  duration: String (default: 'Instantaneous'),
  concentration: Boolean,
  ritual: Boolean,
  description: String,
  higherLevels: String,
  classes: [String],
  attackType: String,         // 'melee' | 'ranged' | ''
  damage: String,             // base dice e.g. '1d10'
  damageType: String,
  scaling: String,            // 'cantrip' = auto-scale at 5/11/17
  savingThrow: String,
  saveEffect: String,
  source: String,             // 'class' | 'race' (default: 'class')
  sourceRace: String,         // e.g. 'Dragonborn', 'Tiefling' — race granting a spell-like ability
  // Area of effect (v1.1.0) — mirrors client/src/data/spells.json
  aoe: Boolean,               // is this an area-of-effect spell?
  aoeShape: String,           // Sphere, Cone, Cube, Cylinder, Line, Square, Wall
  aoeSize: Number,            // size in feet (e.g. 20 for a 20-ft-radius sphere)
  aoeDetails: String,         // extra info (e.g. '30ft long, 5ft wide' for lines)
  // timestamps: createdAt, updatedAt
}
```
> The area-of-effect fields (`aoe`, `aoeShape`, `aoeSize`, `aoeDetails`) are part of the schema, so `POST /api/config/upload-data` preserves them when pushing `client/src/data/spells.json` into MongoDB.

### Equipment.js (~32 lines)
```js
{
  name: String (required),
  category: String (required), // 'armor', 'weapon', 'adventuring-gear', 'tool', 'pack'
  subcategory: String,        // 'light armor', 'simple melee', 'artisan tools', etc.
  cost: String,               // "10 gp"
  weight: String,             // "3 lb."
  description: String,
  // Armor fields
  ac: String,                 // e.g. '12 + Dex modifier', '16'
  strReq: Number,             // Strength requirement (default: 0)
  stealthDisadv: Boolean,
  // Weapon fields
  damage: String,             // "1d8"
  damageType: String,         // 'slashing', 'piercing', 'bludgeoning'
  properties: [String],       // ['finesse', 'light', 'thrown (20/60)']
  // Rarity & magic
  rarity: String,             // 'common'→'artifact' (default: 'common')
  magical: Boolean,
  attunement: Boolean,
  bonus: Number,              // +1, +2, +3
  // General
  quantity: String,           // for packs/bundles
  // timestamps: createdAt, updatedAt
}
```
> `ammoType` and `stackSize` are **not** on Equipment — they exist only on the Homebrew model (below).

### Homebrew.js (~63 lines)
```js
{
  type: String (required),    // 'spell' | 'weapon' | 'armor' | 'item' | 'ammo'
  createdBy: String,          // player name
  name: String (required),
  description: String,
  rarity: String,             // common→artifact (default: 'common')
  homebrew: Boolean (default: true),

  // Equipment fields (weapon/armor/item/ammo)
  category, subcategory, cost, weight, damage, damageType,
  properties: [String], ac: String, magical: Boolean, bonus: Number,
  ammoType: String, stackSize: Number,
  requiresAttunement: Boolean,   // note: NOT `attunement` (that's the Equipment field)

  // Spell fields
  level, school, castingTime, range, components, materialComponent,
  duration, concentration, ritual, classes, attackType, savingThrow,
  saveEffect, higherLevels, scaling,

  shareCode: String,          // auto-generated 12-char, unique
  // timestamps: createdAt, updatedAt
}
```
> The in-app Homebrewer page (`Homebrew.jsx`) is **100% localStorage** (`ond-homebrew` key) and does not call any of the `/api/homebrew` routes below. Those routes back the DB-side share/import flow only.
>
> **These routes stay dormant, deliberately.** Wiring them up would contradict the CLAUDE.md rule that equipment and spells use local JSON by default and characters are local-only; deleting them would remove the DB-mode counterpart that `/api/equipment` and `/api/spells` still have.
>
> Worth recording: `routes/homebrew.js` encodes and decodes its share strings with `Buffer.from(...).toString('base64')`, which is **UTF-8-correct**. The client was the broken side — it used `btoa` on a raw JS string, which throws on any codepoint above 255. The client's `decodeShareCode` (`utils/homebrew.js`) now decodes UTF-8 first, so codes produced by these routes are readable by the client.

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

### routes/campaigns.js (~515 lines)
Campaign CRUD with multiplayer features. Requires MongoDB.

Several servers (one per player) write the same campaign document. So: `mutateCampaign(id, fn)` loads (without `rollLog`), applies `fn`, calls **`campaign.increment()`** (so the save is "only if nobody saved since I loaded"), saves, and **retries on Mongoose's `VersionError`** (up to 8 attempts, with a short random pause); a `fn` that changes nothing writes nothing. Roll posts are one atomic `$push` with `$slice: -200`. `PUT /:id` only applies `name, setting, dmName, description, status, notes, imageUrl` — players, rolls and the encounter have their own endpoints, so a stale copy of the campaign cannot overwrite them. `:sheetId` and `:cid` get the same malformed-ObjectId → 404 treatment as `:id`.

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/campaigns` | List all campaigns |
| GET | `/api/campaigns/:id` | Get single campaign |
| POST | `/api/campaigns` | Create campaign (auto-generates join code) |
| PUT | `/api/campaigns/:id` | Update campaign |
| DELETE | `/api/campaigns/:id` | Delete campaign |
| POST | `/api/campaigns/join` | Join campaign (body: `joinCode`, `playerName`, `characterId?`, `characterName?`) — looked up by join code, no `:id` |
| POST | `/api/campaigns/:id/leave` | Remove a player from the campaign (body: `playerName`) — also deletes their shared sheet and takes them out of a running encounter |
| POST | `/api/campaigns/:id/unlink` | Stop sharing (body: `playerName`, `characterId?`): clears the player's character, deletes their shared sheet, takes them out of a running encounter. They stay a member. With `characterId`, does nothing unless that is the linked character (sent when a character is deleted) |
| PATCH | `/api/campaigns/:id/player` | Update a player's linked character (body: `playerName`, `characterId?`, `characterName?`) |
| POST | `/api/campaigns/:id/sessions` | Add session log entry (auto-numbers `sessionNumber`) |
| POST | `/api/campaigns/:id/rolls` | Add roll to shared roll log (trims to last 200) |
| GET | `/api/campaigns/:id/rolls` | Get rolls (`?since=` timestamp for polling, else last 50) |
| GET | `/api/campaigns/:id/players` | Get player list |
| GET | `/api/campaigns/:id/live` | Everything the campaign page refreshes, in one request: `{ players, rolls, sheets, encounter }`. `?after=<roll _id>` returns only the rolls that come after that one **by position in the log** (all of the last 50 when the id is unknown) — not by timestamp, which each player's own server stamps. `sheets` only includes copies whose player is still linked to that character. `no-store` |

**Shared character sheets** (validation: `server/campaignSheets.js`)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/campaigns/:id/sheets` | Summaries only — no sheet body, no portrait; only copies whose player is still linked to that character |
| PUT | `/api/campaigns/:id/sheets` | Share or refresh the caller's character (body: `playerName, characterId, characterName, summary, sheet, homebrew, charUpdatedAt, avatarSig, avatarUrl?, link?`). 403 unless `playerName` is a member. **`link: true`** makes it the player's character (sent only by the campaign page's picker). **Without it the call is a refresh and is accepted only for the character already linked — 409 otherwise**, re-checked after the copy is saved (a copy left by a refresh that lost that race is deleted). In a running encounter the player's combatant name and modifier follow; the campaign document is only written when something actually changed. Answers `{ sheet, needAvatar }` |
| GET | `/api/campaigns/:id/sheets/:sheetId` | The whole copy: `{ …, character, homebrew }`. `?ifNewer=<updatedAt>` → `{ unchanged: true }` |
| GET | `/api/campaigns/:id/sheets/:sheetId/avatar` | The portrait as an image (or a 302 to its web link; 404 when none). Cacheable — the page asks with `?v=<avatarSig>` |

*Portrait handshake:* the body always carries `avatarSig`. `avatarUrl` present → stored (the fingerprint is kept even when the image is refused — too large, not a raster image — so it is not re-sent on every refresh; `hasAvatar` says whether there is an image). Absent and the stored fingerprint matches → kept. Absent and different → `needAvatar: true`, and the client sends it again with the image. An `/uploads/…` path (a file on the uploader's own machine) is read and stored as a data URL, since no other player could load it.

**Initiative** (rules: `server/initiative.js`; every answer is the encounter in turn order: `{ active, round, currentId, combatants: [{ _id, name, kind, playerName, initiative, bonus }] }`)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/campaigns/:id/encounter` | Current encounter (`active: false` + empty when none) |
| POST | `/api/campaigns/:id/encounter/start` | Start with every member who has a character (modifier from their shared sheet). A running encounter is left alone unless `{ restart: true }` |
| POST | `/api/campaigns/:id/encounter/end` | End and clear |
| POST | `/api/campaigns/:id/encounter/combatants` | `{ name, count?, initiative?, bonus? }` adds creatures (1–20, numbered, sharing the initiative), or `{ playerName }` puts that member's character in. 409 when no encounter runs |
| PATCH | `/api/campaigns/:id/encounter/combatants/:cid` | `{ initiative?, name?, bonus? }` — `initiative: null` clears it |
| DELETE | `/api/campaigns/:id/encounter/combatants/:cid` | Remove; if it was their turn, the turn passes on |
| POST | `/api/campaigns/:id/encounter/initiative` | A player's own roll: `{ playerName, initiative, bonus?, force? }`. Adds their character if it is not in the fight. **Does nothing, with 200, when no encounter runs** — the sheet calls it on every Initiative roll. Once turns are under way, an initiative that is already set is kept unless `force: true` (the tracker's own Reroll / typed value); a stray Initiative click on the sheet must not re-sort the order mid-fight |
| POST | `/api/campaigns/:id/encounter/next` · `/prev` | Step the turn. `{ from }` names the turn the caller saw; if the turn has already moved, nothing happens (a double press advances once). 409 when no encounter runs |

### routes/spells.js (~63 lines)
Spell CRUD. Requires MongoDB.

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/spells` | List/search spells (query: `level`, `school`, `class`, `search`, `source`, `sourceRace`) |
| GET | `/api/spells/:id` | Get single spell |
| POST | `/api/spells` | Create spell |
| PUT | `/api/spells/:id` | Update spell |
| DELETE | `/api/spells/:id` | Delete spell |

### routes/equipment.js (~61 lines)
Equipment CRUD. Requires MongoDB.

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/equipment` | List/search equipment (query: category, search, rarity) |
| GET | `/api/equipment/:id` | Get single item |
| POST | `/api/equipment` | Create item |
| PUT | `/api/equipment/:id` | Update item |
| DELETE | `/api/equipment/:id` | Delete item |

### routes/homebrew.js (~99 lines)
Homebrew CRUD with share code system. Requires MongoDB.

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/homebrew` | List homebrew (query: `type`, `search`) |
| GET | `/api/homebrew/:id` | Get single homebrew item |
| POST | `/api/homebrew` | Create homebrew item |
| PUT | `/api/homebrew/:id` | Update homebrew item |
| DELETE | `/api/homebrew/:id` | Delete homebrew item |
| GET | `/api/homebrew/:id/export` | Get share payload for an item → `{ shareCode, shareString }` (base64 JSON) |
| POST | `/api/homebrew/import` | Create a new item from a base64 `shareString` (body) |

### initiative.js
Pure turn-order rules, no mongoose/express. Tests: `node --test server/initiative.test.js`.
- `sortCombatants(list)` — highest initiative first; not rolled (`null`) last; entries that are not objects are dropped; ties → higher modifier, then whoever was added first. (The rulebooks leave ties to the DM and the players; the DM can always type a different number.)
- `advanceTurn(enc, dir)` → `{ currentId, round }` — no turn yet → top of the order, round 1; forward off the end → top, round + 1; backward off the top → bottom, round − 1, never before round 1; an unknown `currentId` restarts from the top without counting a round.
- `turnAfterRemoval(enc, id)` — the pointer only moves when it was that combatant's turn
- `playerCombatants(players, sheets)`, `npcNames(name, count, existingNames)` (never collides with a name already in the fight), `encounterView(enc)` (what the API sends), `cleanInitiative` (−99…999 or `null`), `cleanBonus`, `cleanName`.

### campaignSheets.js
Pure validation for shared sheets. Tests: `node --test server/campaignSheets.test.js`.
- `cleanSheetUpload(body)` → `{ ok, value }` / `{ ok: false, error }` — strips an `avatarUrl` embedded in the sheet, serialises sheet and homebrew to text, caps sizes (sheet 1.5 MB, 200 homebrew entries), builds the summary from a fixed field list.
- `cleanAvatarUrl` — keeps embedded **raster** images (png/jpeg/gif/webp — not SVG, which can carry script and is served back from this origin), http(s) links and `/uploads/` paths; anything else → `''`.
- `parseAvatar(avatarUrl)` → bytes + mime, a redirect target, or `null`. `cleanRollAvatar` — a roll may carry a short link, never a `data:` URL.

### routes/homebrewInbox.js + homebrewInbox.js
The homebrew inbox: JSON files in `server/data/homebrew-inbox/` (or `HOMEBREW_INBOX_DIR`) that the Homebrewer page imports (client `utils/homebrewInbox.js`). Mounted **without** `requireDb`. Item files are gitignored (`server/data/homebrew-inbox/*.json`), so updates (`git reset --hard`) leave them alone; the folder's `README.md` documents the format.

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/api/homebrew-inbox` | `{ entries: [{ id, hash, item }], errors: [{ file, error }] }`, `Cache-Control: no-store` |

`readInbox(dir)` reads every `*.json` (skipping names starting with `_` or `.`, and files over 1 MB). A file holds one item or an array; the id is the file name without `.json`, plus `#<n>` for array entries; `hash` is a sha1 of the item's JSON. Never throws: a missing folder is empty, bad JSON and non-object entries go to `errors`. Validation is the client's (`sanitizeImported`). Tests: `node --test server/homebrewInbox.test.js`. Check files the way the page will with `node scripts/homebrew-inbox-check.mjs`.

---

## Seed Scripts

All seed scripts connect to MongoDB and populate collections. Run with `node seed-{name}.js`. **Deletes are scoped to the names each script inserts** (`deleteMany({ name: { $in: … } })`, plus the level filter for the spell seeds) — a category/level-only filter overlapped other scripts (magic ammunition, racial abilities, `seed-missing` spells).

| Script | Collection | Contents |
|--------|-----------|----------|
| seed-equipment.js | equipment | 184 mundane items (weapons, armor, gear, tools, ammo) |
| seed-magic-items.js | equipment | 60+ magical weapons/items by rarity |
| seed-cantrips.js | spells | All PHB cantrips |
| seed-level1.js through seed-level9.js | spells | All PHB spells levels 1-9 |
| seed-racial-abilities.js | spells | Racial spell-like abilities |
| seed-missing.js | spells | Additional spells for completeness |
| update-descriptions.js | spells | Utility to batch-update spell descriptions |

### build-local-json.js (~71 lines)
Exports MongoDB data to local JSON files for offline use:
- Reads all documents from `equipment` and `spells` collections
- Writes to `client/src/data/equipment.json` and `client/src/data/spells.json`
- Run after any seed script changes: `node build-local-json.js`
