/**
 * A Pin that is its name alone, with no sign (DESIGN_MAPS.md §3.15). The name is what the Pin's marker shows, so a press,
 * a right-click, a hold, a drag and the keyboard find it as they find a sign. Where the name doesn't show, a small round
 * dot stands on the spot in its place: a Pin is never nothing at all. Where either stands is worked out with every other
 * name's (`map-label-density.ts`).
 */
import L from 'leaflet';

/** What the dot takes up, its light edge with it; the style sheet draws it. */
export const DOT_PX = 13;

export class NamePin {
  readonly el = document.createElement('div');
  readonly icon: L.Icon;
  /** The name, always laid out, so that it can be measured while the dot stands for it. */
  readonly words = document.createElement('span');
  private readonly dot = document.createElement('span');
  private readonly line = document.createElement('span');
  /** How far the middle of it lies from the Pin's spot, in pixels. */
  off = { x: 0, y: 0 };
  /** The Pins of this map show their names; else this is a dot. */
  named = true;

  /** `zone`: the area the name lies in. */
  constructor(public zone: string, name: string, hint: string, color: string) {
    this.el.className = 'leaflet-marker-icon atlas-name-pin';
    this.words.className = 'pin-label-text';
    this.dot.className = 'atlas-name-pin-dot';
    this.dot.setAttribute('aria-hidden', 'true');
    this.line.className = 'atlas-name-pin-line';
    this.line.setAttribute('aria-hidden', 'true');
    this.el.append(this.line, this.words, this.dot);
    this.say(name, hint);
    this.paint(color);
    // The one element for good: a sync that draws every Pin anew takes neither the focus nor a hold from it.
    this.icon = Object.assign(new L.Icon({ iconUrl: '' }), { createIcon: () => this.el, createShadow: () => null as unknown as HTMLElement });
  }

  /** The name comes from a world's file: text, never markup. */
  say(name: string, hint: string): void {
    if (this.words.textContent !== name) this.words.textContent = name;
    this.el.setAttribute('aria-label', name.trim() || 'Pin');
    this.el.title = hint;
  }

  /** The dot's colour: the palette's own. */
  paint(color: string): void {
    this.el.style.setProperty('--dot', color);
  }

  /** The dot stands for it just now. */
  get isDot(): boolean { return this.el.classList.contains('is-dot'); }

  /** In somebody's hand: lifted by a finger, or on its way. Where it stands is the hand's then, and no pass moves it. */
  get held(): boolean { return this.el.classList.contains('is-carried') || this.el.classList.contains('is-lifted'); }

  /** What is seen of it: the letters, or the dot. */
  get seen(): HTMLElement { return this.isDot ? this.dot : this.words; }

  /** A point of the window on what is seen of it, not in the air round that. */
  isOn(x: number, y: number): boolean {
    const r = this.seen.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  /** A dashed line from the spot to its area, this far off, while it is carried: whose name it is. null: none. */
  reach(to: { x: number; y: number } | null): void {
    this.line.style.display = to ? 'block' : '';
    if (!to) return;
    this.line.style.width = `${Math.hypot(to.x, to.y)}px`;
    this.line.style.setProperty('--turn', `${Math.atan2(to.y, to.x)}rad`);
  }

  /** The name, its middle this far from the spot; null: the dot, on the spot. */
  stand(off: { x: number; y: number } | null): void {
    this.off = off ?? { x: 0, y: 0 };
    this.el.classList.toggle('is-dot', off === null);
    this.el.classList.toggle('is-apart', this.off.x !== 0 || this.off.y !== 0);
    this.el.style.setProperty('--dx', `${this.off.x}px`);
    this.el.style.setProperty('--dy', `${this.off.y}px`);
  }
}
