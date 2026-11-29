import { useEffect, useMemo, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import CharacterSheet from './CharacterSheet';
import { campaignRequest } from '../utils/campaignApi';
import { sharedAvatarSrc, timeAgo } from '../utils/campaign';
import { setSharedHomebrew } from '../utils/homebrew';

const REFRESH = 5000; // ms between checks for a newer copy

/**
 * Another player's character, opened from a campaign: /campaigns/:id/sheet/:sheetId.
 *
 * Shows the real character sheet in read-only mode, fed from the copy its owner shared
 * (server: CampaignSheet). Nothing is stored on this device and nothing here can change the
 * character. The copy is re-checked every few seconds, so HP and conditions follow along while
 * the owner plays.
 */
export default function SharedSheet() {
  const { id, sheetId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let stopped = false;
    let timer = null;
    let have = '';
    const load = async () => {
      if (document.visibilityState !== 'hidden' || !have) {
        const r = await campaignRequest('GET', `${id}/sheets/${sheetId}${have ? `?ifNewer=${encodeURIComponent(have)}` : ''}`);
        if (stopped) return;
        if (r.ok && r.data && !r.data.unchanged && r.data.character) {
          have = r.data.updatedAt;
          // Before the sheet renders: its homebrew lookups run in effects right after.
          setSharedHomebrew(r.data.homebrew);
          setData(r.data);
          setError('');
        } else if (!r.ok && r.status === 404) {
          setData(null);
          setError('This character is not shared with the campaign any more.');
        } else if (!r.ok && !have) {
          setError(r.status === 503 ? 'Campaigns need the shared database — check Settings → Database.' : r.error);
        }
        // Any other failure while a copy is on screen: keep showing it and try again.
      }
      timer = setTimeout(load, REFRESH);
    };
    load();
    return () => { stopped = true; if (timer) clearTimeout(timer); setSharedHomebrew(null); };
  }, [id, sheetId]);

  // "Updated 3 min ago" should keep counting while the page sits open.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const viewId = `shared-${sheetId}`;
  // The character as the sheet gets it: under a view-only id (so nothing keyed by id touches a
  // real character), with the portrait served by the campaign, and not "in" a campaign itself.
  const char = useMemo(() => (data ? {
    ...data.character,
    _id: viewId,
    name: data.character.name || data.characterName || 'Unnamed',
    avatarUrl: sharedAvatarSrc(id, data),
    campaignId: undefined,
  } : null), [data, id, viewId]);

  if (!char) {
    return (
      <div className="page" style={{ textAlign: 'center', padding: '60px' }}>
        <div>{error || 'Loading...'}</div>
        <Link to={`/campaigns/${id}`} style={{ display: 'inline-block', marginTop: '16px', fontSize: '13px', color: 'var(--text-dim)' }}>&larr; Back to campaign</Link>
      </div>
    );
  }

  const shared = {
    char, viewId, backTo: `/campaigns/${id}`, playerName: data.playerName,
    updatedText: timeAgo(data.updatedAt, now),
  };
  // Remount when the inventory changes: the sheet looks item details up once per mount.
  const equipKey = (Array.isArray(char.equipment) ? char.equipment : []).map(e => (typeof e === 'string' ? e : e?.name || '')).join('|');
  return <CharacterSheet key={`${viewId}:${equipKey}`} shared={shared} />;
}
