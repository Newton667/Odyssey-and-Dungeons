# OND — Odyssey & Dungeons

A local-first D&D 5e companion web app: character sheets, a spell/equipment reference, homebrew content creation, and lightweight multiplayer campaigns — no account, no cloud required.

## Key Features

- **Character sheets** with draggable/reorderable widget layout, weapon attacks with 2024 weapon masteries, spellcasting (slots, upcasting, preparation), inventory with ammo tracking, rest system (short/long), death saves, and auto-calculated AC/carrying capacity
- **3D physics dice** — every roll uses a Three.js + Cannon-es physics-based dice tray, logged to an in-sheet roll log
- **Spell & equipment browsers** backed by local JSON data, with filters for level/school/class/category/rarity
- **Homebrew creator** for custom spells, weapons, armor, items, and ammo, with a visual dice-formula builder and share/import via base64 codes
- **Monsters** — every SRD 5.1 (2014) and SRD 5.2 (2024) monster with full stat blocks, homebrew monsters, and a monster search in the campaign initiative tracker (copies added with initiative, HP and AC)
- **Campaigns** with join codes, read-only sharing of each player's character sheet, an initiative tracker, session logs, a shared roll log, and party tracking — hosted by one player on their own computer (a password-protected campaign server; friends connect with the host's address)
- **Themes** — 17 UI presets plus custom color overrides, and separate dice theme customization
- **Character creation wizard** covering race, class, ability scores (point buy), skills, background, description, equipment, and spells

## Tech Stack

- **Frontend**: React 18 + Vite + React Router
- **Backend**: Express.js (no database; MongoDB was removed in v1.12.0)
- **Campaigns**: a campaign server one player hosts from the app — JSON files on the host's computer
- **3D Dice**: Three.js + cannon-es physics engine
- **Deployment**: `start.bat` (Windows) / `start.sh` (Linux) launchers with git auto-updates; `scripts/ensure-deps.js` keeps `node_modules` matched to the running platform

## Getting Started

### Windows (recommended)

Double-click `start.bat`. It checks for Node.js and Git (offering to install them if missing), clones the repo on first run, checks GitHub for updates, installs dependencies in both `server/` and `client/`, then starts the backend and frontend and opens `http://localhost:5173` in your browser.

If you downloaded only `start.bat`, it clones the app into `OND-App\` and opens the real launcher from there in a new window; the first window then keeps repeating "you can delete this start.bat now" until you close it — that is expected. From then on, run `OND-App\start.bat`.

### Linux

```bash
chmod +x start.sh && ./start.sh
# or simply
bash start.sh
```

On Linux use `start.sh` (or `OND.desktop`), not `start.bat` — a `.bat` file double-clicked on Linux opens in Wine. (If that happens, `start.bat` now starts `start.sh` for you.)

Same behaviour as Windows: checks for Node.js and Git, clones the app into `OND-App/` on first run, checks for updates, installs dependencies, then starts both servers **in the one terminal** and opens the browser. **Ctrl+C stops both servers.**

On a desktop, `OND.desktop` does the same from a double-click (or from the app menu once copied into `~/.local/share/applications/`). It runs `scripts/ond-desktop.sh`, which loads nvm's Node.js before calling `start.sh`. The entry uses absolute paths, so edit its `Path=`, `Exec=` and `Icon=` lines if the checkout lives somewhere other than `/mnt/Stuff/Stuff/DND/OND`.

### Manual setup (any OS)

Requires [Node.js](https://nodejs.org/) and npm.

```bash
# from the repo root — installs root, server, and client dependencies
# (also rebuilds server/ and client/ node_modules if they were installed on another OS)
npm install

# runs the Express server and Vite dev server together
npm run dev
```

This starts:
- Backend at `http://localhost:3001`
- Frontend at `http://localhost:5173`

Other root scripts:
- `npm run build:client` — builds the production client bundle (`client/dist`)
- `npm run deps` — runs `scripts/ensure-deps.js` on its own: installs `server/` and `client/` dependencies, wiping and reinstalling them first if the checkout was last used on a different OS/arch

No `.env` or database setup is required to run the app — see below.

## Offline-First

OND works fully offline out of the box:

- **Characters** are stored in `localStorage` and mirrored to `server/data/characters/*.json` when the server is reachable. They are never uploaded anywhere else.
- **Equipment and spells** are bundled as static JSON in `client/src/data/` and load without any server or database.
- **Homebrew content** is saved to `localStorage`.

## Campaigns: host or join a campaign server

Campaigns live on one player's computer (usually the DM's):

1. **Host:** on the Campaigns page, press **Start Campaign Server**, pick a port (3005 by default) and a password. The page shows your network address, your public address (Show public IP) and short router/firewall steps: forward that TCP port on your router to this computer, and allow Node.js through the firewall. Optionally start it automatically when OND starts.
2. **Join:** friends enter the host's address (`1.2.3.4:3005`) and the password under **Join a campaign server** (Test checks without saving; Connect saves).

