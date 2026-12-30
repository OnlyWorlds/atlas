/**
 * The words people use for who somebody is to another ("brother", "in debt to", "best friends"), by themselves
 * (Atlas 1.150.0): how a typed one is kept, what it is looked up by, and what it is known for. The Relation a word
 * becomes is `core/tie-line.ts`'s, and reading one back `core/plain-tie.ts`'s.
 */
import type { KinKind } from './family';

/**
 * The longest word the line takes, a sentence as often as not. OnlyWorlds holds a `subtype` of at most 128
 * characters and refuses a longer one, so a word that stood here would never get there.
 */
export const WORD_MOST = 128;

/** Somebody doing something in it: "customer he never saw", "the one who knows". */
const CLAUSE = /(^|\s)(he|she|they|who|whom|never|nobody)(?=\s)/i;
/** Longer than a word, with a comma or a stop in it, or a clause that doesn't lead on by itself ("never heard of"): a sentence, which "of" and a name after it would spoil. */
export const isSentence = (word: string): boolean => [...word].length > 30 || /[,.;]/.test(word) || (CLAUSE.test(word) && !LEADS_ON.test(word));

const oneLine = (raw: string): string => raw.replace(/\s+/g, ' ').trim();
const END_MARKS = /[\s.,;:!?…]+$/;
/** Words that need their "of": "jealous of Marit Oske" is no "Marit Oske's jealous". */
const KEEPS_OF = /^(afraid|ahead|ashamed|aware|because|capable|contemptuous|distrustful|dismissive|envious|fond|frightened|full|guilty|instead|jealous|mistrustful|neglectful|out|possessive|protective|proud|resentful|scared|sick|suspicious|terrified|tired|unaware|wary)$/i;

export const needsOf = (word: string): boolean => KEEPS_OF.test(word);

/**
 * What was typed, as it is kept: on one line, no longer than the box takes, without the marks at its end, and without
 * the "of" that every way of reading it adds, where that is all there is to it: one word ("keeper of" is the keeper)
 * or a word for kin. Anything longer means its own "of" ("the one she has never heard of").
 */
export function tidyWord(raw: string): string {
  const word = [...oneLine(raw)].slice(0, WORD_MOST).join('').replace(END_MARKS, '');
  const bare = word.replace(/ of$/i, '').replace(END_MARKS, '');
  return bare === word || (/\s/.test(bare) ? meansKin(bare) || kinShapeOf(bare) !== null : !needsOf(bare)) ? bare : word;
}

/** Words that lead on to the other by themselves: "in debt to", "in love with". */
const LEADS_ON = /(^|\s)(of|to|with|by|for|from|at|on|in|about|against|over|under|than)$/i;
export const leadsOnItself = (word: string): boolean => LEADS_ON.test(word);

const ARTICLE = /^(the|a|an|my|his|her|their) (?=\S)/i;
/** A word after somebody's name: "Marit Oske's brother" for "the brother". */
export const withoutArticle = (word: string): string => word.replace(ARTICLE, '');

const MANY: ReadonlyMap<string, string> = new Map([['wives', 'wife'], ['children', 'child'], ['grandchildren', 'grandchild']]);
const one = (last: string): string => MANY.get(last) ?? (last.endsWith('ies') ? `${last.slice(0, -3)}y` : /[^s]s$/.test(last) ? last.slice(0, -1) : last);

/**
 * What a word is looked up by, and nothing it is kept or shown as: in small letters, without "the" or "my", an "of",
 * "with" or "to" at its end, or marks there, and one for many ("best friends" is a best friend).
 */
export function lookUp(word: string): string {
  const plain = oneLine(word).toLowerCase().replace(END_MARKS, '').replace(ARTICLE, '').replace(/ (of|with|to)$/, '').replace(END_MARKS, '');
  return plain.replace(/\S+$/, one).replace(/^half (?=\S)/, 'half-');
}

/** Words as true of the one as of the other, by their last word ("old friend"). */
const BOTH_WAYS = /(^|[\s-])(sibling|twin|cousin|friend|rival|enemy|ally|partner|lover|neighbou?r|colleague)$/;
/** Never a sentence: "the man who betrayed his friend" is said of one of them. */
export const trueBothWays = (word: string): boolean => !isSentence(word) && (BOTH_WAYS.test(lookUp(word)) || withSomebody(word));

/** Words that plainly mean kin, and have no shape of their own in the family tree. */
const KIN_WORDS: ReadonlySet<string> = new Set([
  'brother', 'sister', 'sibling', 'twin', 'half-brother', 'half-sister', 'cousin', 'aunt', 'uncle', 'niece', 'nephew',
  'grandmother', 'grandfather', 'grandparent', 'grandchild', 'grandson', 'granddaughter',
]);
export const meansKin = (word: string): boolean => KIN_WORDS.has(lookUp(word));

/** The words the family tree has a shape for: what the other person is to this one. */
const KIN_SHAPES: ReadonlyMap<string, KinKind> = new Map([
  ...['mother', 'father', 'parent'].map(w => [w, 'child'] as const),
  ...['son', 'daughter', 'child'].map(w => [w, 'parent'] as const),
  ...['wife', 'husband', 'spouse'].map(w => [w, 'marriage'] as const),
]);
/** "Parents with" somebody is no parent of theirs, nor "child with" a child: it is said of the two together. */
const withSomebody = (word: string): boolean => /\swith[\s.,;:!?…]*$/i.test(word) && KIN_SHAPES.has(lookUp(word));
export const kinShapeOf = (word: string): KinKind | null => (withSomebody(word) ? null : KIN_SHAPES.get(lookUp(word)) ?? null);
