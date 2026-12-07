import { describe, it, expect } from 'vitest';
import { resolveLoadAction, newerStoredCopy, unsavedLevelWarning, mergeEditorForm } from './charSync';

// The load-and-merge policy for characters. localStorage is authoritative:
// the server copy may only be adopted when there is no local copy at all.
// 'adopt' → setChar(server); writeLocal(server)
// 'push'  → syncToServer(local)
// 'keep'  → do nothing (local wins)
// 'none'  → no server record to consider

describe('resolveLoadAction', () => {
  it('adopts the server copy only when there is no local copy', () => {
    expect(resolveLoadAction(null, { _id: 'a', updatedAt: '2026-01-01T00:00:00Z' })).toBe('adopt');
    expect(resolveLoadAction(undefined, { _id: 'a', updatedAt: '2026-01-01T00:00:00Z' })).toBe('adopt');
  });

  it('pushes the local copy when it is newer than the server copy', () => {
    expect(resolveLoadAction(
      { _id: 'a', updatedAt: '2026-01-02T00:00:00Z' },
      { _id: 'a', updatedAt: '2026-01-01T00:00:00Z' },
    )).toBe('push');
  });

  it('keeps local when the server copy is newer (this is the data-wipe bug)', () => {
    expect(resolveLoadAction(
      { _id: 'a', updatedAt: '2026-01-01T00:00:00Z' },
      { _id: 'a', updatedAt: '2026-01-02T00:00:00Z' },
    )).toBe('keep');
  });

  it('keeps local when the timestamps are equal', () => {
    expect(resolveLoadAction(
      { _id: 'a', updatedAt: '2026-01-01T00:00:00Z' },
      { _id: 'a', updatedAt: '2026-01-01T00:00:00Z' },
    )).toBe('keep');
  });

  it('keeps local when the local copy has no updatedAt (worst wipe case)', () => {
    expect(resolveLoadAction(
      { _id: 'a' },
      { _id: 'a', updatedAt: '2026-01-02T00:00:00Z' },
    )).toBe('keep');
  });

  it('returns none when there is no server record', () => {
    expect(resolveLoadAction({ _id: 'a', updatedAt: '2026-01-02T00:00:00Z' }, null)).toBe('none');
    expect(resolveLoadAction(null, null)).toBe('none');
  });

  it('never adopts while a local copy exists', () => {
    const stamps = [
      undefined,
      '2026-01-01T00:00:00Z',
      '2026-01-02T00:00:00Z',
      '2026-06-01T00:00:00Z',
      '1970-01-01T00:00:00Z',
    ];
    for (const lt of stamps) {
      for (const st of stamps) {
        const action = resolveLoadAction({ _id: 'a', updatedAt: lt }, { _id: 'a', updatedAt: st });
        expect(action).not.toBe('adopt');
        expect(['push', 'keep']).toContain(action);
      }
    }
  });
});

describe('newerStoredCopy (another tab wrote the character)', () => {
  const t = (s) => `2026-11-29T12:00:${s}.000Z`;
  const open = { _id: 'a', level: 4, currentHp: 36, updatedAt: t('00') };

  it('adopts a newer copy written by another tab, so a level-up there is not undone here', () => {
    const levelled = { ...open, level: 5, maxHp: 44, updatedAt: t('05') };
    expect(newerStoredCopy(open, levelled)).toBe(levelled);
  });

  it('ignores an older or same-time copy (campaign-link writes keep updatedAt)', () => {
    expect(newerStoredCopy(open, { ...open, level: 3, updatedAt: t('00') })).toBeNull();
    expect(newerStoredCopy({ ...open, updatedAt: t('09') }, { ...open, updatedAt: t('05') })).toBeNull();
    expect(newerStoredCopy(open, { ...open, campaignId: 'c1' })).toBeNull();
  });

  it('ignores a different character, garbage, or no open character', () => {
    expect(newerStoredCopy(open, { _id: 'b', updatedAt: t('09') })).toBeNull();
    expect(newerStoredCopy(open, null)).toBeNull();
    expect(newerStoredCopy(open, [])).toBeNull();
    expect(newerStoredCopy(open, { ...open, updatedAt: 'not a date' })).toBeNull();
    expect(newerStoredCopy(null, { ...open, updatedAt: t('09') })).toBeNull();
  });

  it('treats a missing updatedAt on the open copy as oldest', () => {
    const stored = { _id: 'a', level: 5, updatedAt: t('01') };
    expect(newerStoredCopy({ _id: 'a', level: 4 }, stored)).toBe(stored);
  });
});

describe('unsavedLevelWarning (editor Lv Up is only saved by Save Changes)', () => {
  it('warns after Lv Up when the level has not been saved', () => {
    expect(unsavedLevelWarning({ level: 4 }, { level: 5 })).toMatch(/Level 4 → 5 is not saved/);
  });
  it('is silent once saved (snapshot updated) or when nothing changed', () => {
    expect(unsavedLevelWarning({ level: 5 }, { level: 5 })).toBeNull();
    expect(unsavedLevelWarning({}, { level: 1 })).toBeNull();
    expect(unsavedLevelWarning({ level: '4' }, { level: 4 })).toBeNull();
  });
});

describe('mergeEditorForm (editor Save vs a newer stored copy)', () => {
  const base = { name: 'Bo', level: 4, maxHp: 36, hitDice: '4d10', notes: '' };
  it('keeps a level-up done on the sheet while the editor was open', () => {
    const latest = { ...base, level: 5, maxHp: 44, hitDice: '5d10' };
    const form = { ...base, notes: 'met the duke' };
    expect(mergeEditorForm(base, form, latest)).toEqual({ name: 'Bo', level: 5, maxHp: 44, hitDice: '5d10', notes: 'met the duke' });
  });
  it("the user's own changes win, including the editor's Lv Up", () => {
    const latest = { ...base, name: 'Bo', maxHp: 30 };
    const form = { ...base, level: 5, maxHp: 44 };
    expect(mergeEditorForm(base, form, latest)).toMatchObject({ level: 5, maxHp: 44 });
  });
  it('compares arrays and objects by value; a removed key stays removed; a stored-only key is taken', () => {
    const b = { feats: ['Tough'], classes: [{ class: 'Fighter', level: 3 }, { class: 'Wizard', level: 1 }] };
    const f = { feats: ['Tough'] }; // the user went back to one class
    const l = { feats: ['Tough', 'Alert'], classes: [{ class: 'Fighter', level: 4 }, { class: 'Wizard', level: 1 }], extra: 1 };
    expect(mergeEditorForm(b, f, l)).toEqual({ feats: ['Tough', 'Alert'], extra: 1 });
    const l2 = { feats: ['Tough'], classes: [{ class: 'Fighter', level: 4 }, { class: 'Wizard', level: 1 }] };
    expect(mergeEditorForm(b, { ...b, feats: [...b.feats] }, l2).classes[0].level).toBe(4);
  });
  it('with no base it behaves like the old save (form wins)', () => {
    expect(mergeEditorForm(null, { level: 4 }, { level: 5 })).toEqual({ level: 4 });
  });
});
