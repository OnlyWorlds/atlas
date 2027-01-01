/**
 * A finger that swipes moves the map, wherever it came down; a pin goes along only after it was held. A finger is broad, and
 * Chromium gives a touch beside a pin to the pin: on a map with pins on it a pan carried one off, and its new place was
 * saved. So at a touch the pin lets go and the map takes the finger; held still for a moment, the pin is lifted, and the
 * finger moves it, above the fingertip (`carry.ts`). A mouse drags a pin as ever.
 *
 * A pin that is a name alone is held by the air round its letters too, and there another name's letters may lie: what
 * comes down on those (`his` says no) is the map's, as on any name.
 */
import L from 'leaflet';

/** Shorter than the hold after which a browser asks for a context menu (about half a second). */
export const HOLD_MS = 350;
/** A resting finger trembles by this much, in pixels. */
const STILL_PX = 10;

/** Leaflet's own handles on a drag, which its types leave out. */
type Dragging = L.Evented & { _onDown(e: Event): void; finishDrag(noInertia?: boolean): void; _moved: boolean; _startPoint: L.Point; _startPos: L.Point; _newPos: L.Point };
export const draggableOf = (h: L.Handler | undefined): Dragging | undefined => (h as unknown as { _draggable?: Dragging } | undefined)?._draggable;

export function holdToMove(map: L.Map, pins: () => Iterable<L.Marker>, his: (marker: L.Marker, x: number, y: number) => boolean, lifted: (marker: L.Marker, y: number) => void, cutShort: (marker: L.Marker) => void): void {
  let letGo: ((by?: Event) => void) | null = null;
  const under = (target: EventTarget | null): L.Marker | undefined => [...pins()].find(m => m.dragging?.enabled() && m.getElement()?.contains(target as Node));
  map.getContainer().addEventListener('mousedown', e => {
    const marker = under(e.target);
    if (!marker || his(marker, e.clientX, e.clientY)) return;
    marker.dragging!.disable();
    document.addEventListener('mouseup', () => setTimeout(() => { if (marker.getElement()) marker.dragging?.enable(); }, 0), { capture: true, once: true });
  }, { capture: true });
  map.getContainer().addEventListener('touchstart', e => {
    letGo?.(); // a second finger: two of them zoom, and no pin goes with that
    if (e.touches.length !== 1) return;
    const marker = under(e.target);
    if (!marker) return;
    const { clientX: x, clientY: y } = e.touches[0];
    // Taken off before the touch reaches the pin: the map, asked next, takes the finger.
    marker.dragging!.disable();
    const lift = !his(marker, x, y) ? undefined : setTimeout(() => {
      map.off('dragstart', moved);
      document.removeEventListener('touchmove', trembles, true);
      const pane = draggableOf(map.dragging);
      if (!marker.getElement() || !pane) return;
      pane.finishDrag(true);
      marker.dragging!.enable();
      marker.getElement()!.classList.add('is-lifted');
      draggableOf(marker.dragging)?._onDown(e);
      lifted(marker, y);
    }, HOLD_MS);
    const moved = (): void => clearTimeout(lift);
    const trembles = (m: TouchEvent): void => { if (Math.hypot(m.touches[0].clientX - x, m.touches[0].clientY - y) > STILL_PX) moved(); };
    const end = (by?: Event): void => {
      letGo = null;
      clearTimeout(lift);
      map.off('dragstart', moved);
      document.removeEventListener('touchmove', trembles, true);
      for (const t of ['touchend', 'touchcancel']) document.removeEventListener(t, end, true);
      // Nobody let go of it: a second finger came, or the system took the touch.
      if (by?.type !== 'touchend') cutShort(marker);
      marker.getElement()?.classList.remove('is-lifted');
      marker.fire('letgo');
      // After whoever still hears this touch: the next press, a mouse's too, finds the pin as it was.
      setTimeout(() => { if (marker.getElement()) marker.dragging?.enable(); }, 0);
    };
    map.on('dragstart', moved);
    document.addEventListener('touchmove', trembles, true);
    for (const t of ['touchend', 'touchcancel']) document.addEventListener(t, end, true);
    letGo = end;
  }, { capture: true, passive: true });
}
