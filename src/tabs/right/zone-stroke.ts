/**
 * What a stroke over the map becomes: a tap, nothing at all, or points of the shape being drawn. Pure, so each rule
 * has its test.
 *
 *   - A press that moves less than `STROKE_MIN_PX` is a tap: it places one point.
 *   - A stroke that keeps too few points for its shape leaves nothing, not even a stump of two.
 *   - A stroke that left the map is cut at its edge, and says so (`cut`).
 *   - A second finger early in a stroke, or before the stroke is a shape, was two fingers moving the map: the stroke
 *     goes. Later it changes nothing: a hand resting on the glass takes no drawn coast away.
 */
import { simplifyStroke, type Point } from '../../visualization/leaflet-2d/ZoneGeometry';

export type DrawMode = 'polygon' | 'line';
export interface MapSize { width: number; height: number }

/** A point of the shape being drawn. `step` counts the presses: what one press laid, Undo takes together. */
export interface DraftPoint extends Point {
  step: number;
  /** Laid by a stroke: drawn as the outline alone. A tapped one has its number and can be dragged. */
  traced?: true;
}

/** How many points make a shape. */
export const LEAST: Record<DrawMode, number> = { polygon: 3, line: 2 };
export const isShape = (mode: DrawMode, points: { length: number }): boolean => points.length >= LEAST[mode];

/** Screen pixels a stroke may stray from the points kept for it: at three, somebody's ragged coast came back smooth. */
const TOLERANCE_PX = 2;
/** The even steps a stroke is read in, in screen pixels: about what a slow finger leaves. */
const STEP_PX = 2;
/** About this many points at most from one stroke, more where every one is a turn: each is a Marker file (a careful trace round a coast would keep 165). */
const MAX_POINTS = 90;
/** A press that moves less than this many screen pixels is a tap, not a stroke. */
export const STROKE_MIN_PX = 8;
/** A second finger this soon after the first belongs to a pinch. */
export const PINCH_MS = 250;
/** As far beyond the edge as still counts as on it: a hundredth of the side, as for a Pin (`map-edge.ts`). */
const NEAR = 0.01;

const clamp = (n: number, max: number): number => Math.min(Math.max(n, 0), max);
const onMap = (p: Point, s: MapSize): boolean => p.x >= 0 && p.y >= 0 && p.x <= s.width && p.y <= s.height;
const wellBeyond = (p: Point, s: MapSize): boolean =>
  p.x < -s.width * NEAR || p.y < -s.height * NEAR || p.x > s.width * (1 + NEAR) || p.y > s.height * (1 + NEAR);

export type Landing =
  | { fate: 'tap' }
  /** `outside`: none of it lay on the map. */
  | { fate: 'nothing'; outside: boolean }
  | { fate: 'shape'; points: Point[]; cut: boolean };

/** Neighbours in the same spot are one point; so are the two ends of an area. */
function withoutTwins(points: Point[], mode: DrawMode): Point[] {
  const out = points.filter((p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
  const [a, b] = [out[0], out[out.length - 1]];
  if (mode === 'polygon' && out.length > 1 && a.x === b.x && a.y === b.y) out.pop();
  return out;
}

/**
 * The stroke in even steps. What takes the hand's tremble out is an average over five samples (`simplifyStroke`), and
 * a quick finger leaves one only every ten pixels: the average then ran over a whole bay, and cut its headlands off.
 */
function evenly(points: Point[], step: number): Point[] {
  const out = points.slice(0, 1);
  for (const [i, to] of points.slice(1).entries()) {
    const from = points[i];
    const n = Math.max(1, Math.round(Math.hypot(to.x - from.x, to.y - from.y) / step));
    for (let k = 1; k <= n; k++) out.push({ x: from.x + ((to.x - from.x) * k) / n, y: from.y + ((to.y - from.y) * k) / n });
  }
  return out;
}

/** The stroke as it lands. `scale`: screen pixels to one of the map's units. */
export function landingOf(stroke: readonly Point[], mode: DrawMode, size: MapSize, scale: number): Landing {
  const [first] = stroke;
  if (!first || Math.max(...stroke.map(p => Math.hypot(p.x - first.x, p.y - first.y))) * scale < STROKE_MIN_PX) return { fate: 'tap' };
  const from = stroke.findIndex(p => onMap(p, size));
  if (from < 0) return { fate: 'nothing', outside: true };
  const cut = stroke.some(p => wellBeyond(p, size));
  let samples: readonly Point[] = stroke;
  if (mode === 'line') {
    // A river that runs off the map ends at the edge; it doesn't run on along it.
    let to = stroke.length - 1;
    while (!onMap(stroke[to], size)) to--;
    samples = stroke.slice(Math.max(0, from - 1), to + 2);
  }
  // Cut before it is thinned out: a stretch along the edge is then one straight side, not twenty points on it.
  const held = evenly(withoutTwins(samples.map(p => ({ x: clamp(p.x, size.width), y: clamp(p.y, size.height) })), 'line'), STEP_PX / scale);
  let tolerance = TOLERANCE_PX / scale;
  let kept = simplifyStroke(held, tolerance);
  for (let i = 0; kept.length > MAX_POINTS && i < 12; i++) {
    tolerance *= 1.25;
    kept = simplifyStroke(held, tolerance);
  }
  const points = withoutTwins(kept.map(p => ({ x: Math.round(p.x), y: Math.round(p.y) })), mode);
  return isShape(mode, points) ? { fate: 'shape', points, cut } : { fate: 'nothing', outside: false };
}

/** A second finger came down `heldMs` into the stroke: does the stroke go, or go on? */
export function secondFinger(stroke: readonly Point[], heldMs: number, mode: DrawMode, size: MapSize, scale: number): 'pinch' | 'ignored' {
  return heldMs >= PINCH_MS && landingOf(stroke, mode, size, scale).fate === 'shape' ? 'ignored' : 'pinch';
}

/** The next press's number. */
export const nextStep = (points: readonly DraftPoint[]): number => points.reduce((n, p) => Math.max(n, p.step), 0) + 1;

/** The shape with a landed stroke. A stray tap or two before it were no shape, so they are no corner of it either. */
export function withStroke(points: readonly DraftPoint[], landed: readonly Point[], mode: DrawMode): DraftPoint[] {
  const step = nextStep(points);
  const before = isShape(mode, points) ? points : [];
  const last = before[before.length - 1];
  const laid = last && last.x === landed[0].x && last.y === landed[0].y ? landed.slice(1) : landed;
  return [...before, ...laid.map(p => ({ x: p.x, y: p.y, step, traced: true as const }))];
}

/** Undo: the last stroke whole, or the last tapped point, wherever in the outline it went. */
export function withoutLastStep(points: readonly DraftPoint[]): DraftPoint[] {
  const last = nextStep(points) - 1;
  return points.filter(p => p.step !== last);
}
