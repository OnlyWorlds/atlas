/**
 * Where a plain tie's words stand on Home's grid (pure: boxes and lines in the grid's own pixels, no DOM). The
 * drawing is `middle/home-grid-ties.ts`; which words are asked for is `middle/home-grid-acts.ts`.
 *
 *   At rest a word stands only where it has a clear spot on its own line: clear of every name, every whole square,
 *   the + square, other words, arrow heads and other lines, and inside the margins. The rest wait for a press.
 *   In a small world (`SMALL_GRID`) every word stands at rest, as in the Web. The Web makes a line longer for that;
 *   the grid can't, so the word takes the spot that covers least: never a name, what a square shows, or another
 *   word, but a square's edge or another line where it must. Has it none, it is wrapped narrower, then cut shorter,
 *   before it is left out (`restWords`).
 *
 *   A word asked for by a press, the pointer or the focus always stands, whole: as in a small world where it can,
 *   else where it covers least (`askedSpot`).
 */

export interface Box { left: number; top: number; right: number; bottom: number }
export interface Pt { x: number; y: number }
export interface Size {
  w: number;
  h: number;
  /** Each of its lines of text, from its middle: a word on two lines leaves the corners beside the short one free. Absent: the whole of it. */
  rows?: readonly Box[];
}

export interface GridLine {
  /** The two squares it joins. */
  ends: readonly string[];
  length: number;
  at(d: number): Pt;
  /** Read along it, `STEP` apart. */
  points: readonly Pt[];
}

export interface GridScene {
  width: number;
  height: number;
  /** Free over the grid's own top. */
  above: number;
  lines: readonly GridLine[];
  /** Names as drawn, the word under the + included. */
  names: readonly Box[];
  /** What is drawn in a square: its icon, the +'s badge. */
  icons: readonly Box[];
  /** Whole squares, the + included; and each element's own, by id. */
  squares: readonly Box[];
  squareOf: ReadonlyMap<string, Box>;
}

export interface Head extends Pt { angle: number; box: Box }
/** Where a word stands, and what it covers there. */
export interface Spot extends Pt { boxes: readonly Box[] }

/** At most this many elements, and every word stands at rest (the Web's own number). */
export const SMALL_GRID = 8;
/** How closely a line is read, in pixels along it. */
export const STEP = 6;
/** An arrow head's side; the CSS (`.atlas-home-grid-tie-head`) says the same. */
const HEAD = 9;
/** How far a word may reach over the grid's own edge, into Home's margin: to the sides, and under it. */
const SIDE = 22;
const UNDER = 6;
/** A row of text is this much shorter than its box, over it and under it: that much of a square or a head beside it isn't covered. */
const LEAD = 3;
/** How far a head's tip reaches over a square's edge. */
const TIP = 3;
/** Along a line, from the middle outward, for a word that is asked for. */
const ALONG = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.12, 0.88] as const;

export const meets = (a: Box, b: Box): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const around = ({ x, y }: Pt, { w, h }: Size): Box => ({ left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 });
const rowsAt = (p: Pt, size: Size): Box[] => (size.rows ?? [around({ x: 0, y: 0 }, size)]).map(r => ({ left: r.left + p.x, right: r.right + p.x, top: r.top + p.y, bottom: r.bottom + p.y }));
const inkOf = (b: Box): Box => ({ ...b, top: b.top + LEAD, bottom: b.bottom - LEAD });
const inside = (p: Pt, b: Box): boolean => p.x > b.left && p.x < b.right && p.y > b.top && p.y < b.bottom;
const joins = (l: GridLine, ends: readonly string[]): boolean => ends.every(id => l.ends.includes(id));
/** The lines that are none of these two's own. */
const othersOf = (scene: GridScene, ends: readonly string[]): GridLine[] => scene.lines.filter(l => !joins(l, ends));

/**
 * The head of a line at the square it points at, its tip on the square's edge: a line that comes down from a lane
 * has 8 px to it, less than a head. Null where the line or the square isn't drawn.
 */
