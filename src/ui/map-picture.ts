/**
 * A picture somebody has, as a Map: the one way it is written, for the New map form and for "Bring a picture".
 *
 * Read first: a file that is no picture makes nothing. The picture is put into the world before the Map names it, so
 * there is never a Map whose picture failed; a try that failed later goes on with the picture already there.
 */
import type { FolderStore } from '../store/folder-store';
import type { WorldMap } from '../core/types';
import { PICTURE_MAX_BYTES, megabytes } from '../sync/media-upload';
import { readImageDimsFromFile, type ImageDims } from './image-dims';
// view-only-ok: written through by the New map form and Home's question, both closed on a view-only world (conv. 149).

export const NOT_A_PICTURE = "That file can't be read as a picture.";

/** Its size in pixels, or null where the browser reads no picture in it. */
export async function readPicture(file: File): Promise<ImageDims | null> {
  const dims = await readImageDimsFromFile(file);
  return dims && dims.w > 0 && dims.h > 0 ? dims : null;
}

/** Why a file is too large to bring, or null. Judged before it is read. */
export const tooLarge = (file: Pick<File, 'size'>): string | null =>
  (file.size > PICTURE_MAX_BYTES ? `That picture is ${megabytes(file.size)}, and a map's picture can be up to ${megabytes(PICTURE_MAX_BYTES)}.` : null);

/** Where the picture goes: a Map that is here, or one to be made under an id chosen before. `media` is kept between tries. */
export interface PictureTarget {
  mapId: string;
  exists: boolean;
  media?: { file: File; id: string };
}

export async function writeMapPicture(
  store: Pick<FolderStore, 'addMedia' | 'createMap' | 'updateMap'>, to: PictureTarget, file: File, dims: ImageDims, patch: Partial<WorldMap> = {},
): Promise<WorldMap> {
  if (to.media?.file !== file) to.media = { file, id: (await store.addMedia(to.mapId, file, 'base-image')).id };
  const body: Partial<WorldMap> = { ...patch, image_media_id: to.media.id, width: dims.w, height: dims.h };
  const map = to.exists ? await store.updateMap(to.mapId, body) : await store.createMap({ id: to.mapId, ...body });
  to.exists = true;
  return map;
}
