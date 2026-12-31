/**
 * The text a person has open on a page, and the page as somebody else changed it meanwhile (DESIGN_SHARING.md #74). Pure.
 *
 * Three texts are laid against each other, paragraph by paragraph (`inOneOrder`, the search `layAlong` reads a page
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
import { inOneOrder, lineOf, paragraphsOf, withLf, type Paragraph } from './page-text';

/** What each block of the page wrote when the text was opened, or last written: those before it, its own, those after. */
export interface OpenBase { before: readonly string[]; own: string; after: readonly string[] }
/** Before the paragraph `at` of mine come `put`, and `drop` takes that paragraph away. */
export interface MergeEdit { at: number; put: string[]; drop: boolean }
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

/** What became of the paragraphs of a text in another. */
interface Fate {
  /** Where each stands in the other text: as it was or changed, in the order both have. -1: it isn't there. */
  to: Int32Array;
  /** Where each that isn't there stands instead, to the letter: it was moved. */
  moved: Int32Array;
}

/** How much of two texts is the same at their ends, of the longer: what typing in one leaves. */
function alike(a: string, b: string): number {
  const [short, long] = [Math.min(a.length, b.length), Math.max(a.length, b.length)];
  let head = 0;
  while (head < short && a.charCodeAt(head) === b.charCodeAt(head)) head++;
  let tail = 0;
  while (tail < short - head && a.charCodeAt(a.length - 1 - tail) === b.charCodeAt(b.length - 1 - tail)) tail++;
  return long === 0 ? 1 : (head + tail) / long;
}

