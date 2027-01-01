/**
 * Home keeps its scroll on every redraw (1.122.1). Home (`.atlas-world-home`) is its own scroller, and a
 * draw empties it and builds it again in steps: a layout read part way (the rows' hold, a focus's scroll,
 * the grid's mount) clamps the scroll to the part built so far, so a sync tick, a make, a line's × or a
 * tab's press pulled the page toward the top. The keeper reads the scroll before the draw and puts it back
 * once the whole draw is built, before the draw's focus settles; the browser clamps it to the new end.
 *
 * Pure of the DOM: the scroller is anything with a `scrollTop`, so the rule is unit-tested as it is.
 */

/** One draw as the keeper sees it: whether it drew (a draw held back or unchanged did not), and its settle. */
export interface HomeDraw {
  drew: boolean;
  /** The focus a press asked for, and the one kept across the draw: run after the scroll is put back,
   *  so its own `nearest` scroll moves the page only when that control would be out of view. */
  settle?: () => void;
}

/** Left between a control scrolled to and the edge it was past. */
const CLEAR = 12;

interface Span { top: number; bottom: number }

/**
 * How far Home scrolls (down is positive) once the focus has gone to `focused` and `made` was just made: only as far
 * as shows the focused control, and never so far that the made one's head goes under the bar; back up, where it is
 * there already. Where both can't be had the focused control is shown whole. All three are where they stand now.
 */
export function scrollAfterMake(view: Span, made: Span, focused: Span): number {
  const forFocus = focused.bottom + CLEAR - view.bottom;
  const nearest = forFocus > 0 ? forFocus : Math.min(0, focused.top - CLEAR - view.top);
  return Math.max(Math.min(nearest, made.top - CLEAR - view.top), forFocus);
}

/**
 * How far Home scrolls (down is positive) once a start's card opened on a phone, whose keyboard is about to take the
 * lower half: as little as brings its Name (`focused`) into the upper half, and never past the row the card stands under, so
 * the card's title stays in sight. A story's text goes higher (`home-story-keyboard.ts`).
 */
export function scrollForStart(view: Span, row: Span, focused: Span): number {
  const toRow = row.top - CLEAR - view.top;
  if (toRow <= 0) return toRow;
  return Math.min(Math.max(focused.bottom + CLEAR - (view.top + view.bottom) / 2, 0), toRow);
}

/** Where the scroll goes after a draw: kept on the same world, the top on another world or a first open. */
export function scrollAfterDraw(saved: number, drawnBefore: string | null, drawnNow: string | null): number {
  return drawnBefore !== null && drawnBefore === drawnNow ? saved : 0;
}

/**
 * One keeper per Home mount. Each call reads `scrollTop`, runs the draw, and, when it drew, writes the
 * position back (or 0 for another world), then runs its settle. A draw that did not draw writes nothing
 * and leaves nothing saved for a later one. A draw started inside another (a redraw asked mid-draw) leaves
 * the scroll to the outer one, which reads it before anything was emptied.
 */
export function homeScrollKeeper(scroller: { scrollTop: number }, worldNow: () => string | null): (draw: () => HomeDraw) => void {
  let drawn: string | null = null;
  let depth = 0;
  return (draw) => {
    const outer = depth === 0;
    const saved = scroller.scrollTop;
    const from = drawn;
    depth++;
    let d: HomeDraw;
    try { d = draw(); } finally { depth--; }
    if (!d.drew) return;
    const now = worldNow();
    drawn = now;
    if (outer) scroller.scrollTop = scrollAfterDraw(saved, from, now);
    d.settle?.();
  };
}
