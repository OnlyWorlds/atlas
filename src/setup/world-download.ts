/**
 * Download the whole world as one file (1.17, conv. 129; contract
 * §5.1, §9 invariant 13).
 *
 * The file is the portable copy (`store/world-file.ts`): every file of the
 * world except the OnlyWorlds link and its key, the sync files and anything
 * transient. A linked world first pushes once (online), so the file holds
 * what the server holds, then holds sync for the walk. The walk is taken
 * twice: a world that changed while the file was made (a file added, changed
 * or unreadable mid-walk) is refused, never handed over torn.
 *
 * Where it goes is chosen INSIDE the click (`pickSaveTarget`): the save
 * picker on Chromium (the file is written where the user said), else a Blob
 * handed to the browser's own download (Atlas cannot know it was kept).
 */

import { getState, patchSlice } from '../core/state';
import { getActiveStore } from '../core/active-store';
import { flushBeforeLeavingWorld } from '../core/leave-flush';
import { PlainError } from '../core/plain-error';
import { worldHandleFor } from '../core/browser-worlds';
import { liveLanding } from '../store/land-behind';
import { hasFolderMode } from '../core/capabilities';
import { saveRegistry, updateWorldEntry } from '../registry/registry';
import { worldFileName, WORLD_FILE_MAX_BYTES } from '../store/world-tree';
import { openWritable } from '../store/fs-utils';
import { getCurrentSyncEngine, getCurrentSyncWorldId } from '../sync/sync-attach';
import { exportProvenance } from '../sync/export-provenance';
import type { WorldRegistryEntry } from '../core/types';
import type { OwnEntry } from '../store/own-files';
import { appWords } from '../core/app-words';

export const TORN_LINE = 'The world changed while its file was being made. Try again.';
const TOUR_LINE = 'The tour world can be downloaded once you keep it at the end of the tour.';

/** Where the file goes, chosen inside the click. */
export interface SaveTarget {
  kind: 'picker' | 'blob' | 'test';
  write(name: string, bytes: Uint8Array): Promise<void>;
}

type SavePicker = (opts: { suggestedName: string; types?: unknown[] }) => Promise<FileSystemFileHandle>;

/**
 * Ask where to save, inside the click (the save picker needs the gesture).
 * `null`: the user cancelled. Without the picker the file goes to the
 * browser's own downloads.
 */
export async function pickSaveTarget(suggestedName: string): Promise<SaveTarget | null> {
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (typeof picker !== 'function') return blobTarget();
  let handle: FileSystemFileHandle;
  try {
    handle = await picker({ suggestedName, types: [{ description: 'World file', accept: { 'application/zip': ['.zip'] } }] });
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') return null;
    throw err;
  }
  return {
    kind: 'picker',
    async write(_name, bytes) {
      // The file the person picked is on the disk: a read-only one is said so.
      const w = await openWritable(handle, { onDisk: true });
      try {
        await w.write(bytes as unknown as BufferSource);
        await w.close();
      } catch (err) {
        await w.abort().catch(() => {});
        throw err;
      }
    },
  };
}

