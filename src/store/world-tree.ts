/**
 * A world as a tree of files: walk it, copy it byte for byte, verify a copy
 * (1.17, conv. 129; contract §4.1). Shared by Move to a folder, and by
 * the download and the world-file unpack still to come.
 *
 * TRANSIENT files never travel: the lock, the make marker, every move file,
 * the re-key journal, and the browser's swap and staging files. A move's own
 * journal riding into the copy is how a later recovery could have deleted a
 * user's folder, so `isTransientPath` is the ONE skip
 * predicate every walker uses.
 *
 * The copy writes `.atlas/move-incoming.json` (this move's token) FIRST and
 * `world.json` LAST: until the token's last file lands nothing in the
 * destination says "world", and recovery removes a destination only when its
 * token carries the move's id (invariant 6).
 */

import { PlainError } from '../core/plain-error';
import { ATLAS_INTERNAL_DIR } from '../core/constants';
import { createdOnDisk, openWritable, slugify } from './fs-utils';
import { fileNameFault, foldName } from '@onlyworlds/sdk/folder';

export const MOVE_INCOMING_FILE = 'move-incoming.json';
const WORLD_FILE = 'world.json';

/**
 * A world file's name and its one top-level folder: `hollow-reach-2026-10-05.zip`
 * holding `hollow-reach-0192a000/` (contract §5.1). Here, not beside the zip
 * code, so a click can name the file before the zip library loads.
 */
export function worldFileName(name: string, worldId: string, now = new Date()): { file: string; dir: string } {
  const slug = slugify(name) || 'world';
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return { file: `${slug}-${day}.zip`, dir: `${slug}-${worldId.slice(0, 8)}` };
}

/**
 * A world file's budget, uncompressed (the writer and the reader agree). The
 * SDK's, which is Folder Format §4.7's floor that every reader accepts (OW-15: 2 GiB, 500,000
 * entries; SDK 4.49): Atlas's own 1 GiB and 200,000 fell below it, a parallel constant behind.
 */
export { WORLD_FILE_MAX_BYTES, WORLD_FILE_MAX_ENTRIES } from '@onlyworlds/sdk';

/** Files a world never carries anywhere: never copied, compared, zipped or unpacked. */
export function isTransientPath(path: string): boolean {
  if (/\.(crswap|tmp)$/i.test(path)) return true;
  if (!path.startsWith(`${ATLAS_INTERNAL_DIR}/`)) return false;
  const rest = path.slice(ATLAS_INTERNAL_DIR.length + 1);
  return rest === 'lock' || rest === 'making' || rest === 'landing' || rest === 'rekey-journal.json' || /^move[^/]*\.json$/.test(rest);
}

export interface TreeFile {
  /** Relative to the world's folder, `/`-separated. */
  path: string;
  handle: FileSystemFileHandle;
}

type Entries = { entries(): AsyncIterable<[string, FileSystemHandle]> };

/** Every file of the world, sorted by path, transient files left out; `top` picks the entries of the folder itself that are walked. */
export async function walkWorld(dir: FileSystemDirectoryHandle, top?: (name: string) => boolean): Promise<TreeFile[]> {
  const out: TreeFile[] = [];
  const walk = async (d: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
    for await (const [name, h] of (d as unknown as Entries).entries()) {
      if (!prefix && top && !top(name)) continue;
      const path = prefix ? `${prefix}/${name}` : name;
      if (h.kind === 'directory') await walk(h as FileSystemDirectoryHandle, path);
      else if (!isTransientPath(path)) out.push({ path, handle: h as FileSystemFileHandle });
    }
  };
  await walk(dir, '');
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * The first name a folder on a drive cannot hold: two paths that are one name
 * once folded as the folder format folds names (`foldName`: NFC, then simple
 * case folding; NTFS and APFS would keep one file for both), or a segment
 * the world file's name check refuses (`fileNameFault`: reserved and control
 * characters, a trailing dot or space, a Windows device name). `null` when
 * every name travels.
 */