export function headSpot(scene: GridScene, line: GridLine | undefined, to: string): Head | null {
  const s = scene.squareOf.get(to);
  if (!line || !s) return null;
  const solid = [...scene.squares.map(b => ({ left: b.left + TIP, top: b.top + TIP, right: b.right - TIP, bottom: b.bottom - TIP })), ...scene.names];
  const far = (d: number): number => { const q = line.at(d); return Math.hypot(q.x - (s.left + s.right) / 2, q.y - (s.top + s.bottom) / 2); };
  // A line may be drawn from either end: `from` runs back from the end at the square.
  const last = far(line.length) <= far(0);
  const from = (d: number): Pt => line.at(last ? line.length - d : d);
  const boxAt = (d: number): Box => around(from(d), { w: HEAD, h: HEAD });
  let d = 0;
  while (d < line.length * 0.6 && solid.some(b => meets(b, boxAt(d)))) d += 1;
  const p = from(d);
  const back = from(Math.min(line.length, d + 4));
  return { x: p.x, y: p.y, angle: Math.atan2(p.y - back.y, p.x - back.x), box: boxAt(d) };
}

/** Where a word that is asked for stands: always somewhere, the first of the spots that cover least. `taken`: words and heads that stand already. */
export function askedSpot(scene: GridScene, line: GridLine, size: Size, taken: readonly Box[]): Spot {
  const others = othersOf(scene, line.ends);
  let best: Spot & { cost: number } | null = null;
  for (const t of ALONG) {
    const p = line.at(line.length * t);
    const box = around(p, size);
    const cost = (box.left < -SIDE || box.right > scene.width + SIDE ? 50 : 0)
      + 100 * taken.filter(b => meets(b, box)).length
      + 10 * [...scene.names, ...scene.icons].filter(b => meets(b, box)).length
      + 4 * others.filter(l => l.points.some(q => inside(q, box))).length;
    if (!best || cost < best.cost) best = { ...p, boxes: [box], cost };
    if (cost === 0) break;
  }
  return best!;
}

/** How far from its middle the line runs under a word, by the word's half: 0 along a straight run, up to 1 over a corner, where the word would look put beside it. */
function besideLine(line: GridLine, p: Pt, size: Size): number {
  // A little around it too: a corner right over a word is as good as under it.
  const all = around(p, { w: size.w + 16, h: size.h + 16 });
  const under = line.points.filter(q => inside(q, all));
  if (under.length === 0) return 0;
  const [x, y] = [under.reduce((n, q) => n + q.x, 0) / under.length, under.reduce((n, q) => n + q.y, 0) / under.length];
  return Math.min(1, Math.hypot(x - p.x, y - p.y) / (Math.max(size.w, size.h) / 2));
}

/**
 * Where a word stands at rest on one of its own lines, near the middle and along a straight run of it; null where it
 * may not. Its own head is never under its letters. `small`: with no clear spot it may lie over a square's edge and
 * another line, and takes the spot with least of them.
 */
