import { describe, it, expect } from 'vitest';
import {
  effectiveScores, featEffectTotals, jackOfAllTradesBonus, initiativeModifier, passivePerception,
  avatarSignature, buildShare, sharedAvatarSrc, needsReshare, setLocalCampaignLink, timeAgo,
  findPlayer, quickD20, dropStaleCampaignLink, applyStoredCampaignLink, withoutCampaignLink,
} from './campaign';

const base = (over = {}) => ({
  _id: 'local-1', name: 'Aria', race: 'Elf', class: 'Wizard', level: 3, proficiencyBonus: 2,
  abilityScores: { strength: 8, dexterity: 14, constitution: 12, intelligence: 16, wisdom: 12, charisma: 10 },
  maxHp: 20, currentHp: 15, temporaryHp: 3, armorClass: 12, speed: 30,
  skillProficiencies: [], skillExpertise: [], feats: [], equipment: [], preparedSpells: [],
  updatedAt: '2026-11-29T10:00:00.000Z', ...over,
});

describe('effectiveScores', () => {
  it('adds the misc ability bonuses to the base scores and defaults a missing score to 10', () => {
    const s = effectiveScores({ abilityScores: { dexterity: 14 }, abilityBonuses: { dexterity: 2, strength: 1 } });
    expect(s.dexterity).toBe(16);
    expect(s.strength).toBe(11);
    expect(s.wisdom).toBe(10);
    expect(effectiveScores(null).charisma).toBe(10);
  });
});

describe('initiativeModifier', () => {
  it('is the Dexterity modifier for a plain character', () => {
    expect(initiativeModifier(base())).toBe(2);
    expect(initiativeModifier(base({ abilityScores: { dexterity: 7 } }))).toBe(-2);
  });
  it('adds the editor\'s misc initiative bonus and the misc Dexterity bonus', () => {
    expect(initiativeModifier(base({ initiativeBonus: 3 }))).toBe(5);
    expect(initiativeModifier(base({ abilityBonuses: { dexterity: 2 } }))).toBe(3);
  });
  it('Alert: +5 under 2014 rules, + proficiency bonus under 2024 rules', () => {
    expect(initiativeModifier(base({ feats: ['Alert'] }))).toBe(7);
    expect(initiativeModifier(base({ feats: ['Alert'], ruleset: '2024', proficiencyBonus: 3 }))).toBe(5);
  });
  it('reads feats saved as objects by old versions', () => {
    expect(initiativeModifier(base({ feats: [{ name: 'Alert', desc: 'x' }] }))).toBe(7);
    expect(featEffectTotals(base({ feats: [null, { prereq: 'x' }, 'Observant'] }))).toEqual({ initiative: 0, passivePerception: 5, passiveInvestigation: 5 });
  });
  it('Bard: Jack of All Trades adds half proficiency from level 2', () => {
    expect(jackOfAllTradesBonus(base({ class: 'Bard', level: 1 }))).toBe(0);
    expect(jackOfAllTradesBonus(base({ class: 'Bard', level: 2 }))).toBe(1);
    expect(initiativeModifier(base({ class: 'Bard', level: 9, proficiencyBonus: 4 }))).toBe(4);
    // a multiclass Bard counts Bard levels, not total level
    const multi = base({ class: 'Fighter', level: 6, classes: [{ class: 'Fighter', level: 5 }, { class: 'Bard', level: 1 }] });
    expect(jackOfAllTradesBonus(multi)).toBe(0);
  });
  it('never returns NaN for an empty character', () => {
    expect(initiativeModifier({})).toBe(0);
    expect(initiativeModifier(null)).toBe(0);
  });
});

describe('passivePerception', () => {
  it('10 + Wisdom, plus proficiency, doubled for expertise, plus Observant', () => {
    expect(passivePerception(base())).toBe(11);
    expect(passivePerception(base({ skillProficiencies: ['Perception'] }))).toBe(13);
    expect(passivePerception(base({ skillProficiencies: ['Perception'], skillExpertise: ['Perception'] }))).toBe(15);
    expect(passivePerception(base({ feats: ['Observant'] }))).toBe(16);
  });
});

