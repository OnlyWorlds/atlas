/**
 * "What is The island?" (DESIGN_MAPS.md §3.10), the pure rules: for which area and which Location the question stands,
 * and which Location the first answer makes of the area. `tabs/right/map-area-question.ts` writes it.
 *
 * What one draws is a Zone, and a Pin inside its outline is only where two things are drawn. Whether the area is
 * somewhere one can go, with that Location in it, only the person can say.
 */
import type { Element, Zone } from './types';
import { isFilled, linkIdOf, newestEditFirst } from './guide';
import { isHiddenMark } from './hidden-mark';
import { isProposed } from './review-mark';
import { spatialMapOf, spatialOtherOf } from './world-links';
import { getZoneShape, markersForZoneOnMap, partitionZonesAndMarkers } from '../tabs/right/zone-derived';
import { pointInPolygon, type Point } from '../visualization/leaflet-2d/ZoneGeometry';

const field = (el: Element | undefined, name: string): unknown => (el as unknown as Record<string, unknown> | undefined)?.[name];
const finite = (p: { x?: unknown; y?: unknown }): boolean => Number.isFinite(p.x) && Number.isFinite(p.y);

/** Two names as the search of what to put on a map compares them (`element-picker-modal.ts`). */
export const sameName = (a: string, b: string): boolean => a.trim() !== '' && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Proposed and not accepted, or hidden: no plain part of the world, and the Picture draws neither. */
const setApart = (el: Element): boolean => isProposed(el) || isHiddenMark(el);

/** The Location that has this Zone as its own, whoever gave it. */
export const locationOfZone = (zoneId: string, elements: readonly Element[]): Element | undefined =>
  elements.find(e => e.type === 'location' && linkIdOf(field(e, 'zone')) === zoneId);

/** The Location a press on this area opens: the one Location that has it as its own, neither proposed nor hidden; null where none or several do. */
export function locationShownBy(zoneId: string, elements: readonly Element[]): Element | null {
  const own = elements.filter(e => e.type === 'location' && linkIdOf(field(e, 'zone')) === zoneId && !setApart(e));
  return own.length === 1 ? own[0] : null;
}

/** Does a spot lie inside an area's outline, whatever its shape? */
export const insideOutline = (spot: Point, outline: Point[]): boolean => pointInPolygon(spot, outline);

/** How large an outline is, to tell the harbour from the island it is on. */
const sizeOf = (o: readonly Point[]): number =>
  Math.abs(o.reduce((sum, p, i) => { const q = o[(i + 1) % o.length]; return sum + p.x * q.y - q.x * p.y; }, 0)) / 2;

/** What came onto the map: an area just kept, or a Location's Pin just put down. */
export type CameOntoMap = { area: string } | { location: string };

export interface AskedBy {
  mapId: string;
  /** Answered "Only an area" in this browser. */
  settled(zoneId: string): boolean;
  /** This person may write a link on it. */
  may(location: Element): boolean;
  /** The area is in sight: nobody is asked about one the map hides. */
  seen(zoneId: string): boolean;
  /** The strand's Location, which comes first of several in one area. */
  first: string | null;
  /** The Location an earlier press made of the area, whose Zone it may be: only the link up to it is missing. */
  made?: string;
}

/**
 * The area and the Location the question stands for, or null. An area with a name, no Location's Zone yet and not
 * answered; a Location, neither proposed nor hidden, whose Pin lies inside its outline, that lies in no other and doesn't bear the area's own name
 * (then it is that Location). A Location in several areas is asked about the smallest, an area with several Locations
 * about the strand's, else the one last touched.
 */
export function areaQuestion(came: CameOntoMap, elements: readonly Element[], by: AskedBy): { zone: Element; location: Element } | null {
  const byId = new Map(elements.map(e => [e.id, e] as const));
  const pins = elements.filter(e => e.type === 'pin' && spatialMapOf(e) === by.mapId && finite(e as { x?: unknown }))
    .flatMap(p => {
      const location = byId.get(spatialOtherOf(p) ?? '');
      if (location?.type !== 'location' || ('location' in came && location.id !== came.location)) return [];
      return isFilled(field(location, 'parent_location')) || setApart(location) || !by.may(location) ? [] : [{ location, at: p as unknown as Point }];
    });
  if (pins.length === 0) return null;
  const { zones, markers } = partitionZonesAndMarkers(elements as Element[]);
  const taken = new Set(elements.flatMap(e => (e.type === 'location' && e.id !== by.made ? [linkIdOf(field(e, 'zone'))] : [])));
  const here = new Set(markers.filter(m => m.map_id === by.mapId).map(m => m.zone_id));
  const asks = (z: Zone): boolean => ('area' in came ? z.id === came.area : by.seen(z.id))
    && here.has(z.id) && (z.name ?? '').trim() !== '' && getZoneShape(z) === 'polygon' && !taken.has(z.id) && !by.settled(z.id);
  const found = zones.filter(asks).flatMap(zone => {
    const outline: Point[] = markersForZoneOnMap(zone.id, by.mapId, markers).filter(finite);
    const inside = new Set(pins.filter(p => !sameName(p.location.name ?? '', zone.name) && insideOutline(p.at, outline)).map(p => p.location));
    if (inside.size === 0) return [];
    const location = [...inside].sort((a, b) => Number(b.id === by.first) - Number(a.id === by.first) || newestEditFirst(a, b))[0];
    return [{ zone: zone as Element, location, size: sizeOf(outline) }];
  }).sort((a, b) => a.size - b.size);
  return found.length > 0 ? { zone: found[0].zone, location: found[0].location } : null;
}

/**
 * May `outer` hold `inner`? Not itself, not one that lies in it at any step up, and not one whose own way up is a ring
 * already: whoever walks up from `inner` must come to an end.
 */
export function mayHold(outer: string, inner: string, elements: readonly Element[]): boolean {
  const byId = new Map(elements.map(e => [e.id, e] as const));
  const seen = new Set<string>();
  for (let at: string | null = outer; at !== null; at = linkIdOf(field(byId.get(at), 'parent_location'))) {
    if (at === inner || seen.has(at)) return false;
    seen.add(at);
  }
  return true;
}

/**
 * The Location of the area's name that is taken instead of making a twin: only where exactly one has the name, and it
 * has no Zone, is neither proposed nor hidden, may be written and may hold the Location that is to lie in it. Null: a new one is made.
 */
export function namesake(zone: Element, inner: string, elements: readonly Element[], may: (el: Element) => boolean): Element | null {
  const named = elements.filter(e => e.type === 'location' && sameName(e.name ?? '', zone.name ?? ''));
  const [one] = named;
  return named.length === 1 && !isFilled(field(one, 'zone')) && !setApart(one) && may(one) && mayHold(one.id, inner, elements) ? one : null;
}
