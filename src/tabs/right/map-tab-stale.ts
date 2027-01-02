/**
 * The pane of a map tab whose map is gone from the world it belongs to: deleted in another window, or by a sync.
 * Another world's map is never in front (`front-tab.ts`), so it has no pane. While the world is still read nobody knows
 * yet, and nothing is said; the right pane draws this again once it is (`right-pane.ts`, `frontMapIs`).
 */

import { getState, patchSlice } from '../../core/state';

export function renderStaleMapPane(pane: HTMLElement, mapId: string): void {
  if (getState().data.loading) { pane.innerHTML = ''; return; }
  pane.innerHTML = `
    <div class="atlas-empty-state atlas-map-stale-pane" data-role="map-stale-pane">
      <div class="material-symbols-outlined atlas-map-stale-icon" aria-hidden="true">cloud_off</div>
      <div class="atlas-map-stale-title">This map is no longer in this world</div>
      <div class="atlas-map-stale-sub">It may have been deleted in another window.</div>
      <button type="button" class="atlas-btn-ghost" data-action="close-stale">Close tab</button>
    </div>
  `;
  pane.querySelector<HTMLButtonElement>('[data-action="close-stale"]')?.addEventListener('click', () => {
    const ui = getState().ui;
    const tabIdx = ui.rightTabs.findIndex(t => t.kind === 'map' && t.mapId === mapId);
    if (tabIdx < 0) return;
    const next = [...ui.rightTabs];
    next.splice(tabIdx, 1);
    const active = ui.rightActiveIndex >= tabIdx ? Math.max(0, ui.rightActiveIndex - 1) : ui.rightActiveIndex;
    patchSlice('ui', { ...ui, rightTabs: next, rightActiveIndex: active });
  });
}
