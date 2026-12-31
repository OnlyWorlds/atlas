/**
 * JSON → markdown serializer for the writing workspace.
 *
 * `story-reader.ts` PARSES markdown into TipTap JSON on initial load, by @tiptap/markdown.
 * We write our own SERIALIZER (JSON → markdown) because we need precise control
 * over our custom `elementChip` node — it must serialize as a markdown link
 * with the OW URL scheme: `[Display Name](ow://<type>/<uuid>)`.
 *
 * Supported nodes (matches what StarterKit ships + our chip):
 *   - doc, paragraph, heading, blockquote, bulletList, orderedList, listItem,
 *     horizontalRule, hardBreak, text, codeBlock, elementChip
 *   - what stands as typed (`core/kept-as-typed.ts`): written byte for byte
 *
 * Supported marks: bold, italic, strike, code (StarterKit defaults).
 *
 * See DESIGN_WRITING.md v3.0 §Storage model + convention #48.
 */

import type { JSONContent } from '@tiptap/core';
import { owLinkHref } from '../core/ow-links';
import { escapeLinkLabel } from '@onlyworlds/sdk';
import { isKeptBlock, isPicture } from '../core/kept-as-typed';

/** How a chip's label is escaped in its link. */
type ChipEscape = (label: string) => string;

/** The chip escape Atlas wrote before 1.125.34: `]` alone, so a label holding `[` or a backslash was misread on reopen. */
const OLD_CHIP_ESCAPE: ChipEscape = label => label.replace(/\]/g, '\\]');

/** The chip escape of 1.125.34 and 1.125.35: `\`, `[` and `]`, so a label holding `](` or `<` was misread on reopen. */
const ESCAPE_1125_34: ChipEscape = label => label.replace(/[\\[\]]/g, '\\$&');

/** One form of the story Atlas has written: what it escapes. */
interface StoryForm {
  chipEscape: ChipEscape;
  /**
   * Typed text reads back as typed: a line that would read as a block's start ({@link escapeLineStarts}) and
   * a run of tildes are escaped, and code is written with no escape, which a code span would show.
   */
  textKept: boolean;
  /**
   * What a point holds stands under its words, a list inside it four in, a second paragraph after an empty line;
   * before, the third list in a row stood ten in and read as text, and code under a number fell out of its point.
   * Marks within marks are written within each other, and a tag somebody typed is words.
   */
  whole: boolean;
  /** What a point with no words of its own holds stands beside its sign ("- - a"), and a dash alone never right under words. */
  beside: boolean;
  /** So does a rule in a numbered point ("1. ---"), and a number alone never stands right under words either. */
  numbered: boolean;
}

/** The story as Atlas writes it now. */
const FORM: StoryForm = { chipEscape: escapeLinkLabel, textKept: true, whole: true, beside: true, numbered: true };

/**
 * Every form Atlas shipped before today's, newest first. A scene saved in any of them and not since
 * holds that story byte for byte, and it is still Atlas's own save: add the old form here whenever
 * the serializer's bytes change.
 */
const PAST_FORMS: readonly StoryForm[] = [
  // 1.164.0: a rule in a numbered point stood on the line under its number, which under words was one more word
  { chipEscape: escapeLinkLabel, textKept: true, whole: true, beside: true, numbered: false },
  // 1.162.1 to 1.163.0: an empty point stood alone on its line, under a paragraph the sign of a heading
  { chipEscape: escapeLinkLabel, textKept: true, whole: true, beside: false, numbered: false },
  // 1.125.96 to 1.162.0: a list three deep or more was written too far in, what a numbered point holds not far enough, marks within marks side by side
  { chipEscape: escapeLinkLabel, textKept: true, whole: false, beside: false, numbered: false },
  // 1.125.36 to 1.125.95: a line starting "- ", "# ", "> " or "1. ", and "~~", were written as typed, and code was escaped
  { chipEscape: escapeLinkLabel, textKept: false, whole: false, beside: false, numbered: false },
  { chipEscape: ESCAPE_1125_34, textKept: false, whole: false, beside: false, numbered: false },
  { chipEscape: OLD_CHIP_ESCAPE, textKept: false, whole: false, beside: false, numbered: false },
];

