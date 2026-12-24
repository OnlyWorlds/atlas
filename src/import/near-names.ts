/**
 * A new name that may be somebody who is here already under another: "Radio room flask" beside "Tea flask". Atlas
 * cannot know it, so the review only says whom it holds, and the person decides. Pure.
 *
 * A thing is near one of its kind when both are the same word at heart: the last one before an "of" or an "at"
 * (flask and flask; in "the watch of Kallipolis" it is the watch). A person is near one of the same first name,
 * since a family shares its last. Two that both say whose or where, and differ in it, are two (the mint of Himera,
 * the mint of Selinous). A word that more than a few of the kind carry says nothing: it is the world's
 * habit. Counted on a world of 5,700 such names: it
 * speaks for one in a hundred.
 */
import type { Element, ElementType } from '../core/types';
import { normName } from './normalize';

/** Named by what they are about, so two that share a word are two: never said of these. */
const NOT_SAID: ReadonlySet<ElementType> = new Set<ElementType>(['event', 'narrative', 'relation', 'law', 'map', 'pin', 'marker', 'zone', 'phenomenon', 'language']);
/** More of a kind than this on one word, and it says nothing. */
const COMMON = 3;
/** What follows one of these says whose, or where. */
const THEN = /\s(?:of|at|in|on|by|from|for|under|below|above|near|with|de|du|des|del|von|vom|zu|am|im)\s/u;
/** Before a person's own name. */
const TITLES = new Set(['the', 'old', 'young', 'lord', 'lady', 'sir', 'dame', 'king', 'queen', 'prince', 'princess', 'saint', 'father', 'mother', 'brother', 'sister', 'uncle', 'aunt', 'captain', 'master', 'mistress']);

function heart(type: ElementType, name: string): string {
  const words = normName(name).split(THEN)[0].replace(/['’]s\b/gu, '').split(/[^\p{L}\p{M}]+/u).filter(w => [...w].length > 2);
  return (type === 'character' || type === 'creature' ? words.find(w => !TITLES.has(w)) : words[words.length - 1]) ?? '';
}

export type NearNames = (type: ElementType, name: string) => Element[];

/** Asks of the elements that are here; built once, then one look per name. */
export function nearNames(existing: readonly Element[]): NearNames {
  const byHeart = new Map<string, Element[]>();
  for (const e of existing) {
    if (NOT_SAID.has(e.type) || typeof e.name !== 'string') continue;
    const h = heart(e.type, e.name);
    if (!h) continue;
    const list = byHeart.get(`${e.type}|${h}`);
    if (list) list.push(e); else byHeart.set(`${e.type}|${h}`, [e]);
  }
  return (type, name) => {
    const h = NOT_SAID.has(type) ? '' : heart(type, name);
    const here = h ? byHeart.get(`${type}|${h}`) : undefined;
    if (!here || here.length > COMMON) return [];
    const same = normName(name);
    const [, ...mine] = same.split(THEN);
    return here.filter(e => {
      const [, ...theirs] = normName(e.name).split(THEN);
      return normName(e.name) !== same && !(mine.length && theirs.length && mine.join(' ') !== theirs.join(' '));
    });
  };
}
