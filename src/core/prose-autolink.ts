/**
 * Prose autolink kernel — pure functions for linking element mentions in
 * narrative prose, shared by the live editor plugin (decoration scan) and the
 * bulk link/unlink operations (the link-all icon, selection linking,
 * tree-level "link mentions in all scenes").
 *
 * Two representations, transformed IN TANDEM for closed narratives:
 *   - `story` markdown — the portable OW field (`[label](ow://type/uuid)`)
 *   - `atlas_richtext_json` — the TipTap sidecar. The editor prefers the
 *     sidecar unconditionally, so a bulk edit that touched only `story`
 *     would be invisible in atlas (the story-shadowing trap). Every bulk
 *     write goes through BOTH transforms or neither.
 *
 * Names are found by the SDK's `nameFinder` (conv. 197), the one reader of
 * element names in prose for the hints and every "link the mentions" path:
 * a whole name only (no letter, combining mark, decimal digit or underscore
 * stands on either side of it, in any script), case compared by simple case
 * folding, the longest name where several start together, a shared name never
 * answered, nothing read inside a link or an address. Atlas keeps around it:
 * first mention only per document, existing links respected, `only`, and the
 * writer's own text as the label.
 */

import { escapeLinkLabel, markdownLinkSpans, nameFinder, readOwHref, trimAndFold, type OwNameFinder } from '@onlyworlds/sdk';
import type { Element } from './types';
import { findOwLinks, isChipLink, namedId, owLinkHref } from './ow-links';
import { labelFromSpan, readingOf, splitsEscape } from './markdown-link-label';
import { isPicture } from './kept-as-typed';

/**
 * The shortest name or alias `mentionTermsFor` lists (the `terms` of an
 * unlinked-mentions result, read by no count or write). Every count and link
 * takes the SDK finder's own minimum, three code points after its trim
 * (conv. 197).
 */
export const MIN_NAME_CHARS = 3;
/**
 * A name or alias longer than this many code points (after the SDK's trim)
 * is not looked for. The finder's work is the text's length times the longest
 * name's, so one pasted name of thousands of characters slowed every
 * keystroke; a name that long is not a mention.
 */
export const MAX_NAME_CODE_POINTS = 200;
/** The SDK finder's own minimum, restated only to tell which elements it holds (`ids`). */
const FINDER_MIN_CODE_POINTS = 3;

export interface AutolinkCandidate {
  id: string;
  type: string;
  displayName: string;
}

export interface AutolinkFound {
  start: number;
  end: number;
  candidate: AutolinkCandidate;
}

/** How the SDK's finder reads one text: `MARKDOWN_TEXT` for a markdown story, nothing for rich text. */
export type NameFindOptions = Parameters<OwNameFinder<Element>>[1];

/**
 * A markdown story, read as markdown by the SDK's finder (4.208.0): no name is
 * found inside a code span, a fenced code block, an HTML tag or comment, or a
 * reference definition's line (bare addresses and autolinks it passes over in
 * any text). Every markdown reader passes it, the count and the write alike;
 * a rich-text node's text never does, so its literal backticks stay prose.
 */
export const MARKDOWN_TEXT: NameFindOptions = Object.freeze({ markdown: true });

export interface AutolinkIndex {
  /** Every whole name in a text, in order, none overlapping; a shared name is never answered. */
  find(text: string, options?: NameFindOptions): AutolinkFound[];
  /** The ids of every scanned element that holds at least one name the finder keeps, made once with the index. */
  ids: ReadonlySet<string>;
}

/** Narratives and spatial artifacts are not looked for: writers aren't linking pins or maps in body text. */
const UNSCANNED_TYPES = new Set(['narrative', 'pin', 'marker', 'map']);

const codePoints = (text: string): number => {
  let n = 0;
  for (const _ of text) n++;
  return n;
};

/** A printable ASCII character: never white space by the SDK's trim (whose every member is below `!` or above `~`). */
const printableAscii = (unit: number): boolean => unit > 0x20 && unit < 0x7f;

