/**
 * A markdown link's label, written and read escaped: one grammar for every
 * reader of `[label](target)` in a story, and the one escape for every writer
 * of a label (1.125.34).
 *
 * THE WRITE. A label Atlas writes escapes `\`, `[`, `]`, `<` and a `(` right
 * after a `]` (`escapeLinkLabel`), so a name such as "Kira [the elder]" or "Kira\" comes
 * back whole: before, the editor's chip escaped `]` alone, and "Kira [the
 * elder]" was read back as `[Kira ` and a chip "the elder]".
 *
 * THE READ (`markdownLinkSpans`). A link opens at a `[` that follows an even
 * run of backslashes (none counts as even). Its label is backslash escapes,
 * any other character but a blank line, and balanced `[...]` runs that are
 * not themselves a link: a link holds no link (as CommonMark says), so in
 * `[a [b](x) c](y)` the link is `[b](x)` and the outer brackets are prose. A
 * link may hold an image (`![alt](src)`, a `[` after an unescaped `!`): in
 * `[![a](p) b](y)` the link is the whole, and the image is part of its label.
 * Then `](` and a target up to its `)`: a destination (in angle brackets, or
 * a run with no white space and balanced parentheses) and a title in `"…"`,
 * `'…'` or `(…)` after white space. A reader that draws a link draws its
 * label through `unescapeLinkLabel` (`\[`, `\]`, `\(`, `\)` and `\\` read as the
 * character), as text.
 *
 * The walk is the SDK's (`markdownLinkReading`, 4.263.0: one pass, the links,
 * the images each label holds and the `[` of each `]`), the one its renderer
 * draws by, so the scrub, autolink, unlink and the word count read a link as it
 * is drawn (conv. 198). This file holds what Atlas asks beside it: a span of a
 * story made into a label, and the way back from what a story reads as. Code
 * spans are not read here: a story's links are taken before its code, as the
 * readers always have.
 *
 * Reads no address: what a target names is `core/ow-links.ts`'s question.
 */

import { escapeLinkLabel, unescapeLinkLabel } from '@onlyworlds/sdk';

/** Every ASCII punctuation mark after a backslash: what CommonMark, and the SDK's renderer, read as the mark. */
const PUNCT_ESCAPE = /\\([!-/:-@[-`{-~])/g;

/** Prose as a reader reads its escapes: a backslash before an ASCII punctuation mark is the mark. */
export function unescapePunct(text: string): string {
  return text.includes('\\') ? text.replace(PUNCT_ESCAPE, '$1') : text;
}

/**
 * A span of a story's own text, made into a label: what the span reads as
 * (`unescapeLinkLabel`), escaped again. A span that splits no escape (see
 * {@link splitsEscape}) keeps its escape pairs byte for byte; a bare `[`, `]`
 * or a lone backslash gains its escape, so the label reads as the prose did.
 */
export function labelFromSpan(span: string): string {
  return escapeLinkLabel(unescapeLinkLabel(span));
}

/** A text as its readers read it, with the way back to the text's own offsets. */
export interface MarkdownReading {
  /** The text with `\[`, `\]`, `\(`, `\)`, `\<` and `\\` read as the character (as {@link unescapeLinkLabel} reads them). */
  text: string;
  /** Where each character of `text` starts in the source: at the backslash of an escape. */
  from: number[];
  /** Just past each character of `text` in the source. */
  to: number[];
}

/**
 * What a story reads as, by the escapes a label is read by, left to right as
 * {@link unescapeLinkLabel} pairs them: a span found in the reading maps back
 * (`from[a]`, `to[b - 1]`) to a span of the story that holds its escapes
 * whole, so a term the writer typed as "A < B" is found in `A \< B`.
 */
export function readingOf(text: string): MarkdownReading {
  let out = '';
  const from: number[] = [];
  const to: number[] = [];
  for (let i = 0; i < text.length;) {
    if (isBackslash(text, i) && i + 1 < text.length && '\\[]()<'.includes(text[i + 1])) {
      out += text[i + 1];
      from.push(i);
      to.push(i + 2);
      i += 2;
    } else {
      out += text[i];
      from.push(i);
      to.push(i + 1);
      i += 1;
    }
  }
  return { text: out, from, to };
}

const isBackslash = (text: string, i: number): boolean => text.charCodeAt(i) === 0x5c;

/** Is the character at `i` escaped (after an odd run of backslashes)? */
function escapedAt(text: string, i: number): boolean {
  let n = 0;
  for (let k = i - 1; k >= 0 && isBackslash(text, k); k--) n++;
  return n % 2 === 1;
}

/**
 * Does the span `[from, to)` of a story split a backslash escape: does it
 * start on an escaped character, or end on a backslash that escapes the
 * character after it? Such a span is no text a link can carry (its label
 * would escape its own `]`, or leave a backslash escaping the link's `[`).
 */
export function splitsEscape(text: string, from: number, to: number): boolean {
  if (from > 0 && escapedAt(text, from)) return true;
  return to > from && isBackslash(text, to - 1) && !escapedAt(text, to - 1);
}
