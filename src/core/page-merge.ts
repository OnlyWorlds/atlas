/**
 * The text a person has open on a page, and the page as somebody else changed it meanwhile (DESIGN_SHARING.md #74). Pure.
 *
 * Three texts are laid against each other, paragraph by paragraph and in a list point by point (`page-units.ts`; what
 * is said of a paragraph here holds for a point) (`inOneOrder`, the search `layAlong` reads a page
 * with): the page as it was when the text was opened or last written, the page of now, and what is typed. A paragraph
 * one of the two changed, added, moved or removed is as they left it. One both changed, differently, is there twice,
 * theirs first and mine right after it (`both`); one that one removed and the other changed stays, changed. What both
 * added at one place: theirs first. The same change of both is made once.
 *
 * It is told as edits of what is typed, so the editor changes only where they did, and everything that is typed stays
 * where it is: a paragraph of mine they moved elsewhere stays, once, where I have it. A paragraph one removed and the other only moved is gone.
 *
 * No word is lost: a paragraph of theirs is put in, unless it is one of mine to the letter or one they only moved; one
 * of mine is taken away only where I left it as it was. The texts are untrusted and of any length: the search is
 * bounded, and what it leaves unfound is matched by its place.
 */
import { asOneList, listsIn, together, type Piece } from './page-pieces';
import { inOneOrder, lineOf, withLf, type Paragraph } from './page-text';
import { contentOf, readUnits, tightAfter, unitsOf, withContent, withMark, type TextUnit } from './page-units';

/** What each block of the page wrote when the text was opened, or last written: those before it, its own, those after. */
export interface OpenBase { before: readonly string[]; own: string; after: readonly string[] }
/** Before the unit `at` of mine (a paragraph, or a point of a list) comes `put`, and `drop` takes that unit away. */
export interface MergeEdit { at: number; put: string; drop: boolean }
export interface Merged {
  /** What stands in the page of now where the open text stood, and that page with `mark` in its place ('' has none). */
  stood: string;
  marked: string;
  /** Mine with what they changed. */
  text: string;
  /** Some paragraph was changed by both, differently: both are in `text`. */
  both: boolean;
  edits: MergeEdit[];
}

/** Letters that are compared at most to tell which paragraph another one was, in all. */
const LETTERS = 2_000_000;
/** How much of two paragraphs is the same at least, for one to be the other changed. */
const ALIKE = 0.3;

/** Points under points that are laid along for themselves; what is deeper goes with the one it is under. */
const LEVELS = 12;

/** What became of the paragraphs of a text in another. */
export interface Fate {
  /** Where each stands in the other text: as it was or changed, in the order both have. -1: it isn't there. */
  to: Int32Array;
  /** Where each that isn't there stands instead, to the letter: it was moved. */
  moved: Int32Array;
}

/** How much of two texts is the same at their ends, of the longer: what typing in one leaves. */
function alike(a: string, b: string): number {
  // The mark two points have is no likeness.
  const [markA, markB] = [a, b].map(says => /^(?:-|\d{1,9}[.)]) /.exec(says)?.[0].length ?? 0);
  if (markA > 0 && markB > 0) return alikeIn(a.slice(markA), b.slice(markB));
  return alikeIn(a, b);
}
function alikeIn(a: string, b: string): number {
  // A point with more under it is still that point.
  const line = a.indexOf('\n') < 0 ? a : a.slice(0, a.indexOf('\n'));
  if (line && line.length < Math.max(a.length, b.length) && b.startsWith(line) && (b.length === line.length || b[line.length] === '\n')) return 0.9;
  const [short, long] = [Math.min(a.length, b.length), Math.max(a.length, b.length)];
  let head = 0;
  while (head < short && a.charCodeAt(head) === b.charCodeAt(head)) head++;
  let tail = 0;
  while (tail < short - head && a.charCodeAt(a.length - 1 - tail) === b.charCodeAt(b.length - 1 - tail)) tail++;
  return long === 0 ? 1 : (head + tail) / long;
}

