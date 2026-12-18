/**
 * A world just downloaded or imported whose files could not be read back (conv. 205): its files stay and its
 * row stays, but it is not open. Left open it would stand empty, and every room would say it holds nothing.
 * The world that was open before has already been left by then, so nothing is given back here;
 * `activateWorld` gives its own prior world back.
 */
import { getState, patchSlice } from '../core/state';
import { getActiveStore, setActiveStore } from '../core/active-store';
import { saveRegistry } from '../registry/registry';
import { detachSyncEngine } from '../sync/sync-attach';
import { showProblem } from '../ui/problem-fixes';
import { toastManager } from '../ui/toast-manager';
import type { FsFolderStore } from '../store/folder-store-fs';

export async function leaveUnreadWorld(worldId: string, store: FsFolderStore, err: unknown): Promise<void> {
  if (getActiveStore() !== store) return; // a newer open took the screen: its world stands
  detachSyncEngine();
  await store.close().catch(() => {});
  setActiveStore(null);
  const registry = { ...getState().registry, active_world_id: undefined };
  saveRegistry(registry);
  patchSlice('registry', registry);
  patchSlice('data', { elements: [] });
  patchSlice('ui', { ...getState().ui, selectedElementId: null });
  patchSlice('active', null);
  showProblem(err, {
    doing: 'opening this world', worldId, alwaysRetry: true,
    retry: async () => { await (await import('../sidebar/worlds-sidebar')).activateWorld(worldId, toastManager); },
  });
}
