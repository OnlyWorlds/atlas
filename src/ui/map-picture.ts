/**
 * A picture somebody has, as a Map: the one way it is written, for the New map form and for "Bring a picture".
 *
 * Read first: a file that is no picture makes nothing. The picture is put into the world before the Map names it, so
 * there is never a Map whose picture failed; a try that failed later goes on with the picture already there.
 */
import type { FolderStore } from '../store/folder-store';
import type { Element, WorldMap } from '../core/types';
import { PICTURE_MAX_BYTES, megabytes } from '../sync/media-upload';
import { IMAGELESS_MAP_SIZE, readImageDimsFromFile, type ImageDims } from './image-dims';
// view-only-ok: written through by the New map form and Home's question, both closed on a view-only world (conv. 149).

export const NOT_A_PICTURE = "That file can't be read as a picture.";

/** A drawing in lines that says no size: a browser makes one up (150 px high, or none), and no two the same. */
async function isSizelessSvg(file: File): Promise<boolean> {
  if (file.type !== 'image/svg+xml' && !/\.svg$/i.test(file.name)) return false;
  try {
    const root = new DOMParser().parseFromString(await file.text(), 'image/svg+xml').documentElement;
    const said = (side: string): boolean => { const v = root.getAttribute(side) ?? ''; return parseFloat(v) > 0 && !v.trim().endsWith('%'); };
    return root.localName === 'svg' && !(said('width') && said('height'));
  } catch { return false; }
}

/** Its size in pixels, or null where the browser reads no picture in it. A drawing with no size of its own takes the square every Map without a picture has. */
export async function readPicture(file: File): Promise<ImageDims | null> {
  const dims = await readImageDimsFromFile(file);
  if (dims && await isSizelessSvg(file)) return { w: IMAGELESS_MAP_SIZE, h: IMAGELESS_MAP_SIZE };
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

/** The same file, chosen again: the chooser hands over a new object each time. */
const sameFile = (a: File, b: File): boolean => a === b || (a.name === b.name && a.size === b.size && a.lastModified === b.lastModified);

/** Asked before a Map that is there takes the picture. A large one takes a while to be put into the world, and much may happen to the Map meanwhile. */
export interface MapStill {
  /** Of all that is around it, once the picture is in. */
  around(): Promise<boolean>;
  /** Of the Map's own body, inside the write. */
  inside(now: Element): boolean;
}

/** Null is answered, and no Map written, where `may` says no. */
export async function writeMapPicture(
  store: Pick<FolderStore, 'addMedia' | 'getMediaBlob' | 'createMap' | 'updateMap' | 'updateElementWith'>, to: PictureTarget, file: File, dims: ImageDims,
  patch: Partial<WorldMap> = {}, may?: MapStill,
): Promise<WorldMap | null> {
  // A try that failed left its picture behind, and since then it may have been deleted as one nobody uses.
  if (!to.media || !sameFile(to.media.file, file) || !await store.getMediaBlob(to.media.id)) to.media = { file, id: (await store.addMedia(to.mapId, file, 'base-image')).id };
  const body: Partial<WorldMap> = { ...patch, image_media_id: to.media.id, width: dims.w, height: dims.h };
  if (to.exists && may) {
    if (!await may.around()) return null;
    let yes = false;
    const now = await store.updateElementWith(to.mapId, el => { yes = may.inside(el); return yes ? body as Partial<Element> : null; });
    return yes ? now as WorldMap : null;
  }
  const map = to.exists ? await store.updateMap(to.mapId, body) : await store.createMap({ id: to.mapId, ...body });
  to.exists = true;
  return map;
}
