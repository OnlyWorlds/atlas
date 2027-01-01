/**
 * Pictures Atlas put into a world's `media/` that no element names any more: a Map's picture replaced or cleared, and
 * those of a Map that was deleted. They stay until somebody deletes them, so they have to be found.
 *
 * Only what is plainly Atlas's own and plainly nobody's is offered: a file with its own note (`<id>.meta.json`) in the
 * folder of the element the note names. A file two notes name is another's too and is left alone, and so is a loose
 * file, which is the person's.
 */

import { foldName } from '@onlyworlds/sdk/folder';
import type { MediaItem } from '../core/types';
import { isNotFound, readJson, removeFile } from './fs-utils';

const NOTE = '.meta.json';

type Entries = { entries(): AsyncIterable<[string, FileSystemHandle]> };
const entriesOf = (dir: FileSystemDirectoryHandle): AsyncIterable<[string, FileSystemHandle]> => (dir as unknown as Entries).entries();

interface Kept { item: MediaItem; dir: FileSystemDirectoryHandle }

/** The files in one element's folder that have a note of their own, each named by that note alone. */
async function keptIn(elementDir: FileSystemDirectoryHandle, elementId: string): Promise<Kept[]> {
  const out: Kept[] = [];
  for await (const [folder, h] of entriesOf(elementDir)) {
    if (h.kind !== 'directory') continue;
    const dir = h as FileSystemDirectoryHandle;
    const files = new Map<string, string>();
    const named = new Map<string, number>();
    const notes: Array<{ stem: string; item: MediaItem }> = [];
    let unread = false;
    for await (const [name, f] of entriesOf(dir)) {
      if (f.kind !== 'file') continue;
      if (!name.endsWith(NOTE)) { files.set(name, name); continue; }
      const item = await readJson<MediaItem>(dir, name).catch(() => null);
      // A note that can't be read may name any file here.
      if (!item || typeof item !== 'object' || typeof item.filename !== 'string') { unread = true; continue; }
      const key = foldName(item.filename);
      named.set(key, (named.get(key) ?? 0) + 1);
      notes.push({ stem: name.slice(0, -NOTE.length), item });
    }
    if (unread) continue;
    for (const { stem, item } of notes) {
      if (item.id !== stem || item.element_id !== elementId) continue;
      if (!files.has(item.filename) || named.get(foldName(item.filename)) !== 1) continue;
      out.push({ item: { ...item, folder }, dir });
    }
  }
  return out;
}

/** The file names the notes of one folder give, whether the files are there or not. */
export async function namesInNotes(dir: FileSystemDirectoryHandle): Promise<string[]> {
  const out: string[] = [];
  for await (const [name, f] of entriesOf(dir)) {
    if (f.kind !== 'file' || !name.endsWith(NOTE)) continue;
    const item = await readJson<MediaItem>(dir, name).catch(() => null);
    if (item && typeof item.filename === 'string') out.push(item.filename);
  }
  return out;
}

/** Every such file under `media/`, or under one element's folder. `inUse`: an element names it, or is about to. */
export async function unusedIn(mediaRoot: FileSystemDirectoryHandle, inUse: (mediaId: string) => boolean, elementId?: string): Promise<MediaItem[]> {
  const out: MediaItem[] = [];
  for await (const [name, h] of entriesOf(mediaRoot)) {
    if (h.kind !== 'directory' || (elementId !== undefined && name !== elementId)) continue;
    for (const k of await keptIn(h as FileSystemDirectoryHandle, name)) if (!inUse(k.item.id)) out.push(k.item);
  }
  return out.sort((a, b) => (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0));
}

/**
 * Takes one away, if it is still what `unusedIn` offers. The picture goes first and its note after it: stopped between
 * the two, nothing of the picture is left. False: it is not there to be taken, or not to be taken.
 */
export async function removeUnusedFrom(mediaRoot: FileSystemDirectoryHandle, elementId: string, mediaId: string): Promise<boolean> {
  let elementDir: FileSystemDirectoryHandle;
  try { elementDir = await mediaRoot.getDirectoryHandle(elementId); } catch (err) { if (isNotFound(err)) return false; throw err; }
  const k = (await keptIn(elementDir, elementId)).find(x => x.item.id === mediaId);
  if (!k) return false;
  await removeFile(k.dir, k.item.filename);
  await removeFile(k.dir, `${mediaId}${NOTE}`);
  return true;
}
