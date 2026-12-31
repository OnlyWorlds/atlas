/**
 * Map background source resolution + apply.
 *
 * Extracted from map-tab.ts. `applyMapBackground` is called once during
 * mount to install the image (or grid fallback). `refreshCachedBackgrounds`
 * is called from the subscribe hot path to re-apply when image fields
 * change in `data.elements`.
 *
 * `sourceKey` is the diff key — comparing it against `entry.lastBg` lets
 * the subscriber skip re-apply when nothing changed.
 */

import L from 'leaflet';
import { getState, patchSlice } from '../../core/state';
import { worldIsViewOnly } from '../../core/view-only';
import { getActiveStore } from '../../core/active-store';
import { findWorld } from '../../registry/registry';
import type { WorldMap } from '../../core/types';
import { pickMapImageSource } from './map-image-source';
import { mapStyleOf } from '../../core/map-ink';
import { SEA_COLOUR, wearsSea } from './map-sea';
import { extractEdgeColor } from './edge-color';
import { mapTabCache, type MapTabCacheEntry } from './map-tab-cache';
import { layoutUnderlayFor, layoutUnderlayKey } from './layout-underlay';
import { DEFAULT_COLOR as ZONE_DEFAULT_COLOR } from '../../visualization/leaflet-2d/ZoneOverlay';
import { drawnFrame, measuredPictureSize, missingSize, rememberPictureSize, sessionPictureSize, usableMeasure, writtenFrame } from './map-frame';
import { prefStore } from '../../core/memory-world';

/**
 * A picture was measured for a map whose written size is not its frame. When the tab's canvas was built in
 * another frame, tell the subscribers (the state itself is unchanged): the active tab remounts in right-pane's
 * dims-flip block, a background tab is evicted by `refreshCachedBackgrounds`, each in the measured frame.
 */
function frameMeasured(entry: MapTabCacheEntry, map: WorldMap): boolean {
  const cfg = entry.manager.getConfig();
  const frame = drawnFrame(map);
  if (cfg.canvasWidth === frame.w && cfg.canvasHeight === frame.h) return false;
  // After the tab's mount chain: a remount before it ends leaves its last steps on a disposed manager.
  void entry.ready.then(() => patchSlice('ui', getState().ui));
  return true;
}

/**
 * Serialize the picked image source to a comparable key. Used by the
 * subscriber to detect when a cached map's background needs re-applying
 * (e.g. user edits image_url in element-detail).
 */
export function sourceKey(map: WorldMap): string {
  const s = pickMapImageSource(map);
  // Dims are part of the image-render contract (they set the overlay bounds),
  // so a dims write must drift the key. Without this, adding image_url to a
  // dims-stamped imageless map painted the image stretched into the old
  // square and the later autoUpdateMapDims persist never re-applied.
  // The picture's measure (this session's or a kept one) is part of the frame too (map-frame.ts), so it drifts the key as a write would.
  const measure = measuredPictureSize(map);
  const dims = `${typeof map.width === 'number' ? map.width : ''}x${typeof map.height === 'number' ? map.height : ''}`
    + (measure ? `:${measure.w}x${measure.h}` : '');
  if (s.kind === 'url') return `url:${s.url}:${dims}`;
  if (s.kind === 'local') return `local:${s.mediaId}:${dims}`;
  // Flat canvas: background_color is part of the render, so an edit to it
  // must drift the key (the subscriber re-applies live).
  // The map's style paints the sea when it has no colour of its own.
  // A laid-out map's ground picture is part of the render too: its source and its place drift the key.
  return `flat:${typeof map.background_color === 'string' ? map.background_color : ''}:${mapStyleOf(map)?.id ?? ''}`
    + layoutUnderlayKey(layoutUnderlayFor(map, getState().data.elements));
}

/** Each tab's latest background apply: an apply that awaited a picture draws nothing once a newer one began. */
const applyGen = new WeakMap<MapTabCacheEntry, number>();

