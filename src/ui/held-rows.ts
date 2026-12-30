/**
 * A list that isn't redrawn under a hand (1.155.0). Leaving a text box saves it, the save draws every list again, and
 * the row the leaving press went down on was gone before its release: no click, nothing opened. A list whose redraw
 * asks here first keeps its rows while a press that went down on it is in flight (`press.ts`), and while one of them
 * is dragged, and draws once after.
 *
 * A list that waits shows rows of a moment ago, so its presses read the world as they land and never the row's own
 * copy, and a list of another world is never held: its owner asks only while the world drawn is the one open.
 */
import { afterPress, pressHeld } from './press';

export interface HeldRows {
  /** Is a row pressed or dragged now? Then the list asks for its redraw again once it is let go. */
  held(): boolean;
  stop(): void;
}

export function holdRows(root: HTMLElement, redraw: () => void): HeldRows {
  let here = false;
  let dragging = false;
  let waits = false;
  let alive = true;
  const off = new AbortController();
  const listen = (on: EventTarget, type: string, run: (e: Event) => void, capture = false): void =>
    on.addEventListener(type, run, { capture, signal: off.signal });
  const again = (): void => {
    waits = false;
    if (alive) redraw();
  };
  const dropped = (): void => {
    if (!dragging) return;
    dragging = false;
    if (waits) again();
  };
  // The press guard has to hear the first press too.
  pressHeld();
  listen(document, 'pointerdown', e => {
    // A drag whose end was never heard is over by the next press.
    dropped();
    here = (e as PointerEvent).button === 0 && root.contains(e.target as Node);
  }, true);
  // Space holds the press guard as well, and a row answers it at once: the keyboard never waits here.
  listen(document, 'keydown', () => { here = false; }, true);
  // On the way up, so a list that lets no drag start has said so.
  listen(root, 'dragstart', e => { if (!e.defaultPrevented) dragging = true; });
  // The row's own `dragend` runs first, on the row that was dragged.
  listen(document, 'dragend', () => { setTimeout(dropped, 0); });
  return {
    held: () => {
      if (dragging) { waits = true; return true; }
      if (!here || !pressHeld()) return false;
      if (!waits) {
        waits = true;
        // A turn later: a press that became a drag ends as the drag begins, and the row has not said so yet.
        afterPress(() => { setTimeout(() => { if (waits && !dragging) again(); }, 0); });
      }
      return true;
    },
    stop: () => { alive = false; off.abort(); },
  };
}
