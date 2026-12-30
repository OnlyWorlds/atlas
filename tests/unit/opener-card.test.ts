/** What the card for a story or an Event offers a small world: who else may have been in it, in which order, what a tick writes and what a picked story starts with. */
import { describe, expect, it } from 'vitest';
import type { Element, WorldRegistryEntry } from '../../src/core/types';
import { haveOne, roleWords, whoChanges, whoElse, whoShown, whoTicked, whoWasIn, type WhoTicks } from '../../src/core/opener-card';
import type { OpenerKind } from '../../src/core/strand-ties';
import { tieRelation } from '../../src/core/tie-line';

const ID = (n: number) => `0698eeee-0000-7000-8000-${String(n).padStart(12, '0')}`;
/** Made in the order of their numbers, so the highest was touched last. */
const mk = (n: number, type: string, name: string | undefined, extra: Record<string, unknown> = {}): Element =>
  ({ id: ID(n), type, name, local_updated_at: `2026-12-29T10:${String(n).padStart(2, '0')}:00Z`, ...extra }) as unknown as Element;
const local = { id: 'w', name: 'W', state: 'local-only' } as WorldRegistryEntry;
const none = (): boolean => false;

const marit = mk(1, 'character', 'Marit Oske');
const bram = mk(2, 'character', 'Bram Tolley');
const ilse = mk(3, 'character', 'Ilse Marrow');
const joren = mk(4, 'character', 'Joren Oske');
const people = [marit, bram, ilse, joren];
const story = (extra: Record<string, unknown>) => mk(20, 'narrative', 'The long night', extra);

const ask = (all: Element[], picked: Element | null = null, kind: OpenerKind = 'narrative') => whoElse(marit, picked, kind, picked ? [...all, picked] : all, local, none);
const offered = (...args: Parameters<typeof ask>) => ask(...args)?.ticks.map(t => t.el.name) ?? null;
/** What a press writes: a name with + or -. */
const written = (picked: Element | null, touched: WhoTicks, kind: OpenerKind = 'narrative') =>
  whoChanges(ask(people, picked, kind), touched).map(c => `${c.set ? '+' : '-'}${people.find(p => p.id === c.view.toId)!.name} ${c.view.field}`);

describe('who may be offered', () => {
  it('the other Characters, the last touched first, and nobody ticked', () => {
    expect(offered(people)).toEqual(['Joren Oske', 'Ilse Marrow', 'Bram Tolley']);
    expect(ask(people)!.ticks.some(t => whoTicked(t, {}))).toBe(false);
  });
  it('whoever is tied to the strand\'s Character stands first, from either side of the tie', () => {
    const tie = (me: Element, other: Element, n: number) => ({ ...tieRelation(me, other, 'debtor'), id: ID(n), type: 'relation' }) as unknown as Element;
    expect(offered([...people, tie(marit, bram, 30)])).toEqual(['Bram Tolley', 'Joren Oske', 'Ilse Marrow']);
    expect(offered([...people, tie(bram, marit, 30), tie(ilse, marit, 31)])).toEqual(['Ilse Marrow', 'Bram Tolley', 'Joren Oske']);
    // A tie of two others moves nobody.
    expect(offered([...people, tie(bram, ilse, 30)])).toEqual(['Joren Oske', 'Ilse Marrow', 'Bram Tolley']);
  });
  it('not a hidden one, one held for review or one only kept here; one with no name is', () => {
    expect(offered([marit, bram, { ...ilse, hidden: true } as unknown as Element, { ...joren, x_review_proposed: { by: 'm1' } } as unknown as Element])).toEqual(['Bram Tolley']);
    expect(whoElse(marit, null, 'narrative', people, local, id => id === bram.id)!.ticks.map(t => t.el.name)).toEqual(['Joren Oske', 'Ilse Marrow']);
    expect(offered([marit, mk(5, 'character', undefined)])).toEqual([undefined]);
  });
  it('nobody to ask about: no Character yet, no other, a larger world, one nothing may be added to', () => {
    expect(whoElse(undefined, null, 'narrative', people, local, none)).toBeNull();
    expect(ask([marit, mk(5, 'location', 'Quay')])).toBeNull();
    expect(ask([...people, ...Array.from({ length: 8 }, (_, i) => mk(40 + i, 'object', `Thing ${i}`))])).not.toBeNull();
    expect(ask([...people, ...Array.from({ length: 9 }, (_, i) => mk(40 + i, 'object', `Thing ${i}`))])).toBeNull();
    const viewer = { id: 'w', name: 'W', state: 'api-linked', api: { read_only: true } } as unknown as WorldRegistryEntry;
    expect(whoElse(marit, null, 'narrative', people, viewer, none)).toBeNull();
  });
  it('six, then the rest; all of them where somebody further down is ticked', () => {
    const many = [marit, ...Array.from({ length: 8 }, (_, i) => mk(5 + i, 'character', `P${i}`))];
    const w = ask(many)!;
    expect(whoShown(w, {}, false).map(t => t.el.name)).toEqual(['P7', 'P6', 'P5', 'P4', 'P3', 'P2']);
    expect(whoShown(w, {}, true)).toHaveLength(8);
    expect(whoShown(w, { [ID(5)]: true }, false)).toHaveLength(8);
    expect(whoShown(w, { [ID(12)]: true, [ID(5)]: false }, false)).toHaveLength(6);
  });
});

