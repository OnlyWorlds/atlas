/**
 * A strand of three's pure rules (`src/core/strand-ties.ts`, Atlas 1.144.0). The tables of what is asked,
 * of which lines a card shows and of which are ticked are written out by hand here, never computed.
 */
import { describe, it, expect } from 'vitest';
import type { Element, WorldMeta } from '../../src/core/types';
import {
  EMPTY_STRAND, isThree, memberIds, openerOf, strandBegun, strandForm, strandView, unreadMark, type OwStrand,
} from '../../src/core/strand';
import { askedSlot, fiveAsks, strandWhole } from '../../src/core/strand-journey';
import { remapStrandMark } from '../../src/core/strand-mark';
import { inText } from '../../src/core/bidi';
import {
  askedThree, drawnForm, extraMembers, fiveToThreeWords, firstThreeOf, firstThreeWords, isTicked, markOfThree, markPromises, markUnseen,
  otherWords, replacesWords, tieChanges, tieLine, tieQuestion, tieViews, tieWords, threeQuestion, topOf, UNREAD_WORDS, THREE_SLOTS,
  type OpenerKind, type ThreeIds, type ThreeSlot, type TieKey,
} from '../../src/core/strand-ties';

const el = (type: string, id: string, extra: Record<string, unknown> = {}) => ({ id, type, name: id, ...extra }) as unknown as Element;
const index = (...els: Element[]) => new Map(els.map(e => [e.id, e]));
const view = (mark: unknown, ...els: Element[]) => strandView({ id: 'w', name: 'W', x_strand: mark } as unknown as WorldMeta, els);

const S = el('narrative', 'S', { name: 'The salt winter' });
const E = el('event', 'E', { name: 'The Founding' });
const C = el('character', 'C', { name: 'Mara' });
const L = el('location', 'L', { name: 'Grey Harbour' });
const O = el('location', 'O', { name: 'Old Quay' });

describe('the form of a mark', () => {
  it('a member `character`, null included, tells a three; without it a five; anything else none', () => {
    expect(strandForm({ narrative: 'S', character: null, location: null })).toBe('three');
    expect(strandForm({ event: 'E', character: null, location: null })).toBe('three');
    expect(strandForm({ character: 'C' })).toBe('three');
    expect(strandForm({ narrative: 'S', event: null, location: null })).toBe('five');
    expect(strandForm({ narrative: 'S' })).toBe('five');
    for (const no of [undefined, null, 'S', 7, [], ['S'], {}, { event: 'E' }, { narrative: '' }, { narrative: 'S', event: 7 }, { character: null }, { character: 7, narrative: 'S' }, { character: '', location: 'L' }]) {
      expect(strandForm(no)).toBe('none');
    }
  });

  it('a value that is neither is unread and is said; nothing stored is not', () => {
    expect(unreadMark(undefined)).toBe(false);
    expect(unreadMark(null)).toBe(false);
    for (const odd of ['S', 7, ['S'], { event: 'E' }, { character: 7 }]) {
      expect(unreadMark(odd)).toBe(true);
      expect(markPromises(odd, EMPTY_STRAND, 'opener', { name: 'X' }, index())).toEqual([UNREAD_WORDS]);
    }
    expect(UNREAD_WORDS).toBe("Atlas can't read how this world began. Yours takes its place.");
  });

  it('a five whose story is not here draws the empty three, and its mark is said before it goes', () => {
    const mark = { narrative: 'gone', event: null, location: null };
    const s = view(mark, C);
    expect(drawnForm(mark, s)).toBe('three');
    expect(markUnseen(mark, s)).toBe(true);
    const here = { narrative: 'S', event: null, location: null };
    expect(drawnForm(here, view(here, S))).toBe('five');
    expect(markUnseen(here, view(here, S))).toBe(false);
  });

  it('begun with any of them is a strand; the opener is the story or, in a three, the Event', () => {
    const c = view({ character: 'C', location: null }, C);
    expect(strandBegun(c)).toBe(true);
    expect(openerOf(c)).toBeNull();
    expect(strandBegun(EMPTY_STRAND)).toBe(false);
    expect(openerOf(view({ event: 'E', character: null }, E))?.id).toBe('E');
    expect(isThree(view({ narrative: 'S' }, S))).toBe(false);
  });

  it('a re-key and an import carry the Character; a five gains no member', () => {
    const map = new Map([['C', 'C2'], ['S', 'S2']]);
    expect(remapStrandMark({ narrative: 'S', character: 'C', location: null }, map)).toEqual({ value: { narrative: 'S2', character: 'C2', location: null }, changed: true });
    expect(remapStrandMark({ narrative: 'S', event: null, location: null }, map).value).toEqual({ narrative: 'S2', event: null, location: null });
    expect(memberIds({ event: 'E', character: 'C', location: 'L' })).toEqual({ narrative: undefined, event: 'E', character: 'C', location: 'L' });
  });
});

