import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { loadMonsters, loadLocalMonsters } from '../data/localDataService';
import {
  readHomebrew, readHomebrewRaw, writeHomebrew, upsertHomebrewRecord, removeHomebrewRecord,
  appendImportedRecord, pruneToType, validateHomebrew, sanitizeImported, encodeShareCode, decodeShareCode,
} from '../utils/homebrew';
import { syncHomebrewInbox } from '../utils/homebrewInbox';
import {
  CR_VALUES, MONSTER_SIZES, crLabel, filterMonsters, sortMonsters, monstersForEdition,
  getMonsterEditionPref, setMonsterEditionPref, SRD_ATTRIBUTION, MONSTER_CHANGES_NOTE, LOCAL_MM_SOURCE, LOCAL_MM_NOTE,
  emptyMonsterForm, monsterToForm, formToMonster, customizeMonster, duplicateMonsterRecord, canShareMonster, openEditor,
} from '../utils/monsters';
import MonsterStatBlock, { SourceBadge } from '../components/MonsterStatBlock';
import MonsterForm from '../components/MonsterForm';
import EditionToggle from '../components/EditionToggle';

// Monsters page: the bundled SRD monsters for the chosen edition (lazy-loaded) plus homebrew
// monsters from `ond-homebrew`, plus — in 2014 only, when this computer has one — the user's own
// Monster Manual import (loadLocalMonsters, "MM 2014 (local)"). The edition is the page's own
// switch (`ond-monster-edition`), not a character's ruleset — there is no character in context here.

const SOURCE_OPTIONS = [
  { value: 'all', label: 'All sources' },
  { value: 'srd', label: 'SRD' },
  { value: 'homebrew', label: 'Homebrew' },
];
const LOCAL_SOURCE_OPTION = { value: LOCAL_MM_SOURCE, label: LOCAL_MM_SOURCE };

const inputStyle = { padding: '10px 14px', fontSize: '14px', minWidth: 0 };
const smallBtn = { padding: '4px 10px', fontSize: '12px' };
const SHARE_BLOCKED_TITLE = 'Made from your own Monster Manual import — it stays on this computer.';
const newId = () => 'hb-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7);

function MonsterActions({ monster: m, onCustomize, onEdit, onDuplicate, onDelete, onShare }) {
  if (m.source !== 'Homebrew') {
    return <button type="button" className="btn btn-ghost" style={smallBtn} onClick={() => onCustomize(m)}>Customize</button>;
  }
  const shareable = canShareMonster(m);
  return (
    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
      <button type="button" className="btn btn-ghost" style={smallBtn} onClick={() => onEdit(m._id)}>Edit</button>
      <button type="button" className="btn btn-ghost" style={smallBtn} onClick={() => onDuplicate(m._id)}>Duplicate</button>
      <button type="button" className="btn btn-ghost" style={smallBtn} disabled={!shareable}
        title={shareable ? 'Copy a share code for this monster' : SHARE_BLOCKED_TITLE} onClick={() => onShare(m._id)}>Share code</button>
      <button type="button" className="btn btn-danger" style={smallBtn} onClick={() => onDelete(m._id)}>Delete</button>
    </div>
  );
}

