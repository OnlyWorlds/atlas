/**
 * Which Locations are not on a map yet, while the map waits for them ("Put a Location here"). The search a press opens
 * offers these. Where it is exactly one, the line over the map names it and a press puts it there; both ask
 * `oneToPut`, so what the line says is what a press does.
 */
import { getState } from '../../core/state';
import { linkIdOf } from '../../core/guide';
import { locationsByZone } from '../../core/on-map';
import { loreFor } from '../../core/parlor-room';
import type { Element } from '../../core/types';

/** The ids of what stands on this map: by a Pin, or as a Location whose own area is drawn here (1.187.0); an area several have is no one's own. */
export function standsOn(mapId: string): Set<string> {
  const { elements } = getState().data;
  const having = new Map<unknown, number>();
  const zone = (e: Element): unknown => linkIdOf((e as unknown as Record<string, unknown>).zone);
  for (const e of elements) if (e.type === 'location') having.set(zone(e), (having.get(zone(e)) ?? 0) + 1);
  const drawn = locationsByZone(elements, mapId);
  const ids = new Set(elements.filter(e => drawn.has(e.id) && having.get(zone(e)) === 1).map(e => e.id));
  for (const e of elements) if (e.type === 'pin' && e.map_id === mapId && typeof e.element_id === 'string') ids.add(e.element_id);
  return ids;
}

/** The one Location left to put on the waiting map; null with none or more, or once "Another one" was pressed. */
export function oneToPut(): Element | null {
  const p = getState().ui.pinPlacement;
  if (!p || p.elementId !== null || p.another) return null;
  const on = standsOn(p.mapId);
  const left = loreFor(null).filter(e => e.type === 'location' && !on.has(e.id));
  return left.length === 1 ? left[0] : null;
}
