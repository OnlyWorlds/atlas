/**
 * A plain tie: a Relation that says one thing about two Characters and nothing else ("Joren Oske, brother of
 * Marit Oske"). It is drawn as a line between the two with its word on it, never as a dot of its own: in the
 * Web (`tabs/right/context-pane-graph.ts`) and in Home's grid (`middle/home-grid-picture.ts`), which both ask
 * here. Only the drawing asks: what is counted, listed, exported or synced is every Relation, as ever.
 *
 *   Its links out, as the one reader reads them (`core/world-links.ts`), are exactly two different
 *   Characters, through `actor` and `characters` or `characters` alone, and no link field holds anything the
 *   reader left out (an element that is gone, a link in another tool's shape: it says something more);
 *   nothing links to it; it isn't proposed, hidden or a room's; and it has a word, and a name that says no more
 *   than the word does (`tieSays`): "Anders works off his debt to Britta" is a sentence somebody wrote, and
 *   stays a dot. What is written into it, a description or its dates, changes nothing.
 *
 * Any other Relation (of three, with a Location on it, without a word) is a dot.
 */
import type { Element } from './types';
import { compareCodePoints } from './code-point';
import { isHiddenMark } from './hidden-mark';
import { arrivalInstantOf, compareArrivals } from './home-grid';
import { linkIdsOf } from './link-ids';
import { isRoomElement } from './parlor-room';
import { proposedMarkOf } from './review-mark';
import { isSentence, kinShapeOf, leadsOnItself, trueBothWays } from './tie-word';
import { capitalise, nameOrUnnamed, ownName } from './type-words';
import { incomingOf, linksOf } from './world-links';
import { relationFieldsFor } from '../editor/field-schema';

export interface PlainTie {
  /** The Relation. */
  id: string;
  /** Whom it says it of, or the first listed; then the other. */
  a: string;
  b: string;
  /** The word as it is kept, on one line. */
  word: string;
  /** The word is said of `a` ("Joren Oske, debtor of Marit Oske"), not of the two ("Rivalry"). */
  directed: boolean;
  /** Said of `a` and not as true of `b`: the line shows which way it goes. A marriage goes neither way. */
  oneWay: boolean;
}

/** What a one-way word takes to lead on to the other: "debtor of", and nothing for "in debt to" or a sentence. */
const joinedBy = (word: string): string => (leadsOnItself(word) || isSentence(word) ? '' : ' of');

const TIE_FIELDS: ReadonlySet<string> = new Set(['actor', 'characters']);

const LINK_FIELDS: readonly string[] = relationFieldsFor('relation').map(f => f.schemaField);

/** The domains the line on the page files a word under (`tie-line.ts`): by themselves they say nothing of the two. */
export const PERSONAL = 'Personal';
export const KINSHIP = 'Kinship';
const isDomain = (word: string): boolean => [PERSONAL, KINSHIP].some(d => d.toLowerCase() === word.toLowerCase());

const isObject = (v: unknown): boolean => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneLine = (raw: unknown): string => (typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '');

/** The longest name OnlyWorlds holds. */
const NAME_MOST = 255;
const shorter = (name: string, most: number): string => { const c = [...name]; return c.length <= most ? name : `${c.slice(0, most - 1).join('').trimEnd()}…`; };

const said = (a: string, b: string, word: string): string => (isSentence(word) ? `${a} to ${b}: ${word}` : `${a}, ${word}${joinedBy(word)} ${b}`);

/**
 * The name a Relation takes that says `word` of `a` to `b`: "Joren Oske, brother of Marit Oske", "Joren Oske, in debt
 * to Marit Oske", and a sentence after the two: "Joren Oske to Marit Oske: steered the boat, the night he drowned".
 * Where that is longer than a name may be, the two names in it are cut, and never the word.
 */
export function tieName(a: Element, b: Element, word: string): string {
  const [x, y] = [nameOrUnnamed(a, { start: true }), nameOrUnnamed(b)];
  const room = NAME_MOST - [...said('', '', word)].length;
  if ([...x].length + [...y].length <= room) return said(x, y, word);
  const half = Math.floor(room / 2);
  const cutX = shorter(x, Math.max(half, room - [...y].length));
  return said(cutX, shorter(y, room - [...cutX].length), word);
}

interface NameParts { of: string; word: string; to: string }

