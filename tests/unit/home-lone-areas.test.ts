/** Home's Picture draws what belongs together: an area that is only on a map is counted under it, and a Location stands for its own Zone. */
import { describe, expect, it } from 'vitest';
import { onlyOnMapLine } from '../../src/core/on-map';
import { patchSlice } from '../../src/core/state';
import { gridInput } from '../../src/middle/home-grid-picture';
import { buildHomePicture } from '../../src/middle/home-picture';
import type { Element } from '../../src/core/types';

const ID = (n: number): string => `0698cccc-0000-7000-8000-${String(n).padStart(12, '0')}`;
const mk = (n: number, type: string, more: Record<string, unknown> = {}): Element => ({ id: ID(n), type, name: `${type} ${n}`, ...more }) as unknown as Element;
const MAP = 1, INN = 2, MARA = 3, ISLAND = 4, SHORE = 10, LAW = 11, ROAD = 12;
const base = [mk(MAP, 'map'), mk(INN, 'location'), mk(MARA, 'character', { location: ID(INN) })];
/** A Zone drawn on the map: one Marker is enough to be there. */
const drawn = (n: number, more: Record<string, unknown> = {}): Element[] => [mk(n, 'zone', { shape: 'polygon', ...more }), mk(n + 500, 'marker', { map_id: ID(MAP), zone_id: ID(n), x: 1, y: 1, order: 0 })];
const read = (...els: Element[]) => gridInput([...base, ...els], [...base, ...els])!;
const links = (i: ReturnType<typeof read>) => i.grid(5).links.map(l => [l.source, l.target]);

describe('a Zone on the Picture', () => {
  it('that no link leads to is left out and counted; a path is called one', () => {
    const one = read(...drawn(LAW));
    expect([one.ids, one.count, one.onlyOnMap]).toEqual([[ID(INN), ID(MARA)], 2, '1 area is only on the map.']);
    expect(read(...drawn(LAW), ...drawn(SHORE)).onlyOnMap).toBe('2 areas are only on the map.');
    expect(read(...drawn(LAW), ...drawn(SHORE), ...drawn(ROAD, { shape: 'line' })).onlyOnMap).toBe('2 areas and 1 path are only on the map.');
    expect(read().onlyOnMap).toBeNull();
  });
  it('that a link leads to, or from, is a square as before', () => {
    const into = read(...drawn(LAW), mk(20, 'creature', { zone: ID(LAW) }));
    expect([into.ids.includes(ID(LAW)), into.onlyOnMap]).toEqual([true, null]);
    const out = read(...drawn(LAW, { linked_zones: [ID(SHORE)] }), ...drawn(SHORE));
    expect([out.ids.includes(ID(LAW)), out.ids.includes(ID(SHORE)), out.onlyOnMap]).toEqual([true, true, null]);
  });
  it('that is on no map stays: it is not "on the map", and whoever just made it sees it', () => {
    expect(read(mk(LAW, 'zone')).ids).toContain(ID(LAW));
    const gone = read(...drawn(LAW).map(e => (e.type === 'marker' ? { ...e, map_id: ID(99) } as Element : e)));
    expect([gone.ids.includes(ID(LAW)), gone.onlyOnMap]).toEqual([true, null]);
    expect(read(mk(LAW, 'zone'), mk(ISLAND, 'location', { zone: ID(LAW) })).ids).toContain(ID(LAW));
  });
  it('that is a Location\'s own is that Location, and is not counted; the inn is joined to the island by its own link', () => {
    const island = mk(ISLAND, 'location', { zone: ID(SHORE) });
    const all = [base[0], { ...base[1], parent_location: ID(ISLAND) } as Element, base[2], island, ...drawn(SHORE)];
    const i = gridInput(all, all)!;
    expect([i.ids, i.onlyOnMap]).toEqual([[ID(INN), ID(MARA), ID(ISLAND)], null]);
    expect(links(i)).toEqual([[ID(INN), ID(ISLAND)]]);
  });
  it('what else links to such a Zone is joined to the Location, once', () => {
    const island = mk(ISLAND, 'location', { zone: ID(SHORE) });
    const herd = mk(20, 'creature', { zone: ID(SHORE) });
    expect(links(read(island, herd, ...drawn(SHORE)))).toEqual([[ID(20), ID(ISLAND)]]);
    const there = read(island, { ...herd, location: ID(ISLAND) } as Element, ...drawn(SHORE));
    expect([links(there), there.linkedTo(ID(20))]).toEqual([[], [ID(ISLAND)]]);
  });
  it('that two Locations have is no one\'s own, and one whose Location the Picture leaves out stays', () => {
    const [a, b] = [mk(ISLAND, 'location', { zone: ID(SHORE) }), mk(5, 'location', { zone: ID(SHORE) })];
    expect(read(a, b, ...drawn(SHORE)).ids).toContain(ID(SHORE));
    expect(read({ ...a, x_review_proposed: { by: 'an agent' } } as unknown as Element, ...drawn(SHORE)).ids).toContain(ID(SHORE));
    // One that is hidden stands there, and its area is its own.
    expect(read({ ...a, hidden: true } as unknown as Element, ...drawn(SHORE)).ids).toEqual([ID(INN), ID(MARA), ID(ISLAND)]);
  });
});

describe('a world with many areas', () => {
  const many = (n: number, from: number, type = 'object'): Element[] => Array.from({ length: n }, (_, i) => mk(from + i, type));
  it('keeps its squares: what is left out takes no room, what is not still does', () => {
    const areas = Array.from({ length: 60 }, (_, i) => drawn(1000 + i)).flat();
    expect([read(...areas).count, read(...areas).onlyOnMap]).toEqual([2, '60 areas are only on the map.']);
    expect(read(...many(46, 100), ...areas).count).toBe(48);
    expect(read(...many(47, 100), ...areas)).toBeNull();
    expect(read(...many(47, 100, 'zone'))).toBeNull(); // drawn on no map, each is a square
  });
  it('too large for squares, its centred picture counts the areas it leaves out, and says nothing where there are none', () => {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
    HTMLCanvasElement.prototype.getContext = (() => null) as never;
    const crowd = Array.from({ length: 60 }, (_, i) => mk(100 + i, 'character', { location: ID(INN) }));
    const under = (...els: Element[]): string | null => {
      const elements = [...base, ...crowd, ...els];
      patchSlice('data', { elements, loading: false } as never);
      return buildHomePicture('w', JSON.stringify(elements))!.section.querySelector('[data-role="grow-only-on-map"]')?.textContent ?? null;
    };
    expect(under(...drawn(LAW), ...drawn(ROAD, { shape: 'line' }))).toBe('1 area and 1 path are only on the map.');
    expect(under(...drawn(SHORE), mk(ISLAND, 'location', { zone: ID(SHORE) }))).toBeNull();
    expect(under(...drawn(LAW, { hidden: true }))).toBeNull();
    expect(under()).toBeNull();
  });
});

it('the line, by number', () => {
  const [area, path] = [mk(1, 'zone', { shape: 'polygon' }), mk(2, 'zone', { shape: 'line' })];
  expect([onlyOnMapLine([]), onlyOnMapLine([path]), onlyOnMapLine([area, path, path])]).toEqual([null, '1 path is only on the map.', '1 area and 2 paths are only on the map.']);
});