/**
 * A name's length in code points after the SDK's own trim. The fold never
 * changes a count, so `trimAndFold` is asked only of a name that could have
 * white space at an edge (most names are skipped past it: it is the slow part
 * of a build).
 */
function trimmedCodePoints(name: string): number {
  if (name.length > 0 && printableAscii(name.charCodeAt(0)) && printableAscii(name.charCodeAt(name.length - 1))) {
    return codePoints(name);
  }
  return codePoints(trimAndFold(name));
}

/**
 * The ids of the index's elements: the world a chip's or an address's id is
 * named against. Held on the index, never rebuilt (asked on every keystroke).
 */
export function candidateIds(index: AutolinkIndex): ReadonlySet<string> {
  return index.ids;
}

/** The index made for each elements array (see {@link buildAutolinkIndex}). */
const indexes = new WeakMap<readonly Element[], AutolinkIndex>();

/**
 * Build the autolink index from a snapshot of the world's elements: the SDK's
 * `nameFinder` over every element that is not a narrative, pin, marker or map
 * and has a string id, found by its `name` and each string in
 * `atlas_aliases`. A name that is not a string, or is longer than
 * {@link MAX_NAME_CODE_POINTS}, is passed over.
 *
 * CASE-INSENSITIVE, by simple case folding (the SDK's
 * `'folded'`), so prose that writes "the consul" mid-sentence links to the
 * element named "Consul" without anyone having to register a lowercase alias
 * for it. Word edges still apply, so "drizzling" does not match "Drizzle".
 *
 * This is SAFE ONLY BECAUSE the label rule below keeps the writer's own text
 * (see `promotionLabel`). Folding case without that would have turned every
 * lowercase mention into a silent capitalization edit of the prose — the two
 * changes are one decision and must not be separated.
 *
 * Folding can also create NEW ambiguity (an element "Echo" and another
 * "echo" fold to one name). That resolves the correct way by itself: a name
 * two elements share is never answered, so an ambiguous pair links to
 * neither rather than guessing.
 *
 * ONE INDEX FOR EACH ELEMENTS ARRAY: the same array gives the same index
 * object, so the editor's plugin, Named in the text and bulk link, each handed
 * the same lore array on a save, share one build (on a big world the build is
 * the costly part). It rests on the rule `core/strand.ts` states: an elements
 * array, and every element in it, is never changed in place; a change is a
 * new array (`listElements` hands out fresh copies), so a new index.
 */
export function buildAutolinkIndex(elements: readonly Element[]): AutolinkIndex {
  const hit = indexes.get(elements);
  if (hit) return hit;
  const index = makeAutolinkIndex(elements);
  indexes.set(elements, index);
  return index;
}

/** An element's name and aliases as the finder is handed them, and whether one is long enough to be found. */
function finderNamesOf(el: Element): { names: string[]; holds: boolean } {
  const names: string[] = [];
  let holds = false;
  const add = (value: unknown): void => {
    if (typeof value !== 'string') return;
    const length = trimmedCodePoints(value);
    if (length > MAX_NAME_CODE_POINTS) return;
    names.push(value);
    if (length >= FINDER_MIN_CODE_POINTS) holds = true;
  };
  add(el.name);
  if (Array.isArray(el.atlas_aliases)) for (const alias of el.atlas_aliases) add(alias);
  return { names, holds };
}

/** Each element's own finder (see {@link mentionsByName}); an element is never changed in place. */
const ownFinders = new WeakMap<Element, OwNameFinder<Element> | null>();

/**
 * Does `text` name this element by its name or an alias, as the hints read a
 * name (the SDK's `nameFinder`, folded case, a word edge in every script)?
 * Asked of the one element alone, so a name it shares with another still
 * counts as its mention: the Featured badge, and whether an element is still
 * mentioned after one chip of it is unlinked (its id leaves a link field only
 * when no mention is left). Before, those three read an ASCII word edge with
 * case as written: `Éowyn` was never found, `kira` never `Kira`.
 */
