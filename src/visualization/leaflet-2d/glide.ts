/**
 * A press while the map still glides after a flick. The page hears a finger some milliseconds after it came down, and the
 * map has gone on by then: the pin aimed at is missed, or its neighbour taken. So the picture is kept for a moment. A press
 * in the glide puts the map back to where it stood on the screen when the finger touched it, and the click that follows
 * goes to what lies there: the browser had already named what it found under the finger in the later picture, and hands
 * the click to neither of the two. At rest nothing is touched.
 */
import type * as L from 'leaflet';

/** A picture reaches the screen about a frame after it is drawn. */
const FRAME_MS = 16;
/** No press is heard later than this; an older picture says nothing. */
const KEPT_MS = 1000;

export interface Stood { t: number; x: number; y: number }

/** Where the map stood on the screen at that moment: the last picture drawn a frame before it, or the first one kept. */
export function stoodAt(trail: readonly Stood[], t: number): Stood | null {
  for (let i = trail.length - 1; i >= 0; i--) if (trail[i].t <= t - FRAME_MS) return trail[i];
  return trail[0] ?? null;
}

type Gliding = L.Map & { _panAnim?: { _inProgress?: boolean }; _getMapPanePos(): L.Point };

export function holdTheGlide(map: L.Map): void {
  const m = map as Gliding;
  let trail: Stood[] = [];
  const now = (): Stood => { const p = m._getMapPanePos(); return { t: performance.now(), x: p.x, y: p.y }; };
  map.on('move', () => {
    const at = now();
    trail = trail.filter(s => at.t - s.t < KEPT_MS);
    trail.push(at);
  });
  // A zoom sets the panes anew: a place from before it is no place in this picture.
  map.on('zoomstart zoom viewreset', () => { trail = []; });
  const box = map.getContainer();
  /** What the press in the glide was on, until its click or the next press. */
  let meant: Element | null = null;
  box.addEventListener('pointerdown', e => {
    meant = null;
    if (!m._panAnim?._inProgress) return;
    const then = stoodAt(trail, e.timeStamp);
    map.stop();
    if (!then) return;
    const at = now();
    if (at.x === then.x && at.y === then.y) return;
    map.panBy([at.x - then.x, at.y - then.y], { animate: false, noMoveStart: true });
    meant = document.elementFromPoint(e.clientX, e.clientY);
  }, { capture: true });
  box.addEventListener('click', e => {
    const to = meant;
    meant = null;
    if (!to || !e.isTrusted || !box.contains(to) || to === e.target) return;
    // A hand that went on dragged the map: that is no press.
    if ((map.dragging as unknown as { moved?: () => boolean }).moved?.()) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    to.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, detail: e.detail, clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey }));
  }, { capture: true });
}
