/**
 * Who a Character is to another, in a person's own word (Atlas 1.150.0): "is Marit Oske's [ brother ]", the
 * line under a new Character's ticks. Its pure rules: whom it offers, the Relation a word becomes, whether the
 * world says it already, and how a tie reads on the page of either of the two. The page draws it
 * (`middle/element-detail-tie.ts`), `ui/tie-write.ts` writes it, and the Web draws what it wrote as a line
 * (`core/plain-tie.ts`).
 */
import type { Element, WorldRegistryEntry } from './types';
import { kinBarWords, kinLeftOut, kinRelation } from './family';
import { newestEditFirst } from './guide';
import { linkIdsOf } from './link-ids';
import { mayAdd } from './may-change';
import { KINSHIP, PERSONAL, plainTiesOf, tieName, tieSaid, tieSays, wordBetween, type PlainTie } from './plain-tie';
import { possessive } from './possessive';
import { proposedMarkOf } from './review-mark';
import { belongKind, filledCount, SMALL_WORLD } from './short-page';
import { countedElements, sameStored } from './strand-journey';
import { nameIn } from './strand-ties';
import { capitalise, ownName } from './type-words';
import { isSentence, kinShapeOf, leadsOnItself, lookUp, meansKin, trueBothWays, WORD_MOST, withoutArticle } from './tie-word';

/**
 * The other Characters of a small world, the last touched first; null where nobody new is asked who they are to
 * this one: a larger world, another kind of element, or nothing may be added. They need not be this person's to
 * change: nothing is written on them.
 */
export function othersOf(el: Element, all: readonly Element[], entry: WorldRegistryEntry | undefined, kept: (id: string) => boolean): Element[] | null {
  const none: ReadonlySet<string> = new Set();
  if (belongKind(el, none) !== 'character' || kept(el.id) || !mayAdd(entry)) return null;
  const counted = countedElements(all, kept);
  if (counted.length > SMALL_WORLD) return null;
  return counted.filter(e => e.id !== el.id && belongKind(e, none) === 'character').sort(newestEditFirst);
}

/** Whom the line on a Character's page offers. */
export const tiePeople = (el: Element, all: readonly Element[], entry: WorldRegistryEntry | undefined, kept: (id: string) => boolean): string[] =>
  (othersOf(el, all, entry, kept) ?? []).map(e => e.id);

// ---- What a word becomes ----

/**
 * The Relation that says it, and the one place that knows which field keeps the typed word (`tieSays` reads it
 * back): `subtype`, under the domain in `supertype`, Kinship for a word for kin and Personal for any other, never
 * a domain guessed from the word. The family tree's own shapes keep their `subtype`, and the word in the name.
 */
export function tieRelation(me: Element, other: Element, word: string): Partial<Element> {
  const kin = kinShapeOf(word);
  const fields = kin ? kinRelation(kin, me, other)
    : { supertype: meansKin(word) ? KINSHIP : PERSONAL, subtype: word, actor: me.id, characters: [other.id] };
  return { ...fields, name: tieName(me, other, word) } as Partial<Element>;
}

const WRITTEN = ['name', 'supertype', 'subtype', 'actor', 'characters'] as const;

/** Is a Relation still what the line wrote, with nothing added? Read by its fields: a sync leaves stamps and empty ones. */
export function stillAsWritten(made: Element, now: Element): boolean {
  const a = made as unknown as Record<string, unknown>;
  const b = now as unknown as Record<string, unknown>;
  return WRITTEN.every(f => sameStored(a[f] ?? null, b[f] ?? null)) && filledCount(now) === filledCount(made);
}

/**
 * A tie's name and its word say the same thing twice, so on its own page one put right takes the other along, in the
 * one write. A new `subtype` goes into the name where the old word stood; a new title that still names the two as
 * they are today is read for its word. Any other title is a name of its own, and an empty `subtype` no word: they
 * are written as they are, and the Relation is a tie no longer. Empty for anything that is no tie now.
 */
