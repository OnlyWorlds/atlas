/** What the card for a story or an Event offers a small world: who else may have been in it, in which order, what a tick writes and what a picked story starts with. */
import { describe, expect, it } from 'vitest';
import type { Element, WorldRegistryEntry } from '../../src/core/types';
import { haveOne, roleWords, ticksOn, touchLine, touchWho, whoChanges, whoElse, whoOn, whoShown, whoTicked, whoWasIn, type WhoAsk, type WhoTicks } from '../../src/core/opener-card';
import { tieViews, type OpenerKind } from '../../src/core/strand-ties';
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

const of = (a: Partial<WhoAsk>) => whoElse({ me: marit, picked: null, kind: 'narrative', all: people, entry: local, kept: none, ...a });
/** Touched ticks: `+` ticked where it stood empty, `-` taken away. */
const touch = (on: Element[], off: Element[] = []): WhoTicks => Object.fromEntries([...on.map(e => [e.id, { was: false, on: true }]), ...off.map(e => [e.id, { was: true, on: false }])]);
const ask = (all: Element[], picked: Element | null = null, kind: OpenerKind = 'narrative') => of({ picked, kind, all: picked ? [...all, picked] : all });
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
    expect(of({ kept: id => id === bram.id })!.ticks.map(t => t.el.name)).toEqual(['Joren Oske', 'Ilse Marrow']);
    expect(offered([marit, mk(5, 'character', undefined)])).toEqual([undefined]);
  });
  it('nobody to ask about: no Character yet, no other, a larger world, one nothing may be added to', () => {
    expect(of({ me: undefined })).toBeNull();
    expect(ask([marit, mk(5, 'location', 'Quay')])).toBeNull();
    expect(ask([...people, ...Array.from({ length: 8 }, (_, i) => mk(40 + i, 'object', `Thing ${i}`))])).not.toBeNull();
    expect(ask([...people, ...Array.from({ length: 9 }, (_, i) => mk(40 + i, 'object', `Thing ${i}`))])).toBeNull();
    const viewer = { id: 'w', name: 'W', state: 'api-linked', api: { read_only: true } } as unknown as WorldRegistryEntry;
    expect(of({ entry: viewer })).toBeNull();
  });
  it('once somebody was ticked it goes on asking, whatever the world has grown to', () => {
    const grown = [...people, ...Array.from({ length: 30 }, (_, i) => mk(40 + i, 'object', `Thing ${i}`))];
    expect(of({ all: grown })).toBeNull();
    expect(of({ all: grown, stays: true })!.ticks).toHaveLength(3);
  });
  it('six, and whoever is ticked or was touched, wherever they stand; or all', () => {
    const many = [marit, ...Array.from({ length: 8 }, (_, i) => mk(5 + i, 'character', `P${i}`))];
    const w = ask(many)!;
    const shown = (t: WhoTicks, all = false) => whoShown(w, t, all).map(x => x.el.name);
    expect(shown({})).toEqual(['P7', 'P6', 'P5', 'P4', 'P3', 'P2']);
    expect(shown({}, true)).toHaveLength(8);
    expect(shown({ [ID(5)]: { was: false, on: true } })).toEqual(['P7', 'P6', 'P5', 'P4', 'P3', 'P2', 'P0']);
    expect(shown({ [ID(5)]: { was: true, on: false } })).toContain('P0');
  });
});

describe('what a tick writes', () => {
  it('exactly who is ticked, in one field for a story and an Event', () => {
    expect(written(null, {})).toEqual([]);
    const touched = touch([bram, joren], [ilse]);
    expect(written(null, touched)).toEqual(['+Joren Oske characters', '+Bram Tolley characters']);
    expect(written(null, touched, 'event')).toEqual(written(null, touched));
    expect(whoChanges(ask(people, null, 'event'), touched).map(c => [c.view.key, c.view.onId, c.who])).toEqual([['involved', null, true], ['involved', null, true]]);
  });
  it('nothing for a tick on somebody who is not in the world any more', () => {
    expect(whoChanges(ask([marit, bram]), touch([joren]))).toEqual([]);
    expect(whoChanges(null, touch([joren]))).toEqual([]);
  });
});

