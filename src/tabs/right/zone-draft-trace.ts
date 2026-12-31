/**
 * Drawing by a stroke (Trace): while it is on, a press and drag on the map lays a line instead of moving the map,
 * and on release the stroke lands (`landingOf`, zone-stroke.ts). One finger draws, two move and zoom.
 *
 * With panning off, Leaflet's stylesheet leaves `touch-action` at pan-x pan-y, so the browser would take a finger's
 * drag and cancel the stroke: the container takes none while this is on, and gets its own back after.
 */
import L from 'leaflet';
import { DRAFT_COLOR } from './zone-draft-preview';
import { landingOf, secondFinger, STROKE_MIN_PX, type DrawMode, type Landing, type MapSize } from './zone-stroke';
import type { Point } from '../../visualization/leaflet-2d/ZoneGeometry';

export interface TraceHost {
  map: L.Map;
  layer: L.LayerGroup;
  size(): MapSize;
  mode(): DrawMode;
  /** A Keep is writing, or a placement has the next press: no stroke begins. */
  waits(): boolean;
  landed(l: Exclude<Landing, { fate: 'tap' }>): void;
}

export interface Trace {
  /** The click a browser fires after a stroke's release is the stroke, not a tap. */
  swallowsClick(): boolean;
  stop(): void;
}

/** What on the map keeps its own press: a control, a chip, a tapped point that can be dragged. */
const OWN_PRESS = '.leaflet-control, .leaflet-marker-icon, button, a, input, select, .atlas-map-placement-hint';
const CLICK_AFTER_MS = 400;

export function startTrace(host: TraceHost): Trace {
  const { map } = host;
  const el = map.getContainer();
  const touchAction = el.style.touchAction;
  let stroke: { points: Point[]; line: L.Polyline; id: number; from: number; scale: number; far: boolean } | null = null;
  let endedAt = -Infinity;
  let pinchOff = false;

  const scale = (): number => Math.pow(2, map.getZoom());
  const drop = (): void => {
    if (stroke) host.layer.removeLayer(stroke.line);
    stroke = null;
    if (pinchOff) map.touchZoom?.enable();
    pinchOff = false;
  };

  const down = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    if (stroke) {
      if (secondFinger(stroke.points, e.timeStamp - stroke.from, host.mode(), host.size(), stroke.scale) === 'pinch') { drop(); return; }
      // Ignored whole: the map doesn't zoom away under the first finger either.
      if (map.touchZoom?.enabled()) { map.touchZoom.disable(); pinchOff = true; }
      return;
    }
    if (!e.isPrimary || host.waits() || (e.target as HTMLElement | null)?.closest(OWN_PRESS)) return;
    // The stroke keeps the pointer even when it leaves the map mid-drag.
    try { el.setPointerCapture(e.pointerId); } catch { /* noop */ }
    const at = map.mouseEventToLatLng(e);
    stroke = {
      points: [{ x: at.lng, y: at.lat }], id: e.pointerId, from: e.timeStamp, scale: scale(), far: false,
      line: L.polyline([at], { color: DRAFT_COLOR, weight: 2, opacity: 0.9, interactive: false }).addTo(host.layer),
    };
  };
  const move = (e: PointerEvent): void => {
    if (!stroke || e.pointerId !== stroke.id) return;
    const at = map.mouseEventToLatLng(e);
    const last = stroke.points[stroke.points.length - 1];
    // About one sample per two screen pixels; the simplification decides what stays.
    if (Math.hypot(at.lng - last.x, at.lat - last.y) * scale() < 2) return;
    stroke.points.push({ x: at.lng, y: at.lat });
    stroke.line.addLatLng(at);
    const [first] = stroke.points;
    stroke.far ||= Math.hypot(at.lng - first.x, at.lat - first.y) * scale() >= STROKE_MIN_PX;
  };
  // A finger lifted while it moves is a fling to the browser, whatever touch-action says, and Chromium takes the next
  // tap for what stops that: the first press on Keep did nothing. Past a tap's own tremble, the stroke is ours alone.
  const ours = (e: TouchEvent): void => { if (stroke?.far && e.cancelable) e.preventDefault(); };
  // A stroke the browser cancels (a turned phone, a call coming in) lands as one let go: what is a shape stays.
  const end = (e: PointerEvent): void => {
    if (!stroke || e.pointerId !== stroke.id) return;
    // Read at the zoom it began at: the wheel may have gone deep under a mouse's stroke, and the few points it needs are
    // the ones of the map it was begun on.
    const { points, scale: begun } = stroke;
    drop();
    const landing = landingOf(points, host.mode(), host.size(), begun);
    if (landing.fate === 'tap') return;
    endedAt = performance.now();
    host.landed(landing);
  };

  const listeners: [string, (e: PointerEvent) => void][] = [['pointerdown', down], ['pointermove', move], ['pointerup', end], ['pointercancel', end]];
  for (const [type, fn] of listeners) el.addEventListener(type, fn as EventListener);
  el.addEventListener('touchmove', ours, { passive: false });
  map.dragging.disable();
  el.style.touchAction = 'none';

  return {
    swallowsClick: () => performance.now() - endedAt < CLICK_AFTER_MS,
    stop: () => {
      drop();
      for (const [type, fn] of listeners) el.removeEventListener(type, fn as EventListener);
      el.removeEventListener('touchmove', ours);
      el.style.touchAction = touchAction;
      try { map.dragging.enable(); } catch { /* the map is gone */ }
    },
  };
}
