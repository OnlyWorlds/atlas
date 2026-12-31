/** An element's page opened from the map, and a map opened from a page. */
import { getState, patchSlice } from '../../core/state';
import { isNarrow, openDrawer } from '../../layout/narrow-layout';
import { navigate, elementHash } from '../../core/router';

/** By its Pin, its name, its zone, or where it stands at a Location's Pin. The map tab stays as it is. */
export function openOnMap(elementId: string): void {
  const worldId = getState().active?.worldId;
  if (!worldId) return;
  patchSlice('ui', { ...getState().ui, selectedElementId: elementId, sidebarMode: 'elements' });
  navigate(elementHash(worldId, elementId));
}

/**
 * Go to a map's address; on a narrow window, open the right drawer (the map) once that page has
 * settled. The listener is added before the navigation: `navigate` always fires a hashchange, a
 * synthetic one when the address is already the act's.
 */
export function navigateWithMap(to: string): void {
  if (isNarrow()) {
    const once = (e: HashChangeEvent): void => {
      window.removeEventListener('hashchange', once);
      // A synthetic event (the address did not change) carries no newURL.
      if ((e.newURL || window.location.href).endsWith(to) && isNarrow()) openDrawer('right');
    };
    window.addEventListener('hashchange', once);
  }
  navigate(to);
}