export function tieFollows(el: Element, patch: { name?: unknown; subtype?: unknown }, all: readonly Element[]): Partial<Element> {
  const tie = el.type === 'relation' ? plainTiesOf(all).find(t => t.id === el.id) : undefined;
  if (!tie) return {};
  const [a, b] = [tie.a, tie.b].map(id => all.find(e => e.id === id)!);
  if (typeof patch.subtype === 'string') {
    const word = patch.subtype.replace(/\s+/g, ' ').trim();
    if (!word) return {};
    // A word of the two together is the whole name, or there is none.
    return tie.directed ? { name: tieName(a, b, word) } as Partial<Element> : ownName(el) ? { name: word } as Partial<Element> : {};
  }
  const read = typeof patch.name === 'string' ? wordBetween(patch.name, a, b) : null;
  if (!read || [...read.word].length > WORD_MOST) return {};
  const [of, to] = read.of === a.id ? [a, b] : [b, a];
  // A family word moves the family tree with it; any other leaves the domain it was filed under.
  if (kinShapeOf(read.word)) { const { name: _, ...fields } = tieRelation(of, to, read.word); return { actor: null, ...fields } as Partial<Element>; }
  const said = (el as unknown as Record<string, unknown>).actor === of.id;
  return { subtype: read.word, ...(said ? {} : { actor: of.id, characters: [to.id] }) } as Partial<Element>;
}

// ---- Whether it can be said ----

/** What a word says somebody is to `of`: "Marit Oske's debtor", and "in debt to Marit Oske" for one that leads on by itself, but no sentence. */
const wordTo = (of: string, word: string): string => (leadsOnItself(word) && !isSentence(word) ? `${word} ${of}` : `${possessive(of)} ${withoutArticle(word)}`);