interface SerializeContext {
  /** Track nested list depth for indentation. */
  listDepth: number;
  /** When inside an ordered list, the running counter for that level. */
  orderedCounters: number[];
  /** Buffer for the final markdown string. */
  out: string[];
  /** The form written: today's, or one Atlas shipped before. */
  form: StoryForm;
}

/**
 * A chip's label is written escaped (`escapeLinkLabel`), so the editor reads
 * "Kira [the elder]", "Kira\" or "[x](https://x.test)" back whole, and so is
 * the start of a paragraph's line that would read as a list, a heading, a
 * quote, a rule or a table ({@link escapeLineStarts}), and a run of tildes;
 * code is written as typed ({@link codeSpan}). Only these have changed since 1.125.33: the serializers before are this one
 * in a form from {@link PAST_FORMS}.
 */
export function serializeDocToMarkdown(doc: JSONContent): string {
  return serializeWith(doc, FORM);
}

/**
 * The story a reader draws or publishes, for a story kept beside its sidecar
 * (a scene, a knowledge entry, a page's prose block). When the story is the
 * sidecar as an earlier Atlas wrote it (one of {@link PAST_FORMS}), it is
 * read as the sidecar written now, so the compiled view, the knowledge room,
 * the word count and a published page draw its chips whole and its lines as
 * lines before the scene is saved again, and `storyOutranksSidecar` keeps the
 * sidecar. Any other story is read as it is, and so is one beside a sidecar
 * this serializer cannot read (another tool's, or a damaged one).
 */
export function storyForReaders(story: string, sidecar: unknown): string {
  if (typeof story !== 'string' || story === '') return story;
  if (!sidecar || typeof sidecar !== 'object') return story;
  try {
    const now = serializeDocToMarkdown(sidecar as JSONContent);
    return now !== story && pastStoriesOf(sidecar as JSONContent).includes(story) ? now : story;
  } catch {
    return story;
  }
}

/** The stories earlier Atlas versions wrote for this sidecar, each once, newest form first. */
export function pastStoriesOf(sidecar: JSONContent): string[] {
  return [...new Set(PAST_FORMS.map(form => serializeWith(sidecar, form)))];
}

function serializeWith(doc: JSONContent, form: StoryForm): string {
  const ctx: SerializeContext = { listDepth: 0, orderedCounters: [], out: [], form };
  // What is written so far, up to the last block kept as typed: no white space of that is touched.
  let done = '';
  const tidied = (): string => ctx.out.join('').replace(/[ \t]+\n/g, '\n');
  if (doc.type === 'doc' && Array.isArray(doc.content)) {
    for (let i = 0; i < doc.content.length; i++) {
      if (isKeptBlock(doc.content[i]?.type, doc.content[i]?.attrs)) {
        done += tidied() + textOf(doc.content[i]);
        ctx.out = [];
      } else serializeBlock(doc.content[i], ctx);
      // Separate top-level blocks with a blank line, except after the last.
      if (i < doc.content.length - 1) ctx.out.push('\n\n');
    }
  } else {
    serializeBlock(doc, ctx);
  }
  return done + tidied().trimEnd();
}

/** The text of a code block, or of a block kept as typed. */
function textOf(node: JSONContent): string {
  return (Array.isArray(node.content) ? node.content : []).map(n => (n.type === 'text' ? n.text ?? '' : '')).join('');
}

