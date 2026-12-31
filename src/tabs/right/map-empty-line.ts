/**
 * What an empty map says: "Nothing here yet. Draw on it or put a Location here." Somebody who opened one met a grey
 * square and a toolbar of signs, and nothing that said what a map is for. The two presses are the toolbar's own acts.
 *
 * It stands in the middle of a Map with no picture and nothing on it, for whoever may change it, while nothing is
 * drawn or placed there. It goes with the first press on the map, stroke or Pin, until the map is next looked at.
 * Never in the tour or a view-only world; the page viewer and a published page don't run this code.
 */
import type { Element, WorldMap } from '../../core/types';
import { mayChange } from '../../core/may-change';
import { getState, subscribe } from '../../core/state';
import { worldIsViewOnly } from '../../core/view-only';
import { spatialMapOf } from '../../core/world-links';
import { onNarrowChange } from '../../layout/narrow-layout';
import { toastManager } from '../../ui/toast-manager';
import { mapShows } from './map-left';
import { togglePutting } from './map-put-location';
import { mapTabCache, type MapTabCacheEntry } from './map-tab-cache';
import { getActiveDraft, startDrawing } from './zone-drawing';

/** The maps pressed since they were opened, and those a drawing is on its way to. */
const pressed = new WeakSet<MapTabCacheEntry>();
const held = new Map<string, number>();

/** Which Maps hold a Pin or a Marker, once per list of elements. */
const onMaps = new WeakMap<readonly Element[], Set<string>>();
function holdsSomething(mapId: string, elements: readonly Element[]): boolean {
  let maps = onMaps.get(elements);
  if (!maps) {
    maps = new Set(elements.flatMap(e => (e.type === 'pin' || e.type === 'marker' ? [spatialMapOf(e) ?? ''] : [])));
    onMaps.set(elements, maps);
  }
  return maps.has(mapId);
}

function stands(entry: MapTabCacheEntry): boolean {
  const { active, data, registry, ui } = getState();
  if (active?.worldId !== entry.worldId || data.loading || ui.pinPlacement || held.has(entry.mapId) || pressed.has(entry)) return false;
  if (getActiveDraft()?.mapId === entry.mapId || document.body.classList.contains('atlas-touring') || worldIsViewOnly()) return false;
  const world = registry.worlds.find(w => w.id === entry.worldId);
  const map = data.elements.find((e): e is WorldMap => e.type === 'map' && e.id === entry.mapId);
  return !!map && world?.demo !== true && !map.image_url && !map.image_media_id
    && !holdsSomething(map.id, data.elements) && mayChange(world, map);
}

function build(entry: MapTabCacheEntry): HTMLElement {
  const line = document.createElement('p');
  line.className = 'atlas-map-empty';
  line.setAttribute('data-role', 'map-empty');
  const press = (words: string, act: string, run: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'atlas-map-empty-act';
    b.setAttribute('data-act', act);
    b.textContent = words;
    b.addEventListener('click', run);
    // A press on it is none on the map under it.
    for (const ev of ['pointerdown', 'mousedown', 'click', 'dblclick'] as const) b.addEventListener(ev, e => e.stopPropagation());
    return b;
  };
  line.append('Nothing here yet. ',
    press('Draw on it', 'draw', () => { startDrawing(entry, 'polygon', toastManager, { trace: true }); entry.container.focus({ preventScroll: true }); }), ' or ',
    press('put a Location here', 'put', () => { togglePutting(entry.mapId); entry.container.focus({ preventScroll: true }); }), '.');
  return line;
}

/** Every open map's line, as it should be now. */
export function drawEmptyLines(): void {
  for (const entry of mapTabCache.values()) {
    // Left, its line may stand again the next time.
    if (pressed.has(entry) && !mapShows(entry.mapId, entry.worldId)) pressed.delete(entry);
    const old = entry.container.querySelector<HTMLElement>(':scope > .atlas-map-empty');
    if (!stands(entry)) old?.remove();
    else if (!old) entry.container.appendChild(build(entry));
  }
}

/** No line on this map until the answer is called: a drawing is about to begin there. */
export function holdEmptyLine(mapId: string): () => void {
  held.set(mapId, (held.get(mapId) ?? 0) + 1);
  return () => {
    const left = (held.get(mapId) ?? 1) - 1;
    if (left > 0) held.set(mapId, left); else held.delete(mapId);
    drawEmptyLines();
  };
}

let watching = false;
/** A map was mounted: its line, and its first press. */
export function watchEmptyLine(entry: MapTabCacheEntry): void {
  entry.container.addEventListener('click', e => {
    if ((e.target as HTMLElement | null)?.closest('.leaflet-control')) return;
    pressed.add(entry);
    drawEmptyLines();
  });
  if (!watching) { watching = true; subscribe(drawEmptyLines); onNarrowChange(drawEmptyLines); }
  drawEmptyLines();
}
