/**
 * "Is “the West Light” the one you already have?" (Atlas 1.185.0, DESIGN_HOME), pure: a text somebody wrote on Home names
 * somebody or something that is in the world already, and nothing ties the two. The name is found as "Already mentioned"
 * finds it (`written-of.ts`), the other way round; a yes makes that name a link where it stands, its words unchanged.
 *
 * Nothing is asked where more than one could be meant ("the Rose", with a Rose and an inn called The Rose), nor of an
 * area, of one that is hidden, held for review, known of by name only or kept in this browser alone: a link would carry
 * its id into a text that others read.
 */
import { isRoomElement } from '@onlyworlds/sdk';
import { isHiddenMark } from './hidden-mark';
import { buildAutolinkIndex, elementSpans, findSpansMarkdown, linkSpansMarkdown, MARKDOWN_TEXT, MENTIONS_MARKDOWN } from './prose-autolink';
import { isProposed } from './review-mark';
import { isOrdinary, SMALL_WORLD } from './short-page';
import { countedElements } from './strand-journey';
import type { Element } from './types';
import { isKnownOf } from '../sync/known-of';
import { textLinksOf } from './world-links';
import { couldBeThem, linkedWith, namesOf } from './written-of';

export interface SameOne {
  /** Whose text it is, and whom or what it names. */
  id: string;
  other: string;
  /** The name as it stands in the text, and where. */
  words: string;
  start: number;
  end: number;
  /** The text it was read in: a press writes only into this one. */
  text: string;
}

/** A longer text is a page of its own, with a link button over it. */
const MOST_READ = 4000;
/** A name further on stands out of sight in the few lines a box shows. */
const MOST_IN = 400;
const ARTICLE = /^(?:the|an?)\s+/i;
const AFTER_ARTICLE = /(?:^|[^\p{L}\p{N}])(?:the|an?)\s+$/iu;
/** What a name finder passes over, though its name may hold another's: "The Rose War" is no Rose. */
const TITLED: ReadonlySet<string> = new Set(['zone', 'map', 'narrative']);

const bareName = (name: string): string => name.trim().replace(ARTICLE, '').toLowerCase();
const namesIn = (e: Element): string[] => [e.name, ...(Array.isArray(e.atlas_aliases) ? e.atlas_aliases : [])].filter((n): n is string => typeof n === 'string');

/** With an article, "the Rose" is a Rose as well as The Rose: is there another it could be? */
function couldBeAnother(other: Element, text: string, start: number, words: string, there: readonly Element[]): boolean {
  if (!ARTICLE.test(words) && !AFTER_ARTICLE.test(text.slice(Math.max(0, start - 8), start))) return false;
  const bare = bareName(words);
  return there.some(e => e.id !== other.id && namesIn(e).some(n => bareName(n) === bare));
}

/** Does it stand inside the longer name of an area, a map or a story? */
const insideTitle = (text: string, start: number, end: number, all: readonly Element[]): boolean => all.some(e => TITLED.has(e.type)
  && namesIn(e).some(n => n.trim().length > end - start) && (elementSpans(e)?.(text, MARKDOWN_TEXT) ?? []).some(([a, b]) => a <= start && b >= end && b - a > end - start));

/** In the browser's record of Home's lines (`strand-lines.ts`): answered with No. */
export const sameOneKey = (q: Pick<SameOne, 'id' | 'other'>): string => `one:${q.id}:${q.other}`;

/** Is the world one where Home asks this? */
export const asksSameOne = (all: readonly Element[], kept: (id: string) => boolean): boolean => countedElements(all, kept).length <= SMALL_WORLD;

/** The first name in this one's text to be asked about; null for none. `away`: what was answered with No. */
export function sameOneIn(el: Element, all: readonly Element[], kept: (id: string) => boolean, away: readonly string[]): SameOne | null {
  const text = el.description;
  if (typeof text !== 'string' || text.trim() === '' || text.length > MOST_READ || el.type === 'narrative' || kept(el.id)) return null;
  // Those held for review or known of by name only are found too, so that no shorter name stands in for them.
  const there = namesOf(all);
  const index = buildAutolinkIndex(there);
  const found = index.find(text, MARKDOWN_TEXT);
  if (found.length === 0) return null;
  const byId = new Map(there.map(e => [e.id, e] as const));
  const open = new Set(findSpansMarkdown(text, () => found.map(f => [f.start, f.end] as [number, number]), MENTIONS_MARKDOWN).map(([a]) => a));
  let tied: Set<string> | null = null;
  for (const { start, end, candidate } of found) {
    const other = byId.get(candidate.id);
    const words = text.slice(start, end);
    if (!other || other.id === el.id || start >= MOST_IN || !open.has(start)) continue;
    if (kept(other.id) || isHiddenMark(other) || isProposed(other) || isKnownOf(other) || isRoomElement(other) || !isOrdinary(other, all)) continue;
    if (away.includes(sameOneKey({ id: el.id, other: other.id })) || !couldBeThem(other, words)) continue;
    if (couldBeAnother(other, text, start, words, there) || insideTitle(text, start, end, all)) continue;
    if (!tied) {
      const texts = textLinksOf(all);
      tied = new Set([...linkedWith(el, all), ...(texts.get(el.id) ?? []), ...[...texts].filter(([, to]) => to.has(el.id)).map(([from]) => from)]);
    }
    if (!tied.has(other.id)) return { id: el.id, other: other.id, words, start, end, text };
  }
  return null;
}

/** The text with that name a link; null where none can stand there. */
export function linkedSameOne(q: SameOne, type: string): string | null {
  const out = linkSpansMarkdown(q.text, () => [[q.start, q.end]], { type, id: q.other }, MENTIONS_MARKDOWN);
  return out.linked === 1 ? out.story : null;
}
