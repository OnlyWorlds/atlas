/**
 * Which Locations are not on a map yet, while the map waits for them ("Put a Location here"). The search a press opens
 * offers these. Where it is exactly one, the line over the map names it and a press puts it there; both ask
 * `oneToPut`, so what the line says is what a press does.
 */
import { getState } from '../../core/state';
import { loreFor } from '../../core/parlor-room';
import type { Element } from '../../core/types';

/** The ids of what has a Pin on this map. */
export function pinnedOn(mapId: string): Set<string> {
  const ids = new Set<string>();
  for (const e of getState().data.elements) if (e.type === 'pin' && e.map_id === mapId && typeof e.element_id === 'string') ids.add(e.element_id);
  return ids;
}

/** The one Location left to put on the waiting map; null with none or more, or once "Another one" was pressed. */
export function oneToPut(): Element | null {
  const p = getState().ui.pinPlacement;
  if (!p || p.elementId !== null || p.another) return null;
  const on = pinnedOn(p.mapId);
  const left = loreFor(null).filter(e => e.type === 'location' && !on.has(e.id));
  return left.length === 1 ? left[0] : null;
}
