/**
 * Where a Pin is drawn, which is not always its spot: a step beside it where another sign lies there (`pin-steps.ts`),
 * and above the fingertip while a finger has it, which covers what it holds. One rule for both, and for a sign as for a
 * name: **it is put down where it is seen**. So as it sets out, whatever it is drawn off its spot becomes its way. A sign
 * takes its name along, over itself where a finger would cover it, and a dashed line under all the names goes back to
 * where it came from.
 */
import L from 'leaflet';
import { draggableOf } from './hold-to-move';
import type { Pin2D } from './types';

/** The foot of what a finger carries is this far above the middle of the finger: a fingertip covers some 22 px around it. */
const ABOVE_FINGER_PX = 24;

/** Who lets go no further than this from where they began has trembled, or slipped as they pressed: a Pin drawn off its spot would be put down there by it. */
const TREMBLES_PX = 10;
/** Between a sign and its name over it. */
const NAME_AIR_PX = 2;
const LINE_PANE = 'atlasCarryLine';

/** In the hand of a finger: how far above its spot it is held, where the map ends for a finger, and how far up its name goes. */
interface Held { rise: number; foot: number; rising: number; nameUp: number }

const pointOf = (e: L.LeafletEvent): { clientX: number; clientY: number } | undefined => {
  const by = (e as unknown as { originalEvent?: MouseEvent | TouchEvent }).originalEvent;
  return by && 'touches' in by ? by.touches[0] : by;
};

export class Carry {
  private held = new Map<Pin2D, Held>();
  private line: HTMLElement | null = null;
  /** The Pin on its way that was drawn off its spot, and how far the hand is from where it began: carried back there, it is put back. */
  private way: { pin: Pin2D; far: number } | null = null;

  constructor(private map: L.Map, private roundUnder: (pin: Pin2D) => HTMLElement | undefined) {}

  /** Draws it where it belongs just now. `going`: on its way in somebody's hand, its marker is where it is seen. */
  draw(pin: Pin2D, going = false): void {
    const { x, y } = going ? { x: 0, y: 0 } : this.beside(pin);
    const name = pin.label?.getElement();
    for (const el of [pin.marker.getElement(), this.roundUnder(pin), name]) {
      if (!el) continue;
      const up = el === name ? this.held.get(pin)?.nameUp ?? 0 : 0;
      if (x || y || up) { el.style.setProperty('--aside-x', `${x}px`); el.style.setProperty('--aside-y', `${y - up}px`); }
      else { el.style.removeProperty('--aside-x'); el.style.removeProperty('--aside-y'); }
    }
  }

  /** A dashed line from the spot it would stand on to this point of the map, in the map's own pixels; null: none. */
  reach(from: { x: number; y: number } | null, to: { x: number; y: number } | null): void {
    if (!from || !to) { this.line?.remove(); this.line = null; return; }
    // Under every sign, name and whoever stands at a Pin, and over the areas.
    if (!this.map.getPane(LINE_PANE)) this.map.createPane(LINE_PANE).style.zIndex = '580';
    if (!this.line) {
      this.line = document.createElement('div');
      this.line.className = 'atlas-carry-line';
      this.line.setAttribute('aria-hidden', 'true');
      this.map.getPane(LINE_PANE)!.append(this.line);
    }
    const at = this.map.containerPointToLayerPoint([from.x, from.y]);
    this.line.style.width = `${Math.hypot(to.x - from.x, to.y - from.y)}px`;
    this.line.style.transform = `translate(${at.x}px, ${at.y}px) translateY(-50%) rotate(${Math.atan2(to.y - from.y, to.x - from.x)}rad)`;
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
    const sign = el.getBoundingClientRect(), name = pin.byName ? undefined : pin.label?.getElement()?.querySelector('.pin-label-text')?.getBoundingClientRect();
    const held: Held = {
      rise: Math.max(0, sign.bottom - fingerY + ABOVE_FINGER_PX), foot, rising: 0,
      nameUp: name?.width && name.bottom > sign.bottom ? name.bottom - sign.top + NAME_AIR_PX : 0,
    };
    held.rising = riseAt(held, fingerY);
    this.held.set(pin, held);
    this.draw(pin);
  }

  /** It sets out: from where it is seen. */
  setOut(pin: Pin2D): void {
    const drag = draggableOf(pin.marker.dragging);
    if (!drag) return;
    if (pin.step) drag._startPos = drag._startPos.add([pin.step.x, pin.step.y]);
    const held = this.held.get(pin), { x, y } = this.beside(pin);
    const way = this.way = { pin, far: x || y ? 0 : Infinity };
    if (way.far === 0) {
      const from = drag._startPoint;
      const going = (e: L.LeafletEvent): void => {
        const at = pointOf(e);
        if (at) way.far = Math.hypot(at.clientX - from.x, at.clientY - from.y);
        if (!held) return;
        if (at) held.rising = riseAt(held, at.clientY);
        drag._newPos = drag._newPos.subtract([0, held.rising]);
      };
      drag.on('predrag', going);
      for (const end of ['dragend', 'dragcut']) pin.marker.once(end, () => { drag.off('predrag', going); });
    }
    this.draw(pin, true);
  }

  /** It was drawn off its spot, and the hand hardly moved: nobody has carried it anywhere. */
  trembled(pin: Pin2D): boolean {
    if (this.way?.pin !== pin || this.way.far >= TREMBLES_PX) return false;
    // So it was a press, and the click that follows is one.
    const drag = draggableOf(pin.marker.dragging);
    if (drag) drag._moved = false;
    return true;
  }

  /** A finger has it, whether it has set out or not. */
  has(pin: Pin2D): boolean { return this.held.has(pin); }

  letGo(pin: Pin2D): void { this.held.delete(pin); }
}

/** All the way up; less near the map's foot, where a finger has no more room under it: the last of the map is reached too. */
function riseAt(held: Held, fingerY: number): number {
  return Math.min(held.rise, Math.max(0, held.foot - fingerY));
}
