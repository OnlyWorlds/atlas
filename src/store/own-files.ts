/**
 * What in a world's folder is the person's own, and what is the world's.
 *
 * A world folder is an ordinary folder: notes, a picture, a repository's
 * `.git` may lie in it, and Atlas neither shows nor writes them. A delete used
 * to take the whole folder and name only elements, maps and media. Here the
 * two are told apart by where a file lies, never by reading it, and a doubt
 * goes to the person: whatever is not plainly the world's is theirs, is named,
 * and stays unless they say otherwise.
 *
 * The world's: `world.json`, `.atlas/`, a `.json` directly in one of the type
 * folders of `elements/` and `spatial/`, `media/<element id>/`, and in
 * `records/` every tool's folder where the list stands, its `.json` where it doesn't. Nobody's: what Windows and macOS put into
 * every folder, and a write's own leavings.
 */

import { ALL_ELEMENT_TYPES } from '../core/types';
import { ATLAS_INTERNAL_DIR, ELEMENTS_DIR, MEDIA_DIR, SPATIAL_DIR, WORLD_META_FILE } from '../core/constants';

const RECORDS_DIR = 'records';
const RECORDS_LIST = 'RECORDS.json';
const TYPE_DIRS: ReadonlySet<string> = new Set<string>(ALL_ELEMENT_TYPES);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** What the system writes into a folder by itself: no one's work. */
const SYSTEM = /^(\.ds_store|thumbs\.db|desktop\.ini|\._.*|__macosx)$/i;
/** What a write leaves when it is cut off: no one's beside the world's own files, the person's anywhere else (`draft.tmp`). */
const LEAVING = /\.(crswap|tmp)$/i;

/** One entry of a folder: the world's, the person's, no one's, or a folder to look into. */
export type Whose = 'world' | 'own' | 'nobody' | 'look';

/** Whose the entry at `path` is (relative to the world's folder, `/`-separated). A folder answers for all in it, unless `look`. */
export function whoseEntry(path: string, kind: 'file' | 'directory'): Whose {
  const segs = path.split('/');
  const name = segs[segs.length - 1];
  if (SYSTEM.test(name)) return 'nobody';
  const top = segs[0];
  if (top === ATLAS_INTERNAL_DIR) return kind === 'directory' || segs.length > 1 ? 'world' : 'own';
  if (segs.length === 1) {
    if (kind === 'file') return name === WORLD_META_FILE ? 'world' : LEAVING.test(name) && name.startsWith(WORLD_META_FILE) ? 'nobody' : 'own';
    return top === ELEMENTS_DIR || top === SPATIAL_DIR || top === MEDIA_DIR || top === RECORDS_DIR ? 'look' : 'own';
  }
  if (top === ELEMENTS_DIR || top === SPATIAL_DIR) {
    if (segs.length === 2) return kind === 'directory' && TYPE_DIRS.has(name) ? 'look' : 'own';
    if (segs.length !== 3 || kind !== 'file') return 'own';
    return /\.json$/i.test(name) ? 'world' : /\.json\.(crswap|tmp)$/i.test(name) ? 'nobody' : 'own';
  }
  if (top === MEDIA_DIR) return kind === 'directory' && segs.length === 2 && UUID.test(name) ? 'world' : 'own';
  if (top === RECORDS_DIR) return kind === 'directory' ? 'look' : /\.json$/i.test(name) ? 'world' : 'own';
  return 'own';
}

/** A file of the person's, or a folder with how many files are in it (`more`: at least that many; the count stopped). */
export interface OwnEntry { path: string; files: number; folder: boolean; more?: boolean }

/** A folder is counted this far: a repository's `.git` can hold tens of thousands. */
export const OWN_COUNT_STOP = 1000;

type Entries = { entries(): AsyncIterable<[string, FileSystemHandle]> };
const entriesOf = (dir: FileSystemDirectoryHandle): AsyncIterable<[string, FileSystemHandle]> => (dir as unknown as Entries).entries();

/** A folder's entries, each with whose it is. Where `records/` has its list, its folders are the tools' own, whatever files they keep. */
async function lookThrough(dir: FileSystemDirectoryHandle, prefix: string): Promise<Array<{ name: string; path: string; h: FileSystemHandle; whose: Whose }>> {
  const found: Array<[string, FileSystemHandle]> = [];
  for await (const e of entriesOf(dir)) found.push(e);
  const listed = prefix === RECORDS_DIR && found.some(([n, h]) => n === RECORDS_LIST && h.kind === 'file');
  return found.map(([name, h]) => {
    const path = prefix ? `${prefix}/${name}` : name;
    const whose = whoseEntry(path, h.kind);
    return { name, path, h, whose: listed && whose === 'look' ? 'world' : whose };
  });
}

