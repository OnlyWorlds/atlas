/**
 * What lies over what on a map with woods on it (DESIGN_MAPS.md §3.12). A wood hides what is under it, so whatever
 * would vanish beneath one comes over it: the wood in a wood, a glade, a lake, a border that runs through it, every
 * line. Worked out from the shapes and never stored, so it is right again after any of them has changed.
 *
 * Pure: no DOM, no Leaflet.
 */
import { areasMeet, liesIn, outlineOf, type Point } from './ZoneGeometry';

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

/** What was found of two outlines, kept with the first: only one that has moved, and so has a new list of points, is asked about again. */
type Asked = WeakMap<Point[], WeakMap<Point[], boolean>>;
const [heldIn, met]: [Asked, Asked] = [new WeakMap(), new WeakMap()];
function once(asked: Asked, a: Point[], b: Point[], ask: (a: Point[], b: Point[]) => boolean): boolean {
  let its = asked.get(a);
  if (!its) asked.set(a, its = new WeakMap());
  let so = its.get(b);
  if (so === undefined) its.set(b, so = ask(a, b));
  return so;
}

export function weaveWoods<T>(all: readonly T[], laidOf: (it: T) => Laid): Woven<T> {
  const shapes = all.map(it => {
    const { points, as } = laidOf(it);
    return { it, points, as, size: as === 'line' ? 0 : outlineOf(points).size };
  });
  type Shape = typeof shapes[number];
  const holds = (outer: Shape, inner: Shape): boolean => inner.size < outer.size && once(heldIn, inner.points, outer.points, liesIn);

  // By their steps, the innermost last: whatever holds this one is larger and has its step already, and the first of
  // the highest that holds it says its own.
  const woods: Shape[][] = [];
  for (const w of shapes.filter(s => s.as === 'wood').sort((a, b) => b.size - a.size)) {
    let step = woods.length;
    while (step > 0 && !woods[step - 1].some(o => holds(o, w))) step--;
    (woods[step] ??= []).push(w);
  }

  const over = (a: Shape, w: Shape): boolean => {
    if (a.as === 'sand' ? a.size >= w.size * GLADE_MOST : a.size >= w.size && holds(a, w)) return false;
    return once(met, a.points, w.points, areasMeet);
  };
  const steps: Woven<T>['steps'] = woods.map(of => ({ woods: of.map(w => w.it), over: [] }));
  const under: T[] = [];
  for (const a of shapes) {
    if (a.as === 'wood' || a.as === 'line') continue;
    let step = woods.length;
    while (step > 0 && !woods[step - 1].some(w => over(a, w))) step--;
    (step === 0 ? under : steps[step - 1].over).push(a.it);
  }
  return { under, steps, lines: shapes.filter(s => s.as === 'line').map(s => s.it) };
}
