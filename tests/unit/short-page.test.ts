/**
 * An element's page that has just begun, its rules (`src/core/short-page.ts`, 1.149.0): what counts as little,
 * when a page may open short, which lines it offers for a type and a world, their words and what each writes.
 */
import { describe, it, expect } from 'vitest';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import {
  belongLines, belongNames, belongSentence, belongTitle, belongView, belongWords, filledCount, hasLittle, mayOpenShort, pageAsksLocation, saidByTitle, splitSections,
} from '../../src/core/short-page';

const el = (type: string, id: string, extra: Record<string, unknown> = {}): Element => ({ id, type, name: id, ...extra }) as unknown as Element;
const at = (n: number): Record<string, unknown> => ({ local_updated_at: `2026-12-29T10:0${n}:00Z` });
const none = (): boolean => false;
const local = { id: 'w', name: 'W', state: 'local-only' } as WorldRegistryEntry;
const contributor = { id: 'w', name: 'W', state: 'api-linked', api: { member_role: 'contributor', membership: 'me' } } as unknown as WorldRegistryEntry;
const words = (page: Element, all: Element[], entry: WorldRegistryEntry = local): string[] => {
  const byId = new Map(all.map(e => [e.id, e] as const));
  return belongLines(page, all, entry, none).map(l => belongWords(l, belongNames(l, page.id, byId)));
};

describe('little', () => {
  it('four fields are little, five are not, and the name is never counted', () => {
    const four = el('character', 'a', { description: 'x', supertype: 'y', location: 'z', friends: ['q'] });
    expect(filledCount(four)).toBe(4);
    expect(hasLittle(four)).toBe(true);
    expect(hasLittle({ ...four, physicality: 'Wiry' } as Element)).toBe(false);
  });
  it('what is blank holds nothing; a field of the person\'s own holds something, and another tool\'s record too', () => {
    expect(filledCount(el('character', 'a', { description: '  ', friends: [], x_mood: '', x_gone: null }))).toBe(0);
    expect(filledCount(el('character', 'a', { x_mood: 'low', x_sheet: { hp: 3 }, atlas_aliases: ['Jo'] }))).toBe(3);
  });
});

describe('the page of a tie between two people', () => {
  const [a, b] = [el('character', 'a', { name: 'Ada' }), el('character', 'b', { name: 'Bram' })];
  const tie = (extra: Record<string, unknown> = {}) => el('relation', 'r', { name: 'Ada, deckhand of Bram', supertype: 'Personal', subtype: 'deckhand', actor: 'a', characters: ['b'], ...extra });
  const little = (r: Element) => hasLittle(r, saidByTitle(r, [a, b, r]));
  it('its own four fields count as nothing: it is little with four written beside them', () => {
    expect(filledCount(tie(), saidByTitle(tie(), [a, b, tie()]))).toBe(0);
    expect(little(tie({ description: 'x', background: 'y', start_date: 1, end_date: 2 }))).toBe(true);
    expect(little(tie({ description: 'x', background: 'y', start_date: 1, end_date: 2, intensity: 3 }))).toBe(false);
  });
  it('a Relation that is no tie counts them all, and so does any other element', () => {
    const own = tie({ name: 'Ada works off her debt', description: 'x' });
    expect(saidByTitle(own, [a, b, own]).size).toBe(0);
    expect(little(own)).toBe(false);
    expect(saidByTitle(a, [a, b, tie()]).size).toBe(0);
  });
});

