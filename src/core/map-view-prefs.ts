/**
 * Map visual prefs storage and effective-prefs computation.
 *
 * Two localStorage slices:
 *   - atlas_map_view_defaults: MapViewPrefs (atlas-global defaults)
 *   - atlas_map_view_prefs: Record<mapId, Partial<MapViewPrefs>> (per-map overrides)
 *
 * `getEffectiveMapPrefs(mapId)` merges atlas-global defaults with the per-map
 * partial override and returns the effective object — every field guaranteed
 * to have a value (never undefined).
 *
 * See DESIGN_MAPS.md §11 for the user-facing surface.
 */

import { prefStore } from './memory-world';
import { MAP_VIEW_PREFS_DEFAULTS_KEY, MAP_VIEW_PREFS_BY_MAP_KEY } from './constants';

export type PinStyle = 'icon' | 'round-icon' | 'pin-shape';
export type PinLabels = 'auto' | 'always' | 'hover' | 'threshold' | 'never';
export type PinTint = 'type-color' | 'accent' | 'muted';
export type ZoneLabels = 'auto' | 'always' | 'hover' | 'never';
export type ZoneLabelPosition = 'center' | 'below';
/**
 * Grid spacing in storage-coord pixels. Common presets are 50/100/200 (shown
 * as radio chips in the popover), but any positive integer is valid via the
 * "Custom" input. Defaults to 100.
 */
export type GridSpacing = number;

export interface MapViewPrefs {
  pin_style: PinStyle;
  pin_labels: PinLabels;
  pin_label_threshold: number;
  pin_tint: PinTint;
  show_grid: boolean;
  grid_spacing: GridSpacing;
  lock_pin_drag: boolean;
  zone_fill_opacity: number;
  zone_labels: ZoneLabels;
  zone_label_position: ZoneLabelPosition;
}

/**
 * Atlas factory defaults. Used as the starting point when neither user
 * defaults nor per-map overrides exist for a field.
 */
export const FACTORY_DEFAULTS: MapViewPrefs = {
  pin_style: 'icon',
  // 'auto' out of the box: every label that fits is shown, and a
  // label that would overprint a higher-ranked one drops — on a sparse map
  // this IS 'always' (Titus: pins discoverable at a glance), on
  // Sikelia's 196 pins it is the difference between a map and a wall
  // (`map-label-density.ts`). Existing saved user defaults are untouched
  // (this is only the factory floor).
  pin_labels: 'auto',
  pin_label_threshold: 6,
  pin_tint: 'type-color',
  show_grid: false,
  grid_spacing: 100,
  lock_pin_drag: false,
  zone_fill_opacity: 0.4,
  // 'auto' = every label that fits, collision-pruned, pins ranked
  // ahead of polygons ahead of lines and bigger zones ahead of smaller.
  // 'always' = labels always visible. 'hover' (wired via
  // ZoneOverlay) = labels fade in only when the zone is hovered. 'never' =
  // never shown.
  zone_labels: 'auto',
  // 'below' (default, Titus) = the label hangs off the zone's bottom
  // edge, so it never sits on the fill/markers and gets blocked. 'center' =
  // the old centroid placement.
  zone_label_position: 'below',
};

/**
 * Read atlas-global defaults from localStorage. Missing fields fall back to
 * FACTORY_DEFAULTS so the return is always a complete MapViewPrefs.
 */
export function getAtlasDefaults(): MapViewPrefs {
  const raw = readJson(MAP_VIEW_PREFS_DEFAULTS_KEY) as Partial<MapViewPrefs> | null;
  return { ...FACTORY_DEFAULTS, ...(raw ?? {}) };
}

/**
 * Write atlas-global defaults. Partial patch merges into existing storage.
 */
export function setAtlasDefaults(patch: Partial<MapViewPrefs>): void {
  const current = getAtlasDefaults();
  const next = { ...current, ...patch };
  writeJson(MAP_VIEW_PREFS_DEFAULTS_KEY, next);
}

/**
 * Reset atlas-global defaults to factory values. The per-map overrides
 * remain untouched — caller must explicitly clear those if desired.
 */
export function resetAtlasDefaults(): void {
  writeJson(MAP_VIEW_PREFS_DEFAULTS_KEY, FACTORY_DEFAULTS);
}