/** Does a Relation here say this very thing of these two, and nobody else? A hidden or a proposed one does too, and a word true both ways said from the other side. */
function saysIt(rel: Element, me: Element, other: Element, word: string): boolean {
  if (rel.type !== 'relation') return false;
  const r = rel as unknown as Record<string, unknown>;
  const actor = linkIdsOf(r.actor)[0];
  const two = new Set([...(actor ? [actor] : []), ...linkIdsOf(r.characters)]);
  if (two.size !== 2 || !two.has(me.id) || !two.has(other.id)) return false;
  const said = tieSays(rel, me, other, actor);
  // Looked up alike, they'd read alike: "the brother" is "brother", and "friends with" a friend.
  if (!said || lookUp(said.word) !== lookUp(word)) return false;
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

/** The same of somebody who isn't made yet, by the name typed: only what the other's own family says can stand in the way. */
export function tieBarOfNew(all: readonly Element[], name: string, other: Element, word: string): string | null {
  const me = { id: 'not-made-yet', type: 'character', name } as unknown as Element;
  return tieBar([...all, me], me, other, word)?.words ?? null;
}

// ---- How a tie reads ----

/** The ties a Character's page says, in the order they were made. */
export const tiesOfPerson = (all: readonly Element[], id: string): PlainTie[] => plainTiesOf(all).filter(t => t.a === id || t.b === id);

/** A Relation held for review, as the tie it will be once somebody takes it; null for any other. */
export const waitingTie = (rel: Element | undefined, byId: ReadonlyMap<string, Element>): PlainTie | null =>
  (rel && proposedMarkOf(rel) !== null ? tieOf(rel, byId) : null);

/** What a Relation of two says, whatever its marks; null for one that says more than a word of them. */
export function tieOf(rel: Element, byId: ReadonlyMap<string, Element>): PlainTie | null {
  const r = rel as unknown as Record<string, unknown>;
  const actor = linkIdsOf(r.actor)[0];
  const two = [...new Set([...(actor ? [actor] : []), ...linkIdsOf(r.characters)])].flatMap(id => byId.get(id) ?? []);
  const says = two.length === 2 ? tieSays(rel, two[0], two[1], actor) : null;
  return says && { id: rel.id, ...says };
}

/** The family tree's own words, and a word filed under Kinship, inside a sentence. */
function spokenWord(rel: Element, word: string): string {
  const kin = String((rel as unknown as Record<string, unknown>).supertype).trim().toLowerCase() === 'kinship';
  return kin && word !== word.toUpperCase() ? word.charAt(0).toLowerCase() + word.slice(1) : word;
}

/** A marriage the world says of the two alike, with no word of anybody's for either. */
const isMarriage = (rel: Element, t: PlainTie): boolean =>
  !t.directed && String((rel as unknown as Record<string, unknown>).supertype).trim().toLowerCase() === 'kinship' && t.word.toLowerCase() === 'marriage';

/**
 * A tie on the page of `me`: "is Marit Oske's brother", "is in debt to Marit Oske"; from the other's side
 * "Marit Oske is Joren Oske's brother"; a word of the two together "Rivalry with Marit Oske".
 */
export function tieReads(t: PlainTie, me: string, byId: ReadonlyMap<string, Element>): string {
  const name = (id: string, start = false): string => { const el = byId.get(id); return el ? nameIn(el, start) : ''; };
  const rel = byId.get(t.id);
  if (!rel) return '';
  if (isMarriage(rel, t)) return `is married to ${name(t.a === me ? t.b : t.a)}`;
  if (!t.directed) return leadsOnItself(t.word) ? tieSaid(t, name) : `${capitalise(t.word)} with ${name(t.a === me ? t.b : t.a)}`;
  const word = spokenWord(rel, t.word);
  return `${t.a === me ? 'is' : `${name(t.a, true)} is`} ${wordTo(name(t.b), word)}`;
}

/**
 * Two people in as few words as name them both: "Joren and Marit Oske" where they share the last one, else "Joren
 * Oske and Ebba Lind". A number or a "Jr." is nobody's family name, and "the Duke of" can't stand by itself.
 */
export function pairNames(a: Element, b: Element): string {
  const [one, two] = [nameIn(a, true), nameIn(b)];
  const [x, y] = [one.split(' '), two.split(' ')];
  const last = x[x.length - 1];
  const shared = x.length > 1 && y.length > 1 && last === y[y.length - 1] && !/^[IVX]+$|\.$/.test(last)
    && ![x, y].some(words => /^\p{Ll}/u.test(words[words.length - 2]));
  return `${shared ? x.slice(0, -1).join(' ') : one} and ${two}`;
}

/** The same as a sentence of its own, for what is said off the page. */
export const wordSentence = (me: Element, other: Element, word: string): string => `${nameIn(me, true)} is ${wordTo(nameIn(other), word)}`;

/**
 * What a tie says of `id`, as a sentence around their name, for a line where that name is pressed: "Bram Tolley" and
 * " is Odile Marsh's brother"; from the other's side "Odile Marsh is " and "'s debtor". `word`: on which side of the
 * name the word of the two stands.
 */
export function tieAround(t: PlainTie, id: string, byId: ReadonlyMap<string, Element>): { before: string; after: string; word: 'before' | 'after' } {
  const el = byId.get(id);
  const rel = byId.get(t.id);
  if (!el || !rel) return { before: '', after: '', word: 'after' };
  const said = tieReads(t, id, byId);
  if (t.directed || isMarriage(rel, t)) {
    if (t.a === id || !t.directed) return { before: '', after: ` ${said}`, word: 'after' };
    // The name stands right after "is", or, behind a word that leads on to it, at the very end.
    const name = nameIn(el);
    const lead = `${nameIn(byId.get(t.a) ?? el, true)} is `;
    const at = said.startsWith(lead + name) && !(leadsOnItself(t.word) && !isSentence(t.word)) ? lead.length : said.length - name.length;
    return { before: said.slice(0, at), after: said.slice(at + name.length), word: at === lead.length ? 'after' : 'before' };
  }
  // "In league with: Bram Tolley and Odile Marsh" names both; "Rivalry with Odile Marsh" the other alone.
  if (!leadsOnItself(t.word)) return { before: '', after: `: ${said}`, word: 'after' };
  const name = nameIn(el);
  const at = t.a === id ? said.length - ` and ${nameIn(byId.get(t.b)!)}`.length - name.length : said.length - name.length;
  return { before: said.slice(0, at), after: said.slice(at + name.length), word: 'before' };
}
