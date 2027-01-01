/**
 * The beginning of a piece of prose as a reader sees it, on one line: for a preview, a tooltip, a card. A link
 * is its label and a mark is none; cut by hand from what is stored, "[Syrakousai](ow://location/...)" stood
 * there raw. Plain text: whoever draws it escapes it, as any other.
 */
import { markdownToPlainText } from '../middle/writing-word-count';

/** How much of a long text is read first. A description of a megabyte takes some 20 ms whole, and a web draws sixty. */
const FIRST = 4096;

/** Never the first half of a character that takes two. */
const cutAt = (s: string, at: number): string => s.slice(0, /[\uD800-\uDBFF]/.test(s[at - 1] ?? '') ? at - 1 : at);

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();
const read = (prose: string): string => flat(markdownToPlainText(prose, true));
/** Anything the reading above takes for a mark; most descriptions hold none, and are not read for one. */
const MARKS = /[[`\\*\uE000\uE001]|^[ \t]*(?:#|>|[-+][ \t]|---|\d{1,3}\.[ \t])/m;
/** At most `max` characters of a text that is plain already. */
export const cut = (text: string, max: number): string => (text.length <= max ? text : `${cutAt(text, max - 1).trimEnd()}…`);

/** At most `max` characters of it, the "…" of a cut one among them; empty for anything that is no text. */
export function excerpt(text: unknown, max: number): string {
  const prose = typeof text === 'string' ? text.trim() : '';
  const first = flat(cutAt(prose, FIRST));
  if ((first.length > max || prose.length <= FIRST) && !MARKS.test(cutAt(prose, FIRST))) return cut(first, max);
  for (let n = FIRST; n < prose.length / 2; n *= 4) {
    // A piece may end inside a link, which reads raw then. Twice as much says the same where that is past the cut.
    const some = cut(read(cutAt(prose, n)), max);
    if (some.length >= max - 1 && !some.includes('](') && some === cut(read(cutAt(prose, n * 2)), max)) return some;
  }
  return cut(read(prose), max);
}
