/**
 * Ghost pins — ephemeral computed-display markers (DESIGN_MAPS.md §3.8).
 *
 * Right-click on a real pin spawns ghost pins around it: one for each other
 * element that shares the same `location` value but doesn't already have a
 * real pin on this map. Right-click again on the same source pin toggles
 * them off. Right-click on a ghost prunes that single ghost.
 *
 * Lifecycle: in-memory per map tab. Cleared on map tab dispose, world switch,
 * or page reload. Never persisted to disk or synced to OW.
 *
 * Eligible types are computed at runtime from the SDK FIELD_SCHEMA — any
 * element whose `location` field is a single_link → location qualifies.
 * The `map` type is excluded (pins don't target maps; DESIGN_MAPS.md §1.4).
 */

import L from 'leaflet';
import { FIELD_SCHEMA } from '@onlyworlds/sdk';
import type { Element, ElementType, Pin } from '../../core/types';
import { storageToLeaflet } from '../../visualization/leaflet-2d/CoordinateUtils';
import { pinVisualFor } from './pin-visuals';
import { getState, patchSlice } from '../../core/state';
import { navigate, elementHash } from '../../core/router';
import { escapeText } from '../../core/dom-utils';
import { nameOrUnnamed } from '../../core/type-words';
import { linkIdOf } from '../../core/guide';
import { proposedMarkOf, proposedWord } from '../../core/review-mark';

/** Pixel radius for ghost ring around the source pin. Tightened in session
 * 211 smoke after Titus feedback that 70px felt "too far away" — 45 keeps
 * the cluster close enough to read as a group around the source pin. */
export const GHOST_RADIUS_PX = 45;
/**
 * The ring's radius in the map's own units: the one above, and on the screen never so small, with the map far out,
 * that the ghosts lie on the Pin and on each other. `half`: on a half circle, clear of who stands there.
 */
export function ghostRadius(count: number, zoom: number, half: boolean): number {
  const px = half ? Math.max(62, (count * 34) / Math.PI) : Math.max(GHOST_RADIUS_PX, (count * 30) / (2 * Math.PI));
  return Math.max(GHOST_RADIUS_PX, px / Math.pow(2, zoom));
}
/** Translucency for ghost markers. */
export const GHOST_OPACITY = 0.4;
/** Default icon size at zoom 0. Matches Leaflet2DManager.config.defaultIconSize. */
const GHOST_ICON_SIZE = 32;
/** Show a name label by default when ghost count is at most this many.
 * Above this threshold, labels get noisy fast — count-only relies on hover.
 * Per Titus's smoke test ("if 6 or less"). */
const GHOST_LABEL_THRESHOLD = 6;

// ---- Eligible types (FIELD_SCHEMA-driven) ----

let _eligibleTypes: Set<string> | null = null;
function eligibleTypes(): Set<string> {
  if (_eligibleTypes) return _eligibleTypes;
  const out = new Set<string>();
  const schema = FIELD_SCHEMA as Record<string, Record<string, { type?: string; target?: string }> | undefined>;
  for (const [type, fields] of Object.entries(schema)) {
    if (!fields) continue;
    if (type === 'map') continue; // §1.4: pins don't target maps
    const loc = fields['location'];
    if (loc?.type === 'single_link' && loc?.target === 'location') {
      out.add(type);
    }
  }
  _eligibleTypes = out;
  return out;
}

export function isGhostEligible(type: string): boolean {
  return eligibleTypes().has(type);
}

// ---- Pure helpers ----

/**
 * Resolve the "location id" that determines a source pin's ghost neighborhood.
 *
 *   - Source element is a Location → its OWN id is the location everyone else
 *     should match against. (A pin pointing AT Eldoria should ghost every
 *     character/creature/object with `location === Eldoria.id`.)
 *   - Source element has a `location` single_link → use that link's value.
 *   - Anything else (or empty location) → null (no ghosts will spawn).
 *
 * Exported so the caller can disambiguate "no location to ghost from" from
 * other failure modes when surfacing toasts.
 */
export function resolveSourceLocationId(source: Element | undefined): string | null {
  if (!source) return null;
  if (source.type === 'location') return source.id;
  return linkIdOf((source as Record<string, unknown>).location);
}

/**
 * Compute the elements that should ghost around a source pin. Pure function.
 *
 * Rules (DESIGN_MAPS.md §3.8):
 *   - Source pin's locId resolved per `resolveSourceLocationId` (handles both
 *     Location pins and content-element pins).
 *   - Candidate must be an eligible type (character/creature/object) with the
 *     same `location` value.
 *   - Candidate must not already have a real pin on this map.
 *   - Candidate cannot be the source element itself.
 */
