/**
 * A wood needs no sign (DESIGN_MAPS.md §3.15): gives the Pins the rule finds (`core/pins-by-name.ts`) their name alone,
 * and the others their sign, at every sync of the Pins and whenever an area comes, goes, is hidden or shown. And which
 * Pins' names show at all, by the map's own setting.
 */
import type { Element, Pin, WorldMap } from '../../core/types';
import { mapStyleOf } from '../../core/map-ink';
import { getEffectiveMapPrefs } from '../../core/map-view-prefs';
import { pinsByName } from '../../core/pins-by-name';
import { getState } from '../../core/state';
import { scheduleLabelDensity } from './map-label-density';
import type { MapTabCacheEntry } from './map-tab-cache';
import { pinVisualFor } from './pin-visuals';

export function refreshPinsByName(entry: MapTabCacheEntry): void {
  const elements = getState().data.elements;
  const pins = elements.filter((e): e is Pin => e.type === 'pin' && (e as Pin).map_id === entry.mapId);
  if (pins.length === 0) return;
  const byId = new Map<string, Element>(elements.map(e => [e.id, e] as const));
  const prefs = getEffectiveMapPrefs(entry.mapId);
  const overlay = entry.zoneOverlay;
  // The teardrop points at its spot, and a style prints the signs as part of its picture: both keep them.
  const signs = !overlay || prefs.pin_style === 'pin-shape' || !!mapStyleOf(byId.get(entry.mapId) as WorldMap | undefined);
  const byName = signs ? new Map<string, string>() : pinsByName(pins, byId, id => overlay.getArea(id));
  const color = pinVisualFor('location', false, prefs.pin_tint).color;
  let changed = false;
  for (const p of entry.manager.getAllPins()) {
    const zone = byName.get(p.id);
    if (entry.manager.setPinByName(p.id, zone === undefined ? null : { zone, color })) changed = true;
  }
  applyLabelVisibility(entry);
  if (changed) scheduleLabelDensity(entry);
}

/**
 * Toggle per-pin label visibility per the active prefs mode.
 *
 *  - 'auto':      every label visible here, then collision-culled.
 *  - 'always':    every label visible (Leaflet default).
 *  - 'hover':     all permanent labels hidden — atlas's custom .atlas-pin-tooltip
 *                 already covers hover-time naming, so this collapses to "off"
 *                 for the static label layer.
 *  - 'threshold': visible iff total pins on this map (after type filter) ≤ N.
 *  - 'never':     all labels hidden.
 *
 * Implementation reads each pin's `.label` Leaflet marker (created by
 * Leaflet2DManager.addPin when showLabels is true) and toggles its DOM-level
 * `display`. Cheaper than add/remove on the layer — survives pin updates.
 */
function applyLabelVisibility(entry: MapTabCacheEntry): void {
  const { pin_labels: mode, pin_label_threshold: threshold } = getEffectiveMapPrefs(entry.mapId);
  let show: boolean;
  // 'auto' shows everything here; the density pass that runs right after
  // culls the collisions by class (map-label-density.ts).
  if (mode === 'always' || mode === 'auto') show = true;
  else if (mode === 'never') show = false;
  else if (mode === 'hover') show = false; // hover handled by custom tooltip
  else if (mode === 'threshold') show = entry.manager.getVisiblePins().length <= threshold;
  else show = true;

  for (const p of entry.manager.getAllPins()) {
    if (p.byName) p.byName.named = show;
    const el = p.label?.getElement();
    if (!el) continue;
    (el as HTMLElement).style.display = show ? '' : 'none';
  }
}
