/**
 * The pictures of Maps that lie only in the world's own files: a Map drawn on a picture picked from this
 * computer keeps it in `media/` (`image_media_id`), which never syncs, so online the Map stands with no picture.
 * Make online asks whether they go up too, and an online world's Map offers it on its own page.
 *
 * Each goes the road of "Choose a picture" (`media-upload.ts`: public to anyone with its link, so it is always
 * asked first), and its address becomes the Map's `image_url`. The file stays where it is: it is what the Map
 * shows when the address can't be reached (DESIGN_MAPS.md §4).
 */
// view-only-ok: both callers ask only where the world takes pictures, and `uploadPicture` refuses the others (conv. 149).

import { PlainError } from '../core/plain-error';
import { problemFor } from '../core/problems';
import { getState } from '../core/state';
import { nameOrUnnamed } from '../core/type-words';
import type { Element, WorldMap, WorldRegistryEntry } from '../core/types';
import type { FolderStore } from '../store/folder-store';
import { pickMapImageSource } from '../tabs/right/map-image-source';
import { isKnownOf } from './known-of';
import { uploadPicture } from './media-upload';

/** The Maps whose picture is a file in this world and nowhere else. */
export function mapsWithPictureHere(elements: readonly Element[]): WorldMap[] {
  return elements.filter((e): e is WorldMap => e.type === 'map' && !isKnownOf(e) && pickMapImageSource(e as WorldMap).kind === 'local');
}

export interface PicturesPut {
  put: WorldMap[];
  /** Those that stayed here, each with why, in a sentence. */
  left: Array<{ map: WorldMap; why: string }>;
}

/**
 * Put the pictures of these Maps online, one after another, and set each Map's image URL. Never throws: what
 * did not go up is named with its reason.
 */
export async function putMapPicturesOnline(
  entry: WorldRegistryEntry,
  store: FolderStore,
  maps: readonly WorldMap[],
  onProgress?: (nth: number, of: number) => void,
): Promise<PicturesPut> {
  const out: PicturesPut = { put: [], left: [] };
  for (const [i, map] of maps.entries()) {
    onProgress?.(i + 1, maps.length);
    try {
      const file = map.image_media_id ? await store.getMediaBlob(map.image_media_id) : null;
      if (!file) throw new PlainError('Its file is not in this world any more.');
      const url = await uploadPicture(entry, getState().registry, file);
      if (getState().active?.worldId !== entry.id) {
        throw new PlainError(`The picture is on OnlyWorlds at ${url}, but another world is open now, so Atlas did not set it.`);
      }
      // As it stands now: a Map deleted, or given an address, while its picture went up keeps what it was given.
      const now = await store.getElement(map.id) as WorldMap | null;
      if (now && pickMapImageSource(now).kind === 'local') await store.updateMap(map.id, { image_url: url });
      out.put.push(map);
    } catch (err) {
      console.warn('[map-pictures] a picture did not go online:', err);
      out.left.push({ map, why: problemFor(err, { inline: true, oneLine: true, doing: 'putting the picture online' }).sentence });
    }
  }
  return out;
}

const listed = (names: readonly string[]): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** What stayed here, in words: each reason once, with the Maps it holds for. Empty when nothing did. */
export function picturesLeftLine(left: PicturesPut['left']): string {
  const byWhy = new Map<string, string[]>();
  for (const { map, why } of left) byWhy.set(why, [...(byWhy.get(why) ?? []), nameOrUnnamed(map)]);
  return [...byWhy].map(([why, names]) =>
    `The picture${names.length === 1 ? '' : 's'} of ${listed(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names)} did not go online. ${why}`).join(' ');
}
