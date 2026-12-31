/** "Where is it all?" (`core/map-question.ts`): each of its conditions by itself, and the new Map's proportions. */
import { describe, expect, it } from 'vitest';
import { mapQuestion, mapSizeFor, type MapQuestionFacts } from '../../src/core/map-question';
import type { Element } from '../../src/core/types';

const el = (id: string, type: string, more: Record<string, unknown> = {}): Element => ({ id, type, name: id, local_updated_at: '2026-12-31T10:00:00Z', ...more }) as unknown as Element;
const map = el('m', 'map', { width: 2000, height: 2000 });
const asked = (over: Partial<MapQuestionFacts> = {}, ...elements: Element[]) =>
  mapQuestion({ whole: true, mayAct: true, wasRead: true, later: false, elements: [el('inn', 'location'), ...elements], ...over });

describe('the question stands', () => {
  it('in a world with no Map, and over the one empty Map, which the doors then open', () => {
    expect(asked()).toEqual({ map: null });
    expect(asked({}, map)).toEqual({ map });
    expect(asked({}, el('m', 'map', { status: 'proposed' }))).toMatchObject({ map: { id: 'm' } });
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
    ['there are two Maps, however empty', map, el('n', 'map')],
    ['a hidden Map holds something', el('m', 'map', { hidden: true, image_media_id: 'p' })],
  ] as [string, ...Element[]][]) it(`not where ${why}`, () => expect(asked({}, ...more)).toBeNull());
  it('a Marker or a Pin on some other Map is not on this one', () => {
    expect(asked({}, map, el('k', 'marker', { map_id: 'gone' }))).toEqual({ map });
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
