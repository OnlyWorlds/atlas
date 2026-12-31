/**
 * Open a world file (1.17, conv. 129; contract §5.2, §9 invariants 6
 * and 14; 2026-10-04).
 *
 * The reader (`store/world-file.ts`) refuses an unsafe or foreign file before
 * anything is written, and hands over the portable copy whoever made the file
 * (no link, no key, no sync files). A world already here, under any spelling
 * of its identity, is refused ("Open it" is the caller's). A world the
 * browser CLEARED, matched by its own id, is restored: the file is unpacked
 * into a fresh directory under the SAME entry; a linked one gets its `api`
 * block back from this browser's registry (the exact world id, the user
 * asked, and its sync reviews before it writes). A cleared world matched only
 * through a former link is not this world: the file opens as its own. Every
 * landing is a make (`openBrowserMake`: the Web Lock, `.atlas/making`,
 * world.json last, a failure removes the directory, a full origin is fatal).
 *
 * ONE OPEN PER WORLD AT A TIME: a second open of the same world
 * while one runs is refused in this tab and waits on a Web Lock across tabs,
 * and the identity is checked again just before the commit. The commit's
 * registry save must land, or the directory goes.
 */

import { getState, patchSlice } from '../core/state';
import { PlainError } from '../core/plain-error';
import { browserStorageFullSentence } from '../core/problems';
import { isBrowserWorld, removeBrowserWorldDir } from '../core/browser-worlds';
import { clearedOwnTwin, isQuotaError, openBrowserMake, withWorldLock, worldAlreadyHere } from '../core/browser-home';
import { createLocalWorld, saveRegistry, updateWorldEntry } from '../registry/registry';
import type { WorldRegistryEntry, WorldsRegistry } from '../core/types';
import type { ReadWorld, WorldFileEntry } from '../store/world-file';
import { diskApiBlock } from '../core/seat';
import { DownloadCancelledError } from '../sync/initial-download';
import { memoryDirectoryWith } from '../store/memory-dir';
import { MEMORY_WORLD_LINE, holdMemoryWorld, memoryWorldId } from '../core/memory-world';
import { startLanding, type Landing } from '../store/land-behind';
import { namesAhead } from '../store/names-ahead';
import { abandonLanding } from './browser-first-download';
import { settleIfLandingFailed } from './landing-failed';
import { appWords } from '../core/app-words';

export type OpenWorldFileOutcome =
  | { kind: 'opened' | 'restored'; worldId: string }
  /** Opened beside the world it copies, view only (`asCopy`, conv. 177). */
  | { kind: 'copied'; worldId: string }
  /** The same world (or, with `asCopy`, the same copy) is already in Atlas: nothing was written. */
  | { kind: 'already'; worldId: string }
  /** The where-question was cancelled: nothing was written. */
  | { kind: 'cancelled' };

export interface OpenWorldFileOpts {
  /**
   * Asked only when the file is a NEW world (never for a restore, never for
   * one already here), before anything is written (contract §5.2). The answer
   * itself is the caller's to act on: the world always lands in this browser
   * first, and a folder answer is the §4 move after it opens. Null cancels.
   */
  chooseWhere?: () => Promise<'browser' | 'folder' | null>;
  /**
   * Open the file as a view-only copy beside the world it holds (conv. 177):
   * a fresh world id, `snapshot_of`, `writable: false`, in this browser.
   * Never a restore, never the where-question.
   */
  asCopy?: boolean;
  /** The reader's limits for this open (a take link's are smaller than a picked file's); the SDK's when absent. */
  readLimits?: { maxBytes?: number; maxEntries?: number };
  /**
   * Always a new world of the person's own (a take link): a fresh world id, in
   * `world.json` and in its entry, matched to nothing here (no "already", no
   * restore, no held seat, no copy mark). Never the where-question: the
   * caller asked before.
   */
  fresh?: boolean;
}

const REGISTRY_NOT_SAVED =
  import.meta.env.VITE_ATLAS_SHELL ? appWords('file.listNotSaved') : 'Atlas could not save its list of worlds in this browser, so the world file was not opened. Free some space in this browser, then try again.';
/** The same, for a world from a take link (`fresh`): the person never had a file. */
const REGISTRY_NOT_SAVED_TAKE =
  import.meta.env.VITE_ATLAS_SHELL ? appWords('take.listNotSaved') : 'Atlas could not save its list of worlds in this browser, so the world from the link was not opened. Free some space in this browser, then open the link again from the page that made it.';

/** World ids being opened from a file in this tab. */
const opening = new Set<string>();

