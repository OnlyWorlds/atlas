/** An element's page, opened from the map: by its Pin, its name, its zone, or where it stands at a Location's Pin. */
import { getState, patchSlice } from '../../core/state';
import { navigate, elementHash } from '../../core/router';

/** The map tab stays as it is. */
export function openOnMap(elementId: string): void {
  const worldId = getState().active?.worldId;
  if (!worldId) return;
  patchSlice('ui', { ...getState().ui, selectedElementId: elementId, sidebarMode: 'elements' });
  navigate(elementHash(worldId, elementId));
}