function serializeBlock(node: JSONContent, ctx: SerializeContext): void {
  switch (node.type) {
    case 'paragraph': {
      ctx.out.push(linesOf(node.content, ctx));
      break;
    }
    case 'heading': {
      const level = Math.max(1, Math.min(6, node.attrs?.level ?? 1));
      // the mark holds the first line; a line after a hard break starts one of its own
      ctx.out.push('#'.repeat(level) + ' ' + linesOf(node.content, ctx, 1));
      break;
    }
    case 'blockquote': {
      const sub = withFreshSub(ctx);
      if (Array.isArray(node.content)) {
        node.content.forEach((child, i) => {
          serializeBlock(child, sub);
          if (i < node.content!.length - 1) sub.out.push('\n\n');
        });
      }
      const text = sub.out.join('');
      ctx.out.push(text.split('\n').map(line => (line.length ? '> ' + line : '>')).join('\n'));
      break;
    }
    case 'bulletList': {
      serializeList(node, ctx, false);
      break;
    }
    case 'orderedList': {
      serializeList(node, ctx, true);
      break;
    }
    case 'listItem': {
      // listItem is handled by serializeList; if we reach it here it's a stray.
      if (Array.isArray(node.content)) {
        node.content.forEach((child, i) => {
          serializeBlock(child, ctx);
          if (i < node.content!.length - 1) ctx.out.push('\n');
        });
      }
      break;
    }
    case 'horizontalRule': {
      ctx.out.push('---');
      break;
    }
    case 'codeBlock': {
      // One moved into a quote or a list is written as it stands there too.
      if (isKeptBlock(node.type, node.attrs)) { ctx.out.push(textOf(node)); break; }
      const lang = node.attrs?.language ?? '';
      ctx.out.push('```' + lang + '\n', textOf(node), '\n```');
      break;
    }
    // Inline nodes appearing at block level shouldn't happen, but be defensive.
    case 'text':
    case 'elementChip':
    case 'hardBreak':
    case 'mention':
      serializeInline([node], ctx);
      break;
    default:
      // Unknown block type — fall through and try inline serialization.
      if (Array.isArray(node.content)) {
        serializeInline(node.content, ctx);
      }
  }
}

const BESIDE_A_SIGN = new Set(['bulletList', 'orderedList', 'codeBlock', 'blockquote', 'heading']);
const isList = (node: JSONContent | undefined): boolean => node?.type === 'bulletList' || node?.type === 'orderedList';
/** Read as a rule, three dashes in a row whatever is between them. */
const RULE = /^[ \t]*(?:-[ \t]*){3,}(?:\n|$)/;
/** Begins with a sign alone: right under words, dashes make a heading of them and a number is one more word. */
const BARE_DASH = /^[ \t]*-[- \t]*(?:\n|$)/;
const BARE_NUMBER = /^[ \t]*\d+[.)][ \t]*(?:\n|$)/;

function serializeList(node: JSONContent, ctx: SerializeContext, ordered: boolean): void {
  if (!Array.isArray(node.content)) return;
  const { whole: even, beside, numbered } = ctx.form;
  const indent = even ? '' : '  '.repeat(ctx.listDepth);
  let counter = ordered ? (node.attrs?.start ?? 1) : 0;

  node.content.forEach((item, idx) => {
    if (item.type !== 'listItem') return;
    const marker = ordered ? `${counter++}.` : '-';
    ctx.out.push(indent + marker + ' ');
    // As far in as its words, which a Markdown reader asks for.
    const under = even ? ' '.repeat(marker.length + 1) : indent + '  ';

    if (Array.isArray(item.content)) {
      const blocks = item.content;
      const texts = blocks.map(child => {
        const sub: SerializeContext = { listDepth: ctx.listDepth + 1, orderedCounters: ctx.orderedCounters, out: [], form: ctx.form };
        serializeBlock(child, sub);
        return sub.out.join('');
      });
      // What a point with no words of its own holds stands beside its sign, as it is typed: words after an empty line would
      // be outside of it. But "- - -" is a rule.
      const wordless = beside && blocks[0]?.type === 'paragraph' && texts[0] === '' && (BESIDE_A_SIGN.has(blocks[1]?.type ?? '') || (numbered && blocks[1]?.type === 'horizontalRule') || (blocks[1]?.type === 'paragraph' && texts[1] !== '')) && !RULE.test(`${marker} ${texts[1]}`);
      let innerText = '';
      for (let ci = wordless ? 1 : 0; ci < blocks.length; ci++) {
        const [child, next] = [blocks[ci], blocks[ci + 1]];
        // A list stands four in, further where the number is long; under a list beside the sign it would be that list's own.
        const further = even && ci > 0 && !wordless && isList(child) ? ' '.repeat(Math.max(4 - under.length, 0)) : '';
        innerText += further ? texts[ci].split('\n').map(line => (line ? further + line : line)).join('\n') : texts[ci];
        if (!next) continue;
        // A paragraph would run on in what stands before it, and so would a list that doesn't begin at one.
        const apart = even && (next.type === 'paragraph' || next.type === child.type || (next.type === 'orderedList' && (next.attrs?.start ?? 1) !== 1)
          || (beside && texts[ci] !== '' && (BARE_DASH.test(texts[ci + 1]) || (numbered && BARE_NUMBER.test(texts[ci + 1])))));
        innerText += apart ? '\n\n' : '\n';
      }
      // Add the inner content with continuation indentation for wrapped lines.
      // For multi-block list items, subsequent blocks need indentation prefix.
      const lines = innerText.split('\n');
      ctx.out.push(lines[0]);
      for (let li = 1; li < lines.length; li++) {
        ctx.out.push('\n' + under + lines[li]);
      }
    }
    if (idx < node.content!.length - 1) ctx.out.push('\n');
  });
}