describe('avatarSignature', () => {
  it('is empty for no portrait, stable for the same one and different for another', () => {
    expect(avatarSignature('')).toBe('');
    expect(avatarSignature(undefined)).toBe('');
    const a = avatarSignature('data:image/png;base64,AAAA');
    expect(a).toBe(avatarSignature('data:image/png;base64,AAAA'));
    expect(a).not.toBe(avatarSignature('data:image/png;base64,AAAB'));
    expect(a.length).toBeLessThan(40);
  });
});

describe('buildShare', () => {
  it('summarises what the party list shows', () => {
    const s = buildShare(base({ activeConditions: ['Poisoned'], initiativeBonus: 1 }), []);
    expect(s.characterId).toBe('local-1');
    expect(s.characterName).toBe('Aria');
    expect(s.charUpdatedAt).toBe('2026-11-29T10:00:00.000Z');
    expect(s.summary).toEqual({
      race: 'Elf', classLabel: 'Wizard 3', level: 3, currentHp: 15, maxHp: 20, temporaryHp: 3,
      armorClass: 12, initiativeBonus: 3, passivePerception: 11, speed: 30, conditions: ['Poisoned'],
    });
  });
  it('a fixed AC override is what the party sees', () => {
    expect(buildShare(base({ acOverride: 18 }), []).summary.armorClass).toBe(18);
    expect(buildShare(base({ acOverride: null }), []).summary.armorClass).toBe(12);
  });
  it('multiclass: every class in the label, total level', () => {
    const s = buildShare(base({ class: 'Fighter', level: 5, classes: [{ class: 'Fighter', level: 3 }, { class: 'Rogue', level: 2 }] }), []);
    expect(s.summary.classLabel).toBe('Fighter 3 / Rogue 2');
    expect(s.summary.level).toBe(5);
  });
  it('the class label names the subclass', () => {
    expect(buildShare(base({ class: 'Fighter', subclass: 'Champion', level: 5 }), []).summary.classLabel).toBe('Fighter (Champion) 5');
  });
  it('sends the portrait beside the sheet, never inside it, and keeps private notes at home', () => {
    const s = buildShare(base({ avatarUrl: 'data:image/png;base64,AAAA', notes: 'my secret plan', bonds: 'public bond' }), []);
    expect(s.avatarUrl).toBe('data:image/png;base64,AAAA');
    expect(s.avatarSig).toBe(avatarSignature('data:image/png;base64,AAAA'));
    expect(s.sheet.avatarUrl).toBeUndefined();
    expect(s.sheet.notes).toBeUndefined();
    expect(s.sheet.bonds).toBe('public bond');
    expect(s.sheet.name).toBe('Aria');
  });
  it('does not modify the character it was given', () => {
    const c = base({ avatarUrl: 'x', notes: 'n' });
    buildShare(c, []);
    expect(c.avatarUrl).toBe('x');
    expect(c.notes).toBe('n');
  });
  it('bundles only the homebrew this character actually uses', () => {
    const hb = [
      { name: 'Ember Blade', type: 'weapon' }, { name: 'Frost Ring', type: 'item' },
      { name: 'Void Bolt', type: 'spell' }, { name: 'Unused Thing', type: 'item' }, { name: 'Star Arrows', type: 'ammo' },
      { name: 'Known Trick', type: 'spell' },
    ];
    const c = base({
      equipment: ['Ember Blade', 'Longsword', { name: 'Frost Ring' }], preparedSpells: ['Void Bolt', 'Fire Bolt'],
      knownSpells: ['Known Trick'], ammo: { 'Star Arrows': 12 },
    });
    expect(buildShare(c, hb).homebrew.map(h => h.name)).toEqual(['Ember Blade', 'Frost Ring', 'Void Bolt', 'Star Arrows', 'Known Trick']);
    expect(buildShare(c, undefined).homebrew).toEqual([]);
  });
  it('never uploads a homebrew monster or an unknown type, even when a name matches', () => {
    const hb = [{ type: 'monster', name: 'Goblin' }, { type: 'vehicle', name: 'Goblin' }, { type: 'weapon', name: 'Goblin' }];
    expect(buildShare(base({ equipment: ['Goblin'] }), hb).homebrew.map(h => h.type)).toEqual(['weapon']);
  });
});