Then everything works as before: join codes, shared read-only character sheets, the initiative tracker and the roll log. Every connection problem says why (wrong password, nothing listening, no answer, a mistyped address). The campaigns are saved under `server/data/campaign-server/` on the host. Everyone in the group needs the same OND version. (Before v1.12.0 campaigns used a shared MongoDB database; that was removed in v1.12.0 and a `MONGODB_URI` in `server/.env` is ignored.)

## Your own Monster Manual (local only)

OND ships only the free SRD monsters. If you own the 2014 *Monster Manual* as a PDF, you can add its monsters on your own computer:

```bash
node scripts/monsters/import-mm2014.mjs "/path/to/Monster Manual.pdf"
```

It needs `pdftotext` (poppler-utils). The importer writes `server/data/local-monsters/mm2014.json` and a report of the stat blocks it could not read (`mm2014-report.md`) to fix by hand as homebrew. Reload the Monsters page (or the campaign page) and the Monsters page and the initiative picker show them, marked "MM 2014 (local)". The first time after updating OND to this version, restart it once so its server has the route that serves them. That folder is gitignored. Its contents are only served to this computer and never bundled into the app. No stat-block text goes to the campaign server: adding one of these monsters to initiative sends only its name, HP, AC and a short reference key, as a DM typing it in would. A Customize copy of such a monster cannot be share-coded. A monster you type in yourself from the report is ordinary homebrew, though, and its share code works like any other, so keep those to yourself. Before committing anything, `node scripts/monsters/check-no-local-mm.mjs` confirms no text from the book has leaked into the repository or the build.

## Licenses & attribution

OND's own code is covered by [`LICENSE`](LICENSE). That license does **not** cover the SRD content below, which keeps its own license.

- **SRD 5.1** (2014 monsters, `client/src/data/monsters-2014.json`): This work includes material taken from the System Reference Document 5.1 (“SRD 5.1”) by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.
- **SRD 5.2** (2024 monsters, `client/src/data/monsters-2024.json`): This work includes material from the System Reference Document 5.2 (“SRD 5.2”) by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.
- **Changes:** Stat blocks were converted into OND's data format by OND; the wording is unchanged apart from formatting, and 2024 spell lists are written out from the source's structured data.

Sources are pinned by commit and sha256 in [`client/src/data/MONSTERS-LICENSE.md`](client/src/data/MONSTERS-LICENSE.md) and `scripts/monsters/srd-sources.json`. No other Wizards of the Coast product, including the Monster Manual, is part of this repository. Monsters you import from your own copy stay on your computer (see above).

## Project Structure

```
OND/
├── client/                  # React frontend
│   └── src/
│       ├── components/      # Reusable UI components
│       ├── context/         # React context providers (Theme, Dice)
│       ├── data/            # Local JSON data (equipment, spells, SRD monsters + MONSTERS-LICENSE.md)
│       ├── hooks/           # Custom React hooks
│       ├── pages/           # Route-level page components
│       └── utils/           # D&D constants, helpers, class data
├── server/                  # Express backend
│   ├── campaignServer/      # The campaign server a host runs (store, auth, routes)
│   ├── routes/              # API route handlers
│   ├── data/characters/     # Local character JSON files
│   ├── data/local-monsters/ # Your own Monster Manual import (gitignored, this computer only)
│   └── server.js            # Express entry point (+ the campaign proxy and host controls)
├── Docs/                    # Documentation
├── scripts/
│   ├── ensure-deps.js       # Platform-aware dependency install
│   └── monsters/            # SRD monster build (pinned sources) and the local Monster Manual importer
├── start.bat                # Launcher (Windows)
├── start.sh                 # Launcher (Linux)
└── package.json             # Root workspace config
```

## Documentation

For deeper reference, see the [`Docs/`](Docs/) folder:

- [`architecture.md`](Docs/architecture.md) — project structure, data flow, design decisions
- [`client-pages.md`](Docs/client-pages.md) — page-by-page feature breakdown
- [`client-components.md`](Docs/client-components.md) — component props and behavior
- [`client-context-hooks-utils.md`](Docs/client-context-hooks-utils.md) — context, hooks, and utilities
- [`server.md`](Docs/server.md) — API endpoints, the campaign server, and routes
- [`styles-and-theming.md`](Docs/styles-and-theming.md) — CSS variables and theme system
- [`known-patterns-and-gotchas.md`](Docs/known-patterns-and-gotchas.md) — known bug patterns and coding rules
- [`start-bat.md`](Docs/start-bat.md) — launcher script reference (Windows and Linux)
- [`CHANGELOG.md`](CHANGELOG.md) — version history

Repository: https://github.com/Newton667/Odyssey-and-Dungeons