/** What the file is, against the registry as it is now. */
function placeOf(reg: WorldsRegistry, worldId: string): { restore: WorldRegistryEntry | null; already: WorldRegistryEntry | null } {
  const restore = clearedOwnTwin(reg, worldId);
  if (restore) return { restore, already: null };
  const here = worldAlreadyHere(reg, worldId);
  // A cleared world that is not this one (matched through a former link)
  // does not stand in the way: the file opens as its own.
  const blocks = here && !(isBrowserWorld(here) && here.cleared_at);
  return { restore: null, already: blocks ? here! : null };
}

/**
 * Files written at once. One at a time, Firefox's browser storage took 16 s
 * for Moppetopia's 320 files against Chromium's 1.2 s (2026-10-14);
 * each file's lookups and writer cost it about 50 ms, and they overlap.
 */
export const WRITE_CONCURRENCY = 8;

/**
 * Land a world's files in `dir`, `world.json` last. `stopped` is asked before
 * each file: once it says yes no file starts, the ones in flight finish, and
 * the landing throws `DownloadCancelledError` without writing `world.json`
 * (the caller removes the half-made world, as on any failure).
 *
 * Browser storage only (a browser world's landing, `land-behind.ts`): its creates
 * keep their own names, as browser storage's do everywhere (`createdOnDisk`).
 */
export async function writeAll(dir: FileSystemDirectoryHandle, files: WorldFileEntry[], worldJson: Uint8Array, onWritten?: (done: number, total: number) => void, stopped?: () => boolean): Promise<void> {
  // Each folder is looked up (and made) once, however many files land in it.
  const dirs = new Map<string, Promise<FileSystemDirectoryHandle>>();
  const dirFor = (segs: string[]): Promise<FileSystemDirectoryHandle> => {
    if (segs.length === 0) return Promise.resolve(dir);
    const key = segs.join('/');
    let p = dirs.get(key);
    if (!p) {
      p = dirFor(segs.slice(0, -1)).then(parent => parent.getDirectoryHandle(segs[segs.length - 1], { create: true }));
      dirs.set(key, p);
    }
    return p;
  };
  const write = async (path: string, data: Uint8Array): Promise<void> => {
    const segs = path.split('/');
    const d = await dirFor(segs.slice(0, -1));
    const w = await (await d.getFileHandle(segs[segs.length - 1], { create: true })).createWritable();
    try {
      await w.write(data as unknown as BufferSource);
      await w.close();
    } catch (err) {
      await w.abort().catch(() => {});
      throw err;
    }
  };
  const rest = files.filter(f => f.path !== 'world.json');
  const total = rest.length + 1;
  let done = 0;
  let next = 0;
  let failed = false;
  const lane = async (): Promise<void> => {
    while (!failed && next < rest.length) {
      if (stopped?.()) {
        failed = true;
        throw new DownloadCancelledError();
      }
      const f = rest[next++];
      try {
        await write(f.path, f.data);
        onWritten?.(++done, total);
      } catch (err) {
        failed = true; // no lane starts another file; the caller removes the half-made world
        throw err;
      }
    }
  };
  const lanes = Array.from({ length: Math.min(WRITE_CONCURRENCY, rest.length) }, lane);
  const settled = await Promise.allSettled(lanes);
  const refused = settled.find((s): s is PromiseRejectedResult => s.status === 'rejected');
  if (refused) throw refused.reason;
  if (stopped?.()) throw new DownloadCancelledError();
  await write('world.json', worldJson); // last: nothing says "world" until every other file landed
  onWritten?.(total, total);
}

/**
 * Open the file's files from memory and land them in the make's directory
 * behind it (#865): the door commits at once and the world opens on the
 * landing's root (`worldHandleFor`). Their buffers are the memory's, uncopied.
 */
async function landFiles(make: { dir: string; handle: FileSystemDirectoryHandle }, files: WorldFileEntry[], worldJson: Uint8Array): Promise<Landing> {
  const mem = await memoryDirectoryWith([...namesAhead(files).filter(f => f.path !== 'world.json'), { path: 'world.json', data: worldJson }]);
  return startLanding(make.dir, mem, make.handle);
}

/** Open a world file's bytes. Refusals throw a `PlainError`, having written nothing. */
export async function openWorldFile(bytes: Uint8Array, opts: OpenWorldFileOpts = {}): Promise<OpenWorldFileOutcome> {
  const { readWorldZip } = await import('../store/world-file');
  return openWorldFiles(readWorldZip(bytes, opts.readLimits), opts);
}

/**
 * Open a world's files as the reader hands them over, when Atlas made them
 * itself in this call (a public world's copy): the same road, with no zip
 * written and read back in between.
 */