/** A name of `tieName`'s form for a sentence, taken apart: every "to" may be the one between the two names in it. */
function sentenceParts(name: string, word: string): NameParts[] {
  const tail = `: ${word}`;
  const two = name.slice(0, -tail.length);
  if (name.slice(two.length).toLowerCase() !== tail.toLowerCase()) return [];
  const out: NameParts[] = [];
  for (let i = two.indexOf(' to '); i > 0; i = two.indexOf(' to ', i + 1)) if (two.length > i + 4) out.push({ of: two.slice(0, i), word: name.slice(two.length + 2), to: two.slice(i + 4) });
  return out;
}

/** A name of `tieName`'s form, taken apart; `said` picks its word. The two names in it may be older than today's. */
function nameParts(name: string, said: (word: string) => boolean): NameParts | null {
  // Every comma may be the one before the word: a name can hold others.
  for (let i = name.indexOf(', '); i > 0; i = name.indexOf(', ', i + 1)) {
    const rest = name.slice(i + 2);
    for (let j = rest.indexOf(' '); j > 0; j = rest.indexOf(' ', j + 1)) {
      const lead = rest.slice(0, j);
      if (!leadsOnItself(lead) || rest.length <= j + 1) continue;
      // The "of" is the name's own, unless the word was kept with one ("jealous of").
      const word = [lead.replace(/ of$/i, ''), lead].find(said);
      if (word) return { of: name.slice(0, i), word, to: rest.slice(j + 1) };
    }
  }
  return null;
}

/** Of the two, whom a name in that form means first: by the names in it, as far as they are today's; null when they can't tell. */
function firstNamed(parts: { of: string; to: string }, one: Element, two: Element): Element | null {
  const [a, b] = [oneLine(nameOrUnnamed(one)), oneLine(nameOrUnnamed(two))].map(n => n.toLowerCase());
  const [of, to] = [parts.of.toLowerCase(), parts.to.toLowerCase()];
  const [ab, ba] = [Number(of === a) + Number(to === b), Number(of === b) + Number(to === a)];
  return ab === ba ? null : ab > ba ? one : two;
}

/**
 * What a Relation of two Characters says, when it says one word and no more; null for any other. Its name decides:
 *
 *   - One of `tieName`'s forms with its own word, or, on the family tree's Parent and Marriage, one of the
 *     family words, which has no other place to be kept. The word is said of the first in it: by the names while
 *     one of them is today's, else by the fields, so somebody renamed or two of one name change nothing.
 *   - The family tree's "Marriage of X and Y", the bare word (its `subtype` or `supertype`), or no name. Then the
 *     word is said of the two together, but for a Parent, who is the `actor`.
 *
 * The word is the `subtype`, else the `supertype` where that is more than a domain.
 */
export function tieSays(rel: Element, one: Element, two: Element, actor: string | undefined): Omit<PlainTie, 'id'> | null {
  const r = rel as unknown as Record<string, unknown>;
  const name = oneLine(r.name);
  const domain = oneLine(r.supertype);
  const subtype = oneLine(r.subtype);
  const word = subtype || (isDomain(domain) ? '' : domain);
  if (!word) return null;
  const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
  const shape = !same(domain, KINSHIP) ? null : same(subtype, 'parent') ? 'parent' : same(subtype, 'marriage') ? 'marriage' : null;
  const family = (w: string): boolean => shape !== null && kinShapeOf(w) !== null && (kinShapeOf(w) === 'marriage') === (shape === 'marriage');
  const [subject, object] = actor === two.id ? [two, one] : [one, two];

  const sentence = sentenceParts(name, word);
  const parts = sentence.find(p => firstNamed(p, one, two)) ?? sentence[0] ?? nameParts(name, w => same(w, word) || family(w));
  if (parts) {
    // On a Parent the `actor` is the parent, so a "son" is the other.
    const byFields = shape === 'parent' && kinShapeOf(parts.word) === 'parent' ? object : subject;
    const a = firstNamed(parts, one, two) ?? byFields;
    return { a: a.id, b: (a === one ? two : one).id, word: parts.word, directed: true, oneWay: shape !== 'marriage' && !trueBothWays(parts.word) };
  }
  const bare = !ownName(rel) || same(name, subtype) || same(name, domain) || (shape === 'marriage' && /^marriage of \S.* and \S/i.test(name));
  if (!bare) return null;
  const directed = shape === 'parent' && actor !== undefined;
  return { a: subject.id, b: object.id, word, directed, oneWay: directed };
}