describe('what a three asks, for every filled subset', () => {
  const three = (n: { o?: boolean; c?: boolean; l?: boolean }): OwStrand =>
    view({ ...(n.o ? { narrative: 'S' } : {}), character: n.c ? 'C' : null, location: n.l ? 'L' : null }, S, C, L);
  const TABLE: Array<[string, { o?: boolean; c?: boolean; l?: boolean }, ThreeSlot | null, ThreeSlot | null]> = [
    ['the opener', { o: true }, 'character', 'opener'],
    ['a Character', { c: true }, 'opener', 'character'],
    ['a Location', { l: true }, 'character', 'location'],
    ['the opener and a Character', { o: true, c: true }, 'location', 'opener'],
    ['the opener and a Location', { o: true, l: true }, 'character', 'opener'],
    ['a Character and a Location', { c: true, l: true }, 'opener', 'character'],
    ['all three', { o: true, c: true, l: true }, null, 'opener'],
  ];
  for (const [name, filled, asked, top] of TABLE) {
    it(name, () => {
      expect(askedThree(three(filled), () => false)).toBe(asked);
      expect(topOf(three(filled))).toBe(top);
      expect(strandWhole(three(filled))).toBe(name === 'all three');
    });
  }

  it('nothing there: the start chosen, whatever was skipped, and none while none is; begun with an Event, the next one', () => {
    expect(askedThree(EMPTY_STRAND, () => false)).toBeNull();
    expect(askedThree(EMPTY_STRAND, () => true)).toBeNull();
    expect(askedThree(EMPTY_STRAND, () => true, 'character')).toBe('character');
    expect(askedThree(view({ event: 'E', character: null }, E), () => false)).toBe('character');
  });

  it('a skipped one is passed over; one asked for is asked out of order while it is empty', () => {
    expect(askedThree(three({ o: true }), s => s === 'character')).toBe('location');
    expect(askedThree(three({ l: true }), s => s === 'character')).toBe('opener');
    expect(askedThree(three({ o: true }), s => s !== 'opener')).toBeNull();
    expect(askedThree(three({ o: true }), () => false, 'location')).toBe('location');
    expect(askedThree(three({ o: true, l: true }), () => false, 'location')).toBe('character');
  });
});

