/**
 * A text put together of two hands' paragraphs and points (`page-merge.ts`, `page-forms.ts`): what lies between them, and
 * the marks and numbers of a list both are in. Pure.
 */
import { asFarIn, signOf, tightAfter, withMark, type TextUnit } from './page-units';

/** A unit as it is written in what is put together, and the text it comes from; `gap` before it in its list, `at`: the one of mine it is or stands before, `stead`: the one it is put for. */
export interface Piece { unit: TextUnit; j: number; of: readonly TextUnit[]; whole: string; text: string; gap?: string; at: number; stead?: number }

/** Whether one can stand on the line right after the other, and both still be what they are. */
const touches = (a: Piece, b: Piece): boolean => a.unit.ends || (b.unit.opens && !(/^ {0,3}>/.test(a.text) && /^ {0,3}>/.test(b.text)));

/** What lies between two of them: what lay there, in a list what lies between its points, and else an empty line. */
function between(a: Piece, b: Piece, here: readonly TextUnit[]): string {
  if (a.of === b.of && b.j === a.j + 1 && (a.of === here || b.gap === undefined)) return a.whole.slice(a.unit.to, b.unit.from);
  const inList = a.unit.list !== '' && a.unit.list === b.unit.list;
  // One put for mine lies where mine lay.
  const [i, k] = [a, b].map(p => (p.of === here ? p.j : p.stead ?? -2));
  const mine = a.of === here ? a.whole : b.of === here ? b.whole : null;
  if (mine !== null && i >= 0 && k === i + 1 && here[i].list === a.unit.list && here[k].list === b.unit.list) {
    const lay = mine.slice(here[i].to, here[k].from);
    if (inList || touches(a, b) || /\n[ \t]*\n/.test(lay)) return lay;
  }
  if (inList) return b.gap ?? '\n';
  // What stood right under a paragraph's last line, or begins the text, goes there.
  return (tightAfter(a.whole, a.of, a.j) || (!a.unit.list && a.j === a.of.length - 1)) && tightAfter(b.whole, b.of, b.j - 1) && touches(a, b) ? '\n' : '\n\n';
}

/** Whether the list a point is in is loose there; null where it is the only one. */
function looseAt(p: Piece): boolean | null {
  for (const k of [p.j, p.j - 1]) if (p.of[k]?.list === p.unit.list && p.of[k + 1]?.list === p.unit.list) return !tightAfter(p.whole, p.of, k);
  return null;
}

/** A numbered list as one text has it. */
export interface NumberedList {
  /** Its first point, and that one's number. */
  first: number;
  start: number;
  /** Its numbers run on from the first, or are all one (`one`), as some write a list; else they say something themselves (years). */
  runs: boolean;
  one: boolean;
  /** It is one point: no telling whether its numbers would. */
  alone: boolean;
  /** It begins where the numbered list before it ended. */
  goesOn: boolean;
}

/** The numbered list each unit of a text is in. */
export function listsIn(units: readonly TextUnit[]): (NumberedList | undefined)[] {
  const out: (NumberedList | undefined)[] = new Array(units.length);
  let before: { list: NumberedList; end: number; sign: string } | null = null;
  for (let j = 0; j < units.length;) {
    if (units[j].list !== '1.') { j++; continue; }
    const [first, start, sign] = [j, units[j].number, signOf(units[j])];
    let [runs, one] = [true, true];
    // One that begins again at one is another list right after the first.
    for (j++; j < units.length && units[j].list === '1.' && signOf(units[j]) === sign && !(units[j].number === 1 && units[j - 1].number > 1); j++) {
      runs &&= units[j].number === start + j - first;
      one &&= units[j].number === start;
    }
    const list: NumberedList = { first, start, runs: runs || (one && start <= 1), one: one && start <= 1 && j - first > 1, alone: j - first === 1, goesOn: before !== null && before.list.runs && before.sign === sign && start === before.end + 1 };
    out.fill(list, first, j);
    before = { list, end: units[j - 1].number, sign };
  }
  return out;
}

/** The highest number a point can have. */
const MOST = 999_999_999;

/**
 * Points of two hands in one list stand as close as mine do and have the marks mine have; one hand's list stays as it
 * is. `begins` says at which number the list that begins with a piece does, after one that ended at `before`: from there
 * its numbers run on. A number that says something itself (`own`) stays; without `begins` all do.
 */
