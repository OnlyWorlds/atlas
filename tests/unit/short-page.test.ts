/**
 * An element's page that has just begun, its rules (`src/core/short-page.ts`, 1.149.0): what counts as little,
 * when a page may open short, which lines it offers for a type and a world, their words and what each writes.
 */
import { FIELD_SCHEMA } from '@onlyworlds/sdk';
import { holdsCustomFields } from '../../src/middle/element-detail-custom-fields';
import { describe, it, expect } from 'vitest';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { replacesWords } from '../../src/core/strand-ties';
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
  it('a converter\'s own notes beside one sentence are nothing filled in; what somebody wrote under the same prefix is', () => {
    const rose = el('character', 'Rose', { description: 'Mends nets.', x_kanka_id: 9902, x_kanka_entity_id: 990102, x_kanka_module: 'characters', x_kanka_status_id: 1, x_kanka_mentions: ['082cf011-4beb-549d-915d-fc80b28f29d0'] });
    expect([filledCount(rose), hasLittle(rose), holdsCustomFields(rose)]).toEqual([1, true, false]);
    const aged = { ...rose, x_kanka_age: '71' } as Element;
    expect([filledCount(aged), holdsCustomFields(aged)]).toEqual([2, true]);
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
    for (const t of ['map', 'pin', 'marker']) expect(mayOpenShort(el(t, 'a'), [], reg, local, false), t).toBe(false);
  });
  it('an area somebody drew does, and neither counts nor shows its shape and the word Atlas wrote for it', () => {
    const wood = el('zone', 'z', { shape: 'polygon', supertype: 'polygon' });
    expect(mayOpenShort(wood, [], reg, local, false)).toBe(true);
    expect([...saidByTitle(wood, [])].sort()).toEqual(['shape', 'supertype']);
    expect(filledCount(wood, saidByTitle(wood, []))).toBe(0);
    // A word somebody typed is theirs and stays in sight.
    expect([...saidByTitle(el('zone', 'z', { shape: 'polygon', supertype: 'Forest' }), [])]).toEqual(['shape']);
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
    const many = (n: number) => Array.from({ length: n }, (_, i) => el('event', `L${i}`, at(i % 9)));
    expect(words(joren, [joren, ...many(11)])).toHaveLength(6);
    expect(words(joren, [joren, ...many(12)])).toEqual([]);
    expect(words(joren, [joren, ...many(11), el('pin', 'p1'), el('zone', 'z1')])).toHaveLength(6);
  });
  it('of several Locations none is left out, since they are one choice, and the choice counts as one line', () => {
    const some = (type: string, n: number) => Array.from({ length: n }, (_, i) => el(type, `${type} ${i}`, at(i % 9)));
    const got = words(joren, [joren, ...some('location', 4), ...some('event', 7)]);
    expect(got.filter(w => w.startsWith('is in location'))).toHaveLength(4);
    expect(got.filter(w => w.startsWith('was involved'))).toHaveLength(5);
  });
  it('a bell at the end of a wall: an Object, a Creature and a Phenomenon say how they belong, and are said on the others\' pages', () => {
    const bell = el('object', 'The bell', at(6));
    const gull = el('creature', 'Old Grey', at(7));
    const tide = el('phenomenon', 'The high tide', at(8));
    const with3 = [...all, bell, gull, tide];
    expect(belongTitle(bell)).toBe('How does The bell belong? Tick all that fit.');
    expect(words(bell, with3)).toEqual(['belongs to Joren', 'plays a part in The salt winter', 'was part of The night Joren left', 'is in Hallow Quay now', 'belongs to Marit']);
    expect(words(gull, with3)).toEqual(['plays a part in The salt winter', 'was part of The night Joren left', 'is in Hallow Quay now']);
    expect(words(tide, with3)).toEqual(['plays a part in The salt winter', 'was part of The night Joren left', 'happens in Hallow Quay']);
    // Things come after the four, and never past six lines.
    expect(words(quay, with3)).toEqual(['Joren is here now', 'The salt winter takes place here', 'The night Joren left takes place here', 'Marit is here now', 'The high tide happens here', 'Old Grey is here now']);
    expect(words(joren, with3).slice(3)).toEqual(['has The bell']);
    expect(words(night, with3).slice(3)).toEqual(['The high tide was part of it', 'Old Grey was part of it', 'The bell was part of it']);
    expect(words(tale, with3).slice(3)).toEqual(['The high tide plays a part', 'Old Grey plays a part', 'The bell plays a part']);
    const byId = new Map(with3.map(e => [e.id, e] as const));
    const writes = (page: Element): string[] => belongLines(page, with3, local, none).map(l => { const v = belongView(l, page.id, byId)!; return `${v.onId}.${v.field}${v.single ? '' : '[]'} = ${v.toId}`; });
    expect(writes(bell)).toEqual(['Joren.objects[] = The bell', 'The salt winter.objects[] = The bell', 'The night Joren left.objects[] = The bell', 'The bell.location = Hallow Quay', 'Marit.objects[] = The bell']);
    expect(writes(gull)).toEqual(['The salt winter.creatures[] = Old Grey', 'The night Joren left.creatures[] = Old Grey', 'Old Grey.location = Hallow Quay']);
    expect(writes(tide)).toEqual(['The salt winter.phenomena[] = The high tide', 'The night Joren left.phenomena[] = The high tide', 'The high tide.environments[] = Hallow Quay']);
    expect(writes(joren)[3]).toBe('Joren.objects[] = The bell');
    // Ticked is what the world holds: in a list, and alone.
    for (const [page, tie, holder, field, value] of [[bell, 'has', joren, 'objects', ['The bell']], [bell, 'at', bell, 'location', 'Hallow Quay'], [tide, 'happens', tide, 'environments', ['x', 'Hallow Quay']]] as const) {
      const line = belongLines(page, with3, local, none).find(l => l.tie === tie)!;
      const now = (more: Record<string, unknown>): boolean => belongView(line, page.id, new Map(byId).set(holder.id, { ...holder, ...more } as Element))!.now;
      expect([now({}), now({ [field]: value })], tie).toEqual([false, true]);
    }
    expect(writes(quay).slice(4)).toEqual(['The high tide.environments[] = Hallow Quay', 'Old Grey.location = Hallow Quay']);
    // Every field written is one the standard has, for that kind, as a list or a single link.
    for (const page of with3) for (const l of belongLines(page, with3, local, none)) {
      const v = belongView(l, page.id, byId)!;
      const f = (FIELD_SCHEMA as Record<string, Record<string, { type: string; target?: string }>>)[byId.get(v.onId!)!.type][v.field];
      expect([f?.target, f?.type], `${page.name} ${l.tie}`).toEqual([byId.get(v.toId!)!.type, v.single ? 'single_link' : 'multi_link']);
    }
  });
  it('a thing that is somewhere, or somebody\'s, is not asked again; what is said once it did not land', () => {
    const bell = el('object', 'The bell', { location: 'Greyfall' });
    expect(words(bell, [bell, quay])).toEqual([]);
    expect(words(quay, [bell, quay])).toEqual([]);
    const free = el('object', 'The bell');
    expect(words(free, [free, { ...marit, objects: [{ id: 'The bell' }] } as Element])).toEqual([]);
    const byId = new Map([free, marit, quay, night].map(e => [e.id, e] as const));
    const said = (page: Element) => belongLines(page, [...byId.values()], local, none).map(l => belongSentence(l, belongNames(l, page.id, byId)));
    expect(said(free)).toEqual(['The bell was part of The night Joren left.', 'The bell is in Hallow Quay now.', 'The bell belongs to Marit.']);
    expect(said(marit)).toContain('Marit has The bell.');
    expect(said(quay)).toContain('The bell is here now.');
    // It was put somewhere else while the page stood open: the promise names it, not somebody.
    const moved = new Map(byId).set('The bell', { ...free, location: 'gone' } as Element).set('gone', el('location', 'Old Quay', { id: 'gone' }));
    const line = belongLines(free, [...byId.values()], local, none).find(l => l.tie === 'at')!;
    expect(replacesWords(belongView(line, 'The bell', moved)!, belongNames(line, 'The bell', moved), moved)).toBe('The bell is in Old Quay now. Hallow Quay takes its place.');
  });
  it('no knowledge entry, no page, nothing for another type\'s page', () => {
    expect(words(joren, [joren, el('narrative', 'k', { subtype: 'Knowledge' }), el('narrative', 'p', { subtype: 'Page' })])).toEqual([]);
    expect(words(el('construct', 'o'), [...all, el('construct', 'o')])).toEqual([]);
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
