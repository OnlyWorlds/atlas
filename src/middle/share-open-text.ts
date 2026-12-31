/**
 * A page's text block while it is open in the builder, and what somebody else changes in the page meanwhile
 * (DESIGN_SHARING.md #74): which page it was made from, and how the page of now and what is typed go together
 * (`core/page-merge.ts`). The room draws and saves; the editor is changed by `merged.edits`.
 */
import { blockText, lineOf, paragraphsOf, saysSame, withLf } from '../core/page-text';
import { asItStood, wordingOf, type Wording } from '../core/page-forms';
import { mergeOpen, type Merged } from '../core/page-merge';
import { blocksOf, pageRefsFor, type PageBlock, type ProseBlock } from '../core/sharing';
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
  /** While a save is on its way that put theirs in the file and not in the editor: the page the typed text was made from. */
  typedOn: TextBase[] | null;
  /** How its editor writes what stands in it (`learnWritten`). */
  wording: Wording | null;
  /** What the editor was seen to write of a part of it. */
  forms: Map<string, string | null>;
  /** The lines of cards, maps and the like they put in it: text while it is open, blocks of their own once it is closed. */
  lines: string[];
  /** Cards, maps and the like of the page, as the file last had them, whose line is in the open text or nowhere. */
  aside: Map<string, PageBlock>;
}

const storyOf = (page: Element): string => { const story = (page as Record<string, unknown>).story; return typeof story === 'string' ? story : ''; };
const isOpen = (at: OpenText) => (b: PageBlock): b is ProseBlock => b.id === at.blockId && b.kind === 'prose';

export function openText(page: Element, blocks: PageBlock[], blockId: string): OpenText {
  const base = { story: storyOf(page), blocks };
  return { pageId: page.id, blockId, first: base, bases: [base], typedOn: null, wording: null, forms: new Map(), lines: [], aside: new Map() };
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
  /** What is typed, as it is saved with nobody else there; and what to save in the open block. */
  mine: string;
  text: string;
}

/** The page in the file and what is typed (`written`, as the editor writes it), put together. */
export function meetPage(at: OpenText, now: Element, written: string, elements: readonly Element[]): MetText {
  const mine = at.wording ? asItStood(at.wording, written) : written;
  const known = knownIn(at, now);
  const base = known ?? at.bases[0];
  const nameOf = (id: string): string | null => elements.find(e => e.id === id)?.name || null;
  const texts = base.blocks.map(b => blockText(b, nameOf));
  const i = base.blocks.findIndex(isOpen(at));
  const mark = `open:${at.blockId}`;
  // A page with no text says nothing: its blocks stand as they were.
  const story = storyOf(now).trim() ? storyOf(now) : base.story;
  const merged = mergeOpen({ before: texts.slice(0, i), own: texts[i] ?? '', after: texts.slice(i + 1) }, story, mine, mark);
  const blocks = laidRound(at, now, base, merged, mark, elements);
  return known ? { base: { story: storyOf(now), blocks }, merged: null, mine, text: mine } : { base: { story, blocks }, merged, mine, text: merged.text };
}

/**
 * The page's blocks as the file has them now, the open text's own in the place it stands: the page is read with a mark
 * there, so the rest is laid round that place and no other, and a line in the open text is no block beside it.
 */
function laidRound(at: OpenText, now: Element, base: TextBase, { stood, marked }: Merged, mark: string, elements: readonly Element[]): PageBlock[] {
  // Read with no text, a page's blocks are the ones it holds, their ids brought up to date.
  const held = blocksOf({ ...now, story: '' } as Element);
  const own = (markdown: string): ProseBlock => ({ id: at.blockId, kind: 'prose', markdown, richtextJson: null });
  const place = own(stood && mark);
  const from = held.length > 0 ? held : base.blocks;
  const list = from.some(isOpen(at)) ? from.map(b => (isOpen(at)(b) ? place : b)) : [...from, place];
  const read = blocksOf({ ...now, story: marked, atlas_page_blocks: list, atlas_page_refs: pageRefsFor(list) } as Element, elements);
  const there = new Set(read.map(b => b.id));
  for (const b of held) if (b.kind !== 'heading' && b.kind !== 'prose' && !there.has(b.id)) at.aside.set(b.id, b);
  const open = own(stood);
  return there.has(at.blockId) ? read.map(b => (isOpen(at)(b) ? open : b)) : [...read, open];
}

/** The open text with the page it was typed on, apart from what that one meets from here on: what is kept of one that was left. */
export const leftAs = (at: OpenText): OpenText => ({ ...at, bases: (at.typedOn ?? at.bases).slice(), typedOn: null, lines: at.lines.slice(), aside: new Map(at.aside) });

/** What was met is what the open text is made from now. */
export function nowFrom(at: OpenText, met: MetText): void {
  at.bases = [met.base];
  for (const e of met.merged?.edits ?? []) at.lines.push(...paragraphsOf(withLf(e.put)).map(p => p.says).filter(lineOf));
}

/** The page's blocks with the open text in its place, as it is saved. */
export const withOpen = (at: OpenText, base: TextBase, markdown: string, richtextJson: unknown): PageBlock[] =>
  base.blocks.map(b => (isOpen(at)(b) ? { id: b.id, kind: 'prose', markdown, richtextJson: richtextJson ?? null } : b));

/** As it is closed: a line they put in the text is the block it says, as anywhere on the page, and an emptied text is gone. */
export function asClosed(at: OpenText, page: Element, blocks: PageBlock[], story: string, elements: readonly Element[]): PageBlock[] {
  const own = blocks.find(isOpen(at));
  const opened = at.first.blocks.find(isOpen(at));
  if (!own || !opened) return blocks;
  const ids = new Set(blocks.map(b => b.id));
  const lost = [...at.aside.values()].filter(b => !ids.has(b.id));
  const readAs = (text: string, list: PageBlock[]): PageBlock[] => blocksOf({ ...page, story: text, atlas_page_blocks: list, atlas_page_refs: pageRefsFor(list) } as Element, elements);
  if (!own.markdown.trim()) {
    if (!opened.markdown.trim()) return blocks;
    const stay = at.lines.length > 0 ? readAs([...new Set(at.lines)].join('\n\n'), lost) : [];
    return blocks.flatMap(b => (b === own ? stay : [b]));
  }
  return at.lines.length > 0 ? readAs(story, blocks.flatMap((b): PageBlock[] => (b === own ? [{ ...own, markdown: opened.markdown, richtextJson: null }, ...lost] : [b]))) : blocks;
}

/** The open text is `stands`, and its editor writes `written`: `writes` says what it would write of any text. */
export function learnWritten(at: OpenText, stands: string, written: string, writes: (text: string) => string | null): void {
  at.wording = wordingOf(stands, written, part => {
    let form = at.forms.get(part);
    if (form === undefined) at.forms.set(part, form = writes(part));
    return form;
  });
}