export function mentionsByName(el: Element, text: string, options?: NameFindOptions): boolean {
  if (text === '') return false;
  const finder = ownFinderOf(el);
  return finder !== null && finder(text, options).length > 0;
}

/**
 * The one element's own finder, made once per element object: its name and
 * aliases as the hints read them, folded case. `null` when it holds no name
 * the finder keeps, or has no id to answer with (the SDK refuses one).
 */
export function ownFinderOf(el: Element): OwNameFinder<Element> | null {
  let finder = ownFinders.get(el);
  if (finder === undefined) {
    const { names, holds } = finderNamesOf(el);
    const hasId = typeof el.id === 'string' && el.id !== '';
    finder = holds && hasId ? nameFinder([el], { case: 'folded', names: () => names }) : null;
    ownFinders.set(el, finder);
  }
  return finder;
}

/** `[from, to)` UTF-16 offsets into the text it is given, ascending, none overlapping, none with white space at an edge. */
export type SpanFinder = (text: string, options?: NameFindOptions) => Array<[number, number]>;

/**
 * Where this element is named in a text, by its own finder ({@link ownFinderOf}):
 * the span source of the context pane's "Mentioned, unlinked" count and its
 * Link all, so the two read one rule. Over the one element alone, so a name it
 * shares with another counts as its own: the writer pressed Link all on this
 * element's card. `null` when the element holds nothing to find.
 */
export function elementSpans(el: Element): SpanFinder | null {
  const finder = ownFinderOf(el);
  if (!finder) return null;
  return (text, options) => (text === '' ? [] : finder(text, options).map(f => [f.start, f.end] as [number, number]));
}

function makeAutolinkIndex(elements: readonly Element[]): AutolinkIndex {
  const scanned: Element[] = [];
  const namesOf = new Map<Element, string[]>();
  const ids = new Set<string>();
  for (const el of elements) {
    if (!el || typeof el.id !== 'string' || el.id === '' || UNSCANNED_TYPES.has(el.type)) continue;
    const { names, holds } = finderNamesOf(el);
    scanned.push(el);
    namesOf.set(el, names);
    if (holds) ids.add(el.id);
  }
  if (ids.size === 0) return { find: () => [], ids };

  const finder = nameFinder(scanned, { case: 'folded', names: el => namesOf.get(el) ?? [] });
  return {
    ids,
    find(text: string, options?: NameFindOptions): AutolinkFound[] {
      return finder(text, options).map(f => ({
        start: f.start,
        end: f.end,
        candidate: {
          id: f.element.id,
          type: f.element.type,
          displayName: typeof f.element.name === 'string' && f.element.name.trim() !== ''
            ? f.element.name
            : text.slice(f.start, f.end),
        },
      }));
    },
  };
}

/**
 * THE WRITER'S OWN TEXT IS THE LABEL — for EVERY match kind (Titus's
 * ruling: "creating a link should NEVER change the text in a writing
 * room; never"). Supersedes the earlier half-rule that kept the writer's text
 * only for case variants while a genuinely different alias still snapped to
 * the canonical name — which is how link-all rewrote the tour's own sentence
 * into "The Hegemony The Consul sat on the Spaceship Balcony…".
 *
 * A link is a relationship, not a spelling correction. The `id` carries
 * identity; the label is presentation, and in a writing room the writer's
 * presentation always wins — an alias exists precisely so the prose can call
 * something what the prose calls it. The chip still RESOLVES to the canonical
 * element; only the visible text is sacred.
 *
 * The label is the span as found, byte for byte, never trimmed again: the
 * finder's span has no white space at its edges by the SDK's own reading, and
 * JavaScript's `trim()` reads white space differently (it strips a byte order
 * mark the SDK keeps), so a second trim could drop a character from the prose.
 *
 * Exported: the live Tab handler (writing-workspace-autolink) delegates here
 * so the two promotion engines cannot drift (paired functions share code).
 * Falls back to the canonical name only for an empty match, which a finder's
 * span never is but must never produce a blank chip.
 */
export function promotionLabel(matched: string, cand: AutolinkCandidate): string {
  return matched.length === 0 ? cand.displayName : matched;
}

