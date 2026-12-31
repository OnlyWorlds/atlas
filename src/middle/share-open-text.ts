/**
 * A page's text block while it is open in the builder, and what somebody else changes in the page meanwhile
 * (DESIGN_SHARING.md #74): which page it was made from, and how the page of now and what is typed go together
 * (`core/page-merge.ts`). The room draws and saves; the editor is changed by `merged.edits`.
 */
import { blockText, lineOf, paragraphsOf, saysSame, withLf } from '../core/page-text';
import { asItStood, wordingOf, type Wording } from '../core/page-forms';
import { mergeOpen, type Merged } from '../core/page-merge';
import { blocksOf, pageRefsFor, parsePageBlocks, type PageBlock, type ProseBlock } from '../core/sharing';
import type { Element } from '../core/types';

/** A page as the open text knows it: its text, and its blocks, the open one as it stands there. */
interface TextBase { story: string; blocks: PageBlock[] }

export interface OpenText {
  pageId: string;
  blockId: string;
  /** The page as it was opened. */
  first: TextBase;
  /** The page it was made from; and one a save is on its way with, which the file may or may not have. */
  bases: TextBase[];
  /** How its editor writes what stands in it (`learnWritten`). */
  wording: Wording | null;
  /** What the editor was seen to write of a part of it. */
  forms: Map<string, string | null>;
  /** They put a card's or a map's line in it: text while it is open, a block of its own once it is closed. */
  lines: boolean;
}

const storyOf = (page: Element): string => { const story = (page as Record<string, unknown>).story; return typeof story === 'string' ? story : ''; };
const isOpen = (at: OpenText) => (b: PageBlock): b is ProseBlock => b.id === at.blockId && b.kind === 'prose';

export function openText(page: Element, blocks: PageBlock[], blockId: string): OpenText {
  const base = { story: storyOf(page), blocks };
  return { pageId: page.id, blockId, first: base, bases: [base], wording: null, forms: new Map(), lines: false };
}

/** The blocks as they stand round the open text. */
export const blocksRound = (at: OpenText): PageBlock[] => at.bases[0].blocks;
/** The page this one is, of those the open text knows; one with no text says nothing, as when it is read. */
const knownIn = (at: OpenText, page: Element): TextBase | undefined =>
  (storyOf(page).trim() ? at.bases.find(b => saysSame(b.story, storyOf(page))) : at.bases[at.bases.length - 1]);
/** The page says something else than the open text knows of. */
export const isNews = (at: OpenText, page: Element): boolean => !knownIn(at, page);

export interface MetText {
  /** The page of now, the open text as it stands in it. */
  base: TextBase;
  /** The open text with what they changed, and the edits that make it so; null where they changed nothing. */
  merged: Merged | null;
  /** What to save in the open block. */
  text: string;
}

/** The page in the file and what is typed (`written`, as the editor writes it), put together. */
export function meetPage(at: OpenText, now: Element, written: string, elements: readonly Element[]): MetText {
  const mine = at.wording ? asItStood(at.wording, written) : written;
  const known = knownIn(at, now);
  // Never read anew: a line in the open text would be a block beside it, and stand twice.
  if (known) return { base: known, merged: null, text: mine };
  const base = at.bases[0];
  const held = parsePageBlocks((now as Record<string, unknown>).atlas_page_blocks);
  const here = held.some(isOpen(at));
  const nameOf = (id: string): string | null => elements.find(e => e.id === id)?.name || null;
  const mark = `open:${at.blockId}`;
  const texts = base.blocks.map(b => blockText(b, nameOf));
  const i = base.blocks.findIndex(isOpen(at));
  const merged = mergeOpen({ before: texts.slice(0, i), own: texts[i] ?? '', after: texts.slice(i + 1) }, storyOf(now), mine, mark);
  // The page is read with a mark where the open text stands in it, so the rest is laid round that place and no other.
  const list = (here ? held : base.blocks).map((b): PageBlock => (b.id === at.blockId ? { id: b.id, kind: 'prose', markdown: merged.stood && mark, richtextJson: null } : b));
  const refs = here ? (now as Record<string, unknown>).atlas_page_refs : pageRefsFor(list);
  const open: ProseBlock = { id: at.blockId, kind: 'prose', markdown: merged.stood, richtextJson: null };
  const read = blocksOf({ ...now, story: merged.marked, atlas_page_blocks: list, atlas_page_refs: refs } as Element, elements);
  const blocks = read.map(b => (isOpen(at)(b) ? open : b));
  if (!blocks.includes(open)) blocks.push(open);
  return { base: { story: storyOf(now), blocks }, merged, text: merged.text };
}

/** What was met is what the open text is made from now. */
export function nowFrom(at: OpenText, met: MetText): void {
  at.bases = [met.base];
  if (met.merged?.edits.some(e => paragraphsOf(withLf(e.put)).some(p => lineOf(p.says)))) at.lines = true;
}

/** The page's blocks with the open text in its place, as it is saved. */
export const withOpen = (at: OpenText, base: TextBase, markdown: string, richtextJson: unknown): PageBlock[] =>
  base.blocks.map(b => (isOpen(at)(b) ? { id: b.id, kind: 'prose', markdown, richtextJson: richtextJson ?? null } : b));

/** As it is closed: a line they put in the text is the block it says, as anywhere on the page; a text they took away whole is gone. */
export function asClosed(at: OpenText, page: Element, blocks: PageBlock[], story: string, elements: readonly Element[]): PageBlock[] {
  const own = blocks.find(isOpen(at));
  const opened = at.first.blocks.find(isOpen(at));
  if (own && !own.markdown.trim() && opened?.markdown.trim() && !at.bases[0].blocks.find(isOpen(at))?.markdown.trim()) return blocks.filter(b => b !== own);
  if (!at.lines || !own || !opened) return blocks;
  const ids = new Set(blocks.map(b => b.id));
  const lost = at.first.blocks.filter(b => !ids.has(b.id) && b.kind !== 'heading' && b.kind !== 'prose');
  const list = blocks.flatMap((b): PageBlock[] => (b === own ? [{ ...own, markdown: opened.markdown, richtextJson: null }, ...lost] : [b]));
  return blocksOf({ ...page, story, atlas_page_blocks: list, atlas_page_refs: pageRefsFor(list) } as Element, elements);
}

/** The open text is `stands`, and its editor writes `written`: `writes` says what it would write of any text. */
export function learnWritten(at: OpenText, stands: string, written: string, writes: (text: string) => string | null): void {
  at.wording = wordingOf(stands, written, part => {
    let form = at.forms.get(part);
    if (form === undefined) at.forms.set(part, form = writes(part));
    return form;
  });
}
