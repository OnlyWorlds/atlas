/**
 * The two ways to a world's first map from Home (`middle/home-map-question.ts`): one to draw on, and a picture
 * somebody has. Each makes one Map, or goes on with the one empty Map that is there, and opens it as "Pin it on a map"
 * does, so Back leads Home.
 */
import L from 'leaflet';
import { getActiveStore, patchElementsFrom } from '../core/active-store';
import { mapSizeFor } from '../core/map-question';
import { mayChange } from '../core/may-change';
import { mapHash } from '../core/router';
import { getState } from '../core/state';
import type { WorldMap } from '../core/types';
import { newElementId } from '../store/folder-store';
import { refreshElementsAfterWrite } from '../sync/sync-attach';
import { showMapBar } from '../tabs/right/map-after-bar';
import { withoutSnap } from '../tabs/right/map-exact-view';
import { mapShows } from '../tabs/right/map-left';
import { navigateWithMap } from '../tabs/right/map-open';
import { mapTabCache, type MapTabCacheEntry } from '../tabs/right/map-tab-cache';
import { buildCanvasToolbar } from '../tabs/right/map-tab-toolbar';
import { getActiveDraft, startDrawing } from '../tabs/right/zone-drawing';
import { smallMapImageHint } from './image-dims';
import { NOT_A_PICTURE, readPicture, tooLarge, writeMapPicture } from './map-picture';
import { toastManager } from './toast-manager';
// view-only-ok: its doors stand only where the grid acts, never on a view-only world (core/map-question.ts, conv. 149).

/** Air round a map that fills its pane, for its edge to be seen. */
const EDGE_PX = 6;
/** How long a map may take to come up before nobody waits for it any more. */
const OPENS_MS = 15_000;

/**
 * The room a map will have: the right pane (a shut drawer has its size too) less the map's toolbar, which is measured
 * there unseen, since a phone's has two rows of it.
 */
function paneSize(): { width: number; height: number } {
  const pane = document.querySelector<HTMLElement>('.atlas-right-pane');
  if (!pane) return { width: 0, height: 0 };
  const unseen = document.createElement('div');
  unseen.style.cssText = 'position: absolute; inset: 0 0 auto; visibility: hidden;';
  const { root, putLocationBtn } = buildCanvasToolbar();
  putLocationBtn.hidden = false;
  unseen.appendChild(root);
  pane.appendChild(unseen);
  const toolbar = root.getBoundingClientRect().height;
  unseen.remove();
  return { width: pane.clientWidth - 2 * EDGE_PX, height: pane.clientHeight - toolbar - 2 * EDGE_PX };
}

const worldName = (): string => getState().active?.meta?.name?.trim() || 'My world';

const wait = (): Promise<void> => new Promise(r => setTimeout(r, 40));

/** The map, once it is on screen and drawn; null when the person went elsewhere meanwhile. */
async function openMap(worldId: string, mapId: string): Promise<MapTabCacheEntry | null> {
  const to = mapHash(worldId, mapId);
  navigateWithMap(to);
  for (const until = performance.now() + OPENS_MS; performance.now() < until;) {
    if (window.location.hash !== to) return null;
    const entry = mapTabCache.get(mapId);
    if (entry && mapShows(mapId, worldId)) {
      await entry.ready;
      // A new map glides into its first view: a view set under way would be undone at its end.
      while ((entry.manager.getMap() as unknown as { _animatingZoom?: boolean } | null)?._animatingZoom && performance.now() < until) await wait();
      if (mapTabCache.get(mapId) === entry) return mapShows(mapId, worldId) && window.location.hash === to ? entry : null;
    }
    await wait();
  }
  return null;
}

/**
 * Draw its map. No push is asked for: a Map with nothing on it is no news to anybody, and the first Keep asks for it.
 * Throws what the store throws; the caller says it.
 */
export async function drawItsMap(worldId: string, empty: WorldMap | null): Promise<void> {
  const store = getActiveStore();
  if (!store || getState().active?.worldId !== worldId) return;
  let id = empty?.id;
  if (!id) {
    id = (await store.createMap({ name: worldName(), ...mapSizeFor(paneSize()) })).id;
    if (!patchElementsFrom(store, await store.listElements())) return;
  }
  void openMap(worldId, id).then(entry => {
    // Pressed again with a shape in hand: it is where it was, and so is the view of it.
    if (!entry || getActiveDraft()?.mapId === id) return;
    const map = entry.manager.getMap();
    const { canvasWidth: w, canvasHeight: h } = entry.manager.getConfig();
    // All of it in view, to the edge: what is outside the map can't be drawn on.
    if (map) withoutSnap(map, () => map.fitBounds(L.latLngBounds([0, 0], [h, w]), { padding: [EDGE_PX, EDGE_PX], animate: false }));
    startDrawing(entry, 'polygon', toastManager, { trace: true, fromDoor: true });
  });
}

/** The file chooser. Closed without a file, nothing happens at all. */
export function choosePicture(chosen: (file: File) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.hidden = true;
  input.setAttribute('data-role', 'map-question-file');
  // In the page while it is open: a browser may let go of one that is not.
  document.querySelectorAll('[data-role="map-question-file"]').forEach(old => old.remove());
  document.body.appendChild(input);
  input.addEventListener('change', () => { const file = input.files?.[0]; input.remove(); if (file) chosen(file); });
  input.addEventListener('cancel', () => input.remove());
  input.click();
}

/** Bring a picture. Answers why nothing was made, or null once the map is made and opens. Throws what the store throws. */
export async function bringPicture(worldId: string, empty: WorldMap | null, file: File): Promise<string | null> {
  const none = (why: string): string => `${why} No map was made.`;
  const large = tooLarge(file);
  if (large) return none(large);
  const dims = await readPicture(file);
  if (!dims) return none(NOT_A_PICTURE);
  const store = getActiveStore();
  const s = getState();
  if (!store || s.active?.worldId !== worldId) return null;
  // The one empty Map takes it, where this person may change that one; its name is its own.
  const mine = empty && mayChange(s.registry.worlds.find(w => w.id === worldId), empty) ? empty : null;
  const map = await writeMapPicture(store, { mapId: mine?.id ?? newElementId(), exists: mine !== null }, file, dims, mine ? {} : { name: worldName() });
  const hint = smallMapImageHint(dims);
  if (hint) toastManager.info(hint);
  if (!(await refreshElementsAfterWrite(store))) return null;
  void openMap(worldId, map.id).then(entry => {
    if (entry) showMapBar(entry, toastManager, { says: 'The map is here.', page: map.id, area: null, draw: { mode: 'polygon', trace: true } });
  });
  return null;
}
