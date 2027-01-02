/**
 * What an element grew from (`x_grew_from`, the standard's grew-from profile, serial 183; Atlas 1.180.0), for its page:
 * the SDK's reader (`grewFrom`) says which seeds count, this says them as a sentence, and the way back, what grew from
 * this one. Pure; the page draws it (`middle/element-detail-grew.ts`).
 *
 * Atlas holds what its own person may see, so a seed that is hidden or still a proposal is read, as its page is. An
 * entry the reader leaves out is left out here without a word, for it may be one this person may not see.
 */
import { grewFrom, type OwGrewFrom, type OwSeedElsewhere, type OwSeedHere } from '@onlyworlds/sdk';
import { capitalise } from './type-words';
import type { Element } from './types';

export const GREW_FROM = 'x_grew_from';

/** A stretch of the sentence: words, somebody's own words, a seed in this world by its name, or a link out of it. */
export type GrewPiece =
  | { kind: 'words'; text: string }
  | { kind: 'theirs'; text: string }
  | { kind: 'element'; id: string }
  | { kind: 'link'; text: string; href: string };

/** More than anybody reads in a line; what stands in the file is not cut. */
const MOST = 600;
/** The part stands before the source, and the page shows two lines: a long one is cut, so that the source is not. */
const PART_MOST = 80;
function short(text: string, most = MOST): string {
  const all = [...text.slice(0, most * 2 + 2)];
  return all.length > most ? `${all.slice(0, most).join('').trimEnd()}…` : text;
}

interface Read { world: object; grew: OwGrewFrom; back: Map<string, string[]> }
const read = new WeakMap<readonly Element[], Read>();

const carries = (e: Element): boolean => Array.isArray((e as unknown as Record<string, unknown>)[GREW_FROM]);

/** One reading for each list of elements Atlas holds: a page is drawn often, and most worlds have no such line. */
function readingOf(world: object, elements: readonly Element[]): Read | null {
  const had = read.get(elements);
  if (had?.world === world) return had;
  const those = elements.filter(carries);
  if (those.length === 0) return null;
  const grew = grewFrom(world, elements, { hidden: true, proposed: true });
  const back = new Map<string, string[]>();
  for (const e of those) for (const seed of grew.of(e.id)) {
    if (!('element' in seed)) continue;
    const to = back.get(seed.element.id);
    if (!to) back.set(seed.element.id, [e.id]); else if (!to.includes(e.id)) to.push(e.id);
  }
  const now = { world, grew, back };
  read.set(elements, now);
  return now;
}

/** What `id` grew from, a sentence for each seed, in pieces; null where nobody has said anything this person may read. */
export function grewSentence(world: object, elements: readonly Element[], id: string): GrewPiece[] | null {
  const seeds = readingOf(world, elements)?.grew.of(id) ?? [];
  if (seeds.length === 0) return null;
  return seeds.flatMap((seed, i): GrewPiece[] => [...(i === 0 ? [] : [words(' ')]), ...saySeed(seed)]);
}

const words = (text: string): GrewPiece => ({ kind: 'words', text });
const theirs = (text: string): GrewPiece => ({ kind: 'theirs', text });

/**
 * "The one question she asks grew from Rose." The part is a piece of this element, so it is what grew, and comes first;
 * after the source it read as the source's. Whose it is stands in brackets, for a drawing's maker and a sentence's speaker alike.
 */
function saySeed(seed: OwSeedHere | OwSeedElsewhere): GrewPiece[] {
  const part = seed.part?.replace(/[.\s]+$/, '');
  const out = part ? [theirs(capitalise(short(part, PART_MOST))), words(' grew from ')] : [words('Grew from ')];
  if ('element' in seed) return [...out, { kind: 'element', id: seed.element.id }, words('.')];
  const what = short(seed.what);
  out.push(seed.at && 'press' in seed.at ? { kind: 'link', text: what, href: seed.at.press } : theirs(what));
  if (seed.by) out.push(words(' ('), theirs(short(seed.by)), words(')'));
  if (seed.words) return [...out, words(': \u201c'), theirs(short(seed.words)), words(/[.!?\u2026]$/.test(seed.words) ? '\u201d' : '.\u201d')];
  return /[.!?\u2026]$/.test(what) && !seed.by ? out : [...out, words('.')];
}

/** The elements that say they grew from `id`, in the order the world holds them. */
export function grownFrom(world: object, elements: readonly Element[], id: string): string[] {
  return readingOf(world, elements)?.back.get(id) ?? [];
}
