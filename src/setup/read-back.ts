/**
 * A world just downloaded, brought down again or imported whose files would not list when they were read
 * back (conv. 205). Its files and its row stay; it is put down, never left open on an empty list or on the
 * list of the world before it, and an ordinary open of it is queued: a passing fault opens it after all,
 * and one that lasts is said there, with its Retry. The caller's own outcome stands either way.
 */
import { getState, patchSlice } from '../core/state';
import { getActiveStore, setActiveStore } from '../core/active-store';
import { currentActivationGen } from '../core/activation-chain';
import { detachSyncEngine } from '../sync/sync-attach';
import { toastManager } from '../ui/toast-manager';
import type { FsFolderStore } from '../store/folder-store-fs';

/** `askedAt`: `currentActivationGen()` as the flow began. A world picked since then is the person's word, and is left to open. */
export async function openAgainAfterFailedRead(worldId: string, store: FsFolderStore, askedAt: number): Promise<void> {
  const { activateWorld } = await import('../sidebar/worlds-sidebar');
  if (getActiveStore() === store) {
    detachSyncEngine();
    setActiveStore(null);
    patchSlice('active', null);
    patchSlice('data', { elements: [] });
    patchSlice('ui', { ...getState().ui, selectedElementId: null });
    await store.close().catch(() => {});
  }
  // Never awaited: these flows run on the chain this open waits for.
  if (getActiveStore() === null && currentActivationGen() === askedAt) void activateWorld(worldId, toastManager);
}