export async function openWorldFiles(read: ReadWorld, opts: OpenWorldFileOpts = {}): Promise<OpenWorldFileOutcome> {
  // A fresh world is keyed by its fresh id from here on: its directory, its handle, this tab's set and the lock.
  const key = opts.fresh ? crypto.randomUUID() : read.worldId;
  if (opening.has(key)) throw new PlainError('This world file is already opening.');
  opening.add(key);
  try {
    return await withWorldLock(`open-${key}`, () => openRead(read, opts, key));
  } finally {
    opening.delete(key);
  }
}

/** The file's world.json, parsed (the reader has already refused one that is not an object). */
function fileMetaOf(read: { files: WorldFileEntry[] }): Record<string, unknown> {
  return JSON.parse(new TextDecoder().decode(read.files.find(f => f.path === 'world.json')!.data)) as Record<string, unknown>;
}

/**
 * A copy beside the world (conv. 177): the file's files under a fresh world
 * id, its world.json by the snapshot rule (`copyWorldJson`). The same copy
 * (same world, same time) already here is `already`; nothing else here is
 * read or touched, the world it copies included.
 */
async function openCopy(read: { worldId: string; worldName: string; files: WorldFileEntry[] }, opts: OpenWorldFileOpts): Promise<OpenWorldFileOutcome> {
  const { copyOfMeta, copyWorldJson, sameCopy } = await import('../core/world-copy');
  const freshId = crypto.randomUUID();
  const meta = copyWorldJson(fileMetaOf(read), freshId);
  const copy = copyOfMeta(meta)!;
  const sameHere = () => getState().registry.worlds.find(w => !w.cleared_at && sameCopy(w.copy_of, copy));
  const first = sameHere();
  if (first) return { kind: 'already', worldId: first.id };
  if (import.meta.env.VITE_ATLAS_SHELL) {
    // The app (P13): a view-only copy is held in memory only, never in the
    // app's own storage; its row goes at the next start (the staged list's `memory`, `app.ts`).
    // The memory is this window's `__owMemoryWorlds`, read where a world's directory is derived (`browser-worlds.ts`).
    const dir = `memory-${freshId}`;
    const json = new TextEncoder().encode(JSON.stringify(meta, null, 2) + '\n');
    const held = window as unknown as { __owMemoryWorlds?: Map<string, FileSystemDirectoryHandle> };
    (held.__owMemoryWorlds ??= new Map()).set(dir, await memoryDirectoryWith([...read.files.filter(f => f.path !== 'world.json'), { path: 'world.json', data: json }]));
    const made = createLocalWorld(getState().registry, { name: read.worldName, folderName: dir, handleKey: `world-${freshId}`, pathHint: dir });
    const next = updateWorldEntry(made.next, made.entry.id, { where: 'browser', copy_of: copy });
    if (!saveRegistry(next)) throw new PlainError(REGISTRY_NOT_SAVED);
    try {
      const k = 'atlas_shell_staged_v1';
      const l = JSON.parse(localStorage.getItem(k) ?? '[]') as Array<{ id: string }>;
      localStorage.setItem(k, JSON.stringify([...(Array.isArray(l) ? l : []).filter(x => x.id !== made.entry.id), { id: made.entry.id, dir: dir, kind: 'memory' }]));
    } catch { /* a full localStorage: the row stays as it is */ }
    patchSlice('registry', next);
    return { kind: 'copied', worldId: made.entry.id };
  }

  const make = await openBrowserMake(read.worldName, freshId);
  let landing: Landing;
  try {
    landing = await landFiles(make, read.files, new TextEncoder().encode(JSON.stringify(meta, null, 2) + '\n'));
  } catch (err) {
    await make.abort().catch(e => console.warn('[world-file] could not remove the half-made copy', e)); // raw-error-ok: a console record
    if (isQuotaError(err)) throw new PlainError(browserStorageFullSentence('opening the world file'));
    throw err;
  }
  const now = sameHere();
  if (now) {
    await abandonLanding(landing);
    await make.abort().catch(() => {});
    return { kind: 'already', worldId: now.id };
  }
  const made = createLocalWorld(getState().registry, {
    name: read.worldName,
    folderName: make.dir,
    handleKey: `world-${freshId}`,
    pathHint: `browser storage/${make.dir}`,
  });
  const next = updateWorldEntry(made.next, made.entry.id, { where: 'browser', copy_of: copy });
  try {
    await make.finish(() => {
      if (!saveRegistry(next)) throw new PlainError(REGISTRY_NOT_SAVED);
      patchSlice('registry', next);
    });
  } catch (err) {
    await abandonLanding(landing); // no write of it may run under the removal (gate G6)
    await removeBrowserWorldDir({ where: 'browser', folder: { handle_key: '', folder_name: make.dir } }).catch(() => {});
    throw err;
  }
  void settleIfLandingFailed(landing); // failed between its open and the commit (contract G6)
  return { kind: 'copied', worldId: made.entry.id };
}