describe('what a five still asks: a Character, then one Location; never an Event, never a second Location', () => {
  const f = (p: { e?: boolean; l?: boolean; c?: boolean; n?: boolean }): OwStrand => ({
    ...EMPTY_STRAND,
    narrative: { id: 'S', type: 'narrative', name: 'S' },
    event: p.e ? { id: 'E', type: 'event', name: 'E' } : null,
    location: p.l ? { id: 'L', type: 'location', name: 'L' } : null,
    character: p.c ? { id: 'C', type: 'character', name: 'C' } : null,
    now: p.n ? { id: 'O', type: 'location', name: 'O' } : null,
  });
  // Every subset a five can read: `location` only with an Event, `now` only with a Character.
  const TABLE: Array<[string, Parameters<typeof f>[0], string[], boolean]> = [
    ['the story', {}, ['character', 'now'], false],
    ['the story, its Event', { e: true }, ['character', 'location'], false],
    ['the story, its Event and where it happened', { e: true, l: true }, ['character'], false],
    ['the story and its Character', { c: true }, ['now'], false],
    ['the story, its Character and where they are now', { c: true, n: true }, [], true],
    ['the story, its Event and its Character', { e: true, c: true }, ['location'], false],
    ['all but where they are now', { e: true, l: true, c: true }, [], true],
    ['all but where it happened', { e: true, c: true, n: true }, [], true],
    ['all five', { e: true, l: true, c: true, n: true }, [], true],
  ];
  for (const [name, filled, asks, whole] of TABLE) {
    it(name, () => {
      expect(fiveAsks(f(filled))).toEqual(asks);
      expect(strandWhole(f(filled))).toBe(whole);
      expect(askedSlot(f(filled), () => true, () => false)).toBe(asks[0] ?? null);
    });
  }
  it('the frame and an Add press cannot ask for what it no longer asks', () => {
    expect(askedSlot(f({ c: true }), () => true, () => false, 'event')).toBe('now');
    expect(askedSlot(f({ e: true, l: true, c: true }), () => true, () => false, 'now')).toBeNull();
    expect(askedSlot(f({ e: true }), () => true, () => false, 'location')).toBe('location');
  });
});

describe('the questions', () => {
  const s = (mark: unknown) => view(mark, S, E, C, L);
  it('each start and what follows it', () => {
    const ask = (slot: ThreeSlot, mark: unknown): string => threeQuestion(slot, mark ? s(mark) : EMPTY_STRAND, mark ? topOf(s(mark)) : null);
    expect(THREE_SLOTS.map(x => ask(x, null))).toEqual([
      'What happened?', 'Name someone in your world: a Character.', 'Define a physical space in your world: a Location.',
    ]);
    expect(ask('character', { narrative: 'S', character: null })).toBe('Create a Character who was involved.');
    expect(ask('location', { event: 'E', character: null })).toBe('Create a Location.');
    expect(ask('opener', { character: 'C' })).toBe('Create a story, or something that happened with Mara.');
    expect(ask('location', { character: 'C' })).toBe('Create a Location for Mara.');
    expect(ask('opener', { character: null, location: 'L' })).toBe('Create a story, or something that happened at Grey Harbour.');
    expect(ask('character', { character: null, location: 'L' })).toBe('Create a Character at Grey Harbour.');
  });
});

