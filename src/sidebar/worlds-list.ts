/**
 * Every way to the list of worlds that is not the sidebar's own toggle: the arrow beside the world's name on a phone's
 * Home, and "All your worlds" where a world waits for one press. The list is the sidebar's; on a narrow window that is a drawer.
 */
import { getState, patchSlice } from '../core/state';
import { setSidebarModePref } from '../core/ui-prefs';
import { isNarrowSidebar, openDrawer } from '../layout/narrow-layout';

export function openWorldsList(): void {
  const { ui } = getState();
  if (ui.sidebarMode !== 'worlds' || !ui.sidebarWritingOverride) {
    patchSlice('ui', { ...ui, sidebarMode: 'worlds', sidebarWritingOverride: true });
    setSidebarModePref('worlds');
  }
  if (isNarrowSidebar()) openDrawer('sidebar');
}