async function countFiles(dir: FileSystemDirectoryHandle, stop: number): Promise<number> {
  let n = 0;
  for await (const [name, h] of entriesOf(dir)) {
    if (SYSTEM.test(name)) continue;
    n += h.kind === 'directory' ? await countFiles(h as FileSystemDirectoryHandle, stop - n) : 1;
    if (n >= stop) return stop;
  }
  return n;
}

/**
 * The person's own files in a world's folder, by path. A folder that is wholly
 * theirs is one entry; an empty one is none, since nothing in it can be lost.
 */
export async function ownEntries(dir: FileSystemDirectoryHandle, prefix = ''): Promise<OwnEntry[]> {
  const out: OwnEntry[] = [];
  for (const { path, h, whose } of await lookThrough(dir, prefix)) {
    if (whose === 'look') out.push(...await ownEntries(h as FileSystemDirectoryHandle, path));
    else if (whose !== 'own') continue;
    else if (h.kind === 'file') out.push({ path, files: 1, folder: false });
    else {
      const files = await countFiles(h as FileSystemDirectoryHandle, OWN_COUNT_STOP + 1);
      if (files > 0) out.push({ path, files: Math.min(files, OWN_COUNT_STOP), folder: true, ...(files > OWN_COUNT_STOP ? { more: true } : {}) });
    }
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** How many files the entries hold: `3 files`, `1 file`, `more than 1,000 files`. */
export function ownFilesCount(own: readonly OwnEntry[]): string {
  const n = own.reduce((sum, e) => sum + e.files, 0);
  return `${own.some(e => e.more) ? 'more than ' : ''}${n.toLocaleString('en-US')} ${n === 1 ? 'file' : 'files'}`;
}

/** One entry as a person reads it: `notes.md`, `drafts (12 files)`. */
export function ownEntryWords(e: OwnEntry): string {
  return e.folder ? `${e.path} (${ownFilesCount([e])})` : e.path;
}

/** Entries of `now` that `shown` did not name: what came into the folder after somebody read the list. */
export function cameSince(shown: readonly OwnEntry[], now: readonly OwnEntry[]): OwnEntry[] {
  const seen = new Map(shown.map(e => [e.path, e]));
  return now.filter((e) => { const s = seen.get(e.path); return !s || s.folder !== e.folder || (!s.more && e.files > s.files); });
}

/**
 * The order a world goes in. `.atlas/` first: it holds the sync record, and a
 * delete that stops halfway must leave none that says the missing elements were
 * here. `world.json` last: until then the folder still opens as a world, so
 * whoever meets a half-done delete can open it and delete again.
 */
const ORDER = [ATLAS_INTERNAL_DIR, ELEMENTS_DIR, SPATIAL_DIR, MEDIA_DIR, RECORDS_DIR, WORLD_META_FILE];

/** `removeEntry`, tried again while a scanner or a sync program holds a file; already gone counts as removed. */
export async function removeTried(
  dir: FileSystemDirectoryHandle, name: string, wait: (ms: number) => Promise<void> = ms => new Promise(r => setTimeout(r, ms)),
): Promise<void> {
  const waits = [100, 250, 500, 1000];
  for (let attempt = 0; ; attempt++) {
    try {
      await dir.removeEntry(name, { recursive: true });
      return;
    } catch (err) {
      const why = (err as { name?: string })?.name;
      if (why === 'NotFoundError') return;
      if (why === 'NotAllowedError' || attempt >= waits.length) throw err;
      await wait(waits[attempt]);
    }
  }
}

/**
 * Take the world out of its folder and leave everything of the person's where
 * it lies. A folder that holds nothing of theirs goes whole; one that does is
 * emptied of the world's files alone. Throws on the first entry that will not go.
 */
export async function removeWorldFiles(
  dir: FileSystemDirectoryHandle, wait?: (ms: number) => Promise<void>, prefix = '',
): Promise<void> {
  const found = await lookThrough(dir, prefix);
  const at = (name: string): number => { const i = ORDER.indexOf(name); return i < 0 ? ORDER.length : i; };
  if (!prefix) found.sort((a, b) => at(a.name) - at(b.name));
  for (const { name, path, h, whose } of found) {
    if (whose === 'world') await removeTried(dir, name, wait);
    else if (whose === 'look') {
      const child = h as FileSystemDirectoryHandle;
      if ((await ownEntries(child, path)).length === 0) await removeTried(dir, name, wait);
      else await removeWorldFiles(child, wait, path);
    }
  }
}
