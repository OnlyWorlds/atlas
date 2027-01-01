/**
 * Pin drag + drag-to-delete trash zone behavior.
 *
 * Extracted from map-tab.ts. `enablePinDrag(entry, marker, pinId)` wires the
 * three Leaflet marker events (dragstart / drag / dragend) onto a pin marker:
 * - dragstart: reveal trash zone, hide hover tooltip (tooltip's mouseout
 *   never fires during a drag, so it would hang after delete otherwise)
 * - drag: live-update `data-hover` on trash zone as the hand passes over it
 * - dragcut: the carry was cut short; the trash goes, nothing is written
 * - dragend: drop on trash → deletePin; drop elsewhere → updatePin coords
 *
 * Also exports `clampToCanvas` — used by every pin-write path (placement-
 * banner click, contextual right-click, drag-drop from sidebar, drag-move).
 */

import { getState, patchSlice } from '../../core/state';
import { leafletToStorage } from '../../visualization/leaflet-2d/CoordinateUtils';
import { getActiveStore, patchElementsFrom } from '../../core/active-store';
import { worldIsViewOnly } from '../../core/view-only';
import { refreshElementsAfterWrite, requestPushIfLinked } from '../../sync/sync-attach';
import type { MapTabCacheEntry } from './map-tab-cache';
import { showProblem } from '../../ui/problem-fixes';
import { handMarkFor } from '../../core/layout-recipe';
import { LABEL_CULLED_CLASS, scheduleLabelDensity } from './map-label-density';
import { nearestOnRing, pointInPolygon } from '../../visualization/leaflet-2d/ZoneGeometry';

/**
 * Clamp a pin coord to [0, max]. Defense-in-depth alongside Leaflet's
 * maxBounds (DESIGN_MAPS.md §4.1) — guarantees no stored pin coord is
 * outside the map's canvas, regardless of where the click event actually
 * fired (Leaflet maxBounds restricts panning but isn't 100% reliable at
 * every zoom level and on all input devices).
 */
export function clampToCanvas(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > max) return max;
  return value;
}

/**
 * The Map a hand placement lands on, as the person sees it at the press: the mark a placement writes
 * (`handMarkFor`, the map-space profile's rule 10) is read from it.
 */
export function mapOnScreen(mapId: string): { x_layout?: unknown } | undefined {
  return getState().data.elements.find((e) => e.id === mapId && e.type === 'map') as { x_layout?: unknown } | undefined;
}

