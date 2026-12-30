/**
 * Word counting for the writing system — the ONE definition, shared by the
 * live editor (this-level view) and the compiled view.
 *
 * These two surfaces show the same widget over the same prose, so they must
 * not carry parallel implementations: a leaf narrative toggled between
 * "This level" and "Compiled" has to report the same number, and the only way
 * to guarantee that is one function. (Paired functions that must agree share
 * code — they never restate each other's rules.)
 *
 * The editor counts its own plain text; the compiled view has no editor, so it
 * counts the stored markdown reduced to what a reader actually sees. That
 * reduction is `markdownToPlainText` below: syntax out, chip and link LABELS
 * in, because a linked name is a word on the page.
 */

import { markdownLinkReading, type OwMarkdownLink } from '@onlyworlds/sdk';
import { unescapePunct } from '../core/markdown-link-label';

/**
 * A link's label as the renderer draws it (the SDK's `labelSource`, which it
 * does not export): an image the label holds reads as its own label, its alt
 * text, so a titled image inside a link counts its alt text and never its
 * title or its address.
 */
function labelSource(text: string, l: OwMarkdownLink, images: ReadonlyMap<OwMarkdownLink, readonly OwMarkdownLink[]>): string {
  let out = '';
  let at = l.labelStart;
  for (const img of images.get(l) ?? []) {
    out += unescapePunct(text.slice(at, img.start - 1)) + labelSource(text, img, images);
    at = img.end;
  }
  return out + unescapePunct(text.slice(at, l.labelEnd));
}

/**
 * Count words in already-plain text. Whitespace-delimited, empty is zero.
 */
export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Each code span read as its text: a run of backticks, closed by the next run as long on the same line. One pass:
 * the closing run of every length is looked up, never searched for again.
 */
function readCodeSpans(text: string, hold: (code: string) => string): string {
  return text.split('\n').map(line => {
    const runs = [...line.matchAll(/`+/g)].map(m => ({ at: m.index, end: m.index + m[0].length }));
    const next = new Array<number>(runs.length).fill(-1);
    const lastOf = new Map<number, number>();
    for (let i = runs.length - 1; i >= 0; i--) {
      const size = runs[i].end - runs[i].at;
      next[i] = lastOf.get(size) ?? -1;
      lastOf.set(size, i);
    }
    let out = '';
    let last = 0;
    for (let i = 0; i < runs.length; i++) {
      const close = next[i];
      if (close === -1) continue;
      // after an odd run of backslashes the backtick is text
      let slashes = 0;
      while (line[runs[i].at - 1 - slashes] === '\\') slashes++;
      if (slashes % 2) continue;
      const code = line.slice(runs[i].end, runs[close].at);
      out += line.slice(last, runs[i].at) + hold(code.startsWith(' ') && code.endsWith(' ') && code.trim() ? code.slice(1, -1) : code);
      last = runs[close].end;
      i = close;
    }
    return out + line.slice(last);
  }).join('\n');
}

/**
 * Reduce stored prose markdown to reader-visible text.
 *
 * Reads the main marks a drawn story uses (`renderProseFragment`, the SDK's
 * renderer since 1.125.92) — links, inline code, bold, italic, headings,
 * lists, blockquotes, horizontal rules — reduced as before: a table's pipes
 * count as words, and only a label's escapes are read. Link and chip labels
 * SURVIVE (they are read as words); the surrounding syntax does not.
 *
 * `shown`: for a piece that is shown (`core/excerpt.ts`), a year that opens a
 * line is no list number ("1912. It rained": a number of one to three digits is
 * one, beside another numbered line), and every escaped
 * mark reads as the drawn story reads it ("1912\. It rained" is "1912. It rained").
 */
export function markdownToPlainText(markdown: string, shown = false): string {
  if (!markdown) return '';
  // A piece already read (a link's label, a code span, an unescaped
  // character) is held, so no later pass reads it, as in the renderer.
  const held: string[] = [];
  const hold = (text: string): string => `\uE000${held.push(text) - 1}\uE001`;
  // The two marks are private characters; one in the text is read as another character (never a space).
  let s = markdown.replace(/[\uE000\uE001]/g, '\uFFFD');

  // Links, ow:// chips included — keep the label, drop the target. Taken by
  // the grammar before anything else, as the renderer takes them (1.125.34): a
  // target can contain characters the emphasis rules would otherwise chew,
  // and the label is read as the renderer reads it (`labelSource`: an image
  // inside it as its alt text, every ASCII punctuation escape as its mark).
  let linked = '';
  let last = 0;
  const read = markdownLinkReading(s);
  for (const l of read.links) {
    // A picture's "!" is a mark of its own, as in the renderer, unless it is escaped.
    const bang = s[l.start - 1] === '!' && s[l.start - 2] !== '\\' && l.start > last;
    linked += s.slice(last, bang ? l.start - 1 : l.start) + hold(labelSource(s, l, read.images));
    last = l.end;
  }
  s = linked + s.slice(last);

  // Inline code — keep the code text, drop the backticks.
  s = readCodeSpans(s, hold);

  // `\[`, `\]`, `\(`, `\)`, `\<` and `\\` outside a link and a code span: their characters.
  s = s.replace(shown ? /\\([!-/:-@[-`{-~])/g : /\\([\\[\]()<])/g, (_, c: string) => hold(c));

  // Emphasis markers. Bold before italic, as in the renderer.
  s = s.replace(/\*\*([^*]+?)\*\*/g, '$1');
  s = s.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, '$1');

  // Line-level syntax.
  const all = s.split(/\r?\n/);
  const numbered = shown ? all.map(line => /^\s*\d{1,3}\.\s+/.test(line)) : [];
  // The nearest line with something on it, either way, is numbered too.
  const listed = (i: number): boolean => [-1, 1].some(d => { let j = i + d; while (all[j] !== undefined && !all[j].trim()) j += d; return numbered[j] === true; });
  const lines = all.map((line, i) => {
    if (/^-{3,}\s*$/.test(line.trim())) return '';        // horizontal rule
    if (shown && /^\s*\d/.test(line) && !(numbered[i] && listed(i))) return line;
    return line
      .replace(/^\s*#{1,6}\s+/, '')                        // heading marker
      .replace(/^\s*>\s?/, '')                             // blockquote marker
      .replace(/^\s*([-*+])\s+/, '')                       // bullet marker
      .replace(/^\s*\d+\.\s+/, '');                        // ordered marker
  });

  // A piece may hold one read before it: a link in a code span.
  const back = (text: string): string => text.replace(/\uE000(\d+)\uE001/g, (_, i: string) => back(held[Number(i)]));
  return back(lines.join('\n'));
}

/** Count words in stored prose markdown, as a reader sees it. */
export function countMarkdownWords(markdown: string): number {
  return countWords(markdownToPlainText(markdown));
}
