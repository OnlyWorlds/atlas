/**
 * Pictures Atlas put into a world's `media/` that no element names any more: a Map's picture replaced or cleared, and
 * those of a Map that was deleted. They stay until somebody deletes them, so they have to be found.
 *
 * An element names one by its id (`image_media_id`) or, as the world itself may, by its path (`core/own-picture.ts`).
 *
 * Only what is plainly Atlas's own and plainly nobody's is offered: a file with its own note (`<id>.meta.json`) in the
 * folder of the element the note names. A file two notes name is another's too and is left alone, and so is a loose
 * file, which is the person's.
 */

import { foldName } from '@onlyworlds/sdk/folder';
import { ELEMENTS_DIR, MEDIA_DIR, SPATIAL_DIR, WORLD_META_FILE } from '../core/constants';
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

/** Whether a picture is used: by its id, and by its path from the world's folder. */
export type InUse = (mediaId: string, path: string) => boolean;

/** Where a picture of an element's folder lies, from the world's folder. */
const pathOf = (elementId: string, item: MediaItem): string => [MEDIA_DIR, elementId, item.folder, item.filename].join('/');

/** Every file with a path under `media/`, as the folder names it. */
export async function filesUnder(dir: FileSystemDirectoryHandle, prefix: string = MEDIA_DIR): Promise<string[]> {
  const out: string[] = [];
  for await (const [name, h] of entriesOf(dir)) {
    if (h.kind === 'directory') out.push(...await filesUnder(h as FileSystemDirectoryHandle, `${prefix}/${name}`));
    else out.push(`${prefix}/${name}`);
  }
  return out;
}

/** Every such file under `media/`, or under one element's folder, to be offered: whether it may go is asked again (`keptBy`). `inUse`: an element or the world names it, or is about to. */
export async function unusedIn(mediaRoot: FileSystemDirectoryHandle, inUse: InUse, elementId?: string): Promise<MediaItem[]> {
  const out: MediaItem[] = [];
  for await (const [name, h] of entriesOf(mediaRoot)) {
    if (h.kind !== 'directory' || (elementId !== undefined && name !== elementId)) continue;
    for (const k of await keptIn(h as FileSystemDirectoryHandle, name)) if (!inUse(k.item.id, pathOf(name, k.item))) out.push(k.item);
  }
  return out.sort((a, b) => (a.filename < b.filename ? -1 : a.filename > b.filename ? 1 : 0));
}

/** Files read side by side. */
const AT_ONCE = 32;
/** The type whose elements have pictures: its files are listed and read last, right before the delete. */
const PICTURED = 'map';

/** Is this the whole text of an element's file? One being written just now is empty or cut short, and one in another encoding holds zero bytes: what they name can't be told. */
const isWhole = (text: string): boolean => text.trimEnd().endsWith('}') && !text.includes('\0');

/** The path of one such picture, or null where it isn't there to be taken. */
export async function unusedPath(mediaRoot: FileSystemDirectoryHandle, elementId: string, mediaId: string): Promise<string | null> {
  let elementDir: FileSystemDirectoryHandle;
  try { elementDir = await mediaRoot.getDirectoryHandle(elementId); } catch (err) { if (isNotFound(err)) return null; throw err; }
  const k = (await keptIn(elementDir, elementId)).find(x => x.item.id === mediaId);
  return k ? pathOf(elementId, k.item) : null;
}

/** Whether a file's text holds the path in any spelling JSON and the folder spec leave open: escaped, percent-encoded, in another Unicode form. Letter case is passed over, which keeps more. */
function spells(text: string, path: string): boolean {
  if (!/media|\\u/i.test(text)) return false;
  const plain = (s: string): string => s.normalize('NFC').toLowerCase();
  const want = plain(path);
  const read = text.replace(/\\u([0-9a-f]{4})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))).replace(/\\([/"])/g, '$1');
  if (plain(read).includes(want)) return true;
  return plain(read.replace(/(?:%[0-9a-f]{2})+/gi, run => { try { return decodeURIComponent(run); } catch { return run; } })).includes(want);
}

/**
 * Why a picture may not go: a file of an element, or `world.json`, that holds its id or its path, or one that can't be
 * read just now and so may hold it. Null: every file was read whole, and none does. It reads the text and not what it means, so it holds for a file
 * Atlas doesn't serve too: a second copy, a `.JSON`, one with conflict markers, one another program wrote a moment ago.
 */
export async function keptBy(root: FileSystemDirectoryHandle, mediaId: string, picture: string | null): Promise<{ namedIn: string } | { unread: string } | null> {
  const id = mediaId.toLowerCase();
  let unread: string | null = null;
  for (const last of [false, true]) {
    const files: Array<{ path: string; h: FileSystemFileHandle }> = [];
    if (last) {
      try { files.push({ path: WORLD_META_FILE, h: await root.getFileHandle(WORLD_META_FILE) }); } catch (err) { if (!isNotFound(err)) throw err; }
    }
    for (const top of [ELEMENTS_DIR, SPATIAL_DIR]) {
      let dir: FileSystemDirectoryHandle;
      try { dir = await root.getDirectoryHandle(top); } catch (err) { if (isNotFound(err)) continue; throw err; }
      for await (const [type, t] of entriesOf(dir)) {
        if (t.kind !== 'directory' || (type.toLowerCase() === PICTURED) !== last) continue;
        for await (const [name, f] of entriesOf(t as FileSystemDirectoryHandle)) {
          if (f.kind === 'file' && /\.json$/i.test(name)) files.push({ path: `${top}/${type}/${name}`, h: f as FileSystemFileHandle });
        }
      }
    }
    for (let i = 0; i < files.length; i += AT_ONCE) {
      const found = await Promise.all(files.slice(i, i + AT_ONCE).map(async ({ path, h }) => {
        const text = await h.getFile().then(f => f.text()).catch(() => '');
        if (text.toLowerCase().includes(id) || (picture !== null && spells(text, picture))) return path;
        if (!isWhole(text)) unread ??= path;
        return null;
      }));
      const namedIn = found.find(p => p !== null);
      if (namedIn) return { namedIn };
    }
  }
  return unread === null ? null : { unread };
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
