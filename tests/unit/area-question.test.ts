/** "What is The island?": where it stands, and which Location its first answer makes of the area. */
import { describe, expect, it } from 'vitest';
import { areaQuestion, insideOutline, locationShownBy, mayHold, namesake, type AskedBy, type CameOntoMap } from '../../src/core/area-question';
import type { Element } from '../../src/core/types';

type Bare = Record<string, unknown>;
const el = (type: string, id: string, more: Bare = {}): Element => ({ type, id, name: id, ...more }) as unknown as Element;
/** A square area of side 2r round a middle, its corners given out of order as files are read. */
const area = (id: string, x: number, y: number, r: number, more: Bare = {}, map = 'm'): Element[] => [
  el('zone', id, { shape: 'polygon', ...more }),
  ...[[-r, -r], [r, -r], [r, r], [-r, r]].map(([dx, dy], order) => el('marker', `${id}-${order}`, { map_id: map, zone_id: id, x: x + dx, y: y + dy, order })).reverse(),
];
const pin = (of: string, x: number, y: number, map = 'm'): Element => el('pin', `pin-${of}-${x}`, { map_id: map, element_id: of, x, y });
const inn = (more: Bare = {}): Element => el('location', 'inn', { name: 'The inn', ...more });
const island = (more: Bare = {}): Element[] => area('z', 100, 100, 50, { name: 'The island', ...more });

const by = (more: Partial<AskedBy> = {}): AskedBy => ({ mapId: 'm', settled: () => false, may: () => true, seen: () => true, first: null, ...more });
const asked = (came: CameOntoMap, els: Element[], more: Partial<AskedBy> = {}): [string, string] | null => {
  const q = areaQuestion(came, els, by(more));
  return q && [q.zone.id, q.location.id];
};
const PROPOSED = { x_review_proposed: { by: 'somebody' } };
const PLACED: CameOntoMap = { location: 'inn' };
const DRAWN: CameOntoMap = { area: 'z' };

describe('the question stands', () => {
  it('for a Pin inside an outline, whichever of the two was there first', () => {
    const world = [inn(), ...island(), pin('inn', 110, 90)];
    expect(asked(PLACED, world)).toEqual(['z', 'inn']);
    expect(asked(DRAWN, world)).toEqual(['z', 'inn']);
  });
  it('by the outline, not by a box round it: a bay is outside', () => {
    const horseshoe = [[0, 0], [90, 0], [90, 90], [60, 90], [60, 30], [30, 30], [30, 90], [0, 90]].map(([x, y]) => ({ x, y }));
    expect([insideOutline({ x: 45, y: 60 }, horseshoe), insideOutline({ x: 45, y: 15 }, horseshoe)]).toEqual([false, true]);
  });
  it('not for a Pin outside it, on another map, or at no spot', () => {
    for (const p of [pin('inn', 200, 100), pin('inn', 110, 90, 'other'), pin('inn', NaN, 90)]) {
      expect(asked(PLACED, [inn(), ...island(), p])).toBeNull();
      expect(asked(DRAWN, [inn(), ...island(), p])).toBeNull();
    }
  });
  it('for a Location alone: whoever else has a Pin there is asked nothing', () => {
    expect(asked(DRAWN, [el('character', 'mara'), ...island(), pin('mara', 100, 100)])).toBeNull();
  });
  it('not for a Location that lies in another one already, whatever shape the link has', () => {
    for (const parent_location of ['harbour', { id: 'harbour' }, ['harbour'], { odd: 1 }]) expect(asked(PLACED, [inn({ parent_location }), ...island(), pin('inn', 100, 100)])).toBeNull();
    for (const parent_location of ['', null, undefined, []]) expect(asked(PLACED, [inn({ parent_location }), ...island(), pin('inn', 100, 100)])).not.toBeNull();
  });
  it('not for an area that is a Location\'s Zone already', () => {
    for (const zone of ['z', { id: 'z' }, ['z']]) expect(asked(PLACED, [inn(), el('location', 'other', { zone }), ...island(), pin('inn', 100, 100)])).toBeNull();
  });
  it('not for a line, nor for two points', () => {
    expect(asked(DRAWN, [inn(), ...island({ shape: 'line' }), pin('inn', 100, 100)])).toBeNull();
    expect(asked(DRAWN, [inn(), ...island().slice(0, 3), pin('inn', 100, 100)])).toBeNull();
  });
  it('not where the area bears the Location\'s own name; for another Location in it, it does', () => {
    const world = [inn(), ...island({ name: '  the INN ' }), pin('inn', 100, 100)];
    expect(asked(PLACED, world)).toBeNull();
    expect(asked(DRAWN, [...world, el('location', 'well'), pin('well', 100, 101)])).toEqual(['z', 'well']);
  });
  it('not for an area with no name: there is none to give the Location', () => {
    for (const name of ['', '  ', undefined]) expect(asked(PLACED, [inn(), ...island({ name }), pin('inn', 100, 100)])).toBeNull();
    expect(asked(PLACED, [inn({ name: undefined }), ...island(), pin('inn', 100, 100)])).toEqual(['z', 'inn']);
  });
  it('once: not after "Only an area", not where the person may not write, not for an area the map hides', () => {
    const world = [inn(), ...island(), pin('inn', 100, 100)];
    expect(asked(PLACED, world, { settled: id => id === 'z' })).toBeNull();
    expect(asked(DRAWN, world, { settled: id => id === 'z' })).toBeNull();
    expect(asked(PLACED, world, { may: e => e.id !== 'inn' })).toBeNull();
    expect(asked(PLACED, world, { seen: () => false })).toBeNull();
  });
  it('not for a Location that is proposed or hidden', () => {
    for (const mark of [PROPOSED, { hidden: true }]) {
      const world = [inn(mark), ...island(), pin('inn', 100, 100)];
      expect([asked(PLACED, world), asked(DRAWN, world)]).toEqual([null, null]);
    }
  });
  it('again for the Location an earlier press made of the area, and for no other', () => {
    const world = [inn(), el('location', 'made', { zone: 'z' }), ...island(), pin('inn', 100, 100)];
    expect([asked(DRAWN, world, { made: 'made' }), asked(DRAWN, world, { made: 'other' })]).toEqual([['z', 'inn'], null]);
  });
  it('in several areas for the smallest nobody answered; of several Locations for the strand\'s, else the last touched', () => {
    const nested = [inn(), ...island(), ...area('harbour', 100, 100, 10), pin('inn', 100, 100)];
    expect(asked(PLACED, nested)).toEqual(['harbour', 'inn']);
    expect(asked(PLACED, nested, { settled: id => id === 'harbour' })).toEqual(['z', 'inn']);
    const many = [inn({ local_updated_at: '2026-12-31T10:00:00Z' }), el('location', 'well', { local_updated_at: '2026-12-31T11:30:00+02:00' }), ...island(), pin('well', 100, 101), pin('inn', 100, 100)];
    expect(asked(DRAWN, many)).toEqual(['z', 'inn']);
    expect(asked(DRAWN, many, { first: 'well' })).toEqual(['z', 'well']);
  });
});