describe('how they belong: the lines, and which are ticked to begin with', () => {
  const lines = (slot: ThreeSlot, ids: ThreeIds, kind: OpenerKind, ...els: Element[]) => {
    const v = tieViews(slot, ids, kind, index(...els));
    return { shown: v.map(x => x.key), ticked: v.filter(x => x.start).map(x => x.key) };
  };
  type Row = [string, ThreeSlot, ThreeIds, OpenerKind, Element[], TieKey[], TieKey[]];
  const TABLE: Row[] = [
    ['a Character for a story without a lead', 'character', { opener: 'S', character: null }, 'narrative', [S], ['lead', 'part'], ['lead']],
    ['a Character for a story that has one', 'character', { opener: 'S', character: null }, 'narrative', [el('narrative', 'S', { protagonist: 'X' })], ['lead', 'part'], ['part']],
    ['a Character for an Event', 'character', { opener: 'E', character: null }, 'event', [E], ['involved'], ['involved']],
    ['a Location after a story and a Character', 'location', { opener: 'S', character: 'C', location: null }, 'narrative', [S, C], ['here', 'born', 'founded', 'placed'], ['here', 'placed']],
    ['a Location after an Event and a Character who is somewhere', 'location', { opener: 'E', character: 'C', location: null }, 'event', [E, el('character', 'C', { location: 'O' }), O], ['here', 'born', 'founded', 'placed'], ['placed']],
    ['a story after a Character and a Location', 'opener', { opener: null, character: 'C', location: 'L' }, 'narrative', [C, L], ['lead', 'part', 'placed'], ['lead', 'placed']],
    ['an Event after a Character and a Location', 'opener', { opener: null, character: 'C', location: 'L' }, 'event', [C, L], ['involved', 'placed'], ['involved', 'placed']],
    ['a Character after a Location', 'character', { character: null, location: 'L' }, 'narrative', [L], ['here', 'born', 'founded'], ['here']],
    ['a Location alone after a story', 'location', { opener: 'S', location: null }, 'narrative', [S], ['placed'], ['placed']],
    // What is true already is ticked, and a pair that has a tie gets no other by itself.
    ['a picked Character the story lists', 'character', { opener: 'S', character: 'C' }, 'narrative', [el('narrative', 'S', { characters: ['C'] }), C], ['lead', 'part'], ['part']],
    ['a picked Character who is the lead', 'character', { opener: 'S', character: 'C' }, 'narrative', [el('narrative', 'S', { protagonist: 'C' }), C], ['lead', 'part'], ['lead']],
    ['a picked Character who is the antagonist', 'character', { opener: 'S', character: 'C' }, 'narrative', [el('narrative', 'S', { antagonist: 'C' }), C], ['lead', 'part'], []],
    ['a picked Location somebody was born in', 'location', { character: 'C', location: 'L' }, 'narrative', [el('character', 'C', { birthplace: 'L' }), L], ['here', 'born', 'founded'], ['born']],
    ['a picked Location they founded', 'location', { character: 'C', location: 'L' }, 'narrative', [C, el('location', 'L', { founders: ['C'] })], ['here', 'born', 'founded'], ['founded']],
  ];
  for (const [name, slot, ids, kind, els, shown, ticked] of TABLE) {
    it(name, () => expect(lines(slot, ids, kind, ...els)).toEqual({ shown, ticked }));
  }

  it('a touched tick stands over the default, both ways, and only what differs from the world is written', () => {
    const v = tieViews('location', { opener: 'S', character: 'C', location: null }, 'narrative', index(S, C));
    expect(v.filter(x => isTicked(x, { here: false, born: true })).map(x => x.key)).toEqual(['born', 'placed']);
    expect(tieChanges(v, { here: false, born: true }).map(x => [x.view.key, x.set])).toEqual([['born', true], ['placed', true]]);
    const held = tieViews('character', { opener: 'S', character: 'C' }, 'narrative', index(el('narrative', 'S', { characters: ['C'] }), C));
    expect(tieChanges(held, {})).toEqual([]);
    expect(tieChanges(held, { part: false }).map(x => [x.view.key, x.set])).toEqual([['part', false]]);
  });

  it('a list in a single link and a bare string in a list link tie nothing', () => {
    const v = tieViews('location', { opener: 'S', character: 'C', location: 'L' }, 'narrative', index(el('narrative', 'S', { locations: 'L' }), el('character', 'C', { location: ['L'] }), L));
    expect(v.filter(x => x.now)).toEqual([]);
  });

  it('the words before a name is typed, and with it', () => {
    const none = {};
    expect((['lead', 'part', 'involved', 'here', 'born', 'founded', 'placed'] as TieKey[]).map(k => tieLine(k, none))).toEqual([
      'They take the lead.', 'They play a part.', 'They were involved.', 'They are here now.', 'They were born here.', 'They founded this Location.', 'It takes place here.',
    ]);
    const n = { character: { start: 'Mara', mid: 'Mara' }, location: { start: 'Grey Harbour', mid: 'Grey Harbour' }, opener: { start: 'The salt winter', mid: 'The salt winter' } };
    expect((['lead', 'part', 'involved', 'here', 'born', 'founded', 'placed'] as TieKey[]).map(k => tieLine(k, n))).toEqual([
      'Mara takes the lead.', 'Mara plays a part.', 'Mara was involved.', 'Mara is here now.', 'Mara was born here.', 'Mara founded Grey Harbour.', 'The salt winter takes place here.',
    ]);
    expect(tieQuestion('do', n)).toBe('What does Mara do in it?');
    expect(tieQuestion('do', none)).toBe('What do they do in it?');
    expect(tieQuestion('belong', n)).toBe('How does Grey Harbour belong? Tick all that fit.');
    expect(tieQuestion('belong', none)).toBe('How does this Location belong? Tick all that fit.');
    // On the Character's own card the question is about them, never about the Location that was there first.
    expect([tieQuestion('belong', n, 'character'), tieQuestion('belong', none, 'character')]).toEqual(['How does Mara belong? Tick all that fit.', 'How do they belong? Tick all that fit.']);
    expect(tieWords('here', 'location', n)).toBe('Mara is here now');
    expect(tieWords('here', 'character', n)).toBe('is in Grey Harbour now');
    expect(tieWords('lead', 'character', n)).toBe('takes the lead');
    expect(tieWords('lead', 'opener', n)).toBe('Mara takes the lead');
    // Read from a list that holds whatever Location matters to it: no claim that it happened there.
    expect(tieWords('placed', 'opener', n)).toBe('involves Grey Harbour');
    expect(tieWords('placed', 'location', n)).toBe('The salt winter involves it');
  });

  it('a single link that holds something else says what it replaces, one that names nothing here too', () => {
    const n = { character: { start: 'Mara', mid: 'Mara' }, location: { start: 'Grey Harbour', mid: 'Grey Harbour' }, opener: { start: 'The salt winter', mid: 'the salt winter' } };
    const at = (extra: Record<string, unknown>) => {
      const by = index(el('character', 'C', extra), O, L, S);
      return tieViews('location', { character: 'C', location: 'L' }, 'narrative', by).map(v => replacesWords(v, n, by));
    };
    expect(at({ location: 'O', birthplace: 'O' })).toEqual([
      'Mara is in Old Quay now. Grey Harbour takes its place.', 'Mara was born in Old Quay. Grey Harbour takes its place.', null,
    ]);
    // A link another tool wrote as {id, name}, or as a list of one, is read for its words; one that names the
    // same Location already takes nobody's place.
    expect(at({ location: { id: 'O', name: 'Old Quay' } })[0]).toBe('Mara is in Old Quay now. Grey Harbour takes its place.');
    expect(at({ birthplace: ['O'] })[1]).toBe('Mara was born in Old Quay. Grey Harbour takes its place.');
    expect(at({ location: { id: 'L', name: 'Grey Harbour' } })[0]).toBeNull();
    expect(at({ location: { name: 'Old Quay' } })[0]).toBe("Where Mara is now is written in a way Atlas can't read. Grey Harbour takes its place.");
    // Two in a single link: naming the first alone would lose the second unsaid.
    for (const two of [['O', 'L'], ['L', 'O']]) expect(at({ location: two })[0]).toBe("Where Mara is now is written in a way Atlas can't read. Grey Harbour takes its place.");
    expect(at({ birthplace: 7 })[1]).toBe("Where Mara was born is written in a way Atlas can't read. Grey Harbour takes its place.");
    expect(at({ location: 'nobody' })[0]).toBe("Mara is somewhere Atlas can't find here. Grey Harbour takes its place.");
    const by = index(el('narrative', 'S', { protagonist: 'D' }), el('character', 'D', { name: 'Odile' }), C);
    const lead = tieViews('character', { opener: 'S', character: 'C' }, 'narrative', by)[0];
    expect(replacesWords(lead, n, by)).toBe('Odile takes the lead in the salt winter now. Mara takes their place.');
    const leadOf = (protagonist: unknown) => {
      const b = index(el('narrative', 'S', { protagonist }), C);
      return replacesWords(tieViews('character', { opener: 'S', character: 'C' }, 'narrative', b)[0], n, b);
    };
    expect(leadOf('nobody')).toBe("Somebody Atlas can't find here takes the lead in the salt winter now. Mara takes their place.");
    expect(leadOf({ x: 1 })).toBe("Who takes the lead in the salt winter is written in a way Atlas can't read. Mara takes their place.");
  });

  it('the antagonist and the narrator are words', () => {
    expect(otherWords({ opener: 'S', character: 'C' }, index(el('narrative', 'S', { antagonist: 'C', narrator: 'C' })))).toEqual(['antagonist', 'narrator']);
    expect(otherWords({ opener: 'S', character: null }, index(S))).toEqual([]);
  });
});

