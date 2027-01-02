/**
 * Who has written of somebody before their page was made (Atlas 1.173.0, DESIGN_WRITING "Already mentioned"), pure: the
 * elements whose own texts hold this one's name while nothing links the two, each with the sentence it stands in.
 * Nothing is written by it, and nothing goes into anybody's sentence.
 *
 * A name of one word is taken only as it is written, its capital and all, and not where it merely begins a sentence:
 * whoever makes a Rose must not get every rose. A name of several words is found anywhere and in any case. In a script
 * that has no capitals the whole word counts.
 */
import type { Element } from './types';
import { excerpt } from './excerpt';
import { around, sentenceAt } from './first-sentence';
import { newestEditFirst } from './guide';
import { buildAutolinkIndex, elementSpans, MARKDOWN_TEXT } from './prose-autolink';
import { playNarrativeIds } from './records';
import { isProposed } from './review-mark';
import { isOrdinary } from './short-page';
import { countedElements } from './strand-journey';
import { incomingOf, linksOf } from './world-links';
import { scalarKindsFor } from '../editor/field-schema';
import { isKnownOf } from '../sync/known-of';

/** At most this many lines before "and 4 more". */
export const WRITTEN_SHOWN = 3;
/** A line's words, the name among them. */
export const WRITTEN_WORDS = 90;
/** All the texts read for one page, in characters, the ones touched last first. */
const MOST_READ = 200_000;
/** What stands this far before and after a name is read for its sentence. */
const ROUND = 600;

export interface WrittenOf { id: string; words: string; /** Where in the words the name stands. */ name: { start: number; end: number } }

/** What a first word may stand behind: marks and spaces. */
const PASSED = '[\\s*_~>#|]*$';
/**
 * Just before a sentence's first word: the text's start, a line's (with its list sign or a speaker's dash), an end, a
 * bracket, or an opening quote, which no letter stands before: the sign in "d'Anna" opens nothing.
 */
const BEGINS = new RegExp(`(?:^|[\\n\\r!?\\u2026:([\\u00bf\\u00a1|]|[.]|(?:^|[^\\p{L}\\p{N}])["'\\u201c\\u201d\\u201e\\u2018\\u2019\\u00ab\\u00bb]|(?:^|\\n)[ \\t]*(?:[-+*\\u2022\\u2013\\u2014]|\\d{1,9}[.)]))${PASSED}`, 'u');
/** A point that ends no sentence: after an initial, or a title before a name. */
const TITLE = new RegExp(`(?:^|[^\\p{L}])(?:\\p{Lu}|Dr|Mr|Mrs|Ms|Mx|St|Ste|Sr|Jr|Prof|Capt|Sgt|Lt|Col|Gen|Maj|Rev|Hon|Fr|Mme|Mlle|Hr|Sra|Dra)[.]\\s+$`, 'u');

const oneWord = (name: string): boolean => !/\s/.test(name.trim());
/** Georgian has capitals in a computer and none in anybody's text. */
const hasCase = (s: string): boolean => s.toLowerCase() !== s.toUpperCase() && !/\p{Script=Georgian}/u.test(s);
const hasCapital = (s: string): boolean => s !== s.toLowerCase();

/** A name of several words, or of one spelled as it is, with its capital. */
function isSpelled(el: Element, found: string): boolean {
  if (!oneWord(found) || !hasCase(found)) return true;
  const names = [el.name, ...(Array.isArray(el.atlas_aliases) ? el.atlas_aliases : [])].filter((n): n is string => typeof n === 'string').map(n => n.trim());
  return names.includes(found) && hasCapital(found);
}

/** Whether what stands there is this name, and no common word that is spelled the same. */
function isThem(el: Element, text: string, start: number, end: number): boolean {
  const found = text.slice(start, end);
  if (!isSpelled(el, found)) return false;
  if (!oneWord(found) || !hasCase(found)) return true;
  // Where the text is cut for this look, no line begins: a letter stands for what is before it.
  const before = `${start > 40 ? 'x' : ''}${text.slice(Math.max(0, start - 40), start)}`;
  return TITLE.test(before) || !BEGINS.test(before);
}

const bearsAName = (e: Element): boolean => e.type !== 'zone' && e.type !== 'pin' && e.type !== 'marker';
/**
 * The names a line is read for, one list for each list of elements. Somebody known of only by name or held for review is
 * found too: whoever reads the answer leaves them out, and nobody with a shorter name stands in for them. But where
 * somebody who is there bears that very name, it is theirs.
 */
const named = new WeakMap<readonly Element[], readonly Element[]>();
export function namesOf(all: readonly Element[]): readonly Element[] {
  let some = named.get(all);
  if (!some) {
    const key = (e: Element): string => String(e.name ?? '').trim().toLowerCase();
    const real = new Set(bearersOf(all).map(key));
    some = all.filter(e => bearsAName(e) && (!(isProposed(e) || isKnownOf(e)) || !real.has(key(e))));
    named.set(all, some);
  }
  return some;
}

/** Names that are also how a question begins. */
export const OPENS_A_QUESTION = /^(?:will|may|can|art|dare|might|must|should|could|would|shall|do|does|did|is|are|am|was|were|has|have|had|who|whose|whom|what|which|when|where|why|how)$/i;