export function unportableName(paths: string[]): { kind: 'case'; a: string; b: string } | { kind: 'illegal'; path: string } | null {
  for (const p of paths) {
    if (p.split('/').some(seg => fileNameFault(seg) !== null)) return { kind: 'illegal', path: p };
  }
  const seen = new Map<string, string>();
  for (const p of paths) {
    const folded = foldName(p);
    const prior = seen.get(folded);
    if (prior !== undefined && prior !== p) return { kind: 'case', a: prior, b: p };
    seen.set(folded, p);
  }
  return null;
}

// On the disk a folder that refuses a new entry says read-only (`createdOnDisk`), never busy.
async function dirFor(root: FileSystemDirectoryHandle, path: string, onDisk: boolean): Promise<FileSystemDirectoryHandle> {
  let d = root;
  for (const seg of path.split('/').slice(0, -1)) {
    const parent = d;
    d = await createdOnDisk(() => parent.getDirectoryHandle(seg, { create: true }), onDisk);
  }
  return d;
}

async function writeFile(root: FileSystemDirectoryHandle, path: string, data: Blob | string, onDisk: boolean): Promise<void> {
  const dir = await dirFor(root, path, onDisk);
  const name = path.split('/').pop()!;
  const w = await openWritable(await createdOnDisk(() => dir.getFileHandle(name, { create: true }), onDisk), { onDisk });
  try {
    await w.write(data);
    await w.close();
  } catch (err) {
    await w.abort().catch(() => {});
    throw err;
  }
}

/**
 * Copy every file of `src` into `dst` byte for byte (each `File` streamed,
 * never parsed): the move token first, `world.json` last. Refuses, before the
 * first write, a world holding a name a folder on a drive cannot hold. Any
 * failure throws; the caller removes the destination.
 */
export async function copyWorldTree(
  src: FileSystemDirectoryHandle,
  dst: FileSystemDirectoryHandle,
  opts: { moveId: string; onProgress?: (done: number, total: number) => void; signal?: AbortSignal; onDisk?: boolean },
): Promise<void> {
  const onDisk = opts.onDisk === true;
  const files = await walkWorld(src);
  const bad = unportableName(files.map(f => f.path));
  if (bad) {
    throw new PlainError(bad.kind === 'case'
      ? `Two files in this world, "${bad.a}" and "${bad.b}", are one name on some drives: their letters differ only in case, in how an accent is written, or in a letter's form, such as the Greek final sigma. Nothing was moved.`
      : `A file in this world, "${bad.path}", has a name a folder on your drive cannot hold. Nothing was moved.`);
  }
  await writeFile(dst, `${ATLAS_INTERNAL_DIR}/${MOVE_INCOMING_FILE}`, JSON.stringify({ move_id: opts.moveId }), onDisk);
  const ordered = [...files.filter(f => f.path !== WORLD_FILE), ...files.filter(f => f.path === WORLD_FILE)];
  let done = 0;
  for (const f of ordered) {
    // Cancel stops between two files: the caller removes what was written (it carries the move's token).
    opts.signal?.throwIfAborted();
    await writeFile(dst, f.path, await f.handle.getFile(), onDisk);
    opts.onProgress?.(++done, ordered.length);
  }
}

/**
 * Is `dst` a faithful copy of `src`? Equal path sets (transient files left
 * out on both sides), every `.json` equal byte for byte, every other file
 * equal in size (media is compared by size: invariant 4 says so).
 */
export async function verifyWorldTree(
  src: FileSystemDirectoryHandle,
  dst: FileSystemDirectoryHandle,
): Promise<{ ok: true } | { ok: false; path: string }> {
  const [a, b] = await Promise.all([walkWorld(src), walkWorld(dst)]);
  const bByPath = new Map(b.map(f => [f.path, f]));
  if (a.length !== b.length) {
    const aPaths = new Set(a.map(f => f.path));
    const odd = a.find(f => !bByPath.has(f.path))?.path ?? b.find(f => !aPaths.has(f.path))?.path ?? '';
    return { ok: false, path: odd };
  }
  for (const fa of a) {
    const fb = bByPath.get(fa.path);
    if (!fb) return { ok: false, path: fa.path };
    const [x, y] = await Promise.all([fa.handle.getFile(), fb.handle.getFile()]);
    if (x.size !== y.size) return { ok: false, path: fa.path };
    if (fa.path.toLowerCase().endsWith('.json') && (await x.text()) !== (await y.text())) return { ok: false, path: fa.path };
  }
  return { ok: true };
}
