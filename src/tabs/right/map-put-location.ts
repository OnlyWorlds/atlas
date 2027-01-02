/**
 * Laying Locations out on a map by hand (the toolbar's "Put a Location here"). One press arms the map; each
 * press on it then asks which Location stands there, by a search of those not on this map yet, or a new one by
 * the name typed. With one alone left the line over the map names it and a press puts it there, and the laying out is
 * over with it, unless Another one was pressed (map-left-to-put.ts). Else it stays armed for the next, until Done,
 * Escape, the button again, or another map or world.
 * The waiting state is `ui.pinPlacement` with no element, so the cursor, the line over the map, Escape and what
 * a zone's click does are the ones a single pin's placement has (map-placement-hint.ts).
 */
import { getState, patchSlice } from '../../core/state';
import { getActiveStore, patchElementsFrom } from '../../core/active-store';
import { worldIsViewOnly } from '../../core/view-only';
import { ALL_ELEMENT_TYPES } from '../../core/types';
import { loreFor } from '../../core/parlor-room';
import { inText } from '../../core/bidi';
import { nameOrUnnamed } from '../../core/type-words';
import { handMarkFor } from '../../core/layout-recipe';
import { isDuplicatePinError } from '../../core/pin-uniqueness';
import { refreshElementsAfterWrite, requestPushIfLinked } from '../../sync/sync-attach';
import { pickElement } from '../../ui/element-picker-modal';
import { showProblem } from '../../ui/problem-fixes';
import { sayQuietly } from '../../ui/say-quietly';
import type { ToastManager } from '../../ui/toast-manager';
import { askAfterPin } from './map-after-bar';
import { oneToPut, standsOn } from './map-left-to-put';
import { clampToCanvas, mapOnScreen } from './map-tab-pin-drag';
import { revealPinsOnMap } from './map-tab-pins';
import { drawingGivesWay } from './zone-drawing';
import type { MapTabCacheEntry } from './map-tab-cache';
import { HOW_TO_MOVE_MS, putDownLine } from '../../core/pointer';

export interface MapPoint { x: number; y: number }
export interface MapSize { width: number; height: number }

export function reportPinFailure(err: unknown, toasts: ToastManager, where: string): void {
  if (isDuplicatePinError(err)) {
    toasts.info('That element already has a pin on this map.');
    return;
  }
  console.error(`[map-tab] ${where}:`, err);
  // No retry: placing again could make a second pin.
  showProblem(err, { doing: 'placing the pin', toasts });
}

/** One pin for an element, at a point of the map. */
export async function writePinAt(entry: MapTabCacheEntry, point: MapPoint, size: MapSize, elementId: string, elementType: string): Promise<void> {
  const store = getActiveStore();
  if (!store) return;
  const hand = handMarkFor(mapOnScreen(entry.mapId)); // the Map as seen at the press, read before any await
  // A pin just placed shows, whatever the map's date; revealed before the write, so an element already
  // pinned here, refused as a duplicate, shows the pin it has.
  revealPinsOnMap(entry.mapId, elementId);
  await store.createPin({
    map_id: entry.mapId,
    element_id: elementId,
    element_type: elementType,
    x: clampToCanvas(Math.round(point.x), size.width),
    y: clampToCanvas(Math.round(point.y), size.height),
    ...hand,
  });
  await refreshElementsAfterWrite(store);
}

export const isPutting = (mapId: string): boolean => {
  const p = getState().ui.pinPlacement;
  return p !== null && p.elementId === null && p.mapId === mapId;
};

/** Whether a finger has been told, since the map was armed, how a Pin is moved: once is enough for a row of Locations. */
let toldHowToMove = false;

export function togglePutting(mapId: string): void {
  if (worldIsViewOnly()) return;
  const on = !isPutting(mapId);
  // A shape drawn here and not kept yet is asked its name first: arming the map would drop it.
  if (on && !drawingGivesWay(mapId)) return;
  if (on) toldHowToMove = false;
  patchSlice('ui', { ...getState().ui, pinPlacement: on ? { elementId: null, mapId, worldId: getState().active?.worldId ?? '' } : null });
}

