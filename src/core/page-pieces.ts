/**
 * A text put together of two hands' paragraphs and points (`page-merge.ts`, `page-forms.ts`): what lies between them, and
 * the marks and numbers of a list both are in. Pure.
 */
import { tightAfter, withMark, type TextUnit } from './page-units';

/** Points gone back over at most to the first of a list. */
const WALK = 1000;

/** A unit as it is written in what is put together, and the text it comes from; `gap` before it in its list, `at`: the one of mine it is or stands before, `stead`: the one it is put for. */
export interface Piece { unit: TextUnit; j: number; of: readonly TextUnit[]; whole: string; text: string; gap?: string; at: number; stead?: number }

/** What lies between two of them: what lay there, in a list what lies between its points, and else an empty line. */
function between(a: Piece, b: Piece, here: readonly TextUnit[]): string {
  if (a.of === b.of && b.j === a.j + 1 && (a.of === here || b.gap === undefined)) return a.whole.slice(a.unit.to, b.unit.from);
  // One put for mine lies where mine lay.
  const [i, k] = [a, b].map(p => (p.of === here ? p.j : p.stead ?? -2));
  const mine = a.of === here ? a.whole : b.of === here ? b.whole : null;
  if (mine !== null && i >= 0 && k === i + 1 && here[i].list === a.unit.list && here[k].list === b.unit.list) return mine.slice(here[i].to, here[k].from);
  if (a.unit.list && a.unit.list === b.unit.list) return b.gap ?? '\n';
  // A list goes right under a paragraph that had nothing after it, where that is how it stood.
  return (tightAfter(a.whole, a.of, a.j) || (!a.unit.list && a.j === a.of.length - 1)) && tightAfter(b.whole, b.of, b.j - 1) && b.unit.list && b.unit.number <= 1 ? '\n' : '\n\n';
}

/** Whether the list a point is in is loose there; null where it is the only one. */
function looseAt(p: Piece): boolean | null {
  for (const k of [p.j, p.j - 1]) if (p.of[k]?.list === p.unit.list && p.of[k + 1]?.list === p.unit.list) return !tightAfter(p.whole, p.of, k);
  return null;
}

/** Numbers that neither run on nor are all one say something themselves (years): a point there keeps the one it was given. */
const areOwn = (numbers: readonly number[]): boolean => !numbers.every((n, k) => n === numbers[0] + k) && !numbers.every(n => n === numbers[0]);

/** Points of two hands in one list have one mark and stand as close as mine do, and their numbers run on from the first; one hand's list stays as it is. */
export function asOneList(pieces: Piece[], here: readonly TextUnit[], gone: (j: number) => boolean): void {
  for (let from = 0; from < pieces.length;) {
    const { list } = pieces[from].unit;
    let to = from + 1;
    let was = pieces[from].of === here ? pieces[from].unit.number : 0;
    for (; list && to < pieces.length && pieces[to].unit.list === list; to++) {
      if (pieces[to].of !== here) continue;
      // Mine that begins again at one is another list right after the first.
      if (pieces[to].unit.number === 1 && was > 1) break;
      was = pieces[to].unit.number;
    }
    const run = pieces.slice(from, to);
    from = to;
    if (!list) continue;
    const mine = run.filter(p => p.of === here);
    // The points of mine it is made of; those that were taken away count too: the first number is the list's.
    const ofMine = run.map(p => (p.of === here ? p.j : p.stead ?? -1)).filter(j => here[j]?.list === list);
    if (ofMine.length === 0) for (const j of [run[0].at - 1, run[0].at]) if (here[j]?.list === list && gone(j)) ofMine.push(j);
    if (ofMine.length === 0) {
      // Theirs alone, less what I took away of it.
      const { of, j } = run[0];
      let k = j;
      while (k > j - WALK && of[k - 1]?.list === list) k--;
      if (list !== '-' && !areOwn(of.slice(k, run.reduce((a, p) => Math.max(a, p.j), j) + 1).map(u => u.number)) && (k < j || run.some((p, n) => p.j !== j + n))) run.forEach((p, n) => { p.text = withMark(p.text, p.unit, `${of[k].number + n}${list[1]}`); });
      continue;
    }
    let first = ofMine.reduce((a, b) => Math.min(a, b));
    let last = ofMine.reduce((a, b) => Math.max(a, b));
    while (here[first - 1]?.list === list && gone(first - 1)) first--;
    while (here[last + 1]?.list === list && gone(last + 1)) last++;
    if (run.length === mine.length && last - first + 1 === mine.length) continue;
    let loose: boolean | null = null;
    for (const hand of [mine, run]) for (const p of hand) if ((loose ??= looseAt(p)) !== null) break;
    for (const p of run) p.gap = loose ? '\n\n' : '\n';
    if (list === '-') {
      let mark = (mine[0] ?? run[0]).unit.mark;
      for (const p of run) if (p.of === here) mark = p.unit.mark; else p.text = withMark(p.text, p.unit, mark);
      continue;
    }
    const numbers = here.slice(first, last + 1).filter(u => u.list === list).map(u => u.number);
    if (areOwn(numbers)) continue;
    const least = numbers.reduce((a, b) => Math.min(a, b));
    const step = numbers.length > 1 && numbers.every(n => n === least) ? 0 : 1;
    run.forEach((p, k) => { p.text = withMark(p.text, p.unit, `${least + k * step}${list[1]}`); });
  }
}

/** The text they make, in order. */
export const together = (pieces: readonly Piece[], here: readonly TextUnit[]): string =>
  pieces.map((p, k) => (k > 0 ? between(pieces[k - 1], p, here) : '') + p.text).join('');