describe('the mark', () => {
  it('after each start, and as the rest come', () => {
    expect(markOfThree(undefined, { opener: { type: 'narrative', id: 'S' } })).toEqual({ narrative: 'S', character: null, location: null });
    expect(markOfThree(undefined, { opener: { type: 'event', id: 'E' } })).toEqual({ event: 'E', character: null, location: null });
    expect(markOfThree(undefined, { character: 'C' })).toEqual({ character: 'C', location: null });
    expect(markOfThree(undefined, { location: 'L' })).toEqual({ character: null, location: 'L' });
    expect(markOfThree({ character: 'C', location: null }, { opener: { type: 'event', id: 'E' } })).toEqual({ event: 'E', character: 'C', location: null });
    expect(markOfThree({ narrative: 'S', character: 'C', location: 'L' }, { character: 'D' })).toEqual({ narrative: 'S', character: 'D', location: 'L' });
  });

  it('never both openers; a member no form has is carried; a five or an odd value starts new', () => {
    expect(markOfThree({ narrative: 'S', character: null, location: 'L' }, { opener: { type: 'event', id: 'E' } })).toEqual({ event: 'E', character: null, location: 'L' });
    expect(markOfThree({ narrative: 'S', event: 'E', character: null }, { character: 'C' })).toEqual({ narrative: 'S', character: 'C', location: null });
    expect(markOfThree({ character: 'C', note: 'kept' }, { location: 'L' })).toEqual({ character: 'C', location: 'L', note: 'kept' });
    expect(markOfThree('S', { location: 'L' })).toEqual({ character: null, location: 'L' });
    expect(extraMembers({ narrative: 'S', event: 'E', location: null, note: 'kept' })).toEqual({ note: 'kept' });
    expect(extraMembers({ hero: 'x' })).toEqual({});
  });

  it('a five whose story is gone is said to be that, and names what leaves; only what no one can read is called unreadable', () => {
    const five = { narrative: 'gone', event: 'E', location: 'L' };
    const next = { name: 'The thaw' };
    const at = (whole: boolean, id?: string, ...els: Element[]): string[] => markPromises(five, view(five, ...els), 'opener', { ...next, id }, index(...els), false, whole);
    expect(at(true, undefined, E, L)).toEqual(["The story it began with is gone.", 'Your world will no longer begin with The Founding and Grey Harbour. Both stay in it.']);
    expect(at(false, undefined, E, L)).toEqual(["Atlas can't find the story it began with here.", 'Your world will no longer begin with The Founding and Grey Harbour. Both stay in it.']);
    // The one that is picked stays in it, and one that was deleted too is not spoken of.
    expect(at(true, 'E', E, L)).toEqual(["The story it began with is gone.", 'Your world will no longer begin with Grey Harbour. Grey Harbour stays in it.']);
    expect(at(true, undefined, E)).toEqual(["The story it began with is gone.", 'Your world will no longer begin with The Founding. The Founding stays in it.']);
    expect(at(true)).toEqual(["The story it began with is gone."]);
    expect(markPromises({ hero: 'x' }, EMPTY_STRAND, 'opener', next, index(E, L), false, true)).toEqual([UNREAD_WORDS]);
  });

  it('says whom a new element takes the place of, one the mark names and does not show, and a second opener', () => {
    const next = { name: 'Odile' };
    const full = { narrative: 'S', character: 'C', location: 'L' };
    expect(markPromises(full, view(full, S, C, L), 'character', next, index(S, C, L))).toEqual(["Your world will begin with Odile in place of Mara."]);
    const gone = { narrative: 'S', character: 'nobody', location: null };
    expect(markPromises(gone, view(gone, S), 'character', next, index(S))).toEqual(["Your world will begin with Odile in place of one Atlas can't find here."]);
    // Where the whole world is here it was deleted, by the person themselves: a new one is made without a word.
    expect(markPromises(gone, view(gone, S), 'character', next, index(S), false, true)).toEqual([]);
    expect(markPromises(full, view(full, S, C, L), 'character', next, index(S, C, L), false, true)).toEqual(["Your world will begin with Odile in place of Mara."]);
    const both = { narrative: 'S', event: 'E', character: null };
    expect(markPromises(both, view(both, S, E), 'character', next, index(S, E))).toEqual(["Your world will no longer begin with The Founding: it's a story or an Event, not both."]);
    expect(markPromises(undefined, EMPTY_STRAND, 'character', next, index())).toEqual([]);
    // The second opener itself made the opener stays: the story goes, and that is the one line.
    expect(markPromises(both, view(both, S, E), 'opener', { name: 'The Founding', id: 'E' }, index(S, E))).toEqual(["Your world will begin with The Founding in place of The salt winter."]);
    expect(markPromises(both, view(both, S, E), 'opener', { name: 'The thaw', id: 'T' }, index(S, E))).toEqual([
      "Your world will begin with The thaw in place of The salt winter.", "Your world will no longer begin with The Founding: it's a story or an Event, not both.",
    ]);
  });
});

