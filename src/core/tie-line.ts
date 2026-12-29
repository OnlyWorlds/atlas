/**
 * Who a Character is to another, in a person's own word (Atlas 1.150.0): "is Marit Oske's [ brother ]", the
 * line under a new Character's ticks. Its pure rules: whom it offers, the Relation a word becomes, whether the
 * world says it already, and how a tie reads on the page of either of the two. The page draws it
 * (`middle/element-detail-tie.ts`), `ui/tie-write.ts` writes it, and the Web draws what it wrote as a line
 * (`core/plain-tie.ts`).
 */
import type { Element, WorldRegistryEntry } from './types';
import { kinBarWords, kinLeftOut, kinRelation, type KinKind } from './family';
import { newestEditFirst } from './guide';
import { linkIdsOf } from './link-ids';
import { mayAdd } from './may-change';
import { KINSHIP, leadsOnItself, PERSONAL, plainTiesOf, tieName, tieSaid, tieSays, trueBothWays, type PlainTie } from './plain-tie';
import { possessive } from './possessive';
import { belongKind, filledCount, SMALL_WORLD } from './short-page';
import { countedElements, sameStored } from './strand-journey';
import { nameIn } from './strand-ties';
import { nameOrUnnamed } from './type-words';

/** The longest word the line takes. */
export const WORD_MOST = 60;

/** What was typed, as it is kept: on one line, no spaces round it, no longer than the box takes. */
export const tidyWord = (raw: string): string => [...raw.replace(/\s+/g, ' ').trim()].slice(0, WORD_MOST).join('').trim();

/**
 * Whom the line offers, the last touched first; nobody in a larger world, on another kind of element, or
 * where nothing may be added. The other need not be this person's to change: nothing is written on them.
 */
export function tiePeople(el: Element, all: readonly Element[], entry: WorldRegistryEntry | undefined, kept: (id: string) => boolean): string[] {
  const none: ReadonlySet<string> = new Set();
  if (belongKind(el, none) !== 'character' || kept(el.id) || !mayAdd(entry)) return [];
  const counted = countedElements(all, kept);
  if (counted.length > SMALL_WORLD) return [];
  return counted.filter(e => e.id !== el.id && belongKind(e, none) === 'character').sort(newestEditFirst).map(e => e.id);
}

// ---- What a word becomes ----

/** Words that plainly mean kin, and have no shape of their own in the family tree. */
const KIN_WORDS: ReadonlySet<string> = new Set([
  'brother', 'sister', 'sibling', 'twin', 'half-brother', 'half-sister', 'cousin', 'aunt', 'uncle', 'niece', 'nephew',
  'grandmother', 'grandfather', 'grandparent', 'grandchild', 'grandson', 'granddaughter',
]);
/** The words the family tree has a shape for: what the other person is to this one. */
const KIN_SHAPES: ReadonlyMap<string, KinKind> = new Map([
  ...['mother', 'father', 'parent'].map(w => [w, 'child'] as const),
  ...['son', 'daughter', 'child'].map(w => [w, 'parent'] as const),
  ...['wife', 'husband', 'spouse'].map(w => [w, 'marriage'] as const),
]);

const plainWord = (word: string): string => word.toLowerCase().replace(/^half /, 'half-');

export const kinShapeOf = (word: string): KinKind | null => KIN_SHAPES.get(plainWord(word)) ?? null;

/**
 * The Relation that says it, and the one place that knows which field keeps the typed word (`tieSays` reads it
 * back): `subtype`, under the domain in `supertype`, Kinship for a word for kin and Personal for any other, never
 * a domain guessed from the word. The family tree's own shapes keep their `subtype`, and the word in the name.
 */
export function tieRelation(me: Element, other: Element, word: string): Partial<Element> {
  const kin = kinShapeOf(word);
  const fields = kin ? kinRelation(kin, me, other)
    : { supertype: KIN_WORDS.has(plainWord(word)) ? KINSHIP : PERSONAL, subtype: word, actor: me.id, characters: [other.id] };
  return { ...fields, name: tieName(me, other, word) } as Partial<Element>;
}

const WRITTEN = ['name', 'supertype', 'subtype', 'actor', 'characters'] as const;

