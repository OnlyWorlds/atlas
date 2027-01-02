/**
 * "Is “the West Light” the one you already have?" (Atlas 1.185.0, DESIGN_HOME), pure: a text somebody wrote on Home names
 * somebody or something that is in the world already, and nothing ties the two. The name is found as "Already mentioned"
 * finds it (`written-of.ts`), the other way round; a yes makes that name a link where it stands, its words unchanged.
 *
 * Nothing is asked where more than one could be meant ("the Rose", with a Rose and an inn called The Rose), nor of an
 * area, of one that is hidden, held for review, known of by name only or kept in this browser alone: a link would carry
 * its id into a text that others read.
 */
import { isHiddenMark } from './hidden-mark';
import { buildAutolinkIndex, findSpansMarkdown, linkSpansMarkdown, MARKDOWN_TEXT, MENTIONS_MARKDOWN } from './prose-autolink';
import { isOrdinary, SMALL_WORLD } from './short-page';
import { countedElements } from './strand-journey';
import type { Element } from './types';
import { textLinksOf } from './world-links';
import { bearersOf, couldBeThem, linkedWith } from './written-of';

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
const ARTICLE = /^(?:the|an?)\s+/i;

/** In the browser's record of Home's lines (`strand-lines.ts`): answered with No. */
export const sameOneKey = (q: Pick<SameOne, 'id' | 'other'>): string => `one:${q.id}:${q.other}`;

/** Is the world one where Home asks this? */
export const asksSameOne = (all: readonly Element[], kept: (id: string) => boolean): boolean => countedElements(all, kept).length <= SMALL_WORLD;

/** The first name in this one's text to be asked about; null for none. `away`: what was answered with No. */
export function sameOneIn(el: Element, all: readonly Element[], kept: (id: string) => boolean, away: readonly string[]): SameOne | null {
  const text = el.description;
  if (typeof text !== 'string' || text.trim() === '' || text.length > MOST_READ || el.type === 'narrative' || kept(el.id)) return null;
  const there = bearersOf(all);
  const index = buildAutolinkIndex(there);
  const found = index.find(text, MARKDOWN_TEXT);
  if (found.length === 0) return null;
  const byId = new Map(there.map(e => [e.id, e] as const));
  const open = new Set(findSpansMarkdown(text, () => found.map(f => [f.start, f.end] as [number, number]), MENTIONS_MARKDOWN).map(([a]) => a));
  let tied: Set<string> | null = null;
  for (const { start, end, candidate } of found) {
    const other = byId.get(candidate.id);
    const words = text.slice(start, end);
    if (!other || other.id === el.id || !open.has(start) || kept(other.id) || isHiddenMark(other) || !isOrdinary(other, all)) continue;
    if (away.includes(sameOneKey({ id: el.id, other: other.id })) || !couldBeThem(other, words)) continue;
    const bare = words.replace(ARTICLE, '');
    if (bare !== words && index.find(bare).some(f => f.start === 0 && f.end === bare.length && f.candidate.id !== other.id)) continue;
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