describe('when a page may open short', () => {
  const reg = defaultRegistry();
  const chosen = (hide: boolean) => ({ ...reg, editor_settings: { hide_empty_fields: hide } });
  const c = el('character', 'a');
  it('only while nobody has chosen: true and false are both a choice', () => {
    expect(mayOpenShort(c, [], reg, local, false)).toBe(true);
    expect(mayOpenShort(c, [], { ...reg, editor_settings: { confirm_before_delete: false } }, local, false)).toBe(true);
    expect(mayOpenShort(c, [], chosen(true), local, false)).toBe(false);
    expect(mayOpenShort(c, [], chosen(false), local, false)).toBe(false);
  });
  it('only an ordinary element: what has a page read its own way opens whole, by the kinds the app has', () => {
    const no: Array<[string, Element]> = [
      ['a message', el('narrative', 'm', { supertype: 'Message', story: 'Dear all' })],
      ['a charter', el('law', 'c', { supertype: 'Charter' })],
      ['a guide', el('construct', 'g', { supertype: 'Guide' })],
      ['a domain', el('construct', 'd', { supertype: 'Domain' })],
      ['a knowledge entry', el('narrative', 'k', { subtype: 'knowledge' })],
      ['a page', el('narrative', 'p', { subtype: 'page' })],
      ['a record', el('event', 'r', { x_record: { tool: 'tangle', played_at: '2026-11-01T12:00:00Z' } })],
    ];
    for (const [what, e] of no) expect(mayOpenShort(e, [e], reg, local, false), what).toBe(false);
    // A story told of a run belongs to it.
    const run = no[6][1];
    const told = el('narrative', 't', { events: ['r'] });
    expect(mayOpenShort(told, [run, told], reg, local, false)).toBe(false);
    expect(mayOpenShort(told, [told], reg, local, false)).toBe(true);
    for (const t of ['construct', 'law', 'event', 'object']) expect(mayOpenShort(el(t, 'x'), [], reg, local, false), t).toBe(true);
  });
  it('not in the tour, a view-only world, on an element known of or one this person may not change, nor on a map\'s own kinds', () => {
    expect(mayOpenShort(c, [], reg, local, true)).toBe(false);
    expect(mayOpenShort(c, [], reg, { ...local, api: { read_only: true } } as unknown as WorldRegistryEntry, false)).toBe(false);
    expect(mayOpenShort(el('character', 'a', { known_of: true }), [], reg, local, false)).toBe(false);
    expect(mayOpenShort(el('character', 'a', { created_by: 'other' }), [], reg, contributor, false)).toBe(false);
    for (const t of ['map', 'pin', 'zone', 'marker']) expect(mayOpenShort(el(t, 'a'), [], reg, local, false), t).toBe(false);
  });
  it('the sections split by what is shown, each field on one side, no empty section', () => {
    const s = [{ name: 'Base', fields: [{ name: 'description' }, { name: 'supertype' }] }, { name: 'World', fields: [{ name: 'location' }] }];
    const { lead, rest } = splitSections(s, new Set(['description']));
    expect(lead).toEqual([{ name: 'Base', fields: [{ name: 'description' }] }]);
    expect(rest).toEqual([{ name: 'Base', fields: [{ name: 'supertype' }] }, { name: 'World', fields: [{ name: 'location' }] }]);
  });
});

