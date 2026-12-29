/**
 * A plain tie: a Relation that says one thing about two Characters and nothing else ("Joren Oske, brother of
 * Marit Oske"). It is drawn as a line between the two with its word on it, never as a dot of its own: in the
 * Web (`tabs/right/context-pane-graph.ts`) and in Home's grid (`middle/home-grid-picture.ts`), which both ask
 * here. Only the drawing asks: what is counted, listed, exported or synced is every Relation, as ever.
 *
 *   Its links out, as the one reader reads them (`core/world-links.ts`), are exactly two different
 *   Characters, through `actor` and `characters` or `characters` alone, and no link field holds anything the
 *   reader left out (an element that is gone, a link in another tool's shape: it says something more);
 *   nothing links to it; it isn't proposed, hidden or a room's; and it has a word: the one its name holds
 *   ("Joren Oske, mother of Marit Oske", both names as they are now), else its `subtype`, else its `supertype`,
 *   but for a domain standing alone (Personal, Kinship), which is no word anybody said.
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
import { capitalise, nameOrUnnamed } from './type-words';
import { incomingOf, linksOf } from './world-links';
import { relationFieldsFor } from '../editor/field-schema';

export interface PlainTie {
  /** The Relation. */
  id: string;
  /** Whom it says it of (by its name, else its `actor`), or the first listed; then the other. */
  a: string;
  b: string;
  /** The word as it is kept, on one line. */
  word: string;
  /** The word is said of `a`, not of the two alike. */
  directed: boolean;
  /** Said of `a` and not as true of `b`: the line shows which way it goes. A marriage goes neither way. */
  oneWay: boolean;
}

/** Words as true of the one as of the other, by their last word ("old friend"). */
const BOTH_WAYS = /(^|[\s-])(sibling|twin|cousin|friend|rival|enemy|ally|partner|lover|neighbou?r|colleague)$/i;
export const trueBothWays = (word: string): boolean => BOTH_WAYS.test(word);
/** Words that lead on to the other by themselves: "in debt to", "in love with". */
const LEADS_ON = /(^|\s)(of|to|with|by|for|from|at|on|in|about|against|over|under|than)$/i;
export const leadsOnItself = (word: string): boolean => LEADS_ON.test(word);
/** What a one-way word takes to lead on to the other: "debtor of", and nothing for "in debt to". */
const joinedBy = (word: string): string => (leadsOnItself(word) ? '' : ' of');

const TIE_FIELDS: ReadonlySet<string> = new Set(['actor', 'characters']);

const LINK_FIELDS: readonly string[] = relationFieldsFor('relation').map(f => f.schemaField);

/** The domains the line on the page files a word under (`tie-line.ts`): by themselves they say nothing of the two. */
export const PERSONAL = 'Personal';
export const KINSHIP = 'Kinship';
const isDomain = (word: string): boolean => [PERSONAL, KINSHIP].some(d => d.toLowerCase() === word.toLowerCase());

const isObject = (v: unknown): boolean => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneLine = (raw: unknown): string => (typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '');

/** The name a Relation takes that says `word` of `a` to `b`: "Joren Oske, brother of Marit Oske", "Joren Oske, in debt to Marit Oske". `wordInName` reads it back. */
export const tieName = (a: Element, b: Element, word: string): string => `${nameOrUnnamed(a, { start: true })}, ${word}${joinedBy(word)} ${nameOrUnnamed(b)}`;

/**
 * The word a name holds between the names of `a` and `b` as they are now; empty when it is not that name. The "of"
 * before `b` is the name's own, unless the word as it was typed (`typed`, the `subtype`) ends in one ("in front of").
 */
function wordInName(name: string, a: Element, b: Element, typed: string): string {
  const start = `${nameOrUnnamed(a, { start: true })}, `;
  const end = ` ${nameOrUnnamed(b)}`;
  if (name.length <= start.length + end.length || !name.startsWith(start) || !name.endsWith(end)) return '';
  const said = oneLine(name.slice(start.length, -end.length));
  if (!leadsOnItself(said) || said.toLowerCase() === 'of') return '';
  return said.toLowerCase() === typed.toLowerCase() ? said : said.replace(/ of$/i, '');
}

/**
 * What a Relation says of two Characters: the word its name holds, of whichever of the two the name says it, since
 * a parent and a marriage keep the family tree's own `subtype` and the typed word in the name alone; else its
 * `subtype`, else its `supertype` where that is more than a domain, of its `actor`. Two of one name are told by the fields. Empty `word`: none.
 */
export function tieSays(rel: Element, one: Element, two: Element, actor: string | undefined): Omit<PlainTie, 'id'> {
  const r = rel as unknown as Record<string, unknown>;
  const name = oneLine(r.name);
  const domain = oneLine(r.supertype);
  const subtype = oneLine(r.subtype);
  const wed = domain.toLowerCase() === KINSHIP.toLowerCase() && subtype.toLowerCase() === 'marriage';
  if (nameOrUnnamed(one) !== nameOrUnnamed(two)) {
    for (const [a, b] of [[one, two], [two, one]]) {
      const word = wordInName(name, a, b, subtype);
      if (word) return { a: a.id, b: b.id, word, directed: true, oneWay: !wed && !trueBothWays(word) };
    }
  }
  const [a, b] = actor === two.id ? [two, one] : [one, two];
  const word = subtype || (isDomain(domain) ? '' : domain);
  return { a: a.id, b: b.id, word, directed: actor !== undefined, oneWay: actor !== undefined && !wed && !trueBothWays(word) };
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
  return says.word ? { id: rel.id, ...says } : null;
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
  return chars.length > WORD_DRAWN ? `${chars.slice(0, WORD_DRAWN - 1).join('').trimEnd()}…` : word;
}

/** A tie said whole, beside its line: "Joren Oske, debtor of Marit Oske" where it goes one way, else "Rival: Joren Oske and Marit Oske". */
export function tieSaid(t: PlainTie, nameOf: (id: string, start?: boolean) => string): string {
  return t.oneWay ? `${nameOf(t.a, true)}, ${t.word}${joinedBy(t.word)} ${nameOf(t.b)}` : `${capitalise(t.word)}: ${nameOf(t.a)} and ${nameOf(t.b)}`;
}

/** The names `tieSaid` takes, off a world's elements. */
export const nameWithin = (byId: ReadonlyMap<string, Element>) => (id: string, start = false): string => {
  const el = byId.get(id);
  return el ? nameOrUnnamed(el, { start }) : '';
};
