/**
 * Which hand the copy speaks to (#279). A touch screen has no keys to name,
 * no right-click, no hover and no drop (conv. 141), so copy that names one
 * picks its touch line here. CSS swaps static copy with `(pointer: coarse)`;
 * this is the same query for strings built in code.
 */
import { inText } from './bidi';

/** True when the primary pointer is a finger (phones, most tablets). */
export function isCoarsePointer(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: coarse)').matches;
}

/**
 * A context menu asked for by a finger held still, not by a mouse's right button. A hold is also how a
 * finger rests, starts a drag or looks for a tooltip, so nothing is deleted on one.
 */
export function isHeldFinger(e: Event | undefined): boolean {
  const kind = (e as Partial<PointerEvent> | undefined)?.pointerType;
  if (kind) return kind !== 'mouse';
  return isCoarsePointer();
}

/** How long the two lines below stand on a touch screen: they are read with the eyes still on the map. */
export const HOW_TO_MOVE_MS = 8_000;

/** Said once a Pin stands on the map: a finger that only swipes it moves the map, so it says here how one is moved. */
export function pinPlacedLine(): string {
  return forPointer('Pin placed', 'Pin placed. To move it, hold it until a ring shows.');
}

/** The same of a Location put down by its name; null for a mouse, which can drag a Pin at once. */
export function putDownLine(name: string): string | null {
  return forPointer(null, `${inText(name)} is on the map. To move its Pin, hold it until a ring shows.`);
}

/** The mouse line, or the touch line on a touch screen. */
export function forPointer<T>(mouse: T, touch: T): T {
  return isCoarsePointer() ? touch : mouse;
}