describe('from five to three', () => {
  const five = { narrative: 'S', event: 'E', location: 'L' };
  const story = el('narrative', 'S', { name: 'The salt winter', events: ['E'], protagonist: 'C' });
  const founding = el('event', 'E', { name: 'The Founding', locations: ['L'] });
  it('keeps the Character and where it happened, else where they are now, and says who leaves', () => {
    const world = [story, founding, el('character', 'C', { name: 'Mara', location: 'O' }), L, O];
    expect(fiveToThreeWords(view(five, ...world), five, 'new', index(...world))).toEqual([
      'Your world still begins with Mara and Grey Harbour.', 'Your world will no longer begin with The Founding and Old Quay. Both stay in it.',
    ]);
    const bare = { narrative: 'S', event: null, location: null };
    expect(fiveToThreeWords(view(bare, ...world), bare, 'new', index(...world))).toEqual(['Your world still begins with Mara and Old Quay.']);
    // Its own Event made the opener stays in the strand.
    expect(fiveToThreeWords(view(five, ...world), five, 'E', index(...world))[1]).toBe('Your world will no longer begin with Old Quay. Old Quay stays in it.');
  });
  it('a name keeps the case the world wrote it in, at the start of the line too; only an unnamed one takes a capital', () => {
    const world = (name: string) => [story, el('event', 'E', { name }), el('character', 'C', { name: 'Mara' })];
    const said = (name: string) => fiveToThreeWords(view({ narrative: 'S', event: 'E' }, ...world(name)), { narrative: 'S', event: 'E' }, 'new', index(...world(name)))[1];
    expect(said('van Eyck at the bridge')).toBe('Your world will no longer begin with van Eyck at the bridge. van Eyck at the bridge stays in it.');
    expect(said(' ')).toBe('Your world will no longer begin with the unnamed event. The unnamed event stays in it.');
  });
  it('an Event the mark names and the story lists no more is said too, and one this copy does not hold', () => {
    const world = [el('narrative', 'S', { name: 'S' }), founding, L];
    expect(fiveToThreeWords(view(five, ...world), five, 'new', index(...world))).toEqual(['Your world will no longer begin with The Founding and Grey Harbour. Both stay in it.']);
    expect(fiveToThreeWords(view(five, world[0]), five, 'new', index(world[0]))).toEqual(["How it began also names something Atlas can't find here, and lets go of it."]);
    expect(fiveToThreeWords(view({ narrative: 'S' }, S), { narrative: 'S' }, 'new', index(S))).toEqual([]);
  });
});

