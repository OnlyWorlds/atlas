/**
 * The two ways to a world's first map from Home, under its question (`middle/home-map-question.ts`) and in the line
 * over the Location's box: one to draw on, and a picture somebody has. Each makes one Map, or goes on with an
 * empty one that is bare (`isBareAmong`), and opens it as "Pin it on a map"
 * does, so Back leads Home.
 */
import L from 'leaflet';
import { getActiveStore, patchElementsFrom } from '../core/active-store';
import { isBareAmong, isBareMap, mapSizeFor, mayBeginMap } from '../core/map-question';
import { mapHash } from '../core/router';
import { getState } from '../core/state';
import type { Element, WorldMap, WorldRegistryEntry } from '../core/types';
import { newElementId, type FolderStore } from '../store/folder-store';
import { refreshElementsAfterWrite } from '../sync/sync-attach';
import { showMapBar } from '../tabs/right/map-after-bar';
import { holdEmptyLine } from '../tabs/right/map-empty-line';
import { withoutSnap } from '../tabs/right/map-exact-view';
import { mapShows } from '../tabs/right/map-left';
import { navigateWithMap } from '../tabs/right/map-open';
import { mapTabCache, type MapTabCacheEntry } from '../tabs/right/map-tab-cache';
import { buildCanvasToolbar } from '../tabs/right/map-tab-toolbar';
import { askName, getActiveDraft, shapeInHand, startDrawing } from '../tabs/right/zone-drawing';
import { smallMapImageHint } from './image-dims';
import { NOT_A_PICTURE, readPicture, tooLarge, writeMapPicture, type PictureTarget } from './map-picture';
import { showProblem } from './problem-fixes';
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

/** A shape in hand on some map of this world: that map, with the shape and its question. False: there is none. */
export function showShapeInHand(worldId: string): boolean {
  const mapId = shapeInHand(worldId);
  if (!mapId) return false;
  void openMap(worldId, mapId).then(entry => { if (entry && shapeInHand(worldId) === mapId) askName(); });
  return true;
}

/**
 * What a door goes on with, asked of the store itself right before anything is made: Home's list may be older than a
 * Map made a moment ago. The bare one last touched, or none. Null: a Map that holds something is there by now, and
 * Home hears of it; or the world was left.
 */
async function begin(store: FolderStore, worldId: string): Promise<{ map: WorldMap | null } | null> {
  const elements = await store.listElements();
  if (getActiveStore() !== store) return null; // another world was opened meanwhile: nothing is made in the one left
  const at = mayBeginMap(elements);
  if (!at) { patchElementsFrom(store, elements); return null; }
  return { map: at.maps.find(m => isBareAmong(m, elements, entryOf(worldId))) ?? null };
}

const entryOf = (worldId: string): WorldRegistryEntry | undefined => getState().registry.worlds.find(w => w.id === worldId);

/** The list with the new Map in it. The Map is made whatever comes of this, so what fails here is said of the opening. */
async function readBack(read: () => Promise<unknown>): Promise<boolean> {
  try { return !!(await read()); } catch (err) { showProblem(err, { doing: 'opening the new map', toasts: toastManager }); return false; }
}

/**
 * Draw its map. No push is asked for: a Map with nothing on it is no news to anybody, and the first Keep asks for it.
 * Throws what the store throws; the caller says it.
 */
export async function drawItsMap(worldId: string, of?: Element): Promise<void> {
  if (showShapeInHand(worldId)) return;
  const store = getActiveStore();
  if (!store || getState().active?.worldId !== worldId) return;
  const name = worldName(); // before any wait: the world open after one may be another
  const at = await begin(store, worldId);
  if (!at) return;
  const id = at.map?.id ?? (await store.createMap({ name, ...mapSizeFor(paneSize()) })).id;
  if (!await readBack(async () => patchElementsFrom(store, await store.listElements()))) return;
  // The empty map's own line has nothing to say while the drawing is on its way.
  const quiet = holdEmptyLine(id);
  void openMap(worldId, id).then(entry => {
    // A drawing is open there already: it is where it was, and so is the view of it.
    if (!entry || getActiveDraft()?.mapId === id) return;
    const map = entry.manager.getMap();
    const { canvasWidth: w, canvasHeight: h } = entry.manager.getConfig();
    // All of it in view, to the edge: what is outside the map can't be drawn on.
    if (map) withoutSnap(map, () => map.fitBounds(L.latLngBounds([0, 0], [h, w]), { padding: [EDGE_PX, EDGE_PX], animate: false }));
    startDrawing(entry, 'polygon', toastManager, { trace: true, ...(of ? { of: { id: of.id, name: of.name ?? '' } } : {}) });
  }).finally(quiet);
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

/** Where the last picture went whose Map could not be made: the same file goes on from there, and no second copy of it is kept. */
let unfinished: { worldId: string; to: PictureTarget } | null = null;

/** Bring a picture. Answers why nothing was made, or null once the map is made and opens. Throws what the store throws. */
export async function bringPicture(worldId: string, file: File): Promise<string | null> {
  const none = (why: string): string => `${why} No map was made.`;
  const large = tooLarge(file);
  if (large) return none(large);
  const dims = await readPicture(file);
  if (!dims) return none(NOT_A_PICTURE);
  const store = getActiveStore();
  if (!store || getState().active?.worldId !== worldId || showShapeInHand(worldId)) return null;
  const name = worldName(); // before the wait, as above
  const at = await begin(store, worldId);
  if (!at) return null;
  const before = unfinished?.worldId === worldId ? unfinished.to : null;
  let to: PictureTarget = at.map ? { mapId: at.map.id, exists: true, media: before?.mapId === at.map.id ? before.media : undefined }
    : before && !before.exists ? before : { mapId: newElementId(), exists: false };
  unfinished = { worldId, to };
  // The bare Map takes it and keeps its name, if it is bare still when the picture is in; else the picture gets a Map of its own.
  const bare = {
    around: async (): Promise<boolean> => {
      const all = await store.listElements();
      const now = all.find(e => e.id === to.mapId);
      return !!now && isBareAmong(now, all, entryOf(worldId));
    },
    inside: (now: Element): boolean => isBareMap(now, entryOf(worldId)) && shapeInHand(worldId) !== now.id,
  };
  let map = at.map ? await writeMapPicture(store, to, file, dims, {}, bare) : null;
  if (!map) {
    if (showShapeInHand(worldId)) return null;
    if (to.exists) unfinished = { worldId, to: to = { mapId: newElementId(), exists: false } };
    map = await writeMapPicture(store, to, file, dims, { name });
  }
  unfinished = null;
  const hint = smallMapImageHint(dims);
  if (hint) toastManager.info(hint);
  const { id } = map!;
  if (!await readBack(() => refreshElementsAfterWrite(store))) return null;
  void openMap(worldId, id).then(entry => {
    if (entry) showMapBar(entry, toastManager, { says: 'The map is here.', page: id, area: null, draw: { mode: 'polygon', trace: true } });
  });
  return null;
}
