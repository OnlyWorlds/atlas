/**
 * Where a Pin is drawn, which is not always its spot: a step beside it where another sign lies there (`pin-steps.ts`),
 * and above the fingertip while a finger has it, which covers what it holds. One rule for both, and for a sign as for a
 * name: **it is put down where it is seen**. So as it sets out, whatever it is drawn off its spot becomes its way.
 */
import L from 'leaflet';
import { draggableOf } from './hold-to-move';
import type { Pin2D } from './types';

/** The foot of what a finger carries is this far above the middle of the finger: a fingertip covers some 22 px around it. */
const ABOVE_FINGER_PX = 24;

/** In the hand of a finger: how far above its spot it is held, and where the map ends for a finger. */
interface Held { rise: number; foot: number; rising: number }

export class Carry {
  private held = new Map<Pin2D, Held>();

  constructor(private map: L.Map, private roundUnder: (pin: Pin2D) => HTMLElement | undefined) {}

  /** Draws it where it belongs just now. `going`: on its way in somebody's hand, its marker is where it is seen. */
  draw(pin: Pin2D, going = false): void {
    const { x, y } = going ? { x: 0, y: 0 } : this.beside(pin);
    // The name of a sign stays where it set out from, until it is put down.
    const name = going || this.held.has(pin) ? undefined : pin.label?.getElement();
    for (const el of [pin.marker.getElement(), this.roundUnder(pin), name]) {
      if (!el) continue;
      if (x || y) { el.style.setProperty('--aside-x', `${x}px`); el.style.setProperty('--aside-y', `${y}px`); }
      else { el.style.removeProperty('--aside-x'); el.style.removeProperty('--aside-y'); }
    }
  }

  /** How far beside its spot it is drawn, at rest or held, in pixels. */
  beside(pin: Pin2D): { x: number; y: number } {
    return { x: pin.step?.x ?? 0, y: (pin.step?.y ?? 0) - (this.held.get(pin)?.rising ?? 0) };
  }

  /** A finger has lifted it, at this height of the window. */
  lift(pin: Pin2D, fingerY: number): void {
    const el = pin.byName?.seen ?? pin.marker.getElement();
    if (!el) return;
    const foot = Math.min(this.map.getContainer().getBoundingClientRect().bottom, window.innerHeight);
    const held: Held = { rise: Math.max(0, el.getBoundingClientRect().bottom - fingerY + ABOVE_FINGER_PX), foot, rising: 0 };
    held.rising = riseAt(held, fingerY);
    this.held.set(pin, held);
    this.draw(pin);
  }

  /** It sets out: from where it is seen. */
  setOut(pin: Pin2D): void {
    const drag = draggableOf(pin.marker.dragging);
    if (!drag) return;
    if (pin.step) drag._startPos = drag._startPos.add([pin.step.x, pin.step.y]);
    const held = this.held.get(pin);
    if (held) {
      const rise = (e: L.LeafletEvent): void => {
        const touch = ((e as unknown as { originalEvent?: TouchEvent }).originalEvent)?.touches?.[0];
        if (touch) held.rising = riseAt(held, touch.clientY);
        drag._newPos = drag._newPos.subtract([0, held.rising]);
      };
      drag.on('predrag', rise);
      pin.marker.once('dragend dragcut', () => { drag.off('predrag', rise); });
    }
    this.draw(pin, true);
  }

  /** A finger has it, whether it has set out or not. */
  has(pin: Pin2D): boolean { return this.held.has(pin); }

  letGo(pin: Pin2D): void { this.held.delete(pin); }
}

/** All the way up; less near the map's foot, where a finger has no more room under it: the last of the map is reached too. */
function riseAt(held: Held, fingerY: number): number {
  return Math.min(held.rise, Math.max(0, held.foot - fingerY));
}