/**
 * Is this chip label a legitimate surface form for the element — its name or
 * any alias, compared CASE-INSENSITIVELY? Used by the editors' chip-label
 * rename sync: only a label that fails this check is a stale pre-rename name
 * and gets updated. Case-folding matters: autolink matches
 * case-insensitively and labels keep the writer's casing, so "the duchess",
 * "The Duchess" and "aralia" are all valid labels the sync must not clobber.
 */
export function isValidChipLabel(label: unknown, surface: { name: string; aliases: string[] }): boolean {
  if (typeof label !== 'string' || label.length === 0) return false;
  // Trimmed on BOTH sides of the comparison: a label carrying stray
  // whitespace must not read as "stale" and get rewritten to the name.
  const folded = label.trim().toLowerCase();
  if (folded === surface.name.trim().toLowerCase()) return true;
  return surface.aliases.some(a => typeof a === 'string' && a.trim().toLowerCase() === folded);
}

function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------
// Markdown transforms
// ---------------------------------------------------------------------------

/** A label the markdown link form cannot carry and give back unescaped. */
const MARKDOWN_UNSAFE_LABEL = /[[\]\\]/;

/**
 * Whether the markdown path must leave the span `[from, to)` of `story` as
 * text: a label holding `[`, `]` or a backslash (conv. 197), or a span right
 * after `!`, where `[label](address)` would be read as an image ("wow!Kira"
 * written as `wow![Kira](ow://…)`). Count and write read this one rule.
 */
function markdownCannotLinkAt(story: string, from: number, to: number): boolean {
  return MARKDOWN_UNSAFE_LABEL.test(story.slice(from, to)) || (from > 0 && story[from - 1] === '!');
}

export interface MarkdownAutolinkResult {
  story: string;
  linked: AutolinkCandidate[];
}

/**
 * Chip the first mention of every unambiguous candidate in a markdown story.
 * Existing markdown links (label AND url halves) and bare addresses are
 * never read by the finder; ids already linked anywhere in the story count
 * as mentioned. The inserted label is the WRITER'S MATCHED TEXT verbatim
 * (`promotionLabel`) — mirrors the live Tab handler, which delegates to the
 * same rule.
 *
 * `only` (#24, "Named in the text"): chip that one element alone. The full
 * index still scans, so a longer name still wins its match ("Strahd" never
 * chips inside "Strahd von Zarovich").
 */
export function autolinkMarkdown(story: string, index: AutolinkIndex, only?: string): MarkdownAutolinkResult {
  if (!story || index.ids.size === 0) return { story, linked: [] };

  // Already-linked ids anywhere in the story (first-mention rule).
  // An address names the element `namedId` gives (as written, then lowercase).
  const already = new Set<string>();
  const held = index.ids;
  for (const l of findOwLinks(story)) {
    const id = namedId(l, x => held.has(x));
    if (id !== null) already.add(id);
  }

  const replacements: Array<{ from: number; to: number; cand: AutolinkCandidate; label: string }> = [];
  const proposed = new Set<string>();
  const passedOver = markdownPassesOver(story);
  for (const { start, end, candidate: cand } of index.find(story, MARKDOWN_TEXT)) {
    if (only && cand.id !== only) continue;
    if (already.has(cand.id) || proposed.has(cand.id)) continue;
    const label = promotionLabel(story.slice(start, end), cand);
    // A label holding `[`, `]` or a backslash is passed over on this markdown
    // path (the stop-gap of 1.125.17, kept until the markdown writers escape
    // too), and a link right after `!` reads as an image, so such a mention's
    // text stays as it was; the open editor links it through rich text. A
    // mention inside a link the grammar reads, or splitting an escape, is no
    // place for a link at all (1.125.34). The label is written by the one
    // label writer the editor's chip uses (`escapeLinkLabel`), so a name
    // holding `<` is written `\<` and the story matches its sidecar's save.
    if (markdownCannotLinkAt(story, start, end) || passedOver(start, end)) continue;
    proposed.add(cand.id);
    replacements.push({ from: start, to: end, cand, label });
  }
  if (replacements.length === 0) return { story, linked: [] };

  let out = story;
  for (let i = replacements.length - 1; i >= 0; i--) {
    const r = replacements[i];
    out = out.slice(0, r.from)
      + `[${escapeLinkLabel(r.label)}](${owLinkHref(r.cand.type, r.cand.id)})`
      + out.slice(r.to);
  }
  return { story: out, linked: replacements.map(r => r.cand) };
}

