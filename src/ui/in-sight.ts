/**
 * What opens under a hand stands whole in sight (1.172.0): a page scrolled by as little as it takes, and once more when a
 * phone's keyboard has come over it. What is seen is the scroller's own box and the browser's `visualViewport` together,
 * since one kind of browser makes the page shorter for the keyboard and another lays it over the page.
 */

const AIR_PX = 12;

const seenIn = (scroller: HTMLElement): { top: number; bottom: number } => {
  const r = scroller.getBoundingClientRect();
  const vv = window.visualViewport;
  return { top: Math.max(r.top, vv?.offsetTop ?? 0), bottom: Math.min(r.bottom, vv ? vv.offsetTop + vv.height : window.innerHeight) };
};

/** How far to scroll (down is positive) so that `box` is whole in `view`; its top where it is taller than that. Pure. */
export function scrollToShow(view: { top: number; bottom: number }, box: { top: number; bottom: number }): number {
  const toTop = box.top - AIR_PX - view.top;
  const past = box.bottom + AIR_PX - view.bottom;
  return past > 0 ? Math.min(past, toTop) : Math.min(0, toTop);
}

/** Keep `box` in sight in its `scroller` until it is gone, or the page is scrolled by hand. Returns the end of it. */
export function keepInSight(box: HTMLElement, scroller: HTMLElement | null): () => void {
  if (!scroller) return () => {};
  const vv = window.visualViewport;
  const look = (): void => {
    if (!box.isConnected) { stop(); return; }
    scroller.scrollTop += scrollToShow(seenIn(scroller), box.getBoundingClientRect());
  };
  const stop = (): void => {
    vv?.removeEventListener('resize', look);
    for (const e of ['wheel', 'touchmove'] as const) scroller.removeEventListener(e, stop);
  };
  vv?.addEventListener('resize', look);
  for (const e of ['wheel', 'touchmove'] as const) scroller.addEventListener(e, stop, { passive: true });
  look();
  return stop;
}

/** Keep a dialog in what is seen while it is open: its panel scrolls in itself, and the field being typed in stays in sight. */
export function keepDialogInSight(overlay: HTMLElement, panel: HTMLElement): void {
  const vv = window.visualViewport;
  if (!vv) return;
  const fit = (): void => {
    if (!overlay.isConnected) {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
      return;
    }
    overlay.style.top = `${vv.offsetTop}px`;
    overlay.style.height = `${vv.height}px`;
    overlay.style.bottom = 'auto';
    const at = document.activeElement;
    if (at instanceof HTMLElement && panel.contains(at)) panel.scrollTop += scrollToShow(seenIn(panel), at.getBoundingClientRect());
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
  fit();
}
