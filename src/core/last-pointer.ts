/**
 * What the page was last pressed with: a finger (a pen counts as one) or a mouse. A laptop with a touch screen has
 * both, and a phone may have a mouse, so words that name a gesture ask the last press and never the window's width.
 * Before the first press the browser's own word for the main pointer answers (`isCoarsePointer`).
 */
import { isCoarsePointer } from './pointer';

let last: 'finger' | 'mouse' | null = null;
const listeners = new Set<(finger: boolean) => void>();

export const lastWasFinger = (): boolean => (last === null ? isCoarsePointer() : last === 'finger');

/** Told when the hand changes, before the press that changed it reaches what it was made on. */
export function onHandChange(fn: (finger: boolean) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** A press of this `pointerType`. */
export function notePress(pointerType: string | undefined): void {
  if (!pointerType) return;
  const was = lastWasFinger();
  last = pointerType === 'mouse' ? 'mouse' : 'finger';
  const now = lastWasFinger();
  if (now !== was) for (const fn of [...listeners]) fn(now);
}

/** Tests: a page nobody pressed yet. */
export function resetLastPointerForTests(): void { last = null; }

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', e => notePress(e.pointerType), { capture: true, passive: true });
}