/**
 * Replace every chip link `[label](ow://<type>/<id>)` with its bare label: the
 * links the editor holds as chips (an element address with no moment and no
 * lens, read by the SDK), the same set `unlinkRichtext` turns back to text.
 */
export function unlinkMarkdown(story: string): { story: string; unlinked: number } {
  if (!story) return { story, unlinked: 0 };
  // Links are taken by the grammar (`markdownLinkSpans`): an escaped `[` opens
  // none, and a stray `[` earlier in the text stays where it was. The label's
  // bytes are written back as they are, escapes kept: `Kira \[the elder\]` is
  // prose the editor reads as "Kira [the elder]".
  let n = 0;
  let out = '';
  let last = 0;
  for (const l of markdownLinkSpans(story)) {
    const link = readOwHref(story.slice(l.destStart, l.destEnd));
    if (!link || !isChipLink(link)) continue;
    n++;
    out += story.slice(last, l.start) + story.slice(l.labelStart, l.labelEnd);
    last = l.end;
  }
  return n === 0 ? { story, unlinked: 0 } : { story: out + story.slice(last), unlinked: n };
}

// ---------------------------------------------------------------------------
// Richtext (TipTap JSON) transforms — the sidecar's half of every bulk write
// ---------------------------------------------------------------------------

interface RtNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: RtNode[];
  marks?: unknown[];
}

export interface RichtextAutolinkResult {
  doc: unknown;
  linked: AutolinkCandidate[];
}

/**
 * The richtext mirror of {@link autolinkMarkdown}: walk the TipTap JSON in
 * document order, split text nodes around first mentions, insert elementChip
 * nodes. Marks on a split text node carry to its text halves (a bolded name
 * becomes an unbolded chip — same as the live Tab conversion). Returns a new
 * doc; the input is never mutated. `only`: as in {@link autolinkMarkdown}.
 */
export function autolinkRichtext(doc: unknown, index: AutolinkIndex, only?: string): RichtextAutolinkResult {
  if (!doc || typeof doc !== 'object' || index.ids.size === 0) return { doc, linked: [] };
  const root = structuredClone(doc) as RtNode;

  const already = new Set<string>();
  const held = index.ids;
  const collect = (n: RtNode): void => {
    if (n.type === 'elementChip' && typeof n.attrs?.id === 'string') {
      const chipId = n.attrs.id as string;
      already.add(namedId({ idAsWritten: chipId, id: chipId.toLowerCase() }, x => held.has(x)) ?? chipId);
    }
    n.content?.forEach(collect);
  };
  collect(root);

  const linked: AutolinkCandidate[] = [];
  const proposed = new Set<string>();

  const transform = (n: RtNode): void => {
    if (!Array.isArray(n.content)) return;
    const next: RtNode[] = [];
    for (const child of n.content) {
      if (child.type === 'text' && typeof child.text === 'string' && child.text.length > 0 && !inWebLink(child) && !inCode(child)) {
        next.push(...splitTextNode(child, index, already, proposed, linked, only));
      } else if (child.type === CODE_BLOCK) {
        next.push(child);
      } else {
        transform(child);
        next.push(child);
      }
    }
    n.content = next;
  };
  transform(root);

  return { doc: root, linked };
}

/**
 * Text already inside a web link is left alone, as the markdown side leaves
 * `[text](url)` spans alone: splitting it made the two halves of a scene
 * disagree, and the sidecar rule then read Atlas's own write as an outside
 * edit.
 */
function inWebLink(node: RtNode): boolean {
  return Array.isArray(node.marks) && node.marks.some(m => (m as { type?: string } | null)?.type === 'link');
}