describe('sharedAvatarSrc', () => {
  it('points at the portrait endpoint, versioned by its fingerprint; empty when there is none', () => {
    expect(sharedAvatarSrc('camp1', { _id: 's1', avatarSig: '12:ab', hasAvatar: true })).toBe('/api/campaigns/camp1/sheets/s1/avatar?v=12%3Aab');
    expect(sharedAvatarSrc('camp1', { _id: 's1', avatarSig: '', hasAvatar: false })).toBe('');
    // a portrait the server refused keeps its fingerprint but there is no image to show
    expect(sharedAvatarSrc('camp1', { _id: 's1', avatarSig: '12:ab', hasAvatar: false })).toBe('');
    expect(sharedAvatarSrc('camp1', null)).toBe('');
  });
});

describe('needsReshare', () => {
  const char = base();
  it('yes when nothing is shared yet, or a different character is', () => {
    expect(needsReshare(char, null)).toBe(true);
    expect(needsReshare(char, { characterId: 'other', charUpdatedAt: '2030-01-01T00:00:00.000Z' })).toBe(true);
  });
  it('yes when the local character changed after the shared copy', () => {
    expect(needsReshare(char, { characterId: 'local-1', charUpdatedAt: '2026-11-29T09:00:00.000Z' })).toBe(true);
  });
  it('no when the shared copy is current (or the local one has no timestamp to compare)', () => {
    expect(needsReshare(char, { characterId: 'local-1', charUpdatedAt: '2026-11-29T10:00:00.000Z' })).toBe(false);
    expect(needsReshare({ _id: 'local-1' }, { characterId: 'local-1', charUpdatedAt: '2026-11-29T10:00:00.000Z' })).toBe(false);
    expect(needsReshare(null, null)).toBe(false);
  });
});

describe('setLocalCampaignLink: server ids', () => {
  const mem = (entries) => {
    const m = new Map(Object.entries(entries).map(([k, v]) => [k, JSON.stringify(v)]));
    return { get length() { return m.size; }, key: (i) => [...m.keys()][i], getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), read: (k) => JSON.parse(m.get(k)) };
  };
  it('linking to a different campaign without a server id drops the old server id', () => {
    const st = mem({ 'ond-char-a': { _id: 'a', campaignId: 'old', campaignServerId: 'srvA' } });
    setLocalCampaignLink(st, 'new', 'a');
    expect(st.read('ond-char-a').campaignId).toBe('new');
    expect(st.read('ond-char-a').campaignServerId).toBeUndefined();
  });
  it('a new server id replaces the old one; the same campaign keeps its id', () => {
    const st = mem({ 'ond-char-a': { _id: 'a', campaignId: 'old', campaignServerId: 'srvA' } });
    setLocalCampaignLink(st, 'new', 'a', null, 'srvB');
    expect(st.read('ond-char-a').campaignServerId).toBe('srvB');
    const st2 = mem({ 'ond-char-a': { _id: 'a', campaignId: 'c1', campaignServerId: 'srvA' }, 'ond-char-b': { _id: 'b' } });
    setLocalCampaignLink(st2, 'c1', 'b');
    expect(st2.read('ond-char-b').campaignId).toBe('c1');
    expect(st2.read('ond-char-b').campaignServerId).toBeUndefined();
  });
});

