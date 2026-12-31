/**
 * The `#/open/<world id>` door's first step: a world
 * page on onlyworlds.com opens that world in Atlas by its id. The id is no
 * credential (the signed-in account is), but it leaves the address bar the
 * same way a join code does, so a reload, Back or a copied URL never opens
 * the world twice. `main.ts` calls `captureOpenWorld` before the app starts,
 * and the app calls it again on every render, for a link opened into a tab
 * that was already running. The door: `setup/open-door.ts`.
 *
 * The link can name where to land too: `#/open/<world id>/element/<id>`
 * for one element, `#/open/<world id>/elements/<id>,<id>,…` for a work packet (a
 * parlor work item, the doctor's list), `#/open/<world id>/writing[/<id>]` for
 * the writing room, on one narrative or at its start. The world opens by the
 * same door; the landing waits for it (`core/open-landing.ts`). A writing
 * ending whose narrative is not an id is the malformed link: nothing opens.
 * An ending Atlas does not know (`/writing.`, a link that took the full stop
 * after it) opens the world alone.
 *
 * A link to one element may say what it is, `/element/<id>?type=location`: a
 * public world's element is then read by itself and shown while the rest comes
 * down (`setup/public-door.ts`). Only a hint: without it, or with a wrong one,
 * the link opens the same, and the element shows when its own list arrives.
 */
import { linkOfMemoryAddress, openMemoryWorldId } from './memory-world';
import { worldHash } from './router';
import { ALL_ELEMENT_TYPES, type ElementType } from './types';

/** keel's world ids and element ids are UUIDs. */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A packet longer than this is cut: a link is not a bulk export. */
export const OPEN_PACKET_MAX = 200;

/** '' = an open link whose id did not look like one (a truncated paste). */
let pending: string | null = null;
let pendingElements: string[] = [];
/** The type the link gives its one element; null when it gives none. */
let pendingType: ElementType | null = null;
/** The writing room's landing: a narrative id, or null for the room's start. */
let pendingWriting: { narrativeId: string | null } | null = null;

/** Takes `#/open/<id>[/element/<id> | /elements/<ids> | /writing[/<id>]]` out of the address bar. True when one was there. */
export function captureOpenWorld(
  loc: Pick<Location, 'hash'> = window.location,
  hist: Pick<History, 'replaceState' | 'state'> = history,
): boolean {
  // Read once: the address bar's own `hash` is `#/` as soon as the link is taken out of it. The address of a
  // world read from memory that this tab no longer holds (a reload, Back) is that world's link.
  const hash = linkOfMemoryAddress(loc.hash) ?? loc.hash;
  const m = /^#\/?open(?:$|\/([^/?#]*)(?:\/(element|elements)\/([^/?#]*)|\/(writing)(?=$|[/?#])(?:\/([^/?#]*))?)?)/.exec(hash);
  if (!m) return false;
  // Over a world read from memory its own address stays, so a reload with the ask up comes back to it.
  const reading = openMemoryWorldId();
  hist.replaceState(hist.state, '', reading ? worldHash(reading) : '#/');
  const id = (m[1] ?? '').toLowerCase();
  pending = UUID_RE.test(id) ? id : '';
  pendingElements = [];
  pendingType = null;
  pendingWriting = null;
  if (pending && m[4]) {
    let raw: string;
    try { raw = decodeURIComponent(m[5] ?? '').trim().toLowerCase(); } catch { raw = '-'; }
    if (raw === '') pendingWriting = { narrativeId: null };
    else if (UUID_RE.test(raw)) pendingWriting = { narrativeId: raw };
    else pending = '';
    return true;
  }
  if (pending && m[3]) {
    const raw = decodeURIComponent(m[3]).toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
    const ids = m[2] === 'element' ? raw.slice(0, 1) : raw;
    for (const e of ids) {
      if (UUID_RE.test(e) && !pendingElements.includes(e)) pendingElements.push(e);
      if (pendingElements.length >= OPEN_PACKET_MAX) break;
    }
    if (m[2] === 'element' && pendingElements.length === 1) {
      const said = new URLSearchParams(hash.slice(m[0].length).replace(/^[^?]*\??/, '')).get('type')?.trim().toLowerCase();
      pendingType = ALL_ELEMENT_TYPES.find(t => t === said) ?? null;
    }
  }
  return true;
}

/** True while a captured id waits for the door. */
export function hasPendingOpen(): boolean {
  return pending !== null;
}

/** The waiting id ('' when malformed), handed over once; null when none. */
export function takePendingOpen(): string | null {
  const id = pending;
  pending = null;
  return id;
}

/** The element ids the captured link named (in its order, each once), handed over once. */
export function takePendingOpenElements(): string[] {
  const ids = pendingElements;
  pendingElements = [];
  return ids;
}

/** The type the captured link gave its one element, handed over once; null when it gave none. */
export function takePendingOpenType(): ElementType | null {
  const t = pendingType;
  pendingType = null;
  return t;
}

/** The writing landing the captured link named, handed over once; null when it named none. */
export function takePendingOpenWriting(): { narrativeId: string | null } | null {
  const w = pendingWriting;
  pendingWriting = null;
  return w;
}