export function fateOf(was: readonly Paragraph[], is: readonly Paragraph[], idOf: (says: string) => number, stays?: readonly [number, number]): Fate {
  const [a, b] = [was.map(p => idOf(p.says)), is.map(p => idOf(p.says))];
  const to = inOneOrder(a, b, stays);
  const moved = new Int32Array(a.length).fill(-1);
  const found = new Uint8Array(b.length);
  for (const j of to) if (j >= 0) found[j] = 1;
  const free = new Map<number, number[]>();
  for (let j = b.length - 1; j >= 0; j--) if (!found[j]) { const at = free.get(b[j]); if (at) at.push(j); else free.set(b[j], [j]); }
  const isMoved = new Uint8Array(b.length);
  a.forEach((id, i) => { if (to[i] < 0) { const j = free.get(id)?.pop(); if (j !== undefined) { moved[i] = j; isMoved[j] = 1; } } });

  // Between two that are the same: those that are changed, the most alike of them first, then by their place.
  let left = LETTERS;
  let [i, j] = [0, 0];
  while (i <= a.length) {
    let end = i;
    while (end < a.length && to[end] < 0) end++;
    const stop = end < a.length ? to[end] : b.length;
    if (end > i && stop > j) {
      const xs: number[] = [];
      const ys: number[] = [];
      for (let x = i; x < end; x++) if (moved[x] < 0) xs.push(x);
      for (let y = j; y < stop; y++) if (!isMoved[y]) ys.push(y);
      left = pairUp(xs, ys, was, is, to, left);
    }
    i = end + 1;
    j = stop + 1;
  }
  return { to, moved };
}

/** Which of `ys` each of `xs` was changed to, in their order. Gives back the letters it may still compare. */
function pairUp(xs: readonly number[], ys: readonly number[], was: readonly Paragraph[], is: readonly Paragraph[], to: Int32Array, left: number): number {
  const [n, m] = [xs.length, ys.length];
  const lengths = (list: readonly number[], of: readonly Paragraph[]): number => list.reduce((sum, k) => sum + of[k].says.length, 0);
  const cost = n * m + lengths(xs, was) * m + lengths(ys, is) * n;
  const pairs: [number, number][] = [];
  if (n > 0 && m > 0 && cost <= left) {
    left -= cost;
    const wide = m + 1;
    const best = new Float64Array((n + 1) * wide);
    const same = new Float64Array(n * wide);
    for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) {
      // A card's line is no paragraph somebody changed.
      const like = !lineOf(was[xs[x]].says) === !lineOf(is[ys[y]].says) ? alike(was[xs[x]].says, is[ys[y]].says) : 0;
      same[x * wide + y] = like;
      best[x * wide + y] = Math.max(best[(x + 1) * wide + y], best[x * wide + y + 1], like >= ALIKE ? like + best[(x + 1) * wide + y + 1] : 0);
    }
    for (let x = 0, y = 0; x < n && y < m;) {
      const here = best[x * wide + y];
      if (here === 0) break;
      if (here === best[(x + 1) * wide + y]) x++;
      else if (here === best[x * wide + y + 1]) y++;
      else pairs.push([x++, y++]);
    }
  }
  // As many on both sides of what is left: each is the one in its place.
  let [x, y] = [0, 0];
  for (const [px, py] of [...pairs, [n, m]]) {
    if (px - x === py - y) for (; x < px; x++, y++) if (!lineOf(was[xs[x]].says) === !lineOf(is[ys[y]].says)) to[xs[x]] = ys[y];
    if (px < n) to[xs[px]] = ys[py];
    [x, y] = [px + 1, py + 1];
  }
  return left;
}

/**
 * The units of a text and of others made from it, where a list's numbers say something themselves in any of them (years),
 * or two hands had it begin at two others: there a point's number is part of what it says, in all of them.
 */
