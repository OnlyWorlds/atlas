/**
 * A finger's drag sideways over this element is the page's own, up and down is the room's to scroll (`touch-action:
 * pan-y`), and the browser is told so. Without it Chromium reckons a throw from a fast finger though nothing
 * scrolls, and the next tap anywhere on the page only stops that throw: no click comes of it. Two fingers are the
 * page's own too. Returns the way to take it back.
 */
export function ownSidewaysDrags(el: HTMLElement): () => void {
  let from: { x: number; y: number } | null = null;
  let ours = false;
  const down = (e: TouchEvent): void => {
    const t = e.touches[0];
    from = t ? { x: t.clientX, y: t.clientY } : null;
    ours = e.touches.length > 1;
  };
  const move = (e: TouchEvent): void => {
    const t = e.touches[0];
    // Told once, by the first step long enough to say which way it goes; a scroll the browser has begun cannot be taken back.
    const [dx, dy] = from && t ? [Math.abs(t.clientX - from.x), Math.abs(t.clientY - from.y)] : [0, 0];
    if (!ours && Math.max(dx, dy) >= 6) { if (dx > dy) ours = true; else from = null; }
    if (ours && e.cancelable) e.preventDefault();
  };
  el.addEventListener('touchstart', down, { passive: true });
  el.addEventListener('touchmove', move, { passive: false });
  return () => { el.removeEventListener('touchstart', down); el.removeEventListener('touchmove', move); };
}