/** The editor's code block node and code mark: a name inside code is left as it is, as a markdown story's code spans are. */
export const CODE_BLOCK = 'codeBlock';
export const CODE_MARK = 'code';

function inCode(node: RtNode): boolean {
  return Array.isArray(node.marks) && node.marks.some(m => (m as { type?: string } | null)?.type === CODE_MARK);
}

function splitTextNode(
  node: RtNode,
  index: AutolinkIndex,
  already: Set<string>,
  proposed: Set<string>,
  linked: AutolinkCandidate[],
  only?: string,
): RtNode[] {
  const text = node.text!;
  const parts: RtNode[] = [];
  let cursor = 0;
  for (const { start, end, candidate: cand } of index.find(text)) {
    if (only && cand.id !== only) continue;
    if (already.has(cand.id) || proposed.has(cand.id)) continue;
    proposed.add(cand.id);
    linked.push(cand);
    if (start > cursor) parts.push({ ...node, text: text.slice(cursor, start) });
    parts.push({
      type: 'elementChip',
      attrs: { id: cand.id, type: cand.type, label: promotionLabel(text.slice(start, end), cand) },
    });
    cursor = end;
  }
  if (parts.length === 0) return [node];
  if (cursor < text.length) parts.push({ ...node, text: text.slice(cursor) });
  return parts;
}

/** Replace every elementChip node with a plain text node carrying its label. */
export function unlinkRichtext(doc: unknown): { doc: unknown; unlinked: number } {
  if (!doc || typeof doc !== 'object') return { doc, unlinked: 0 };
  const root = structuredClone(doc) as RtNode;
  let n = 0;
  const transform = (node: RtNode): void => {
    if (!Array.isArray(node.content)) return;
    const next: RtNode[] = [];
    for (const child of node.content) {
      if (child.type === 'elementChip' && !isPicture(child.attrs)) {
        n++;
        const label = String(child.attrs?.label ?? '');
        // An empty label would be an invalid PM text node — drop the chip.
        if (label) next.push({ type: 'text', text: label });
        continue;
      }
      transform(child);
      next.push(child);
    }
    node.content = next;
  };
  transform(root);
  return { doc: root, unlinked: n };
}

// ---------------------------------------------------------------------------
// Term linking — every match of ONE chosen word → ONE chosen element
// ---------------------------------------------------------------------------
//
// The find bar's "Link to element" verb. Unlike the autolink transforms above
// this is NOT first-mention: the writer typed the word and picked the target,
// so every occurrence links (a Discord request, 2026-09-03: "search narrative
// text, kinda like a ctrl f, and link all of them to a specific element").
// The automatic link-all stays sparse; the deliberate gesture goes dense.
//
// Matching mirrors the find bar exactly (substring by default, optional
// case-sensitive and whole-word) so what the bar highlights is what links.
// Text already inside a link or chip is never touched. The label is the
// writer's matched text verbatim (THE LABEL LAW, convention #49b).

export interface TermMatchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
}

export interface TermLinkTarget {
  id: string;
  type: string;
}

/**
 * Shrink a match to its non-whitespace core (Titus: a trailing space
 * in the search term was becoming part of the chip label). The surrounding
 * whitespace stays prose; an all-whitespace match links nothing.
 */
export function trimMatchSpan(text: string, from: number, to: number): [number, number] | null {
  let a = from;
  let b = to;
  while (a < b && /\s/.test(text[a])) a++;
  while (b > a && /\s/.test(text[b - 1])) b--;
  return a < b ? [a, b] : null;
}

/**
 * Same scanner the find plugin builds — one shape, two homes kept in step by
 * tests. Accepts several terms (an element's name ∪ aliases): longest first,
 * so "Orc Chief" wins over "orc" where both could match.
 */