function blobTarget(): SaveTarget {
  return {
    kind: 'blob',
    async write(name, bytes) {
      const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: 'application/zip' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      // The browser reads the Blob after the click returns: revoke later.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
  };
}

/** The file's name, known before any work: the save picker suggests it inside the click. */
export function downloadName(world: WorldRegistryEntry, now = new Date()): string {
  const id = String((getState().active?.worldId === world.id ? getState().active?.meta?.id : undefined) ?? world.id);
  return worldFileName(world.name, id, now).file;
}

/**
 * What Atlas asks before a world file leaves records out (folder spec §4.5
 * rule 11, §4.7 OW-8, v0.3.15): `private`, the producers whose records the
 * file left out; `unreadable`, the records list will not read, so nothing can
 * be left out by guess (`misnamed`: the name it has in place of its own).
 */
export type RecordsQuestion = { kind: 'private'; producers: string[] } | { kind: 'unreadable'; misnamed?: string };
/** Leave the private records out, include every record, or make no file (`null`). */
export type RecordsAnswer = 'leave-out' | 'include' | null;
export type AskRecords = (q: RecordsQuestion) => Promise<RecordsAnswer>;

/** Without a person to ask: the rule's default, and no file for a list that will not read. */
const noAsk: AskRecords = async (q) => q.kind === 'private' ? 'leave-out' : null;

/**
 * Make the world file and hand it to `target`. Refusals and a torn walk throw
 * a `PlainError`; nothing is handed over unless the two walks agree. A world
 * whose records a producer keeps private asks first (`ask`); `null` means the
 * person chose no file, and nothing was handed over. `leftOut` names the
 * producers whose records the file leaves out; `ownLeftOut` the person's own
 * files in the world's folder, which no world file carries.
 */
export async function downloadWorld(
  world: WorldRegistryEntry,
  target: SaveTarget,
  opts: { now?: Date; maxBytes?: number; ask?: AskRecords } = {},
): Promise<{ file: string; leftOut: string[]; ownLeftOut: OwnEntry[] } | null> {
  if (world.demo === true) throw new PlainError(TOUR_LINE);
  const active = getState().active;
  const store = getActiveStore();
  if (active?.worldId !== world.id || !store) throw new PlainError('Open this world first, then download it.');
  if (await store.hasRekeyJournal()) {
    throw new PlainError('An id update in this world did not finish. Finish it in Settings, under This world, then download the world.');
  }
  const ws = await import('../store/world-file');
  const { file, dir } = worldFileName(world.name, String(active.meta?.id ?? world.id), opts.now);

  // A linked world: what is waiting goes up first (online), then sync holds
  // for the walk (a push mid-walk would rewrite stamps under it).
  const engine = getCurrentSyncWorldId() === world.id ? getCurrentSyncEngine() : null;
  if (engine && !engine.isPaused() && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    await engine.pushOnce().catch(err => console.warn('[atlas:download] push before the download failed', err)); // raw-error-ok: a console record
  }
  // A linked world's file says where it came from and which slice it is
  // (folder spec §4.2), asked before the walk so the walk stays short.
  const provenance = await exportProvenance(world, async (id) => {
    const el = await store.getElement(id).catch(() => null);
    const name = (el as { name?: unknown } | null)?.name;
    return typeof name === 'string' && name.trim() ? name.trim() : undefined;
  }, opts.now ?? new Date());
  const ask = opts.ask ?? noAsk;
  let leftOut: string[] = [];
  let bytes: Uint8Array = new Uint8Array(0);
  let collected: Awaited<ReturnType<typeof ws.collectWorldFiles>> = [];
  let question: RecordsQuestion | null = null;
  let folder: FileSystemDirectoryHandle | null = null;
  const release = engine ? await engine.hold('download') : () => {};
  try {
    await flushBeforeLeavingWorld();
    // A world still landing in this tab is downloaded once it has landed: the
    // turn to disk between the two walks below would read as a torn copy (gate G13).
    const landing = liveLanding(world.folder.folder_name);
    if (landing?.state === 'landing') await landing.landed.catch(() => {});
    const where = await worldHandleFor(world);
    if (where.kind !== 'ok') throw new PlainError('Atlas cannot reach this world\'s files right now. Open it again from the sidebar, then download it.');
    try {
      folder = where.handle;
      const walked = await ws.collectWorldFiles(where.handle);
      collected = provenance ? ws.withProvenanceLines(walked, provenance.source, provenance.exportedAs) : walked;
      // A file no Atlas could open again is never handed over, on any target:
      // the reader's budget is the uncompressed size.
      if (collected.reduce((n, f) => n + f.data.byteLength, 0) > (opts.maxBytes ?? WORLD_FILE_MAX_BYTES)) {
        throw new PlainError(hasFolderMode()
          ? 'This world is too big for one file. Move it to a folder instead.'
          : import.meta.env.VITE_ATLAS_SHELL ? appWords('download.tooBig') : 'This world is too big to download in this browser.');
      }
      // The rule's default first: the writer leaves private records out, and
      // the file's own entries say whose (folder spec §4.7 OW-8, v0.3.15).
      try {
        bytes = ws.zipWorld(collected, dir);
        leftOut = ws.leftOutRecords(collected, bytes);
        if (leftOut.length) question = { kind: 'private', producers: leftOut };
      } catch (err) {
        if (!(err instanceof ws.RecordsListUnreadable)) throw err;
        question = { kind: 'unreadable', ...(err.misnamed ? { misnamed: err.misnamed } : {}) };
      }
      // The snapshot is checked before the person is asked: an answer changes
      // which of its files go in, never the files themselves.
      if (!ws.sameStamps(collected, await ws.portableStamps(where.handle))) throw new PlainError(TORN_LINE);
    } catch (err) {
      if (err instanceof PlainError) throw err;
      // A file that changed or vanished under the walk reads as a refused
      // snapshot (Chromium NotReadableError, Firefox AbortError): the same
      // case, never a disk-busy sentence.
      const name = (err as { name?: string })?.name;
      if (name === 'NotReadableError' || name === 'AbortError' || name === 'NotFoundError') throw new PlainError(TORN_LINE);
      throw err;
    }
  } finally {
    release();
  }
  // Asked after sync lets go: the snapshot is in hand, and a person reading
  // the question holds nothing up.
  if (question) {
    const answer = await ask(question);
    if (answer === null || (answer === 'leave-out' && question.kind === 'unreadable')) return null;
    if (answer === 'include') {
      bytes = ws.zipWorld(collected, dir, { includePrivateRecords: true });
      leftOut = [];
    }
  }
  await target.write(file, bytes);
  // The file is saved: a folder that will not be read again costs the line, never the download.
  const ownLeftOut = folder ? await ws.ownLeftOut(folder, bytes).catch(() => []) : [];
  const next = updateWorldEntry(getState().registry, world.id, {
    kept_download_at: (opts.now ?? new Date()).toISOString(), kept_download_part: leftOut.length > 0 ? true : undefined,
  });
  saveRegistry(next);
  patchSlice('registry', next);
  return { file, leftOut, ownLeftOut };
}
