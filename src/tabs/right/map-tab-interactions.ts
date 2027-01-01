/**
 * Map-tab interaction wiring — extracted from map-tab.ts.
 *
 * Registers all the user-input handlers on a freshly-mounted map: leaflet
 * map/pin events (click, contextmenu, pin click/hover), the contextual
 * right-click create-pin flow, single-letter hotkeys, and drag-from-sidebar
 * drop. Construction + lifecycle (manager init, background, camera restore,
 * zone-overlay creation) stays in mountMapTab; this module is purely the
 * "wire the gestures" phase, called once after the overlay is mounted.
 *
 * Every handler closes over the deps object — the same variables it captured
 * inline before the extraction, so behavior is preserved by construction.
 */

import { typeName } from '../../core/type-words';
import { getState, patchSlice } from '../../core/state';
import { getActiveStore, patchElementsFrom } from '../../core/active-store';
import { HOW_TO_MOVE_MS, isCoarsePointer, pinPlacedLine } from '../../core/pointer';
import { worldIsViewOnly } from '../../core/view-only';
import { refreshElementsAfterWrite, requestPushIfLinked } from '../../sync/sync-attach';
import { leafletToStorage } from '../../visualization/leaflet-2d/CoordinateUtils';
import { Leaflet2DManager } from '../../visualization/leaflet-2d/Leaflet2DManager';
import type { PinClickEvent } from '../../visualization/leaflet-2d/types';
import type { Pin } from '../../core/types';
import { ToastManager } from '../../ui/toast-manager';
import { ElementCreateModal } from '../../ui/element-create-modal';
import { openOnMap } from './map-open';
import { buildPinTooltipHtml } from './map-tab-tooltip';
import { lastWasFinger } from '../../core/last-pointer';
import { clampToCanvas, mapOnScreen } from './map-tab-pin-drag';
import { pressedBesideMap } from './map-edge';
import { handMarkFor } from '../../core/layout-recipe';
import type { MapTabCacheEntry } from './map-tab-cache';
import { revealPinsOnMap } from './map-tab-pins';
import { showWhoIsThere } from './standing-pins';
import { setLayerHidden } from './map-layer-switches';
import { putLocationAt, reportPinFailure, writePinAt } from './map-put-location';
import { startDrawing, placeMarkerAt, getActiveDraft } from './zone-drawing';
import { askAfterPin, placedFromBar } from './map-after-bar';
import { isEditing, getEditingMapId, isMidDragSuppression } from './zone-edit-mode';

/** A Pin stands: on a touch screen with how to move it, long enough to read. In an area to be asked about, the bar says it. */
const sayPinPlaced = (entry: MapTabCacheEntry, toasts: ToastManager, elementId: string): void => {
  if (!askAfterPin(entry, toasts, elementId)) toasts.success(pinPlacedLine(), isCoarsePointer() ? HOW_TO_MOVE_MS : undefined);
};

export interface MapInteractionDeps {
  entry: MapTabCacheEntry;
  manager: Leaflet2DManager;
  container: HTMLElement;
  tooltip: HTMLElement;
  width: number;
  height: number;
  mapId: string;
  toasts: ToastManager;
}

type At = { clientX: number; clientY: number };

/** The pin whose name a press landed on, by its id. None while the tour waits for its pin: a press then leads nowhere. */
export function pinNamedUnder(entry: MapTabCacheEntry, e: At): string | null {
  if (document.body.classList.contains('atlas-tour-pinstep')) return null;
  return entry.manager.pinNamedAt(e.clientX, e.clientY)?.id ?? null;
}

/** What the name under a press names, a pin's before a zone's. Inside another zone a zone's name is the map's lettering: that zone hears the press. */
function namedUnder(entry: MapTabCacheEntry, e: At): { pin?: string; zone?: string } | null {
  if (document.body.classList.contains('atlas-tour-pinstep')) return null;
  const pin = pinNamedUnder(entry, e);
  if (pin) return { pin };
  const zone = entry.zoneOverlay?.zoneNamedAt(e.clientX, e.clientY);
  return zone ? { zone } : null;
}

function openNamed(entry: MapTabCacheEntry, e: At): void {
  const named = namedUnder(entry, e);
  if (named?.pin) openPin(named.pin);
  else if (named?.zone) openOnMap(named.zone);
}

export function openPin(pinId: string): void {
  const pin = getState().data.elements.find((e): e is Pin => e.type === 'pin' && e.id === pinId);
  if (pin) openOnMap(pin.element_id);
}

/**
 * ONE ELEMENT, ONE PIN, ONE MAP. The store refuses a duplicate, and
 * that refusal is an ordinary explainable outcome, not a bug — so it gets its
 * own sentence. Reporting it as "Failed to place pin" would read as breakage
 * for a rule the user simply cannot see.
 */
