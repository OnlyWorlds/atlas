/**
 * A finger that swipes moves the map, wherever it came down; a pin goes along only after it was held. A finger is broad, and
 * Chromium gives a touch beside a pin to the pin: on a map with pins on it a pan carried one off, and its new place was
 * saved. So at a touch the pin lets go and the map takes the finger; held still for a moment, the pin is lifted, and the
 * finger moves it. A mouse drags a pin as ever.
 */
import L from 'leaflet';

/** Shorter than the hold after which a browser asks for a context menu (about half a second). */
export const HOLD_MS = 350;
/** A resting finger trembles by this much, in pixels. */
const STILL_PX = 10;

/** Leaflet's own handles on a drag, which its types leave out. */
type Dragging = { _onDown(e: Event): void; finishDrag(noInertia?: boolean): void; _startPos?: L.Point };
const draggableOf = (h: L.Handler | undefined): Dragging | undefined => (h as unknown as { _draggable?: Dragging } | undefined)?._draggable;

/** A Pin taken by a name that stands away from its spot: the spot comes under the name, and goes where the hand lets go. */
export function takenBy(marker: L.Marker, off: { x: number; y: number }): void {
  const d = draggableOf(marker.dragging);
  if (d?._startPos) d._startPos = d._startPos.add([off.x, off.y]);
}

export function holdToMove(map: L.Map, pins: () => Iterable<L.Marker>): void {
  let letGo: (() => void) | null = null;
  map.getContainer().addEventListener('touchstart', e => {
    letGo?.(); // a second finger: two of them zoom, and no pin goes with that
    if (e.touches.length !== 1) return;
    const marker = [...pins()].find(m => m.dragging?.enabled() && m.getElement()?.contains(e.target as Node));
    if (!marker) return;
    const { clientX: x, clientY: y } = e.touches[0];
    // Taken off before the touch reaches the pin: the map, asked next, takes the finger.
    marker.dragging!.disable();
    const lift = setTimeout(() => {
      map.off('dragstart', moved);
      document.removeEventListener('touchmove', trembles, true);
      const pane = draggableOf(map.dragging);
      if (!marker.getElement() || !pane) return;
      pane.finishDrag(true);
      marker.dragging!.enable();
      marker.getElement()!.classList.add('is-lifted');
      draggableOf(marker.dragging)?._onDown(e);
    }, HOLD_MS);
    const moved = (): void => clearTimeout(lift);
    const trembles = (m: TouchEvent): void => { if (Math.hypot(m.touches[0].clientX - x, m.touches[0].clientY - y) > STILL_PX) moved(); };
    const end = (): void => {
      letGo = null;
      clearTimeout(lift);
      map.off('dragstart', moved);
      document.removeEventListener('touchmove', trembles, true);
      for (const t of ['touchend', 'touchcancel']) document.removeEventListener(t, end, true);
      marker.getElement()?.classList.remove('is-lifted');
      // After whoever still hears this touch: the next press, a mouse's too, finds the pin as it was.
      setTimeout(() => { if (marker.getElement()) marker.dragging?.enable(); }, 0);
    };
    map.on('dragstart', moved);
    document.addEventListener('touchmove', trembles, true);
    for (const t of ['touchend', 'touchcancel']) document.addEventListener(t, end, true);
    letGo = end;
  }, { capture: true, passive: true });
}