describe('a picked story', () => {
  it('somebody else\'s, in a world one only contributes to, asks nothing: no tick there could be written', () => {
    const contributor = { id: 'w', name: 'W', state: 'api-linked', api: { member_role: 'contributor', membership: 'me' } } as unknown as WorldRegistryEntry;
    const asked = (by: string) => of({ picked: story({ created_by: by }), entry: contributor });
    expect(asked('somebody')).toBeNull();
    expect(asked('me')).not.toBeNull();
  });
  it('starts with its own people ticked, and an untick takes one out', () => {
    const picked = story({ characters: [marit.id, bram.id] });
    expect(ask(people, picked)!.ticks.map(t => [t.el.name, whoTicked(t, {})])).toEqual([['Joren Oske', false], ['Ilse Marrow', false], ['Bram Tolley', true]]);
    expect(written(picked, {})).toEqual([]);
    expect(written(picked, touch([ilse], [bram]))).toEqual(['+Ilse Marrow characters', '-Bram Tolley characters']);
    expect(whoChanges(ask(people, picked), touch([ilse]))[0].view.onId).toBe(picked.id);
  });
  it('whoever it has another word for is said, once, and not asked', () => {
    const w = ask(people, story({ protagonist: joren.id, narrator: bram.id, antagonist: [bram.id], characters: [bram.id, joren.id] }))!;
    expect(w.ticks.map(t => t.el.name)).toEqual(['Ilse Marrow']);
    expect(w.said.map(s => `${s.el.name} ${roleWords(s.roles, 'narrative')}`)).toEqual(['Joren Oske takes the lead', 'Bram Tolley is the antagonist and the narrator']);
  });
  it('one it names in a shape no tick takes away is said too', () => {
    expect(ask(people, story({ characters: [{ id: bram.id, name: 'Bram' }] }))!.said.map(s => `${s.el.name} ${roleWords(s.roles, 'narrative')}`)).toEqual(['Bram Tolley plays a part']);
    // Named twice, once in each shape: a tick would take one of them away and leave the other.
    expect(ask(people, story({ characters: [bram.id, { id: bram.id }] }))!.said.map(s => s.el.name)).toEqual(['Bram Tolley']);
    const event = mk(21, 'event', 'The flood', { characters: bram.id });
    expect(ask(people, event, 'event')!.said.map(s => `${s.el.name} ${roleWords(s.roles, 'event')}`)).toEqual(['Bram Tolley was involved']);
  });
});

describe('a tick is a change only where it was left other than it was shown', () => {
  it('ticked and unticked again, the row follows the world: a colleague\'s change stands', () => {
    const once = touchWho(ilse.id, false, false, {}, {});
    const twice = touchWho(ilse.id, true, false, once.ticks, once.who);
    const since = story({ characters: [bram.id, ilse.id] });
    expect(written(story({ characters: [bram.id] }), once.who)).toEqual(['+Ilse Marrow characters']);
    expect(whoTicked(ask(people, since)!.ticks.find(t => t.el === ilse)!, twice.who)).toBe(true);
    expect(written(since, twice.who)).toEqual([]);
    // Taken out of what the world shows now, it is a change again.
    expect(written(since, touchWho(ilse.id, true, true, twice.ticks, twice.who).who)).toEqual(['-Ilse Marrow characters']);
  });
  it('the other way round, one taken out and put back is not put back over somebody who took them out since', () => {
    const out = touchWho(bram.id, true, true, {}, {});
    const back = touchWho(bram.id, false, true, out.ticks, out.who);
    expect(written(story({ characters: [] }), back.who)).toEqual([]);
  });
});

describe('a lead whose place the strand\'s Character takes', () => {
  const led = (extra: Record<string, unknown> = {}) => story({ protagonist: bram.id, ...extra });
  const taken = (picked: Element) => of({ picked, all: [...people, picked], leadGoes: true })!;
  it('has a tick, ticked: in it still, unless it is taken away', () => {
    const w = taken(led());
    const row = w.ticks.find(t => t.el === bram)!;
    expect([row.leads, whoTicked(row, {}), w.said]).toEqual([true, true, []]);
    expect(whoChanges(w, {}).map(c => [c.view.toId, c.set])).toEqual([[bram.id, true]]);
    expect(whoChanges(w, touch([], [bram])).map(c => c.set)).toEqual([false]);
  });
  it('writes nothing where the list names them already, and has no tick where the story has another word for them', () => {
    expect(whoChanges(taken(led({ characters: [bram.id] })), {})).toEqual([]);
    expect(taken(led({ narrator: bram.id })).said.map(s => s.roles)).toEqual([['narrator']]);
  });
});