const SIGNS: Record<string, string> = { bold: '**', italic: '*', strike: '~~' };

/**
 * Marks that go on from one piece of text to the next stay open between them: "**a *very* old**", where each piece in
 * signs of its own gave "**a *****very***** old**", which reads as something else. White space at the edge of a mark stands
 * outside of its signs, which are read as signs only beside a letter. A link is written round each piece by itself, inside
 * the signs: not every reader draws what is bold inside a link.
 */
function serializeRuns(nodes: JSONContent[], ctx: SerializeContext): void {
  const open: string[] = [];
  let space = '';
  const close = (to: number): void => {
    while (open.length > to) ctx.out.push(SIGNS[open.pop()!]);
  };
  const marksOf = (n: JSONContent | undefined): string[] =>
    (!n || n.type === 'hardBreak' || isPicture(n.attrs) ? [] : n.marks ?? []).map(m => m.type).filter(type => SIGNS[type]);
  nodes.forEach((node, i) => {
    const marks = marksOf(node);
    const stays = open.findIndex(m => !marks.includes(m));
    if (stays >= 0) close(stays);
    /** How many pieces from here on have it. */
    const reach = (m: string): number => { let k = i; while (marksOf(nodes[k]).includes(m)) k++; return k; };
    const fresh = marks.filter(m => !open.includes(m)).reverse().map(m => ({ m, to: reach(m) })).sort((a, b) => b.to - a.to);
    const bare = { ...node, marks: (node.marks ?? []).filter(m => !SIGNS[m.type]) };
    const words = node.type === 'text' && !bare.marks.some(m => m.type === 'code') ? node.text ?? '' : null;
    const [, before, core, after] = words === null ? ['', '', '', ''] : /^(\s*)([^]*?)(\s*)$/.exec(words)!;
    ctx.out.push(space, before);
    space = after;
    if (words !== null && !core) return;
    for (const { m } of fresh) { open.push(m); ctx.out.push(SIGNS[m]); }
    serializePieces([words === null ? bare : { ...bare, text: core }], ctx);
  });
  close(0);
  ctx.out.push(space);
}

function serializeInline(nodes: JSONContent[] | undefined, ctx: SerializeContext): void {
  if (!Array.isArray(nodes)) return;
  if (ctx.form.whole) serializeRuns(nodes, ctx); else serializePieces(nodes, ctx);
}

function serializePieces(nodes: JSONContent[], ctx: SerializeContext): void {
  for (const node of nodes) {
    if (node.type === 'text') {
      const text = node.text ?? '';
      const code = ctx.form.textKept && (node.marks ?? []).some(m => m.type === 'code');
      ctx.out.push(code ? applyMarks(codeSpan(text), node.marks!.filter(m => m.type !== 'code')) : applyMarks(escapeInline(text, ctx.form), node.marks));
    } else if (node.type === 'elementChip' || node.type === 'mention') {
      const attrs = node.attrs ?? {};
      const id = attrs.id ?? '';
      const type = attrs.type ?? 'character';
      const label = (attrs.label ?? id) as string;
      if (isPicture(attrs)) {
        ctx.out.push(label);
      } else if (id) {
        const safeLabel = ctx.form.chipEscape(String(label));
        ctx.out.push(applyMarks(`[${safeLabel}](${owLinkHref(type, id)})`, node.marks));
      } else {
        ctx.out.push(applyMarks(String(label), node.marks));
      }
    } else if (node.type === 'hardBreak') {
      ctx.out.push('  \n');
    } else if (Array.isArray(node.content)) {
      serializeInline(node.content, ctx);
    }
  }
}