export function computeGhostCandidates(
  sourcePinElementId: string,
  mapId: string,
  elements: readonly Element[],
): Element[] {
  const source = elements.find(e => e.id === sourcePinElementId);
  const locId = resolveSourceLocationId(source);
  if (!locId) return [];

  const realPinElementIds = new Set<string>();
  for (const e of elements) {
    if (e.type === 'pin' && (e as Pin).map_id === mapId) {
      realPinElementIds.add((e as Pin).element_id);
    }
  }

  return elements.filter(e => {
    if (e.id === sourcePinElementId) return false;
    if (!isGhostEligible(e.type)) return false;
    if (linkIdOf((e as Record<string, unknown>).location) !== locId) return false;
    if (realPinElementIds.has(e.id)) return false;
    return true;
  });
}

/**
 * Position N ghosts evenly around (sourceX, sourceY) at the given radius.
 * First ghost is placed at the top (12 o'clock); subsequent ghosts walk
 * clockwise. `half`: on the upper or the lower half alone, spread evenly. Pure function.
 */
export function computeGhostPositions(
  sourceX: number,
  sourceY: number,
  count: number,
  radius: number = GHOST_RADIUS_PX,
  half?: 'over' | 'under',
): Array<{ x: number; y: number }> {
  if (count <= 0) return [];
  const out: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < count; i++) {
    // Start angle = -PI/2 puts the first ghost at top of circle.
    const angle = half ? (half === 'over' ? -1 : 1) * Math.PI * ((i + 0.5) / count) : (Math.PI * 2 * i) / count - Math.PI / 2;
    out.push({
      x: sourceX + radius * Math.cos(angle),
      // Storage Y grows UP (bottom-left), so SUBTRACTING the sin term
      // keeps the first ghost at 12 o'clock on screen and the walk clockwise.
      y: sourceY - radius * Math.sin(angle),
    });
  }
  return out;
}

// ---- Per-map cache (stateful, side-effect surface) ----

interface GhostMarkerEntry {
  ghostId: string;
  sourcePinId: string;
  elementId: string;
  marker: L.Marker;
  /** Optional name label marker (rendered when count ≤ GHOST_LABEL_THRESHOLD). */
  labelMarker?: L.Marker;
}

interface GhostMapCache {
  layer: L.LayerGroup;
  markersBySource: Map<string, GhostMarkerEntry[]>;
  /** By source: where its Pin stood when it was asked, and who came. Somebody taken away by hand stays in `came`. */
  askedAt: Map<string, { x: number; y: number; came: Set<string> }>;
  /** Reverse lookup: marker → entry for click/contextmenu handlers. */
  markerToEntry: WeakMap<L.Marker, GhostMarkerEntry>;
}

const ghostCacheByMap = new Map<string, GhostMapCache>();

function getOrCreateCache(mapId: string, lMap: L.Map): GhostMapCache {
  let cache = ghostCacheByMap.get(mapId);
  if (cache) return cache;
  const layer = L.layerGroup().addTo(lMap);
  cache = {
    layer,
    markersBySource: new Map(),
    askedAt: new Map(),
    markerToEntry: new WeakMap(),
  };
  ghostCacheByMap.set(mapId, cache);
  return cache;
}

/**
 * Tear down all ghost state for a given map. Called by map-tab.ts in
 * disposeMapTab to release Leaflet resources.
 */
export function disposeGhostsForMap(mapId: string, lMap: L.Map | null): void {
  const cache = ghostCacheByMap.get(mapId);
  if (!cache) return;
  try {
    if (lMap) lMap.removeLayer(cache.layer);
  } catch {
    /* noop */
  }
  cache.markersBySource.clear();
  ghostCacheByMap.delete(mapId);
}

/** Does the given source pin currently have any active ghosts on this map? */
export function hasActiveGhostsFor(mapId: string, sourcePinId: string): boolean {
  const cache = ghostCacheByMap.get(mapId);
  if (!cache) return false;
  const entries = cache.markersBySource.get(sourcePinId);
  return !!entries && entries.length > 0;
}

type GhostListener = (mapId: string) => void;
const ghostListeners = new Set<GhostListener>();
/** Told when ghosts came or went by a press. */
export function onGhostsChanged(listener: GhostListener): void {
  ghostListeners.add(listener);
}
const tellGhosts = (mapId: string): void => ghostListeners.forEach(l => l(mapId));

function removeEntry(cache: GhostMapCache, entry: GhostMarkerEntry): void {
  try {
    cache.layer.removeLayer(entry.marker);
    if (entry.labelMarker) cache.layer.removeLayer(entry.labelMarker);
  } catch { /* noop */ }
}

/** Did all of these come when this Pin was asked? True where nobody has asked. Whoever stood on the map since has to come anew. */
export function ghostsShowAll(mapId: string, sourcePinId: string, ids: readonly string[]): boolean {
  const cache = ghostCacheByMap.get(mapId);
  if (!cache?.markersBySource.has(sourcePinId)) return true;
  const came = cache.askedAt.get(sourcePinId)?.came;
  return ids.every(id => came?.has(id));
}

