/**
 * A view-only copy of a world (#527's second half, conv. 177;
 * contract: a copy-beside design note).
 *
 * A world file whose world is already here can open BESIDE it as a copy, by
 * the folder spec's snapshot rule (§4.2): a fresh world id, `snapshot_of`
 * naming the world it copies, `snapshot_at` only when the file said a time,
 * and `writable: false`. The name stays the source's, verbatim; surfaces
 * compose "copy" from these keys. Any world.json carrying `writable: false`,
 * whoever wrote it, opens view-only here (the first reader to honour it).
 *
 * The registry mirrors it as `copy_of` so the worlds list can name a copy
 * without opening it; the activation heals the mirror from world.json.
 */

import { appWords } from './app-words';
import type { WorldRegistryEntry } from './types';

export interface CopyOf {
  /** The world this is a copy of (`snapshot_of`), when the file says. */
  world_id?: string;
  /** When the copied world was as this copy holds it (`snapshot_at`), when the file says. */
  at?: string;
}

const isTime = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && Number.isFinite(Date.parse(v));
const isId = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** The copy a world.json declares, or null for a world that is its own. */
export function copyOfMeta(meta: unknown): CopyOf | null {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const m = meta as Record<string, unknown>;
  if (m.writable !== false) return null;
  return {
    ...(isId(m.snapshot_of) ? { world_id: m.snapshot_of } : {}),
    ...(isTime(m.snapshot_at) ? { at: m.snapshot_at } : {}),
  };
}

/**
 * Is all of this world here, so that an element missing from it was deleted? Not where it is linked, was linked
 * once, or is a copy of another: there it may lie on OnlyWorlds, hidden from this key or not read yet.
 */
export function worldIsWholeHere(entry: WorldRegistryEntry | undefined): boolean {
  return !!entry && entry.state !== 'api-linked' && !entry.api && !entry.copy_of && !entry.former_api_world_id;
}

/**
 * The registry's `copy_of` after an open has read the world's meta: what
 * world.json declares, when there was a world.json to read. A store reads a
 * missing or empty world.json as `{ id: '' }`, which says nothing either way,
 * so the mark the registry holds stays; taking it away would make a copy
 * editable on no evidence (#959: a reload in a landing's last moment left a
 * copy's world.json empty in Firefox).
 */
export function copyMarkOnOpen(meta: { id?: unknown } & Record<string, unknown>, held: CopyOf | undefined): CopyOf | undefined {
  const declared = copyOfMeta(meta);
  if (declared) return declared;
  return isId(meta.id) ? undefined : held;
}

/** The time a world file says it was taken: its own `snapshot_at`, else its export's `source.at`. Never one Atlas makes up. */
function fileTimeOf(m: Record<string, unknown>): string | undefined {
  if (isTime(m.snapshot_at)) return m.snapshot_at;
  const src = m.source as { at?: unknown } | undefined;
  return src && typeof src === 'object' && isTime(src.at) ? src.at : undefined;
}

/**
 * The copy's world.json from the file's: every key kept verbatim (§4.1's
 * no-drop), and four set: a fresh `id`, `snapshot_of`, `snapshot_at` (only
 * from a time the file said) and `writable: false`. A copy of a copy names
 * the original, never the copy it was made from.
 */
export function copyWorldJson(fileMeta: Record<string, unknown>, freshId: string): Record<string, unknown> {
  const of = fileMeta.writable === false && isId(fileMeta.snapshot_of) ? fileMeta.snapshot_of : fileMeta.id;
  const at = fileTimeOf(fileMeta);
  // A copy is never linked: an `api` block (a world file never carries one,
  // a hand-made one might) would point it at the world it copies.
  const { snapshot_at: _at, api: _link, ...rest } = fileMeta;
  return {
    ...rest,
    id: freshId,
    snapshot_of: of,
    ...(at ? { snapshot_at: at } : {}),
    writable: false,
  };
}

/**
 * A world from a take link's world.json (a world handed over in Atlas's own
 * link): always a new world of the person's own, matched to nothing here. Its
 * `id` is the fresh id, the one every later read takes (the boot's adoption,
 * a folder's discovery, the copy mark at each open). The keys that would tie
 * it to another world go: `snapshot_of`, `snapshot_at` and `writable` (a view-
 * only copy of some world), `api` (a link), `source` (where a slice was
 * exported from: unchecked, and sent on as this world's own at Make online),
 * and `demo`. `exported_as` stays (it only stops a partial slice going online
 * as a world of its own), and every other key is kept as written.
 */
export function freshWorldJson(fileMeta: Record<string, unknown>, freshId: string): Record<string, unknown> {
  const { snapshot_of: _of, snapshot_at: _at, writable: _w, api: _link, source: _source, demo: _demo, ...rest } = fileMeta;
  return { ...rest, id: freshId };
}

/** The copy's day for people: "24 October 2026" (the reader's own calendar day). */
export function copyDay(at: string | undefined): string | null {
  if (!isTime(at)) return null;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * The worlds list's chip: "copy", one short word like the row's other chips, so it stays on one line
 * and leaves the name its room (the day is in the row's title and on Home). With `withDay`, for a copy
 * whose name another copy in the list shares: "copy, 24 Oct", which tells the two apart ("copy" when
 * it has no day).
 */
export function copyChip(copy: CopyOf, withDay = false): string {
  if (!withDay || !isTime(copy.at)) return 'copy';
  return `copy, ${new Date(copy.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
}

/** The names (trimmed, any case) that more than one copy in the list carries: their chips say their day. */
export function copyNamesShared(worlds: readonly { name?: string; copy_of?: CopyOf | null }[]): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const w of worlds) {
    if (!w.copy_of) continue;
    const key = (w.name ?? '').trim().toLowerCase();
    if (seen.has(key)) shared.add(key);
    seen.add(key);
  }
  return shared;
}

/** The same copy already here: same world, same time. A copy with no time is never "the same" as another. */
export function sameCopy(a: CopyOf | undefined | null, b: CopyOf | null): boolean {
  return !!a && !!b && !!a.world_id && a.world_id === b.world_id && !!a.at && a.at === b.at;
}

/** Is this registry row the world a copy copies? (Its own id, as its handle key holds it, or its link's server id.) */
export function worldIsCopiedBy(w: { folder?: { handle_key?: string }; api?: { world_id?: string } }, copy: CopyOf): boolean {
  if (!copy.world_id) return false;
  return w.folder?.handle_key === `world-${copy.world_id}` || w.api?.world_id === copy.world_id;
}

/** "a view-only copy of "<name>" from <day>": the one phrase every copy line is built on (the name quoted: a colon in it read as the sentence's). */
function copyPhrase(name: string, copy: CopyOf): string {
  const day = copyDay(copy.at);
  return day ? `a view-only copy of "${name}" from ${day}` : `a view-only copy of "${name}"`;
}

/** The copy line on Home and in the right pane: what this is, and where the world itself is. */
export function copyLine(name: string, copy: CopyOf, worldHere: boolean): string {
  const what = `A${copyPhrase(name, copy).slice(1)}.`;
  return worldHere ? `${what} The world itself is "${name}" in your list of worlds.` : what;
}

/** The success line of every door that opens a copy (the world file's, the public link's). */
export function openedCopyLine(name: string, copy: CopyOf): string {
  if (import.meta.env.VITE_ATLAS_SHELL) {
    // The app (P13): a copy is held in memory only, and says so.
    return appWords('copy.openedInMemory', { copy: copyPhrase(name, copy) });
  }
  return `Opened ${copyPhrase(name, copy)}.`;
}
