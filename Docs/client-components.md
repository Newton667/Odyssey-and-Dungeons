# Client Components Reference

## Navbar.jsx (~108 lines)
Top navigation bar visible on all pages.
- OND branding/logo link to home
- Navigation links: Home, Characters, Campaigns, Spells, Equipment, Homebrewer (+ Settings gear icon)
- Quick character access (last viewed character shortcut)
- Responsive layout

## Dice3D.jsx (~500 lines)
Three.js 3D dice renderer with physics simulation.
- Uses Cannon.js for realistic physics (gravity, bounce, friction)
- **Shapes, numbering and result-reading come from `utils/diceGeometry.js`** — the mesh, the physics body and the recorded number are all built from the same die definition:

  | Die | Shape | Numbering |
  |---|---|---|
  | d4 | tetrahedron | a number at each **corner** (every face shows its three); the result is the corner pointing up |
  | d6 | cube | opposite faces add up to 7 |
  | d8 | octahedron | opposite faces add up to 9 |
  | d10 | pentagonal trapezohedron (ten kite faces) | 0–9, **0 counts as 10**; opposite faces add up to 9; odds round one point, evens round the other |
  | d12 | dodecahedron | opposite faces add up to 13 |
  | d20 | icosahedron | opposite faces add up to 21 |
  | d100 | **two d10s**: a tens die (00–90) and a ones die (0–9) | tens + ones; 00 + 0 = 100 |
  | d2, d3 | cube with each number on equally many faces | d3: 1-1, 2-2, 3-3 on opposite faces |
  | d5 | d10 body, 1–5 twice | |
  | anything else (d7, d30…) | d20 body | rolled fairly up front, that number on every face |