/** Take a Pin's ghosts away; tells nobody. */
export function clearGhostsAt(mapId: string, sourcePinId: string): void {
  const cache = ghostCacheByMap.get(mapId);
  for (const entry of cache?.markersBySource.get(sourcePinId) ?? []) removeEntry(cache!, entry);
  cache?.markersBySource.delete(sourcePinId);
}

/** Only the ghosts at this Pin that `stays` holds; tells nobody. */
function keepGhosts(cache: GhostMapCache, pinId: string, stays: (elementId: string) => boolean): void {
  const came = cache.askedAt.get(pinId)?.came;
  for (const id of came ?? []) if (!stays(id)) came!.delete(id);
  const entries = cache.markersBySource.get(pinId) ?? [];
  const stay = entries.filter(e => stays(e.elementId));
  if (stay.length === entries.length) return;
  for (const e of entries) if (!stay.includes(e)) removeEntry(cache, e);
  if (stay.length > 0) cache.markersBySource.set(pinId, stay); else cache.markersBySource.delete(pinId);
}

/** These stand on the map now (`standing-pins.ts`): nobody is there twice, whichever Pin their ghost is at. */
export function dropGhostsOf(mapId: string, standing: ReadonlySet<string>): void {
  const cache = ghostCacheByMap.get(mapId);
  for (const pinId of [...(cache?.markersBySource.keys() ?? [])]) keepGhosts(cache!, pinId, id => !standing.has(id));
}

/** `spotOf`: a place to ask at that is no Pin, the middle of a Zone. The world changed: a ghost of somebody who left goes, and all of a Pin's that moved or is gone. Tells nobody. */
export function dropStaleGhosts(mapId: string, elements: readonly Element[], spotOf: (id: string) => Pick<Pin, 'x' | 'y' | 'element_id'> | undefined = () => undefined): void {
  const cache = ghostCacheByMap.get(mapId);
  if (!cache) return;
  for (const pinId of [...cache.markersBySource.keys()]) {
    const pin = spotOf(pinId) ?? elements.find((e): e is Pin => e.type === 'pin' && e.id === pinId);
    const asked = cache.askedAt.get(pinId);
    if (!pin || pin.x !== asked?.x || pin.y !== asked?.y) { clearGhostsAt(mapId, pinId); continue; }
    const there = new Set(computeGhostCandidates(pin.element_id, mapId, elements).map(e => e.id));
    keepGhosts(cache, pinId, id => there.has(id));
  }
}

interface ToggleArgs {
  mapId: string;
  sourcePinId: string;
  sourcePinElementId: string;
  sourcePinX: number;
  sourcePinY: number;
  canvasHeight: number;
  lMap: L.Map;
  onToast: (msg: string, level: 'info' | 'error') => void;
  /** Who stands on the map already (`standing-pins.ts`), and the half of the ring they leave free at this Pin. */
  standing?: ReadonlySet<string>;
  half?: 'over' | 'under';
}

/**
 * Toggle ghost pins around a source pin. If the source already has ghosts,
 * remove them. Otherwise compute candidates and spawn. Returns the number
 * of ghosts now showing (0 means toggled off; > 0 means just spawned).
 */
