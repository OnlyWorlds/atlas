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

const read = (prose: string): string => markdownToPlainText(prose, true).replace(/\s+/g, ' ').trim();
const cut = (flat: string, max: number): string => (flat.length <= max ? flat : `${cutAt(flat, max - 1).trimEnd()}…`);

/** At most `max` characters of it, the "…" of a cut one among them; empty for anything that is no text. */
export function excerpt(prose: unknown, max: number): string {
  if (typeof prose !== 'string') return '';
  for (let n = FIRST; n < prose.length / 2; n *= 4) {
    // A piece may end inside a link, which reads raw then. Twice as much says the same where that is past the cut.
    const some = cut(read(cutAt(prose, n)), max);
    if (some.length >= max - 1 && !some.includes('](') && some === cut(read(cutAt(prose, n * 2)), max)) return some;
  }
  return cut(read(prose), max);
}
