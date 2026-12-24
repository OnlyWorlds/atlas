/**
 * A new name that may be somebody who is here already under another: "Radio room flask" beside "Tea flask". Atlas
 * cannot know it, so the review only says whom it holds, and the person decides. Pure.
 *
 * A thing is near one of its kind when both are the same word at heart: the last one before an "of" or an "at"
 * (flask and flask; in "the watch of Kallipolis" it is the watch). A person is near one of the same first name,
 * since a family shares its last; but two whose last words are there and differ are two (John Smith, John Brown).
 * Two that both say whose or where, and differ in it, are two (the mint of Himera,
 * the mint of Selinous). A word that more than a few of the kind carry says nothing: it is the world's
 * habit. Counted on a world of 5,700 such names it
 * speaks for one in a hundred, and among 118 people of four old novels for nobody.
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

interface Read { heart: string; last: string; whose: string; same: string }

/** A name taken apart once, so a very long one held here costs its length once and not at every question. */
function read(type: ElementType, name: string): Read {
  const same = normName(name.normalize('NFC'));
  const [what, ...whose] = same.split(THEN);
  const words = what.replace(/['’]s\b/gu, '').split(/[^\p{L}\p{M}]+/u).filter(w => [...w].length > 2);
  const person = type === 'character' || type === 'creature';
  const heart = (person ? words.find(w => !TITLES.has(w)) : words[words.length - 1]) ?? '';
  const last = words[words.length - 1] ?? '';
  return { heart, last: person && last !== heart ? last : '', whose: whose.join(' '), same };
}

export type NearNames = (type: ElementType, name: string) => Element[];

/** Asks of the elements that are here, but those `known` to the import already; built once, then one look per name. */
export function nearNames(existing: readonly Element[], known: ReadonlySet<string> = new Set()): NearNames {
  const byHeart = new Map<string, Array<Read & { el: Element }>>();
  for (const el of existing) {
    if (NOT_SAID.has(el.type) || typeof el.name !== 'string') continue;
    const r = read(el.type, el.name);
    if (!r.heart) continue;
    const list = byHeart.get(`${el.type}|${r.heart}`);
    if (list) list.push({ ...r, el }); else byHeart.set(`${el.type}|${r.heart}`, [{ ...r, el }]);
  }
  const differ = (a: string, b: string): boolean => a !== '' && b !== '' && a !== b;
  return (type, name) => {
    if (NOT_SAID.has(type)) return [];
    const mine = read(type, name);
    const here = mine.heart ? byHeart.get(`${type}|${mine.heart}`) : undefined;
    if (!here || here.length > COMMON) return [];
    const said = new Set([mine.same]);
    return here.filter(t => !known.has(t.el.id) && !differ(mine.whose, t.whose) && !differ(mine.last, t.last)
      && !said.has(t.same) && said.add(t.same)).map(t => t.el);
  };
}
