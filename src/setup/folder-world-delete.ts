/**
 * Delete a world and its files from the home folder, and leave the person's
 * own files in that folder unless they chose otherwise.
 *
 * Everything that could write into the folder closes first, as for a world
 * kept in this browser (`browser-world-delete.ts`): the rooms flush, the sync
 * engine detaches, the open store closes, a parked store is evicted and its
 * close awaited. The entry leaves the registry only once the world's files
 * are gone; on a failure it stays, and the caller opens the world again.
 */

import { dropRecordsOf } from '../core/scene-record';
import { getState, patchSlice } from '../core/state';
import { getActiveStore, setActiveStore, evictParkedStore, awaitEviction } from '../core/active-store';
import { enqueueActivationTask } from '../core/activation-chain';
import { flushBeforeLeavingWorld } from '../core/leave-flush';
import { deleteWorldEntry, saveRegistry } from '../registry/registry';
import { registryCopyLanded } from '../registry/registry-copy';
import { deleteHandle } from '../store/handle-vault';
import { cameSince, namedPictures, ownEntries, type OwnEntry } from '../store/own-files';
import { detachSyncEngine, getCurrentSyncWorldId } from '../sync/sync-attach';
import { clearSyncIssues } from '../sync/sync-issues';
import { deleteWorldFolderUnderRoot, worldFolderToDelete, type FolderLeft } from './atlas-root-flow';
import type { WorldRegistryEntry } from '../core/types';

export type FolderDeleteResult =
  | { ok: true; left: FolderLeft }
  /** Nothing was touched: these came into the folder after the person read what is in it. */
  | { ok: false; came: string[]; now: OwnEntry[] }
  /** The world stays in the list. `closed`: its store closed for the delete, so it wants opening again. */
  | { ok: false; error: unknown; closed: boolean };

/** What of the person's own lies in this world's folder. Throws a `PlainError` where the folder may not be deleted from here. */
export async function ownInWorldFolder(world: WorldRegistryEntry): Promise<OwnEntry[]> {
  const root = await worldFolderToDelete(world);
  const dir = await root.getDirectoryHandle(world.folder.folder_name);
  return ownEntries(dir, '', await namedPictures(dir));
}

/** `takeOwn`: the person's files go too, as many as `shown` named and no other. */
export async function deleteFolderWorld(
  world: WorldRegistryEntry, opts: { takeOwn: boolean; shown: readonly OwnEntry[] },
): Promise<FolderDeleteResult> {
  return enqueueActivationTask(async (): Promise<FolderDeleteResult> => {
    let closed = false;
    try {
      // Refusals first, before anything closes: a world that may not be deleted stays open and working.
      await worldFolderToDelete(world);
      let take: OwnEntry[] = [];
      if (opts.takeOwn) {
        const now = await ownInWorldFolder(world);
        const came = cameSince(opts.shown, now);
        if (came.length > 0) return { ok: false, came, now };
        take = now;
      }
      const wasActive = getState().active?.worldId === world.id;
      // The rooms' pending saves land before the close: none may write a file back after the delete.
      if (wasActive) await flushBeforeLeavingWorld();
      if (getCurrentSyncWorldId() === world.id) detachSyncEngine();
      if (wasActive) {
        closed = true;
        const store = getActiveStore();
        if (store) await store.close().catch(() => {});
        setActiveStore(null);
      }
      evictParkedStore(world.id);
      await awaitEviction(world.id);
      const left = await deleteWorldFolderUnderRoot(world, { take });
      clearSyncIssues(world.id);
      dropRecordsOf(world.id);
      const next = deleteWorldEntry(getState().registry, world.id);
      saveRegistry(next);
      // Out of state at once: a save from the old state during the wait below would merge the world back. The
      // copy holds the save before the handle goes, or a kill between them lists the world with no handle.
      patchSlice('registry', next);
      if (wasActive) {
        patchSlice('active', null);
        patchSlice('data', { elements: [] });
        patchSlice('ui', { ...getState().ui, selectedElementId: null });
      }
      await registryCopyLanded();
      await deleteHandle(world.folder.handle_key).catch(() => {});
      return { ok: true, left };
    } catch (error) {
      return { ok: false, error, closed };
    }
  });
}
