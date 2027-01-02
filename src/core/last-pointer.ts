/**
 * What the page was last pressed with: a finger (a pen counts as one) or a mouse. A laptop with a touch screen has
 * both, and a phone may have a mouse, so words that name a gesture ask the last press and never the window's width.
 * Before the first press the browser's own word for the main pointer answers (`isCoarsePointer`).
 */
import { isCoarsePointer } from './pointer';

let last: 'finger' | 'mouse' | null = null;
/** What is over the page now, pressed or not: a pen hovers as a mouse does, and a mouse may come back after a touch. */
let over: string | null = null;
/** A key came after the last press. */
let keyed = false;
type Heard = (finger: boolean, pressed: EventTarget | null) => void;
const listeners = new Set<Heard>();

export const lastWasFinger = (): boolean => (last === null ? isCoarsePointer() : last === 'finger');

/**
 * Is the "mouse is over it" that just came a finger's? It hovers over nothing: the browser says so after a tap, and until
 * the next tap nothing takes it back.
 */
export const fingerIsOver = (): boolean => (over === null ? lastWasFinger() : over === 'touch');

/** A pointer of this `pointerType` came over something. */
export function noteOver(pointerType: string | undefined): void { if (pointerType) over = pointerType; }

/** Is there a keyboard under the hands: a mouse or a key was used last? A field may then take the caret by itself; under a finger that would bring up a keyboard nobody asked for. */
export const typingIsAtHand = (): boolean => keyed || !lastWasFinger();

/** Told when the hand changes, before the press that changed it reaches what it was made on (`pressed`). */
export function onHandChange(fn: Heard): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** A press of this `pointerType`. */
export function notePress(pointerType: string | undefined, pressed: EventTarget | null = null): void {
  if (!pointerType) return;
  keyed = false;
  over = pointerType;
  const was = lastWasFinger();
  last = pointerType === 'mouse' ? 'mouse' : 'finger';
  const now = lastWasFinger();
  if (now !== was) for (const fn of [...listeners]) fn(now, pressed);
}

/** Tests: a page nobody pressed yet. */
export function resetLastPointerForTests(): void { last = null; over = null; keyed = false; }

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', e => notePress(e.pointerType, e.target), { capture: true, passive: true });
  document.addEventListener('pointerover', e => noteOver(e.pointerType), { capture: true, passive: true });
  document.addEventListener('keydown', () => { keyed = true; }, { capture: true, passive: true });
}
