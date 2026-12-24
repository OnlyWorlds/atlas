/**
 * A world of the list, found in another folder than the one Atlas keeps for it (law 208). The kept folder was
 * renamed or moved, its disk has another letter now, or its drive is off and somebody opens a backup. Nobody
 * can tell these apart from here, so the person is asked, once; the row, its key, seat and settings stay. A
 * world that is open, or still opening, is not moved.
 */
import { dropParkedStore } from '../core/active-store';
import { enqueueActivationTask } from '../core/activation-chain';
import { PlainError } from '../core/plain-error';
import { getState, patchSlice, subscribe } from '../core/state';
import type { WorldRegistryEntry } from '../core/types';
import { keepPrefsOver } from '../core/world-prefs';
import { saveRegistry, updateWorldEntry } from '../registry/registry';
import { FsFolderStore } from '../store/folder-store-fs';
import { writeJsonAtomic } from '../store/fs-utils';
import { loadHandle, queryWritable, storeHandle } from '../store/handle-vault';
import type { ToastManager } from '../ui/toast-manager';
import { withinDriveWait, whereFolderIs } from './folder-away';

/**
 * The folder kept under `handleKey`, beside the picked one. `none`: nothing is kept. `same`: it is the picked
 * one. `there`: another one, and it answers. `away`: another one that is not there, or says nothing for two
 * seconds. `untold`: another one that may not be looked into now (on the web its permission has lapsed).
 */
export async function keptFolder(handleKey: string, picked: FileSystemDirectoryHandle): Promise<'none' | 'same' | 'there' | 'away' | 'untold'> {
  return withinDriveWait(async () => {
    const kept = await loadHandle(handleKey);
    if (!kept) return 'none';
    try { if (await kept.isSameEntry(picked)) return 'same'; } catch { /* not told: asked for itself below */ }
    const is = await queryWritable(kept) ? await whereFolderIs(kept) : 'unknown';
    return is === 'there' ? 'there' : is === 'unknown' ? 'untold' : 'away';
  }, 'away');
}

/** Another folder was picked for the world that is open, whose own is away. The door says it (`sayOpenHere`). */
export class OpenHereError extends Error {
  constructor(readonly row: WorldRegistryEntry) { super('that world is open'); }
}

const OPEN_HERE_KEY = 'open-here', ASK_EVERY_MS = 3_000;
let watch = 0;
/** It holds three steps, so it stays until it is closed by hand, that world is left, or its folder answers again. */
export function sayOpenHere({ id, name, folder }: WorldRegistryEntry, toasts: ToastManager): void {
  const line = `"${name}" is open here from the folder Atlas knows, and that folder cannot be reached. Copy anything you have not saved, open another world, then open this folder.`;
  if (toasts.update(OPEN_HERE_KEY, line)) return; // it stands, and is watched
  toasts.show(line, 'error', 0, { dedupeKey: OPEN_HERE_KEY, sticky: true });
  const mine = ++watch;
  const over = (): void => { left(); if (mine === watch) toasts.dismiss(OPEN_HERE_KEY); };
  const left = subscribe(() => { if (getState().active?.worldId !== id) over(); });
  void (async () => {
    for (;;) {
      await new Promise(r => { setTimeout(r, ASK_EVERY_MS); });
      if (mine !== watch || !toasts.update(OPEN_HERE_KEY, line)) return left(); // gone already
      // One question at a time, however long its drive takes.
      const kept = await loadHandle(folder.handle_key).catch(() => undefined);
      if (kept && await whereFolderIs(kept) === 'there') return over();
    }
  })();
}

/** The one question, for one world or for all that a picked OnlyWorlds folder holds. */
export function askToOpenFromPicked(names: readonly string[]): boolean {
  if (names.length === 1) return window.confirm(`Atlas cannot reach the folder it knows for "${names[0]}". Open the world from the folder you picked from now on? The other folder is not changed.`);
  const some = names.slice(0, 3).map(n => `"${n}"`), more = names.length - some.length;
  const list = more > 0 ? `${some.join(', ')} and ${more} more` : `${some.slice(0, -1).join(', ')} and ${some[some.length - 1]}`;
  return window.confirm(`Atlas cannot reach the folders it knows for ${list}. Open these worlds from the folder you picked from now on? The other folders are not changed.`);
}

export interface Found { row: WorldRegistryEntry; picked: FileSystemDirectoryHandle; pathHint: string; worldJson: object }

/**
 * The picked folders take the kept ones' places, in one turn on the activation chain: a world pressed before
 * may be open by then. Each by itself; answers those that stay as they were, and why. Throws when an open
 * holds the chain for two seconds: then nothing is stored, now or later.
 */
export async function openFromPicked(found: readonly Found[]): Promise<Array<{ row: WorldRegistryEntry; why: unknown }>> {
  const refused: Array<{ row: WorldRegistryEntry; why: unknown }> = [];
  let turn: 'waits' | 'begun' | 'given up' = 'waits';
  let begin = (): void => {};
  const begun = new Promise<void>(r => { begin = r; });
  const done = enqueueActivationTask(async () => {
    if (turn === 'given up') return;
    turn = 'begun';
    begin();
    for (const f of found) {
      try { await take(f); } catch (why) { refused.push({ row: f.row, why }); }
    }
  });
  await withinDriveWait(() => begun, undefined);
  if ((turn as string) !== 'begun') {
    turn = 'given up';
    throw new PlainError('Atlas is still opening a world. Try again in a moment.');
  }
  await done;
  return refused;
}

/** An older copy may hold edits that were sent long ago, or overtaken since: a linked world's first sync reviews before it writes. */
async function take({ row, picked, pathHint, worldJson }: Found): Promise<void> {
  if (getState().active?.worldId === row.id) throw new OpenHereError(row);
  dropParkedStore(row.id);
  // Opened once before it is stored: one that is read-only, or held elsewhere, does not become the known one.
  const store = new FsFolderStore({ onDisk: true });
  await store.open(picked);
  await store.close();
  await putLinkBack(row, picked, worldJson);
  await keepPrefsOver(row.id, picked);
  await storeHandle(row.folder.handle_key, picked);
  const next = updateWorldEntry(getState().registry, row.id, {
    folder: { ...row.folder, folder_name: picked.name, last_path_hint: pathHint },
    ...(row.api ? { review_first_sync: true, review_since: new Date().toISOString() } : {}),
  });
  saveRegistry(next);
  patchSlice('registry', next);
}

/** The link that goes on is this list's own: a folder's provenance lines are about its own slice, and go before it. */
export async function putLinkBack(row: Pick<WorldRegistryEntry, 'api'>, folder: FileSystemDirectoryHandle, worldJson: object): Promise<void> {
  if (!row.api || !('source' in worldJson || 'exported_as' in worldJson)) return;
  const { source: _source, exported_as: _slice, ...rest } = worldJson as Record<string, unknown>;
  await writeJsonAtomic(folder, 'world.json', rest, { onDisk: true });
}