- 6 and 9 carry a bar underneath on every die past the d6; numbers are oriented the way real dice print them (top toward a corner; on a d10 toward the pointed end)
- **The recorded value is read off the settled die** (`readDie`) and the glow is put on the labels showing that value — never a second random number
- Theme-aware materials (colors from DiceContext)
- Resolves a Promise with the roll result once the dice settle — one result per *requested* die (a d100's two dice report one number)
- **No WebGL:** the `WebGLRenderer` constructor throws when WebGL is unavailable; it is wrapped in `try/catch`, and the launch effect then calls `onSettled` with fair random values (no animation) so the roll still resolves
- Cleanup (it remounts per roll) disposes geometries/materials/textures and `mesh.clear()`s each die so the glow `pulse()` loop stops. It deliberately does **not** call `forceContextLoss()` — StrictMode remounts on the same canvas in dev and would get a dead context
- Canvas renders in a fixed overlay
- Multiple dice can roll simultaneously
- **Force levels (1-4)** control physics behavior per roll:
  - Linear/angular damping (how fast dice stop)
  - Restitution (bounciness on contact)
  - Velocity and height multipliers (throw intensity)

### Key Functions:
- `makeDieGeo(def)` — flat-shaded triangles from the definition's faces (each face fanned from its first corner)
- `makeDieBody(def, force)` — Cannon body: a `Box` for cube dice, otherwise a `ConvexPolyhedron` from the definition's real polygon faces; force-adjusted damping
- `makeDieMaterial(theme)` — Creates themed material from DiceContext theme
- `makeLabel(…)` / `addFaceNumbers(mesh, def, theme)` — number planes on each face (three per face on a d4), tagged with `faceIndex` or `vertexIndex`
- `readAndGlow(mesh, def, theme)` — `readDie` on the mesh's quaternion, glow on the matching labels, returns the value

### Props:
- `diceToRoll` — Array of `{die, sides}` objects
- `onSettled(results)` — Callback when all dice stop moving
- `fading` — Boolean to trigger fade-out animation
- `force` — Force level 1-4 (from DiceContext global setting)
- `diceTheme` — Theme object for die appearance

## DiceRoller.jsx (~293 lines)
Manual dice roller UI panel.
- Dice type buttons (d4, d6, d8, d10, d12, d20, d100)
- Left-click to add die, right-click to remove, double-click to quick-roll
- Quantity display with +/- buttons per die type
- Roll result display with max/min highlighting
- **Global force selector** — 4 presets (Gentle/Normal/Strong/Mighty) with distinct icons, colors, and glow effects
- Force setting is read from/written to DiceContext (applies to ALL rolls app-wide, not just manual rolls)
- Force persists to localStorage across sessions

## ImageCropper.jsx (~174 lines)
Canvas-based image cropper for character portraits.
- Full-screen modal overlay
- Zoom slider (1x to 3x)
- Click and drag to pan
- 256x256 output size (configurable via `outputSize` prop)
- Corner guide marks for crop area
- Returns cropped image as Blob via `onCrop` callback

### Props:
- `src` — Image source URL or data URI
- `onCrop(blob)` — Callback with cropped image Blob
- `onCancel` — Cancel callback
- `outputSize` — Output dimensions (default 256)

## NumInput.jsx (~24 lines)
Number input that prevents the deselection bug.
- Stores raw text in local state while focused
- Only parses/clamps value on blur **or Enter** — empty/NaN becomes `0` (via `Number.isNaN`), **not** a falsy fallback to `min`, so `0` and negatives are valid entries (supports the misc-bonus boxes with negative `min`)
- Enter commits and calls `preventDefault()`, so it never submits an enclosing form with the previous value; a passed `onKeyDown` still runs
- Prevents React re-render from resetting cursor position

### Props:
- `value` — Controlled number value
- `onChange(number)` — Callback with parsed number
- `min`, `max` — Clamp bounds
- `allowEmpty` — a blank box is a real answer: `onChange(null)` and the box stays blank, instead of snapping to `0`. For values that can be "not set yet" (an initiative nobody has rolled). Callers must handle `null`.
- All other props passed through to `<input>`

## InitiativeTracker.jsx (~210 lines)
The campaign's initiative tracker (Initiative tab of `CampaignView`).

**Props:** `campaignId`, `encounter` (`{ active, round, currentId, combatants }`, already in turn order from the server), `onEncounter(view)` (called with the fresh encounter after every action), `onError(message)`, `players`, `playerName`, `isDm`, `myBonus` (the viewer's own initiative modifier, or `null`).

- **No encounter:** the DM gets Start Encounter; players get a line saying the DM starts it.
- **DM:** Begin Combat / Next Turn / Back, End Encounter (inline confirm), reroll or type any initiative, remove a combatant, add creatures (`AddCreatureForm`: name, how many, modifier, initiative — blank = `quickD20(modifier)`, a group shares the roll), and put a benched member's character into the fight.
- **Player:** Roll (3D dice with their own modifier; also posted to the roll log) or type their own initiative — both sent with `force`, so they also work mid-fight — and **End Turn** on their turn. No controls on anyone else's row.
- `round === 0` / empty `currentId` means "still rolling" — the header reads "Roll for initiative" and the DM's button is Begin Combat.
- The initiative box is `NumInput allowEmpty`; `setFor` ignores an unchanged value, so focusing and leaving the box never writes.
- "DM" is only what the UI offers (`players[].role === 'dm'` for this `ond-player-name`); there is no authentication behind it.
- `CombatantRow` and `AddCreatureForm` are module-level components.

## CampaignServerPanel.jsx (~250 lines)
The Campaigns page's campaign-server controls. Three named exports, **all at module scope** (critical bug #1). Server error sentences are shown verbatim.

- **`HostPanel`** — props `host` (GET `/api/campaign-host` data: `{ running, port, hasPassword, autoStart, error, addresses, platform, version }`), `onChange` (after Start/Stop), `connected` (hides the "join it yourself" hint). Port via **`NumInput`** (1024–65535, default from status, else 3005); password `type="password"` with a Show toggle, placeholder "Leave blank to keep the saved password" when one is saved; "Start automatically when OND starts" checkbox; **Start Campaign Server** / **Stop**; the status line (running on port N / stopped / the `port-in-use` / `port-denied` text verbatim); the LAN addresses with interface names (`enp7s0`, `tailscale0` …); **Show public IP** — calls `campaignHostApi.publicIp()` only on click and shows `<ip>:<port>` in a select-on-focus read-only input (a clipboard write is not guaranteed on http); the `forwardingSteps` list (router, firewall per platform, hairpin, CGNAT/Tailscale); "Use a password you do not use anywhere else — it travels unencrypted."
- **`JoinPanel`** — props `savedUrl`, `rejected` (prefills the address), `onConnected`. Address (placeholder `1.2.3.4:3005`) + password; **Test** = `campaignConnectionApi.check` (dry run — nothing saved), **Connect** = `connect` (saves only after the test passes).
- **`ConnectionBar`** — props `url`, `host`, `onChange`. "Hosting on port N" + Stop only while this computer's connection is its own server (`url === http://127.0.0.1:<host.port>`); otherwise "Connected to <url>" + Disconnect, plus "Your own campaign server is also running on port N" + Stop it when the host runs one but uses a friend's.

## CampaignTurnBar.jsx (~115 lines)
The turn order as a slim bar at the top of your own character sheet. Renders nothing unless the character's campaign has an encounter running.

**Props:** `campaignId`, `campaignServerId` (the campaign server the link was made on — `char.campaignServerId`, absent on old links), `kick` (change it to refresh now — the sheet bumps it after an Initiative roll), `onRoll` (roll Initiative on the sheet), `diceRolling`.

- Polls `GET /api/campaigns/:id/encounter`: every 2.5 s during an encounter, 8 s otherwise, 30 s after a failure (no campaign server, or the campaign is gone), never while the browser tab is hidden.
- **Stale link:** when the answer is a 404 `campaign-not-found` from the campaign server that owns the link (`shouldClearCampaignLink({ campaignServerId }, r)` — needs the upstream `X-OND-Server-Id`), it calls `dropStaleCampaignLink(campaignId)` and stops polling; the sheet re-renders without `campaignId` and unmounts the bar. Network errors, 401, 429 and 5xx never clear anything.
- A poll that was in flight when End Turn was pressed is dropped (`changeSeq`), so the button does not flicker back.
- Chips in turn order (current = gold, yours = outlined); **Roll Initiative** until you have a number; **Your turn — End Turn** on your turn; a link to the tracker (`?tab=initiative`).

### Why This Exists:
Standard controlled number inputs with `parseInt(e.target.value)` in onChange cause the input to lose focus on every keystroke because the parsed value differs from the raw text, triggering a re-render that replaces the input value.

## DebouncedTextarea.jsx (~15 lines)
Textarea that only fires onChange on blur.
- Stores text in local state while focused
- Syncs parent value when not focused
- Prevents unnecessary re-renders during typing

### Props:
- `value` — Controlled string value
- `onChange(string)` — Callback fired on blur with current text
- All other props passed through to `<textarea>`

## Tip.jsx (~50 lines)
Hover tooltip wrapper component.
- Wraps children, shows tooltip on hover; content passed as the `text` prop
- Supports `pre-line` white-space for multiline tooltips
- **The box is `position: fixed`, not `absolute`** — placed from the trigger's
  `getBoundingClientRect()` on `mouseenter`/`focus`. An absolutely-positioned box is clipped by
  any ancestor whose overflow isn't `visible` (the character sheet root sets
  `overflowX: 'hidden'`, which makes CSS compute the other axis to `auto`), and `z-index`
  can't defeat clipping. `fixed` escapes every ancestor. Don't revert it to `absolute`.
- Placed **above** when `r.top > 160`, otherwise **flipped below**; clamps horizontally
  so it stays on screen near the viewport edges. `data-place="above|below"` drives the
  transform and which way the arrow points.
- Hooks (`useRef`/`useState`/`useCallback`/`useEffect`) are declared **before** the `if (!text)`
  early return, per the hooks-order rule.
- Because the box is `fixed` it does not travel with the trigger, so a `scroll` (capture-phase,
  to catch nested scrollers) or `resize` listener clears the position — the tooltip vanishes
  rather than floating over unrelated content, and the next hover re-measures.
- `width: max-content` on `.ond-tip-box` is load-bearing: a `fixed` box with `left` set would
  otherwise shrink-to-fit against `viewport - left`, collapsing right-edge tooltips to
  `min-width`.

### Props:
- `text` — Tooltip content string
- `children` — Elements to wrap

## Field.jsx (~8 lines)
Form field wrapper with consistent label styling.
- Renders a label above the children
- Used in CharacterCreate and CharacterEdit forms

### Props:
- `label` — Field label text
- `children` — Form input elements