export function asOneList(pieces: Piece[], here: readonly TextUnit[], gone: (j: number) => boolean, begins?: (p: Piece, before: number | null) => number): void {
  const known = new Map<readonly TextUnit[], (NumberedList | undefined)[]>();
  const listOf = (p: Piece): NumberedList | undefined => { let lists = known.get(p.of); if (!lists) known.set(p.of, lists = listsIn(p.of)); return lists[p.j]; };
  /** The list of mine a piece is in, or is put into the place of a point of. */
  const mineOf = (p: Piece): NumberedList | undefined => (p.of === here ? listOf(p) : here[p.stead ?? -1]?.list === '1.' ? listOf({ ...p, of: here, j: p.stead! }) : undefined);
  /** Another list than the one before it, in the text both come from or in mine. */
  const another = (a: Piece | undefined, before: Piece | undefined, b: Piece): boolean =>
    b.unit.list === '1.' && ((!!a && listOf(a) !== listOf(b)) || (!!before && !!mineOf(b) && mineOf(before) !== mineOf(b)));
  let before: number | null = null;
  for (let from = 0; from < pieces.length;) {
    const { list, own } = pieces[from].unit;
    let to = from + 1;
    const last = new Map([[pieces[from].of, pieces[from]]]);
    let inMine = mineOf(pieces[from]) && pieces[from];
    for (; list && to < pieces.length && pieces[to].unit.list === list && !pieces[to].unit.own === !own && !another(last.get(pieces[to].of), inMine, pieces[to]); to++) {
      last.set(pieces[to].of, pieces[to]);
      if (mineOf(pieces[to])) inMine = pieces[to];
    }
    const run = pieces.slice(from, to);
    from = to;
    if (!list) continue;
    const mine = run.filter(p => p.of === here);
    // One hand's, less nothing that was taken away: beside it, or, where it is mine, in it and at its ends.
    const beside = (j: number): boolean => here[j]?.list === list && gone(j);
    const whole = mine.length === 0 ? !run.some(p => here[p.stead ?? -1]?.list === list) && !beside(run[0].at - 1) && !beside(run[0].at)
      : run.length === mine.length && mine[mine.length - 1].j - mine[0].j + 1 === mine.length && !beside(mine[0].j - 1) && !beside(mine[mine.length - 1].j + 1);
    if (!whole) {
      let loose: boolean | null = null;
      for (const hand of [mine, run]) for (const p of hand) if ((loose ??= looseAt(p)) !== null) break;
      for (const p of run) p.gap = loose ? '\n\n' : '\n';
    }
    // As far in as the one it is put for, or, where it is new, as the one of mine before it, if it stood in line with its own.
    if (begins) for (let k = 0, like = mine[0]?.unit; k < run.length; k++) {
      const p = run[k];
      if (p.of === here) { like = p.unit; continue; }
      const stood = here[p.stead ?? -1];
      const beside: TextUnit | undefined = p.of[p.j - 1]?.list === list ? p.of[p.j - 1] : p.of[p.j + 1];
      if (stood?.list === list) p.text = asFarIn(p.text, stood.margin);
      else if (like && !(beside?.list === list && beside.margin !== p.unit.margin)) p.text = asFarIn(p.text, like.margin);
    }
    let mark = (mine[0] ?? run[0]).unit.mark;
    if (list === '-') {
      if (!whole && !own) for (const p of run) if (p.of === here) mark = p.unit.mark; else p.text = withMark(p.text, p.unit, mark);
      continue;
    }
    if (own || !begins) { before = run[run.length - 1].unit.number; continue; }
    const start = begins(run[0], before);
    const lists = [...mine, ...run].map(p => listOf(p)!);
    const step = lists.find(l => !l.alone)?.one ? 0 : 1;
    run.forEach((p, k) => {
      if (p.of === here) mark = p.unit.mark;
      const number = start + k * step;
      if ((p.unit.number !== number || (mine.length > 0 && signOf(p.unit) !== mark.slice(-1))) && number <= MOST) p.text = withMark(p.text, p.unit, `${number}${mark.slice(-1)}`);
    });
    before = start + (run.length - 1) * step;
  }
}

/** The text they make, in order. */
export const together = (pieces: readonly Piece[], here: readonly TextUnit[]): string =>
  pieces.map((p, k) => {
    const a = pieces[k - 1] as Piece | undefined;
    if (!a) return p.text;
    // What stood a little way in, after a point it did not stand after, would be read as more of that point.
    const under = a.unit.list !== '' && !p.unit.list && !(a.of === p.of && p.j === a.j + 1);
    return between(a, p, here) + (under ? asFarIn(p.text, 0) : p.text);
  }).join('');
