/**
 * A plain tie's words and their arrow heads on Home's grid, measured as drawn and put where `core/grid-words.ts`
 * says: at rest, and while one of the two is asked (pressed, hovered or focused). A head's tip is on the edge of the
 * square it points at. Where a path can't be measured no word stands at rest, and one asked for stands between the
 * two squares, as `drawGrid` set it.
 */
import { askedSpot, headSpot, meets, restSpot, restWords, shorterWords, SMALL_GRID, STEP, type Box, type GridLine, type GridScene, type Head, type Rest, type Size, type Spot } from '../core/grid-words';

/** Told on the grid's host when what the words were measured with changed (the fonts came): they are placed again. */
export const GRID_WORDS = 'atlas:grid-words';

const endsOf = (el: Element, attr: string): string[] => (el.getAttribute(attr) ?? '').split(' ');

/** The most a word may reach over the grid's top, and what Home leaves there. */
const ABOVE_MOST = 28;
function roomAbove(host: HTMLElement, top: number): number {
  let el: Element | null = host;
  while (el && !el.previousElementSibling) el = el.parentElement;
  const over = el?.previousElementSibling?.getBoundingClientRect();
  return Math.max(0, Math.min(ABOVE_MOST, over && over.height > 0 ? top - over.bottom : ABOVE_MOST));
}

/** The grid as drawn; null where nothing can be measured. */
function sceneOf(host: HTMLElement): GridScene | null {
  // A pair that shares a stack is joined twice, by the hold mark and by its own line: the word is the line's.
  const paths = [...host.querySelectorAll<SVGPathElement>('path[data-ends]')].sort((a, b) => Number(a.matches('.atlas-home-grid-chain')) - Number(b.matches('.atlas-home-grid-chain')));
  if (paths.length === 0 || typeof paths[0].getTotalLength !== 'function') return null;
  const origin = host.getBoundingClientRect();
  if (origin.width === 0) return null;
  const boxOf = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return { left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top };
  };
  const all = (sel: string): Box[] => [...host.querySelectorAll(sel)].map(boxOf);
  return {
    width: origin.width,
    height: origin.height,
    above: roomAbove(host, origin.top),
    names: all('.atlas-home-grid-name'),
    icons: all('.atlas-home-grid-square .material-symbols-outlined, .atlas-home-grid-plus-badge'),
    squares: all('.atlas-home-grid-square'),
    squareOf: new Map([...host.querySelectorAll('[data-grid-id]')].flatMap(c => {
      const s = c.querySelector('.atlas-home-grid-square');
      return s ? [[c.getAttribute('data-grid-id')!, boxOf(s)] as const] : [];
    })),
    lines: paths.map((p): GridLine => {
      const length = p.getTotalLength();
      const at = (d: number) => { const q = p.getPointAtLength(d); return { x: q.x, y: q.y }; };
      return { ends: endsOf(p, 'data-ends'), length, at, points: Array.from({ length: Math.ceil(length / STEP) + 1 }, (_, i) => at(Math.min(length, i * STEP))) };
    }),
  };
}

const lineOf = (scene: GridScene, el: HTMLElement): GridLine | undefined => {
  const ends = endsOf(el, 'data-tie-ends');
  return scene.lines.find(l => ends.every(id => l.ends.includes(id)));
};
const putWord = (word: HTMLElement, at: Spot): void => { word.style.left = `${at.x}px`; word.style.top = `${at.y}px`; };
const putHead = (head: HTMLElement, at: Head): void => { head.style.left = `${at.x}px`; head.style.top = `${at.y}px`; head.style.rotate = `${at.angle}rad`; };

/** `shown`: the words asked for, and their lines' heads (`data-tie-to`). `taken`: what stands already; theirs are added. */
export function placeTieWords(host: HTMLElement, shown: readonly HTMLElement[], scene: GridScene | null = sceneOf(host), taken: Box[] = []): void {
  if (shown.length === 0 || !scene) return;
  for (const head of shown.filter(el => el.dataset.tieTo)) {
    const at = headSpot(scene, lineOf(scene, head), head.dataset.tieTo!);
    if (!at) { head.hidden = true; continue; }
    putHead(head, at);
    taken.push(at.box);
  }
  for (const word of shown.filter(el => !el.dataset.tieTo)) {
    const line = lineOf(scene, word);
    if (!line) continue;
    const at = askedSpot(scene, line, { w: word.offsetWidth, h: word.offsetHeight }, taken);
    putWord(word, at);
    taken.push(...at.boxes);
  }
}

/**
 * How a word is made smaller for a small world's grid: narrower first, breaking between its words, then shorter. Down to
 * the narrowest a short pair breaks at: "sister of" is 52 wide on one row on one system, and under 50 on another.
 */
const WIDTHS = [null, 120, 100, 84, 72, 60, 50, 42, 35, 29] as const;
interface Shape { text: string; width: number | null }

function shapeWord(word: HTMLElement, whole: string, s: Shape | null): void {
  const text = s?.text ?? whole;
  const ink = word.querySelector('span') ?? word;
  if (ink.textContent !== text) ink.textContent = text;
  word.style.maxWidth = s?.width ? `${s.width}px` : '';
  word.style.overflowWrap = s?.width ? 'normal' : '';
}

/** Its size as drawn, each row of text by itself. */
function sizeOf(word: HTMLElement): Size {
  const w = word.offsetWidth;
  const h = word.offsetHeight;
  const o = word.getBoundingClientRect();
  const rows = [...(word.querySelector('span')?.getClientRects() ?? [])]
    .map(r => ({ left: r.left - o.left - w / 2, right: r.right - o.left - w / 2, top: r.top - o.top - h / 2, bottom: r.bottom - o.top - h / 2 }));
  return { w, h, ...(rows.length > 0 ? { rows } : {}) };
}