function numbersSaid(was: readonly TextUnit[], others: readonly (readonly TextUnit[])[]): (readonly TextUnit[])[] {
  const texts = [was, ...others];
  const lists = texts.map(listsIn);
  const starts = new Set(lists[0].map(list => list?.start));
  const anew = lists.map(of => of.some(list => list && !starts.has(list.start)));
  if (lists.every(of => of.every(list => !list || list.runs)) && !(anew[1] && anew[2])) return texts;
  const ids = new Map<string, number>();
  const idOf = (says: string): number => { let id = ids.get(says); if (id === undefined) ids.set(says, id = ids.size); return id; };
  type List = NonNullable<(typeof lists)[0][0]>;
  /** One of the lists that are one, over the texts. */
  const over = new Map<List, List>();
  const top = (list: List): List => { let at = list; while (over.has(at)) at = over.get(at)!; if (at !== list) over.set(list, at); return at; };
  const saying = new Set<List>();
  const begun = new Map<number, number>();
  /** In a list that ran on and does still, the marks its points had: a number a new point shifted is no change. */
  const had = texts.map(() => new Map<number, string>());
  others.forEach((units, k) => {
    const fate = fateOf(was, units, idOf);
    was.forEach((unit, i) => {
      const [a, j] = [lists[0][i], fate.to[i] >= 0 ? fate.to[i] : fate.moved[i]];
      const b = lists[k + 1][j];
      if (!a || !b) return;
      const [x, y] = [top(a), top(b)];
      if (x !== y) over.set(y, x);
      if (a.runs && b.runs && (a.start === b.start || b.goesOn)) had[k + 1].set(j, unit.mark);
      if (b.first !== j || b.goesOn || b.start === unit.number) return;
      if (begun.has(i) && begun.get(i) !== b.start) saying.add(a);
      begun.set(i, b.start);
    });
  });
  for (const of of lists) for (const list of of) if (list && !list.runs) saying.add(list);
  const own = new Set([...saying].map(top));
  return texts.map((units, k) => units.map((unit, i) => {
    if (!lists[k][i] || !own.has(top(lists[k][i]!))) return unit;
    const mark = had[k].get(i) ?? unit.mark;
    return { ...unit, own: mark, says: mark + unit.says.slice(2) };
  }));
}

/**
 * `mark` stands for the open text in the page (`Merged.marked`). For what is under one point, `level` is how deep that
 * is, and `wrote` whether they, and I, changed something outside of it.
 */
