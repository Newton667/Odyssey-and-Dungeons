import { useState, useEffect, useCallback, useRef } from 'react';
import { resolveLoadAction, newerStoredCopy } from '../utils/charSync';
import { campaignRequest, getPlayerName } from '../utils/campaignApi';
import { applyStoredCampaignLink, withoutCampaignLink } from '../utils/campaign';

const STORAGE_PREFIX = 'ond-char-';
const SYNC_DEBOUNCE = 1500; // ms before syncing to server
const NOOP = () => {};

/**
 * Local-first character storage.
 *
 * - localStorage is **authoritative** — it is the only complete copy
 * - The server is a write-only backup, plus a discovery source for characters
 *   this browser has never seen (no local copy at all)
 * - The server NEVER overwrites an existing local document, however new its
 *   `updatedAt` looks. The sheet writes fields the backup may not hold
 *   (equipped items, ammo, spent spell slots, feature uses, multiclass
 *   `classes`, ...) and adopting the server copy wiped them.
 * - On load: show local instantly, fetch server in background
 * - If local is newer → push to server; otherwise keep local untouched
 * - All mutations go to local first, then debounce-sync to server
 * - The policy itself lives in `utils/charSync.js` (`resolveLoadAction`)
 */
export function useCharacter(id, { syncEnabled = true, sharedChar = null } = {}) {
  // `sharedChar`: someone else's character, opened read-only from a campaign
  // (pages/SharedSheet.jsx). It is shown as given — nothing is read from or written to
  // localStorage or the server, and every mutator below is a no-op.
  const isShared = !!sharedChar;
  const [char, setChar] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState(null);
  const syncTimer = useRef(null);
  const lastSynced = useRef(null);
  const syncEnabledRef = useRef(syncEnabled);
  syncEnabledRef.current = syncEnabled;

  // Read from localStorage
  const readLocal = useCallback(() => {
    try {
      const raw = localStorage.getItem(`${STORAGE_PREFIX}${id}`);
      return raw ? JSON.parse(raw) : null;
    } catch { return null; }
  }, [id]);

  // Write to localStorage
  const writeLocal = useCallback((data) => {
    try {
      localStorage.setItem(`${STORAGE_PREFIX}${id}`, JSON.stringify(data));
    } catch { /* quota exceeded — ignore */ }
  }, [id]);

  // Sync local → server
  const syncToServer = useCallback(async (data) => {
    if (!syncEnabledRef.current || id?.startsWith('local-')) return;
    setSyncing(true);
    setSyncError(null);
    try {
      const res = await fetch(`/api/characters/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        const serverData = await res.json();
        lastSynced.current = serverData.updatedAt;
      } else {
        setSyncError('Failed to sync');
      }
    } catch {
      setSyncError('Offline — changes saved locally');
    }
    setSyncing(false);
  }, [id]);

  // Schedule a debounced sync
  const scheduleSyncToServer = useCallback((data) => {
    if (syncTimer.current) clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => syncToServer(data), SYNC_DEBOUNCE);
  }, [syncToServer]);

  // Load character: local first, then server
  useEffect(() => {
    if (!id || isShared) return;
    let cancelled = false;

    // Step 1: Read from local immediately
    const local = readLocal();
    if (local) {
      setChar(local);
    }
    setLoading(false); // Always stop loading — show what we have (or "not found")

    // Skip server fetch for local-only characters
    if (id.startsWith('local-')) return;

    // Step 2: Fetch from server in background (with 3s timeout)
    const controller = new AbortController();
    const fetchTimeout = setTimeout(() => controller.abort(), 3000);
    fetch(`/api/characters/${id}`, { signal: controller.signal })
      .then(r => { clearTimeout(fetchTimeout); return r.ok ? r.json() : null; })
      .then(server => {
        if (cancelled || !server) return;

        lastSynced.current = server.updatedAt;

        const action = resolveLoadAction(local, server);
        if (action === 'adopt') {
          // No local copy — discover the character from the server
          setChar(server);
          writeLocal(server);
        } else if (action === 'push') {
          // Local is newer — push it up. Never the other way round.
          syncToServer(local);
        }
        // 'keep' → the local copy wins; do nothing.
      })
      .catch(() => {
        clearTimeout(fetchTimeout);
        setSyncError('Offline — using local data');
      });

    return () => { cancelled = true; };
  }, [id, isShared, readLocal, writeLocal, syncToServer]);

  // Cleanup timer
  useEffect(() => {
    return () => { if (syncTimer.current) clearTimeout(syncTimer.current); };
  }, []);

  // The campaign link (`campaignId` + `campaignServerId`) is set from the campaign page, not from
  // the sheet. If that happens in another tab while this sheet is open, pick it up — otherwise
  // this tab's next save would write its older copy back and silently undo the link (or the
  // unlink). A link write keeps `updatedAt`, so only those fields are taken; a real edit in
  // another tab (newer `updatedAt`) replaces the in-memory copy (newerStoredCopy), or this tab's
  // next save would undo it — "levelling up resets the level" with the sheet open in two tabs.
  // The same-tab case: the turn bar or the share hook clearing a stale link (dropStaleCampaignLink)
  // fires `ond-campaign-link-cleared`, because the `storage` event never fires in the tab that wrote.
  useEffect(() => {
    if (!id || isShared) return;
    const onStorage = (e) => {
      if (e.key !== `${STORAGE_PREFIX}${id}` || !e.newValue) return;
      let stored = null;
      try { stored = JSON.parse(e.newValue); } catch { return; }
      if (!stored || typeof stored !== 'object') return;
      // A newer edit from another tab (a level-up, HP, anything) is adopted whole — raw setChar, no
      // write-back, so tabs can't bounce it between them. Otherwise only the link fields are taken.
      setChar(prev => newerStoredCopy(prev, stored) || applyStoredCampaignLink(prev, stored));
    };
    const onCleared = (e) => {
      const campaignId = e?.detail?.campaignId;
      if (!campaignId) return;
      setChar(prev => withoutCampaignLink(prev, campaignId));
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('ond-campaign-link-cleared', onCleared);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('ond-campaign-link-cleared', onCleared);
    };
  }, [id, isShared]);

  // Update character (local-first)
  const updateChar = useCallback((updater) => {
    setChar(prev => {
      const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
      if (!next) return prev;
      next.updatedAt = new Date().toISOString();
      writeLocal(next);
      scheduleSyncToServer(next);
      return next;
    });
  }, [writeLocal, scheduleSyncToServer]);

  // Update a single field
  const updateField = useCallback((field, value) => {
    updateChar(prev => ({ ...prev, [field]: value }));
  }, [updateChar]);

  // Update HP specifically (also syncs via PATCH for speed)
  const updateHp = useCallback((currentHp, temporaryHp) => {
    setChar(prev => {
      if (!prev) return prev;
      const next = { ...prev, updatedAt: new Date().toISOString() };
      if (currentHp !== undefined) next.currentHp = currentHp;
      if (temporaryHp !== undefined) next.temporaryHp = temporaryHp;
      writeLocal(next);
      // Use PATCH for HP (faster endpoint)
      fetch(`/api/characters/${id}/hp`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentHp: next.currentHp, temporaryHp: next.temporaryHp }),
      }).catch(() => {});
      return next;
    });
  }, [id, writeLocal]);

  // Force sync now
  const forceSync = useCallback(() => {
    const data = readLocal();
    if (data) syncToServer(data);
  }, [readLocal, syncToServer]);

  if (isShared) {
    return { char: sharedChar, loading: false, syncing: false, syncError: null, setChar: NOOP, updateField: NOOP, updateHp: NOOP, forceSync: NOOP };
  }
  return { char, loading, syncing, syncError, setChar: updateChar, updateField, updateHp, forceSync };
}

/**
 * Get all characters from localStorage (for list page).
 * Falls back to server if no local data.
 */
export function useCharacterList() {
  const [characters, setCharacters] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Read all local characters
    const localChars = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(STORAGE_PREFIX)) {
        try {
          const data = JSON.parse(localStorage.getItem(key));
          if (data && data._id) localChars.push(data);
        } catch { /* skip corrupt */ }
      }
    }

    setCharacters(localChars.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0)));
    setLoading(false);

    // Also fetch from server to discover new characters (3s timeout)
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    fetch('/api/characters', { signal: controller.signal })
      .then(r => { clearTimeout(timeout); return r.json(); })
      .then(serverChars => {
        const merged = new Map();
        // Add local chars
        localChars.forEach(c => merged.set(c._id, c));
        // Merge server chars
        (serverChars || []).forEach(sc => {
          const local = merged.get(sc._id);
          if (resolveLoadAction(local, sc) === 'adopt') {
            // New from server — save locally. Anything else keeps the local
            // entry: the server copy must never replace a local character.
            merged.set(sc._id, sc);
            try { localStorage.setItem(`${STORAGE_PREFIX}${sc._id}`, JSON.stringify(sc)); } catch {}
          }
        });
        const result = [...merged.values()].sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
        setCharacters(result);
        setLoading(false);
      })
      .catch(() => { clearTimeout(timeout); });
  }, []);

  // Delete character from both local and server
  const deleteCharacter = useCallback(async (id) => {
    // A character shared with a campaign: take its copy out of the campaign too (best effort —
    // without a campaign server connection this simply fails quietly). The player stays a member.
    try {
      const campaignId = JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}${id}`) || 'null')?.campaignId;
      const playerName = getPlayerName();
      // characterId: only if THIS character is still the linked one.
      if (campaignId && playerName) campaignRequest('POST', `${campaignId}/unlink`, { playerName, characterId: id });
    } catch { /* corrupt entry — nothing to unlink */ }
    localStorage.removeItem(`${STORAGE_PREFIX}${id}`);
    // The sheet's per-character layout keys, and the navbar's "My Sheet" pointer — left
    // behind, the link opened "Character not found".
    for (const k of ['ond-layout-', 'ond-columns-', 'ond-sidebar-', 'ond-tab-']) localStorage.removeItem(`${k}${id}`);
    if (localStorage.getItem('ond-last-character') === id) localStorage.removeItem('ond-last-character');
    setCharacters(prev => prev.filter(c => c._id !== id));
    try { await fetch(`/api/characters/${id}`, { method: 'DELETE' }); } catch {}
  }, []);

  return { characters, loading, deleteCharacter };
}

/**
 * Save a newly created character to both local and server.
 */
export async function createCharacter(data) {
  // Try server first (with 3s timeout)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const res = await fetch('/api/characters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (res.ok) {
      const created = await res.json();
      if (created._id) {
        try { localStorage.setItem(`${STORAGE_PREFIX}${created._id}`, JSON.stringify(created)); } catch {}
      }
      return { ok: true, data: created };
    }
  } catch { /* server unavailable or timeout — fall through to local-only */ }

  // Local-only fallback: generate a local ID
  const localId = 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9);
  const created = { ...data, _id: localId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  try { localStorage.setItem(`${STORAGE_PREFIX}${localId}`, JSON.stringify(created)); } catch {}

  // Add to character list index
  try {
    const index = JSON.parse(localStorage.getItem('ond-char-index') || '[]');
    index.push(localId);
    localStorage.setItem('ond-char-index', JSON.stringify(index));
  } catch {}

  return { ok: true, data: created };
}