export function buildTermScanner(term: string | readonly string[], opts: TermMatchOptions = {}): RegExp | null {
  const terms = (typeof term === 'string' ? [term] : [...term]).filter(t => t.length > 0);
  if (terms.length === 0) return null;
  terms.sort((a, b) => b.length - a.length);
  const escaped = terms.map(escapeRegexLiteral).join('|');
  const pattern = opts.wholeWord ? `\\b(?:${escaped})\\b` : `(?:${escaped})`;
  try {
    return new RegExp(pattern, opts.caseSensitive ? 'g' : 'gi');
  } catch {
    return null;
  }
}

export interface TermLinkMarkdownResult {
  story: string;
  linked: number;
}

/**
 * The typed term as a span source (the find bar's "Link to element" and the
 * compiled view): every non-empty match, trimmed of its edge white space. A
 * fresh copy of the scanner per text, so no `lastIndex` carries between texts.
 */
export function termSpans(term: string | readonly string[], opts: TermMatchOptions = {}): SpanFinder {
  const scanner = buildTermScanner(term, opts);
  if (!scanner) return () => [];
  return text => {
    const re = new RegExp(scanner.source, scanner.flags);
    const spans: Array<[number, number]> = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      const span = trimMatchSpan(text, m.index, m.index + m[0].length);
      if (span) spans.push(span);
    }
    return spans;
  };
}

export interface MarkdownSpanOptions {
  /** Drop a span whose text a markdown label cannot hold and give back (`[`, `]`, `\`; conv. 197). */
  safeLabels: boolean;
}

/** How the mentions path reads a markdown story, in its count and its write alike. */
export const MENTIONS_MARKDOWN: Readonly<MarkdownSpanOptions> = Object.freeze({ safeLabels: true });
/** The find bar's "Link to element": the writer chose the term, so its span is written escaped (`labelFromSpan`). */
const TERM_MARKDOWN: Readonly<MarkdownSpanOptions> = Object.freeze({ safeLabels: false });

/**
 * NO LINK INSIDE A LINK (1.125.34), on every markdown path: a span that overlaps
 * a link the grammar reads (`markdownLinkSpans`: an escaped label, a balanced
 * one and a titled target included, which neither the SDK's finder nor a
 * pattern of brackets saw), or that splits a backslash escape (it would
 * escape the link's own bracket), is passed over. Made once per story.
 */
