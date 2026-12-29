/**
 * Where a plain tie's words stand on Home's grid while one of its two is asked (pressed, hovered or focused):
 * on their own line, the middle first, clear of the other words shown, of names and squares, and of any other
 * line drawn there, since two lines run close where they share a lane and a word on both would be anybody's.
 * With them the arrow head of a word that goes one way, its tip on the edge of the square it points at, clear of names.
 * Measured as drawn; where a path can't be measured, between the two squares, as `drawGrid` set them.
 */

interface Box { left: number; top: number; right: number; bottom: number }

/** Along the line, from the middle outward. */
const ALONG = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.12, 0.88] as const;
/** How closely another line is read, in pixels along it. */
const STEP = 6;

/** An arrow head's side, in pixels; the CSS (`.atlas-home-grid-tie-head`) says the same. */
const HEAD = 9;
/** How far a word may reach over the grid's own edge, into Home's margin. */
const MARGIN = 22;
/** How far its tip reaches over a square's edge. */
const TIP = 3;

const meets = (a: Box, b: Box): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const endsOf = (el: Element, attr: string): string[] => (el.getAttribute(attr) ?? '').split(' ');

/** `shown`: the words asked for, and their lines' heads (`data-tie-to`). */
export function placeTieWords(host: HTMLElement, shown: readonly HTMLElement[]): void {
  const paths = [...host.querySelectorAll<SVGPathElement>('path[data-ends]')];
  if (shown.length === 0 || paths.length === 0 || typeof paths[0].getTotalLength !== 'function') return;
  const origin = host.getBoundingClientRect();
  const boxOf = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return { left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top };
  };
  const names = [...host.querySelectorAll('.atlas-home-grid-name')].map(boxOf);
  // A word may lie over a square's edge, never over what is drawn in it.
  const icons = [...host.querySelectorAll('.atlas-home-grid-square .material-symbols-outlined')].map(boxOf);
  const lines = paths.map(p => {
    const length = p.getTotalLength();
    const points = Array.from({ length: Math.ceil(length / STEP) + 1 }, (_, i) => p.getPointAtLength(Math.min(length, i * STEP)));
    return { p, length, points };
  });
  const placed: Box[] = [];
  // A head's tip rests on the square's edge: a line that comes down from a lane has 8 px to it, less than a head.
  const squares = [...host.querySelectorAll('.atlas-home-grid-square')].map(boxOf)
    .map(b => ({ left: b.left + TIP, top: b.top + TIP, right: b.right - TIP, bottom: b.bottom - TIP }));
  for (const head of shown.filter(el => el.dataset.tieTo)) {
    const ends = endsOf(head, 'data-tie-ends');
    const line = lines.find(l => ends.every(id => endsOf(l.p, 'data-ends').includes(id)));
    const square = [...host.querySelectorAll('[data-grid-id]')].find(c => c.getAttribute('data-grid-id') === head.dataset.tieTo)?.querySelector('.atlas-home-grid-square');
    if (!line || !square) { head.hidden = true; continue; }
    const s = boxOf(square);
    const far = (d: number): number => { const q = line.p.getPointAtLength(d); return Math.hypot(q.x - (s.left + s.right) / 2, q.y - (s.top + s.bottom) / 2); };
    // A line may be drawn from either end: `from` runs back from the end at the square.
    const last = far(line.length) <= far(0);
    const from = (d: number): { x: number; y: number } => line.p.getPointAtLength(last ? line.length - d : d);
    const boxAt = (d: number): Box => { const q = from(d); return { left: q.x - HEAD / 2, right: q.x + HEAD / 2, top: q.y - HEAD / 2, bottom: q.y + HEAD / 2 }; };
    let d = 0;
    while (d < line.length * 0.6 && [...squares, ...names].some(b => meets(b, boxAt(d)))) d += 1;
    const p = from(d);
    const back = from(Math.min(line.length, d + 4));
    head.style.left = `${p.x}px`;
    head.style.top = `${p.y}px`;
    head.style.rotate = `${Math.atan2(p.y - back.y, p.x - back.x)}rad`;
    placed.push(boxAt(d));
  }
  for (const word of shown.filter(el => !el.dataset.tieTo)) {
    const ends = endsOf(word, 'data-tie-ends');
    const line = lines.find(l => ends.every(id => endsOf(l.p, 'data-ends').includes(id)));
    if (!line) continue;
    const others = lines.filter(l => l !== line);
    const w = word.offsetWidth;
    const h = word.offsetHeight;
    let best: { x: number; y: number; box: Box; cost: number } | null = null;
    for (const t of ALONG) {
      const { x, y } = line.p.getPointAtLength(line.length * t);
      const box = { left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 };
      const cost = (box.left < -MARGIN || box.right > origin.width + MARGIN ? 50 : 0)
        + 100 * placed.filter(b => meets(b, box)).length
        + 10 * [...names, ...icons].filter(b => meets(b, box)).length
        + 4 * others.filter(l => l.points.some(q => q.x > box.left && q.x < box.right && q.y > box.top && q.y < box.bottom)).length;
      if (!best || cost < best.cost) best = { x, y, box, cost };
      if (cost === 0) break;
    }
    placed.push(best!.box);
    word.style.left = `${best!.x}px`;
    word.style.top = `${best!.y}px`;
  }
}