/**
 * Read all per-map overrides as a (mapId → partial) record.
 */
export function getAllMapOverrides(): Record<string, Partial<MapViewPrefs>> {
  return (readJson(MAP_VIEW_PREFS_BY_MAP_KEY) as Record<string, Partial<MapViewPrefs>> | null) ?? {};
}

/**
 * Read the per-map override for a single map (or null if none exists).
 */
export function getMapOverride(mapId: string): Partial<MapViewPrefs> | null {
  return getAllMapOverrides()[mapId] ?? null;
}

/**
 * Patch the per-map override for a map. Empty patch is a no-op; setting a
 * field to undefined removes it from the override (so the effective value
 * falls back to atlas-default).
 */
export function setMapOverride(mapId: string, patch: Partial<MapViewPrefs>): void {
  const all = getAllMapOverrides();
  const existing = all[mapId] ?? {};
  const merged: Partial<MapViewPrefs> = { ...existing };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete (merged as Record<string, unknown>)[k];
    else (merged as Record<string, unknown>)[k] = v;
  }
  if (Object.keys(merged).length === 0) {
    // No remaining overrides — drop the map's entry entirely.
    delete all[mapId];
  } else {
    all[mapId] = merged;
  }
  writeJson(MAP_VIEW_PREFS_BY_MAP_KEY, all);
}

/**
 * Clear the per-map override entirely. Effective prefs collapse to defaults.
 */
export function resetMapOverride(mapId: string): void {
  const all = getAllMapOverrides();
  if (!(mapId in all)) return;
  delete all[mapId];
  writeJson(MAP_VIEW_PREFS_BY_MAP_KEY, all);
}

/**
 * The re-key moves ids; stored state follows. Moves each old map id's
 * override to its new id. The record is not world-scoped (map ids are uuids),
 * so `worldId` is kept for a uniform call shape and ignored.
 */
export function remapMapViewPrefs(_worldId: string, map: ReadonlyMap<string, string>): void {
  const all = getAllMapOverrides();
  let changed = false;
  for (const [oldId, newId] of map) {
    if (!(oldId in all) || oldId === newId) continue;
    all[newId] = all[oldId];
    delete all[oldId];
    changed = true;
  }
  if (changed) writeJson(MAP_VIEW_PREFS_BY_MAP_KEY, all);
}

/**
 * Compute effective prefs for a map by merging factory defaults + atlas
 * global defaults + per-map override (in that order; later wins).
 */
export function getEffectiveMapPrefs(mapId: string): MapViewPrefs {
  return {
    ...FACTORY_DEFAULTS,
    ...getAtlasDefaults(),
    ...(getMapOverride(mapId) ?? {}),
  };
}

/**
 * "Save current map's effective prefs as the atlas-wide defaults."
 *
 * Reads the effective prefs for the source map and writes them to atlas
 * defaults. The source map's per-map override is RETAINED — Titus's rule:
 * "as soon as a map has ANY of its own settings, it can NOT be overwritten
 * this way." Even though the source map was the one we saved-from, it had
 * specific settings that motivated the save; clearing its override would
 * make a FUTURE 'Save as default' from another map silently re-pin it.
 * Other maps that have no override naturally follow the new defaults.
 */
export function saveMapPrefsAsDefault(mapId: string): void {
  const effective = getEffectiveMapPrefs(mapId);
  writeJson(MAP_VIEW_PREFS_DEFAULTS_KEY, effective);
  // Snapshot the source map's effective values into its own override so it
  // stays pinned even if defaults move later. If it had no override yet, this
  // creates one; if it had one, the values are now == defaults but the
  // override exists and prevents future drift.
  setMapOverride(mapId, effective);
}

// ----- internal localStorage helpers -----

function readJson(key: string): unknown {
  try {
    const raw = prefStore().getItem(key);
    if (raw === null) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    // The defaults are for every map, so they are this browser's also while a world is read from memory.
    (key === MAP_VIEW_PREFS_DEFAULTS_KEY ? localStorage : prefStore()).setItem(key, JSON.stringify(value));
  } catch {
    // Quota or private-mode failure — silent fail. Prefs are advisory; the
    // canvas still renders with factory defaults if storage isn't available.
  }
}