export function mergeOpen(base: OpenBase, theirs: string, mine: string, mark = '', level = 0, wrote: readonly [boolean, boolean] = [false, false]): Merged {
  const ids = new Map<string, number>();
  const idOf = (says: string): number => { let id = ids.get(says); if (id === undefined) ids.set(says, id = ids.size); return id; };
  const ownText = withLf(base.own);
  const before = base.before.flatMap(readUnits);
  const first = before.length;
  const stoodAs = unitsOf(ownText);
  const n = stoodAs.length;
  const now = withLf(theirs);
  const typed = withLf(mine);
  const round = base.after.flatMap(readUnits);
  // What I typed is laid among the page's blocks as they were, so the three are read alike.
  const [page, there, all] = numbersSaid([...before, ...stoodAs, ...round], [unitsOf(now), [...before, ...unitsOf(typed), ...round]]);
  const own = page.slice(first, first + n);
  const here = all.slice(first, all.length - round.length);
  // Of a card and a paragraph of the open text that changed places, the card moved: the caret may be in the other.
  const they = fateOf(page, there, idOf, [first, first + own.length]);
  const me = fateOf(own, here, idOf);

  /** The paragraph after mine of the one `i`, or of the last before it that I still have in its place. */
  const after = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) after[i + 1] = me.to[i] >= 0 ? me.to[i] + 1 : after[i];

  // Where the open text stands in the page of now: from its first paragraph to its last.
  let [from, end] = [-1, -1];
  for (let i = 0; i < n; i++) { const j = they.to[first + i]; if (j >= 0) { if (from < 0) from = j; end = j + 1; } }
  if (from < 0) [from, end] = [0, 0];
  // What is under one point is that point's, whole.
  if (level > 0) [from, end] = [0, there.length];
  /** What each of theirs is to the open text: the paragraph it was, or -1 for one they put there. */
  const was = new Int32Array(there.length).fill(-1);
  const movedFrom = new Int32Array(there.length).fill(-1);
  they.to.forEach((j, i) => { if (j >= 0) was[j] = i - first; });
  they.moved.forEach((j, i) => { if (j >= 0) movedFrom[j] = i - first; });
  /** Mine that was there, moved or changed; the rest I added. */
  const mineWas = new Uint8Array(here.length);
  for (let i = 0; i < n; i++) for (const j of [me.to[i], me.moved[i]]) if (j >= 0) mineWas[j] = 1;
  /** Theirs comes before mine at one place, but no paragraph between a list and the points I went on in it with. */
  const placeOf = (at: number, unit: TextUnit): number => {
    const list = here[at - 1]?.list;
    if (list && unit.list !== list) while (at < here.length && !mineWas[at] && here[at].list === list) at++;
    return at;
  };
  // Beside it, up to a block of the page that is another one's, or a card or a map they put there, stands also what they
  // moved to its ends, and what they added after it where I did too: theirs comes before mine.
  if (end > from) {
    const inOther = new Set<number>();
    they.to.forEach((j, i) => { if (j >= 0 && (i < first || i >= first + n)) inOther.add(j); });
    const free = (j: number): boolean => j >= 0 && j < there.length && !inOther.has(j) && !lineOf(there[j].says);
    const mineMoved = (j: number): boolean => movedFrom[j] >= 0 && movedFrom[j] < n;
    const addedToo = free(end) && placeOf(after[n], there[end]) < here.length;
    /** One list, or lines with nothing between: no block of its own. */
    const oneWith = (a: number, b: number): boolean => (there[a].list !== '' && there[a].list === there[b].list) || tightAfter(now, there, a);
    let whole = true;
    for (let j = from - 1; free(j); j--) { whole &&= oneWith(j, j + 1); if (whole || mineMoved(j)) from = j; }
    whole = true;
    for (let j = end; free(j); j++) { whole &&= oneWith(j - 1, j); if (whole || addedToo || mineMoved(j)) end = j + 1; }
  }

  const same = (a: TextUnit, b: TextUnit): boolean => a.says === b.says;
  const puts = new Map<number, number[]>();
  const put = (at: number, j: number): void => { const list = puts.get(at); if (list) list.push(j); else puts.set(at, [j]); };
  const drop = new Uint8Array(here.length);
  /** Mine as it was, in its place or where I moved it. */
  const untouched = (i: number): number => { const j = me.to[i]; return j >= 0 ? (same(own[i], here[j]) ? j : -1) : me.moved[i]; };
  let both = false;
  /** Which of the page's paragraphs each of mine is; -1: I added it. */
  const ownOf = new Int32Array(here.length).fill(-1);
  for (let i = 0; i < n; i++) for (const j of [me.moved[i], me.to[i]]) if (j >= 0) ownOf[j] = i;

  // What I added, by the place it follows: the same of theirs is not put there again.
  const added = new Map<string, number>();
  for (let j = 0, at = 0; j < here.length; j++) {
    if (mineWas[j]) { at = j + 1; continue; }
    const key = `${at} ${idOf(here[j].says)}`;
    added.set(key, (added.get(key) ?? 0) + 1);
  }

  /**
   * How many of theirs and of mine are new or changed. One that somebody changed, and that is nowhere for the other who
   * wrote something else, may stand in what they wrote: joined to the paragraph before it, or changed past knowing.
   */
  let [theyWrote, iWrote] = [wrote[0] ? 2 : 0, wrote[1] ? 2 : 0];
  const asWas = new Uint8Array(there.length);
  for (const of of [they.to, they.moved]) of.forEach((j, i) => { if (j >= 0 && same(page[i], there[j])) asWas[j] = 1; });
  for (const as of asWas) if (!as) theyWrote++;
  here.forEach((unit, j) => { if (ownOf[j] < 0 || !same(own[ownOf[j]], unit)) iWrote++; });
  for (let i = 0; i < n; i++) {
    if (they.to[first + i] >= 0) continue;
    // Removed or moved by them: it goes where I left it as it was, in its place.
    const j = me.to[i];
    if (j >= 0 && same(own[i], here[j])) drop[j] = 1;
    else if (j >= 0 && theyWrote > 0) both = true;
    const away = they.moved[first + i];
    // Nowhere for either, and in what each wrote, it may be: they joined it to another, I changed it past knowing.
    if (away < 0 && j < 0 && me.moved[i] < 0 && theyWrote > 0 && iWrote > 0) both = true;
    if (away >= from && away < end) continue;
    // Removed, or moved out of the open text to a place that is theirs: mine goes, unless I changed it.
    if (me.moved[i] >= 0) drop[me.moved[i]] = 1;
    else if (away >= 0 && j >= 0 && !same(own[i], here[j])) both = true;
  }
  /** A point both changed, but not both in its own words, put together with what is under it by the same rule; else null. */
  const anew = new Map<number, string>();
  const inOnePoint = (i: number, j: number, at: number): string | null => {
    if (!own[i].list || own[i].list !== there[j].list || own[i].list !== here[at].list || level >= LEVELS) return null;
    const [was, is, typedIn] = [contentOf(ownText, own[i]), contentOf(now, there[j]), contentOf(typed, here[at])];
    const [a, b, c] = [was, is, typedIn].map(p => unitsOf(p.text)[0]);
    if (!a || !b || !c || a.list || b.list || c.list || (!same(a, b) && !same(a, c) && !same(b, c))) return null;
    // A number that says something itself is as whoever changed it left it.
    const [first, now1, mine1] = [own[i], there[j], here[at]].map(u => u.own ?? '');
    if (first !== now1 && first !== mine1 && now1 !== mine1) return null;
    const under = mergeOpen({ before: [], own: was.text, after: [] }, is.text, typedIn.text, '', level + 1, [theyWrote > 1, iWrote > 1]);
    both ||= under.both;
    const text = withContent(typed, here[at], under.text, typedIn.pad || is.pad);
    return first === now1 ? text : withMark(text, here[at], now1);
  };
  let last = 0;
  let shift = 0;
  let inRow = { at: -1, j: -1, first: -1 };
  for (let j = from; j < end; j++) {
    const i = was[j];
    if (i >= 0 && i < n) {
      last = i + 1;
      shift = 0;
      if (same(own[i], there[j])) continue;
      const mineAt = untouched(i);
      if (mineAt >= 0) { drop[mineAt] = 1; put(mineAt, j); continue; }
      const at = me.to[i];
      if (at < 0) { put(after[i], j); if (iWrote > 0) both = true; }
      else if (!same(here[at], there[j])) {
        const one = inOnePoint(i, j, at);
        if (one !== null) { anew.set(at, one); continue; }
        both = true;
        // Points in a row that both changed: all of theirs, then all of mine, and each still reads as one.
        const goesOn = here[at].list && here[at].list === there[j].list && inRow.at === at && inRow.j === j && here[at - 1].list === here[at].list;
        inRow = { at: at + 1, j: j + 1, first: goesOn ? inRow.first : at };
        put(inRow.first, j);
      }
      continue;
    }
    const m = movedFrom[j];
    // One they moved that I changed or moved too stays where I have it, and one I removed is gone.
    if (m >= 0 && m < n && (me.to[m] < 0 || !same(own[m], here[me.to[m]]))) continue;
    const at = after[last];
    const key = `${at} ${idOf(there[j].says)}`;
    const twin = added.get(key) ?? 0;
    if (twin > 0) { added.set(key, twin - 1); continue; }
    shift = Math.max(shift, placeOf(at, there[j]));
    put(Math.max(at, shift), j);
  }

  const [start, stop] = end > from ? [there[from].from, there[end - 1].to] : [0, 0];
  const stood = now.slice(start, stop);
  const marked = stop > 0 ? [now.slice(0, start).trimEnd(), mark, now.slice(stop).replace(/^\s*\n/, '')].filter(Boolean).join('\n\n') : now;

  // Both together, in order; what each edit puts in is cut from it.
  const pieces: Piece[] = [];
  const at: { at: number; drop: boolean; from: number; to: number }[] = [];
  for (let j = 0; j <= here.length; j++) {
    const goes = j < here.length && drop[j] === 1;
    const list = puts.get(j) ?? [];
    const other = anew.get(j);
    if (list.length > 0 || goes || other !== undefined) at.push({ at: j, drop: goes || other !== undefined, from: pieces.length, to: pieces.length + list.length + (other === undefined ? 0 : 1) });
    for (const k of list) pieces.push({ unit: there[k], j: k, of: there, whole: now, text: now.slice(there[k].from, there[k].to), at: j, ...(goes ? { stead: j } : {}) });
    if (j < here.length && !goes) pieces.push({ unit: here[j], j, at: j, of: here, whole: typed, text: other ?? typed.slice(here[j].from, here[j].to) });
  }
  const [lists, theirLists] = [listsIn(here), listsIn(there)];
  /**
   * The number a list begins with, as whoever changed it left it: at the point `p`, or where the list `p` was in began,
   * what stood before it there being gone; one that went on from the list before it still does.
   */
  const begins = (p: Piece, before: number | null): number => {
    const i = p.of === here ? ownOf[p.j] : was[p.j] >= 0 && was[p.j] < n ? was[p.j] : movedFrom[p.j] < n ? movedFrom[p.j] : -1;
    const at = [p.of === there ? p.j : i >= 0 ? Math.max(they.to[first + i], they.moved[first + i]) : -1, p.of === here ? p.j : i >= 0 ? Math.max(me.to[i], me.moved[i]) : -1];
    const stood = own[i]?.list === '1.' ? own[i].number : null;
    let number: number | null = null;
    let goesOn = false;
    /** Where it doesn't begin a list in either text, what stood before it is gone. */
    let start: number | null = null;
    let begun = false;
    for (const [units, of, j] of [[here, lists, at[1]], [there, theirLists, at[0]]] as const) {
      const list = of[j];
      if (!list) continue;
      if (list.first === j) begun = true; else start ??= list.start;
      goesOn ||= list.first === j && list.goesOn;
      if (units[j].number !== stood && (number === null || list.first === j)) number = list.start;
    }
    if (number === null) return (begun ? stood : start) ?? p.unit.number;
    return goesOn && before !== null ? before + 1 : number;
  };
  asOneList(pieces, here, j => drop[j] === 1 && !puts.get(j)?.some(k => there[k].list === here[j].list), begins);
  // A list of mine that begins at another number now is told to the editor by its first point.
  const told = new Set(at.map(e => e.at));
  pieces.forEach((p, k) => {
    if (p.of !== here || told.has(p.j) || anew.has(p.j) || lists[p.j]?.first !== p.j || pieces[k - 1]?.unit.list === '1.' || p.text === typed.slice(p.unit.from, p.unit.to)) return;
    at.push({ at: p.j, drop: true, from: k, to: k + 1 });
  });
  at.sort((a, b) => a.at - b.at);
  if (at.length === 0) return { stood, marked, text: mine, both, edits: [] };
  return { stood, marked, text: together(pieces, here), both, edits: at.map(e => ({ at: e.at, put: together(pieces.slice(e.from, e.to), here), drop: e.drop })) };
}

