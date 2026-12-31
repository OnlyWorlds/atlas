/**
 * What lies over what on a map with woods on it (DESIGN_MAPS.md §3.12). A wood hides what is under it, so whatever
 * would vanish beneath one comes over it: the wood in a wood, a glade, a lake, a border that runs through it, every
 * line. Worked out from the shapes and never stored, so it is right again after any of them has changed.
 *
 * Pure: no DOM, no Leaflet.
 */
import { boxOf, boxesMeet, liesIn, pointInPolygon, polygonArea, type Point } from './ZoneGeometry';

export interface Laid {
  points: Point[];
  /** `sand` hides what is under it too, as an island of the sea does; an `area` lets it shine through. */
  as: 'wood' | 'sand' | 'area' | 'line';
}

export interface Woven<T> {
  /** Under all the woods, in the order they came. */
  under: T[];
  /** The woods in the open, then those that lie in one, and so on; with each what lies over it. */
  steps: Array<{ woods: T[]; over: T[] }>;
  lines: T[];
}

/** Sand smaller than this share of a wood is a glade in it; larger, it is the island the wood covers. */
const GLADE_MOST = 0.75;

export function weaveWoods<T>(all: readonly T[], laidOf: (it: T) => Laid): Woven<T> {
  const shapes = all.map(it => {
    const { points, as } = laidOf(it);
    return { it, points, as, box: boxOf(points), size: as === 'line' ? 0 : polygonArea(points) };
  });
  type Shape = typeof shapes[number];
  const holds = (outer: Shape, inner: Shape): boolean =>
    inner.size < outer.size && boxesMeet(inner.box, outer.box) && liesIn(inner.points, outer.points);
  const meet = (a: Shape, b: Shape): boolean => boxesMeet(a.box, b.box)
    && (a.points.some(p => pointInPolygon(p, b.points)) || b.points.some(p => pointInPolygon(p, a.points)));

  const woods = shapes.filter(s => s.as === 'wood').sort((a, b) => b.size - a.size);
  const stepOf = new Map<Shape, number>();
  // The larger first: whatever holds this one has its step already.
  for (const w of woods) stepOf.set(w, Math.max(-1, ...[...stepOf].filter(([o]) => holds(o, w)).map(([, step]) => step)) + 1);

  const over = (a: Shape, w: Shape): boolean => meet(a, w)
    && (a.as === 'sand' ? a.size < w.size * GLADE_MOST : a.size < w.size || !holds(a, w));
  const steps: Woven<T>['steps'] = Array.from({ length: Math.max(0, ...[...stepOf.values()].map(s => s + 1)) }, () => ({ woods: [], over: [] }));
  for (const w of woods) steps[stepOf.get(w)!].woods.push(w.it);
  const under: T[] = [];
  for (const a of shapes) {
    if (a.as === 'wood' || a.as === 'line') continue;
    const top = Math.max(-1, ...woods.filter(w => over(a, w)).map(w => stepOf.get(w)!));
    (top < 0 ? under : steps[top].over).push(a.it);
  }
  return { under, steps, lines: shapes.filter(s => s.as === 'line').map(s => s.it) };
}