export function enablePinDrag(entry: MapTabCacheEntry, marker: any, pinId: string): void {
  // A view-only world's pins stay put: no move, no trash (conv. 149).
  if (worldIsViewOnly()) return;
  try {
    if (marker.dragging) marker.dragging.enable();
    else marker.options.draggable = true;
  } catch { /* noop */ }
  const height = entry.manager.getConfig().canvasHeight;

  // Reveal the trash drop-zone when drag starts; live-track hover so it
  // highlights as the user passes over it; on drop, decide between delete
  // (over zone) or move (anywhere else). Also hide the hover tooltip — if
  // the user starts a drag with the tooltip showing, no mouseout fires
  // during the drag and the tooltip would hang after delete (a smoke
  // note from Titus).
  let cut = false;
  marker.on('dragstart', () => {
    cut = false;
    entry.trashZone.setAttribute('data-active', 'true');
    entry.trashZone.setAttribute('data-hover', 'false');
    entry.tooltip.style.display = 'none';
    nameIt();
  });

  // A dashed line goes back to where it came from: a name's to the area that says whose it is, while it is out of it.
  const reach = (): void => {
    const pin = entry.manager.getPin?.(pinId), spot = pin && entry.manager.spotInHand(pinId);
    if (!pin || !spot) return;
    if (!pin.byName) { entry.manager.lineFromHand(pinId, entry.manager.spotBefore(pinId)); return; }
    const ring = entry.zoneOverlay?.getOutline(pin.byName.zone) ?? [];
    entry.manager.lineFromHand(pinId, ring.length < 3 || pointInPolygon(spot, ring) ? null : nearestOnRing(spot, ring));
  };
  // Its name goes along, and shows in the hand though there was no room for it.
  const nameIt = (): void => { entry.manager.getPin?.(pinId)?.label?.getElement()?.classList.remove(LABEL_CULLED_CLASS); };
  marker.on('lifted', nameIt);
  const noLine = (): void => { entry.manager.lineFromHand?.(pinId, null); };

  // Where the hand is. A Pin is thrown away by that alone: its spot may be elsewhere, and a name's place is the map's.
  let held: { clientX: number; clientY: number } | null = null;
  marker.on('drag', (e?: { originalEvent?: MouseEvent | TouchEvent }) => {
    const at = e?.originalEvent;
    reach();
    if (at) held = 'touches' in at ? at.touches[0] ?? held : at;
    if (entry.trashZone.getAttribute('data-active') !== 'true') return;
    entry.trashZone.setAttribute('data-hover', String(overTrash(entry, held)));
  });

  // Ended with nobody letting go: the manager has put the Pin back, and nothing is written.
  marker.on('dragcut', () => {
    cut = true;
    held = null;
    noLine();
    entry.trashZone.setAttribute('data-active', 'false');
    entry.trashZone.setAttribute('data-hover', 'false');
    scheduleLabelDensity(entry);
  });
  // No pass moved its name while it was held.
  marker.on('letgo', () => { noLine(); scheduleLabelDensity(entry); });

  marker.on('dragend', async () => {
    if (cut) return; // the hand only trembled: the Pin is where it was
    const latlng = marker.getLatLng();
    const droppedOnTrash = overTrash(entry, held);
    held = null;
    noLine();
    // Always hide the zone — drag is over either way. Tooltip stays hidden
    // (the dragstart already cleared it); we keep it down here defensively
    // in case some marker variant skipped dragstart.
    entry.trashZone.setAttribute('data-active', 'false');
    entry.trashZone.setAttribute('data-hover', 'false');
    entry.tooltip.style.display = 'none';

    try {
      const store = getActiveStore();
      if (!store) return;
      const hand = handMarkFor(mapOnScreen(entry.mapId)); // the Map as seen at the press, read before any await

      if (droppedOnTrash) {
        await store.deletePin(pinId);
        const elements = await refreshElementsAfterWrite(store);
        // No toast — the visual zone + the disappearance of the marker are
        // the feedback. Could surface "pin deleted" via toastManager if
        // Titus wants extra confirmation, but the action is its own UX.
        return;
      }

      const point = leafletToStorage(latlng, height);
      const dragCanvasH = entry.manager.getConfig().canvasHeight;
      const dragCanvasW = entry.manager.getConfig().canvasWidth;
      await store.updatePin(pinId, {
        x: clampToCanvas(Math.round(point.x), dragCanvasW),
        y: clampToCanvas(Math.round(point.y), dragCanvasH),
        ...hand,
      });
      if (!patchElementsFrom(store, await store.listElements())) return; // the world switched: no push for the screen's world
      // Local write succeeded — schedule autosave. Without this, dragged pins
      // never propagate server-side until another folder edit triggers a push
      // (or the user manually clicks sync). Parity with map-click + contextual-
      // create handlers above.
      requestPushIfLinked();
    } catch (err) {
      console.error('[map-tab] pin drag persist failed:', err);
      // Was silent: the pin stayed where it was dropped though nothing was
      // saved.
      showProblem(err, { doing: droppedOnTrash ? 'deleting the pin' : 'moving the pin' });
    }
  });
}

/** Whether the hand is over the trash. Both are in the window's own pixels. */
function overTrash(entry: MapTabCacheEntry, hand: { clientX: number; clientY: number } | null): boolean {
  if (!hand) return false;
  const r = entry.trashZone.getBoundingClientRect();
  return hand.clientX >= r.left && hand.clientX <= r.right && hand.clientY >= r.top && hand.clientY <= r.bottom;
}