function markdownPassesOver(story: string): (from: number, to: number) => boolean {
  const links = markdownLinkSpans(story);
  return (from, to) => {
    if (splitsEscape(story, from, to)) return true;
    // The links are in order and none overlaps the next: only the last one that starts before `to` can reach `from`.
    let lo = 0;
    let hi = links.length - 1;
    let at = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (links[mid].start < to) { at = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return at !== -1 && links[at].end > from;
  };
}

/**
 * The spans of a markdown story a link may be written over: the source's
 * spans, less those inside a link or splitting an escape, and less those
 * `opts` drops. One reader for the count and the write, so the number shown
 * is the number written.
 */
export function findSpansMarkdown(story: string, spansOf: SpanFinder, opts: MarkdownSpanOptions): Array<[number, number]> {
  if (!story) return [];
  const passedOver = markdownPassesOver(story);
  return spansOf(story, MARKDOWN_TEXT).filter(([a, b]) =>
    !passedOver(a, b) && !(opts.safeLabels && markdownCannotLinkAt(story, a, b)));
}

/**
 * Every unprotected, whitespace-trimmed match of `term` in a markdown story,
 * as [from, to) offsets. Existing links are protected. The span finder behind
 * {@link linkTermMarkdown}.
 */
export function findTermSpansMarkdown(
  story: string,
  term: string | readonly string[],
  opts: TermMatchOptions = {},
): Array<[number, number]> {
  return findSpansMarkdown(story, overReading(termSpans(term, opts)), TERM_MARKDOWN);
}

/** Chip EVERY unprotected match of `term` in a markdown story to `target`. */
export function linkTermMarkdown(
  story: string,
  term: string | readonly string[],
  target: TermLinkTarget,
  opts: TermMatchOptions = {},
): TermLinkMarkdownResult {
  return linkSpansMarkdown(story, overReading(termSpans(term, opts)), target, TERM_MARKDOWN);
}

/**
 * The find bar's term over a markdown story is matched against what the story
 * reads as (`readingOf`), as the compiled view the writer searched draws it:
 * after an unlink, a name spelled "A < B" sits in the story escaped, and only
 * the reading holds the term. Each span goes back to the story's own offsets
 * with its escapes inside it, and `labelFromSpan` writes them as read.
 */
function overReading(spansOf: SpanFinder): SpanFinder {
  return (story, options) => {
    if (!story.includes('\\')) return spansOf(story, options);
    const r = readingOf(story);
    return spansOf(r.text, options)
      .filter(([a, b]) => b > a)
      .map(([a, b]): [number, number] => [r.from[a], r.to[b - 1]]);
  };
}

/**
 * Chip every span `findSpansMarkdown` keeps in a markdown story to `target`;
 * the label is the story's own text, escaped (`labelFromSpan`: a bare `[`,
 * `]` or backslash gains its escape, so the label reads as the prose did).
 */
export function linkSpansMarkdown(
  story: string,
  spansOf: SpanFinder,
  target: TermLinkTarget,
  opts: MarkdownSpanOptions,
): TermLinkMarkdownResult {
  const spans = findSpansMarkdown(story, spansOf, opts);
  if (spans.length === 0) return { story, linked: 0 };

  let out = story;
  for (let i = spans.length - 1; i >= 0; i--) {
    const [from, to] = spans[i];
    out = out.slice(0, from)
      + `[${labelFromSpan(story.slice(from, to))}](${owLinkHref(target.type, target.id)})`
      + out.slice(to);
  }
  return { story: out, linked: spans.length };
}

export interface TermLinkRichtextResult {
  doc: unknown;
  linked: number;
}

/**
 * The sidecar half of {@link linkTermMarkdown}: every match inside a text
 * node becomes an elementChip; chips already in the doc are atoms and are
 * never entered. Returns a new doc; the input is never mutated.
 */
export function linkTermRichtext(
  doc: unknown,
  term: string | readonly string[],
  target: TermLinkTarget,
  opts: TermMatchOptions = {},
): TermLinkRichtextResult {
  if (!buildTermScanner(term, opts)) return { doc, linked: 0 };
  return linkSpansRichtext(doc, termSpans(term, opts), target);
}

/**
 * Chip every span of each text node to `target` in a sidecar doc. A text
 * node inside a web link is left alone, and so is a code block (a block kept
 * as typed is one); any other node is recursed into, and
 * a chip, which has no content, is never entered. Returns a new doc; the
 * input is never mutated.
 */
export function linkSpansRichtext(
  doc: unknown,
  spansOf: SpanFinder,
  target: TermLinkTarget,
): TermLinkRichtextResult {
  if (!doc || typeof doc !== 'object') return { doc, linked: 0 };
  const root = structuredClone(doc) as RtNode;
  let linked = 0;

  const splitOne = (node: RtNode): RtNode[] => {
    const text = node.text!;
    const parts: RtNode[] = [];
    let cursor = 0;
    for (const [from, to] of spansOf(text)) {
      if (from < cursor) continue;
      if (from > cursor) parts.push({ ...node, text: text.slice(cursor, from) });
      parts.push({ type: 'elementChip', attrs: { id: target.id, type: target.type, label: text.slice(from, to) } });
      linked++;
      cursor = to;
    }
    if (parts.length === 0) return [node];
    if (cursor < text.length) parts.push({ ...node, text: text.slice(cursor) });
    return parts;
  };

  const transform = (n: RtNode): void => {
    if (!Array.isArray(n.content)) return;
    const next: RtNode[] = [];
    for (const child of n.content) {
      if (child.type === 'text' && typeof child.text === 'string' && child.text.length > 0 && !inWebLink(child)) {
        next.push(...splitOne(child));
      } else if (child.type === CODE_BLOCK) {
        next.push(child); // it holds no chip: the word would be gone from the story
      } else {
        transform(child);
        next.push(child);
      }
    }
    n.content = next;
  };
  transform(root);
  return { doc: root, linked };
}