function fateOf(was: readonly Paragraph[], is: readonly Paragraph[], idOf: (says: string) => number, stays?: readonly [number, number]): Fate {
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

export function mergeOpen(base: OpenBase, theirs: string, mine: string, mark = ''): Merged {
  const ids = new Map<string, number>();
  const idOf = (says: string): number => { let id = ids.get(says); if (id === undefined) ids.set(says, id = ids.size); return id; };
  const read = (text: string): Paragraph[] => paragraphsOf(withLf(text));
  const own = read(base.own);
  const page = [...base.before.flatMap(read), ...own, ...base.after.flatMap(read)];
  const first = base.before.reduce((n, text) => n + read(text).length, 0);
  const now = withLf(theirs);
  const there = paragraphsOf(now);
  const typed = withLf(mine);
  const here = paragraphsOf(typed);
  // Of a card and a paragraph of the open text that changed places, the card moved: the caret may be in the other.
  const they = fateOf(page, there, idOf, [first, first + own.length]);
  const me = fateOf(own, here, idOf);
  const n = own.length;

  /** The paragraph after mine of the one `i`, or of the last before it that I still have in its place. */
  const after = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) after[i + 1] = me.to[i] >= 0 ? me.to[i] + 1 : after[i];

  // Where the open text stands in the page of now: from its first paragraph to its last.
  let [from, end] = [-1, -1];
  for (let i = 0; i < n; i++) { const j = they.to[first + i]; if (j >= 0) { if (from < 0) from = j; end = j + 1; } }
  if (from < 0) [from, end] = [0, 0];
  /** What each of theirs is to the open text: the paragraph it was, or -1 for one they put there. */
  const was = new Int32Array(there.length).fill(-1);
  const movedFrom = new Int32Array(there.length).fill(-1);
  they.to.forEach((j, i) => { if (j >= 0) was[j] = i - first; });
  they.moved.forEach((j, i) => { if (j >= 0) movedFrom[j] = i - first; });
  // Beside it, up to a block of the page that is another one's, or a card or a map they put there, stands also what they
  // moved to its ends, and what they added after it where I did too: theirs comes before mine.
  if (end > from) {
    const inOther = new Set<number>();
    they.to.forEach((j, i) => { if (j >= 0 && (i < first || i >= first + n)) inOther.add(j); });
    const free = (j: number): boolean => j >= 0 && j < there.length && !inOther.has(j) && !lineOf(there[j].says);
    const mineMoved = (j: number): boolean => movedFrom[j] >= 0 && movedFrom[j] < n;
    const addedToo = after[n] < here.length;
    for (let j = from - 1; free(j); j--) if (mineMoved(j)) from = j;
    for (let j = end; free(j); j++) if (addedToo || mineMoved(j)) end = j + 1;
  }

  const same = (a: Paragraph, b: Paragraph): boolean => a.says === b.says;
  const puts = new Map<number, number[]>();
  const put = (at: number, j: number): void => { const list = puts.get(at); if (list) list.push(j); else puts.set(at, [j]); };
  const drop = new Uint8Array(here.length);
  /** Mine as it was, in its place or where I moved it. */
  const untouched = (i: number): number => { const j = me.to[i]; return j >= 0 ? (same(own[i], here[j]) ? j : -1) : me.moved[i]; };
  let both = false;

  // What I added, by the place it follows: the same of theirs is not put there again.
  const added = new Map<string, number>();
  const mineWas = new Uint8Array(here.length);
  for (let i = 0; i < n; i++) for (const j of [me.to[i], me.moved[i]]) if (j >= 0) mineWas[j] = 1;
  for (let j = 0, at = 0; j < here.length; j++) {
    if (mineWas[j]) { at = j + 1; continue; }
    const key = `${at} ${idOf(here[j].says)}`;
    added.set(key, (added.get(key) ?? 0) + 1);
  }

  for (let i = 0; i < n; i++) {
    if (they.to[first + i] >= 0) continue;
    // Removed or moved by them: it goes where I left it as it was, in its place.
    const j = me.to[i];
    if (j >= 0 && same(own[i], here[j])) drop[j] = 1;
    const away = they.moved[first + i];
    if (away >= from && away < end) continue;
    // Removed, or moved out of the open text to a place that is theirs: mine goes, unless I changed it.
    if (me.moved[i] >= 0) drop[me.moved[i]] = 1;
    else if (away >= 0 && j >= 0 && !same(own[i], here[j])) both = true;
  }
  let last = 0;
  for (let j = from; j < end; j++) {
    const i = was[j];
    if (i >= 0 && i < n) {
      last = i + 1;
      if (same(own[i], there[j])) continue;
      const mineAt = untouched(i);
      if (mineAt >= 0) { drop[mineAt] = 1; put(mineAt, j); continue; }
      const at = me.to[i];
      if (at < 0) put(after[i], j);
      else if (!same(here[at], there[j])) { both = true; put(at, j); }
      continue;
    }
    const m = movedFrom[j];
    // One they moved that I changed or moved too stays where I have it, and one I removed is gone.
    if (m >= 0 && m < n && (me.to[m] < 0 || !same(own[m], here[me.to[m]]))) continue;
    const at = after[last];
    const key = `${at} ${idOf(there[j].says)}`;
    const twin = added.get(key) ?? 0;
    if (twin > 0) { added.set(key, twin - 1); continue; }
    put(at, j);
  }

  /** Paragraphs that stand together, with what lies between them. */
  const cut = (text: string, of: readonly Paragraph[], list: readonly number[]): string[] => {
    const out: string[] = [];
    list.forEach((j, k) => {
      if (k > 0 && j === list[k - 1] + 1) out[out.length - 1] += text.slice(of[j - 1].to, of[j].to);
      else out.push(text.slice(of[j].from, of[j].to));
    });
    return out;
  };
  const edits: MergeEdit[] = [];
  const parts: string[] = [];
  let kept: number[] = [];
  const keep = (): void => { if (kept.length > 0) parts.push(...cut(typed, here, kept)); kept = []; };
  for (let j = 0; j <= here.length; j++) {
    const list = puts.get(j);
    const goes = j < here.length && drop[j] === 1;
    if (list || goes) {
      keep();
      const theirsHere = cut(now, there, list ?? []);
      parts.push(...theirsHere);
      edits.push({ at: j, put: theirsHere, drop: goes });
    }
    if (j < here.length && !goes) kept.push(j);
  }
  keep();
  const [start, stop] = end > from ? [there[from].from, there[end - 1].to] : [0, 0];
  return { stood: now.slice(start, stop), marked: stop > 0 ? now.slice(0, start) + mark + now.slice(stop) : now, text: edits.length > 0 ? parts.join('\n\n') : mine, both, edits };
}

/**
 * An editor writes some paragraphs its own way ("* a" as "- a"). `forms` holds, for each it wrote otherwise, the
 * paragraph as it stands in the page, so one nobody typed in is neither a change of mine nor saved as one.
 */
export function learnForms(forms: Map<string, string>, stands: string, written: string): void {
  const [was, is] = [withLf(stands), withLf(written)];
  if (was === is) return;
  const [a, b] = [paragraphsOf(was), paragraphsOf(is)];
  const own = new Set(a.map(p => p.says));
  const ids = new Map<string, number>();
  const to = a.length === b.length ? null : fateOf(a, b, says => { let id = ids.get(says); if (id === undefined) ids.set(says, id = ids.size); return id; }).to;
  a.forEach((p, i) => {
    const q = b[to ? to[i] : i];
    // A form that is another paragraph of the page as it stands says which one it is.
    if (q && q.says !== p.says && !own.has(q.says) && !forms.has(q.says)) forms.set(q.says, was.slice(p.from, p.to));
  });
}

/** What the editor wrote, each paragraph it only wrote its own way as it stands in the page. */
export function inForms(forms: ReadonlyMap<string, string>, written: string): string {
  if (forms.size === 0) return written;
  const text = withLf(written);
  let out = '';
  let at = 0;
  for (const p of paragraphsOf(text)) {
    const form = forms.get(p.says);
    if (form === undefined) continue;
    out += text.slice(at, p.from) + form;
    at = p.to;
  }
  return out + text.slice(at);
}
