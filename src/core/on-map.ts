/**
 * Is a Location on a map? By a Pin of its own, or by its Zone (1.157.0): a Zone drawn on a map is where it lies, so
 * an island whose shore stands there is on it with no Pin in its middle. Pure.
 */
import type { Element, Zone } from './types';
import { linkIdOf } from './guide';
import { getZoneShape } from '../tabs/right/zone-derived';
import { incomingOf, linksOf, MAP_SPACE_TYPES, spatialMapOf, spatialOtherOf } from './world-links';

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The Zone a Location has as its own, or null: only one that is here. */
export function zoneOf(loc: Element | undefined, byId: ReadonlyMap<string, Element>): string | null {
  if (loc?.type !== 'location') return null;
  const id = linkIdOf((loc as unknown as Record<string, unknown>).zone);
  return id !== null && byId.get(id)?.type === 'zone' ? id : null;
}

/** The maps a Zone has a Marker on that can be drawn. `counts`: which Markers and maps count. */
export function mapsOfZones(elements: Iterable<Element>, counts: (el: Element) => boolean = () => true): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const e of elements) {
    if (e.type !== 'marker' || !counts(e)) continue;
    const [zone, map] = [spatialOtherOf(e), spatialMapOf(e)];
    const at = e as unknown as { x?: unknown; y?: unknown };
    if (!zone || !map || !finite(at.x) || !finite(at.y)) continue;
    const on = out.get(zone);
    if (on) on.add(map); else out.set(zone, new Set([map]));
  }
  return out;
}

/** Is this Location on some map here, by a Pin or by its Zone? A proposed one counts: a second Pin on its map is refused. */
export function isOnSomeMap(id: string, elements: readonly Element[]): boolean {
  if (locationsByZone(elements).has(id)) return true;
  const maps = new Set(elements.filter(e => e.type === 'map').map(e => e.id));
  return elements.some(e => e.type === 'pin' && spatialOtherOf(e) === id && maps.has(spatialMapOf(e) ?? ''));
}

/** The Locations that lie on some map by their Zone, or on this one. */
export function locationsByZone(elements: readonly Element[], mapId?: string): Set<string> {
  const locations = elements.filter(e => e.type === 'location' && linkIdOf((e as unknown as Record<string, unknown>).zone) !== null);
  if (locations.length === 0) return new Set();
  const maps = mapsOfZones(elements);
  const byId = new Map(elements.map(e => [e.id, e] as const));
  return new Set(locations.filter(l => {
    const on = maps.get(zoneOf(l, byId) ?? '');
    return !!on && (mapId === undefined ? [...on].some(m => byId.get(m)?.type === 'map') : on.has(mapId));
  }).map(l => l.id));
}

/**
 * The Zones Home's Picture leaves out (1.159.0): it draws what belongs together, and what is only drawn on a map
 * belongs to nothing yet. Of the Zones on a map here, `alone`: no link leads to it or from it; `standsFor`: it is the
 * own one of a Location the Picture draws (`drawn`), with that Location, which stands there for both. One that several
 * Locations have is no one's own, and stays; so does every Zone nobody has drawn.
 */
export function zonesOffPicture(elements: readonly Element[], drawn: ReadonlySet<string>): { alone: Element[]; standsFor: Map<string, string> } {
  const standsFor = new Map<string, string>();
  const byId = new Map(elements.map(e => [e.id, e] as const));
  const maps = mapsOfZones(elements);
  const zones = elements.filter(e => e.type === 'zone' && [...(maps.get(e.id) ?? [])].some(m => byId.get(m)?.type === 'map'));
  if (zones.length === 0) return { alone: [], standsFor };
  const having = new Map<string, string[]>();
  for (const e of elements) {
    const zone = zoneOf(e, byId);
    if (zone !== null) having.set(zone, [...(having.get(zone) ?? []), e.id]);
  }
  for (const { id } of zones) {
    const by = having.get(id) ?? [];
    if (by.length === 1 && drawn.has(by[0])) standsFor.set(id, by[0]);
  }
  const into = incomingOf(elements);
  const alone = zones.filter(z => !standsFor.has(z.id)
    && ![...(into.get(z.id)?.keys() ?? [])].some(from => !MAP_SPACE_TYPES.has(byId.get(from)?.type ?? ''))
    && linksOf(z, elements).length === 0);
  return { alone, standsFor };
}

/** The line under the Picture for the Zones left out of it, or null: "2 areas are only on the map." */
export function onlyOnMapLine(alone: readonly Element[]): string | null {
  const paths = alone.filter(z => getZoneShape(z as Zone) === 'line').length;
  const areas = alone.length - paths;
  const said = [[areas, 'area'], [paths, 'path']].filter(([n]) => n).map(([n, word]) => `${n} ${word}${n === 1 ? '' : 's'}`);
  return said.length === 0 ? null : `${said.join(' and ')} ${areas + paths === 1 ? 'is' : 'are'} only on the map.`;
}