export function restSpot(scene: GridScene, line: GridLine, size: Size, taken: readonly Box[], head: Box | null, small: boolean): Spot | null {
  const others = othersOf(scene, line.ends);
  const never = [...scene.names, ...scene.icons, ...taken];
  // Its corners are cut away: only the middle of a head's box is drawn.
  const tip = head && { left: head.left + 1, right: head.right - 1, top: head.top + 2, bottom: head.bottom - 2 };
  const fits = (b: Box): boolean => b.left >= -SIDE && b.right <= scene.width + SIDE && b.top >= -scene.above && b.bottom <= scene.height + UNDER
    && !never.some(n => meets(n, b)) && !(tip && meets(tip, inkOf(b)));
  let best: Spot & { cost: number } | null = null;
  const half = line.length / 2;
  for (let off = 0; off <= half; off += STEP / 2) {
    for (const d of off === 0 ? [half] : [half - off, half + off]) {
      const p = line.at(d);
      const boxes = rowsAt(p, size);
      if (!boxes.every(fits)) continue;
      const over = boxes.flatMap(b => scene.squares.filter(s => meets(s, inkOf(b))).map(s => Math.min(b.right, s.right) - Math.max(b.left, s.left)));
      const crossed = others.filter(l => l.points.some(q => boxes.some(b => inside(q, b)))).length;
      const clear = over.length === 0 && crossed === 0;
      if (!clear && !small) continue;
      // How deep it lies in a square counts too, so it stands between two rather than on one. Where it stands along
      // the line costs 3 at the most, less than one square or line: a clear spot is always taken first.
      const cost = over.reduce((n, depth) => n + 4 + depth / 4, 0) + 5 * crossed + off / Math.max(1, half) + 2 * besideLine(line, p, size);
      if (!best || cost < best.cost) best = { ...p, boxes, cost };
    }
  }
  return best && { x: best.x, y: best.y, boxes: best.boxes };
}

/** One tie's words, to be placed at rest. */
export interface RestItem {
  id: string;
  ends: readonly string[];
  /** Whom its head stands by; null for none. */
  to: string | null;
  /** Its sizes, the whole word first, then as it is made smaller: read one by one, since each is measured. */
  sizes(): Iterable<Size>;
}

export interface Rest { spot: Spot; head: Head | null; /** Which of its sizes stands. */ size: number }

/** How many letters a word is cut to, one after the other. */
const LETTERS = [18, 14, 11, 9, 8, 7, 6, 5, 4] as const;

/** The words of a line made shorter, step by step: of several the last ones are counted, then the first is cut. */
export function shorterWords(words: string): string[] {
  const parts = words.split(' · ');
  const counted = parts.length > 1 ? Number(/^\+(\d+)$/.exec(parts[parts.length - 1])?.[1] ?? 0) : 0;
  const said = counted > 0 ? parts.slice(0, -1) : parts;
  const more = (n: number): string => (n > 0 ? ` +${n}` : '');
  const out: string[] = [];
  for (let k = said.length - 1; k > 0; k--) out.push(said.slice(0, k).join(' · ') + more(said.length - k + counted));
  const first = [...said[0]];
  for (const most of LETTERS) {
    if (first.length > most) out.push(`${first.slice(0, most - 1).join('').replace(/[\s,;:.…-]+$/, '')}…${more(said.length - 1 + counted)}`);
  }
  return out;
}

/** Every word that stands at rest, by its tie; one that isn't in it waits. */
export function restWords(scene: GridScene, items: readonly RestItem[], small: boolean): Map<string, Rest> {
  const out = new Map<string, Rest>();
  const taken: Box[] = [];
  const own = (it: RestItem): GridLine[] => scene.lines.filter(l => joins(l, it.ends));
  // A short line has one place for its word, and a long one many: the short ones choose first.
  const inOrder = items.map(it => ({ it, lines: own(it) })).filter(x => x.lines.length > 0).sort((a, b) => a.lines[0].length - b.lines[0].length);
  for (const { it, lines } of inOrder) {
    const place = (): Rest | null => {
      let n = 0;
      for (const size of it.sizes()) {
        for (const line of lines) {
          const head = it.to === null ? null : headSpot(scene, line, it.to);
          // The head comes with its word, so a head with no place of its own is no place for the word.
          if (it.to !== null && (!head || taken.some(b => meets(b, head.box)))) continue;
          const spot = restSpot(scene, line, size, taken, head?.box ?? null, small);
          if (spot) return { spot, head, size: n };
        }
        if (!small) return null;
        n++;
      }
      return null;
    };
    const rest = place();
    if (!rest) continue;
    out.set(it.id, rest);
    taken.push(...rest.spot.boxes, ...(rest.head ? [rest.head.box] : []));
  }
  return out;
}