describe('what a tick writes', () => {
  it('exactly who is ticked, in one field for a story and an Event', () => {
    expect(written(null, {})).toEqual([]);
    const touched = { [bram.id]: true, [ilse.id]: false, [joren.id]: true };
    expect(written(null, touched)).toEqual(['+Joren Oske characters', '+Bram Tolley characters']);
    expect(written(null, touched, 'event')).toEqual(written(null, touched));
    expect(whoChanges(ask(people, null, 'event'), touched).map(c => [c.view.key, c.view.onId, c.who])).toEqual([['involved', null, true], ['involved', null, true]]);
  });
  it('nothing for a tick on somebody who is not in the world any more', () => {
    expect(whoChanges(ask([marit, bram]), { [joren.id]: true })).toEqual([]);
    expect(whoChanges(null, { [joren.id]: true })).toEqual([]);
  });
});

describe('a picked story', () => {
  it('somebody else\'s, in a world one only contributes to, asks nothing: no tick there could be written', () => {
    const contributor = { id: 'w', name: 'W', state: 'api-linked', api: { member_role: 'contributor', membership: 'me' } } as unknown as WorldRegistryEntry;
    const asked = (by: string) => whoElse(marit, story({ created_by: by }), 'narrative', people, contributor, none);
    expect(asked('somebody')).toBeNull();
    expect(asked('me')).not.toBeNull();
  });
  it('starts with its own people ticked, and an untick takes one out', () => {
    const picked = story({ characters: [marit.id, bram.id] });
    expect(ask(people, picked)!.ticks.map(t => [t.el.name, whoTicked(t, {})])).toEqual([['Joren Oske', false], ['Ilse Marrow', false], ['Bram Tolley', true]]);
    expect(written(picked, {})).toEqual([]);
    expect(written(picked, { [bram.id]: false, [ilse.id]: true })).toEqual(['+Ilse Marrow characters', '-Bram Tolley characters']);
    expect(whoChanges(ask(people, picked), { [ilse.id]: true })[0].view.onId).toBe(picked.id);
  });
  it('whoever it has another word for is said, once, and not asked', () => {
    const w = ask(people, story({ protagonist: joren.id, narrator: bram.id, antagonist: [bram.id], characters: [bram.id, joren.id] }))!;
    expect(w.ticks.map(t => t.el.name)).toEqual(['Ilse Marrow']);
    expect(w.said.map(s => `${s.el.name} ${roleWords(s.role, 'narrative')}`)).toEqual(['Joren Oske takes the lead', 'Bram Tolley is the antagonist']);
  });
  it('one it names in a shape no tick takes away is said too', () => {
    expect(ask(people, story({ characters: [{ id: bram.id, name: 'Bram' }] }))!.said.map(s => `${s.el.name} ${roleWords(s.role, 'narrative')}`)).toEqual(['Bram Tolley plays a part']);
    const event = mk(21, 'event', 'The flood', { characters: bram.id });
    expect(ask(people, event, 'event')!.said.map(s => `${s.el.name} ${roleWords(s.role, 'event')}`)).toEqual(['Bram Tolley was involved']);
  });
});