describe('setLocalCampaignLink', () => {
  const fakeStorage = (init = {}) => {
    const m = new Map(Object.entries(init));
    return {
      get length() { return m.size; },
      key: (i) => [...m.keys()][i] ?? null,
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => { m.set(k, String(v)); },
      removeItem: (k) => { m.delete(k); },
      dump: () => Object.fromEntries([...m].map(([k, v]) => [k, JSON.parse(v)])),
    };
  };
  it('marks one character as the campaign\'s and clears the mark from any other', () => {
    const st = fakeStorage({
      'ond-char-a': JSON.stringify({ _id: 'a', name: 'A', campaignId: 'camp1', updatedAt: 't1' }),
      'ond-char-b': JSON.stringify({ _id: 'b', name: 'B', updatedAt: 't2' }),
      'ond-char-c': JSON.stringify({ _id: 'c', name: 'C', campaignId: 'camp2' }),
      'ond-char-index': JSON.stringify(['a']),
      'ond-homebrew': JSON.stringify([]),
    });
    setLocalCampaignLink(st, 'camp1', 'b');
    const d = st.dump();
    expect(d['ond-char-a'].campaignId).toBeUndefined();
    expect(d['ond-char-b'].campaignId).toBe('camp1');
    expect(d['ond-char-c'].campaignId).toBe('camp2');
    // linking is not an edit: timestamps (list order, backup policy) stay as they were
    expect(d['ond-char-a'].updatedAt).toBe('t1');
    expect(d['ond-char-b'].updatedAt).toBe('t2');
    expect(d['ond-char-index']).toEqual(['a']);
  });
  it('with no character id it only clears', () => {
    const st = fakeStorage({ 'ond-char-a': JSON.stringify({ _id: 'a', campaignId: 'camp1' }) });
    setLocalCampaignLink(st, 'camp1', '');
    expect(st.dump()['ond-char-a'].campaignId).toBeUndefined();
  });
  it('stores a character this browser had no copy of (picked from the server backup)', () => {
    const st = fakeStorage({});
    setLocalCampaignLink(st, 'camp1', 'srv-1', { _id: 'srv-1', name: 'Bob' });
    expect(st.dump()['ond-char-srv-1']).toEqual({ _id: 'srv-1', name: 'Bob', campaignId: 'camp1' });
  });
  it('survives corrupt entries', () => {
    const st = fakeStorage({ 'ond-char-a': JSON.stringify({ _id: 'a' }) });
    st.setItem('ond-char-bad', '{nope');
    expect(() => setLocalCampaignLink(st, 'camp1', 'a')).not.toThrow();
    expect(JSON.parse(st.getItem('ond-char-a')).campaignId).toBe('camp1');
  });
  it('remembers which campaign server the link belongs to', () => {
    const st = fakeStorage({ 'ond-char-a': JSON.stringify({ _id: 'a' }) });
    setLocalCampaignLink(st, 'camp1', 'a', undefined, 'S1');
    const a = st.dump()['ond-char-a'];
    expect(a.campaignId).toBe('camp1');
    expect(a.campaignServerId).toBe('S1');
  });
  it('rewrites a link whose server id is missing or different', () => {
    const st = fakeStorage({ 'ond-char-a': JSON.stringify({ _id: 'a', campaignId: 'camp1' }) });
    setLocalCampaignLink(st, 'camp1', 'a', undefined, 'S1');
    expect(st.dump()['ond-char-a'].campaignServerId).toBe('S1');
  });
  it('clearing removes both fields', () => {
    const st = fakeStorage({
      'ond-char-a': JSON.stringify({ _id: 'a' }),
      'ond-char-b': JSON.stringify({ _id: 'b', campaignId: 'camp1', campaignServerId: 'S1' }),
    });
    setLocalCampaignLink(st, 'camp1', 'a', undefined, 'S1');
    const b = st.dump()['ond-char-b'];
    expect('campaignId' in b).toBe(false);
    expect('campaignServerId' in b).toBe(false);
    setLocalCampaignLink(st, 'camp1', '');
    const a = st.dump()['ond-char-a'];
    expect('campaignId' in a).toBe(false);
    expect('campaignServerId' in a).toBe(false);
  });
  it('the 4-argument form writes no server id', () => {
    const st = fakeStorage({ 'ond-char-a': JSON.stringify({ _id: 'a' }) });
    setLocalCampaignLink(st, 'camp1', 'a');
    const c = st.dump()['ond-char-a'];
    expect(c.campaignId).toBe('camp1');
    expect('campaignServerId' in c).toBe(false);
  });
  it('the fallback character also gets the server id', () => {
    const st = fakeStorage({});
    setLocalCampaignLink(st, 'camp1', 'srv-1', { _id: 'srv-1', name: 'Bob' }, 'S1');
    expect(st.dump()['ond-char-srv-1']).toEqual({ _id: 'srv-1', name: 'Bob', campaignId: 'camp1', campaignServerId: 'S1' });
  });
});

