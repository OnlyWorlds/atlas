/**
 * What in a world's folder is the person's own, and what is the world's.
 *
 * A world folder is an ordinary folder: notes, a picture, a repository's
 * `.git` may lie in it, and Atlas neither shows nor writes them. A delete used
 * to take the whole folder and name only elements, maps and media. Here the
 * two are told apart by where a file lies, never by reading it (but for the
 * pictures of `namedPictures`), and a doubt goes to the person: whatever is not plainly the world's is theirs, is named,
 * and stays unless they say otherwise.
 *
 * The world's: `world.json`, `.atlas/`, a `.json` directly in one of the type
 * folders of `elements/` and `spatial/`, an element's folder in `media/`, and
 * in `records/` every tool's folder where the list stands, its `.json` where it
 * doesn't. For a delete also a file in `media/` that an element or the world
 * names as its picture (`namedPictures`). No one's: the few files Windows and macOS write by themselves, and
 * what a cut-off write of the world's own files leaves.
 *
 * A browser does not list every file: Chromium leaves out shortcuts (`.url`,
 * `.lnk`), names with a dot at the end and, on Windows, kinds it calls
 * dangerous, and a recursive remove takes them all the same. So a folder that
 * can hold anything of the person's is never removed with what is in it: the
 * world's files go by name, then the folder is asked to go empty, and the disk
 * itself refuses while something is left.
 */

import { ALL_ELEMENT_TYPES } from '../core/types';
import { ATLAS_INTERNAL_DIR, ELEMENTS_DIR, MEDIA_DIR, SPATIAL_DIR, WORLD_META_FILE } from '../core/constants';
import { isOwnPicture, ownPictureFile } from '../core/own-picture';

const RECORDS_DIR = 'records';
const RECORDS_LIST = 'RECORDS.json';
const TYPE_DIRS: ReadonlySet<string> = new Set<string>(ALL_ELEMENT_TYPES);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Files the system writes into a folder by itself. */
const SYSTEM = /^(\.ds_store|thumbs\.db|desktop\.ini)$/i;

/** One entry of a folder: the world's, the person's, no one's, or a folder to look into. */
export type Whose = 'world' | 'own' | 'nobody' | 'look';

