/**
 * A world of the list, found in another folder than the one Atlas keeps for it (law 208). The kept folder was
 * renamed or moved, its disk has another letter now, or its drive is off and somebody opens a backup. Nobody
 * can tell these apart from here, so the person is asked, once; the row, its key, seat and settings stay.
 */
import { abandonParkedStore, getActiveStore, setActiveStore } from '../core/active-store';
import { enqueueActivationTask } from '../core/activation-chain';
import { flushBeforeLeavingWorld } from '../core/leave-flush';
import { getState, patchSlice } from '../core/state';
import type { WorldRegistryEntry } from '../core/types';
import { keepPrefsOver } from '../core/world-prefs';
import { saveRegistry, updateWorldEntry } from '../registry/registry';
import { FsFolderStore } from '../store/folder-store-fs';
import { writeJsonAtomic } from '../store/fs-utils';
import { loadHandle, queryWritable, storeHandle } from '../store/handle-vault';
import { detachSyncEngine } from '../sync/sync-attach';
import { withinDriveWait, whereFolderIs } from './folder-away';

/**
 * The folder kept under `handleKey`, beside the picked one. `none`: nothing is kept. `same`: it is the picked
 * one. `there`: another one, and it answers. `away`: another one that is not there, does not answer in two
 * seconds, or cannot be asked (on the web its permission would have to be asked for first).
 */
export async function keptFolder(handleKey: string, picked: FileSystemDirectoryHandle): Promise<'none' | 'same' | 'there' | 'away'> {
  return withinDriveWait(async () => {
    const kept = await loadHandle(handleKey);
    if (!kept) return 'none';
    try { if (await kept.isSameEntry(picked)) return 'same'; } catch { /* not told: asked for itself below */ }
    return await queryWritable(kept) && await whereFolderIs(kept) === 'there' ? 'there' : 'away';
  }, 'away');
}

/** The one question, for one world or for all that a picked OnlyWorlds folder holds. */
export function askToOpenFromPicked(names: readonly string[]): boolean {
  if (names.length === 1) return window.confirm(`Atlas cannot reach the folder it knows for "${names[0]}". Open the world from the folder you picked from now on? The other folder is not changed.`);
  const some = names.slice(0, 3).map(n => `"${n}"`), more = names.length - some.length;
  const list = more > 0 ? `${some.join(', ')} and ${more} more` : `${some.slice(0, -1).join(', ')} and ${some[some.length - 1]}`;
  return window.confirm(`Atlas cannot reach the folders it knows for ${list}. Open these worlds from the folder you picked from now on? The other folders are not changed.`);
}

/**
 * The picked folder takes the kept one's place. An older copy may hold edits that were sent long ago, or were
 * overtaken since: a linked world's first sync therefore reviews before it writes, as a cleared world's does.
 * The open world is closed here, and the caller opens it again.
 */
export async function openFromPicked(row: WorldRegistryEntry, picked: FileSystemDirectoryHandle, pathHint: string, worldJson: object): Promise<void> {
  const commit = async (): Promise<void> => {
    await putLinkBack(row, picked, worldJson);
    await keepPrefsOver(row.id, picked);
    await storeHandle(row.folder.handle_key, picked);
    const next = updateWorldEntry(getState().registry, row.id, {
      folder: { ...row.folder, folder_name: picked.name, last_path_hint: pathHint },
      ...(row.api ? { review_first_sync: true } : {}),
    });
    saveRegistry(next);
    patchSlice('registry', next);
  };
  if (getState().active?.worldId !== row.id) {
    await abandonParkedStore(row.id);
    return commit();
  }
  await enqueueActivationTask(async () => {
    await getActiveStore()?.abandon();
    await abandonParkedStore(row.id);
    const store = new FsFolderStore({ onDisk: true });
    // Refused here, the world stays on the screen with what was typed, and the folder can be picked again.
    await store.open(picked);
    try { await commit(); } catch (err) { await store.close().catch(() => {}); throw err; }
    // What the rooms still hold had no folder to go to: it goes into this one.
    detachSyncEngine();
    setActiveStore(store);
    await flushBeforeLeavingWorld();
    await store.close().catch(() => {});
    setActiveStore(null);
    patchSlice('active', null);
  });
}

/** The link that goes on is this list's own: a folder's provenance lines are about its own slice, and go before it. */
export async function putLinkBack(row: Pick<WorldRegistryEntry, 'api'>, folder: FileSystemDirectoryHandle, worldJson: object): Promise<void> {
  if (!row.api || !('source' in worldJson || 'exported_as' in worldJson)) return;
  const { source: _source, exported_as: _slice, ...rest } = worldJson as Record<string, unknown>;
  await writeJsonAtomic(folder, 'world.json', rest, { onDisk: true });
}
