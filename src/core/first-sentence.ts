/**
 * The sentence somebody is first named in, as the writer wrote it: what a name's card says of them while nothing is
 * described. Pure, over the text blocks of a story in order.
 */

/** A block's text, where in it they are named, and where in it the press was, if it was in this block. */
export interface NamedBlock { text: string; names: ReadonlyArray<{ start: number; end: number }>; pressedAt?: number }

export const SENTENCE_MAX = 220;

interface Segments { new (l: undefined, o: { granularity: 'sentence' }): { segment(s: string): Iterable<{ segment: string; index: number }> } }

/** Where the sentence around `at` begins and ends. */
export function sentenceAt(text: string, at: number): [number, number] {
  const Segmenter = (Intl as unknown as { Segmenter?: Segments }).Segmenter;
  if (Segmenter) {
    for (const s of new Segmenter(undefined, { granularity: 'sentence' }).segment(text)) {
      if (at < s.index + s.segment.length) return [s.index, s.index + s.segment.length];
    }
    return [0, text.length];
  }
  let from = 0;
  for (const m of text.matchAll(/[.!?…]+["'”’»)]*\s+|\n+/g)) {
    const end = m.index + m[0].length;
    if (at < end) return [from, end];
    from = end;
  }
  return [from, text.length];
}

/** Never half of a character that takes two. */
const whole = (s: string, at: number): number => (/[\uDC00-\uDFFF]/.test(s[at] ?? '') && /[\uD800-\uDBFF]/.test(s[at - 1] ?? '') ? at - 1 : at);

/** At most `max` characters with what stands from `a` to `b` among them, "…" where it was cut, a word kept whole where one ends near; `at`: where `a` is in it. */
export function around(s: string, a: number, b: number, max: number): { text: string; at: number } {
  if (s.length <= max) return { text: s, at: a };
  let from = 0;
  if (b > max - 1) {
    from = whole(s, Math.max(0, Math.min(a - Math.max(0, Math.floor((max - (b - a)) / 2)), s.length - max + 1)));
    const word = s.slice(from, a).search(/\s\S/);
    if (from > 0 && word >= 0 && word < 30) from += word + 1;
  }
  const head = from > 0 ? '…' : '';
  const at = a - from + head.length;
  if (s.length - from + head.length <= max) return { text: head + s.slice(from), at };
  let to = whole(s, from + max - head.length - 1);
  const back = s.slice(b, to).search(/\s\S*$/);
  if (back >= 0 && to - (b + back) < 30) to = b + back;
  return { text: `${head}${s.slice(from, to).trimEnd()}…`, at };
}

/** The first sentence that names them; null where none does, or where that is the sentence that was pressed. */
export function firstSentence(blocks: Iterable<NamedBlock>): string | null {
  for (const { text, names, pressedAt } of blocks) {
    const first = [...names].sort((x, y) => x.start - y.start)[0];
    if (!first) continue;
    const [from, to] = sentenceAt(text, first.start);
    if (pressedAt !== undefined && pressedAt >= from && pressedAt < to) return null;
    const lead = text.slice(from, to).length - text.slice(from, to).trimStart().length;
    const sentence = text.slice(from, to).trim();
    // Whitespace as one space keeps every place, so the name is where it was.
    return around(sentence.replace(/\s/g, ' '), first.start - from - lead, first.end - from - lead, SENTENCE_MAX).text;
  }
  return null;
}
