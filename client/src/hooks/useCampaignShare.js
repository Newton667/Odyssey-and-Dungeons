import { useEffect, useRef } from 'react';
import { shareCharacter, getPlayerName } from '../utils/campaignApi';
import { dropStaleCampaignLink } from '../utils/campaign';
import { shouldClearCampaignLink } from '../utils/campaignServer';

const DEBOUNCE = 2000; // ms of quiet before the party's copy is refreshed

/**
 * Keeps the campaign's read-only copy of a character fresh while its owner has the sheet open.
 *
 * One-way: local → campaign. Nothing is ever read back into the character (CLAUDE.md:
 * "Characters are local only"). Does nothing unless the character is linked to a campaign
 * (`char.campaignId`, set from the campaign page) and `enabled` is true.
 */
export function useCampaignShare(char, enabled = true) {
  const latest = useRef(null);
  const timer = useRef(null);
  // A campaign that answered "not found" / "not a member": stop asking until the page reloads.
  const dead = useRef('');

  const send = useRef(async () => {
    const c = latest.current;
    timer.current = null;
    if (!c?.campaignId || dead.current === c.campaignId) return;
    const playerName = getPlayerName();
    if (!playerName) return;
    const r = await shareCharacter(c.campaignId, playerName, c);
    // The campaign server that owns this link says the campaign does not exist (an Atlas-era or
    // deleted campaign): unlink it on this device. Never on a network or password problem.
    if (shouldClearCampaignLink(c, r)) dropStaleCampaignLink(c.campaignId);
    // Gone, not a member, or (409) this is not the character linked there any more.
    if (r.status === 404 || r.status === 403 || r.status === 409) dead.current = c.campaignId;
  });

  useEffect(() => {
    if (!enabled || !char?._id || !char.campaignId) {
      // Unlinked (possibly from another tab) while an upload was waiting: drop it.
      if (timer.current) { clearTimeout(timer.current); timer.current = null; }
      latest.current = null;
      return;
    }
    latest.current = char;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => send.current(), DEBOUNCE);
  }, [char, enabled]);

  // Leaving the sheet inside the quiet period must not lose the last change (e.g. damage taken
  // right before switching to the campaign page).
  useEffect(() => () => {
    if (timer.current) {
      clearTimeout(timer.current);
      send.current();
    }
  }, []);
}