/** The tab is closed: a picture still being read for it draws nothing and leaves no address behind. */
export function forgetBackground(entry: MapTabCacheEntry): void {
  applyGen.set(entry, (applyGen.get(entry) ?? 0) + 1);
}
/** The object URL of each tab's drawn local ground picture, released when the next one replaces it. */
const underlayUrl = new WeakMap<MapTabCacheEntry, string>();

/**
 * Guarded fire-and-forget elements refresh after a background-path dims
 * persist: only patch state when the SAME world is still active (a fast
 * world switch parks the old store, whose listElements would otherwise
 * stomp the new world's elements — the superseded-activation class,
 * found twice).
 */
async function refreshElementsIfStillActive(store: NonNullable<ReturnType<typeof getActiveStore>>, worldId: string): Promise<void> {
  const elements = await store.listElements();
  if (getState().active?.worldId !== worldId) return;
  patchSlice('data', { elements });
}

/**
 * Apply the map's current image source to its rendered background. Idempotent
 * given a stable `map` — calling repeatedly with the same source is fine
 * (Leaflet2DManager handles re-set). Stamps `entry.lastBg` with the key so
 * subscribers can compare against subsequent renders.
 */
export async function applyMapBackground(
  entry: MapTabCacheEntry,
  map: WorldMap,
  defaultWidth: number,
  defaultHeight: number,
): Promise<void> {
  const source = pickMapImageSource(map);
  const manager = entry.manager;
  const container = entry.container;
  let backgroundApplied = false;
  // The canvas was built in another frame than the one just measured: the stamp stays empty so
  // `refreshCachedBackgrounds` sees the drift and evicts a background tab (map-frame.ts).
  let frameStale = false;
  const gen = (applyGen.get(entry) ?? 0) + 1;
  applyGen.set(entry, gen);
  // Taken before the picture is waited for: its measure is kept where this Map's world keeps things.
  const remembers = prefStore();

  // A prior apply's failure chip is stale the moment we re-apply.
  container.querySelectorAll('.atlas-map-imgfail-hint').forEach((h) => h.remove());

  // The flat-canvas paint (imageless maps AND the broken-image fallback):
  // background_color when set, quiet default otherwise, app-dark surround —
  // Leaflet's default container background is near-white (#ddd) and image
  // maps always mask it via edge-color, so every non-image path must set
  // the surround itself (own-eyes).
  const applyFlat = () => {
    const bg = typeof map.background_color === 'string' && map.background_color.trim()
      ? map.background_color.trim()
      : undefined;
    // The sea has no edge: its water goes on round the canvas, and no frame parts the two.
    const sea = wearsSea(map, getState().data.elements);
    const around = sea ? SEA_COLOUR : '#0a0a0a';
    container.style.backgroundColor = around;
    const leafEl = container.querySelector('.leaflet-container') as HTMLElement | null;
    if (leafEl) leafEl.style.backgroundColor = around;
    const style = mapStyleOf(map);
    if (sea) manager.setBackgroundFlat(SEA_COLOUR, SEA_COLOUR);
    else if (style) manager.setBackgroundFlat(bg ?? style.sea, style.edge);
    else manager.setBackgroundFlat(bg);
  };

  const say = (words: string) => {
    container.querySelectorAll('.atlas-map-imgfail-hint').forEach((h) => h.remove());
    const hint = document.createElement('div');
    hint.className = 'atlas-map-loading-hint atlas-map-imgfail-hint';
    hint.textContent = words;
    container.appendChild(hint);
  };
  /** The file this world keeps of a Map's picture, as an address for the page; null when there is none or this apply is past. */
  const fileKept = async (mediaId: string | null | undefined): Promise<string | null> => {
    const store = getActiveStore();
    if (!mediaId || !store || getState().active?.worldId !== entry.worldId) return null;
    const blob = await store.getMediaBlob(mediaId).catch(() => null);
    if (!blob || applyGen.get(entry) !== gen) return null;
    const url = URL.createObjectURL(blob);
    entry.objectUrls.push(url);
    return url;
  };
  const tint = (url: string) => {
    extractEdgeColor(url).then(color => {
      if (color) {
        container.style.backgroundColor = color;
        const leafEl = container.querySelector('.leaflet-container') as HTMLElement | null;
        if (leafEl) leafEl.style.backgroundColor = color;
      }
    });
  };

  const applyImage = (url: string, dims: { w: number; h: number }, kept?: string | null) => {
    // Load failed (404, CORS, dead host): fall back to the flat canvas
    // with an honest chip instead of Leaflet's broken-image void.
    // The stored dims keep the coordinate space; pins stay where they are.
    const failed = () => {
      if (applyGen.get(entry) !== gen) return;
      applyFlat();
      say('Map image did not load; check it in Configure map');
    };
    manager.setBackgroundImage(url, dims.w, dims.h, () => {
      if (!kept) { failed(); return; }
      // The address can't be reached (offline, most often): the file kept with the world stands in, and says so,
      // since nothing here knows whether the two are the same picture. The picture alone is changed: the size is
      // the same, and where the person was looking is theirs.
      void fileKept(kept).then((here) => {
        if (applyGen.get(entry) !== gen) return;
        if (!here) { failed(); return; }
        manager.setBackgroundImage(here, dims.w, dims.h, failed);
        say('The online picture did not load. This is the one kept with this world.');
        tint(here);
      });
    });
    backgroundApplied = true;
    // Recenter camera + reset maxBounds to the new image bounds whenever
    // the background is applied. Important when the image's dims differ
    // from the manager's construction-time canvas (e.g. user adds image_url
    // to a map that initially had no image — the manager was built with
    // 2000×2000 default but the image is much smaller; without this the
    // camera lands outside the image, "too far top right," and the next
    // click via the placement banner produces out-of-bounds storage coords).
    const lMap = manager.getMap();
    if (lMap) {
      const bounds = L.latLngBounds(L.latLng(0, 0), L.latLng(dims.h, dims.w));
      // Padded like the construction-time bounds: exact-rect bounds +
      // solid viscosity would pin a small image immovably; the pad restores
      // breathing room while the edge stays firm. Fit still targets the
      // UNPADDED image rect so the landing view is the image, not the margin.
      lMap.setMaxBounds(bounds.pad(0.15));
      lMap.fitBounds(bounds, { padding: [20, 20], animate: false });
    }
    tint(url);
  };

  if (source.kind === 'url') {
    // A measure kept from an earlier session draws the first frame but never skips the decode: a picture
    // replaced at the same address is measured again, and a size still missing is written (map-frame.ts).
    let dims = writtenFrame(map) ?? sessionPictureSize(map);
    if (!dims) {
      // First open of a URL-sourced map with no usable size: the apply blocks on a full
      // decode of the (possibly large, remote) image to learn its dims.
      // Show an honest hint for that window. A missing width or height is then
      // persisted on the Map element; a written one, whatever its number, stays as
      // written and the measure is kept, in memory and in this browser (map-frame.ts).
      const hint = showLoadingHint(container);
      const decoded = usableMeasure(await decodeImageDims(source.url).finally(hint.remove));
      dims = decoded ?? measuredPictureSize(map) ?? { w: defaultWidth, h: defaultHeight };
      if (decoded) {
        rememberPictureSize(map, decoded, remembers);
        // The map as it stands now, not as it was at mount: a size written during the decode is a
        // written size, and a tab disposed meanwhile writes nothing (its successor decides).
        const live = mapTabCache.get(map.id) === entry
          ? getState().data.elements.find((e): e is WorldMap => e.type === 'map' && e.id === map.id)
          : undefined;
        const patch = live ? missingSize(live, decoded) : {};
        // A view-only world keeps the decoded size for this session only (conv. 149).
        // The tab's own world must still be the active one: after the await, the active
        // store may be another world's, which can hold a map of the same id (a copy).
        if (Object.keys(patch).length > 0 && !worldIsViewOnly() && getState().active?.worldId === entry.worldId) {
          const store = getActiveStore();
          const worldId = entry.worldId;
          if (store && worldId) {
            store.updateMap(map.id, patch)
              .then(() => refreshElementsIfStillActive(store, worldId))
              .catch(err => console.warn('[map-tab] dim persist failed:', err));
          }
        }
        frameStale = frameMeasured(entry, map);
      }
    }
    applyImage(source.url, dims, map.image_media_id);
  } else if (source.kind === 'local') {
    try {
      const store = getActiveStore();
      const blob = store ? await store.getMediaBlob(source.mediaId) : null;
      if (blob) {
        const url = URL.createObjectURL(blob);
        entry.objectUrls.push(url);
        let dims = writtenFrame(map) ?? sessionPictureSize(map);
        if (!dims) {
          const decoded = usableMeasure(await decodeImageDims(url));
          dims = decoded ?? measuredPictureSize(map) ?? { w: defaultWidth, h: defaultHeight };
          if (decoded) { rememberPictureSize(map, decoded, remembers); frameStale = frameMeasured(entry, map); }
        }
        applyImage(url, dims);
      }
    } catch (err) {
      console.warn('[map-tab] failed to load local media for map:', err);
    }
  }

  if (!backgroundApplied) {
    // Flat canvas (DESIGN_MAPS.md §4.2): imageless maps are first-class — a
    // sized flat backdrop; the ⚙ grid overlay composes on top for users who
    // want scaffolding.
    applyFlat();
    // A laid-out map draws its ground map under its pins, where its recipe says the ground lies: the
    // ground's picture first, then its zones on it (the shapes added after the picture, so they stack above it).
    const under = layoutUnderlayFor(map, getState().data.elements);
    if (under) {
      const failed = () => {
        const hint = document.createElement('div');
        hint.className = 'atlas-map-loading-hint atlas-map-imgfail-hint';
        hint.textContent = 'The ground map\'s picture did not load; the pins stay where they are';
        container.appendChild(hint);
      };
      if (under.source?.kind === 'url') {
        manager.addBackgroundUnderlay(under.source.url, under.sw, under.ne, () => {
          // Offline: the ground's own file stands in, as it does on the ground's own tab.
          void fileKept(under.ground.image_media_id).then((here) => {
            if (applyGen.get(entry) !== gen) return;
            if (here) manager.addBackgroundUnderlay(here, under.sw, under.ne, failed); else failed();
          });
        });
      } else if (under.source?.kind === 'local') {
        try {
          const store = getActiveStore();
          const blob = store ? await store.getMediaBlob(under.source.mediaId) : null;
          // A newer apply began while the picture was read: it owns the background now (its backdrop cleared ours).
          if (applyGen.get(entry) !== gen) return;
          if (blob) {
            const url = URL.createObjectURL(blob);
            // The previous apply's ground URL is no longer drawn: release it rather than hold it until the tab closes.
            const prev = underlayUrl.get(entry);
            if (prev) { URL.revokeObjectURL(prev); entry.objectUrls = entry.objectUrls.filter((u) => u !== prev); }
            underlayUrl.set(entry, url);
            entry.objectUrls.push(url);
            manager.addBackgroundUnderlay(url, under.sw, under.ne, failed);
          }
        } catch (err) {
          console.warn('[map-tab] failed to load the ground map\'s local picture:', err);
        }
      }
      if (under.shapes.length > 0) manager.addBackgroundUnderlayShapes(under.shapes, ZONE_DEFAULT_COLOR);
    }
    // Durable coordinate space: legacy imageless maps predate the stored-dims
    // contract — persist the runtime default ONCE so future renders can't
    // drift (new imageless maps get dims stamped at create). LOCAL-ONLY
    // worlds only: on api-linked worlds a mere tab open
    // would dirty the element (phantom push to other devices) and on
    // view-only worlds the write throws — there, the deterministic
    // IMAGELESS_MAP_SIZE runtime fallback carries the space instead, which
    // is why that constant is frozen for legacy dimless maps.
    // Only a missing size is persisted: a written one, 0 or below included, stays as written (map-frame.ts).
    const missing = missingSize(map, { w: defaultWidth, h: defaultHeight });
    // Only into the tab's own world, still the active one (a ground picture's read is awaited above).
    if (Object.keys(missing).length > 0 && getState().active?.worldId === entry.worldId) {
      const store = getActiveStore();
      const worldId = entry.worldId;
      // Memory, not storage: `loadRegistry` re-bases the two-tab merge and is
      // boot-only.
      const entryReg = worldId ? findWorld(getState().registry, worldId) : undefined;
      if (store && worldId && entryReg && !entryReg.api) {
        store.updateMap(map.id, missing)
          .then(() => refreshElementsIfStillActive(store, worldId))
          .catch(err => console.warn('[map-tab] imageless dim persist failed:', err));
      }
    }
  }

  entry.lastBg = frameStale ? '' : sourceKey(map);
}