function MonsterRow({ monster: m, expanded, onToggle, actions, shareCode }) {
  return (
    <div className="card" style={{ padding: '10px 14px', minWidth: 0 }}>
      <div role="button" tabIndex={0} onClick={onToggle}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
        style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 1fr) minmax(0, 3fr) minmax(0, 1fr) minmax(0, 1fr) auto', gap: '10px', alignItems: 'center', cursor: 'pointer', fontSize: '13px' }}>
        <span style={{ fontWeight: 600, color: 'var(--gold)', fontSize: '14px', minWidth: 0 }}>
          {m.name}
          {m.parseWarnings?.length > 0 && (
            <span title={`Check against your book: ${m.parseWarnings.join('; ')}`} data-testid="monster-check-marker"
              style={{ marginLeft: '6px', fontSize: '10px', fontWeight: 400, color: 'var(--text-dim)', border: '1px solid var(--border)', borderRadius: '4px', padding: '0 4px' }}>check</span>
          )}
        </span>
        <span style={{ minWidth: 0 }}>CR {crLabel(m.cr)}</span>
        <span style={{ minWidth: 0, color: 'var(--text-dim)' }}>{m.size} {m.creatureType}</span>
        <span style={{ minWidth: 0 }}>AC {m.ac ?? '—'}</span>
        <span style={{ minWidth: 0 }}>HP {m.hp ?? '—'}</span>
        <SourceBadge monster={m} />
      </div>
      {expanded && (
        <div style={{ marginTop: '12px', borderTop: '1px solid var(--border)', paddingTop: '12px' }}>
          <div style={{ marginBottom: '10px' }}>{actions}</div>
          {shareCode && (
            <textarea readOnly value={shareCode} rows={3} aria-label="Share code" data-testid="monster-share-code"
              onFocus={(e) => e.target.select()} style={{ width: '100%', fontSize: '11px', marginBottom: '10px' }} />
          )}
          <MonsterStatBlock monster={m} />
        </div>
      )}
    </div>
  );
}

