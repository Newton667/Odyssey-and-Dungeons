# Monster data sources

OND bundles only SRD monsters (CC-BY-4.0): SRD 5.1 for the 2014 rules and SRD 5.2 for the 2024 rules.
`build-srd-monsters.mjs` regenerates `client/src/data/monsters-2014.json`, `monsters-2024.json` and
`MONSTERS-LICENSE.md` from the three pinned files in `srd-sources.json`.

| Source | Used for | Records | Repository license |
|---|---|---|---|
| 5e-bits `5e-srd-api` @ `a2a71c4`, `packages/5e-database/src/2014/en/5e-SRD-Monsters.json` | SRD 5.1 stat blocks | 334 (316 creatures + 18 forms) | MIT (SRD content CC-BY-4.0) |
| 5e-bits `5e-srd-api` @ `a2a71c4`, `packages/5e-database/src/2024/en/5e-SRD-Monsters.json` | SRD 5.2 stat blocks | 341 (323 creatures + 18 forms) | MIT (SRD content CC-BY-4.0) |
| Open5e `open5e-api` @ `50dbe59`, `data/v2/wizards-of-the-coast/srd-2024/Creature.json` | only `initiative_bonus` (2024 printed initiative) | 331 | Modified MIT, excepting SRD content |

The old `5e-bits/5e-database` repository was archived on 2026-10-02; its data lives in `5e-srd-api` now.
URLs are pinned to commit hashes and every file is sha256-checked (a mismatch aborts the build).

## Running it

```
node scripts/monsters/build-srd-monsters.mjs              # download, convert, write
node scripts/monsters/build-srd-monsters.mjs --from DIR   # local copies named as in srd-sources.json "file"
node scripts/monsters/build-srd-monsters.mjs --check      # regenerate in memory; exit 1 if the committed files differ
```

## What the converter changes

- **AC:** the highest entry that is not a spell or condition (Azer 17, Lizardfolk 15); spell and condition
  entries become the note ("15 with mage armor", "11 while prone"). 2024 prints no AC note.
- **XP (2014 only):** four 5e-bits values disagree with the CR→XP table that SRD 5.1 prints — Brass Dragon
  Wyrmling 100→200, Deep Gnome 50→100, Dretch 25→50, Riding Horse 25→50. They are corrected and printed on
  every run. 2024 keeps the source value (SRD 5.2 itself prints 8,000 XP for the CR 12 Archmage; reported as a
  warning).
- **Initiative:** 2014 → `null` (roll from DEX). 2024 → Open5e's `initiative_bonus` joined by key; the 18 form
  entries take their base creature's value (Open5e's 8 extra records — the 5 lycanthrope bases, Vampire, Giant
  Fly, Octopus — exist only for that join or are not used).
- **2024 spell lists:** 48 Spellcasting actions carry their spell list only as structured data; it is written
  out as `At Will: …` / `2/Day Each: Fireball (level 4 version), Invisibility`. "(level N version)" appears when
  the listed level is above the spell's base level in `client/src/data/spells.json` (plus four spells it lacks,
  listed in the script).
- **Senses with extra words** ("blind beyond this radius") keep the printed line in `sensesText`.
- **Damage:** entries with `damage_dice` become `{ dice, type }`; the 16 2014 "choose" entries are skipped (their
  text stays in `desc`).
- **2014 legendary actions** get `legendaryUses: 3`; 2024 has no count in the source (`null`).

## Known gaps

2024 "Legendary Action Uses" counts, 2024 type tags such as "(Chromatic)", SRD 5.2.1's Octopus.
