# OND Changelog

All notable changes to OND (Odyssey & Dragons) will be documented in this file.

<!-- NOTE FOR CLAUDE: Follow these rules after EVERY change:

     1. CHANGELOG: After any bug fix or feature, add it to the "## vX.X.X — Unreleased"
        section under the appropriate heading (### Added, ### Changed, ### Fixed, ### Removed).
        When a version is finalized and pushed, rename the Unreleased section to the version
        number + date, then re-add a fresh "## vX.X.X — Unreleased" section above it.
        Also update client/src/version.js to match the new version number.

     2. DOCS: After any bug fix or feature, update the relevant Docs/ files:
        - architecture.md — If project structure, data flow, or design decisions change
        - client-pages.md — If any page component gains new features, tabs, or systems
        - client-components.md — If any component's props, behavior, or purpose changes
        - client-context-hooks-utils.md — If context providers, hooks, or utility functions change
        - server.md — If server endpoints, models, routes, or seed scripts change
        - styles-and-theming.md — If CSS variables, theme system, or styling patterns change
        - known-patterns-and-gotchas.md — If a new bug pattern is discovered and fixed, or a
          new coding pattern should be followed. This is the most important doc to keep current.
        - start-bat.md — If the launcher script changes

     3. WHAT TO UPDATE: Only update docs that are directly affected by the change.
        Don't update every doc for every change. Match the scope. -->

---

## vX.X.X — Unreleased

## v1.13.0 — 2026-12-07

### Added
- **Monsters page.** Every monster from the free D&D rules (SRD 5.1 for the 2014 rules, SRD 5.2 for the 2024 rules), with a 2014/2024 switch, search, filters for challenge rating, creature type, size and source, and full stat blocks. Monsters outside the SRD can be added as homebrew. Known slips in the source data are corrected: the XP of four 2014 monsters, the missing Perception (and Athletics) skills of the Black Bear, Swarm of Ravens and Half-Red Dragon Veteran, the passive Perception of the Blink Dog and Spider, and a stray INT save on the 2024 Young White Dragon.
- **Homebrew monsters.** Create, edit, duplicate, delete and share monsters on the Monsters page, or start from an existing monster with **Customize**. Monster share codes and homebrew-inbox files work like other homebrew.
- **Add monsters to the initiative tracker.** In a campaign's Initiative tab the DM searches the monster list (2014 or 2024), picks how many, and the copies join as "Goblin 1", "Goblin 2", … with initiative rolled from the monster's modifier and its HP and AC filled in. The DM can change a creature's HP and open its stat block from the tracker; players don't see creature HP or AC. The host needs this version for HP and AC to show.
- **Use your own Monster Manual (2014) on your computer.** If you own the PDF, `node scripts/monsters/import-mm2014.mjs` reads it and adds its monsters to the Monsters page and the tracker on your computer only, marked "MM 2014 (local)". No text from the book is uploaded, shared or included in OND: adding one to initiative sends only its name, HP, AC and a reference key. A report lists the stat blocks that need fixing by hand.

### Changed
- Homebrew monsters are kept off the Homebrewer list (they live on the Monsters page) and never appear in character inventories or in the copy of a character shared with a campaign.
- The navigation bar's link spacing and text size now scale with the window width, so every link (including the new Monsters link) fits without being cut off.

## v1.12.0 — 2026-12-07

### Added
- **Host campaigns on your own computer.** On the Campaigns page, the DM (or anyone) presses **Start Campaign Server**, picks a port (3005 by default) and a password, and forwards that port on their router. The page shows the port, your computer's network address, your public address (when you press Show public IP) and short router and firewall steps. Friends enter your address and the password under **Join a campaign server**, and everything works as before: join codes, shared character sheets, the initiative tracker and the roll log. The campaigns are saved on the host's computer.
- **Clear connection messages:** wrong password, nothing listening at that address (the server is stopped or the port is forwarded to the wrong computer), no answer at all (port not forwarded, firewall, or host offline), a mistyped address, and too many wrong passwords. If the host stops the server mid-session, the campaign page says so and reconnects by itself once it is back. If the host changes the password, open pages stop retrying the old one, so reconnecting with the new password works straight away.
- Optional: start the campaign server automatically when OND starts.

### Changed
- **Campaigns no longer use MongoDB.** Everyone in a group needs this version. Campaigns from the old shared database are not carried over; start a new one on the host. A character still linked to an old campaign is unlinked on your device the first time the campaign server says that campaign does not exist.

### Removed
- The Settings → Database tab (MongoDB connection string, Test Connection, "Upload Data to Database") and the Database data source for the Spells and Equipment pages. They always use the data built into the app. Spells or items that were added while the Database source was selected were saved only in the shared database, so they are gone; re-create them as homebrew if you still need them.
- The MongoDB seed scripts, `build-local-json.js`, `update-descriptions.js` and the `mongoose` dependency. A `MONGODB_URI` line left in `server/.env` is ignored and can be deleted.

### Fixed
- **Levelling up no longer gets undone.** There were three ways a new level was lost:
  - **Lv Up in the character editor without saving.** It only changed the form, and Back to Sheet threw it away. The editor now asks before leaving with an unsaved level, the browser warns when you close the tab, and the Lv Up message says to click Save Changes.
  - **The same sheet open in two tabs.** A level-up in one tab was written over by the other tab's older copy the next time you clicked anything there. An open sheet now picks up newer changes saved by another tab.
  - **The editor open in another tab while you levelled up on the sheet.** Save Changes wrote back the old level, HP and hit dice. Save now keeps only the fields you changed in the editor and takes everything else from the latest saved character.

## v1.11.4 — 2026-11-29

### Fixed
- **After a failed Save Settings, Test Connection said "No database is set up on this computer yet"** instead of repeating why the save failed. It now gives the reason.

## v1.11.3 — 2026-11-29

### Fixed
- **Settings → Test Connection now says why the database is not connected**, instead of only "Server running but database not connected": no connection string saved on this computer yet (Test Connection only checks, Save Settings connects), a wrong username or password, the DM's database not accepting this computer's internet address (with the exact Atlas setting the DM has to change), or an app that was updated while it was running and still needs a restart.

## v1.11.2 — 2026-11-29

### Fixed
- **"Connection failed: querySrv ECONNREFUSED …" when adding the shared database.** On some computers and home networks the app could not look up the database's address, even with a correct connection string and working internet. The app now works around it by itself: it retries the lookup through public DNS servers, and if that is blocked too, looks the address up over HTTPS. If nothing works, the message now says what the problem is and what to try, instead of the raw error.

## v1.11.1 — 2026-11-29

### Fixed
- **`start.bat` could open the Node.js download page over and over without stopping.** On Linux, double-clicking `start.bat` opens it with Wine, where there is no Node.js and no keyboard, so its "install Node.js, then press any key" step repeated several times a second and opened a new browser window every time. Now: started through Wine, it starts the Linux launcher (`start.sh`) instead; and on any system, each download page is opened once only and the launcher gives up after a few tries instead of looping.
- **After installing Node.js or Git, pressing a key in the launcher said "not installed" again** (and opened the download page again). A window that was already open cannot see a program installed after it started. `start.bat` now looks in the folders the installers use, so it carries on by itself; if it still cannot find the program it tells you to close the window and run it again.
- **Starting `start.sh` without a terminal** (a file manager's "Run") left the app running with no window to answer its questions or stop it. It now opens itself in a terminal. It also finds a Node.js installed through nvm by itself, without `OND.desktop`.
- A `start.bat` downloaded straight from GitHub had the wrong kind of line endings for Windows; the file is now stored exactly as Windows needs it.

## v1.11.0 — 2026-11-29

### Added
- **See each other's character sheets.** Link your character to a campaign (Campaigns → your campaign → Players → Link Character) and everyone in it can open a read-only copy of your sheet with **View Sheet** — stats, attacks, spells, inventory, features, all of it, including any homebrew items and spells the character uses. Your character still lives only on your device: the campaign gets a copy that your app keeps up to date while you play (HP, conditions and the rest follow along within a few seconds). Nobody else can change it, and your private Notes tab is not shared. **Stop Sharing** takes the copy back out.
- **Initiative tracker.** A new Initiative tab on the campaign page. The DM presses Start Encounter and every player with a linked character is in the fight; players roll initiative from their own sheet as usual (or from the tracker, or type it in) and it lands in the order automatically. The DM adds monsters (one or a numbered group sharing one roll, as the rules have it), fixes or rerolls anyone's number, removes the fallen, and steps through turns and rounds; a player can end their own turn. Ties go to the higher initiative modifier. Once turns have started, an accidental Initiative click on your sheet does not reshuffle the order — reroll from the tracker if you mean it.
- **Turn order on your character sheet.** While your campaign has an encounter running, a bar across the top of your sheet shows the order, the round and whose turn it is, lights up on your turn with an End Turn button, and offers Roll Initiative if you have not rolled yet.
- **Party at a glance.** The campaign's Players tab now shows each shared character's portrait, level and class, HP (with temporary HP), AC, initiative modifier, passive Perception and active conditions — for every player, not just your own.
- **Leave Campaign**, **Change Character** and a **Join** button for a campaign you are looking at but have not joined yet.

### Changed
- **The dice are now the real shapes, numbered like real dice.** The d10 is a proper ten-sided die with kite faces showing 0–9 (it used to be a stretched eight-sided die numbered 0–7). A d100 is thrown as two ten-sided dice, tens (00–90) and ones (0–9), the way you roll percentile at the table. The d4 has its numbers at the corners and you read the one pointing up. On the d6, d8, d12 and d20, opposite faces add up to 7, 9, 13 and 21. 6 and 9 have a bar under them so you can tell them apart upside down, numbers sit straight on their faces, and the d12's numbers are centred.
- **Campaign pages refresh every 3 seconds** (was 5), in a single request.
- The Settings → Database text now says what is shared: campaigns, the initiative order, rolls, and a read-only copy of each linked character.

### Fixed
- **The number on the die and the number in the roll history could be different.** For a d10 or d100 the result was a separate random number that had nothing to do with the face the die landed on. Every roll is now read off the die itself, and the face that lights up is the number that gets recorded. A 0 on a d10 counts as 10, as on a real one.
- **d2, d3 and d5 rolls always came out as 1.** Those dice had no numbers on them. They now roll properly (a d3 is a cube with each number twice, a d5 a ten-sided die with each number twice).
- **Rolls from your sheet never reached the campaign's roll log.** The sheet only posts rolls for a character that knows its campaign, and nothing ever told it — linking a character recorded it on the campaign but not on the character. Linking now does both, and a character linked before this update is fixed the next time you open the campaign page.
- **The Players tab only showed your own character's HP and AC.** It asked your own computer for the other players' characters, which live on theirs. It now reads the copies they share.
- **A roll could go missing from another player's roll log** when the two computers' clocks disagreed. New rolls are now found by their place in the log, not by the time on each computer.
- **Portraits no longer travel inside every roll.** Each roll posted to a campaign used to carry the character's whole portrait image, and the campaign keeps the last 200 rolls. Rolls now carry no image; the roll log shows the portrait from the shared sheet.
- **Two things happening at once in a campaign could lose one of them** (for example two players posting a roll in the same moment). Roll posts are now a single atomic update, and the other campaign changes retry when they collide.
- Saving campaign notes can no longer overwrite the player list or the roll log with an older copy.
- The Link Character list offered the server's backup copy of a character ahead of the one in your browser; it now offers your browser's copy, which is the real one.
- **Claude can make homebrew for you.** Ask Claude for a homebrew item, weapon, armor, ammo or spell and it appears on the Homebrewer page by itself within a few seconds (or when you refresh the page), with a gold banner naming what was added or updated. Claude writes each item as a file in `server/data/homebrew-inbox/`; the page imports new and changed files into your homebrew, where they work like any other item (edit, duplicate, share, use on characters). Deleting one in the app keeps it deleted unless its file changes. Restart the app once after updating so the server picks this up.

> Everyone in the group needs this version for sheet sharing and the initiative tracker: each player's app shares their own character and shows the turn order. Restart the app once after updating.

## v1.10.0 — 2026-10-18

### Added
- **Subclass tab on the character sheet.** Everything about your subclass is now in one place: pick or change it, see what it does, the features you have and the ones still to come, the spells it always prepares for you, and the choices that come with it (like a Totem Spirit, Hunter options, your Circle of the Land or a Champion's extra fighting style) — each with a link to where you make that choice. Multiclass characters get one card per class, and a class that hasn't reached its subclass level shows when it unlocks. Clicking a class badge in the header opens the tab, and a "Choose subclass" badge appears when a class is ready for one.
- **Subclass section in the character editor**, right under Basic Info. Every class has its own subclass list — multiclass characters can now set the subclass of their second class in the editor too.

### Changed
- **The editor's Basic Info shows your subclass as a summary** with a button to the new Subclass section, instead of the dropdown.

### Fixed
- **The Progression tab shows the subclass you actually have.** After changing a subclass in the editor, the Progression card could still tick the old one.

## v1.9.1 — 2026-09-27

### Fixed
- **Switching a Champion to another subclass removes the Champion's extra fighting style.** It used to stay active (a Battle Master kept Defense's +1 AC) and showed up on the level-1 fighting style card. This works whether you switch on the Progression tab or in the editor (the sheet tidies up the next time you open it), and an already-affected character loses the leftover style's bonus when you open the sheet.
- **The editor's spell-school limit for 2014 Eldritch Knights and Arcane Tricksters matches the sheet for multiclass characters.** A Wizard spell your other class can also learn (for example Detect Magic with Cleric levels) no longer counts as an off-school pick in the editor.

## v1.9.0 — 2026-09-27

### Added
- **2024 subclasses.** Characters using the 2024 rules now choose from the 2024 Player's Handbook subclasses (for example Path of the World Tree, College of Dance, Circle of the Sea, Psi Warrior, Warrior of Mercy, Soulknife, Aberrant Sorcery, Celestial Patron) and see their features at the 2024 levels. 2014 characters keep the 2014 subclasses exactly as before.
- **Eldritch Knight and Arcane Trickster can cast spells.** Spell slots, cantrips, spells known (2014) or prepared (2024), save DC and spell attack now work on the sheet, in the creator and in the editor, including when multiclassed. 2014 characters follow the school limits (Abjuration/Evocation or Enchantment/Illusion, with the any-school picks at 3, 8, 14 and 20). Arcane Tricksters always have Mage Hand.
- **Subclass spells are applied automatically.** Domain, oath, circle (including your chosen land) and 2024 patron/origin spells appear on the Spells tab as always prepared and don't count against your limit. 2014 Warlock patron spells are added to the list you can pick from.
- **Draconic resilience.** Draconic Bloodline (2014) gives unarmored AC 13 + DEX, and Draconic Sorcery (2024) gives 10 + DEX + CHA. Both add +1 max HP per Sorcerer level when you take the subclass or level up. Existing Draconic characters are not changed; add any missing HP in the editor's Max HP. Switching *away* from a Draconic subclass never lowers your Max HP automatically (older characters never got the bonus) — the sheet reminds you to lower it in the editor if it was added.

### Changed
- **The editor's Subclass field is now a list** of your class's subclasses for your ruleset. A subclass you already have that isn't in the list (from the other ruleset, or a custom name) stays selected and is kept.
- **A subclass from the other ruleset is kept, not replaced.** If you switch a character's ruleset, the subclass keeps its own features, shown with "(2014 rules)" or "(2024 rules)"; you can pick a new one on the Progression tab or in the editor.
- **The character creator asks for the ruleset on the Class step**, so the subclass list matches the rules you're using. Level-1 features no longer list a subclass choice that comes at level 3 under the 2024 rules.
- **Circle of the Land spell lists** now show all eight spells for each 2014 land.
- **The Progression tab names your subclass features** on every level that grants one (for example the 2014 Cleric's level-1 domain feature), not only on levels with a "Domain Feature"-style placeholder.
- **New 2024 subclass choices that the app has no picker for yet** — for example the Wild Heart's animal options or the Beast Master's companion type — are shown as feature descriptions only for now.

### Fixed
- **2024 characters get every Ability Score Improvement.** The 2024 class progression kept only the level-4 ASI, so the creator allowed one feat/ASI at any level and the sheet's Progression and feature lists lost later ASIs and subclass-feature levels.
- **2024 Circle of the Land Druids can choose their land** (the choice was stuck at level 2, before the subclass unlocks).
- **Bear Totem Barbarians get resistance to all damage except psychic while raging.**
- **Multiclass rows in the creator can't pick a subclass before the level that unlocks it.**
- **A Champion's Additional Fighting Style no longer replaces the first one**, and 2024 Champions get it at level 7.
- **2024 Hunter Rangers** get the 2024 choices (Hunter's Prey and Defensive Tactics) instead of the 2014 ones.
- **Class feature text no longer says a subclass is chosen at level 1 or 2** when the 2024 rules choose it at level 3. The 2024 Cleric's progression no longer shows domain features at levels 2 and 8.

## v1.8.1 — 2026-09-13

### Changed
- **A long rest now regains half your Hit Dice (at least one), not all of them** — the rule in both the 2014 and 2024 books. The Long Rest tooltip already said "half"; the rest itself refilled every die.
- **Levelling up no longer heals you to full or refills your Hit Dice.** Your current HP goes up by the HP you gained and you get the new level's Hit Die, the same as your maximum. This applies to the sheet's Level Up and the editor's Lv Up.
- **Settings describes the database accurately.** The data-source setting only affects the Spells and Equipment browsers, and the shared-database card no longer claims characters are synced — characters always stay on your own device.

### Fixed
- **Search no longer crashes the page on `+`, `(` or `?`.** Typing the start of "+1 Longsword" into the Equipment, Spells or inventory search threw an error and replaced the page with "Something crashed"; in database mode it also switched you to Local mode. Search text is now matched literally, so "Acid (vial)" finds the vial too.
- **The character sheet no longer freezes class, level and subclass after a level-up.** A single-class character levelled on the sheet stopped responding to the editor's Lv Up, a class change, or a subclass picked on the Progression tab — the sheet kept showing the old level's slots, features and hit dice. Existing characters are repaired automatically. The editor also now edits a multiclass character's classes properly.
- **Progression choices are stored against the right level.** Picking the level-4 ASI on a level-8 character saved it as the level-8 pick; the level-6 card then showed it as its own and picking there undid the earlier bonus (two ASIs taken, one applied). Re-clicking the chosen ASI no longer applies it again, and multiclassing no longer hides your first class's earlier picks. Picks saved this way on existing characters are moved to the card they belong to when you open the sheet.
- **Half-feats from the Progression tab use the ability you choose.** Resilient, Observant, Athlete and the armour feats always boosted the first listed ability, and Resilient never granted its saving-throw proficiency. The card now asks which ability, and Resilient adds that save.
- **Barbarian and Monk Unarmored Defense now counts on the sheet** (10 + DEX + CON / 10 + DEX + WIS). The sheet was overwriting the correct AC from character creation with 10 + DEX.
- **Monks use Dexterity for unarmed strikes and monk weapons, and the Martial Arts die follows your Monk level** — a multiclassed Monk no longer gets the die for their total level, and 2024 Monks get the larger 2024 dice (d6 up to d12).
- **Spell attacks and save DCs on the Actions tab use your casting ability.** They used Intelligence for every class, so a new Cleric's Guiding Bolt was several points too low.
- **Level-1 Paladins and Rangers (2014 rules) no longer show a spell save DC or allow prepared spells** — they gain Spellcasting at level 2. In the character creator, Paladins and Rangers above level 1 could never pick spells at all; they now can, and they get the Fighting Style picker too.
- **Jack of All Trades now works** — Bards add half their proficiency bonus to skills they aren't proficient in, to passive scores and to initiative. Passive Perception, Investigation and Insight now also count expertise.
- **Milestone characters can level up from the sheet.** The Level Up window was only reachable from the XP bar, so a milestone character could never add a class. There is now a Level Up button in the header.
- **Finishing or cancelling a short rest while the die is rolling no longer crashes the sheet**, and cancelling Level Up mid-roll no longer levels you anyway. A short rest at full HP with no Hit Dice is no longer refused, so Warlock pact slots and short-rest features still come back.
- **Hit-die healing and level-up HP include your CON bonus from items**, matching the "+ CON" shown on the button. Tough now adds its +2 HP when you level up on the sheet or in the editor.
- **Homebrew armour's +1/+2/+3 now raises your AC.**
- **Wild Shape uses:** a 2014 Archdruid (level 20) has no use limit, and 2024 Druids get 3 uses at level 6 and 4 at level 17.
- **Multiclass requirements check the classes you already have**, as the rules require, using the scores shown on your sheet.
- **Ammunition:** a weapon no longer keeps firing ammo you've unequipped or used up; picking up a stack you'd emptied starts full instead of at 0; and items like the Hammer of Thunderbolts or a crossbow bolt case are no longer spent as bolts.
- **Switching the column count no longer makes widgets vanish.** Going from 4 columns to 2 used to hide anything in the far column, including the tabs, with no way back except Reset Layout.
- **Weapon Mastery shows for any martial class in a 2024 multiclass**, not just the first class. Magic weapon names no longer repeat their bonus ("+1 Longsword +1").
- **Character creator:** going back and changing your class, race, background or level no longer saves leftover picks — another class's spells, extra feats and their ability bonuses, tools, duplicate languages, or a subclass or fighting style you aren't high enough level for. A skill you already have from your background or race can't be wasted as a class pick. Blank multiclass rows no longer inflate your level, and the number fields no longer jump while you type.
- **Character editor:**
  - Uploaded portraits no longer show as broken images; they are stored with the character like the creator's.
  - The Gold field now changes the gold shown on the sheet.
  - "Track Ammunition" shows its real state.
  - The standard-array and point-buy tabs no longer reset scores you didn't touch.
  - Spell limits for a multiclass character use each caster class at its own level.
  - Prepared-spell limits include your casting modifier.
  - Saving no longer overwrites HP, equipment or ammo changed on the sheet in another tab.
  - A save that couldn't be written (storage full) says so instead of "Saved!".
- **3D dice:** on a computer without WebGL, the first roll blanked the whole app — rolls now resolve without the animation. A d100 can land on any number from 1 to 100, not only multiples of 10. Long sessions no longer slow down from dice animations that never stopped.
- **Campaigns:** a campaign page no longer crashes when the server returns an error, and shows "Campaign not found" or "Database not connected" instead. Creating a campaign without a name, or with the database offline, now tells you why. A trailing space in your player name no longer hides the Link Character button, and the character picker no longer lists a blank entry.
- **Spells page:** "+ Add Spell" works in the default Local mode, saving the spell as homebrew. Paladin is in the class filter, and slow database searches no longer overwrite newer results.
- **Homebrewer:** Test Roll no longer shows "− NaN". A spell with upcast scaling can be turned into a cantrip.
- **Number fields:** pressing Enter in a number field now keeps what you typed instead of saving the old value.
- **Settings:** choosing a data source highlights it straight away. Saving a mistyped MongoDB address no longer throws away the working one.
- **Deleting a character** also clears its saved layout and the navbar's "My Sheet" link to it.
- **Server:**
  - A crafted request could read, overwrite or delete files outside the characters folder. It is now refused.
  - Web pages from other sites can no longer trigger updates, change the database setting or edit characters.
  - A malformed settings request can no longer crash the server.
  - Database pages answer immediately when no database is configured, instead of hanging for 10 seconds.
  - A second copy of the server says the port is in use.
- **Updates never discard your own work.** The launchers and the Home page's Check Updates only offer an update when your copy is behind GitHub — not when it has local commits that `git reset --hard` would have wiped. A failed dependency install after an update is reported instead of showing "Updated!".
- **Database seed scripts no longer delete each other's data** (magic ammunition, racial abilities and extra spells were wiped when a related script was re-run).

## v1.8.0 — 2026-09-13

### Added
- **`OND.desktop` launcher for Linux desktops.** A desktop entry at the repo root that opens a terminal and runs `start.sh` — the same update check, dependency install, both servers and browser open as the launcher, and Ctrl+C stops everything. It goes through the new `scripts/ond-desktop.sh`, which loads nvm first (a desktop entry does not get the PATH from `~/.bashrc`, so nvm's Node.js would otherwise be missing) and then hands off to `start.sh`. Comes with a d20 icon (`client/public/assets/ond-icon.png`, SVG source alongside it).
- **The app now has a favicon.** The same d20 logo shows in the browser tab and in bookmarks on every OS, via a `<link rel="icon">` in `client/index.html` pointing at `/assets/ond-icon.png`.
- **New `/ond-init` command in the dev workflow.** Starts a Claude Code session on this repo: reads `CLAUDE.md`, the gotchas file, the workflow and the architecture doc, takes stock of the repo (branch, dirty files, unreleased changelog, version drift, dependency platform, running servers, test baseline) and of any in-flight plans, increments and reviews, then gives a short briefing and the recommended next command. `Docs/WORKFLOW.md` updated.

## v1.7.0 — 2026-09-13

### Added
- **Linux launcher (`start.sh`).** The same one-file bootstrap as `start.bat`: checks for Node.js and Git, clones the app into `OND-App/` when run on its own, offers updates, installs dependencies, starts both servers in one terminal and opens the browser. Ctrl+C stops everything.
- **One checkout now runs on both Windows and Linux.** Installed dependencies are platform-specific (Vite's bundler ships a native binary per OS), so a folder set up on Windows could not run `vite`, `vitest` or a build on Linux, and vice versa. A new `scripts/ensure-deps.js` — used by both launchers and by `npm install` at the repo root — records which platform the dependencies were installed for and rebuilds them when the platform changes. The first launch after this update rebuilds dependencies once.

### Changed
- **`start.bat` restarts itself after you accept an update.** Saying "y" to "New version available" now opens a fresh launcher window running the updated file and closes the old one, instead of continuing to run a file that was just rewritten underneath it (which could print a stray "not recognized" line, or worse after a future change).
- **New `/ond-push-update` command in the dev workflow.** The one command that commits and pushes. It checks the test suite, the build and any open HIGH review findings first, then always bumps the version (renaming the Unreleased changelog section with the version and date, updating `client/src/version.js`, re-adding a fresh Unreleased section), commits in the repo's `vN.N.N: summary` form, backs up the version being replaced to a `backup/vX.Y.Z` branch (GitHub keeps at most 3 branches: `main` plus the two newest backups; older backups are pruned), pushes to `origin/main`, and drafts the Discord announcement. Refuses to push without a version change. `Docs/WORKFLOW.md` updated.

### Fixed
- **`start.bat` no longer floods the terminal with download errors after downloading the app.** When only `start.bat` was downloaded, it cloned the app into `OND-App` correctly and then looped forever printing "Downloading…" and "Download complete!" — the relaunch jumped back to the original folder, tried to clone again, and never noticed the clone had failed. It now opens the real launcher inside `OND-App` in its own window, and the original window repeats one clear message instead: "The app has been downloaded — you can delete this start.bat now." That repetition is on purpose, so the window can't be mistaken for a stuck download; close it whenever you like. Double-clicking the outer `start.bat` again just hands off to `OND-App` without re-downloading. If you already have an older standalone `start.bat`, download it again once; the copy inside `OND-App` is updated automatically.

## v1.6.2 — 2026-09-06

### Fixed
- **Custom spells were listed over and over on the character sheet.** A homebrew spell could appear ten or more times in the spell list and browser. The helper that returns the built-in spell list was handing out the actual shared list rather than a copy, and the sheet appended your homebrew spells onto it — so every time the list was rebuilt (each spell-browser keystroke, each change to your prepared spells) another copy of every custom spell was added, and it kept growing until you reloaded the page. The built-in spell and equipment lists are now protected from being modified by anything that reads them.

## v1.6.1 — 2026-09-06

### Fixed
- **Weapon Mastery no longer shows up for 2014 characters.** The mastery badge on the Actions tab was correctly hidden for a 2014 character, but the weapon's detail panel still displayed "Mastery: Sap" and its full rule text — a 2024-only mechanic presented as though it applied. Both places now agree.

## v1.6.0 — 2026-09-06

### Added
- **Weapon Mastery on homebrew weapons.** Pick one of the eight 2024 mastery properties (Cleave, Graze, Nick, Push, Sap, Slow, Topple, Vex); it shows on the character sheet for 2024 characters whose class has the Weapon Mastery feature.
- **Duplicate a homebrew item** with one click — the fast way to build a +1 / +2 / +3 family.
- **Per-type validation in the Homebrewer.** Each type now requires the fields the character sheet actually needs, with the missing ones named inline, and warns when a new item's name collides with an existing one (the built-in item wins on the sheet).
- **Homebrew spells are searchable in the character editor's spell override**, not just by typing the name in by hand.
- **The homebrew list is sorted** by type and then name instead of by creation order.
- **Plan review stage in the dev workflow.** A new `/ond-plan-review` command (and `ond-plan-reviewer` agent) audits an implementation plan *before* any code is written — verifying the plan's claims against the real code, stress-testing how the increments are sliced and ordered, and checking that each test gate would actually catch its bug. It exists because red/green gates verify code-matches-spec but cannot tell you the spec was wrong.

### Fixed
- **Homebrew share codes work again.** "Copy Share Code" did nothing at all for most spells: the encoder could not handle any character above the Latin-1 range, and em dashes, curly quotes, bullets and ellipses are exactly what ends up in a pasted spell description. The error was thrown away silently, so the button just never said "Copied". Share codes are now UTF-8 safe, the code is always shown in a selectable box (so a blocked clipboard is no longer a dead end), and import failures say what went wrong. Codes generated by the old version still import correctly.
- **Cantrips finally scale with your level.** Every damage cantrip was stuck at its level-1 damage — Fire Bolt read 1d10 at level 17. Cantrips now gain a die at levels 5, 11 and 17, as they should. Eldritch Blast is deliberately left alone (it gains extra beams, not extra dice), as are racial features like the Dragonborn breath weapon, which follow their own progression.
- **Ranged weapons showed the wrong range.** Every bow, crossbow and sling displayed "80/320 ft." regardless of its actual range — a Longbow now correctly reads 150/600 and a Sling 30/120.
- **Homebrew armour no longer breaks AC.** Armour saved without an armour type fell through to a fallback that added your DEX modifier — including to heavy armour, which never adds DEX. Armour type and base AC are now required, and the form shows the AC formula for the type you pick.
- **Homebrew weapons keep their properties.** "Versatile" is now saved with its two-handed die, and "Thrown"/"Ammunition" with their ranges, in the same form the character sheet reads — so a homebrew versatile weapon finally shows both its one-handed and two-handed damage buttons instead of only the one-handed one.
- **Homebrew number fields accept 0 and empty.** Clearing Bonus or Stack Size snapped the value to the minimum instead of leaving it alone, and STR Requirement and AOE Size were being stored as text rather than numbers.
- **Switching an item's type no longer carries the old type's data.** Building a weapon and then switching it to armour used to save the weapon's damage, properties and ammo type onto the armour.
- **The spell form no longer asks for the same thing twice.** It rendered two identical class pickers, labelled "Classes" and "Spell Lists (Classes)".
- **Homebrew ammunition finally uses its stack size and its extra damage.** Both were collected by the form and read by nothing: custom ammo always arrived as 20, and "extra damage added when this ammo is used" was discarded. Flame Arrows with 1d6 fire now add 1d6 to the bow's damage roll.
- **Homebrew attunement and strength requirements show up.** Items marked "requires attunement" stored the flag under a name nothing read, and the homebrew section of the Equipment page never displayed attunement or strength requirements at all.
- **Importing a share code no longer rejects perfectly good items.** The new per-type validation was also being applied to imports, so a spell created before a field became required — for example one with no school — could be exported but never imported back. Imports are now accepted and the missing fields are named so you can complete them; only genuinely malformed or hostile codes are refused.
- **Homebrew attunement can be turned off again.** Ticking or unticking Attunement on an item you were *editing* did nothing at all: the checkbox wrote one of the two names the flag is stored under, and the other one always won.
- **Homebrew gear is no longer hidden by the category filter** — on the Equipment page *or* in the character sheet's inventory browser. Custom items and ammunition disappeared when you filtered to "Adventuring Gear" / "Gear".
- **Weapon Mastery no longer shows on 2014 characters.** The mastery badge was displayed for any Fighter, Barbarian, Paladin, Ranger, Rogue or Monk regardless of ruleset; it is a 2024-only feature.
- **Imported share codes are validated.** A malformed or hand-edited code could previously write an unusable record straight into your homebrew library, which then crashed the editor when you opened it.
- **A failed homebrew save no longer looks like a successful one.** If your browser's storage was full, the form closed and reset as though the item had saved, and the item was simply gone. It now tells you and keeps your input.

### Changed
- **All homebrew reads go through one place** (`utils/homebrew.js`), which tidies up old records on the way out — old field names, missing lists and text-where-a-number-belongs are all handled. Saving or deleting one item only ever rewrites that item; anything the app does not recognise is left on disk exactly as it was.
- **`/ond-execute-ultra` now runs the whole workflow**, not just the build half. It accepts a plain-English request as well as a plan file: given a request it writes the plan first, then always gates it through the plan review before generating increments. A plan that needs revision is revised and re-reviewed once; if a blocking finding survives, the run stops and hands the plan back rather than building from it.
- **The `ond-*` workflow commands can now be invoked by Claude**, not only typed by the user, so the full chain can be run from a plain-English request.
- `Docs/WORKFLOW.md` updated for the new stage, the new command, and the revised `/ond-execute-ultra` pipeline.

## v1.5.3 — 2026-08-30

### Fixed
- **Tooltips no longer drift when you scroll.** A tooltip is positioned against the viewport, so scrolling while hovering left it floating over unrelated content. It now disappears on scroll or resize and re-appears correctly on the next hover.
- **Tooltips near the right edge are no longer squeezed narrow.** They rendered tall and skinny instead of using their full width.
- **Tooltips now appear on keyboard focus**, not just mouse hover.

## v1.5.2 — 2026-08-30

### Fixed
- **Tooltips are no longer cut off.** Hovering the header buttons (Heroic Inspiration, Short Rest, Long Rest, and the edit/layout buttons) showed a tooltip sliced in half. The tooltip was positioned inside the sheet, and the sheet clips its own overflow — so the box was cropped by its container. Tooltips now position themselves against the viewport instead, so they escape that clipping entirely, flip below the button when there isn't room above, and stay on screen near the right edge.

## v1.5.1 — 2026-08-30

### Fixed
- **The character sheet header no longer cuts off its buttons.** "Heroic Inspiration", "Short Rest" and "Long Rest" were being clipped instead of wrapping — the sheet-wide overflow containment added in v1.5.0 hid the overflow rather than letting the row move down. The header now wraps and the button labels never break.
- **The top navigation no longer clips or overlaps its links.** "⚙ Settings" was cut off on narrower screens and the page overflowed sideways. Nav spacing now scales with the viewport (identical at 1280px and wider), labels never wrap, Settings is pinned so it is never the item squeezed, and the link row scrolls instead of letting links paint over each other. The "Odyssey & Dragons" subtitle and the "My Sheet" shortcut drop below 1250px so every remaining label stays whole. Verified in Chrome at 1280 / 1101 / 1024 / 900px with the "My Sheet" link present. (At 768px and below the link row still clips — the nav needs a proper collapsed menu for phones.)

## v1.5.0 — 2026-08-16

### Fixed
- **Magic Initiate's bonus spell is capped to 1st level.** A spellcaster who also took the feat got an extra spell slot in the editor that could be filled with anything up to their normal maximum — a level-5 Wizard could spend it on Fireball. The feat only ever grants a 1st-level spell, and the picker now enforces that.
- **Level-up HP rolls the die again.** The Level Up modal passed a bare `d10` to the dice roller, which read the `10` as a flat bonus rather than a die — so "Roll for HP" silently granted the maximum every time and threw no dice. The formula parser now treats a countless die as a single die, and the level-up path sends an explicit count like the short-rest path already did. *(found in review)*
- **The dice roller can no longer get stuck.** If the 3D dice failed to initialise (WebGL unavailable, context lost), the in-flight guard was never cleared and every subsequent roll silently did nothing until a page reload. A watchdog now releases the guard. *(found in review)*
- **The editor's spell list no longer shuts out feat casters.** A Fighter with Magic Initiate was told "Fighter is not a spellcaster", and a Paladin's cantrip picker never rendered, so the feat's spells could only be added from the character sheet. The editor now counts feat-granted spell lists and adds the feat's 2 cantrips + 1 spell to its limits. *(found in review)*
- **Character data no longer gets wiped by the server copy.** The character sheet writes equipped items, ammo, spent spell slots, feature uses, conditions, attunement, death saves and multiclass levels to localStorage only — but the server's stale backup could overwrite it on the next load, which is why arrows refilled themselves and gear unequipped after a level-up. localStorage is now authoritative: the server copy is only adopted when there is no local copy at all, and the character list no longer overwrites local characters either. The editor now sends the *complete* character to the server, so the backup stops being lossy. (Characters already wiped can't be recovered — that data has to be re-entered.)
- **Magic weapons no longer double-count their bonus.** A `+1 Longsword` stores its bonus in both its damage string and its `bonus` field, so one-handed damage was rolling `1d8+1` *plus* the `+1` again. Damage strings are now sanitized at read time, so the 1H and 2H buttons finally agree.
- **Weapons with flat damage roll correctly.** Blowgun (`1`) and similar non-dice weapons returned a total of 0; they now roll their own base damage plus the ability modifier (a Blowgun with DEX +2 deals 1 + 2 = 3). Weapons with no damage value (Net) no longer show a dead damage button.
- **Advantage/disadvantage keeps negative modifiers.** A negative attack bonus (rendered as `1d20+-2`) silently became `+0` on advantage and disadvantage rolls.
- **Rolls can no longer eat each other.** Starting a second roll while dice were still in the air dropped the first roll's result, leaving the previous number showing on the button. Roll buttons are now disabled while dice are settling.
- **Long text no longer widens the character sheet.** Every grid track on the sheet now uses `minmax(0, 1fr)` and row cells allow shrinking, so long feature descriptions, spell names and homebrew item names wrap instead of stretching the page sideways.

### Added
- **Magic Initiate now works after character creation.** The class whose spell list you chose is saved on the character (`featSpellLists`), and both the sheet's spell browser and the editor's spell list now include that class — so a Paladin with Magic Initiate can finally pick the 2 cantrips the feat grants. The class list follows the ruleset: Bard/Cleric/Druid/Sorcerer/Warlock/Wizard for 2014, Cleric/Druid/Wizard for 2024. The editor gained a picker so existing characters can set (or change) their list.

### Changed
- **The character sheet's spell browser now covers all of your classes.** It previously filtered to the primary class only, so multiclass characters couldn't browse their second class's spell list.

## v1.4.0 — 2026-07-19

### Added
- **Skilled feat now grants its 3 proficiencies.** Selecting the Skilled feat in the creator shows a picker to choose any combination of 3 skills or tools; the chosen skills are added to the character's skill proficiencies and the chosen tools to tool proficiencies. In the editor, the skill/tool limits are raised to make room for the picks (add them in the Skills and Tools sections). Data-driven via `FEAT_PROFICIENCY_GRANTS` so other proficiency-granting feats can be added later.
- **Half-feat ability score increases now actually apply.** Feats that grant a `+1` (Actor, Durable, Keen Mind, Linguist, Heavily/Heavy Armor/Armored — fixed; Athlete, Lightly/Moderately Armored, Observant, Tavern Brawler, Weapon Master, Resilient — player's choice) now raise the chosen ability at creation (capped at 20), flowing into HP, AC, save DCs, and checks. Choice feats show an ability picker; fixed feats apply automatically with a confirmation line. Driven by `FEAT_ABILITY_BONUSES`.
- **Resilient** now also grants saving-throw proficiency in the chosen ability, and **Tough** now adds `+2` max HP per level at creation (`FEAT_HP_PER_LEVEL`).
- **Spell override in the character editor.** A new "Override — add any spell" toggle in the editor's Spells section lets you add *any* spell by name or by searching the full spell list — ignoring class list, spell-level, and known/prepared limits. Works even on non-spellcasters (for item/feat-granted spells and homebrew). Mirrors the existing feat override.
- **Versatile weapons roll their two-handed die automatically.** Versatile weapons (longsword, battleaxe, etc.) now show a **2H** damage button next to the one-handed roll, using the die from the weapon's `versatile (…)` property. Great Weapon Fighting reroll applies only to the two-handed grip, and Dueling only to the one-handed grip.
- **Rollable class features.** Second Wind (heal `1d10` + level), Sneak Attack (scaled `NdX` d6), Divine Smite (`2d8` radiant), Bardic Inspiration, and Song of Rest now show a **roll button** right in the Actions tab's feature list, so you don't have to look up and roll the dice by hand. Driven by `utils/featureRolls.js`.
- **Racial natural weapons.** Aarakocra **Talons** (`1d4` slashing) now appears as a real rollable attack on the Actions tab, with attack and damage buttons like Unarmed Strike — along with Lizardfolk Bite, Tabaxi/Tortle/Leonin Claws, and Satyr Ram (`NATURAL_WEAPONS`).
- **Magic Initiate grants its 2 cantrips + 1 first-level spell.** Selecting the Magic Initiate feat in the creator shows a picker: choose a class's spell list, then learn 2 cantrips and one 1st-level spell. They're added to the character and the sheet raises the cantrip/spell counters by the feat's allowance so they don't read as over-limit. (In the editor, use the "add any spell" override.)
- **Stat Breakdown tab in the character editor.** A new read-only "Stat Breakdown" tab shows how every number is built — ability scores (base + misc bonus), proficiency bonus, initiative, AC, max HP, passive Perception, spell save DC/attack, all saving throws, and all skills — each with its component parts, so you can see at a glance why a stat is high or low and where to fix it.

- **Editor overrides & misc-bonus boxes.** The character editor gained flexible controls that the sheet honors:
  - **Armor Class** — a *Misc AC Bonus* box (rings, natural armor, cover) and an *Override AC* toggle for a fixed value. Previously AC was uncontrollable because the sheet always recomputes it from equipped armor; now the bonus is added to that calc and the override replaces it outright.
  - **Initiative Bonus** — a misc modifier added to the sheet's DEX + feat initiative.
  - **Ability Scores** — per-ability *Misc Bonus* boxes (items/homebrew) kept separate from the base score and applied into every derived stat (checks, saves, DCs, initiative, AC) on both the editor preview and the sheet.
  - **Skills** — an *Override — ignore skill limit* toggle to add proficiencies beyond the class/background/feat cap.
  - **Saving Throws** — an *Override — edit any save* toggle to freely toggle any save proficiency (multiclass, Resilient, homebrew); previously locked to class saves.

### Changed
- The editor's Features & Feats section now shows a reminder for any feat with mechanical effects (proficiencies, ability increase, save proficiency, or bonus HP), pointing to the section where the value should be set. Editor stats stay manual to avoid double-counting a saved character's creation-time bonuses.

### Fixed
- **Actions tab crash (`gwfApplies is not defined`).** The versatile-weapon refactor renamed the Great Weapon Fighting flag but left one reference in the fighting-style badges, throwing a ReferenceError that blanked the whole sheet. Fixed the reference; also caught and fixed a latent missing import (`syncPrimaryFromClasses`) that would have crashed the sheet's level-up/add-class path.
- **Initiative now respects the ruleset for the Alert feat.** Alert changed between editions — 5e (2014) grants a flat **+5** initiative, while 5.5e (2024) grants **+proficiency bonus** instead. The sheet applied a hardcoded +5 for both; it now uses the character's ruleset, so a 2024 Alert character's initiative matches the revised rules.
- **`NumInput` no longer snaps `0`/empty entries to the minimum.** `parseInt('0')` is falsy, so the old `parseInt(raw) || (min ?? 0)` fell through to `min` — which made the new negative-minimum boxes (Misc Ability/AC/Initiative bonuses) jump to **-10 / -20** and refuse to accept `0`. Now only a genuinely empty/NaN entry becomes `0`, then clamps to `[min, max]`. (If a character already saved a bad -10 bonus, just set it back to 0.)
- **Switching a character's ruleset now fully propagates to spellcasting.** The character editor and creator previously computed spell limits without regard to the 2014/2024 toggle, so a **2024 Paladin or Ranger couldn't prepare any spells below level 2** (their Spellcasting is a level-1 feature in 2024). Spell limits now thread the ruleset through `getSpellLimits`/`getSpellInfo`/`maxSpellLevel`: 2024 half-casters cast from level 1, and a 2024 Ranger is treated as a prepared caster. (Paladins and Rangers correctly have **no cantrips** in either ruleset — that's the actual rule, not a bug; use the "add any spell" override to house-rule cantrips onto a character.)
- Active weapon-buff spells (Hunter's Mark, Hex, etc.) can no longer be activated with no spell slot available — the Activate toggle now enforces the slot cost like the Cast button (deactivation is still always allowed). *(code review)*
- Short-rest feature-recharge scan now uses the ruleset-aware class levels, so a future 2024 short-rest feature would reset correctly. *(code review)*
- A 2024-ruleset Ranger's spell-preparation limit now uses the prepared-caster formula (WIS mod + half level) instead of the 2014 known-spells table. *(code review)*

---

## v1.3.0 — 2026-07-19

### Added
- **Active weapon-buff toggles.** Spells that add a die to your weapon attacks — Hunter's Mark, Hex, Divine Favor, Elemental Weapon — now have an **Activate** toggle on the Spells tab (activating spends a slot). While active, the die is added to your weapon damage rolls on the Actions tab and shown as a badge on each attack; active buffs end on a long rest.
- **Ruleset toggle (2014 / 2024)** in creation and the editor, stored per character, now applied across **every class**:
  - **Level-1 Weapon Mastery** for Barbarian, Fighter, Monk, Paladin, Ranger, Rogue.
  - **Level-1 Spellcasting** for Paladin and Ranger (2 first-level slots; level 2+ matches the half-caster table).
  - **Divine Order** (Cleric), **Primal Order** (Druid), **Innate Sorcery** (Sorcerer), **Eldritch Invocations at level 1** (Warlock), **Ritual Adept** (Wizard).
  - **All classes choose their subclass at level 3** (the level-up prompt and progression respect this).
  - 2014 characters and Artificer (not in the 2024 PHB) are unchanged. Feature text is written in the app's own words.
- **Mythic Odysseys of Theros content.** New playable races **Leonin** (+2 CON/+1 STR, claws, Daunting Roar, Hunter's Instincts) and **Satyr** (+2 CHA/+1 DEX, ram, Magic Resistance, Mirthful Leaps, Reveler), plus subclasses **Oath of Glory** (Paladin) and **College of Eloquence** (Bard) with their features. Trait/feature text is summarized in the app's own words.
- **Feat override in the character editor.** The Features & Feats tab now has an "Override — add any feat" toggle that lets you add feats beyond the ASI limit and type in a **custom feat name** (for homebrew feats or DM grants).

### Fixed
- **Character editor now stays in sync with the sheet.** The editor loaded server-first, but the sheet runs with sync disabled and writes edits (prepared spells, etc.) only to `localStorage` — so spells added on the sheet didn't appear in the editor (and saving from the editor could overwrite sheet-only changes). The editor is now **local-first**, reading the same master copy the sheet writes.
- **Spell selection now respects limits and slots.** The Spells tab shows Cantrips X/Y and Spells X/Z counters (prepared casters use ability modifier + level; known casters use their class table; summed across multiclass) and blocks preparing beyond the limit. Each leveled spell now has a **Cast** button that spends a spell slot of its (upcast) level and is disabled when no slot is available.
- **Features tab now lists all class features.** Its "Class Features" card previously only showed the sparse stored `char.features` array (empty for most classes), so features like Spellcasting and Arcane Recovery didn't appear. It now uses the same derived list as the Actions tab — every class feature for the character's level(s), with descriptions and unlock levels.
- **Fighting styles now affect combat (all of them).** Applied on the character sheet and shown as a badge on affected weapons: Archery (+2 ranged attack), Dueling (+2 damage, one-handed melee), Defense (+1 AC in armor), Great Weapon Fighting (reroll 1s & 2s on two-handed/versatile melee damage), Two-Weapon Fighting (light melee). Previously the chosen style was stored but never used. Works for single- and multi-class characters.
- **Automatic ammunition tracking works for homebrew weapons.** Ammo use is now detected when a weapon declares an `ammoType` (not only when it has the "Ammunition" property), and compatible ammo is matched by `ammoType` (including homebrew ammo, `category: 'ammo'`), so custom bows/crossbows consume their ammo correctly.

---

## v1.2.0 — 2026-07-19

### Added
- **Long Rest confirmation toast** — Taking a long rest now shows a "Fully Rested" popup summarizing HP restored, hit dice regained, and that spell slots & feature uses were reset (mirrors the existing short-rest toast).
- **Limited-use feature counters** — Class features with limited uses (Lay on Hands, Rage, Second Wind, Action Surge, Ki, Channel Divinity, Bardic Inspiration, Divine Sense, Sorcery Points, etc.) now show a −/＋ counter on the Actions tab showing remaining/max. Max scales with class level and ability modifier (e.g. Lay on Hands = 5 × paladin level, Divine Sense = 1 + CHA). **Long rest** resets every counter to full; **short rest** resets short-rest features (Second Wind, Action Surge, Ki, Channel Divinity, Wild Shape…). Backed by the new `utils/featureUses.js`.
- **Full multiclassing support** — Multiclass characters are now computed correctly everywhere, not just recorded at creation. A new `utils/multiclass.js` normalizes single- and multi-class characters into one `classes` array (`[{class, subclass, level}]`) and derives combined stats; existing single-class saves keep working untouched.
  - **Spell slots** use the RAW combined **caster level** (full casters full, half casters ÷2, Artificer ÷2 rounded up, Eldritch Knight / Arcane Trickster ÷3). A single spellcasting class still uses its own class table. **Warlock Pact Magic is tracked separately** and can coexist with standard slots.
  - **Spell save DC / attack** shown per spellcasting class (each uses its own ability).
  - **Extra Attack** takes the best single class instead of stacking across classes.
  - **Features** on the Actions and Features tabs aggregate every class at its own level (plus each subclass's features).
  - **Hit dice** display as per-class pools (e.g. `5d10 + 5d6`); the short-rest modal lets you pick which die to spend; Pact slots recover on a short rest when Warlock is any of the classes.
  - **Level Up modal** on the sheet lets you advance an existing class or **multiclass into a new one** (enforcing PHB ability-score requirements and granting the reduced multiclass proficiencies). It now **prompts for a subclass** whenever the advanced/added class reaches its subclass-unlock level without one, writing it to the correct class.
  - **Progression tab is fully per-class:** it renders one section per class (each with that class's own progression table, next-level preview, and available choices). Level-up choices (ASI/feat, subclass, fighting style, metamagic, invocations, etc.) are stored **namespaced by class** so classes no longer collide; subclass and fighting-style picks apply to the correct class, and defenses/resistances aggregate across all classes.
  - Class breakdown ("Fighter 5 / Wizard 5") shows on the sheet header, character cards, and the edit page.
- **Class Features & Actions on the Actions tab** — The character sheet's Actions tab now lists every class feature for the character's level (e.g. Lay on Hands, Rage, Second Wind, Channel Divinity, Sneak Attack) plus unlocked subclass features, alongside weapon and spell attacks. Each row shows the unlock level and opens its full description in the side panel. The list is derived from `CLASS_LEVELS` + `CLASSES` + `SUBCLASS_FEATURES` by level, so it works for **all 13 classes and all levels** — including existing characters whose stored `features` array was never populated at creation. Generic bookkeeping rows (ASI, "Fighting Style", "<X> Feature" subclass placeholders) are filtered out; the real chosen fighting style and any stored/homebrew features are merged in.
- **Feat effects feed into the character sheet** — Feats with concrete, evaluable effects now update the sheet automatically:
  - **Alert** → +5 Initiative
  - **Observant** → +5 passive Perception and passive Investigation
  - **Medium Armor Master** → raises the medium-armor DEX cap from +2 to +3 in the AC calculation (when medium armor is equipped)
  - **Tavern Brawler** → Unarmed Strike die becomes 1d4 (instead of 1) on the Actions tab

  Additive derived-stat bonuses are data-driven via the new `FEAT_EFFECTS` table (`dndConstants.js`); equipment/context-conditional feats are evaluated inline where the sheet already knows the condition. Ability-score feat bonuses remain applied at creation, and stored/editable stats (speed, max HP — Mobile, Tough) are intentionally left to the level-up/edit flow to avoid double-counting.

### Fixed
- **Class features now show descriptions.** Features gained above level 1 came from `CLASS_LEVELS` (names only), so most had no text on the Actions/Features tabs. Added `utils/featureDescriptions.js` — a concise description for every class feature across all 13 classes and 20 levels (verified 100% coverage) — used as a fallback wherever a feature lacks its own text.
- Action side panel no longer renders "To Hit: +undefined" or a spurious "Proficient: No" for non-attack actions (e.g. class features) — those rows are now only shown when the data is present.
- Spell AOE data (`aoe`, `aoeShape`, `aoeSize`, `aoeDetails`) is now part of the `Spell` Mongoose schema, so `POST /api/config/upload-data` no longer drops it when pushing `client/src/data/spells.json` into MongoDB.
- `CharacterEdit` now falls back to `localStorage` (key `ond-char-{id}`) when the server has no copy of a character — local-only characters (id prefixed `local-`) can be edited and saved offline instead of failing to load. Saves always write the local copy first (merged like the server's update) and tolerate an unreachable server.

---

## v1.1.1 — 2026-07-14

### Added
- **Changelog modal** — Changelog button on home page opens a modal showing all version history with themed markdown rendering
- **Version number restyled** — Version badge now matches button styling, more visible

### Fixed
- **Changelog theming** — Modal and markdown renderer use CSS variables instead of hardcoded colors, follows active UI theme

---

## v1.1.0 — 2026-07-14

### Added
- **Spell AOE data** — 158 spells tagged with area of effect info (shape, size); auto-extracted from descriptions (Sphere, Cone, Cube, Cylinder, Line, Square, Wall)
- **AOE in Homebrew** — Spell creator has AOE checkbox with shape dropdown and size input
- **AOE display** — Blue AOE badge on Spells page; AOE info panel in CharacterSheet spell side panel
- **Homebrew test rolls** — DiceFormulaBuilder now has a "Test Roll" button that rolls the formula with 3D dice and shows full equation inline
- **Multi-modifier formula parsing** — `1d20+5+3-2` now correctly sums all modifiers (= +6)
- **Full homebrew spell customization** — Added attack type (melee/ranged), saving throw (STR-CHA), save effect, damage type, and class spell lists to spell creator
- **Full homebrew armor customization** — Added bonus (+1/+2/+3), STR requirement, stealth disadvantage to armor creator
- **Homebrew item/gear section** — Added subcategory (Adventuring Gear, Potion, Scroll, Wondrous Item, etc.), magical, and attunement fields
- **All homebrew fields compatible with share codes** — Import/export automatically includes all new fields
- **Weapon Masteries** — 2024 PHB weapon mastery system (Cleave, Graze, Nick, Push, Sap, Slow, Topple, Vex) with purple badge on weapon attacks and full descriptions in side panel

### Changed
- **Characters are now local only** — Removed sync toggle from Characters page and Character Sheet; all character data stays in localStorage
- **Dice physics revamp** — More tumbling, bounce, and spin across all force levels; relaxed settle detection for natural roll-out
- **Global dice force** — Force setting (Gentle/Normal/Strong/Mighty) moved to DiceContext; applies to ALL rolls (saves, attacks, manual), persists to localStorage

### Fixed
- **Feat object crash (Features tab)** — `Object.entries(FEATS)` destructured as `[name, desc]` where `desc` was the whole `{prereq, desc}` object, not the description string. Fixed by extracting `featInfo.desc` properly. Also hardened all feat/feature rendering in CharacterSheet and CharacterEdit to normalize objects to strings.
- **Null safety fixes** — Added guards for `toLowerCase()` calls on potentially null strings in CharacterCreate (language filter, tool proficiency) and CharacterSheet (weapon name access in actions and side panel)

---

## v1.0.0 — 2026-07-14

### Added
- **Weapon Masteries** — 2024 PHB weapon mastery system (Cleave, Graze, Nick, Push, Sap, Slow, Topple, Vex) with purple badge on weapon attacks and full descriptions in side panel
- **Spell Upcasting** — Cast spells at higher levels with auto-scaling damage formulas; 71 spells have scaling data
- **Spell Slot Tracking** — Easy +/- buttons per spell level for tracking slot usage
- **Spell Preparation Toggle** — Toggle prepared spells directly from the character sheet
- **Conditions Tracker** — Track active conditions (Blinded, Prone, Poisoned, etc.) that auto-modify rolls with disadvantage/advantage/auto-fail
- **Defenses Widget** — Add/remove resistances, immunities, and vulnerabilities from a searchable list
- **Rest System** — Short rest with hit dice spending modal; long rest with full HP/slot/hit dice restore
- **Ammo Tracking** — Auto-subtracts ammo when ranged weapons are used; configurable per character
- **Currency Conversion** — Convert between CP, SP, EP, GP, PP in the currency widget
- **Roll Log & Toast** — All dice rolls logged with toast notifications; roll log panel shows last 50 rolls
- **Heroic Inspiration** — Toggle button on character sheet header
- **Death Saves** — Track successes/failures with +/- buttons
- **Carrying Capacity** — Shows current weight vs STR x 15 limit
- **Attunement Slots** — Track attuned magical items (max 3)
- **Extra Attack** — Display for classes with Extra Attack feature
- **Image Cropper** — Zoom/pan/crop for character portraits
- **Equipment Rarity Colors** — Color-coded items (common through artifact) in inventory and browse
- **Homebrewer** — Create custom spells, weapons, armor, items, ammo with share codes (base64 import/export)
- **Progression System** — Level-up choices for ASI/feats, subclass selection, class features, and subclass features for all PHB subclasses
- **Campaign System** — Create campaigns with join codes, session logs, shared roll log
- **Widget Layout** — Draggable/reorderable character sheet sections with 2/3/4 column options
- **Settings Page** — UI themes (17 presets + custom), dice themes, database connection config with setup guide
- **Web Update Button** — Check for updates and pull latest from GitHub without using git CLI
- **Local-First Architecture** — All data works offline; database is optional
- **Homebrew in Character Sheet** — Custom items/spells appear in character sheet browsers
- **Equipment Browser** — Search and add equipment with rarity sorting (common on top, legendary on bottom)
- **3D Dice System** — Global force setting (Gentle/Normal/Strong/Mighty) applies to ALL rolls with distinct visual indicators
- **start.bat Launcher** — Auto-installs Node/Git, clones repo, checks for updates on launch

### Fixed
- Input deselection bug (NumInput component stores raw text while focused)
- PayloadTooLargeError for character portraits (10MB JSON limit)
- Search box focus loss (converted Widget from inline component to wrapWidget function)
- Heavy armor incorrectly adding DEX to AC
- Stealth disadvantage for heavy armor
- Feat objects crashing React render (normalize {prereq, desc} to strings)
- Blank character sheet on null char (hooks before guards)
- Git dubious ownership error for auto-updates

---

## v0.1.0 — 2026-07-12

### Added
- Initial release
- Character creation wizard (8 steps: race, class, abilities, skills, background, description, equipment, spells)
- Character sheet with ability scores, saves, skills, combat stats, HP tracking
- Spell browser with filtering
- Equipment browser with filtering
- 3D dice roller with Three.js physics
- 16 UI theme presets
- Local storage + MongoDB Atlas sync
- Express.js backend with REST API