export default function Monsters() {
  const [searchParams] = useSearchParams();
  const [edition, setEdition] = useState(getMonsterEditionPref);
  const [srd, setSrd] = useState([]);
  const [local, setLocal] = useState([]); // this computer's own MM 2014 import (usually none)
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [homebrew, setHomebrew] = useState(() => readHomebrew({ type: 'monster' }));
  const [search, setSearch] = useState('');
  const [creatureType, setCreatureType] = useState('');
  const [size, setSize] = useState('');
  const [crMin, setCrMin] = useState('');
  const [crMax, setCrMax] = useState('');
  const [source, setSource] = useState(() => {
    const s = searchParams.get('source');
    return SOURCE_OPTIONS.some((o) => o.value === s) || s === LOCAL_MM_SOURCE ? s : 'all';
  });
  const [sort, setSort] = useState('name');
  const [expandedKey, setExpandedKey] = useState(null);
  // Homebrew editing: `editor` is { initial, base, editingId, title, seq } while the form is open.
  // `seq` (from openEditor) is new on every opening and keys the form — never key it by the title.
  const [editor, setEditor] = useState(null);
  const [formErrors, setFormErrors] = useState([]);
  const [message, setMessage] = useState('');
  const [shareCode, setShareCode] = useState(null); // { id, code }
  const [showImport, setShowImport] = useState(false);
  const [importStr, setImportStr] = useState('');
  const [importError, setImportError] = useState('');
  const [inboxNotice, setInboxNotice] = useState(null);

  const reloadHomebrew = () => setHomebrew(readHomebrew({ type: 'monster' }));

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoadError('');
    loadMonsters(edition)
      .then((list) => { if (alive) setSrd(list); })
      .catch(() => { if (alive) { setSrd([]); setLoadError('Could not load the monster list.'); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [edition]);

  useEffect(() => {
    let alive = true;
    loadLocalMonsters().then((list) => { if (alive) setLocal(list); });
    return () => { alive = false; };
  }, []);

  // Homebrew inbox: one sync when the page opens (the Homebrewer is the page that polls).
  useEffect(() => {
    let alive = true;
    syncHomebrewInbox().then((r) => {
      if (!alive || !r) return;
      if (r.storageFull) { setMessage("Could not add homebrew from the inbox — your browser's storage is full."); return; }
      if (r.changed || r.rejected.length) {
        setInboxNotice({ added: r.added, updated: r.updated, rejected: r.rejected });
        if (r.changed) reloadHomebrew();
      }
    });
    return () => { alive = false; };
  }, []);

  // /monsters?edit=<_id> opens that homebrew monster in the editor.
  useEffect(() => {
    const id = searchParams.get('edit');
    if (id) openEdit(id);
  }, []);

  const openNew = () => {
    setFormErrors([]);
    setEditor((prev) => openEditor(prev, { initial: emptyMonsterForm(), base: null, editingId: null, title: 'New Monster' }));
  };
  const openCustomize = (m) => {
    const draft = customizeMonster(m);
    setFormErrors([]);
    setEditor((prev) => openEditor(prev, { initial: monsterToForm(draft), base: draft, editingId: null, title: `Customize ${m.name}` }));
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
  };
  function openEdit(id) {
    const raw = readHomebrewRaw().find((r) => r && r._id === id && r.type === 'monster');
    if (!raw) { setMessage('That homebrew monster was not found.'); return; }
    setFormErrors([]);
    setEditor((prev) => openEditor(prev, { initial: monsterToForm(raw), base: raw, editingId: id, title: `Edit ${raw.name}` }));
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
  }

  const save = (form) => {
    const base = editor?.base;
    const now = new Date().toISOString();
    const body = {
      ...formToMonster(form, base),
      type: 'monster',
      createdBy: base?.createdBy ?? (localStorage.getItem('ond-player-name') || ''),
      _id: editor?.editingId || newId(),
      createdAt: base?.createdAt && editor?.editingId ? base.createdAt : now,
      updatedAt: now,
      // An inbox-linked record keeps its link on edit, or the next file change adds a second copy.
      ...(editor?.editingId && base?._inboxId ? { _inboxId: base._inboxId } : {}),
    };
    const { ok, errors } = validateHomebrew(body);
    if (!ok) { setFormErrors(Object.values(errors)); return; }
    // Raw read: records the normaliser cannot understand must survive this save.
    if (!writeHomebrew(upsertHomebrewRecord(readHomebrewRaw(), pruneToType(body), editor?.editingId))) {
      setFormErrors(["Could not save — your browser's storage is full."]);
      return;
    }
    setEditor(null);
    setFormErrors([]);
    setMessage(`Saved "${body.name}".`);
    reloadHomebrew();
  };

  const duplicate = (id) => {
    const all = readHomebrewRaw();
    const src = all.find((r) => r && r._id === id);
    if (!src) return;
    const copy = duplicateMonsterRecord(src);
    if (!writeHomebrew(appendImportedRecord(all, copy))) { setMessage("Could not duplicate — your browser's storage is full."); return; }
    setMessage(`Duplicated as "${copy.name}".`);
    reloadHomebrew();
  };

  const remove = (id) => {
    if (!window.confirm('Delete this homebrew monster?')) return;
    if (!writeHomebrew(removeHomebrewRecord(readHomebrewRaw(), id))) { setMessage("Could not delete — your browser's storage is full."); return; }
    setMessage('');
    reloadHomebrew();
  };

  const share = async (id) => {
    const raw = readHomebrewRaw().find((r) => r && r._id === id);
    if (!raw) return;
    if (!canShareMonster(raw)) { setMessage(SHARE_BLOCKED_TITLE); return; }
    const { _id, createdAt, updatedAt, _inboxId, ...data } = raw;
    let code;
    try { code = encodeShareCode(data); } catch { setMessage('Could not build a share code for this monster.'); return; }
    setShareCode({ id, code }); // always shown; the clipboard is a bonus
    try { await navigator.clipboard.writeText(code); setMessage('Share code copied.'); } catch { setMessage('Copy the share code from the box.'); }
  };

  const doImport = () => {
    setImportError('');
    let data;
    try { data = decodeShareCode(importStr); } catch { setImportError("That doesn't look like a valid share code."); return; }
    const result = sanitizeImported(data);
    if (!result.ok) { setImportError(result.error); return; }
    if (result.item.type !== 'monster') { setImportError('That share code is not a monster — import it on the Homebrewer page.'); return; }
    const now = new Date().toISOString();
    const record = { ...result.item, _id: newId(), createdAt: now, updatedAt: now };
    if (!writeHomebrew(appendImportedRecord(readHomebrewRaw(), record))) { setImportError("Could not import — your browser's storage is full."); return; }
    setShowImport(false);
    setImportStr('');
    setMessage(`Imported "${record.name}".`);
    reloadHomebrew();
  };

  const changeEdition = (e) => {
    setEdition(e);
    setMonsterEditionPref(e);
    setExpandedKey(null);
    setHomebrew(readHomebrew({ type: 'monster' }));
  };

  const all = useMemo(
    () => monstersForEdition(edition === '2014' ? srd.concat(local) : srd, homebrew, edition),
    [srd, local, homebrew, edition],
  );
  const sourceOptions = local.length ? [...SOURCE_OPTIONS, LOCAL_SOURCE_OPTION] : SOURCE_OPTIONS;
  const creatureTypes = useMemo(
    () => [...new Set(all.map((m) => m.creatureType).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en')),
    [all],
  );
  const shown = useMemo(
    () => sortMonsters(filterMonsters(all, { search, creatureType, size, crMin, crMax, source }), sort),
    [all, search, creatureType, size, crMin, crMax, source, sort],
  );
  const rowKey = (m) => `${m.source}:${m.key || m._id || m.name}`;

  const clearFilters = () => {
    setSearch(''); setCreatureType(''); setSize(''); setCrMin(''); setCrMax(''); setSource('all');
  };

  return (
    <div className="page">
      <div className="page-header" style={{ flexWrap: 'wrap', gap: '12px' }}>
        <h2 style={{ fontSize: '28px' }}>Monsters</h2>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <EditionToggle edition={edition} onChange={changeEdition} />
          <button className="btn btn-ghost" onClick={() => { setShowImport((v) => !v); setImportError(''); }}>Import</button>
          <button className="btn btn-primary" onClick={openNew}>+ New Monster</button>
        </div>
      </div>

      {inboxNotice && (
        <div className="card" data-testid="inbox-notice" style={{ marginBottom: '16px', borderColor: 'var(--gold)', display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
          <div style={{ flex: 1, fontSize: '13px', lineHeight: 1.6 }}>
            {inboxNotice.added.length > 0 && <div style={{ color: 'var(--gold)' }}>New homebrew from the inbox: {inboxNotice.added.join(', ')}</div>}
            {inboxNotice.updated.length > 0 && <div style={{ color: 'var(--gold)' }}>Updated: {inboxNotice.updated.join(', ')}</div>}
            {inboxNotice.rejected.map((x) => <div key={x.id} style={{ color: '#f87171' }}>Couldn't add {x.name}: {x.error}</div>)}
          </div>
          <button className="btn btn-ghost" onClick={() => setInboxNotice(null)} style={{ padding: '2px 10px' }} aria-label="Dismiss">✕</button>
        </div>
      )}

      {showImport && (
        <div className="card" style={{ marginBottom: '16px' }}>
          <textarea value={importStr} onChange={(e) => setImportStr(e.target.value)} rows={3} placeholder="Paste a monster share code"
            aria-label="Monster share code to import" style={{ width: '100%', marginBottom: '8px' }} />
          {importError && <div style={{ color: '#f87171', fontSize: '13px', marginBottom: '8px' }}>{importError}</div>}
          <button className="btn btn-primary" onClick={doImport}>Import monster</button>
        </div>
      )}

      {editor && (
        <MonsterForm key={editor.seq} initial={editor.initial} title={editor.title}
          errors={formErrors} onSave={save} onCancel={() => { setEditor(null); setFormErrors([]); }} />
      )}
      {message && <div data-testid="monster-message" style={{ color: 'var(--gold)', fontSize: '13px', marginBottom: '10px' }}>{message}</div>}

      <div style={{
        display: 'flex', gap: '12px', marginBottom: '16px', flexWrap: 'wrap', alignItems: 'center',
        padding: '16px 18px', background: 'var(--bg-card)', borderRadius: '10px', border: '1px solid var(--border)', fontSize: '14px',
      }}>
        <div style={{ position: 'relative', minWidth: '200px', flex: 1 }}>
          <input placeholder="Search monsters..." value={search} onChange={(e) => setSearch(e.target.value)}
            style={{ width: '100%', padding: '10px 34px 10px 14px', fontSize: '14px' }} />
          {search && (
            <button onClick={() => setSearch('')} aria-label="Clear search" style={{
              position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none',
              color: 'var(--text-dim)', cursor: 'pointer', fontSize: '18px', lineHeight: 1, padding: '2px 4px',
            }}>✕</button>
          )}
        </div>
        <select value={creatureType} onChange={(e) => setCreatureType(e.target.value)} style={inputStyle} aria-label="Creature type">
          <option value="">All types</option>
          {creatureTypes.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select value={size} onChange={(e) => setSize(e.target.value)} style={inputStyle} aria-label="Size">
          <option value="">All sizes</option>
          {MONSTER_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={crMin} onChange={(e) => setCrMin(e.target.value)} style={inputStyle} aria-label="Minimum CR">
          <option value="">CR min</option>
          {CR_VALUES.map((c) => <option key={c} value={c}>CR {crLabel(c)}</option>)}
        </select>
        <select value={crMax} onChange={(e) => setCrMax(e.target.value)} style={inputStyle} aria-label="Maximum CR">
          <option value="">CR max</option>
          {CR_VALUES.map((c) => <option key={c} value={c}>CR {crLabel(c)}</option>)}
        </select>
        <select value={source} onChange={(e) => setSource(e.target.value)} style={inputStyle} aria-label="Source">
          {sourceOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value)} style={inputStyle} aria-label="Sort">
          <option value="name">Sort: name</option>
          <option value="cr">Sort: CR</option>
        </select>
        <button className="btn btn-ghost" onClick={clearFilters} style={{ padding: '8px 12px', fontSize: '13px' }}>Clear</button>
      </div>

      <div data-testid="monster-count" style={{ fontSize: '13px', color: 'var(--text-dim)', marginBottom: '10px' }}>
        {loading ? 'Loading…' : `${shown.length} monster${shown.length === 1 ? '' : 's'}`}
      </div>
      {loadError && <div style={{ color: '#f87171', fontSize: '13px', marginBottom: '10px' }}>{loadError}</div>}

      {!loading && shown.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px', color: 'var(--text-dim)' }}>No monsters match these filters.</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {shown.map((m) => {
            const k = rowKey(m);
            return (
              <MonsterRow key={k} monster={m} expanded={expandedKey === k}
                onToggle={() => setExpandedKey((cur) => (cur === k ? null : k))}
                shareCode={shareCode && m._id && shareCode.id === m._id ? shareCode.code : ''}
                actions={<MonsterActions monster={m} onCustomize={openCustomize} onEdit={openEdit}
                  onDuplicate={duplicate} onDelete={remove} onShare={share} />} />
            );
          })}
        </div>
      )}

      <footer data-testid="monster-attribution" style={{ marginTop: '32px', fontSize: '11px', color: 'var(--text-dim)', lineHeight: 1.6, borderTop: '1px solid var(--border)', paddingTop: '12px' }}>
        <div style={{ fontFamily: 'Cinzel, serif', color: 'var(--gold)', fontSize: '12px', marginBottom: '4px' }}>Monster data</div>
        <p style={{ margin: '0 0 6px' }}>{SRD_ATTRIBUTION['2014']}</p>
        <p style={{ margin: '0 0 6px' }}>{SRD_ATTRIBUTION['2024']}</p>
        <p style={{ margin: 0 }}>{MONSTER_CHANGES_NOTE}</p>
        {local.length > 0 && <p data-testid="local-mm-note" style={{ margin: '6px 0 0' }}>{LOCAL_MM_NOTE}</p>}
      </footer>
    </div>
  );
}