describe('a small world with no mark', () => {
  const none = () => false;
  it('is offered what it holds, up to one of each', () => {
    expect(firstThreeWords(firstThreeOf([S, C], none)!)).toEqual({ line: 'Your world already has The salt winter and Mara.', press: 'Make them your first' });
    expect(firstThreeWords(firstThreeOf([E, C, L], none)!).line).toBe('Your world already has The Founding, Mara and Grey Harbour.');
    expect(firstThreeWords(firstThreeOf([L], none)!)).toEqual({ line: 'Your world already has Grey Harbour.', press: 'Make it your first' });
  });
  it('a knowledge entry, a page and what a game recorded are neither offered nor counted', () => {
    const entry = el('narrative', 'K', { subtype: 'knowledge' });
    const battle = el('event', 'B', { x_record: { tool: 'tangle', played_at: '2026-11-01T12:00:00Z' } });
    const chronicle = el('narrative', 'R', { events: ['B'] });
    const names = (els: Element[]) => { const f = firstThreeOf(els, none); return f && [f.opener?.id ?? null, f.character?.id ?? null, f.location?.id ?? null]; };
    expect(names([S, C, entry, battle, chronicle])).toEqual(['S', 'C', null]);
    expect(names([entry, C])).toEqual([null, 'C', null]);
    expect(names([battle, chronicle, L])).toEqual([null, null, 'L']);
    expect(names([entry, battle])).toBeNull();
  });
  it('is not, with two of a kind, a story beside an Event, nothing, or only what no strand may hold', () => {
    expect(firstThreeOf([S, E], none)).toBeNull();
    expect(firstThreeOf([C, el('character', 'D')], none)).toBeNull();
    expect(firstThreeOf([], none)).toBeNull();
    expect(firstThreeOf([el('trait', 'T')], none)).toBeNull();
    expect(firstThreeOf([el('character', 'P', { x_review_proposed: { by: 'm', evidence: 'seat' } })], none)).toBeNull();
    expect(firstThreeOf([C], id => id === 'C')).toBeNull();
  });
});

