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

import { markdownLinkSpansHeld, type MarkdownLink } from '../core/markdown-link-label';

/** Every ASCII punctuation mark, the characters a backslash escapes in CommonMark (the SDK renderer's set). */
const ASCII_PUNCT = new Set('!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~');

/** A backslash before an ASCII punctuation mark read as the mark, as the renderer reads a label. */
function unescapePunct(text: string): string {
  let out = '';
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (c === '\\' && k + 1 < text.length && ASCII_PUNCT.has(text[k + 1])) {
      out += text[k + 1];
      k++;
    } else out += c;
  }
  return out;
}

/**
 * A link's label as the renderer draws it (the SDK's `labelSource`, which it
 * does not export): an image the label holds reads as its own label, its alt
 * text, so a titled image inside a link counts its alt text and never its
 * title or its address.
 */
function labelSource(text: string, l: MarkdownLink, images: Map<MarkdownLink, MarkdownLink[]>): string {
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
 * Reduce stored prose markdown to reader-visible text.
 *
 * Reads the main marks a drawn story uses (`renderProseFragment`, the SDK's
 * renderer since 1.125.92) — links, inline code, bold, italic, headings,
 * lists, blockquotes, horizontal rules — reduced as before: a table's pipes
 * count as words, and only a label's escapes are read. Link and chip labels
 * SURVIVE (they are read as words); the surrounding syntax does not.
 */
export function markdownToPlainText(markdown: string): string {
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
  const read = markdownLinkSpansHeld(s);
  for (const l of read.links) {
    linked += s.slice(last, l.start) + hold(labelSource(s, l, read.images));
    last = l.end;
  }
  s = linked + s.slice(last);

  // Inline code — keep the code text, drop the backticks.
  s = s.replace(/`([^`\n]+?)`/g, (_, code: string) => hold(code));

  // `\[`, `\]`, `\(`, `\)`, `\<` and `\\` outside a link and a code span: their characters.
  s = s.replace(/\\([\\[\]()<])/g, (_, c: string) => hold(c));

  // Emphasis markers. Bold before italic, as in the renderer.
  s = s.replace(/\*\*([^*]+?)\*\*/g, '$1');
  s = s.replace(/(?<!\*)\*([^*\n]+?)\*(?!\*)/g, '$1');

  // Line-level syntax.
  const lines = s.split(/\r?\n/).map((line) => {
    if (/^-{3,}\s*$/.test(line.trim())) return '';        // horizontal rule
    return line
      .replace(/^\s*#{1,6}\s+/, '')                        // heading marker
      .replace(/^\s*>\s?/, '')                             // blockquote marker
      .replace(/^\s*([-*+])\s+/, '')                       // bullet marker
      .replace(/^\s*\d+\.\s+/, '');                        // ordered marker
  });

  return lines.join('\n').replace(/\uE000(\d+)\uE001/g, (_, i: string) => held[Number(i)]);
}

/** Count words in stored prose markdown, as a reader sees it. */
export function countMarkdownWords(markdown: string): number {
  return countWords(markdownToPlainText(markdown));
}