/**
 * The same copy where the browser keeps nothing (`core/memory-world.ts`): its files stay in memory, its
 * row is this tab's alone, and nothing is written. Answers the row's id, ready to be opened.
 */
export async function openCopyInMemory(read: ReadWorld): Promise<string> {
  const { copyOfMeta, copyWorldJson } = await import('../core/world-copy');
  const meta = copyWorldJson(fileMetaOf(read), crypto.randomUUID());
  const json = new TextEncoder().encode(JSON.stringify(meta, null, 2) + '\n');
  const root = await memoryDirectoryWith([...read.files.filter(f => f.path !== 'world.json'), { path: 'world.json', data: json }]);
  const id = memoryWorldId(read.worldId);
  const { entry } = createLocalWorld(getState().registry, { name: read.worldName, folderName: id, handleKey: id, pathHint: MEMORY_WORLD_LINE });
  holdMemoryWorld({ ...entry, id, where: 'memory', copy_of: copyOfMeta(meta)! }, root);
  return id;
}

/**
 * A new world of the person's own from a take link: the file's files under
 * `freshId`, its world.json by `freshWorldJson`. The copy's road
 * (`openCopy`) without a copy mark and without "the same copy here"; in the
 * app, staged as a new world on its way to the home folder, never held in
 * memory only. Nothing here is read or touched.
 */
async function openFresh(read: { worldId: string; worldName: string; files: WorldFileEntry[] }, freshId: string): Promise<OpenWorldFileOutcome> {
  const { freshWorldJson } = await import('../core/world-copy');
  const json = new TextEncoder().encode(JSON.stringify(freshWorldJson(fileMetaOf(read), freshId), null, 2) + '\n');
  const make = await openBrowserMake(read.worldName, freshId);
  let landing: Landing;
  try {
    landing = await landFiles(make, read.files, json);
  } catch (err) {
    await make.abort().catch(e => console.warn('[world-file] could not remove the half-made world', e)); // raw-error-ok: a console record
    if (isQuotaError(err)) throw new PlainError(browserStorageFullSentence('opening the world from the link'));
    throw err;
  }
  // The entry is made from the registry as it is at the commit: a fresh id holds no lock another open
  // waits on, so two takes at once (or a take beside any other open) each add their row to the other's.
  let worldId = '';
  try {
    await make.finish(() => {
      const made = createLocalWorld(getState().registry, {
        name: read.worldName,
        folderName: make.dir,
        handleKey: `world-${freshId}`,
        pathHint: `browser storage/${make.dir}`,
      });
      const next = updateWorldEntry(made.next, made.entry.id, { where: 'browser' });
      if (!saveRegistry(next)) throw new PlainError(REGISTRY_NOT_SAVED_TAKE);
      patchSlice('registry', next);
      worldId = made.entry.id;
    });
  } catch (err) {
    // A lost save is no commit: the directory it would have named goes.
    await abandonLanding(landing);
    await removeBrowserWorldDir({ where: 'browser', folder: { handle_key: '', folder_name: make.dir } }).catch(() => {});
    throw err;
  }
  void settleIfLandingFailed(landing); // failed between its open and the commit (contract G6)
  if (import.meta.env.VITE_ATLAS_SHELL) {
    // The app (P13): staged on its way to the home folder, as a new world from a file is.
    try {
      const k = 'atlas_shell_staged_v1';
      const l = JSON.parse(localStorage.getItem(k) ?? '[]') as Array<{ id: string }>;
      localStorage.setItem(k, JSON.stringify([...(Array.isArray(l) ? l : []).filter(x => x.id !== worldId), { id: worldId, dir: make.dir, kind: 'new' }]));
    } catch { /* a full localStorage: the row stays as it is */ }
  }
  return { kind: 'opened', worldId };
}

