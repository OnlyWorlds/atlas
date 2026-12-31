/**
 * While somebody types the name of a shape, a phone's keyboard takes half the screen: the map then fits the shape into
 * what is left of it, and goes back to its own view when the keyboard goes.
 *
 * Two kinds of browser: one makes the page shorter (`interactive-widget=resizes-content`, Android's), the other lays
 * the keyboard over it (Safari on iOS); `visualViewport` tells both. The keyboard is read from a height that drops by
 * more than a browser's own bars take while the field has the caret; a turned phone is no keyboard.
 */
import type L from 'leaflet';
import { lastWasFinger } from '../../core/last-pointer';
import { withoutSnap } from './map-exact-view';

/** Bars come and go by less than this; no phone's keyboard is as low. */
const KEYBOARD_PX = 120;
/** Air between the shape and what surrounds it. */
const AIR_PX = 14;
/** The field is gone and no word came that the keyboard is: the view goes back all the same. */
const GIVE_UP_MS = 700;

export interface KeyboardFit {
  /** The field is going. The view still goes back once the keyboard has. */
  stop(): void;
}

export function fitAboveKeyboard(map: L.Map, field: HTMLElement, bar: HTMLElement, bounds: () => L.LatLngBounds | null): KeyboardFit {
  const vv = window.visualViewport;
  const height = (): number => vv?.height ?? window.innerHeight;
  let tall = { w: window.innerWidth, h: height() };
  // The view to give back: read when the field takes the caret, before the page gets shorter. The map answers to that
  // by itself, a frame later or sooner, and moves by a pixel.
  const viewNow = (): { center: L.LatLng; zoom: number } => ({ center: map.getCenter(), zoom: map.getZoom() });
  let rest = viewNow();
  let open: { h: number; center: L.LatLng; zoom: number; maxBounds: L.LatLngBoundsExpression | undefined } | null = null;
  let stopped = false;
  let giveUp: ReturnType<typeof setTimeout> | null = null;

  const fit = (): void => {
    if (!open || stopped) return;
    const shape = bounds();
    map.invalidateSize({ animate: false, pan: false });
    if (!shape) return;
    const c = map.getContainer().getBoundingClientRect();
    const top = Math.max(c.top, vv?.offsetTop ?? 0, bar.getBoundingClientRect().bottom);
    const bottom = Math.min(c.bottom, (vv?.offsetTop ?? 0) + height());
    if (bottom - top < 4 * AIR_PX) return;
    const maxZoom = open.zoom;
    withoutSnap(map, () => map.fitBounds(shape, {
      paddingTopLeft: [AIR_PX, top - c.top + AIR_PX], paddingBottomRight: [AIR_PX, c.bottom - bottom + AIR_PX], maxZoom, animate: false,
    }));
  };
  const back = (): void => {
    const was = open;
    open = null;
    if (was) {
      try {
        map.invalidateSize({ animate: false, pan: false });
        withoutSnap(map, () => map.setView(was.center, was.zoom, { animate: false }));
        if (was.maxBounds) map.setMaxBounds(was.maxBounds);
      } catch { /* the map went meanwhile */ }
    }
    if (stopped) off();
  };
  const look = (): void => {
    const now = { w: window.innerWidth, h: height() };
    if (!open) {
      if (now.w !== tall.w || now.h > tall.h) { tall = now; rest = viewNow(); }
      // Under a mouse a page that gets shorter is a window somebody made smaller.
      else if (lastWasFinger() && document.activeElement === field && tall.h - now.h > KEYBOARD_PX) {
        open = { h: now.h, ...rest, maxBounds: map.options.maxBounds };
        // The map's own bounds would hold a shape at its edge behind the keyboard.
        map.setMaxBounds(undefined as never);
        fit();
      }
      return;
    }
    if (now.w === tall.w && now.h - open.h > KEYBOARD_PX) { tall = now; back(); return; }
    tall = { w: now.w, h: Math.max(now.h, now.w === tall.w ? tall.h : 0) };
    open.h = now.h;
    fit();
  };
  const focused = (): void => { if (!open) rest = viewNow(); look(); };
  function off(): void {
    if (giveUp !== null) clearTimeout(giveUp);
    vv?.removeEventListener('resize', look);
    window.removeEventListener('resize', look);
    field.removeEventListener('focus', focused);
  }
  vv?.addEventListener('resize', look);
  window.addEventListener('resize', look);
  field.addEventListener('focus', focused);

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (open) giveUp = setTimeout(back, GIVE_UP_MS); else off();
    },
  };
}