/**
 * A whole page two people changed: the text both began from, theirs, and mine, by the rule of `mergeOpen` with nothing
 * around it, so what they put before its first paragraph and after its last is in it too.
 */
export function mergeWhole(base: string, theirs: string, mine: string): { text: string; both: boolean } {
  // Where one of the two wrote nothing, the other's is the page to the letter.
  const [was, a, b] = [base, theirs, mine].map(withLf);
  if (b === was) return { text: theirs, both: false };
  if (a === was || a === b) return { text: mine, both: false };
  const { text, both } = mergeOpen({ before: [], own: base, after: [] }, theirs, mine, '', 1);
  return { text, both };
}

/** How often each stands in a list. */
function tally(list: readonly string[]): Map<string, number> {
  const of = new Map<string, number>();
  for (const one of list) of.set(one, (of.get(one) ?? 0) + 1);
  return of;
}

/**
 * Whether a text sent with no answer is in theirs, `base` being what it was made from. A push lands whole or not at all.
 * `yes`: theirs is that text, or has every paragraph it brought and none it took out. `no`: nothing of it is there, not a
 * paragraph, a word or an order it brought, and nothing it took out is missing. Anything between is `unsure`: it
 * landed and somebody went on in it, or somebody else did the same.
 */
export function sentLanded(base: string, sent: string, theirs: string): 'yes' | 'unsure' | 'no' {
  const [was, went, now] = [base, sent, theirs].map(text => withLf(text).trim());
  if (went === now) return 'yes';
  const units = [was, went, now].map(text => unitsOf(text).map(unit => unit.says));
  const [had, brought, there] = units.map(tally);
  const n = (of: Map<string, number>, says: string): number => of.get(says) ?? 0;
  const made = [...brought.keys()].filter(says => n(brought, says) > n(had, says));
  const out = [...had.keys()].filter(says => n(brought, says) < n(had, says));
  if (made.length > 0 && made.every(says => n(there, says) >= n(brought, says)) && out.every(says => n(there, says) <= n(brought, says))) return 'yes';
  if (made.some(says => n(there, says) > n(had, says)) || out.some(says => n(there, says) < n(had, says))) return 'unsure';
  const [hadWords, broughtWords, thereWords] = [was, went, now].map(text => tally(text.match(/[\p{L}\p{N}]+/gu) ?? []));
  if ([...broughtWords.keys()].some(word => n(broughtWords, word) > n(hadWords, word) && n(thereWords, word) > n(hadWords, word))) return 'unsure';
  // Only moved: the paragraphs all three have, each once, in the order each has them.
  const [a, b, c] = units.map(list => list.filter(says => [had, brought, there].every(of => n(of, says) === 1)).join('\u0000'));
  return a !== b && a !== c ? 'unsure' : 'no';
}
