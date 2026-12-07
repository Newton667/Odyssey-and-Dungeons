# Review: local campaign server (replaces MongoDB)

**Date:** 2026-11-29
**Scope:** working-tree diff vs `2eed97a` (v1.11.4): 57 tracked files changed (886+ / 9950−, mostly Mongo removal) plus new `server/campaignServer/*`, `server/campaignProxy.js`, `campaignConnection.js`, `campaignHostRoutes.js`, `localOnly.js`, `netInfo.js`, `publicIp.js`, `client/src/utils/campaignServer.js`, `client/src/components/CampaignServerPanel.jsx` and their tests
**Plan:** `Docs/plans/2026-11-29-local-campaign-server.md` (tracking: `Docs/increments/2026-11-29-local-campaign-server.md`, 10/10 done)
**Agents:** reviewer, DNDAuditor
**Verdict:** clean with minor fixes. Neither agent found a HIGH. The reviewer found 3 MEDIUM; the orchestrator checked #1 and #3 against the code and both hold. DNDAuditor found nothing rules-relevant wrong.

**Checks run at review time (re-run by the orchestrator):**
- server `node --test server/*.test.js server/campaignServer/*.test.js scripts/*.test.js`: 203/203
- client `vitest`: 459/459 (17 files)
- `vite build`: clean
- The executor's two-instance E2E passed every case: wrong-password and refused Test save nothing, a timeout, sheets and portraits through the proxy, a simultaneous Next Turn, Stop/Start banners, a 60 s stale-password soak, stale-link clearing that survives an HP edit and a Long Rest, the security curls, and a 429 within 5 distinct keys.

## Findings

### HIGH
None.

### MEDIUM
- **[CONFIRMED · reviewer, verified by orchestrator]** `server/campaignHostRoutes.js:33` (with `server/campaignServer/host.js:107-114`): changing the port with a blank password leaves the host's own connection on the old port.
  - **Failure case:**
    1. Host on 3005, then Stop.
    2. Change the port to 3006, leave the password blank, press Start.
    3. The bar says "Hosting on port 3006", but every page reports "127.0.0.1:3005 refused the connection". The HostPanel does not come back on Stop either.
  - **Fix:** when no password is typed and the saved connection is `http://127.0.0.1:<old>`, re-point it to the new port and keep the saved password. Alternatively, require the password whenever the port changes.
- **[CONFIRMED · reviewer]** `client/src/utils/campaignApi.js` (`jsonRequest` catch path) and `client/src/utils/campaignServer.js:106-112`: under the Vite dev server, which the launchers run, a dead :3001 never produces `own-server-down`.
  - **Cause:** Vite's proxy answers `500 text/plain` with an empty body, so `fetch` does not throw.
  - **Failure case:** Campaigns shows the Host/Join panels, and Start, Connect and CampaignView say "The server responded with 500." instead of the reason.
  - **Fix:** map a non-JSON 5xx `text/plain` reply to `{ status: 0, code: 'own-server-down' }`. The proxy's own errors are JSON, and upstream non-JSON arrives as octet-stream, so the two can be told apart.
- **[CONFIRMED · reviewer, verified by orchestrator]** `server/campaignServer/routes.js:138-149` with `store.js` `txDeleteSheets`: `POST /:id/leave` without `playerName` deletes every shared sheet in the campaign, because `deleteSheets(cid, undefined)` means "all sheets".
  - **Effect:** the owners' share hooks re-create the sheets on their next refresh, so the damage is temporary but silent.
  - **Fix:** reject a missing `playerName` with 400.

### LOW
- **[PLAUSIBLE · reviewer]** `host.js:89-143`: there is no "starting" guard, and the config is saved before `listen` succeeds.
  - Overlapping starts can show "running" together with `port-in-use`.
  - A busy port leaves the new hash saved.
  - **Fix:** a `starting` promise; save the config after `listen`.
- **[PLAUSIBLE · reviewer]** `client/src/utils/campaign.js` `setLocalCampaignLink`: a link made with an empty `serverId` keeps the previous `campaignServerId`. This is unreachable in practice because `serverIdRef` is set before Link is possible. **Fix:** strip the old id when no new one is given.
- **[PLAUSIBLE · reviewer]** `auth.js:145,167` → `rateLimit.js:44`: a correct password from a shared IP (CGNAT, same household) wipes the strikes, so the block never grows past 1 minute. This is a design trade-off. **Fix:** clear `fails` but keep `strikes`, or document it.
- **[PLAUSIBLE · reviewer]** `host.js:117-118,145-155`: a Stop immediately followed by a Start can leave two store instances on the same folder for a few milliseconds; the worst case is a lost update. **Fix:** reuse one store per host, or drain the old store's lock in `stop()`.
- **[PLAUSIBLE · reviewer]** `store.js:135-141`: on Windows, if the sheets-folder `rm` throws (EBUSY) after the campaign file is deleted, the next `mutate` writes the campaign back. **Fix:** delete the sheets first, or drop the memory entry before the second `rm`.
- **[CONFIRMED · reviewer, UX]** `CampaignServerPanel.jsx:236-246`: while hosting, the ConnectionBar hides which server is actually in use, even when the saved connection is a friend's. **Fix:** decide `hosting` by `url === http://127.0.0.1:${host.port}`.
- **[CONFIRMED · reviewer]** the protocol number is defined twice (`campaignConnection.js:22` and `campaignServer/app.js:22`). **Fix:** import `PROTOCOL`.
- **[CONFIRMED · reviewer]** `Campaigns.jsx` `loadList`: a failed load after "Change server" keeps the previous server's campaigns on screen. **Fix:** `setCampaigns([])` on failure.
- **[PLAUSIBLE · DNDAuditor]** `server/campaignServer/model.js` `newRoll`: a roll tag over 20 characters is cut off silently. Current tags ('Short Rest', 'Level Up', ADV/DIS/CRIT/FAIL) are all 10 characters or fewer.

## Project requirements
- CHANGELOG Unreleased has Added / Changed / Removed entries. The version is not bumped (still v1.11.4), as required.
- Docs updated: architecture, server, client-pages, client-components, client-context-hooks-utils, known-patterns-and-gotchas, README.
- **Open, needs the user:** `CLAUDE.md:30` still carries the MongoDB rule. The proposed wording is in the plan (Increment 10); the executor was barred from editing CLAUDE.md.

## Resolution (2026-11-29, same day)
The user asked for the findings to be fixed. All three MEDIUM and every LOW except the roll-tag cap were fixed with tests. A re-review by the reviewer confirmed all 11 resolved and found two new LOWs, which were then fixed with tests:
- `load()` deleted the sheets of a campaign whose file was unreadable. Now only a missing campaign file makes its sheets orphans.
- The blank-password port follow matched any `127.0.0.1` URL. Now it follows only the exact previous own port.

`CLAUDE.md:30` was reworded with the user's approval.

Suites after the fixes: server 213/213, client 463/463, build clean.

## Not addressed
- Roll tag capped at 20 characters (DNDAuditor LOW): kept on purpose. Every current tag fits.
