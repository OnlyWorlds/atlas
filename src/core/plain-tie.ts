/**
 * A plain tie: a Relation that says one thing about two Characters and nothing else ("Joren Oske, brother of
 * Marit Oske"). It is drawn as a line between the two with its word on it, never as a dot of its own: in the
 * Web (`tabs/right/context-pane-graph.ts`) and in Home's grid (`middle/home-grid-picture.ts`), which both ask
 * here. Only the drawing asks: what is counted, listed, exported or synced is every Relation, as ever.
 *
 *   Its links out, as the one reader reads them (`core/world-links.ts`), are exactly two different
 *   Characters, through `actor` and `characters` or `characters` alone, and no link field holds anything the
 *   reader left out (an element that is gone, a link in another tool's shape: it says something more);
 *   nothing links to it; it isn't proposed, hidden or a room's; and it has a word, its `subtype`, else its
 *   `supertype`.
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
  /** Whom it says it of (`actor`), else the first listed; then the other. */
  a: string;
  b: string;
  /** The word as it is kept, on one line. */
  word: string;
  /** It has an `actor`, so the word is said of `a`, not of the two alike. */
  directed: boolean;
}

const TIE_FIELDS: ReadonlySet<string> = new Set(['actor', 'characters']);

const LINK_FIELDS: readonly string[] = relationFieldsFor('relation').map(f => f.schemaField);

const isObject = (v: unknown): boolean => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneLine = (raw: unknown): string => (typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '');

/** The word a Relation goes by: its `subtype`, else its `supertype`; empty for neither. */
export function tieWordOf(rel: Element): string {
  const r = rel as unknown as Record<string, unknown>;
  return oneLine(r.subtype) || oneLine(r.supertype);
}

/** This element as a plain tie in the world handed in, or null. */
export function plainTieOf(rel: Element, elements: readonly Element[], typeOf: (id: string) => string | undefined): PlainTie | null {
  if (rel.type !== 'relation') return null;
  const word = tieWordOf(rel);
  if (!word || isHiddenMark(rel) || proposedMarkOf(rel) !== null || isRoomElement(rel)) return null;
  const links = linksOf(rel, elements);
  const r = rel as unknown as Record<string, unknown>;
  const unread = (f: string): boolean => linkIdsOf(isObject(r[f]) ? [r[f]] : r[f]).some(id => !links.some(l => l.field === f && l.target === id));
  if (LINK_FIELDS.some(unread)) return null;
  if (links.some(l => !TIE_FIELDS.has(l.field) || typeOf(l.target) !== 'character')) return null;
  const actor = links.find(l => l.field === 'actor')?.target;
  const two = [...new Set([...(actor ? [actor] : []), ...links.map(l => l.target)])];
  if (two.length !== 2 || (incomingOf(elements).get(rel.id)?.size ?? 0) > 0) return null;
  return { id: rel.id, a: two[0], b: two[1], word, directed: actor !== undefined };
}

/** Per elements array (the store swaps the array on every write). */
const memo = new WeakMap<readonly Element[], readonly PlainTie[]>();

/** Every plain tie of a world, in the order they were made. */
export function plainTiesOf(elements: readonly Element[]): readonly PlainTie[] {
  const had = memo.get(elements);
  if (had) return had;
  const types = new Map<string, string>();
  const relations: Element[] = [];
  for (const el of elements) {
    // A damaged file can hold a null.
    if (typeof el !== 'object' || el === null) continue;
    types.set(el.id, el.type);
    if (el.type === 'relation') relations.push(el);
  }
  const made = new Map(relations.map(r => [r.id, arrivalInstantOf(r as unknown as { id: string; type: string; created_at?: unknown })] as const));
  const out = relations.flatMap(r => plainTieOf(r, elements, id => types.get(id)) ?? [])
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

/** The words a line shows, and how many more there are. */
export function lineWords(ties: readonly PlainTie[]): { shown: PlainTie[]; more: number } {
  return { shown: ties.slice(0, MOST_WORDS), more: Math.max(0, ties.length - MOST_WORDS) };
}

/** A word as a line has room for it; the whole of it goes in the title. */
export function drawnWord(word: string): string {
  const chars = [...word];
  return chars.length > WORD_DRAWN ? `${chars.slice(0, WORD_DRAWN - 1).join('').trimEnd()}…` : word;
}

/** "Brother: Joren Oske and Marit Oske": a tie said whole, beside its line. */
export function tieSaid(t: PlainTie, nameOf: (id: string) => string): string {
  return `${capitalise(t.word)}: ${nameOf(t.a)} and ${nameOf(t.b)}`;
}

/** The names `tieSaid` takes, off a world's elements. */
export const nameWithin = (byId: ReadonlyMap<string, Element>) => (id: string): string => {
  const el = byId.get(id);
  return el ? nameOrUnnamed(el) : '';
};