describe('who was in it, for its box', () => {
  const was = (opener: Element, all: Element[] = people, entry = local) => whoWasIn(opener, marit.id, [...all, opener], entry, none)?.map(w => `${w.el.name}: ${w.role}`) ?? null;
  it('in the order it names them, then whoever it has a word for, each once and never the strand\'s Character', () => {
    expect(was(story({ protagonist: marit.id, narrator: joren.id, characters: [ilse.id, joren.id, marit.id, bram.id, ilse.id, 'gone'] })))
      .toEqual(['Ilse Marrow: in', 'Bram Tolley: in', 'Joren Oske: narrator']);
    expect(was(mk(21, 'event', 'The flood', { characters: [{ id: bram.id, name: 'Bram' }], narrator: joren.id }))).toEqual(['Bram Tolley: in']);
    expect(whoWasIn(story({ characters: [marit.id] }), null, [...people, story({})], local, none)!.map(w => w.el.name)).toEqual(['Marit Oske']);
  });
  it('nothing in a larger world, or in one nothing may be added to', () => {
    const picked = story({ characters: [bram.id] });
    expect(was(picked, [...people, ...Array.from({ length: 7 }, (_, i) => mk(40 + i, 'object', `Thing ${i}`))])).toEqual(['Bram Tolley: in']);
    expect(was(picked, [...people, ...Array.from({ length: 8 }, (_, i) => mk(40 + i, 'object', `Thing ${i}`))])).toBeNull();
    expect(was(picked, people, { id: 'w', name: 'W', state: 'api-linked', api: { read_only: true } } as unknown as WorldRegistryEntry)).toBeNull();
  });
});

describe('one written already', () => {
  const window_ = mk(30, 'narrative', 'The ticket window');
  const ferry = mk(31, 'event', 'The night of the ferry');
  const has = (all: Element[], strand: string[] = [], kept: (id: string) => boolean = none) => haveOne(strand, [marit, ...all], kept).map(e => e.name);
  it('a story or an Event outside the strand, the last touched first, two at most and then none', () => {
    expect(has([window_, ferry])).toEqual(['The night of the ferry', 'The ticket window']);
    expect(has([window_, ferry], [ferry.id])).toEqual(['The ticket window']);
    expect(has([window_, ferry, mk(32, 'narrative', 'The third')])).toEqual([]);
    expect(has([])).toEqual([]);
  });
  it('none without a name, hidden, held for review, kept here alone, a page, an entry or a Message, and none of them counts', () => {
    const not = [
      mk(40, 'narrative', '  '), mk(41, 'narrative', 'Hidden', { hidden: true }), mk(42, 'event', 'In doubt', { x_review_proposed: { by: 'm1' } }),
      mk(43, 'narrative', 'kept', {}), mk(44, 'narrative', 'A page', { subtype: 'page', atlas_page_blocks: [] }), mk(45, 'narrative', 'An entry', { subtype: 'knowledge' }),
      mk(46, 'narrative', 'Mail', { supertype: 'Message' }),
    ];
    for (const el of not) expect(has([window_, el], [], id => id === ID(43)), String(el.name)).toEqual(['The ticket window']);
    expect(has([window_, ...not], [], id => id === ID(43))).toEqual(['The ticket window']);
  });
  it('none in a larger world', () => {
    const things = (n: number) => Array.from({ length: n }, (_, i) => mk(50 + i, 'object', `Thing ${i}`));
    expect(has([window_, ...things(10)])).toEqual(['The ticket window']);
    expect(has([window_, ...things(11)])).toEqual([]);
  });
});