function* shapesOf(whole: string): Generator<Shape> {
  for (const text of [whole, ...shorterWords(whole)]) for (const width of WIDTHS) yield { text, width };
}

/** One tie on the grid: its words and, for one that goes one way, its head. */
interface Tie { key: string; ends: string[]; word: HTMLElement; head: HTMLElement | null; whole: string; rest: (Rest & { shape: Shape }) | null; /** The whole of it, as wide and as narrow as it goes: measured once asked for. */ wholes: Array<{ shape: Shape; size: Size }> | null }

export interface TieWords {
  /** The words of these squares stand first, and the ones at rest beside them where they still have their spot. */
  show(asked: ReadonlySet<string>): void;
  /** Measured anew. */
  again(): void;
  /** What the words under this point say in full; '' for none. */
  saidAt(x: number, y: number): string;
}

export function tieWords(host: HTMLElement): TieWords {
  const heads = [...host.querySelectorAll<HTMLElement>('.atlas-home-grid-tie-head')];
  const ties: Tie[] = [...host.querySelectorAll<HTMLElement>('.atlas-home-grid-tie')].map(word => {
    const key = word.dataset.tieEnds!;
    return { key, ends: key.split(' '), word, head: heads.find(h => h.dataset.tieEnds === key) ?? null, whole: word.textContent ?? '', rest: null, wholes: null };
  });
  let scene: GridScene | null = null;
  let last: ReadonlySet<string> = new Set();

  /** Its size in this shape; null where a word would break inside itself, which is worse than one cut short. */
  const measured = (t: Tie, s: Shape): Size | null => {
    shapeWord(t.word, t.whole, s);
    return s.width !== null && t.word.scrollWidth > t.word.clientWidth ? null : sizeOf(t.word);
  };

  const measure = (): void => {
    scene = ties.length > 0 ? sceneOf(host) : null;
    for (const t of ties) { t.rest = null; t.wholes = null; }
    if (!scene) return;
    const small = scene.squareOf.size <= SMALL_GRID;
    const shapes = new Map<string, Shape[]>();
    const rests = restWords(scene, ties.map(t => ({
      id: t.key,
      ends: t.ends,
      to: t.head?.dataset.tieTo ?? null,
      *sizes(): Generator<Size> {
        const tried: Shape[] = [];
        shapes.set(t.key, tried);
        t.word.hidden = false;
        for (const s of shapesOf(t.whole)) {
          const size = measured(t, s);
          if (!size) continue;
          tried.push(s);
          yield size;
        }
      },
    })), small);
    for (const t of ties) { const r = rests.get(t.key); t.rest = r ? { ...r, shape: shapes.get(t.key)![r.size] } : null; }
  };

  const stand = (t: Tie, on: boolean): void => { t.word.hidden = !on; if (t.head) t.head.hidden = !on; };
  const atRest = (t: Tie): void => {
    shapeWord(t.word, t.whole, t.rest!.shape);
    stand(t, true);
    putWord(t.word, t.rest!.spot);
    if (t.head && t.rest!.head) putHead(t.head, t.rest!.head);
  };
  const boxesOf = (t: Tie): Box[] => [...t.rest!.spot.boxes, ...(t.rest!.head ? [t.rest!.head.box] : [])];

  /** A word asked for that doesn't stand whole at rest: as in a small world if any of its shapes will, beside another line if it must; false where none does. */
  const between = (t: Tie, taken: Box[]): boolean => {
    if (!scene) return false;
    t.wholes ??= WIDTHS.flatMap(width => { const shape = { text: t.whole, width }; const size = measured(t, shape); return size ? [{ shape, size }] : []; });
    const own = scene.lines.filter(l => t.ends.every(id => l.ends.includes(id)));
    const heads = own.map(line => (t.head ? headSpot(scene!, line, t.head.dataset.tieTo!) : null));
    for (const asked of [false, true]) for (const { shape, size } of t.wholes) for (const [i, line] of own.entries()) {
      const head = heads[i];
      const spot = restSpot(scene, line, size, taken, head, true, asked);
      if (!spot || (t.head && !head)) continue;
      shapeWord(t.word, t.whole, shape);
      putWord(t.word, spot);
      if (t.head && head) putHead(t.head, head);
      taken.push(...spot.boxes, ...(head ? [head.box] : []));
      return true;
    }
    shapeWord(t.word, t.whole, null);
    return false;
  };

  const show = (asked: ReadonlySet<string>): void => {
    last = asked;
    const isAsked = (t: Tie): boolean => t.ends.some(id => asked.has(id));
    const taken: Box[] = [];
    for (const t of ties) t.word.classList.toggle('is-asked', isAsked(t));
    for (const t of ties) t.head?.classList.toggle('is-asked', isAsked(t));
    // One that stands whole already stays where it is: nothing jumps under the pointer.
    const stays = ties.filter(t => isAsked(t) && t.rest && t.rest.shape.text === t.whole);
    for (const t of stays) { atRest(t); taken.push(...boxesOf(t)); }
    const others = ties.filter(t => isAsked(t) && !stays.includes(t));
    for (const t of others) stand(t, true);
    placeTieWords(host, others.filter(t => !between(t, taken)).flatMap(t => [t.word, ...(t.head ? [t.head] : [])]), scene, taken);
    for (const t of ties.filter(x => !isAsked(x))) {
      if (t.rest && !boxesOf(t).some(b => taken.some(o => meets(o, b)))) atRest(t); else stand(t, false);
    }
  };

  measure();
  return {
    show,
    again: () => { measure(); show(last); },
    saidAt(x, y) {
      const at = ties.find(t => { const r = t.word.getBoundingClientRect(); return !t.word.hidden && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
      return at?.word.title ?? '';
    },
  };
}
