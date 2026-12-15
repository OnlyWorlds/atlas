/**
 * The `#/take/<world file>` door's first step: a page that made a world hands
 * it to Atlas inside Atlas's own link, after the `#`, as the world file's bytes
 * in base64url without padding. No request carries that part of an address,
 * so the world never reaches a server on its way here.
 *
 * The payload leaves the address bar at once (`replaceState` to `#/`, the
 * history state kept), before anything reads it, so a reload, Back or a copied
 * address never takes the world twice. It is held in memory only, never in
 * storage, a log or an error, and handed to the door once. `main.ts` calls
 * `captureTake` before the app starts, and the app calls it again on every
 * render, for a link pasted into a tab that was already running. The door:
 * `setup/take-door.ts`.
 *
 * The payload is bounded before anything decodes it: its length (at most
 * `TAKE_MAX_CHARS`), its alphabet (`A-Z a-z 0-9 _ -` only) and a length that
 * base64 can end on (never 1 modulo 4). A link that fails any of these is held
 * as refused, with nothing of its payload kept.
 */

/** The longest payload a take link may carry: 512,000 characters, about 375 KiB of world file. */
export const TAKE_MAX_CHARS = 512_000;

/** What the capture holds for the door. */
export type CapturedTake =
  | { kind: 'world'; payload: string }
  /** `malformed`: empty, a character outside base64url, or a length base64 cannot end on. `too-long`: past `TAKE_MAX_CHARS`. */
  | { kind: 'refused'; why: 'malformed' | 'too-long' };

let pending: CapturedTake | null = null;

const TAKE_RE = /^#\/?take(?=$|\/)/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

/** Takes `#/take/<payload>` out of the address bar. True when one was there. */
export function captureTake(
  loc: Pick<Location, 'hash'> = window.location,
  hist: Pick<History, 'replaceState' | 'state'> = history,
): boolean {
  const hash = loc.hash;
  const m = TAKE_RE.exec(hash);
  if (!m) return false;
  hist.replaceState(hist.state, '', '#/');
  const rest = hash.slice(m[0].length);
  // The length first: nothing longer than the cap is scanned or kept.
  if (rest.length - 1 > TAKE_MAX_CHARS) {
    pending = { kind: 'refused', why: 'too-long' };
    return true;
  }
  const payload = rest.slice(1);
  pending = payload.length % 4 !== 1 && B64URL_RE.test(payload)
    ? { kind: 'world', payload }
    : { kind: 'refused', why: 'malformed' };
  return true;
}

/** True while a captured take waits for the door. */
export function hasPendingTake(): boolean {
  return pending !== null;
}

/** The captured take, handed over once; null when none. */
export function takePendingTake(): CapturedTake | null {
  const t = pending;
  pending = null;
  return t;
}

/** The bidi controls a shown name leaves out: ALM, LRM, RLM, the embeddings and overrides, the isolates. */
const BIDI_CONTROLS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

/** The where-question's title for a take: fixed, so a world's name never stands in Atlas's own heading. */
export const TAKE_TITLE = 'Open a world from a link';

/** The most of a world's name a take's question and its lines show, in code points. */
export const TAKE_NAME_MAX = 80;

/**
 * A world's name as the take door shows it (display only: the world keeps its
 * name). Cut at `TAKE_NAME_MAX` code points (never half a surrogate pair),
 * with an ellipsis; its double quote marks (`"`, `“`, `”`, `＂`) shown as `'`,
 * so it cannot close the quotes Atlas puts around it; its own bidi controls
 * left out (an isolate's closing mark inside it would end the wrapper early);
 * and wrapped in FSI and PDI (U+2068, U+2069), so nothing inside it can turn
 * Atlas's own words around it.
 */
export function takeName(name: string): string {
  const points = Array.from(name);
  const cut = points.length > TAKE_NAME_MAX ? `${points.slice(0, TAKE_NAME_MAX).join('')}…` : name;
  return `\u2068${cut.replace(BIDI_CONTROLS, '').replace(/["\u201C\u201D\uFF02]/g, "'")}\u2069`;
}

/**
 * The payload's bytes: `-` and `_` back to `+` and `/`, the padding put back,
 * then `atob`. Throws on a payload `captureTake` would not have held.
 */
export function decodeTake(payload: string): Uint8Array {
  if (payload.length === 0 || payload.length > TAKE_MAX_CHARS || payload.length % 4 === 1 || !B64URL_RE.test(payload)) {
    throw new Error('not a take payload');
  }
  const b64 = payload.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (payload.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