describe('the Location the first answer takes', () => {
  const zone = island()[0];
  const taken = (els: Element[], may = (): boolean => true): string | null => namesake(zone, 'inn', els, may)?.id ?? null;
  const named = (id: string, more: Bare = {}): Element => el('location', id, { name: ' the Island', ...more });

  it('a press on an area opens the one Location that has it as its own; the Zone where none, several or only a hidden or proposed one do', () => {
    const own = (id: string, more: Bare = {}): Element => el('location', id, { zone: zone.id, ...more });
    const opens = (...els: Element[]): string | null => locationShownBy(zone.id, els)?.id ?? null;
    expect([opens(own('a')), opens(), opens(own('a'), own('b')), opens(own('a', PROPOSED)), opens(own('a', { hidden: true })), opens(own('a'), own('b', { hidden: true }))]).toEqual(['a', null, null, null, null, 'a']);
  });
  it('the one that has the name, and only where exactly one has it', () => {
    expect(taken([inn(), named('a')])).toBe('a');
    expect(taken([inn(), named('a'), named('b')])).toBeNull();
    expect(taken([inn(), named('a'), named('b', { zone: 'elsewhere' })])).toBeNull();
    expect(taken([inn(), el('zone', 'a', { name: 'The island' })])).toBeNull();
    expect(taken([inn()])).toBeNull();
  });
  it('not one with a Zone, nor one this person may not change', () => {
    expect(taken([inn(), named('a', { zone: 'elsewhere' })])).toBeNull();
    expect(taken([inn(), named('a')], () => false)).toBeNull();
  });
  it('not one that is proposed or hidden; another member\'s, where this person may write it', () => {
    expect([taken([inn(), named('a', PROPOSED)]), taken([inn(), named('a', { hidden: true })])]).toEqual([null, null]);
    expect(taken([inn(), named('a', { created_by: 'somebody' })])).toBe('a');
  });
  it('not one that lies in the inn, at any step up', () => {
    expect(taken([inn(), named('a', { parent_location: 'inn' })])).toBeNull();
    expect(taken([inn(), named('a', { parent_location: { id: 'yard' } }), el('location', 'yard', { parent_location: ['cellar'] }), el('location', 'cellar', { parent_location: 'inn' })])).toBeNull();
    expect(taken([inn(), named('a', { parent_location: 'sea' }), el('location', 'sea')])).toBe('a');
  });
  it('a way up that is a ring already ends, and takes nobody in', () => {
    const ring = [inn(), named('a', { parent_location: 'b' }), el('location', 'b', { parent_location: 'a' })];
    expect(taken(ring)).toBeNull();
    expect([mayHold('inn', 'inn', ring), mayHold('a', 'inn', ring), mayHold('inn', 'a', ring)]).toEqual([false, false, true]);
  });
});