/** Whose the entry at `path` is (relative to the world's folder, `/`-separated). A folder answers for all in it, unless `look`. */
export function whoseEntry(path: string, kind: 'file' | 'directory'): Whose {
  const segs = path.split('/');
  const name = segs[segs.length - 1];
  const top = segs[0];
  if (top === ATLAS_INTERNAL_DIR) return kind === 'directory' || segs.length > 1 ? 'world' : 'own';
  if (kind === 'file' && SYSTEM.test(name)) return 'nobody';
  if (segs.length === 1) {
    if (kind === 'file') return name === WORLD_META_FILE ? 'world' : /^(world\.json\.(crswap|tmp)|\._world\.json)$/i.test(name) ? 'nobody' : 'own';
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

/**
 * A file of the person's, or a folder wholly theirs: how many files are in it,
 * and which (`inside`, relative to it). `more`: the count stopped there.
 */
export interface OwnEntry { path: string; files: number; folder: boolean; inside?: string[]; more?: boolean }

/** A folder is counted this far: a repository's `.git` can hold tens of thousands. */
export const OWN_COUNT_STOP = 1000;

type Entries = { entries(): AsyncIterable<[string, FileSystemHandle]> };
const entriesOf = (dir: FileSystemDirectoryHandle): AsyncIterable<[string, FileSystemHandle]> => (dir as unknown as Entries).entries();

interface Found { name: string; path: string; h: FileSystemHandle; whose: Whose }

/**
 * An element's media folder where its id is no uuid: Atlas's own note beside a file, `<group>/<id>.meta.json`, names
 * the element it is for. The one place a file is read to tell whose a folder is: a note copied into a folder of the
 * person's names another element.
 */
async function holdsMediaNotes(dir: FileSystemDirectoryHandle): Promise<boolean> {
  for await (const [, group] of entriesOf(dir)) {
    if (group.kind !== 'directory') continue;
    for await (const [name, h] of entriesOf(group as FileSystemDirectoryHandle)) {
      if (h.kind !== 'file' || !name.endsWith('.meta.json') || !UUID.test(name.slice(0, -'.meta.json'.length))) continue;
      try {
        const note = JSON.parse(await (await (h as FileSystemFileHandle).getFile()).text()) as { element_id?: unknown } | null;
        if (note?.element_id === dir.name) return true;
      } catch { /* a note that cannot be read says nothing */ }
    }
  }
  return false;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * The files in `media/` that are not the world's by where they lie, and that an element or the world names as its
 * picture (`core/own-picture.ts`): they are the world's all the same. The elements are read for it, and only where
 * there is such a file; one that can't be read names nothing, so what it may name stays the person's. Asked before a
 * delete begins, since the elements go first.
 */
export async function namedPictures(dir: FileSystemDirectoryHandle): Promise<ReadonlySet<string>> {
  const loose = new Set<string>();
  for (const { name, path, h, whose } of await lookThrough(dir, '')) {
    if (name !== MEDIA_DIR || whose !== 'look') continue;
    for (const e of await ownEntries(h as FileSystemDirectoryHandle, path)) {
      for (const f of e.folder ? await filesInside(dir, e.path) : ['']) loose.add(f ? `${e.path}/${f}` : e.path);
    }
  }
  if (loose.size === 0) return NONE;
  const out = new Set<string>();
  const read = async (h: FileSystemHandle): Promise<void> => {
    try {
      const body = JSON.parse(await (await (h as FileSystemFileHandle).getFile()).text()) as { image_url?: unknown } | null;
      const file = isOwnPicture(body?.image_url) ? ownPictureFile(body.image_url, loose) : null;
      if (file !== null) out.add(file);
    } catch { /* what can't be read names nothing */ }
  };
  const through = async (at: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
    const files: FileSystemHandle[] = [];
    for (const { path, h, whose } of await lookThrough(at, prefix)) {
      if (whose === 'look' && path !== MEDIA_DIR && path !== RECORDS_DIR) await through(h as FileSystemDirectoryHandle, path);
      else if (whose === 'world' && h.kind === 'file') files.push(h);
    }
    for (let i = 0; i < files.length; i += AT_ONCE) await Promise.all(files.slice(i, i + AT_ONCE).map(read));
  };
  await through(dir, '');
  return out;
}

/** A folder's entries, each with whose it is; the few that need their neighbours or their inside to be told are told here. `named`: the person's pictures that are the world's (`namedPictures`). */
async function lookThrough(dir: FileSystemDirectoryHandle, prefix: string, named: ReadonlySet<string> = NONE): Promise<Found[]> {
  const found: Array<[string, FileSystemHandle]> = [];
  for await (const e of entriesOf(dir)) found.push(e);
  const files = new Set(found.filter(([, h]) => h.kind === 'file').map(([n]) => n));
  // Where the list of records stands, the folders beside it are the tools' own, whatever files they keep.
  const listed = prefix === RECORDS_DIR && files.has(RECORDS_LIST);
  const out: Found[] = [];
  for (const [name, h] of found) {
    const path = prefix ? `${prefix}/${name}` : name;
    let whose = whoseEntry(path, h.kind);
    if (listed && whose === 'look') whose = 'world';
    // macOS keeps `._x` beside an `x` on some drives; on its own such a name is the person's.
    else if (whose === 'own' && h.kind === 'file' && name.startsWith('._') && files.has(name.slice(2))) whose = 'nobody';
    else if (whose === 'own' && prefix === MEDIA_DIR && h.kind === 'directory' && await holdsMediaNotes(h as FileSystemDirectoryHandle)) whose = 'world';
    if (whose === 'own' && named.size > 0) {
      if (h.kind === 'file') { if (named.has(path)) whose = 'world'; }
      // A folder of the person's with such a picture in it is looked into: the rest of it stays theirs, file by file.
      else if ([...named].some(p => p.startsWith(`${path}/`))) whose = 'look';
    }
    out.push({ name, path, h, whose });
  }
  return out;
}

/** The files in a folder of the person's, by path, as far as `stop`. */
async function filesIn(dir: FileSystemDirectoryHandle, stop: number, prefix = '', out: string[] = []): Promise<string[]> {
  for await (const [name, h] of entriesOf(dir)) {
    if (out.length >= stop) break;
    if (h.kind === 'directory') await filesIn(h as FileSystemDirectoryHandle, stop, `${prefix}${name}/`, out);
    else if (!SYSTEM.test(name)) out.push(prefix + name);
  }
  return out;
}

/** Every file in one of the person's folders, with no stop: for a folder of which some files went into a world file. */
export async function filesInside(dir: FileSystemDirectoryHandle, path: string): Promise<string[]> {
  let at = dir;
  for (const s of path.split('/')) at = await at.getDirectoryHandle(s);
  return filesIn(at, Infinity);
}

/**
 * The person's own files in a world's folder, by path. A folder that is wholly
 * theirs is one entry; an empty one is none, since nothing in it can be lost.
 */
export async function ownEntries(dir: FileSystemDirectoryHandle, prefix = '', named: ReadonlySet<string> = NONE): Promise<OwnEntry[]> {
  const out: OwnEntry[] = [];
  for (const { path, h, whose } of await lookThrough(dir, prefix, named)) {
    if (whose === 'look') out.push(...await ownEntries(h as FileSystemDirectoryHandle, path, named));
    else if (whose !== 'own') continue;
    else if (h.kind === 'file') out.push({ path, files: 1, folder: false });
    else {
      const inside = await filesIn(h as FileSystemDirectoryHandle, OWN_COUNT_STOP + 1);
      const more = inside.length > OWN_COUNT_STOP;
      if (inside.length > 0) out.push({ path, files: more ? OWN_COUNT_STOP : inside.length, folder: true, inside, ...(more ? { more } : {}) });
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

/**
 * What of `now` the person has not read in `shown`, by path: an entry that is
 * new, or the new files of a folder that was named. A folder past the count was
 * agreed to as a whole.
 */
export function cameSince(shown: readonly OwnEntry[], now: readonly OwnEntry[]): string[] {
  const seen = new Map(shown.map(e => [e.path, e]));
  return now.flatMap((e) => {
    const s = seen.get(e.path);
    if (!s || s.folder !== e.folder) return [e.path];
    if (!e.folder || s.more) return [];
    const had = new Set(s.inside);
    return (e.inside ?? []).filter(f => !had.has(f)).map(f => `${e.path}/${f}`);
  });
}

type Wait = (ms: number) => Promise<void>;
const sleep: Wait = ms => new Promise(r => setTimeout(r, ms));
const nameOf = (err: unknown): string | undefined => (err as { name?: string } | null)?.name;

/** `removeEntry`, tried again while a scanner or a sync program holds a file; already gone counts as removed. */
async function removeTried(dir: FileSystemDirectoryHandle, name: string, wait: Wait): Promise<void> {
  const waits = [100, 250, 500, 1000];
  for (let attempt = 0; ; attempt++) {
    try {
      await dir.removeEntry(name, { recursive: true });
      return;
    } catch (err) {
      if (nameOf(err) === 'NotFoundError') return;
      if (nameOf(err) === 'NotAllowedError' || attempt >= waits.length) throw err;
      await wait(waits[attempt]);
    }
  }
}

/** Take a folder away if nothing at all is in it, seen or not: true once it is gone. The disk is the one that knows. */
async function removeIfEmpty(dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await dir.removeEntry(name);
    return true;
  } catch (err) {
    return nameOf(err) === 'NotFoundError'; // else it holds something, or another program holds it
  }
}

/**
 * The order a world goes in. `.atlas/` first: it holds the sync record, and a
 * delete that stops halfway must leave none that says the missing elements were
 * here. `world.json` last: until then the folder still opens as a world, so
 * whoever meets a half-done delete can open it and delete again. The list of
 * records goes after the records it speaks for.
 */
const ORDER = [ATLAS_INTERNAL_DIR, ELEMENTS_DIR, SPATIAL_DIR, MEDIA_DIR, RECORDS_DIR, WORLD_META_FILE];

const AT_ONCE = 16;

/** Take the world's own files out of its folder, by name, and nothing else. Throws on the first that will not go. */
export async function removeWorldFiles(dir: FileSystemDirectoryHandle, wait: Wait = sleep, prefix = '', named: ReadonlySet<string> = NONE): Promise<void> {
  const found = await lookThrough(dir, prefix, named);
  const at = ({ name }: Found): number => (prefix ? Number(name === RECORDS_LIST) : ORDER.indexOf(name));
  found.sort((a, b) => at(a) - at(b));
  // A type's folder can hold thousands of files, and no order among them matters: several at a time, and all of
  // them answered before one that would not go is thrown.
  if (prefix.includes('/')) {
    const names = found.filter(f => f.whose === 'world').map(f => f.name);
    for (let i = 0; i < names.length; i += AT_ONCE) {
      const ends = await Promise.allSettled(names.slice(i, i + AT_ONCE).map(n => removeTried(dir, n, wait)));
      const failed = ends.find((e): e is PromiseRejectedResult => e.status === 'rejected');
      if (failed) throw failed.reason;
    }
  }
  for (const { name, path, h, whose } of found) {
    if (whose === 'world' && !prefix.includes('/')) await removeTried(dir, name, wait);
    else if (whose === 'look') await removeWorldFiles(h as FileSystemDirectoryHandle, wait, path, named);
  }
}

/**
 * The person's files that they said go too: each by the path they read, and no other, so one that came in since, or
 * one the browser never showed, stays with its folder. A folder past the count was agreed to as a whole. What will
 * not go stays.
 */
export async function removeOwn(dir: FileSystemDirectoryHandle, own: readonly OwnEntry[], wait: Wait = sleep): Promise<void> {
  const take = async (path: string, act: (at: FileSystemDirectoryHandle, name: string) => Promise<void>): Promise<void> => {
    const segs = path.split('/');
    try {
      let at = dir;
      for (const s of segs.slice(0, -1)) at = await at.getDirectoryHandle(s);
      await act(at, segs[segs.length - 1]);
    } catch (err) {
      console.warn('[atlas] a file of the person\'s would not go:', err); // raw-error-ok: a console record
    }
  };
  for (const e of own) {
    if (e.folder && !e.more) {
      for (const f of e.inside ?? []) await take(`${e.path}/${f}`, (at, name) => removeTried(at, name, wait));
      await take(e.path, async (at, name) => removeEmptyTree(at, name, await at.getDirectoryHandle(name), wait));
    } else {
      await take(e.path, async (at, name) => {
        await removeTried(at, name, wait);
        // What macOS kept beside it goes with it: it was never the person's, and alone it would read as theirs.
        if (!e.folder) await removeTried(at, `._${name}`, wait);
      });
    }
  }
}

/** A folder of the person's with no file in it, and the empty ones inside it. */
async function removeEmptyTree(parent: FileSystemDirectoryHandle, name: string, dir: FileSystemDirectoryHandle, wait: Wait): Promise<void> {
  const inside: Array<[string, FileSystemHandle]> = [];
  for await (const e of entriesOf(dir)) inside.push(e);
  for (const [n, h] of inside) {
    if (h.kind === 'directory') await removeEmptyTree(dir, n, h as FileSystemDirectoryHandle, wait);
    else if (SYSTEM.test(n)) await removeTried(dir, n, wait);
  }
  await removeIfEmpty(parent, name);
}

/**
 * Once the world is out: take away the folders it left, each only when it is
 * empty, with the system's files that are all that is left in one. Where a file
 * of the person's lies, its folder stays as it is. True once `name` is gone.
 */
export async function clearLeftFolder(
  parent: FileSystemDirectoryHandle, name: string, dir: FileSystemDirectoryHandle, wait: Wait = sleep, prefix = '',
): Promise<boolean> {
  const theirs = (await ownEntries(dir, prefix)).length > 0;
  for (const { name: n, path, h, whose } of await lookThrough(dir, prefix)) {
    if (whose === 'look') await clearLeftFolder(dir, n, h as FileSystemDirectoryHandle, wait, path);
    else if (theirs) continue;
    else if (whose === 'nobody') await removeTried(dir, n, wait);
    else if (whose === 'own' && h.kind === 'directory') await removeEmptyTree(dir, n, h as FileSystemDirectoryHandle, wait);
  }
  return theirs ? false : removeIfEmpty(parent, name);
}