/** This element as a plain tie in the world handed in, or null. */
export function plainTieOf(rel: Element, elements: readonly Element[], byId: ReadonlyMap<string, Element>): PlainTie | null {
  if (rel.type !== 'relation') return null;
  if (isHiddenMark(rel) || proposedMarkOf(rel) !== null || isRoomElement(rel)) return null;
  const links = linksOf(rel, elements);
  const r = rel as unknown as Record<string, unknown>;
  const unread = (f: string): boolean => linkIdsOf(isObject(r[f]) ? [r[f]] : r[f]).some(id => !links.some(l => l.field === f && l.target === id));
  if (LINK_FIELDS.some(unread)) return null;
  if (links.some(l => !TIE_FIELDS.has(l.field) || byId.get(l.target)?.type !== 'character')) return null;
  const actor = links.find(l => l.field === 'actor')?.target;
  const two = [...new Set([...(actor ? [actor] : []), ...links.map(l => l.target)])];
  if (two.length !== 2 || (incomingOf(elements).get(rel.id)?.size ?? 0) > 0) return null;
  const says = tieSays(rel, byId.get(two[0])!, byId.get(two[1])!, actor);
  return says && { id: rel.id, ...says };
}

/** Per elements array (the store swaps the array on every write). */
const memo = new WeakMap<readonly Element[], readonly PlainTie[]>();

/** Every plain tie of a world, in the order they were made. */
export function plainTiesOf(elements: readonly Element[]): readonly PlainTie[] {
  const had = memo.get(elements);
  if (had) return had;
  const byId = new Map<string, Element>();
  const relations: Element[] = [];
  for (const el of elements) {
    // A damaged file can hold a null.
    if (typeof el !== 'object' || el === null) continue;
    byId.set(el.id, el);
    if (el.type === 'relation') relations.push(el);
  }
  const made = new Map(relations.map(r => [r.id, arrivalInstantOf(r as unknown as { id: string; type: string; created_at?: unknown })] as const));
  const out = relations.flatMap(r => plainTieOf(r, elements, byId) ?? [])
    .sort((x, y) => compareArrivals(made.get(x.id) ?? null, made.get(y.id) ?? null) || compareCodePoints(x.id, y.id));
  memo.set(elements, out);
  return out;
}

/** Two people's own key, whichever is named first. */
export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** The ties by the two they are between, each list in the order they were made. */
export function tiesByPair(ties: readonly PlainTie[]): Map<string, PlainTie[]> {
  const out = new Map<string, PlainTie[]>();
  for (const t of ties) {
    const list = out.get(pairKey(t.a, t.b));
    if (list) list.push(t); else out.set(pairKey(t.a, t.b), [t]);
  }
  return out;
}

/** At most this many words on one line, and this many characters of one word. */
export const MOST_WORDS = 3;
export const WORD_DRAWN = 24;

/** Whom a line's arrow head stands by: the other of every one-way tie on it. Null for none, and for two that go different ways. */
export function headOf(ties: readonly PlainTie[]): string | null {
  const to = new Set(ties.filter(t => t.oneWay).map(t => t.b));
  return to.size === 1 ? [...to][0] : null;
}

/** The words a line shows, and how many more there are. */
export function lineWords(ties: readonly PlainTie[]): { shown: PlainTie[]; more: number } {
  return { shown: ties.slice(0, MOST_WORDS), more: Math.max(0, ties.length - MOST_WORDS) };
}

/** A tie's word on a line: with "of" where the line's head says of whom ("debtor of" and an arrow to Marit Oske). */
export const lineText = (t: PlainTie, head: string | null, cut = (word: string): string => word): string => cut(t.word) + (head && t.oneWay ? joinedBy(t.word) : '');

/** A word as a line has room for it; the whole of it goes in the title. */
export function drawnWord(word: string): string {
  const chars = [...word];
  return chars.length > WORD_DRAWN ? `${chars.slice(0, WORD_DRAWN - 1).join('').replace(/[\s,;:.]+$/, '')}…` : word;
}

/** A tie said whole, beside its line: "Joren Oske, debtor of Marit Oske" where it goes one way, else "Rival: Joren Oske and Marit Oske". */
export function tieSaid(t: PlainTie, nameOf: (id: string, start?: boolean) => string): string {
  return t.oneWay ? said(nameOf(t.a, true), nameOf(t.b), t.word) : `${capitalise(t.word)}: ${nameOf(t.a)} and ${nameOf(t.b)}`;
}

/** The names `tieSaid` takes, off a world's elements. */
export const nameWithin = (byId: ReadonlyMap<string, Element>) => (id: string, start = false): string => {
  const el = byId.get(id);
  return el ? nameOrUnnamed(el, { start }) : '';
};
