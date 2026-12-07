import { describe, it, expect, beforeEach } from 'vitest';
import { mergeInboxEntries, syncHomebrewInbox, readInboxSeen } from './homebrewInbox';
import { readHomebrewRaw, sanitizeImported } from './homebrew';

const NOW = '2026-11-08T00:00:00.000Z';
let n = 0;
const opts = () => ({ now: NOW, makeId: () => `hb-test-${++n}` });
const sword = { type: 'weapon', name: 'Ember Blade', subcategory: 'Martial Melee', damage: '1d8', damageType: 'slashing', properties: ['versatile (1d10)'] };
const entry = (id, item, hash = 'h1') => ({ id, hash, item });

describe('mergeInboxEntries', () => {
  beforeEach(() => { n = 0; });

  it('adds a new item with an inbox link, its own _id and "Claude" as the author', () => {
    const r = mergeInboxEntries([], [entry('ember-blade', sword)], {}, opts());
    expect(r.changed).toBe(true);
    expect(r.added).toEqual(['Ember Blade']);
    expect(r.list).toHaveLength(1);
    expect(r.list[0]).toMatchObject({ _id: 'hb-test-1', _inboxId: 'ember-blade', createdBy: 'Claude', createdAt: NOW, homebrew: true, damage: '1d8' });
    expect(r.seen).toEqual({ 'ember-blade': 'h1' });
  });

  it('skips an entry whose hash was already seen — a deleted item stays deleted', () => {
    const r = mergeInboxEntries([], [entry('ember-blade', sword)], { 'ember-blade': 'h1' }, opts());
    expect(r.changed).toBe(false);
    expect(r.list).toEqual([]);
  });

  it('a changed file replaces its copy in place, keeping _id and createdAt', () => {
    const first = mergeInboxEntries([], [entry('ember-blade', sword)], {}, opts());
    const r = mergeInboxEntries(first.list, [entry('ember-blade', { ...sword, damage: '2d6' }, 'h2')], first.seen, { now: 'later', makeId: () => 'unused' });
    expect(r.updated).toEqual(['Ember Blade']);
    expect(r.list).toHaveLength(1);
    expect(r.list[0]).toMatchObject({ _id: 'hb-test-1', createdAt: NOW, updatedAt: 'later', damage: '2d6' });
    expect(r.seen['ember-blade']).toBe('h2');
  });

  it('a changed file re-adds an item the user had deleted', () => {
    const r = mergeInboxEntries([], [entry('ember-blade', sword, 'h2')], { 'ember-blade': 'h1' }, opts());
    expect(r.added).toEqual(['Ember Blade']);
  });

  it('leaves every other record (even unreadable ones) untouched and does not mutate its inputs', () => {
    const all = [null, { weird: true }, { _id: 'mine', type: 'item', name: 'Mine' }];
    const seen = {};
    const r = mergeInboxEntries(all, [entry('ember-blade', sword)], seen, opts());
    expect(r.list.slice(0, 3)).toEqual(all);
    expect(all).toHaveLength(3);
    expect(seen).toEqual({});
  });

  it('rejects what a share code would reject, reports it once, and marks it seen', () => {
    const r = mergeInboxEntries([], [entry('bad', { type: 'vehicle', name: 'Cart' })], {}, opts());
    expect(r.changed).toBe(false);
    expect(r.rejected).toEqual([{ id: 'bad', name: 'Cart', error: 'type must be one of weapon, armor, item, ammo, spell, monster (got "vehicle")' }]);
    const noName = mergeInboxEntries([], [entry('nn', { type: 'item', name: '  ' })], {}, opts());
    expect(noName.rejected[0].error).toBe('it needs a name.');
    expect(r.seen).toEqual({ bad: 'h1' });
  });

  it('imports a valid monster', () => {
    const monster = {
      type: 'monster', name: 'Bog Hag Test', creatureType: 'fey', ac: 14, hp: 30, cr: 2,
      abilities: { str: 14, dex: 12, con: 14, int: 12, wis: 13, cha: 14 },
      actions: [{ name: 'Claw', desc: 'Melee Weapon Attack: +4 to hit.' }],
    };
    const r = mergeInboxEntries([], [entry('m', monster)], {}, opts());
    expect(r.changed).toBe(true);
    expect(r.added).toEqual(['Bog Hag Test']);
    expect(r.list[0]).toMatchObject({ type: 'monster', _inboxId: 'm', creatureType: 'fey' });
  });

  it('imports an incomplete item but lists what is missing', () => {
    const r = mergeInboxEntries([], [entry('blank', { type: 'weapon', name: 'Blank' })], {}, opts());
    expect(r.added).toEqual(['Blank']);
    expect(r.incomplete[0].name).toBe('Blank');
    expect(r.incomplete[0].missing).toContain('Damage formula is required');
  });

  it('a file cannot pick its own _id, createdBy aside', () => {
    const r = mergeInboxEntries([{ _id: 'victim', type: 'item', name: 'Mine' }],
      [entry('x', { type: 'item', name: 'Sneaky', _id: 'victim', createdBy: 'Bob' })], {}, opts());
    expect(r.list).toHaveLength(2);
    expect(r.list[0]).toEqual({ _id: 'victim', type: 'item', name: 'Mine' });
    expect(r.list[1]).toMatchObject({ _id: 'hb-test-1', name: 'Sneaky', createdBy: 'Bob' });
  });

  it('ignores malformed entries', () => {
    const r = mergeInboxEntries([], [null, { id: '', hash: 'h', item: sword }, { id: 'a', item: sword }], {}, opts());
    expect(r.changed).toBe(false);
    expect(r.seen).toEqual({});
  });
});

describe('sanitizeImported drops an inbox link from pasted data', () => {
  it('removes _inboxId', () => {
    const r = sanitizeImported({ type: 'item', name: 'Pasted', _inboxId: 'ember-blade' });
    expect(r.ok).toBe(true);
    expect(r.item._inboxId).toBeUndefined();
  });
});

describe('syncHomebrewInbox', () => {
  const store = {};
  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k];
    globalThis.localStorage = {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; },
    };
  });
  const ok = (body) => async () => ({ ok: true, json: async () => body });

  it('writes the list and the seen-map, and is quiet the second time', async () => {
    const fetchImpl = ok({ entries: [entry('ember-blade', sword)], errors: [] });
    const r = await syncHomebrewInbox(fetchImpl);
    expect(r.added).toEqual(['Ember Blade']);
    expect(readHomebrewRaw().map(i => i.name)).toEqual(['Ember Blade']);
    expect(readInboxSeen()).toEqual({ 'ember-blade': 'h1' });
    const again = await syncHomebrewInbox(fetchImpl);
    expect(again.changed).toBe(false);
    expect(readHomebrewRaw()).toHaveLength(1);
  });

  it('passes file errors through', async () => {
    const r = await syncHomebrewInbox(ok({ entries: [], errors: [{ file: 'x.json', error: 'Not valid JSON' }] }));
    expect(r.fileErrors).toEqual([{ file: 'x.json', error: 'Not valid JSON' }]);
  });

  it('resolves to null when the server is down or lacks the route', async () => {
    expect(await syncHomebrewInbox(async () => { throw new Error('offline'); })).toBe(null);
    expect(await syncHomebrewInbox(async () => ({ ok: false, json: async () => ({}) }))).toBe(null);
  });
});