describe('a tick belongs to a person, whoever is the strand\'s Character now', () => {
  const lines = (me: Element, kind: OpenerKind = 'narrative') => tieViews('opener', { opener: null, character: me.id }, kind, new Map(people.map(e => [e.id, e])));
  it('one ticked among the others keeps it on their own line: in it, not the lead', () => {
    const t = touchWho(bram.id, false, false, {}, {});
    expect(ticksOn(lines(bram), 'opener', t.ticks, t.who)).toEqual({ lead: false, part: true });
    expect(ticksOn(lines(bram, 'event'), 'opener', t.ticks, t.who)).toEqual({ involved: true });
    expect(ticksOn(lines(ilse), 'opener', t.ticks, t.who)).toEqual({});
  });
  it('the strand\'s Character ticked as in it is ticked among the others once another has their place; a lead left as it was guessed is not', () => {
    const [lead, part] = lines(marit);
    const t = touchLine(part, true, lines(marit), 'opener', {}, {});
    expect(ticksOn(lines(bram), 'opener', t.ticks, t.who)).toEqual({});
    expect(whoOn(t.ticks, t.who)).toEqual({ [marit.id]: { was: false, on: true } });
    expect(whoOn(touchLine(lead, false, lines(marit), 'opener', {}, {}).ticks, {})).toEqual({});
  });
  it('ticked as in it and taken away again on their own line, in a story and in an Event, they are in it no more', () => {
    for (const kind of ['narrative', 'event'] as const) {
      const line = lines(marit, kind).find(v => v.field === 'characters')!;
      const on = touchLine(line, true, lines(marit, kind), 'opener', {}, {});
      expect(ticksOn(lines(marit, kind), 'opener', on.ticks, on.who)).toEqual({ [line.key]: true });
      const off = touchLine(line, false, lines(marit, kind), 'opener', on.ticks, on.who);
      expect(whoOn(off.ticks, off.who)[marit.id].on).toBe(false);
    }
  });
  it('and what is touched last is what is known of them', () => {
    const [, part] = lines(marit);
    const a = touchLine(part, true, lines(marit), 'opener', {}, {});
    const b = touchWho(marit.id, true, false, a.ticks, a.who);
    expect(whoOn(b.ticks, b.who)[marit.id]).toEqual({ was: false, on: false });
    // Ticked once more it is a tick again.
    expect(whoOn({}, touchWho(marit.id, false, false, b.ticks, b.who).who)[marit.id]).toEqual({ was: false, on: true });
    const c = touchWho(bram.id, false, false, {}, {});
    const [bramLead] = lines(bram);
    expect(ticksOn(lines(bram), 'opener', ...Object.values(touchLine(bramLead, true, lines(bram), 'opener', c.ticks, c.who)) as [never, never])).toEqual({ lead: true, part: true });
  });
});

describe('who was in it, for its box', () => {
  const was = (opener: Element, all: Element[] = people, entry = local) => whoWasIn(opener, marit.id, [...all, opener], entry, none)?.map(w => `${w.el.name}: ${w.roles.join() || 'in'}`) ?? null;
  it('in the order it names them, then whoever it has a word for, each once and never the strand\'s Character', () => {
    expect(was(story({ protagonist: marit.id, narrator: joren.id, antagonist: joren.id, characters: [ilse.id, joren.id, marit.id, bram.id, ilse.id, 'gone'] })))
      .toEqual(['Ilse Marrow: in', 'Bram Tolley: in', 'Joren Oske: antagonist,narrator']);
    expect(was(story({ protagonist: [marit.id, ilse.id] }))).toEqual(['Ilse Marrow: protagonist']);
    expect(was(mk(21, 'event', 'The flood', { characters: [{ id: bram.id, name: 'Bram' }], narrator: joren.id }))).toEqual(['Bram Tolley: in']);
    expect(whoWasIn(story({ characters: [marit.id] }), null, [...people, story({})], local, none)!.map(w => w.el.name)).toEqual(['Marit Oske']);
  });
  it('nobody who is held for review', () => {
    expect(was(story({ characters: [bram.id, ID(9)] }), [...people, mk(9, 'character', 'In doubt', { x_review_proposed: { by: 'm1' } })])).toEqual(['Bram Tolley: in']);
  });
  it('nothing in a larger world, but for one whose card asked; nothing where nothing may be added', () => {
    const picked = story({ characters: [bram.id] });
    expect(was(picked, [...people, ...Array.from({ length: 7 }, (_, i) => mk(40 + i, 'object', `Thing ${i}`))])).toEqual(['Bram Tolley: in']);
    expect(was(picked, [...people, ...Array.from({ length: 8 }, (_, i) => mk(40 + i, 'object', `Thing ${i}`))])).toBeNull();
    expect(whoWasIn(picked, marit.id, [...people, picked, ...Array.from({ length: 30 }, (_, i) => mk(40 + i, 'object', `Thing ${i}`))], local, none, true)).toHaveLength(1);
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
  it('nor what a game recorded, or the story told of it', () => {
    const battle = mk(47, 'event', 'A battle', { x_record: { tool: 'tangle', played_at: '2026-11-01T12:00:00Z' } });
    expect(has([window_, battle, mk(48, 'narrative', 'The battle told', { events: [battle.id] })])).toEqual(['The ticket window']);
  });
  it('none in a larger world', () => {
    const things = (n: number) => Array.from({ length: n }, (_, i) => mk(50 + i, 'object', `Thing ${i}`));
    expect(has([window_, ...things(10)])).toEqual(['The ticket window']);
    expect(has([window_, ...things(11)])).toEqual([]);
  });
});
