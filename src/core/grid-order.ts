/**
 * In what order the squares of Home's grid stand where nothing else says it (Atlas 1.175.0), pure.
 *
 * A square stands by when its element arrived. A world brought in from notes often says no time for any of them, and
 * then the order was their ids', which means nothing: each line ran past two or three squares that had no part in it.
 * Those, and only those, stand by their ties: two change places as long as the lines get shorter in sum. What has an
 * arrival of its own keeps its place, and so does whoever is made afterwards, last.
 *
 * The same world at the same width gives the same order: the tries are counted, and no chance is in them.
 */
import { arrivalInstantOf, gridOf, STRAND_COLS, type Grid, type GridEdge, type GridNode, type GridPins } from './home-grid';
import { pairKey } from './plain-tie';

/** A step down is a little longer than one to the side, by the grid's own rows. */
const DOWN = 1.3;
/** From how many beginnings the shortest is looked for. */
const STARTS = 8;
const MOST_PASSES = 40;

/** The lines' lengths in a grid as it is drawn. */
export function lineSum(grid: Grid, edges: readonly GridEdge[]): number {
  const at = new Map(grid.cells.map(c => [c.id, c] as const));
  const seen = new Set<string>();
  let sum = 0;
  for (const e of edges) {
    const [a, b] = [at.get(e.source), at.get(e.target)];
    if (!a || !b || seen.has(pairKey(e.source, e.target))) continue;
    seen.add(pairKey(e.source, e.target));
    sum += Math.hypot(a.pos - b.pos, (a.line - b.line) * DOWN + (a.line === b.line ? a.row - b.row : 0));
  }
  return sum;
}

/** The ids that say no arrival, in the order their ties ask for; none where that would make no line shorter. */
export function looseOrder(nodes: readonly GridNode[], edges: readonly GridEdge[], perLine: number, pins?: GridPins | null): string[] {
  const first = gridOf(nodes, edges, perLine, pins);
  const silent = new Set(nodes.filter(n => arrivalInstantOf(n) === null).map(n => n.id));
  const topsFirst = first.cells.filter(c => !c.slot && c.depth === 0 && silent.has(c.id)).map(c => c.id);
  // Whoever stands under another leaves no gap among them: the places tried are the places there will be.
  const rankOf = (ids: readonly string[]): Map<string, number> => new Map(ids.map((id, i) => [id, i] as const));
  const grid = gridOf(nodes, edges, perLine, pins, rankOf(topsFirst));
  const found = orderIn(grid, edges, silent);
  return found.length > 0 && lineSum(gridOf(nodes, edges, perLine, pins, rankOf(found)), edges) < lineSum(first, edges) - 1e-9 ? found : [];
}

function orderIn(grid: Grid, edges: readonly GridEdge[], silent: ReadonlySet<string>): string[] {
  const cells = new Map(grid.cells.map(c => [c.id, c] as const));
  const per = grid.perLine;
  const tops = grid.cells.filter(c => !c.slot && c.depth === 0);
  const free = tops.map(c => silent.has(c.id));
  const alike = (i: number, j: number): boolean => free[i] && free[j];
  if (!free.includes(true)) return [];

  // A held square is where its stack is.
  const top = new Map<string, number>();
  const at = new Map(tops.map((c, i) => [c.id, i] as const));
  for (const c of grid.cells) {
    let up = c;
    while (up.holder !== null && cells.has(up.holder)) up = cells.get(up.holder)!;
    const i = at.get(up.id);
    if (i !== undefined) top.set(c.id, i);
  }
  const spot = tops.map(c => ({ x: c.col % per, y: Math.floor(c.col / per) * DOWN }));
  const fixed: { x: number; y: number }[] = [];
  const near: number[][] = tops.map(() => []);
  const seen = new Set<string>();
  for (const e of edges) {
    if (seen.has(pairKey(e.source, e.target)) || !cells.has(e.source) || !cells.has(e.target)) continue;
    seen.add(pairKey(e.source, e.target));
    const [a, b] = [top.get(e.source), top.get(e.target)];
    if (a !== undefined && b !== undefined) { if (a !== b) { near[a].push(b); near[b].push(a); } continue; }
    // One end stands in the strand's block: a place that doesn't move, kept behind the tops' own numbers.
    const [mine, pin] = a !== undefined ? [a, cells.get(e.target)!] : b !== undefined ? [b, cells.get(e.source)!] : [undefined, null];
    if (mine === undefined || !pin) continue;
    near[mine].push(-1 - fixed.length);
    fixed.push({ x: Math.min(pin.pos, STRAND_COLS - 1), y: pin.row * DOWN });
  }

  // `seat[i]`: the spot the i-th top stands on.
  const length = (i: number, s: number, seat: readonly number[], other: number, otherSeat: number): number => {
    let sum = 0;
    for (const n of near[i]) {
      const p = n < 0 ? fixed[-1 - n] : spot[n === other ? otherSeat : seat[n]];
      // A long line costs more than its length: it passes what it has no part in.
      sum += Math.hypot(p.x - spot[s].x, p.y - spot[s].y) ** 1.5;
    }
    return sum;
  };
  const whole = (seat: readonly number[]): number => seat.reduce((sum, s, i) => sum + length(i, s, seat, -1, -1), 0);
  let best: number[] = tops.map((_, i) => i);
  let bestSum = whole(best);
  let dice = 1;
  const roll = (n: number): number => { dice = (Math.imul(dice, 1103515245) + 12345) & 0x7fffffff; return (dice >>> 8) % n; };
  for (let start = 0; start < STARTS; start++) {
    const seat = tops.map((_, i) => i);
    if (start > 0) for (let i = seat.length - 1; i > 0; i--) {
      const j = roll(i + 1);
      if (alike(i, j)) [seat[i], seat[j]] = [seat[j], seat[i]];
    }
    for (let pass = 0, moved = true; moved && pass < MOST_PASSES; pass++) {
      moved = false;
      for (let i = 0; i < seat.length; i++) for (let j = i + 1; free[i] && j < seat.length; j++) {
        if (!alike(i, j)) continue;
        const now = length(i, seat[i], seat, -1, -1) + length(j, seat[j], seat, -1, -1);
        const then = length(i, seat[j], seat, j, seat[i]) + length(j, seat[i], seat, i, seat[j]);
        if (then < now - 1e-9) { [seat[i], seat[j]] = [seat[j], seat[i]]; moved = true; }
      }
    }
    const sum = whole(seat);
    if (sum < bestSum - 1e-9) { best = seat; bestSum = sum; }
  }
  const order: string[] = [];
  best.forEach((s, i) => { order[s] = tops[i].id; });
  return order.filter((_, s) => free[s]);
}