async function openRead(read: { worldId: string; worldName: string; files: WorldFileEntry[] }, opts: OpenWorldFileOpts, freshId: string): Promise<OpenWorldFileOutcome> {
  // A take link's world is always new: before the copy, the restore and the app's restore branch.
  if (opts.fresh) return openFresh(read, freshId);
  if (opts.asCopy) return openCopy(read, opts);
  const first = placeOf(getState().registry, read.worldId);
  if (first.already) return { kind: 'already', worldId: first.already.id };
  const restore = first.restore;
  if (import.meta.env.VITE_ATLAS_SHELL) {
    // The app (P13): a cleared world restored goes into the home folder too, asked for first.
    if (restore && opts.chooseWhere && !(await opts.chooseWhere())) return { kind: 'cancelled' };
  }
  if (!restore && opts.chooseWhere && !(await opts.chooseWhere())) return { kind: 'cancelled' };

  let worldJson = read.files.find(f => f.path === 'world.json')!.data;
  if (restore?.api) {
    // The link goes back from this browser's registry, never from the file.
    // A file's provenance lines are about the file's slice; the link going back
    // is this browser's own, so they go (a guest's file
    // would otherwise call the owner's world one Character's view for good).
    const { source: _source, exported_as: _slice, ...meta } = JSON.parse(new TextDecoder().decode(worldJson)) as Record<string, unknown>;
    // diskApiBlock: the mirrored flags, never a seat's secret (conv. 132);
    // these bytes skip the store's writeWorldMeta and its strip.
    worldJson = new TextEncoder().encode(JSON.stringify({ ...meta, api: diskApiBlock(restore.api) }, null, 2) + '\n');
  }

  const make = await openBrowserMake(read.worldName, read.worldId);
  let landing: Landing;
  try {
    landing = await landFiles(make, read.files, worldJson);
  } catch (err) {
    await make.abort().catch(e => console.warn('[world-file] could not remove the half-made world', e)); // raw-error-ok: a console record
    if (isQuotaError(err)) throw new PlainError(browserStorageFullSentence('opening the world file'));
    throw err;
  }

  // Again, against the registry as it is now (another tab may have finished
  // the same world meanwhile): nothing commits over a changed answer.
  const now = placeOf(getState().registry, read.worldId);
  const same = now.restore
    ? !!restore && now.restore.id === restore.id && now.restore.folder.folder_name === restore.folder.folder_name
    : !restore && !now.already;
  if (!same) {
    await abandonLanding(landing);
    await make.abort().catch(() => {});
    const here = worldAlreadyHere(getState().registry, read.worldId);
    if (here) return { kind: 'already', worldId: here.id };
    throw new PlainError(import.meta.env.VITE_ATLAS_SHELL ? appWords('file.changedMeanwhile') : 'This world changed in another tab while the file was opening. Try again.');
  }

  let worldId: string;
  let next: WorldsRegistry;
  if (restore) {
    worldId = restore.id;
    next = updateWorldEntry(getState().registry, restore.id, {
      cleared_at: undefined,
      folder: { ...restore.folder, folder_name: make.dir, last_path_hint: `browser storage/${make.dir}` },
      ...(restore.api ? { review_first_sync: true, review_since: new Date().toISOString() } : {}),
    });
  } else {
    const made = createLocalWorld(getState().registry, {
      name: read.worldName,
      folderName: make.dir,
      handleKey: `world-${read.worldId}`,
      pathHint: `browser storage/${make.dir}`,
    });
    worldId = made.entry.id;
    // A file another writer marked `writable: false` opens view-only (conv. 177).
    const { copyOfMeta } = await import('../core/world-copy');
    const copy = copyOfMeta(fileMetaOf(read));
    next = updateWorldEntry(made.next, worldId, { where: 'browser', ...(copy ? { copy_of: copy } : {}) });
  }
  try {
    await make.finish(() => {
      if (!saveRegistry(next)) throw new PlainError(REGISTRY_NOT_SAVED);
      patchSlice('registry', next);
    });
  } catch (err) {
    // A lost save is no commit: the directory it would have named goes.
    await abandonLanding(landing);
    await removeBrowserWorldDir({ where: 'browser', folder: { handle_key: '', folder_name: make.dir } }).catch(() => {});
    throw err;
  }
  void settleIfLandingFailed(landing); // failed between its open and the commit (contract G6)
  if (import.meta.env.VITE_ATLAS_SHELL) {
    // The app (P13): staged on its way to the home folder; gone by the next start unless it gets there.
    try {
      const k = 'atlas_shell_staged_v1';
      const l = JSON.parse(localStorage.getItem(k) ?? '[]') as Array<{ id: string }>;
      localStorage.setItem(k, JSON.stringify([...(Array.isArray(l) ? l : []).filter(x => x.id !== worldId), { id: worldId, dir: make.dir, kind: restore ? 'restore' : 'new' }]));
    } catch { /* a full localStorage: the row stays as it is */ }
  }
  return { kind: restore ? 'restored' : 'opened', worldId };
}
