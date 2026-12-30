/**
 * Where each Web tab label goes (#141). The map rule from #121, applied
 * to the graph: labels yield, nodes never vanish. Each label takes the first
 * clear side of its node (below, right, left, above) or waits for hover.
 * "Clear" means inside the frame, off every node and off every label already
 * placed. Labels are placed in priority order, so the subject and the
 * selection always speak first, then the most connected.
 *
 * Pure over boxes: the graph measures each label once and hands in sizes and
 * screen positions, so the rule is testable without a layout engine.
 */

export type GraphLabelSide =
  | 'below' | 'right' | 'left' | 'above'
  | 'below-right' | 'below-left' | 'above-right' | 'above-left';

/** In order of preference: the four sides, then the four corners. */
export const GRAPH_LABEL_SIDES: readonly GraphLabelSide[] = [
  'below', 'right', 'left', 'above', 'below-right', 'below-left', 'above-right', 'above-left',
];

export interface GraphLabelItem {
  id: string;
  /** Node centre, in frame pixels. */
  cx: number;
  cy: number;
  /** Node radius in pixels. */
  r: number;
  /** The label's own size in pixels. */
  w: number;
  h: number;
  /** Higher places first; ties keep input order. */
  priority: number;
  /**
   * The subject and the selection always speak: with no clear side the label
   * still prints below, and every later label keeps off it.
   */
  always?: boolean;
}

export interface Box { left: number; top: number; right: number; bottom: number }

/** Gap between a node's edge and its label: matches the CSS margins. */
export const LABEL_GAP = 2;
/** Air kept between two labels and between a label and a node. */
const PAD = 2;
/**
 * A corner label's near corner, in radii from the centre on each axis: 0.75
 * puts it just outside the rim (0.75 x sqrt 2 = 1.06). The CSS says 87.5%
 * (50% + 0.75 x 50%); change both together.
 */
const CORNER = 0.75;

export function labelBoxFor(item: GraphLabelItem, side: GraphLabelSide): Box {
  const { cx, cy, r, w, h } = item;
  switch (side) {
    case 'below': return { left: cx - w / 2, top: cy + r + LABEL_GAP, right: cx + w / 2, bottom: cy + r + LABEL_GAP + h };
    case 'above': return { left: cx - w / 2, top: cy - r - LABEL_GAP - h, right: cx + w / 2, bottom: cy - r - LABEL_GAP };
    case 'right': return { left: cx + r + LABEL_GAP * 2, top: cy - h / 2, right: cx + r + LABEL_GAP * 2 + w, bottom: cy + h / 2 };
    case 'left': return { left: cx - r - LABEL_GAP * 2 - w, top: cy - h / 2, right: cx - r - LABEL_GAP * 2, bottom: cy + h / 2 };
    // Corners: the label's near corner sits just past the circle's 45-degree point.
    case 'below-right': return { left: cx + r * CORNER, top: cy + r * CORNER, right: cx + r * CORNER + w, bottom: cy + r * CORNER + h };
    case 'below-left': return { left: cx - r * CORNER - w, top: cy + r * CORNER, right: cx - r * CORNER, bottom: cy + r * CORNER + h };
    case 'above-right': return { left: cx + r * CORNER, top: cy - r * CORNER - h, right: cx + r * CORNER + w, bottom: cy - r * CORNER };
    case 'above-left': return { left: cx - r * CORNER - w, top: cy - r * CORNER - h, right: cx - r * CORNER, bottom: cy - r * CORNER };
  }
}

function overlaps(a: Box, b: Box, pad: number): boolean {
  return a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;
}

/** A box against a circle: the nearest point of the box to the centre. */
function hitsCircle(b: Box, cx: number, cy: number, r: number): boolean {
  const nx = Math.min(Math.max(cx, b.left), b.right);
  const ny = Math.min(Math.max(cy, b.top), b.bottom);
  return (nx - cx) ** 2 + (ny - cy) ** 2 < (r + PAD) ** 2;
}

/**
 * The side each label takes, or null when no side is clear (the label then
 * shows only on hover). A label with no size (not laid out) is placed below.
 */