/** Is a Relation still what the line wrote, with nothing added? Read by its fields: a sync leaves stamps and empty ones. */
export function stillAsWritten(made: Element, now: Element): boolean {
  const a = made as unknown as Record<string, unknown>;
  const b = now as unknown as Record<string, unknown>;
  return WRITTEN.every(f => sameStored(a[f] ?? null, b[f] ?? null)) && filledCount(now) === filledCount(made);
}

// ---- Whether it can be said ----

/** What a word says somebody is to `of`: "Marit Oske's debtor", and "in debt to Marit Oske" for one that leads on by itself. */
const wordTo = (of: string, word: string): string => (leadsOnItself(word) ? `${word} ${of}` : `${possessive(of)} ${word}`);

/** Does a Relation here say this very thing of these two, and nobody else? A hidden or a proposed one does too, and a word true both ways said from the other side. */
function saysIt(rel: Element, me: Element, other: Element, word: string): boolean {
  if (rel.type !== 'relation') return false;
  const r = rel as unknown as Record<string, unknown>;
  const actor = linkIdsOf(r.actor)[0];
  const two = new Set([...(actor ? [actor] : []), ...linkIdsOf(r.characters)]);
  if (two.size !== 2 || !two.has(me.id) || !two.has(other.id)) return false;
  const said = tieSays(rel, me, other, actor);
  if (said.word.toLowerCase() !== word.toLowerCase()) return false;
  return !said.directed || said.a === me.id || trueBothWays(word);
}

/** Why a word can't be written between these two, as a sentence; null when it can. `there`: the world says it already. */
export function tieBar(all: readonly Element[], me: Element, other: Element, word: string): { there: boolean; words: string } | null {
  const kin = kinShapeOf(word);
  if (kin === null) {
    return all.some(e => !!e && saysIt(e, me, other, word))
      ? { there: true, words: `${nameIn(me, true)} is ${wordTo(nameIn(other), word)} already.` } : null;
  }
  // From the parent's side for a parent and a child alike: it knows a child with two parents, and a ring.
  const [of, whom, kind] = kin === 'parent' ? [other, me, 'child' as const] : [me, other, kin];
  const bar = kinLeftOut(all, of.id, kind).get(whom.id);
  if (!bar) return null;
  return { there: bar === 'held', words: `${nameIn(whom, true)} ${kinBarWords(bar, kind, nameIn(of))}` };
}

// ---- How a tie reads ----

/** The ties a Character's page says, in the order they were made. */
export const tiesOfPerson = (all: readonly Element[], id: string): PlainTie[] => plainTiesOf(all).filter(t => t.a === id || t.b === id);

/** The family tree's own words, and a word filed under Kinship, inside a sentence. */
function spokenWord(rel: Element, word: string): string {
  const kin = String((rel as unknown as Record<string, unknown>).supertype).trim().toLowerCase() === 'kinship';
  return kin && word !== word.toUpperCase() ? word.charAt(0).toLowerCase() + word.slice(1) : word;
}

/** A marriage the world says of the two alike, with no word of anybody's for either. */
const isMarriage = (rel: Element, t: PlainTie): boolean =>
  !t.directed && String((rel as unknown as Record<string, unknown>).supertype).trim().toLowerCase() === 'kinship' && t.word.toLowerCase() === 'marriage';

/**
 * A tie on the page of `me`: "is Marit Oske's brother", "is in debt to Marit Oske"; from the other's side "Marit Oske is Joren Oske's
 * brother"; one that says it of neither, whole ("Rival: Joren Oske and Marit Oske").
 */
export function tieReads(t: PlainTie, me: string, byId: ReadonlyMap<string, Element>): string {
  const name = (id: string, start = false): string => { const el = byId.get(id); return el ? nameIn(el, start) : ''; };
  const rel = byId.get(t.id);
  if (!rel) return '';
  if (isMarriage(rel, t)) return `is married to ${name(t.a === me ? t.b : t.a)}`;
  if (!t.directed) return tieSaid(t, name);
  const word = spokenWord(rel, t.word);
  return `${t.a === me ? 'is' : `${name(t.a, true)} is`} ${wordTo(name(t.b), word)}`;
}

/** The same as a sentence of its own, for what is said off the page. */
export const wordSentence = (me: Element, other: Element, word: string): string => `${nameIn(me, true)} is ${wordTo(nameIn(other), word)}`;
