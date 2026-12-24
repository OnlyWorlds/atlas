/**
 * A folder world whose folder cannot be reached. It stays on the list, its stored folder and its key with
 * it: a disk in another bag, or a network drive that is off, comes back. The app's shell tells a drive that
 * is away (`UnreachableError`) from a folder that is not there. A browser cannot: Chrome answers
 * `NotFoundError` for a deleted folder and an unplugged disk alike. So nothing is taken off by itself, on
 * either; where the folder may really be gone the person can take the world off, which deletes no file.
 */
import { evictParkedStore } from '../core/active-store';
import { appWords } from '../core/app-words';
import { getState, patchSlice } from '../core/state';
import type { WorldRegistryEntry } from '../core/types';
import { deleteWorldEntry, saveRegistry, storedRegistry } from '../registry/registry';
import { registryCopyLanded } from '../registry/registry-copy';
import { isUnreachableError } from '../store/fs-utils';
import { deleteHandle } from '../store/handle-vault';
import type { ToastManager } from '../ui/toast-manager';

/**
 * Does this error say that something was not found? A guess about a string: any of the thirty-odd directory
 * calls inside `store.open()` can answer so. `whereFolderIs` asks the folder itself.
 */
export function isFolderMissing(err: unknown): boolean {
  if (!err) return false;
  const e = err as { name?: string; message?: string };
  if (e.name === 'NotFoundError') return true;
  // Chrome occasionally throws as a generic Error with a message that names
  // the underlying cause. Best-effort string match for robustness.
  return typeof e.message === 'string' && /not\s*found|no such (file|directory)/i.test(e.message);
}

/** `missing`: it was not found, for whatever reason. `unreachable`: the app's shell says its drive is away. */
export type FolderIs = 'there' | 'missing' | 'unreachable';

/** Asked of the folder itself: reading one entry off it touches the directory. */
export async function whereFolderIs(handle: FileSystemDirectoryHandle): Promise<FolderIs> {
  try {
    // `values()` yields lazily; one step is enough to touch the directory.
    await (handle as unknown as { values(): AsyncIterableIterator<unknown> }).values().next();
    return 'there';
  } catch (err) {
    return isUnreachableError(err) ? 'unreachable' : isFolderMissing(err) ? 'missing' : 'there';
  }
}

const lineKey = (worldId: string): string => `folder-away:${worldId}`;
const told = new Map<string, ToastManager>();

/** Say why the world stays closed, with Try again (`open`) and, where its folder was not found, the way off the list. */
export function sayFolderAway(entry: WorldRegistryEntry, is: Exclude<FolderIs, 'there'>, toasts: ToastManager, open: () => void): void {
  const { id, name } = entry;
  untellFolder(id);
  told.set(id, toasts);
  const line = is === 'unreachable' ? appWords('open.driveAway', { name })
    : import.meta.env.VITE_ATLAS_SHELL ? appWords('open.folderMissing', { name })
    : `Atlas cannot find the folder of "${name}". It may be on a drive that is not connected.`;
  toasts.show(line, 'error', 0, {
    dedupeKey: lineKey(id),
    actions: [
      { label: 'Try again', run: open },
      ...(is === 'missing' ? [{ label: 'Take it off the list', quiet: true, run: () => takeOffList(entry) }] : []),
    ],
  });
}

/** What was said of the world's folder is over: it is open, or pressed again. */
export function untellFolder(worldId: string): void {
  told.get(worldId)?.dismiss(lineKey(worldId));
  told.delete(worldId);
}

/** The person's own word: the row, the stored folder and the key go, no file does. */
async function takeOffList({ id, name, folder }: WorldRegistryEntry): Promise<void> {
  if (!window.confirm(`Take "${name}" off your list? No file is deleted. To bring it back, open its folder again.`)) return;
  // As stored now: another tab may have opened, moved or removed the world while the line stood.
  let reg = getState().registry;
  try { reg = storedRegistry(); } catch { /* this tab's own */ }
  const now = reg.worlds.find(w => w.id === id);
  if (!now || now.where === 'browser' || now.folder.handle_key !== folder.handle_key || getState().active?.worldId === id) return;
  const next = deleteWorldEntry(reg, id);
  if (!saveRegistry(next)) return;
  patchSlice('registry', next);
  evictParkedStore(id);
  // The copy holds the save before the handle goes, or a kill between them lists the world with no folder.
  await registryCopyLanded();
  await deleteHandle(folder.handle_key).catch(() => {});
}