describe('dropStaleCampaignLink', () => {
  it('clears the link everywhere and tells the open sheet in this tab', () => {
    const m = new Map([['ond-char-a', JSON.stringify({ _id: 'a', campaignId: 'camp1', campaignServerId: 'S1' })]]);
    const st = {
      get length() { return m.size; },
      key: (i) => [...m.keys()][i] ?? null,
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => { m.set(k, String(v)); },
    };
    const target = new EventTarget();
    const seen = [];
    target.addEventListener('ond-campaign-link-cleared', (e) => seen.push(e.detail));
    dropStaleCampaignLink('camp1', { storage: st, target });
    const a = JSON.parse(m.get('ond-char-a'));
    expect('campaignId' in a).toBe(false);
    expect('campaignServerId' in a).toBe(false);
    expect(seen).toEqual([{ campaignId: 'camp1' }]);
  });
});

describe('applyStoredCampaignLink', () => {
  it('keeps the same object when nothing about the link changed', () => {
    const prev = { _id: 'a', hp: 5, campaignId: 'C', campaignServerId: 'S1' };
    expect(applyStoredCampaignLink(prev, { campaignId: 'C', campaignServerId: 'S1', hp: 1 })).toBe(prev);
  });
  it('takes a changed server id even when the campaign id is the same', () => {
    const prev = { _id: 'a', hp: 5, campaignId: 'C', campaignServerId: 'S1' };
    const next = applyStoredCampaignLink(prev, { campaignId: 'C', campaignServerId: 'S2' });
    expect(next).not.toBe(prev);
    expect(next).toEqual({ _id: 'a', hp: 5, campaignId: 'C', campaignServerId: 'S2' });
  });
  it('removes the fields the stored copy no longer has', () => {
    const prev = { _id: 'a', campaignId: 'C', campaignServerId: 'S1' };
    const noServer = applyStoredCampaignLink(prev, { campaignId: 'C' });
    expect(noServer).toEqual({ _id: 'a', campaignId: 'C' });
    expect('campaignServerId' in noServer).toBe(false);
    expect(applyStoredCampaignLink(prev, {})).toEqual({ _id: 'a' });
    expect(applyStoredCampaignLink(null, { campaignId: 'C' })).toBeNull();
  });
});

describe('withoutCampaignLink', () => {
  it('drops the link only for that campaign', () => {
    const prev = { _id: 'a', campaignId: 'C', campaignServerId: 'S1', hp: 5 };
    expect(withoutCampaignLink(prev, 'C')).toEqual({ _id: 'a', hp: 5 });
    expect(withoutCampaignLink(prev, 'D')).toBe(prev);
    expect(withoutCampaignLink(null, 'C')).toBeNull();
  });
});

describe('timeAgo', () => {
  const now = new Date('2026-11-29T12:00:00.000Z').getTime();
  it('reads naturally at each scale', () => {
    expect(timeAgo('2026-11-29T11:59:50.000Z', now)).toBe('just now');
    expect(timeAgo('2026-11-29T11:57:00.000Z', now)).toBe('3 min ago');
    expect(timeAgo('2026-11-29T09:00:00.000Z', now)).toBe('3 hr ago');
    expect(timeAgo('2026-11-26T12:00:00.000Z', now)).toBe('3 days ago');
    expect(timeAgo('2026-11-28T12:00:00.000Z', now)).toBe('1 day ago');
    expect(timeAgo('', now)).toBe('');
    expect(timeAgo('garbage', now)).toBe('');
  });
});

describe('findPlayer / quickD20', () => {
  it('finds the member with this exact name', () => {
    const camp = { players: [{ playerName: 'Dana', role: 'dm' }, { playerName: 'Ann', role: 'player' }] };
    expect(findPlayer(camp, 'Ann').role).toBe('player');
    expect(findPlayer(camp, 'ann')).toBeNull();
    expect(findPlayer(null, 'Ann')).toBeNull();
  });
  it('rolls 1-20 plus the bonus', () => {
    expect(quickD20(3, () => 0)).toBe(4);
    expect(quickD20(3, () => 0.999)).toBe(23);
    expect(quickD20(-2, () => 0.5)).toBe(9);
  });
});
