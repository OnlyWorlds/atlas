/**
 * Which Pins need no sign (DESIGN_MAPS.md §3.15): a wood is seen by its trees, and the sign on its middle only said that
 * it is a Location. So a Pin is its name alone where its Location has an area of its own in sight on this map, the Pin
 * lies inside it, and the area says what it is: by its kind, or by the green of a wood. A plain area, a territory and a
 * landmass say how much belongs to a Location and not what stands there, so a city with its land drawn round it keeps
 * its sign. So does a Location by a road or a track, which is a line and gives no middle to write in; by an area that is
 * hidden; outside its area, where the Pin marks a spot of its own; and one that shares the Zone with another Location,
 * since that Zone is no one's own. Nothing is written: it is worked out anew at every sync, and the sign is back when
 * the area goes. Pure.
 */
import { isWoodColour } from '../tabs/right/map-wood';
import { pointInPolygon, type Point } from '../visualization/leaflet-2d/ZoneGeometry';
import { zoneKindOf, type InkKind } from './map-ink';
import { zoneOf } from './on-map';
import type { Element, Pin, Zone } from './types';

const SEEN_FOR_ITSELF: ReadonlySet<InkKind | undefined> = new Set<InkKind>(['forest', 'marsh', 'range', 'desert', 'lake', 'sea']);

/** The area shows what it is: no sign has to say that something is there. */
export const saysWhatItIs = (zone: Zone): boolean => SEEN_FOR_ITSELF.has(zoneKindOf(zone.subtype)) || isWoodColour(zone.atlas_color);

/** By Pin, the Zone its name lies in. `areaOf`: a Zone's outline where it is an area in sight on this map, else null. */
export function pinsByName(pins: readonly Pin[], byId: ReadonlyMap<string, Element>, areaOf: (zoneId: string) => readonly Point[] | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const pin of pins) {
    const zone = zoneOf(byId.get(pin.element_id), byId);
    if (zone === null || !saysWhatItIs(byId.get(zone) as Zone)) continue;
    const ring = areaOf(zone);
    if (ring && ring.length > 2 && pointInPolygon({ x: pin.x, y: pin.y }, ring as Point[])) out.set(pin.id, zone);
  }
  if (out.size === 0) return out;
  const having = new Map<string, number>();
  for (const el of byId.values()) {
    const zone = zoneOf(el, byId);
    if (zone !== null) having.set(zone, (having.get(zone) ?? 0) + 1);
  }
  for (const [pin, zone] of out) if (having.get(zone)! > 1) out.delete(pin);
  return out;
}