export function placeGraphLabels(
  items: readonly GraphLabelItem[],
  frame: { w: number; h: number },
): Map<string, GraphLabelSide | null> {
  const out = new Map<string, GraphLabelSide | null>();
  const order = items
    .map((it, i) => ({ it, i }))
    .sort((a, b) => (b.it.priority - a.it.priority) || (a.i - b.i));
  const placed: Box[] = [];
  for (const { it } of order) {
    if (it.w <= 0 || it.h <= 0) { out.set(it.id, 'below'); continue; }
    // Each side's cost: what it would cover. A clear side costs 0; the
    // first clear one wins. An `always` label with none takes the cheapest.
    let chosen: GraphLabelSide | null = null;
    let cheapest: { side: GraphLabelSide; cost: number } | null = null;
    for (const side of GRAPH_LABEL_SIDES) {
      const b = labelBoxFor(it, side);
      const outside = b.left < 0 || b.top < 0 || b.right > frame.w || b.bottom > frame.h;
      const cost = (outside ? 100 : 0)
        + placed.filter(p => overlaps(b, p, PAD)).length * 10
        + items.filter(n => n.id !== it.id && hitsCircle(b, n.cx, n.cy, n.r)).length;
      if (cost === 0) { chosen = side; break; }
      if (!cheapest || cost < cheapest.cost) cheapest = { side, cost };
    }
    if (!chosen && it.always && cheapest) chosen = cheapest.side;
    if (chosen) placed.push(labelBoxFor(it, chosen));
    out.set(it.id, chosen);
  }
  return out;
}

/**
 * Whether the label `id` drew at `side` lies on another node's disc. Only one that always speaks can (it had
 * no clear side); a press there is the disc's, so such a label takes none.
 */
export function labelCoversDisc(items: readonly GraphLabelItem[], id: string, side: GraphLabelSide): boolean {
  const it = items.find(n => n.id === id);
  if (!it || it.w <= 0 || it.h <= 0) return false;
  const b = labelBoxFor(it, side);
  return items.some(n => n.id !== id && hitsCircle(b, n.cx, n.cy, n.r));
}

/** The words on one line between two nodes, to be placed along it. */
export interface LineWordItem {
  id: string;
  /** The two ends' centres and radii, in frame pixels. */
  a: { x: number; y: number; r: number };
  b: { x: number; y: number; r: number };
  w: number;
  h: number;
  /** Asked for (an end is hovered, focused or pressed): it shows where it covers least when no place is clear. */
  always?: boolean;
}

/** An arrow head's side, in pixels; the CSS (`.atlas-context-graph-tie-head`) says the same. */
export const HEAD_SIZE = 9;

/**
 * Where a line's arrow head stands: its middle, just off the rim of the end it points at, further back along the
 * line where that end's name or another lies on it, and its angle. A crowded line keeps it at the rim.
 */
export function placeLineHead(from: LineWordItem['a'], to: LineWordItem['a'], names: readonly GraphLabelItem[], sides: ReadonlyMap<string, GraphLabelSide | null>): { x: number; y: number; angle: number } {
  const len = Math.hypot(from.x - to.x, from.y - to.y) || 1;
  const [ux, uy] = [(from.x - to.x) / len, (from.y - to.y) / len];
  const taken = nameBoxes(names, sides);
  const at = (d: number): { x: number; y: number; angle: number } => ({ x: to.x + ux * d, y: to.y + uy * d, angle: Math.atan2(-uy, -ux) });
  const rim = to.r + HEAD_SIZE / 2 + 2;
  for (let d = rim; d < len * 0.6; d += 2) {
    const p = at(d);
    if (!taken.some(b => overlaps(headBox(p), b, 1))) return p;
  }
  return at(rim);
}

export const headBox = (p: { x: number; y: number }): Box =>
  ({ left: p.x - HEAD_SIZE / 2, right: p.x + HEAD_SIZE / 2, top: p.y - HEAD_SIZE / 2, bottom: p.y + HEAD_SIZE / 2 });

