/** "Where is it all?" (`core/map-question.ts`): each of its conditions by itself, and the new Map's proportions. */
import { describe, expect, it } from 'vitest';
import { isBareAmong, mapQuestion, mapSizeFor, mayBeginMap, type MapQuestionFacts } from '../../src/core/map-question';
import type { Element } from '../../src/core/types';

const el = (id: string, type: string, more: Record<string, unknown> = {}): Element => ({ id, type, name: id, local_updated_at: '2026-12-31T10:00:00Z', ...more }) as unknown as Element;
const map = el('m', 'map', { width: 2000, height: 2000 });
const asked = (over: Partial<MapQuestionFacts> = {}, ...elements: Element[]) =>
  mapQuestion({ whole: true, mayAct: true, wasRead: true, later: false, elements: [el('inn', 'location'), ...elements], ...over });

describe('the question stands', () => {
  it('in a world with no Map, and over the one empty Map, which the doors then open', () => {
    expect(asked()).toEqual({ maps: [] });
    expect(asked({}, map)).toEqual({ maps: [map] });
    expect(asked({}, el('m', 'map', { status: 'proposed' }))).toMatchObject({ maps: [{ id: 'm' }] });
    // However many, the last touched first.
    const later = el('n', 'map', { local_updated_at: '2026-12-31T11:00:00Z' });
    expect(asked({}, map, later)).toEqual({ maps: [later, map] });
  });
  for (const [why, over] of [
    ['the strand is not whole', { whole: false }], ['this person may not add here', { mayAct: false }],
    ['a linked world has not been read yet', { wasRead: false }], ['Later was pressed', { later: true }],
  ] as const) it(`not where ${why}`, () => expect(asked(over)).toBeNull());
  for (const [why, ...more] of [
    ['its Map has a picture by address', el('m', 'map', { image_url: 'https://x.test/a.png' })],
    ['its Map has a picture of its own', el('m', 'map', { image_media_id: 'p' })],
    ['a Marker is on its Map', map, el('k', 'marker', { map_id: 'm', zone_id: 'z' })],
    ['a Pin is on its Map, proposed even', map, el('p', 'pin', { map_id: 'm', element_id: 'inn', status: 'proposed' })],
    ['one of its Maps holds something', map, el('n', 'map', { image_url: 'https://x.test/a.png' })],
    ['a hidden Map holds something', el('m', 'map', { hidden: true, image_media_id: 'p' })],
  ] as [string, ...Element[]][]) it(`not where ${why}`, () => expect(asked({}, ...more)).toBeNull());
  it('a Marker or a Pin on some other Map is not on this one', () => {
    expect(asked({}, map, el('k', 'marker', { map_id: 'gone' }))).toEqual({ maps: [map] });
  });
});

describe('may a door take the one empty Map?', () => {
  const member = { api: { member_role: 'co_builder', membership: 'me' } } as never;
  const bare = (more: Record<string, unknown> = {}, entry: never = undefined as never, ...beside: Element[]) => { const m = el('m', 'map', { width: 5000, height: 3000, ...more }); return isBareAmong(m, [m, ...beside], entry); };
  it('a bare one: a name, a size, and what a server says of every element', () => {
    expect(bare()).toBe(true);
    expect(bare({ description: '', image_url: null, hierarchy: 0, created_at: 'x', updated_at: 'x', change_seq: 4, world: 'w', server_updated_at: 'x', doors: ['atlas'] })).toBe(true);
    expect(bare({ created_by: null })).toBe(true);
    expect(bare({ created_by: 'me' }, member)).toBe(true);
  });
  for (const [why, more] of Object.entries({ 'a description': { description: 'x' }, 'a picture by address': { image_url: 'x' }, 'a picture of its own': { image_media_id: 'x' }, 'a Map above it': { parent_map: 'x' },
    'its Location': { location: 'inn' }, 'a colour': { background_color: '#123' }, 'a style': { atlas_map_style: 'ink' }, 'a field of somebody\'s own': { x_scale: 3 }, 'a proposal\'s mark': { x_review_proposed: { by: 'm' } } })) {
    it(`not one with ${why}`, () => expect(bare(more)).toBe(false));
  }
  it('not one somebody else made, nor one with a Map under it or anything on it', () => {
    expect(bare({ created_by: 'ana' })).toBe(false);
    expect([bare({ created_by: 'ana' }, member), bare({ created_by: null }, member)]).toEqual([false, false]);
    expect(bare({}, undefined as never, el('n', 'map', { parent_map: 'm' }))).toBe(false);
    expect(bare({}, undefined as never, el('p', 'pin', { map_id: 'm' }))).toBe(false);
  });
  it('the first map may be begun beside a proposal nobody took, and not beside a Map that holds something', () => {
    const proposed = { x_review_proposed: { by: 'm', evidence: 'seat' }, image_url: 'x' };
    expect(mayBeginMap([el('m', 'map', proposed)])).toEqual({ maps: [] });
    expect(mayBeginMap([el('m', 'map', { image_url: 'x' })])).toBeNull();
    expect(mayBeginMap([map])).toEqual({ maps: [map] });
  });
});

describe('a Map to draw on takes the shape of its pane', () => {
  it('2000 on the shorter side, 4000 at most on the longer', () => {
    expect(mapSizeFor({ width: 330, height: 660 })).toEqual({ width: 2000, height: 4000 });
    expect(mapSizeFor({ width: 330, height: 1000 })).toEqual({ width: 2000, height: 4000 });
    expect(mapSizeFor({ width: 600, height: 400 })).toEqual({ width: 3000, height: 2000 });
    expect(mapSizeFor({ width: 0, height: 500 })).toEqual({ width: 2000, height: 2000 });
  });
});
