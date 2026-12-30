/** A Location is on a map by its Pin or by its Zone (`core/on-map.ts`), wherever Atlas asks. */
import { describe, expect, it } from 'vitest';
import { locationsByZone, zoneOf } from '../../src/core/on-map';
import type { Element } from '../../src/core/types';
import { computeLooseThreads } from '../../src/middle/home-loose-threads';
import { placedOn } from '../../src/middle/home-strand-room';
import { locateTargetFor } from '../../src/sidebar/pin-locate';

const el = (id: string, type: string, more: Record<string, unknown> = {}): Element => ({ id, type, name: id, local_updated_at: '2026-12-30T10:00:00Z', ...more }) as unknown as Element;
const map = el('m', 'map');
const land = el('land', 'zone');
const mark = (id: string, x: unknown, y: unknown, more: Record<string, unknown> = {}): Element => el(id, 'marker', { map_id: 'm', zone_id: 'land', x, y, ...more });
const shore = [mark('a', 0, 0), mark('b', 100, 0), mark('c', 100, 100), mark('d', 0, 100)];
const isle = el('isle', 'location', { zone: 'land' });
const gela = el('gela', 'location');
const all = [map, land, ...shore, isle, gela];
const off = (elements: Element[]): string[] => computeLooseThreads(elements).find(t => t.key === 'unmapped-locations')?.elements.map(e => e.id) ?? [];
const placed = (elements: Element[], id = 'isle'): boolean => placedOn(id, new Map(elements.map(e => [e.id, e] as const)));

describe('on a map by its Zone', () => {
  it('a Location whose Zone has a Marker on a map, in any shape its link is written', () => {
    for (const zone of ['land', ['land'], { id: 'land', name: 'x' }]) {
      const world = all.map(e => (e === isle ? { ...isle, zone } as Element : e));
      expect([...locationsByZone(world)], JSON.stringify(zone)).toEqual(['isle']);
      expect(off(world), JSON.stringify(zone)).toEqual(['gela']);
    }
    expect([...locationsByZone(all, 'm')]).toEqual(['isle']);
    expect([...locationsByZone(all, 'other')]).toEqual([]);
    expect(placed(all)).toBe(true);
    expect(placed(all, 'gela')).toBe(false);
  });
  it('not by a Zone that is gone, not drawn, on no map that is here, or no Zone at all', () => {
    for (const world of [all.filter(e => e !== land), all.filter(e => e.type !== 'marker'), all.filter(e => e !== map),
      [map, land, isle, gela, mark('a', null, 3)], all.map(e => (e === isle ? { ...isle, zone: 'gela' } as Element : e))]) {
      expect(off(world).sort()).toEqual(['gela', 'isle']);
      expect(placed(world)).toBe(false);
    }
    expect(zoneOf(gela, new Map())).toBeNull();
  });
  it('the strand still asks for a place where the Zone or its Markers are only proposed', () => {
    const p = { x_review_proposed: { by: 'x' } };
    expect(placed(all.map(e => (e === land ? { ...land, ...p } as Element : e)))).toBe(false);
    expect(placed(all.map(e => (e.type === 'marker' ? { ...e, ...p } as Element : e)))).toBe(false);
    expect(placed(all.map(e => (e === map ? { ...map, ...p } as Element : e)))).toBe(false);
  });
  it('it is found from the list in the middle of its Zone, its own Pin first', () => {
    expect(locateTargetFor(all, 'isle', 'm')).toEqual({ x: 50, y: 50 });
    expect(locateTargetFor([...all, el('p', 'pin', { map_id: 'm', element_id: 'isle', x: 7, y: 8 })], 'isle', 'm')).toEqual({ x: 7, y: 8 });
    expect(locateTargetFor(all, 'land', 'm')).toEqual({ x: 50, y: 50 });
    expect(locateTargetFor(all, 'gela', 'm')).toBeNull();
  });
});
