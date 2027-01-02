/**
 * Open the right pane's Web on an element (onboarding step 2, #840's C1):
 * the guide's See <name>'s world, and a press on Home's picture.
 *
 *   The Web tab is made the active one (as a press on it would, so it is
 *   remembered with the other tabs), then the element's page opens. On a
 *   narrow window the Web is a drawer: it opens once the page has settled,
 *   since every change of address closes the drawers first.
 *
 *   Nothing is written to the world, and no tab closes.
 */

import { getState, patchSlice } from '../core/state';
import { elementHash, navigate } from '../core/router';
import { isNarrow, openDrawer } from '../layout/narrow-layout';
import { setWebLens } from '../core/web-lens';

let pendingOnce: ((e: HashChangeEvent) => void) | null = null;

export function openWebOn(worldId: string, elementId: string, opts: { lens?: string | null } = {}): void {
  // The Web draws what was asked for: an element's own web reads through no
  // lens, and Read this lens chooses that lens (#841's P3).
  setWebLens(worldId, opts.lens ?? null);
  const ui = getState().ui;
  const idx = ui.rightTabs.findIndex(t => t.kind === 'context');
  if (idx >= 0 && idx !== ui.rightActiveIndex) patchSlice('ui', { ...ui, rightActiveIndex: idx });
  const target = elementHash(worldId, elementId);
  // A press before the last one's page settled: its listener goes.
  if (pendingOnce) { window.removeEventListener('hashchange', pendingOnce); pendingOnce = null; }
  if (isNarrow()) {
    // Added before the navigation: `navigate` always fires a hashchange, a
    // synthetic one when the address is already the element's.
    const once = (e: HashChangeEvent): void => {
      window.removeEventListener('hashchange', once);
      pendingOnce = null;
      // A synthetic event (the address did not change) carries no newURL.
      if ((e.newURL || window.location.href).endsWith(target) && isNarrow()) openDrawer('right');
    };
    pendingOnce = once;
    window.addEventListener('hashchange', once);
  }
  navigate(target);
}

/** Test seam. */
export function resetOpenWebForTests(): void {
  if (pendingOnce) { window.removeEventListener('hashchange', pendingOnce); pendingOnce = null; }
}