/**
 * Walk every cached map entry; for any whose source key drifted from
 * `entry.lastBg` (e.g. user edited the map's image_url in element-detail),
 * re-apply the background. Called from map-tab.ts's subscribe hot path.
 *
 * Returns the mapIds of BACKGROUND (non-active) tabs whose STORED DIMS no
 * longer match the mounted manager's canvas (image-sourced maps only). A
 * background re-apply cannot fix those — the cached manager and interaction
 * wiring converted coordinates in the mount-time space, so pins placed after
 * activation would corrupt (y-flip against the wrong height). The caller
 * evicts them so the next activation mounts fresh. The ACTIVE tab is
 * deliberately excluded: right-pane's dims-flip machinery (its
 * lastActiveMapDimsKey block) already disposes + remounts it on the same
 * tick, and a second dispose here races that remount into an empty pane.
 * (The background-tab leg is older, but the imageless
 * "place pins now, add art later" flow made it common.)
 */
export function refreshCachedBackgrounds(): string[] {
  const state = getState();
  const elements = state.data.elements;
  const activeTab = state.ui.rightTabs[state.ui.rightActiveIndex];
  const activeMapId = activeTab?.kind === 'map' ? activeTab.mapId : null;
  const evictBackground: string[] = [];
  for (const entry of mapTabCache.values()) {
    const map = elements.find((e): e is WorldMap => e.type === 'map' && e.id === entry.mapId);
    if (!map) continue;
    const currentKey = sourceKey(map);
    if (currentKey === entry.lastBg) continue;
    const src = pickMapImageSource(map);
    const cfg = entry.manager.getConfig();
    const frame = drawnFrame(map);
    const dimsDrifted =
      src.kind !== 'flat' &&
      (writtenFrame(map) !== null || measuredPictureSize(map) !== null) &&
      (cfg.canvasWidth !== frame.w || cfg.canvasHeight !== frame.h);
    if (dimsDrifted) {
      if (entry.mapId !== activeMapId) evictBackground.push(entry.mapId);
      // Active tab: leave it — right-pane remounts it this tick.
      continue;
    }
    entry.ready.then(() =>
      applyMapBackground(entry, map, cfg.canvasWidth, cfg.canvasHeight)
    );
  }
  return evictBackground;
}

/**
 * Small centered "loading map image…" chip over the map container while a
 * remote image decode is in flight. Self-removing; safe if the container
 * unmounts first (remove() on a detached node is a no-op).
 */
function showLoadingHint(container: HTMLElement): { remove: () => void } {
  const el = document.createElement('div');
  el.className = 'atlas-map-loading-hint';
  el.textContent = 'Loading map image…';
  container.appendChild(el);
  return { remove: () => el.remove() };
}

async function decodeImageDims(url: string): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
