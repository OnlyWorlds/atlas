/**
 * The pictures of Maps that lie only in the world's own files: a Map drawn on a picture picked from this
 * computer keeps it in `media/` (`image_media_id`), which never syncs, so online the Map stands with no picture.
 * Make online asks whether they go up too, and an online world's Map offers it on its own page.
 *
 * Each goes the road of "Choose a picture" (`media-upload.ts`: public to anyone with its link), so what goes up is
 * exactly what the person was asked about: the Map and the very file named, looked at again before the upload and
 * once more in the write. Its address becomes the Map's `image_url`. The file stays where it is: it is what the
 * Map shows when the address can't be reached (DESIGN_MAPS.md §4).
 */
// view-only-ok: both callers ask only where the world takes pictures, and `uploadPicture` refuses the others (conv. 149).

import { PlainError } from '../core/plain-error';
import { problemFor } from '../core/problems';
import { getState } from '../core/state';
import { inText } from '../core/bidi';
import { nameOrUnnamed } from '../core/type-words';
import type { Element, WorldMap, WorldRegistryEntry } from '../core/types';
import type { FolderStore } from '../store/folder-store';
import { pickMapImageSource } from '../tabs/right/map-image-source';
import { readImageDimsFromFile } from '../ui/image-dims';
import { isKnownOf } from './known-of';
import { uploadPicture } from './media-upload';

const pictureHere = (e: Element | null | undefined): e is WorldMap =>
  !!e && e.type === 'map' && !isKnownOf(e) && pickMapImageSource(e as WorldMap).kind === 'local';

/** The Maps whose picture is a file in this world and nowhere else. */
export function mapsWithPictureHere(elements: readonly Element[]): WorldMap[] {
  return elements.filter(pictureHere);
}

export interface PicturesPut {
  put: WorldMap[];
  /** Those whose picture did not go up, each with why, in a sentence. */
  left: Array<{ map: WorldMap; why: string }>;
  /** Those whose picture is up, and whose Map was not given its address: a file open to anyone with the link, so the address is said. */
  unset: Array<{ map: WorldMap; url: string; why: string }>;
}

const CHANGED = 'Its picture changed in the meantime.';
const OTHER_WORLD = 'Another world was opened.';
const STOPPED = 'You stopped it.';
/** Maps whose picture is on its way: a page redrawn mid-upload never sends the same file twice. */
const underway = new Set<string>();
export const pictureUnderway = (mapId: string): boolean => underway.has(mapId);

/**
 * Put the pictures of these Maps online, one after another, and set each Map's image URL. `maps` as they stood
 * when the person was asked. Never throws: each Map ends as put, left or unset. `signal` stops before the next
 * upload, and lets go of the one under way.
 */
export async function putMapPicturesOnline(
  entry: WorldRegistryEntry,
  store: FolderStore,
  maps: readonly WorldMap[],
  onProgress?: (nth: number, of: number) => void,
  signal?: AbortSignal,
): Promise<PicturesPut> {
  const out: PicturesPut = { put: [], left: [], unset: [] };
  const inWords = (err: unknown): string => {
    if (signal?.aborted) return STOPPED;
    console.warn('[map-pictures]', err);
    return problemFor(err, { inline: true, oneLine: true, doing: 'putting the picture online' }).sentence;
  };
  for (const [i, map] of maps.entries()) {
    if (underway.has(map.id)) continue;
    underway.add(map.id);
    let url: string | null = null;
    try {
      if (signal?.aborted) { out.left.push({ map, why: STOPPED }); continue; }
      if (getState().active?.worldId !== entry.id) { out.left.push({ map, why: OTHER_WORLD }); continue; }
      const now = await store.getElement(map.id);
      // Deleted since, or given an address of its own (the online world's, after a link): no picture to speak of.
      if (!now || pickMapImageSource(now as WorldMap).kind === 'url') continue;
      const asked = (e: Element): boolean => pictureHere(e) && e.image_media_id === map.image_media_id;
      if (!asked(now)) { out.left.push({ map, why: CHANGED }); continue; }
      onProgress?.(i + 1, maps.length);
      const file = await store.getMediaBlob(map.image_media_id!);
      if (!file) throw new PlainError('Its file is not in this world any more.');
      // A Map with no size written is measured from this file. Its address may not answer one day, so the size is written with it.
      const sized = typeof map.width === 'number' && typeof map.height === 'number';
      const dims = sized ? null : await readImageDimsFromFile(file as File);
      url = await uploadPicture(entry, getState().registry, file, signal);
      const set = await store.updateElementWith(map.id, (e) => asked(e)
        ? { image_url: url, ...(dims && typeof (e as WorldMap).width !== 'number' ? { width: dims.w } : {}), ...(dims && typeof (e as WorldMap).height !== 'number' ? { height: dims.h } : {}) } as Partial<Element>
        : null);
      if (set && (set as WorldMap).image_url === url) out.put.push(map);
      else out.unset.push({ map, url, why: CHANGED });
    } catch (err) {
      const why = inWords(err);
      if (url) out.unset.push({ map, url, why }); else out.left.push({ map, why });
    } finally {
      underway.delete(map.id);
    }
  }
  return out;
}

/** Names in a row, a long row cut: "Skerry, Hollin, Wren and 3 more". `all`: every name, where somebody says yes to each of them. */
export function mapNames(maps: readonly WorldMap[], all = false): string {
  const names = maps.map((m) => inText(nameOrUnnamed(m))), shown = names.length > 4 && !all ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

/** What is not as the person asked, in words: each reason once with its Maps, and every address nobody holds. Empty when all is. */
export function picturesLeftLine({ left, unset }: Pick<PicturesPut, 'left' | 'unset'>): string {
  const byWhy = new Map<string, WorldMap[]>();
  for (const { map, why } of left) byWhy.set(why, [...(byWhy.get(why) ?? []), map]);
  return [
    ...[...byWhy].map(([why, maps]) => `The picture${maps.length === 1 ? '' : 's'} of ${mapNames(maps)} did not go online. ${why}`),
    ...unset.map(({ map, url, why }) => `The picture of ${inText(nameOrUnnamed(map))} is online at ${url}, but the Map does not show it yet. ${why} To use it, put that address into the Map's image URL.`),
  ].join(' ');
}

/** The Maps whose picture nobody asked to have online. */
export function picturesStayedLine(maps: readonly WorldMap[]): string {
  if (maps.length === 0) return '';
  return maps.length === 1
    ? `The picture of ${mapNames(maps)} stayed here. To put it online later, open the Map's page.`
    : `The pictures of ${mapNames(maps)} stayed here. To put one online later, open its Map's page.`;
}