describe('a name that reads right to left', () => {
  const ILAN = '\u05D0\u05D9\u05DC\u05DF';
  const apart = `\u2068${ILAN}\u2069`;
  it('stands apart in every new sentence, and a left-to-right name is written as it is', () => {
    expect(inText('Mara')).toBe('Mara');
    expect(inText(ILAN)).toBe(apart);
    // A control inside the name would end the wrapper early: left out.
    expect(inText(`Mara\u2069 \u202Eand`)).toBe('\u2068Mara and\u2069');
    const c = el('character', 'C', { name: ILAN });
    const world = [el('narrative', 'S', { name: 'S', protagonist: 'C' }), c, L];
    const all = [
      firstThreeWords(firstThreeOf(world, () => false)!).line,
      threeQuestion('opener', view({ character: 'C' }, c), 'character'),
      threeQuestion('location', view({ character: 'C' }, c), 'character'),
      fiveToThreeWords(view({ narrative: 'S' }, ...world), { narrative: 'S' }, 'new', index(...world))[0],
      markPromises({ character: 'C' }, view({ character: 'C' }, c), 'character', { name: 'Mara' }, index(c))[0],
    ];
    for (const line of all) {
      expect(line).toContain(apart);
      expect(line.split(ILAN)).toHaveLength(2);
    }
  });
});

describe('no word here breaks the house rules', () => {
  it('no em-dash, and nobody called he or she', () => {
    const n = { character: { start: 'Mara', mid: 'Mara' } };
    const all = [...(['lead', 'part', 'involved', 'here', 'born', 'founded', 'placed'] as TieKey[]).flatMap(k => [tieLine(k, {}), tieLine(k, n), tieWords(k, 'location', n)]), UNREAD_WORDS].join(' ');
    expect(all).not.toMatch(/\u2014|\b(he|she|his|her|him)\b/i);
  });
});