function applyMarks(text: string, marks: any[] | undefined): string {
  if (!Array.isArray(marks) || marks.length === 0) return text;
  // Apply marks innermost → outermost. Order matters for nesting; we follow
  // the order TipTap provides (priority-stable).
  let out = text;
  for (const mark of marks) {
    switch (mark.type) {
      case 'bold':
        out = `**${out}**`;
        break;
      case 'italic':
        out = `*${out}*`;
        break;
      case 'strike':
        out = `~~${out}~~`;
        break;
      case 'code':
        out = '`' + out + '`';
        break;
      // 'link' marks: serialize as [text](href). atlas elements use chips
      // (their own node) so a stock link mark is a non-atlas plain link.
      case 'link': {
        const href = mark.attrs?.href ?? '';
        if (href) out = `[${out}](${href})`;
        break;
      }
      default:
        // Unknown mark — emit text as-is.
        break;
    }
  }
  return out;
}

/**
 * Text as a code span, which holds no escape: fenced by one backtick more than its longest run, a space inside where
 * its edge is a backtick. A line break in it is a space, as a reader draws one, so no line of code starts a line.
 */
function codeSpan(typed: string): string {
  const text = typed.replace(/\r\n?|\n/g, ' ');
  const fence = '`'.repeat(Math.max(0, ...(text.match(/`+/g) ?? []).map(run => run.length)) + 1);
  const pad = /^`|`$/.test(text) ? ' ' : '';
  return fence + pad + text + pad + fence;
}

/** A text block's inline content, each line from `from` on escaped where its start would read as a block. */
function linesOf(nodes: JSONContent[] | undefined, ctx: SerializeContext, from = 0): string {
  const sub = withFreshSub(ctx);
  serializeInline(nodes, sub);
  const text = sub.out.join('');
  return ctx.form.textKept ? escapeLineStarts(text, from) : text;
}

/**
 * A line the editor holds as text stays text to a Markdown reader: its first mark is escaped where the
 * line would read as a list item, a heading, a quote, a rule, an underlined heading or a table's
 * second row. `*`, `_`, a backtick and a run of tildes are escaped already (`escapeInline`); one here is a
 * mark's own.
 */
function escapeLineStarts(text: string, from: number): string {
  return text.split('\n').map((line, i) => (i < from ? line : escapeLineStart(line))).join('\n');
}

function escapeLineStart(line: string): string {
  const at = line.search(/\S/);
  if (at < 0) return line;
  const rest = line.slice(at);
  const numbered = /^(\d{1,9})[.)](?=\s|$)/.exec(rest);
  if (numbered) return line.slice(0, at) + numbered[1] + '\\' + rest.slice(numbered[1].length);
  const block = /^(?:[-+](?:\s|$)|#{1,6}(?:\s|$)|>)/.test(rest)
    || /^=+\s*$/.test(rest)
    || (rest.includes('-') && /^[-:|\s]+$/.test(rest));
  return block ? line.slice(0, at) + '\\' + rest : line;
}

/** What somebody typed that the reader would take for HTML: a tag it has a form for, a comment, one of the four entities it reads. "<name>" is words already. */
const TYPED_HTML = /<(?=!--|\/?(?:b|strong|i|em|s|del|strike|code|p|h[1-6]|ul|ol|li|blockquote|pre|br|hr|a)(?:\s[^<>]*)?\/?>)|&(?=(?:lt|gt|quot|amp);)/gi;

function escapeInline(text: string, form: StoryForm): string {
  // Conservative escaping: only characters that would otherwise start
  // markdown syntax mid-paragraph. Avoid over-escaping which makes round-
  // trips visually noisy.
  const marks = text.replace(/([\\`*_])/g, '\\$1');
  // two tildes open a struck-out run; one alone ("~5 km") is written as typed
  const tildes = form.textKept ? marks.replace(/~{2,}/g, run => '\\~'.repeat(run.length)) : marks;
  return form.whole ? tildes.replace(TYPED_HTML, '\\$&') : tildes;
}

function withFreshSub(ctx: SerializeContext): SerializeContext {
  return {
    listDepth: ctx.listDepth,
    orderedCounters: ctx.orderedCounters,
    out: [],
    form: ctx.form,
  };
}
