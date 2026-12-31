/**
 * An editor writes a text its own way: "* a" as "- a", a list with empty lines between its points with none, a heading
 * underlined as one with a mark. Nobody changed that. `wordingOf` says what each part of the text became in the editor,
 * and `asItStood` puts all that nobody typed in back byte for byte, with what lay between (DESIGN_SHARING.md #74). Pure.
 *
 * What the editor made of several paragraphs stands for all of them, in their order, or for none. One is taken for
 * another only where both say the same, or where the editor, given the one, writes the other (`writes`); what is neither
 * is saved as the editor writes it.
 */
import { fateOf } from './page-merge';
import { asOneList, together, type Piece } from './page-pieces';
import { inOneOrder, withLf } from './page-text';
import { unitsOf, type TextUnit } from './page-units';

/** Those from `at` to `end` of what the editor wrote are those from `from` to `to` of the text. */
interface Part { at: number; end: number; from: number; to: number }
export interface Wording { stands: string; units: TextUnit[]; written: TextUnit[]; parts: Part[] }

/** Letters that are given to the editor at most to see what it writes. */
const LETTERS = 300_000;
/** Paragraphs the editor is given at once at most. */
const TOGETHER = 40;

export function wordingOf(stands: string, written: string, writes: (text: string) => string | null): Wording {
  const text = withLf(stands);
  const theirs = withLf(written);
  const [units, made] = [unitsOf(text), unitsOf(theirs)];
  let left = LETTERS;
  /** What the editor makes of a part of the text, by itself. */
  const formOf = (from: number, end: number): string[] | null => {
    const part = text.slice(units[from].from, units[end - 1].to);
    left -= part.length;
    const form = left < 0 ? null : writes(part);
    return form === null ? null : unitsOf(withLf(form)).map(u => u.says);
  };
  const ids = new Map<string, number>();
  const idOf = (says: string): number => { let id = ids.get(says); if (id === undefined) ids.set(says, id = ids.size); return id; };
  const wrote = made.map(u => idOf(u.says));
  // Laid along as the editor writes each: one that says the same is the same.
  const to = inOneOrder(units.map((u, i) => {
    if (ids.has(u.says)) return idOf(u.says);
    const form = formOf(i, i + 1);
    return form?.length === 1 && ids.has(form[0]) ? idOf(form[0]) : -1 - i;
  }), wrote);
  const parts: Part[] = [];
  for (let i = 0, j = 0; i <= units.length;) {
    let end = i;
    while (end < units.length && to[end] < 0) end++;
    const stop = end < units.length ? to[end] : made.length;
    // What is several here and several there goes in the fewest that belong together: code with an empty line in it.
    for (let [x, y] = [i, j]; x < end && y < stop;) {
      let n = 1;
      let form = formOf(x, x + n);
      const fits = (): boolean => !!form && form.length > 0 && y + form.length <= stop && form.every((says, m) => says === made[y + m].says);
      while (!fits() && form?.length !== 0 && n < TOGETHER && x + n < end) form = formOf(x, x + ++n);
      if (!fits()) { x++; continue; }
      parts.push({ from: x, to: x + n, at: y, end: y + form!.length });
      x += n;
      y += form!.length;
    }
    if (end < units.length) parts.push({ from: end, to: end + 1, at: stop, end: stop + 1 });
    i = end + 1;
    j = stop + 1;
  }
  return { stands: text, units, written: made, parts };
}

/** `typed`, as the editor writes it: each part it only writes its own way as it stands in the text. */
export function asItStood({ stands, units, written, parts }: Wording, typed: string): string {
  const text = withLf(typed);
  const now = unitsOf(text);
  const ids = new Map<string, number>();
  const { to, moved } = fateOf(written, now, says => { let id = ids.get(says); if (id === undefined) ids.set(says, id = ids.size); return id; });
  const same = (i: number, j: number): boolean => j >= 0 && written[i].says === now[j].says;
  /** The part that begins at each of what is typed, and the one of the text that each other was. */
  const begins = new Map<number, Part>();
  const was = new Map<number, number>();
  for (const part of parts) {
    const j = to[part.at];
    let whole = same(part.at, j);
    for (let i = part.at + 1; whole && i < part.end; i++) whole = to[i] === j + i - part.at && same(i, to[i]);
    const one = part.end - part.at === 1;
    if (whole) begins.set(j, part);
    else if (one && moved[part.at] >= 0) begins.set(moved[part.at], part);
    else if (part.to - part.from === part.end - part.at) for (let i = part.at; i < part.end; i++) if (to[i] >= 0) was.set(to[i], part.from + i - part.at);
  }
  if (begins.size === 0) return typed;
  const pieces: Piece[] = [];
  const kept = new Set<number>();
  let at = 0;
  for (let j = 0; j < now.length;) {
    const part = begins.get(j);
    if (part) {
      for (let i = part.from; i < part.to; i++) { kept.add(i); pieces.push({ unit: units[i], j: i, at: i, of: units, whole: stands, text: stands.slice(units[i].from, units[i].to) }); }
      at = part.to;
      j += part.end - part.at;
      continue;
    }
    const stead = was.get(j);
    if (stead !== undefined) { at = stead + 1; if (units[stead].list === now[j].list) kept.add(stead); }
    pieces.push({ unit: now[j], j, at: stead ?? at, of: now, whole: text, text: text.slice(now[j].from, now[j].to), ...(stead === undefined ? {} : { stead }) });
    j++;
  }
  asOneList(pieces, units, i => !kept.has(i));
  return together(pieces, units);
}
