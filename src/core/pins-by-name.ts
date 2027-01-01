/**
 * Which Pins need no sign (DESIGN_MAPS.md §3.15): a wood is seen by its trees, and the sign on its middle only said that
 * it is a Location. So a Pin whose Location has an area of its own in sight on this map, with the Pin inside it, is its
 * name alone. A road or a track is a line and gives no middle to write in; an area that is hidden shows nothing; and a
 * Pin that lies outside its area marks a spot of its own: each of these keeps its sign. Nothing is written: it is worked
 * out anew at every sync, so the sign is back when the area goes. Pure.
 */
import { pointInPolygon, type Point } from '../visualization/leaflet-2d/ZoneGeometry';
import { zoneOf } from './on-map';
import type { Element, Pin } from './types';

/** By Pin, the Zone its name lies in. `areaOf`: a Zone's outline where it is an area in sight on this map, else null. */
export function pinsByName(pins: readonly Pin[], byId: ReadonlyMap<string, Element>, areaOf: (zoneId: string) => readonly Point[] | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const pin of pins) {
    const zone = zoneOf(byId.get(pin.element_id), byId);
    const ring = zone === null ? null : areaOf(zone);
    if (zone !== null && ring && ring.length > 2 && pointInPolygon({ x: pin.x, y: pin.y }, ring as Point[])) out.set(pin.id, zone);
  }
  return out;
}