const nameBoxes = (names: readonly GraphLabelItem[], sides: ReadonlyMap<string, GraphLabelSide | null>): Box[] =>
  names.flatMap(n => { const side = sides.get(n.id); return side && n.w > 0 && n.h > 0 ? [labelBoxFor(n, side)] : []; });

/** Where on its line, from rim to rim, a word may stand: the middle first. */
const ALONG = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8] as const;
/** Between a line and a word beside it. */
const BESIDE = 3;

/** Does a line from `a` to `b` pass through this box? Read along it, closer than any word is small. */
function lineMeets(b: Box, from: { x: number; y: number }, to: { x: number; y: number }): boolean {
  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 6));
  for (let i = 0; i <= steps; i++) {
    const [x, y] = [from.x + (to.x - from.x) * i / steps, from.y + (to.y - from.y) * i / steps];
    if (x > b.left && x < b.right && y > b.top && y < b.bottom) return true;
  }
  return false;
}

/**
 * The place each line's words take, by their centre, or null when none is clear (they then wait for an end to
 * be hovered, focused or pressed). On the line first; where they don't fit on it, beside it, off every other line,
 * so they are read as its own. They come after every name and give way to it, and no name moves for them.
 * `taken`: what else stands on the lines, the arrow heads. `lines`: every line drawn, these among them.
 */
export function placeLineWords(
  words: readonly LineWordItem[],
  names: readonly GraphLabelItem[],
  sides: ReadonlyMap<string, GraphLabelSide | null>,
  frame: { w: number; h: number },
  taken: readonly Box[] = [],
  lines: ReadonlyArray<{ a: { x: number; y: number }; b: { x: number; y: number } }> = [],
): Map<string, { x: number; y: number } | null> {
  const out = new Map<string, { x: number; y: number } | null>();
  const placed: Box[] = [...nameBoxes(names, sides), ...taken];
  for (const it of [...words].sort((x, y) => Number(!!y.always) - Number(!!x.always))) {
    const len = Math.hypot(it.b.x - it.a.x, it.b.y - it.a.y) || 1;
    const from = it.a.r / len;
    const span = 1 - from - it.b.r / len;
    let best: { at: { x: number; y: number }; box: Box; cost: number } | null = null;
    const [ux, uy] = [(it.b.x - it.a.x) / len, (it.b.y - it.a.y) / len];
    const others = lines.filter(l => !(l.a.x === it.a.x && l.a.y === it.a.y && l.b.x === it.b.x && l.b.y === it.b.y) && !(l.b.x === it.a.x && l.b.y === it.a.y && l.a.x === it.b.x && l.a.y === it.b.y));
    // Beside: touching the line, or past the two discs where it is too short for that.
    const off = Math.abs(uy) * it.w / 2 + Math.abs(ux) * it.h / 2 + BESIDE;
    const spots = [0, off, -off, off + Math.max(it.a.r, it.b.r), -off - Math.max(it.a.r, it.b.r)].flatMap(d => ALONG.map(t => [from + t * span, d] as const));
    for (const [k, d] of spots) {
      const at = { x: it.a.x + (it.b.x - it.a.x) * k - uy * d, y: it.a.y + (it.b.y - it.a.y) * k + ux * d };
      const box = { left: at.x - it.w / 2, right: at.x + it.w / 2, top: at.y - it.h / 2, bottom: at.y + it.h / 2 };
      const outside = box.left < 0 || box.top < 0 || box.right > frame.w || box.bottom > frame.h;
      const cost = it.w <= 0 || it.h <= 0 ? 0 : (outside ? 100 : 0)
        + placed.filter(q => overlaps(box, q, PAD)).length * 10
        + names.filter(n => hitsCircle(box, n.cx, n.cy, n.r)).length * 20
        + (d === 0 ? 0 : others.filter(l => lineMeets(box, l.a, l.b)).length * 5);
      if (!best || cost < best.cost) best = { at, box, cost };
      if (cost === 0) break;
    }
    const at = best && (best.cost === 0 || it.always) ? best.at : null;
    if (at) placed.push(best!.box);
    out.set(it.id, at);
  }
  return out;
}