export function toggleGhostsAtSourcePin(args: ToggleArgs): number {
  const { mapId, sourcePinId, sourcePinElementId, sourcePinX, sourcePinY, canvasHeight, lMap, onToast } = args;

  // Toggle-off: source already has active ghosts.
  if (hasActiveGhostsFor(mapId, sourcePinId)) {
    clearGhostsAt(mapId, sourcePinId);
    tellGhosts(mapId);
    return 0;
  }

  // Toggle-on: compute candidates from current state.
  const elements = getState().data.elements;
  const sourceEl = elements.find(e => e.id === sourcePinElementId);
  if (!sourceEl) {
    onToast('The element this pin stands for is not in this world any more.', 'error');
    return 0;
  }
  const locId = resolveSourceLocationId(sourceEl);
  if (!locId) {
    // Content-element source with no location link. Location-element sources
    // never trip this since their own id is the locId. Toast wording reflects
    // that nuance.
    onToast("This pin's element has no location set, so there is nothing to show beside it.", 'info');
    return 0;
  }
  const there = computeGhostCandidates(sourcePinElementId, mapId, elements);
  const candidates = there.filter(e => !args.standing?.has(e.id));
  if (candidates.length === 0) {
    onToast(there.length > 0 ? 'Everybody who is there stands on the map already.' : 'No other elements are at this location.', 'info');
    return 0;
  }

  const half = args.half;
  const positions = computeGhostPositions(sourcePinX, sourcePinY, candidates.length, ghostRadius(candidates.length, lMap.getZoom(), !!half), half);
  const cache = getOrCreateCache(mapId, lMap);
  const entries: GhostMarkerEntry[] = [];
  // Auto-label when the candidate set is small enough to read without
  // clutter. Above the threshold the ring is the primary affordance; hover
  // tooltips remain for individual names.
  const showLabels = candidates.length <= GHOST_LABEL_THRESHOLD;
  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    const pos = positions[i];
    const ghostId = `ghost:${sourcePinId}:${el.id}`;
    const visual = pinVisualFor(el.type);
    // Not the world's own yet: the word beside the name, as in the list.
    const mark = proposedMarkOf(el);
    const latlng = storageToLeaflet({ x: pos.x, y: pos.y }, canvasHeight);

    const marker = L.marker(latlng, {
      icon: L.icon({
        iconUrl: visual.iconUrl,
        iconSize: [GHOST_ICON_SIZE, GHOST_ICON_SIZE],
        iconAnchor: [GHOST_ICON_SIZE / 2, GHOST_ICON_SIZE / 2],
        className: 'atlas-ghost-pin-icon',
      }),
      opacity: GHOST_OPACITY,
      // High z-index so ghosts render above real pins (caller's intent: see
      // what's around). Default Leaflet zIndexOffset is 0; +500 keeps us
      // above standard markers without clobbering popovers.
      zIndexOffset: 500,
      title: `${nameOrUnnamed(el, { start: true })}${mark ? ` (${proposedWord(mark)})` : ''} · left click to select, right click to remove`,
    });

    // Optional name label rendered as a separate divIcon marker, anchored
    // below the ghost icon. interactive: false so the label doesn't block
    // clicks on the icon. Mirrors the Leaflet2DManager pin-label pattern.
    //
    // Width tuned to be narrower than the arc-spacing between adjacent
    // ghosts at radius 45 (≈47px at count=6), so labels don't visually bleed
    // into neighbor icons. Inner span clips with ellipsis for long names.
    let labelMarker: L.Marker | undefined;
    if (showLabels) {
      const labelText = nameOrUnnamed(el, { start: true });
      const labelW = 90;
      const labelH = 18;
      const labelAnchorY = -(GHOST_ICON_SIZE / 2 + 14);
      labelMarker = L.marker(latlng, {
        icon: L.divIcon({
          className: `atlas-ghost-pin-label${mark ? ' is-proposed' : ''}`,
          html: `<span>${escapeText(labelText)}</span>${mark ? `<span>${escapeText(proposedWord(mark))}</span>` : ''}`,
          iconSize: [labelW, labelH],
          iconAnchor: [labelW / 2, labelAnchorY],
        }),
        interactive: false,
        zIndexOffset: 501,
        opacity: GHOST_OPACITY + 0.2, // slightly less transparent than the icon
      });
    }

    const entry: GhostMarkerEntry = {
      ghostId,
      sourcePinId,
      elementId: el.id,
      marker,
      labelMarker,
    };

    // Left click → select the element. Stop propagation so the underlying
    // map-click handler (pin-placement check) doesn't also fire.
    marker.on('click', (e) => {
      L.DomEvent.stop(e.originalEvent ?? e);
      const worldId = getState().active?.worldId;
      if (!worldId) return;
      patchSlice('ui', { ...getState().ui, selectedElementId: el.id });
      navigate(elementHash(worldId, el.id));
    });

    // Right click → prune this single ghost.
    marker.on('contextmenu', (e) => {
      L.DomEvent.stop(e.originalEvent ?? e);
      pruneSingleGhost(mapId, ghostId);
    });

    cache.markerToEntry.set(marker, entry);
    entries.push(entry);
    cache.layer.addLayer(marker);
    if (labelMarker) cache.layer.addLayer(labelMarker);
  }
  cache.markersBySource.set(sourcePinId, entries);
  cache.askedAt.set(sourcePinId, { x: sourcePinX, y: sourcePinY, came: new Set(candidates.map(e => e.id)) });
  tellGhosts(mapId);
  return entries.length;
}


/** Remove a single ghost by ghostId. No-op if not found. */
export function pruneSingleGhost(mapId: string, ghostId: string): void {
  const cache = ghostCacheByMap.get(mapId);
  if (!cache) return;
  for (const [sourceId, entries] of cache.markersBySource.entries()) {
    const idx = entries.findIndex(e => e.ghostId === ghostId);
    if (idx === -1) continue;
    removeEntry(cache, entries[idx]);
    entries.splice(idx, 1);
    if (entries.length === 0) {
      cache.markersBySource.delete(sourceId);
    }
    tellGhosts(mapId);
    return;
  }
}
