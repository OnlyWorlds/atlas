/**
 * What an element grew from (`x_grew_from`, the standard's grew-from profile, serial 183; Atlas 1.180.0), for its page:
 * the SDK's reader (`grewFrom`) says which seeds count, this says them as a sentence, and the way back, what grew from
 * this one. Pure; the page draws it (`middle/element-detail-grew.ts`).
 *
 * Atlas holds what its own person may see, so a seed that is hidden or still a proposal is read, as its page is. An
 * entry the reader leaves out is left out here without a word, for it may be one this person may not see.
 */
import { elementAddress, grewFrom, parseOwLink, type OwSeedElsewhere, type OwSeedHere } from '@onlyworlds/sdk';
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

/** As many as anybody reads; a file may hold thousands. */
const SEEDS_MOST = 10;

interface Read { world: string; back: Map<string, string[]>; /** What each said, its first few: a page is drawn often. */ said: Map<string, Seed[]> }
type Seed = OwSeedHere | OwSeedElsewhere;
const read = new WeakMap<readonly Element[], Read>();

const carries = (e: Element): boolean => Array.isArray((e as unknown as Record<string, unknown>)[GREW_FROM]);

/** One reading for each list of elements Atlas holds: a page is drawn often, and most worlds have no such line. */
function readingOf(world: string, elements: readonly Element[]): Read | null {
  const had = read.get(elements);
  if (had?.world === world) return had;
  const those = elements.filter(carries);
  if (those.length === 0) return null;
  const grew = grewFrom({ id: world }, elements, { hidden: true, proposed: true });
  const back = new Map<string, string[]>();
  const said = new Map<string, Seed[]>();
  for (const e of those) {
    const seeds = grew.of(e.id);
    said.set(e.id, seeds.slice(0, SEEDS_MOST));
    for (const id of new Set(seeds.flatMap(s => ('element' in s ? [s.element.id] : [])))) {
      const to = back.get(id);
      if (to) to.push(e.id); else back.set(id, [e.id]);
    }
  }
  const now = { world, back, said };
  read.set(elements, now);
  return now;
}

/** What `id` grew from, a sentence for each seed, in pieces; null where nobody has said anything this person may read. */
export function grewSentence(world: string, elements: readonly Element[], id: string): GrewPiece[] | null {
  const seeds = readingOf(world, elements)?.said.get(id) ?? [];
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
  // Cut before it is trimmed: a stranger's text may be a million dots.
  const part = seed.part ? short(seed.part, PART_MOST).replace(/[.\s]+$/, '') : '';
  const out = part ? [theirs(capitalise(part)), words(' grew from ')] : [words('Grew from ')];
  if ('element' in seed) return [...out, { kind: 'element', id: seed.element.id }, words('.')];
  const what = short(seed.what);
  const href = seed.at && 'press' in seed.at ? pressOf(seed.at.press) : null;
  out.push(href ? { kind: 'link', text: what, href } : theirs(what));
  if (seed.by) out.push(words(' ('), theirs(short(seed.by)), words(')'));
  if (seed.words) {
    const said = short(unquoted(seed.words));
    return [...out, words(': \u201c'), theirs(said), words(/[.!?\u2026]$/.test(said) ? '\u201d' : '.\u201d')];
  }
  return /[.!?\u2026]$/.test(what) && !seed.by ? out : [...out, words('.')];
}

/** An element of another world has its page on the site; no browser opens `ow://`. */
function pressOf(at: string): string | null {
  if (!at.toLowerCase().startsWith('ow://')) return at;
  try {
    const { world, type, id } = parseOwLink(at);
    return world ? elementAddress({ form: 'human', world, type, id }) : null;
  } catch { return null; }
}

/** Somebody's words without the quotation marks they were written down in: the sentence has its own. */
const unquoted = (text: string): string => /^["\u201c\u201e\u00ab](?=\S)([^"\u201c\u201d\u201e\u00ab\u00bb]{1,4000})["\u201d\u201c\u00bb]\.?$/.exec(text)?.[1] ?? text;

/** The elements that say they grew from `id`, in the order the world holds them. */
export function grownFrom(world: string, elements: readonly Element[], id: string): string[] {
  return readingOf(world, elements)?.back.get(id) ?? [];
}
