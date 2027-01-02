/**
 * An element's or a world's own picture, out of the world's folder (folder spec §4): an `image_url` that begins with
 * `media/` names a file of this folder, by its path from `world.json`. Any other value is an address, or nothing.
 *
 * The one rule: Atlas never says anything to OnlyWorlds about a picture that lies in the folder. What comes back from
 * there says it: an address lands, and nothing leaves the path where it is. So a path is left out of every body that
 * goes up, never sent as an empty value: every update carries the whole element, and an empty value would take the
 * address off an element somebody else had given one.
 *
 * This is the one reader of that question; every place that sends, lands, compares, publishes, draws or counts a
 * picture asks here. The path is read exactly as written, before any trim: ` media/x.png` is an ordinary value.
 */

const START = 'media/';

/** The path of a file in this world's folder. */
export function isOwnPicture(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(START);
}

/** A picture that is somewhere else: any value that is not empty and not a path of the folder. */
export function isPictureAddress(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && !isOwnPicture(value);
}

/** The address a picture is drawn from, trimmed, or '' where it has none. */
export function pictureAddress(value: unknown): string {
  return isPictureAddress(value) ? value.trim() : '';
}

/** The same, of http and https alone. */
export function webPicture(value: unknown): string {
  const url = pictureAddress(value);
  return /^https?:\/\//i.test(url) ? url : '';
}

/**
 * What an `image_url` becomes where OnlyWorlds served `served` and this folder holds `here`: an address lands, and a
 * path here stays through anything else. A path that was served names a file of some other folder, or was sent up by
 * an older Atlas: it says nothing and lands nowhere, so an address here stays too, and goes up with the next edit.
 */
export function pictureAfter(here: unknown, served: unknown): unknown {
  if (isPictureAddress(served)) return served;
  if (isOwnPicture(here)) return here;
  if (!isOwnPicture(served)) return served;
  return isPictureAddress(here) ? here : '';
}

/** The address in an answer to a write, for the stamp: it takes the place of a path, and of nothing else (`stampedBody`). */
export function pictureKeptOf(answer: unknown): { image_url: string } | undefined {
  const served = answer && typeof answer === 'object' ? (answer as Record<string, unknown>).image_url : undefined;
  return isPictureAddress(served) ? { image_url: served } : undefined;
}

function decoded(path: string): string | null {
  try { return decodeURIComponent(path); } catch { return null; }
}

/**
 * A path into an element's own folder, `media/<id>/…`, where the folder takes the id `map` gives the element: the
 * files move with it, so every value that names one follows. Any other value comes back as it is.
 */
export function movedPicture(value: unknown, map: ReadonlyMap<string, string>): unknown {
  if (!isOwnPicture(value)) return value;
  const end = value.indexOf('/', START.length);
  if (end < 0) return value;
  const id = value.slice(START.length, end);
  const to = map.get(id) ?? map.get(id.toLowerCase()) ?? map.get(decoded(id) ?? id);
  return to === undefined ? value : START + to + value.slice(end);
}

/**
 * The file a value names among `files` (their paths from the world's folder), as the folder spec reads it (§4): as it
 * is written, then percent-decoded, letter case and all; where neither is a file, once more with both sides in one
 * Unicode form, if that is one file and not two. A path with an empty part, `.`, `..` or a `\` names nothing.
 */
export function ownPictureFile(value: unknown, files: ReadonlySet<string>): string | null {
  if (!isOwnPicture(value)) return null;
  const read = [value, decoded(value)].filter((p): p is string =>
    p !== null && !p.includes('\\') && p.split('/').every(part => part !== '' && part !== '.' && part !== '..'));
  const exact = read.find(p => files.has(p));
  if (exact !== undefined) return exact;
  const forms = new Set(read.map(p => p.normalize('NFC')));
  const alike = [...files].filter(f => forms.has(f.normalize('NFC')));
  return alike.length === 1 ? alike[0] : null;
}
