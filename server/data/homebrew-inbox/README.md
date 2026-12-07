# Homebrew inbox

Drop homebrew here as JSON and the Homebrewer page imports it on its own (it checks every few
seconds while open, and on every load). This is how Claude makes homebrew for you.

- One item per file, or an array of items. Files starting with `_` or `.` are ignored (drafts).
- The file name is the item's identity: change the file and the item updates in place; rename it
  and it becomes a new item. Deleting the item in the app keeps it deleted until the file changes.
- Item files (`*.json`) are gitignored, so app updates never touch them. This README is tracked.
- Check files before refreshing: `node scripts/homebrew-inbox-check.mjs`

Fields are the Homebrewer's own (`client/src/utils/homebrew.js` → `TYPE_FIELDS`). Required per
type, as the page enforces them:

| type | required |
|---|---|
| `weapon` | `subcategory` (Simple Melee / Simple Ranged / Martial Melee / Martial Ranged), `damage` (e.g. `1d8`), `damageType` (lowercase) |
| `armor` | `subcategory` (Light / Medium / Heavy / Shield), `ac` (base AC; shields 1-5) |
| `ammo` | `ammoType` |
| `item` | — |
| `spell` | `level` (0-9), `school`; `scaling` only on levelled spells |
| `monster` | `name`, `ac` (1-30), `hp` (1-9999), `abilities` (`str`…`cha`, each 1-30), `cr` (0, 0.125, 0.25, 0.5, 1-30). The creature type goes in `creatureType`, **not** `type` (`type` is `"monster"`). Shows up on the Monsters page, not the Homebrewer. |

Common fields: `name`, `description`, `rarity` (common / uncommon / rare / very-rare / legendary /
artifact), `cost`, `weight`, `magical`, `attunement`, `bonus` (+N magic bonus). Weapon
`properties` are stored as the sheet parses them: `"versatile (1d10)"`, `"thrown (20/60)"`,
`"finesse"`, `"light"`. Spells also take `castingTime`, `range`, `components` (`["V","S","M"]`),
`materialComponent`, `duration`, `concentration`, `ritual`, `classes`, `attackType`,
`savingThrow`, `saveEffect`, `damage`, `damageType`, `higherLevels`, `scaling`.

```json
{
  "type": "weapon",
  "name": "Ember Blade",
  "rarity": "uncommon",
  "subcategory": "Martial Melee",
  "damage": "1d8",
  "damageType": "slashing",
  "properties": ["versatile (1d10)"],
  "magical": true,
  "bonus": 1,
  "description": "A longsword whose edge glows like a coal."
}
```

A monster (schema: `client/src/utils/monsters.js`). `edition` is `"2014"`, `"2024"` or left out
(shown under both). Features are `{ name, desc }`, optionally with `attackBonus`,
`damage: [{ dice, type }]`, `dc: { ability, value, success }` and `usage`
(`{ kind: "recharge", min: 5 }`, `{ kind: "perDay", times: 3 }`):

```json
{
  "type": "monster",
  "name": "Bog Hag",
  "creatureType": "fey",
  "size": "Medium",
  "alignment": "neutral evil",
  "ac": 14,
  "acNote": "natural armor",
  "hp": 33,
  "hpFormula": "6d8+6",
  "speed": { "walk": 30, "swim": 30 },
  "abilities": { "str": 14, "dex": 12, "con": 12, "int": 11, "wis": 13, "cha": 14 },
  "skills": { "stealth": 3 },
  "senses": { "darkvision": 60 },
  "passivePerception": 11,
  "languages": "Common, Sylvan",
  "cr": 2,
  "xp": 450,
  "traits": [{ "name": "Mire Stride", "desc": "The hag ignores difficult terrain made of mud or water." }],
  "actions": [{ "name": "Claw", "desc": "Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 6 (1d8 + 2) slashing damage.", "attackBonus": 4, "damage": [{ "dice": "1d8+2", "type": "slashing" }] }]
}
```