export function wireMapInteractions(deps: MapInteractionDeps): void {
  const { entry, manager, container, tooltip, width, height, mapId, toasts } = deps;

  let placing = false; // a Pin is being written: a second quick press asks for no second one
  // Map click → if drawing mode is active, place a marker. Else if zone
  // edit mode is active on this map, insert a marker at the click point
  // (ZC8). Else if pin placement is active, drop a pin. Drawing wins first
  // (most recent gesture); edit insert comes next; pin placement last.
  manager.on('map-click', async (ev) => {
    const draft = getActiveDraft();
    // A placement asked for while a shape is in hand takes its press first; the shape waits.
    if (draft && draft.mapId === mapId && !getState().ui.pinPlacement) {
      placeMarkerAt(ev.point, width, height);
      return;
    }
    // Edit-mode click on map background → deselect, which causes
    // syncEditMode (state subscriber) to commit + tear down the edit
    // session. Inserts on a segment now come exclusively from the segment
    // overlay's own click handler — clicking outside any segment means
    // "exit edit," matching the click-outside-to-deselect mental model.
    // (Before: clicked anywhere → inserted near nearest segment.
    // That surprised users trying to deselect by clicking the canvas.)
    // Drag-suppression check still applies: the mouseup that ENDS a drag
    // can fire as a map-click; swallow it so dragging doesn't accidentally
    // deselect.
    if (isEditing() && getEditingMapId() === mapId) {
      if (isMidDragSuppression()) return;
      const ui = getState().ui;
      if (ui.selectedElementId) {
        patchSlice('ui', { ...ui, selectedElementId: null });
      }
      return;
    }
    const placement = getState().ui.pinPlacement;
    if (!placement) {
      openNamed(entry, ev.originalEvent.originalEvent);
      return;
    }
    // A view-only world takes no pin (conv. 149).
    if (worldIsViewOnly()) return;
    if (pressedBesideMap(entry, ev.point, { width, height }, toasts)) return;
    if (placement.elementId === null) {
      if (placement.mapId === entry.mapId) await putLocationAt(entry, ev.point, { width, height }, toasts);
      return;
    }
    // Imageless maps accept pins — the flat canvas has stored
    // width/height, so the coordinate space is as stable as an image's
    // (DESIGN_MAPS.md §4.2). No image gate.
    if (placing) return;
    placing = true;
    try {
      const store = getActiveStore();
      if (!store) return;
      const hand = handMarkFor(mapOnScreen(entry.mapId)); // the Map as seen at the press, read before any await
      // Resolve element_type from the pinned element. The OW server rejects
      // pin CREATE with 400 ("element_type must be provided when element_id
      // is specified") if this field is absent. Look it up from state cache;
      // fall back to a store read if not cached.
      const cached = getState().data.elements.find(e => e.id === placement.elementId);
      const pinned = cached ?? await store.getElement(placement.elementId);
      if (!pinned) {
        toasts.error('That element is not in this world any more, so it cannot be pinned.');
        return;
      }
      // Tour beat: a placement in the tour world adopts the bundle
      // pin's identity (locked name + id — the reveal/heal handle) at the
      // user's own coordinates. The class check keeps the tour chunk out of
      // ordinary sessions; tourPinBake itself re-verifies the tour world.
      const tourMod = document.body.classList.contains('atlas-touring')
        ? await import('../../tour/tour-engine') : null;
      const bake = tourMod ? await tourMod.tourPinBake(placement.elementId, entry.mapId) : null;
      await store.createPin({
        map_id: entry.mapId,
        element_id: placement.elementId,
        element_type: pinned.type,
        x: clampToCanvas(Math.round(ev.point.x), width),
        y: clampToCanvas(Math.round(ev.point.y), height),
        ...hand,
        ...(bake ?? {}),
      });
      const here = patchElementsFrom(store, await store.listElements());
      patchSlice('ui', { ...getState().ui, pinPlacement: null }); // the armed placement is the old world's element: always cleared
      if (!here) return; // the world switched during the write: the push and the toast belong to the world on screen now
      setLayerHidden(entry, 'pins', false); // one just placed is seen
      requestPushIfLinked();
      if (!placedFromBar(placement)) sayPinPlaced(entry, toasts, placement.elementId);
      // (The bespoke `notifyTourPinPlaced()` call was removed: the
      // tour bar subscribes to core state now, so the `patchSlice('data')`
      // above re-renders it like any other world change. That coupling was
      // the reason to subscribe — every future gated beat would have needed
      // its own notify threaded into a room that should not know the tour
      // exists.)
    } catch (err) {
      reportPinFailure(err, toasts, 'create pin failed');
    } finally {
      placing = false;
    }
  });

  // Pin right-click → toggle ghost pins around it (DESIGN_MAPS.md §3.8).
  // In the air round a name that is its Pin, another name's letters come first.
  const his = (ev: PinClickEvent): At | null => { const at = ev.originalEvent.originalEvent; return manager.pressIsHis(ev.pin, at.clientX, at.clientY) ? null : at; };
  manager.otherNameAt = (x, y) => entry.zoneOverlay?.zoneNamedAt(x, y) !== undefined;
  manager.on('pin-contextmenu', (ev) => { const at = his(ev); showWhoIsThere(entry, (at && pinNamedUnder(entry, at)) ?? ev.pin.id); });

  // Pin click → navigate to that element's detail. The active map tab
  // stays put — explicit map navigation lives in the element-detail top
  // bar (DESIGN_MAPS.md §3.5/§3.6).
  manager.on('pin-click', (ev) => { const at = his(ev); if (at) openNamed(entry, at); else openPin(ev.pin.id); });

  // A name that opens something looks like it (the mouse only; asked once a frame).
  let asked = 0;
  manager.getMap()?.on('mousemove', (e) => {
    if (asked) return;
    const oe = e.originalEvent;
    asked = requestAnimationFrame(() => {
      asked = 0;
      container.classList.toggle('is-over-pin-name', !getState().ui.pinPlacement && !getActiveDraft() && !isEditing() && !!namedUnder(entry, oe));
    });
  });

  // Pin hover → floating tooltip.
  manager.on('pin-hover', (ev) => {
    if (lastWasFinger()) return; // a finger hovers over nothing: the browser says so after a tap, and nothing would ever take the box away
    const pin = getState().data.elements.find((e): e is Pin => e.type === 'pin' && e.id === ev.pin.id);
    const el = pin ? getState().data.elements.find(e => e.id === pin.element_id) : null;
    if (!el) return;
    const oe = ev.originalEvent.originalEvent as MouseEvent;
    const rect = container.getBoundingClientRect();
    tooltip.innerHTML = buildPinTooltipHtml(el);
    tooltip.style.display = 'block';
    tooltip.style.left = `${oe.clientX - rect.left + 12}px`;
    tooltip.style.top = `${oe.clientY - rect.top + 12}px`;
  });
  manager.on('pin-hover-end', () => { tooltip.style.display = 'none'; });

  // Right-click empty map → contextual element-create + drop pin at click point.
  manager.getMap()?.on('contextmenu', async (e) => {
    // A view-only world offers no New pin: the browser's own menu stays (conv. 149).
    if (worldIsViewOnly()) return;
    (e.originalEvent as MouseEvent).preventDefault();
    // While one draws or places, a finger that rests before it moves opens nothing.
    if (getActiveDraft()?.mapId === mapId || getState().ui.pinPlacement) return;
    const latlng = (e as any).latlng;
    if (!latlng) return;
    // Block during zone edit mode (found in Titus's smoke test). Creating a
    // pin via right-click WHILE editing a zone tore down the edit overlay
    // without confirming changes (the modal-open path triggered a stray
    // exitEditMode-without-cancel). Refuse cleanly with a toast so the
    // user has to exit edit explicitly first.
    if (isEditing() && getEditingMapId() === entry.mapId) {
      toasts.info('Finish zone edit first (Done or Esc)');
      return;
    }
    const point = leafletToStorage(latlng, height);
    if (pressedBesideMap(entry, point, { width, height }, toasts)) return;

    const writePin = (elementId: string, elementType: string): Promise<void> => writePinAt(entry, point, { width, height }, elementId, elementType);

    const modal = new ElementCreateModal(toasts, {
      // 'map' and 'zone' are hidden in this contextual flow — pins don't
      // target maps (DESIGN_MAPS.md §1.4), and zones are constructed via
      // markers, never pinned. Excluding from the type grid AND the place-
      // existing autocomplete (the matcher filters by selected category).
      excludeTypes: ['map', 'zone'],
      title: 'New pin',
      staysOnLastType: true,
      // NPM (DESIGN_MAPS.md §3.7) — TAB on a name prefix accepts an existing
      // element of the current category; Place drops a pin for that element
      // instead of creating a new one.
      enablePlaceExisting: true,
      onCreated: async (elementId, elementType) => {
        try {
          await writePin(elementId, elementType);
          sayPinPlaced(entry, toasts, elementId);
        } catch (err) {
          reportPinFailure(err, toasts, 'contextual pin create failed');
        }
      },
      onPlaceExisting: async (elementId, elementType) => {
        try {
          await writePin(elementId, elementType);
          sayPinPlaced(entry, toasts, elementId);
        } catch (err) {
          reportPinFailure(err, toasts, 'place existing pin failed');
        }
      },
    });
    modal.open();
  });

  // Map-tab single-letter hotkeys (only fire while focus is inside the map
  // canvas — container.tabIndex=0 makes it focusable; clicks on the canvas
  // grab focus). Bare letters here would otherwise hijack typing if dispatched
  // globally; scoping to the container keeps them safe.
  container.tabIndex = 0;
  container.addEventListener('keydown', (e) => {
    // No modifier and not typing into a child input (the toolbar has none,
    // but be defensive against future markup).
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;

    switch (e.key.toLowerCase()) {
      case 'f':
        e.preventDefault();
        // Match the toolbar's fit-to-image button: fit the whole canvas, not
        // visible pins. fitBounds() fits pins → silent no-op with 0 pins,
        // max-zoom with 1 pin.
        manager.fitToCanvas();
        break;
      case 'z':
        // A view-only world draws no zone, so z and l stay plain keys (conv. 149).
        if (worldIsViewOnly()) break;
        e.preventDefault();
        // While a drawn shape is asked its name, a letter that misses the field turns nothing.
        if (!getActiveDraft()?.asking) startDrawing(entry, 'polygon', toasts);
        break;
      case 'l':
        if (worldIsViewOnly()) break;
        e.preventDefault();
        if (!getActiveDraft()?.asking) startDrawing(entry, 'line', toasts);
        break;
    }
  });

  // Drag-from-sidebar → drop creates a pin (DESIGN_MAPS.md §8). The
  // sidebar's elements list marks rows as draggable and sets a custom
  // MIME payload `application/x-atlas-element` with `{id, type}`. Drop
  // fires on the map container; project the drop point into image coords
  // and write a pin.
  container.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes('application/x-atlas-element')) return;
    // A view-only world is no drop target, so no drop fires (conv. 149).
    if (worldIsViewOnly()) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    container.classList.add('atlas-map-drop-target');
  });
  container.addEventListener('dragleave', (e) => {
    const related = e.relatedTarget as Node | null;
    if (related && container.contains(related)) return;
    container.classList.remove('atlas-map-drop-target');
  });
  container.addEventListener('drop', async (e) => {
    container.classList.remove('atlas-map-drop-target');
    const raw = e.dataTransfer?.getData('application/x-atlas-element');
    if (!raw) return;
    e.preventDefault();
    let payload: { id?: string; type?: string };
    try {
      payload = JSON.parse(raw);
    } catch {
      return;
    }
    if (!payload.id || !payload.type) return;
    // Defensive: zones and maps can never be pin targets (sidebar dragstart
    // already refuses both, but a future drag source could bypass that —
    // gate at the drop site too so the rule lives where pins are created).
    if (payload.type === 'zone' || payload.type === 'map') {
      toasts.info(`${typeName(payload.type, { many: true })} cannot be pinned`);
      return;
    }
    const lMap = manager.getMap();
    if (!lMap) return;
    // DragEvent extends MouseEvent; Leaflet's mouseEventToLatLng accepts it.
    const latlng = lMap.mouseEventToLatLng(e);
    const point = leafletToStorage(latlng, height);
    if (pressedBesideMap(entry, point, { width, height }, toasts)) return;
    try {
      const store = getActiveStore();
      if (!store) return;
      const hand = handMarkFor(mapOnScreen(entry.mapId)); // the Map as seen at the press, read before any await
      // Tour beat: the map step's copy offers BOTH gestures ("clicking
      // the + pin icon ... or dragging him in from the sidebar"), but only the
      // click path adopted the bundle pin's identity — a dragged-in pin was an
      // ordinary nameless pin that could never satisfy hasRef(TOUR_PIN_REF),
      // and with the element then pinned, +pin hid and the user was STUCK.
      // Same bake, same guard shape as the placement path above.
      const tourMod = document.body.classList.contains('atlas-touring')
        ? await import('../../tour/tour-engine') : null;
      const bake = tourMod ? await tourMod.tourPinBake(payload.id, entry.mapId) : null;
      revealPinsOnMap(entry.mapId, payload.id);
      await store.createPin({
        map_id: entry.mapId,
        element_id: payload.id,
        element_type: payload.type,
        x: clampToCanvas(Math.round(point.x), width),
        y: clampToCanvas(Math.round(point.y), height),
        ...hand,
        ...(bake ?? {}),
      });
      await refreshElementsAfterWrite(store);
      sayPinPlaced(entry, toasts, payload.id);
    } catch (err) {
      reportPinFailure(err, toasts, 'drag-drop create pin failed');
    }
  });
}