/** While the one Location left is being put down: another press before it stands is none. */
let puttingOne = false;
/** Within this long of the first a press belongs to a double one. */
const DOUBLE_PRESS_MS = 400;

/** A press on the armed map: who stands here? Closing the question puts nothing down, and the map stays armed. */
export async function putLocationAt(entry: MapTabCacheEntry, point: MapPoint, size: MapSize, toasts: ToastManager): Promise<void> {
  const store = getActiveStore();
  if (!store || worldIsViewOnly() || puttingOne) return;
  const held = (id: string): boolean => getState().data.elements.some(e => e.id === id);
  // The folder may change while the question stands: a map or a Location deleted by another program takes no pin.
  const here = (): boolean => {
    if (getActiveStore() !== store) return false;
    if (held(entry.mapId)) return true;
    toasts.info('This map is not in the world any more, so nothing was put on it.');
    return false;
  };
  // `last`: it was the one Location left, so there is nothing more to wait for, and what is asked after any other Pin is asked here too.
  const place = async (id: string, name: string, last = false): Promise<void> => {
    if (!here()) return;
    const pressed = performance.now();
    try {
      await writePinAt(entry, point, size, id, 'location');
      const how = toldHowToMove ? null : putDownLine(name);
      if (last) {
        // The second press of a quick two still finds the map waiting, and does nothing: a moment later it would open or shape the area.
        await new Promise(r => setTimeout(r, Math.max(0, DOUBLE_PRESS_MS - (performance.now() - pressed))));
        const p = getState().ui.pinPlacement;
        if (isPutting(entry.mapId) && !(p && 'another' in p && p.another)) {
          patchSlice('ui', { ...getState().ui, pinPlacement: null });
          if (askAfterPin(entry, toasts, id)) {
            if (how) toasts.success(how, HOW_TO_MOVE_MS);
            toldHowToMove = true;
            return;
          }
        }
      }
      if (how) toasts.success(how, HOW_TO_MOVE_MS);
      else sayQuietly(`${inText(name)} is on the map`);
      toldHowToMove = true;
    } catch (err) {
      reportPinFailure(err, toasts, 'putting a Location failed');
    }
  };
  const makeNew = async (name: string): Promise<void> => {
    if (!here()) return;
    if (!name) {
      const { ElementCreateModal, isCreatableType } = await import('../../ui/element-create-modal');
      new ElementCreateModal(toasts, {
        initialType: 'location',
        excludeTypes: ALL_ELEMENT_TYPES.filter(t => t !== 'location' && isCreatableType(t)),
        suppressNavigate: true,
        suppressToast: true,
        title: 'New Location',
        // A contextual create: its pin is where the person sees it, so the guide says nothing over the map.
        onCreated: id => { void place(id, getState().data.elements.find(e => e.id === id)?.name ?? 'It'); },
      }).open();
      return;
    }
    let made: { id: string };
    try {
      made = await store.createElement('location', { name });
      if (!patchElementsFrom(store, await store.listElements())) return;
    } catch (err) {
      showProblem(err, { doing: `making ${name}`, toasts });
      return;
    }
    const { noteHand } = await import('../../ui/guide-note');
    noteHand({ kind: 'created', id: made.id });
    requestPushIfLinked();
    await place(made.id, name);
  };
  const one = oneToPut();
  if (one) {
    puttingOne = true;
    try { await place(one.id, nameOrUnnamed(one, { start: true }), true); } finally { puttingOne = false; }
    return;
  }
  // With no Location at all there is nothing to search; with all of them on the map the search still says so of a name.
  if (!loreFor(null).some(e => e.type === 'location')) { await makeNew(''); return; }
  let typed: string | null = null;
  const picked = await pickElement({
    restrictToType: 'location', excludeIds: [...standsOn(entry.mapId)], title: 'Which Location stands here?', already: 'is on this map already.', none: 'Every Location is on this map already. Type a new name.',
    create: { label: 'New Location', run: name => { typed = name; } },
  });
  if (picked && !held(picked.id)) toasts.info('That Location is not in the world any more, so it was not put on the map.');
  else if (picked) await place(picked.id, nameOrUnnamed(picked, { start: true }));
  else if (typed !== null) await makeNew(typed);
}
