/**
 * The way to a Pin on a map with no picture (DESIGN_MAPS.md §3.13): there is nothing round it to know it by but the area
 * it lies in, so that whole area is shown, clear of what lies over the map, and never closer than a Pin is shown
 * anywhere. In no area in sight, on a picture, or where the area does not fit even from as far off as the map goes, the
 * caller goes to the Pin itself, which so is always in sight.
 */
import L from 'leaflet';
import { getState } from '../../core/state';
import type { WorldMap } from '../../core/types';
import { storageToLeaflet } from '../../visualization/leaflet-2d/CoordinateUtils';
import { boxOf, type Point } from '../../visualization/leaflet-2d/ZoneGeometry';
import { withoutSnap } from './map-exact-view';
import type { MapTabCacheEntry } from './map-tab-cache';
import { hasPicture } from './map-wood';

/** How close a Pin is shown. */
export const PIN_ZOOM = 1;
/** Round the area: its hem or its shore, and its name under it. */
const AIR_PX = 28;
const STEP = 0.125;

export interface Rect { left: number; top: number; right: number; bottom: number }
interface Size { w: number; h: number }

/** The part of the pane beside everything `taken` in which a shape of this form can be drawn largest. */
export function roomBeside(pane: Size, taken: readonly Rect[], shape: Size): Rect {
  const largest = (r: Rect): number => Math.min((r.right - r.left) / Math.max(shape.w, 1), (r.bottom - r.top) / Math.max(shape.h, 1));
  const clear = (room: Rect, i: number): Rect => {
    const t = taken[i];
    if (!t) return room;
    if (t.left >= room.right || t.right <= room.left || t.top >= room.bottom || t.bottom <= room.top) return clear(room, i + 1);
    return [{ ...room, top: t.bottom }, { ...room, bottom: t.top }, { ...room, left: t.right }, { ...room, right: t.left }]
      .map(r => clear(r, i + 1)).reduce((a, b) => (largest(b) > largest(a) ? b : a));
  };
  return clear({ left: 0, top: 0, right: pane.w, bottom: pane.h }, 0);
}

/** What lies over the map with a press in it: the bar or a drawing's strip, a placement's line, the chips, the date, the zooms, the zones' list. */
const OVER = '.atlas-map-bar, .atlas-zone-draft-overlay, .atlas-map-placement-hint, .atlas-pin-filter-strip, .atlas-map-datebar, .atlas-map-hidden-line, .leaflet-control-zoom, .atlas-zones-dropdown-panel';

function takenOn(entry: MapTabCacheEntry): Rect[] {
  const pane = entry.container.getBoundingClientRect();
  return [...entry.wrapper.querySelectorAll(OVER)].map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0)
    .map(r => ({ left: r.left - pane.left, top: r.top - pane.top, right: r.right - pane.left, bottom: r.bottom - pane.top }));
}

/** Shows the smallest area in sight that this spot lies in, whole. False: there is none, it can't be, or the map has a picture. */
export function showItsArea(entry: MapTabCacheEntry, map: L.Map, spot: Point): boolean {
  const { elements } = getState().data;
  const on = elements.find((e): e is WorldMap => e.type === 'map' && e.id === entry.mapId);
  const outline = on && !hasPicture(on, elements) ? entry.zoneOverlay?.areaAround(spot) : null;
  const pane = { w: map.getSize().x, h: map.getSize().y };
  if (!outline || pane.w === 0 || pane.h === 0) return false;
  const box = boxOf(outline);
  const height = entry.manager.getConfig().canvasHeight;
  const bounds = L.latLngBounds(storageToLeaflet({ x: box.x0, y: box.y0 }, height), storageToLeaflet({ x: box.x1, y: box.y1 }, height));
  const room = roomBeside(pane, takenOn(entry), { w: box.x1 - box.x0, h: box.y1 - box.y0 });
  const [w, h] = [room.right - room.left - 2 * AIR_PX, room.bottom - room.top - 2 * AIR_PX];
  if (w <= 0 || h <= 0) return false;

  /** The area in the middle of its room, or as near to that as the map's own edge lets the view go; and whether it is clear there. */
  const viewAt = (zoom: number): { center: L.LatLng; clear: boolean } => {
    const off = L.point((room.left + room.right - pane.w) / 2, (room.top + room.bottom - pane.h) / 2);
    const wanted = map.unproject(map.project(bounds.getCenter(), zoom).subtract(off), zoom);
    const limited = (map as unknown as { _limitCenter(c: L.LatLng, z: number, b?: L.LatLngBoundsExpression): L.LatLng })._limitCenter(wanted, zoom, map.options.maxBounds);
    const corner = map.project(limited, zoom).subtract(L.point(pane.w / 2, pane.h / 2));
    const [a, b] = [bounds.getNorthWest(), bounds.getSouthEast()].map(ll => map.project(ll, zoom).subtract(corner));
    return { center: limited, clear: a.x >= room.left && b.x <= room.right && a.y >= room.top && b.y <= room.bottom };
  };
  const most = Math.min(PIN_ZOOM, map.getScaleZoom(Math.min(w / Math.max(box.x1 - box.x0, 1), h / Math.max(box.y1 - box.y0, 1)), 0));
  const least = map.getMinZoom();
  let zoom = Math.max(most, least);
  let view = viewAt(zoom);
  // The map's edge held the view, and the area lies under something: from further off it is clear.
  for (let z = zoom - STEP; !view.clear && z >= least; z -= STEP) {
    const next = viewAt(z);
    if (next.clear) { zoom = z; view = next; }
  }
  if (!view.clear) return false;
  withoutSnap(map, () => map.setView(view.center, zoom, { animate: true, duration: 0.4 } as L.ZoomPanOptions));
  return true;
}