/** May this be them, where somebody is asked and can say no? One word counts where it begins the sentence too, but for one a question begins with. */
export const couldBeThem = (el: Element, found: string): boolean => isSpelled(el, found) && !OPENS_A_QUESTION.test(found);

/**
 * Whom and what a short text of somebody's own names, each once, with how long the name is as it stands there. Not
 * Markdown: a line typed into a field (`core/find-out.ts`). Such a line often begins with whom it is about ("Odo: what
 * does he hide?"), so here one word counts there too, but for one a question begins with ("Will he come?").
 */
export function namedIn(text: string, all: readonly Element[]): { el: Element; length: number }[] {
  const byId = new Map(all.map(e => [e.id, e] as const));
  const out = new Map<string, { el: Element; length: number }>();
  for (const { start, end, candidate } of buildAutolinkIndex(namesOf(all)).find(text)) {
    const el = byId.get(candidate.id);
    const found = text.slice(start, end);
    if (!el || !(isThem(el, text, start, end) || couldBeThem(el, found))) continue;
    const length = [...found].length;
    if (length > (out.get(el.id)?.length ?? 0)) out.set(el.id, { el, length });
  }
  return [...out.values()];
}

/** Everything that links with this one already, either way, or through a Relation. */
export function linkedWith(el: Element, all: readonly Element[]): Set<string> {
  const near = new Set([...linksOf(el, all).map(l => l.target), ...(incomingOf(all).get(el.id)?.keys() ?? [])]);
  const byId = new Map(all.map(e => [e.id, e] as const));
  for (const id of [...near]) {
    const rel = byId.get(id);
    if (rel?.type === 'relation') for (const l of linksOf(rel, all)) near.add(l.target);
  }
  return near;
}

/** The texts of an element somebody writes sentences in, Description first. */
function textsOf(el: Element): string[] {
  const rec = el as unknown as Record<string, unknown>;
  const fields = ['description', ...[...scalarKindsFor(el.type)].filter(([f, kind]) => kind === 'text' && !NOT_PROSE.has(f)).map(([f]) => f)];
  return [...new Set(fields)].map(f => rec[f]).filter((t): t is string => typeof t === 'string' && t.length > 0);
}
const NOT_PROSE: ReadonlySet<string> = new Set(['name', 'supertype', 'subtype', 'image_url', 'description', 'atlas_aliases']);

/**
 * The world as names are told apart in it, one for each list of elements: without the areas, since a Location and the
 * Zone drawn for it bear one name, and without what nobody has taken or one only knows of.
 */
const bearers = new WeakMap<readonly Element[], readonly Element[]>();
export function bearersOf(all: readonly Element[]): readonly Element[] {
  let some = bearers.get(all);
  if (!some) { some = all.filter(e => e.type !== 'zone' && !isProposed(e) && !isKnownOf(e)); bearers.set(all, some); }
  return some;
}

/** The first place in a text where it is them, in its sentence; null for none. */
function lineIn(el: Element, text: string, all: readonly Element[]): { words: string; name: { start: number; end: number } } | null {
  const spans = elementSpans(el)!;
  for (const [start, end] of spans(text, MARKDOWN_TEXT)) {
    if (!isThem(el, text, start, end)) continue;
    const from = Math.max(0, start - ROUND);
    const piece = text.slice(from, end + ROUND);
    // A longer name holds it ("Bram Tolley" for a Bram), or two bear it: then it is not theirs to say.
    if (!buildAutolinkIndex(bearersOf(all)).find(piece, MARKDOWN_TEXT).some(f => f.candidate.id === el.id && f.start === start - from)) continue;
    const [a, b] = sentenceAt(piece, start - from);
    // As somebody reads it, a link its words and a mark none; the name is looked for again in that.
    const words = excerpt(piece.slice(a, b), ROUND * 3);
    const found = excerpt(text.slice(start, end), 300);
    const same = spans(words).filter(([s, e]) => words.slice(s, e) === found);
    // "Will you ask Will?": the one that is them. Behind a title it may begin what is shown.
    const at = same.find(([s, e]) => isThem(el, words, s, e)) ?? same[same.length - 1];
    if (!at) continue;
    const cut = around(words, at[0], at[1], WRITTEN_WORDS);
    const ends = cut.at + at[1] - at[0];
    return ends <= cut.text.length ? { words: cut.text, name: { start: cut.at, end: ends } } : null;
  }
  return null;
}

/** Everybody who has written of this one, the last touched first, one line each; of what a person made, so no proposal. `kept`: what is kept in this browser alone. */
export function writtenOf(el: Element, all: readonly Element[], kept: (id: string) => boolean): WrittenOf[] {
  if (!elementSpans(el) || kept(el.id)) return [];
  const out: WrittenOf[] = [];
  let left = MOST_READ;
  let linked: Set<string> | null = null;
  const played = playNarrativeIds(all);
  for (const e of countedElements(all, kept).sort(newestEditFirst)) {
    if (e.id === el.id || !isOrdinary(e, all, played)) continue;
    for (const text of textsOf(e)) {
      if (left <= 0) return out;
      const line = lineIn(el, text.slice(0, left), all);
      left -= text.length;
      if (!line) continue;
      linked ??= linkedWith(el, all);
      if (!linked.has(e.id)) out.push({ id: e.id, ...line });
      break;
    }
  }
  return out;
}