describe('the lines', () => {
  const marit = el('character', 'Marit', at(1));
  const quay = el('location', 'Hallow Quay', at(2));
  const night = el('event', 'The night Joren left', at(3));
  const tale = el('narrative', 'The salt winter', at(4));
  const joren = el('character', 'Joren', at(5));
  const all = [marit, quay, night, tale, joren];

  it('a Character: what is there, touched last first, and no line to another Character', () => {
    expect(words(joren, all)).toEqual(['plays a part in The salt winter', 'was involved in The night Joren left', 'is in Hallow Quay now']);
    expect(words(joren, [joren, marit])).toEqual([]);
    expect(belongTitle(joren)).toBe('How does Joren belong? Tick all that fit.');
  });
  it('a Location, an Event and a story', () => {
    expect(words(quay, all)).toEqual(['Joren is here now', 'The salt winter takes place here', 'The night Joren left takes place here', 'Marit is here now']);
    expect(words(night, all)).toEqual(['Joren was involved', 'takes place in Hallow Quay', 'Marit was involved']);
    expect(words(tale, all)).toEqual(['Joren plays a part', 'takes place in Hallow Quay', 'Marit plays a part']);
  });
  it('what each writes: the field, the element that holds it and the one it names', () => {
    const writes = (page: Element): string[] => {
      const byId = new Map(all.map(e => [e.id, e] as const));
      return belongLines(page, all, local, none).map(l => { const v = belongView(l, page.id, byId)!; return `${v.onId}.${v.field}${v.single ? '' : '[]'} = ${v.toId}`; });
    };
    expect(writes(joren)).toEqual(['The salt winter.characters[] = Joren', 'The night Joren left.characters[] = Joren', 'Joren.location = Hallow Quay']);
    expect(writes(quay)).toEqual([
      'Joren.location = Hallow Quay', 'The salt winter.locations[] = Hallow Quay', 'The night Joren left.locations[] = Hallow Quay', 'Marit.location = Hallow Quay']);
    expect(writes(night)).toEqual(['The night Joren left.characters[] = Joren', 'The night Joren left.locations[] = Hallow Quay', 'The night Joren left.characters[] = Marit']);
  });
  it('none that is true already, in this field or in another word of the same', () => {
    const there = { ...joren, location: 'Hallow Quay' } as Element;
    expect(words(there, [there, quay])).toEqual([]);
    for (const field of ['protagonist', 'narrator', 'antagonist']) expect(words(joren, [joren, { ...tale, [field]: 'Joren' } as Element]), field).toEqual([]);
    // A link another tool wrote its own way is a link: one entry, a list of them, or the bare id.
    for (const shape of [[{ id: 'Joren', name: 'Joren' }], 'Joren', { id: 'Joren' }]) {
      expect(words(joren, [joren, { ...night, characters: shape } as Element]), JSON.stringify(shape)).toEqual([]);
      expect(words(joren, [joren, { ...tale, characters: shape } as Element]), JSON.stringify(shape)).toEqual([]);
      expect(words(joren, [joren, { ...tale, protagonist: shape } as Element]), JSON.stringify(shape)).toEqual([]);
      expect(words({ ...night, characters: shape } as Element, [joren, { ...night, characters: shape } as Element]), JSON.stringify(shape)).toEqual([]);
    }
    expect(words(quay, [quay, { ...tale, locations: [{ id: 'Hallow Quay' }] } as Element])).toEqual([]);
    // Born there says nothing of where they are now.
    const born = { ...joren, birthplace: 'Hallow Quay' } as Element;
    expect(words(born, [born, quay])).toEqual(['is in Hallow Quay now']);
  });
  it('a Character who is at a Location is offered no other one, nor offered on another\'s page, however the link is written', () => {
    const other = el('location', 'Greyfall');
    for (const at2 of ['Hallow Quay', [{ id: 'Hallow Quay' }], { id: 'Hallow Quay', name: 'x' }, 'gone']) {
      const there = { ...joren, location: at2 } as Element;
      expect(words(there, [there, quay, other]), JSON.stringify(at2)).toEqual([]);
      expect(words(other, [there, quay, other]), JSON.stringify(at2)).toEqual([]);
      expect(words(other, [there, marit, quay, other])).toEqual(['Marit is here now']);
    }
  });
  it('at most six, and none in a world of more than twelve; pins and what is proposed are not counted', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => el('location', `L${i}`, at(i % 9)));
    expect(words(joren, [joren, ...many(11)])).toHaveLength(6);
    expect(words(joren, [joren, ...many(12)])).toEqual([]);
    expect(words(joren, [joren, ...many(11), el('pin', 'p1'), el('zone', 'z1')])).toHaveLength(6);
  });
  it('no knowledge entry, no page, nothing for another type\'s page', () => {
    expect(words(joren, [joren, el('narrative', 'k', { subtype: 'Knowledge' }), el('narrative', 'p', { subtype: 'Page' })])).toEqual([]);
    expect(words(el('object', 'o'), [...all, el('object', 'o')])).toEqual([]);
  });
  it('a line this person may not write is left out: asked of the element that holds the field', () => {
    const mine = { created_by: 'me' };
    const page = { ...joren, ...mine } as Element;
    const theirs = all.map(e => (e === joren ? page : { ...e, created_by: 'other' } as Element));
    expect(words(page, theirs, contributor)).toEqual(['is in Hallow Quay now']);
  });
  it('a name that reads right to left stands apart, and one without a name is said as unnamed', () => {
    expect(words(joren, [joren, el('location', 'x', { name: 'מרה' })])).toEqual(['is in \u2068מרה\u2069 now']);
    expect(words(joren, [joren, el('location', 'x', { name: undefined })])).toEqual(['is in the unnamed location now']);
  });
  it('as sentences, for a write that did not land', () => {
    const byId = new Map(all.map(e => [e.id, e] as const));
    const said = (page: Element) => belongLines(page, all, local, none).map(l => belongSentence(l, belongNames(l, page.id, byId)));
    expect(said(joren)[2]).toBe('Joren is in Hallow Quay now.');
    expect(said(night)[1]).toBe('The night Joren left takes place in Hallow Quay.');
    expect(said(quay)[0]).toBe('Joren is here now.');
  });
});

describe('the note about a Location', () => {
  const joren = el('character', 'Joren');
  const quay = el('location', 'Hallow Quay');
  const reg = defaultRegistry();
  it('is not needed while the page asks, on either side; it is when the page stands whole or the world is large', () => {
    const all = [joren, quay];
    expect(pageAsksLocation(joren, all, reg, local, false, none)).toBe(true);
    expect(pageAsksLocation(quay, all, reg, local, false, none)).toBe(true);
    expect(pageAsksLocation(joren, all, { ...reg, editor_settings: { hide_empty_fields: false } }, local, false, none)).toBe(false);
    expect(pageAsksLocation(joren, [...all, ...Array.from({ length: 12 }, (_, i) => el('object', `o${i}`))], reg, local, false, none)).toBe(false);
    expect(pageAsksLocation(joren, [joren], reg, local, false, none)).toBe(false);
  });
});
