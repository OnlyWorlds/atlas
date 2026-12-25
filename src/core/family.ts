/**
 * One person's family, read for drawing: the parents, the brothers and
 * sisters, each marriage with its own children. Pure: elements in, words and
 * ids out; `src/tabs/right/family-tab.ts` draws it.
 *
 * Who is whose is the SDK's answer alone (`familyTree`: Relations with
 * supertype Kinship and subtype Parent or Marriage). Nothing here guesses a tie.
 *
 * Hidden and proposed ties and people are read too and carry their word, as
 * the Web draws them (conv. 184): Atlas is the keeper's copy, so what the
 * world holds is shown, marked, never left out in silence.
 */
import { familyTree, type OwFamily, type OwFamilyTree } from '@onlyworlds/sdk';
import type { Element } from './types';
import { nameOrUnnamed, ownName } from './type-words';
import { isHiddenMark } from './hidden-mark';
import { proposedMarkOf, proposedWord } from './review-mark';
import { parseTemporalValue } from '../visualization/timeline/temporal-fields';

/** One place in the tree: a person, someone the world does not show, or a parent nobody named. */
export interface FamilyCard {
  /** Null for a parent the world records and does not name. */
  id: string | null;
  /** A Character that is here: only these can be pressed. */
  known: boolean;
  name: string;
  /** "1150 – 1201", "born 1172", or nothing. */
  life: string;
  /** "Hidden", "Proposed": on the person, or on every Relation that says the tie. */
  marks: string[];
  /** In the ring of someone who is their own ancestor. */
  odd: boolean;
  /** Has parents of their own to move up to. */
  up: boolean;
  /** How many children to move down to. */
  kids: number;
  /** What the card shows, in its order. */
  shown: string;
  /** What it shows, then the tie: the button's name, so a person who speaks what they see reaches it. */
  say: string;
}

export interface FamilyUnion {
  partner: FamilyCard;
  married: boolean;
  /** "married 1203 to 1214", "no marriage recorded"; empty when the other parent is not named. */
  tie: string;
  tieMarks: string[];
  children: FamilyCard[];
}

export interface FamilyView {
  me: FamilyCard;
  parents: FamilyCard[];
  /** Brothers and sisters with the same parents. */
  full: FamilyCard[];
  /** The others, by the parent they share: `half` where each has another parent who is named, else the world has not said yet. */
  rest: { label: string; half: boolean; cards: FamilyCard[] }[];
  unions: FamilyUnion[];
  /** Said when the Relations make this person their own ancestor. */
  loop: string | null;
  /** No tie at all is written down. */
  empty: boolean;
  /** What a screen reader hears once when the tree moves here. */
  said: string;
}

interface Read {
  tree: OwFamilyTree;
  byId: Map<string, Element>;
  families: Map<string, OwFamily>;
}

/** One reading for each elements array, which is replaced and never changed in place. */
const reads = new WeakMap<readonly Element[], Read>();

function readOf(elements: readonly Element[]): Read {
  let r = reads.get(elements);
  if (!r) {
    r = {
      tree: familyTree(elements, { hidden: true, proposed: true }),
      byId: new Map(elements.filter(e => !!e && typeof e === 'object').map(e => [e.id, e] as const)),
      families: new Map(),
    };
    reads.set(elements, r);
  }
  return r;
}

function familyOfPerson(r: Read, id: string): OwFamily {
  let f = r.families.get(id);
  if (!f) r.families.set(id, f = r.tree.of(id));
  return f;
}

/** First words that are no name of their own: "The Mad King" is never "The". */
const NOT_A_NAME = new Set([
  'the', 'a', 'an', 'lord', 'lady', 'sir', 'dame', 'ser', 'king', 'queen', 'prince', 'princess', 'duke', 'duchess',
  'count', 'countess', 'earl', 'baron', 'baroness', 'emperor', 'empress', 'saint', 'st', 'dr', 'mr', 'mrs', 'ms',
  'master', 'mistress', 'father', 'mother', 'brother', 'sister', 'uncle', 'aunt', 'old', 'young', 'captain', 'general',
]);

/** "Aldric" for Aldric Ferrow; the whole name when its first word is a title. */
export function shortName(el: Element | undefined): string {
  if (!el) return 'someone not shown here';
  const own = ownName(el);
  if (!own) return nameOrUnnamed(el);
  const first = own.split(/\s+/)[0];
  return NOT_A_NAME.has(first.toLowerCase().replace(/\.$/, '')) ? own : first;
}

/** Short names for several people said in one breath: two who share a first word keep their whole names. */
function shortNames(r: Read, ids: readonly string[]): string[] {
  const short = ids.map(id => shortName(r.byId.get(id)));
  return ids.map((id, i) => {
    const twin = short.some((s, j) => s === short[i] && ids[j] !== id);
    const el = r.byId.get(id);
    return twin && el ? nameOrUnnamed(el) : short[i];
  });
}

function marksOf(el: unknown): string[] {
  const proposed = proposedMarkOf(el);
  return [proposed ? proposedWord(proposed) : '', isHiddenMark(el) ? 'Hidden' : ''].filter(Boolean);
}

/** A tie's words: only when every Relation that says it carries a mark. */
function tieMarks(r: Read, relations: readonly string[]): string[] {
  const all = relations.map(id => marksOf(r.byId.get(id)));
  return all.length > 0 && all.every(m => m.length > 0) ? all[0] : [];
}

/**
 * The year someone died. The standard has no such field for a Character, so it
 * is read where a world keeps one of its own under this plain name.
 */
const DEATH_FIELDS = ['death_date', 'x_death_date'];

type DateWords = (n: number) => string;

function lifeOf(el: Element, date: DateWords): string {
  const rec = el as unknown as Record<string, unknown>;
  const b = parseTemporalValue(rec.birth_date);
  const d = DEATH_FIELDS.map(f => parseTemporalValue(rec[f])).find(v => v !== null) ?? null;
  if (b === null) return d === null ? '' : `died ${date(d)}`;
  return d === null ? `born ${date(b)}` : `${date(b)} – ${date(d)}`;
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const unique = (words: string[]): string[] => [...new Set(words)];

/** How many of a ring's people are named before "and N more". */
const LOOP_NAMED = 6;

/**
 * `loop` runs from the person up to the one whose parent they are said to be.
 * Said from the top down: each is named as a parent of the next.
 */
function loopLine(r: Read, loop: readonly string[]): string {
  const names = shortNames(r, loop);
  if (loop.length > LOOP_NAMED) {
    const through = names.slice(1, 4).join(', ');
    return `Going up from parent to parent, ${names[0]} comes back to ${names[0]}, through ${through} and ${loop.length - 4} more. That can't all be true.`;
  }
  const steps: string[] = [];
  for (let i = loop.length; i > 0; i--) steps.push(`${names[i % loop.length]} is named as a parent of ${names[i - 1]}`);
  return `${steps.slice(0, -1).join(', ')}, and ${steps[steps.length - 1]}. That can't all be true.`;
}

/**
 * Whose child a brother or sister is, where not both parents are shared: "Josiah's, with Ruth", or "Josiah's
 * child, no other parent yet" where the world has not said. A half brother is named by both his parents, never
 * weighed by a word. `whose`: null for a parent nobody named, '' for one the world does not show.
 */
function sharedLabel(whose: string | null, others: readonly (string | null)[], n: number): string {
  const named = others.filter((p): p is string => p !== null);
  const other = named.length ? `with ${named.join(' and ')}` : others.length ? 'the other parent not named' : 'no other parent yet';
  if (!whose) return `The same parent, ${whose === null ? 'not named' : 'not shown here'}${named.length ? `, ${other}` : ''}`;
  return named.length ? `${whose}, ${other}` : `${whose} ${n === 1 ? 'child' : 'children'}, ${other}`;
}

export function familyView(elements: readonly Element[], id: string, date: DateWords = String): FamilyView {
  const r = readOf(elements);
  const f = familyOfPerson(r, id);
  const loop = new Set(f.loop ?? []);

  const card = (pid: string | null, tie: string, o: { none?: string; marks?: string[]; up?: boolean; down?: boolean } = {}): FamilyCard => {
    const el = pid === null ? undefined : r.byId.get(pid);
    const known = !!el && el.type === 'character';
    const name = known ? nameOrUnnamed(el, { start: true }) : pid === null ? (o.none ?? 'Not named') : 'Someone not shown here';
    const life = known ? lifeOf(el, date) : '';
    const own = known ? familyOfPerson(r, pid!) : null;
    const up = !!o.up && !!own && own.parents.length > 0;
    const kids = o.down && own ? new Set(own.unions.flatMap(u => u.children.map(c => c.id))).size : 0;
    const marks = unique([...(known ? marksOf(el) : []), ...(o.marks ?? [])]);
    const odd = pid !== null && loop.has(pid);
    const shown = [name, life, up ? 'parents' : '', kids ? count(kids, 'child', 'children') : '', ...marks].filter(Boolean).join(', ');
    const say = [shown, tie, odd ? 'part of a loop' : ''].filter(Boolean).join(', ');
    return { id: pid, known, name, life, marks, odd, up, kids, shown, say };
  };

  const me = card(id, '');
  const parents = f.parents.map(p => card(p.id, `parent of ${me.name}`, { up: true, marks: tieMarks(r, p.relations) }));

  // A brother or sister is a tie read through a parent: marked when, for every parent the two share, theirs is.
  const siblingMarks = (sib: string, shared: readonly (string | null)[]): string[] => {
    const ties = familyOfPerson(r, sib).parents.filter(p => shared.includes(p.id)).map(p => tieMarks(r, p.relations));
    return ties.length > 0 && ties.every(m => m.length > 0) ? ties[0] : [];
  };
  // Each group is told by its own parents: the one shared, then the other one, or that none is written yet.
  const othersOf = (s: OwFamily['siblings'][number]): (string | null)[] => familyOfPerson(r, s.id).parents.map(p => p.id).filter(p => !s.shared.includes(p));
  const told = unique([...f.parents.map(p => p.id), ...f.siblings.flatMap(othersOf)].filter((p): p is string => p !== null));
  const short = new Map(shortNames(r, told).map((n, i) => [told[i], n] as const));
  const full: FamilyCard[] = [];
  const groups = new Map<string, { half: boolean; shared: string[]; others: (string | null)[]; sibs: OwFamily['siblings'] }>();
  const called = (p: string): string => short.get(p) ?? 'someone not shown here';
  for (const s of f.siblings) {
    if (s.half === false) { full.push(card(s.id, 'brother or sister, same parents', { down: true, marks: siblingMarks(s.id, s.shared) })); continue; }
    const others = othersOf(s);
    const key = JSON.stringify([s.half === true, [...s.shared].sort(), [...others].sort()]);
    const g = groups.get(key);
    if (g) { g.sibs.push(s); continue; }
    groups.set(key, { half: s.half === true, shared: s.shared.filter((p): p is string => p !== null), others, sibs: [s] });
  }
  const rest = [...groups.values()].map(g => {
    const whose = g.shared.length === 0 ? null : g.shared.every(p => r.byId.has(p)) ? `${g.shared.map(called).join(' and ')}'s` : '';
    // A parent with no name begins the label as a line begins.
    const first = r.byId.get(g.shared[0] ?? '');
    const head = whose && first && !ownName(first) ? nameOrUnnamed(first, { start: true }) : '';
    const say = (n: number): string => sharedLabel(whose, g.others.map(p => p === null ? null : called(p)), n);
    return {
      label: head + say(g.sibs.length).slice(head.length), half: g.half,
      cards: g.sibs.map(s => card(s.id, `${g.half ? 'half ' : ''}brother or sister, ${say(1)}`, { down: true, marks: siblingMarks(s.id, s.shared) })),
    };
  });

  const unions = f.unions.map((u): FamilyUnion => {
    const married = u.marriages.length > 0;
    const spans = u.marriages.map(m => marriageSpan(r.byId.get(m), date)).filter(Boolean);
    const tie = married ? `married${spans.length ? ` ${spans.join(', then ')}` : ''}` : u.partner !== null ? 'no marriage recorded' : '';
    const partner = card(u.partner, married ? tie : `other parent${tie ? `, ${tie}` : ''}`, { none: 'Other parent not named' });
    const childTie = u.partner === null ? 'child, other parent not named' : `child with ${partner.known ? partner.name : 'someone not shown here'}`;
    // The child stands here by two ties: this person's and the partner's.
    const children = u.children.map(c => {
      const theirs = u.partner === null ? undefined : familyOfPerson(r, c.id).parents.find(p => p.id === u.partner);
      return card(c.id, childTie, { down: true, marks: [...tieMarks(r, c.relations), ...(theirs ? tieMarks(r, theirs.relations) : [])] });
    });
    return { partner, married, tie, tieMarks: tieMarks(r, u.marriages), children };
  });

  const kids = new Set(unions.flatMap(u => u.children.map(c => c.id))).size;
  const partners = unions.filter(u => u.partner.id !== null).length;
  const counts = [
    parents.length ? count(parents.length, 'parent', 'parents') : '',
    f.siblings.length ? count(f.siblings.length, 'brother or sister', 'brothers and sisters') : '',
    partners ? count(partners, 'partner', 'partners') : '',
    kids ? count(kids, 'child', 'children') : '',
  ].filter(Boolean).join(', ');
  return {
    me, parents, full,
    rest,
    unions,
    loop: f.loop ? loopLine(r, f.loop) : null,
    empty: parents.length === 0 && unions.length === 0 && f.siblings.length === 0,
    said: `The family of ${me.name}${counts ? `: ${counts}` : ''}.`,
  };
}

/** "1203 to 1214", "1216", "until 1214", or nothing for a marriage with no dates. */
function marriageSpan(rel: Element | undefined, date: DateWords): string {
  const rec = (rel ?? {}) as unknown as Record<string, unknown>;
  const a = parseTemporalValue(rec.start_date);
  const z = parseTemporalValue(rec.end_date);
  if (a === null) return z === null ? '' : `until ${date(z)}`;
  return z === null ? date(a) : `${date(a)} to ${date(z)}`;
}

export type KinKind = 'parent' | 'marriage' | 'child';

/** The ties that can be added to someone: a parent only while fewer than two are written, a place nobody is named for included. */
export function kinToAdd(view: FamilyView): KinKind[] {
  return view.parents.length < 2 ? ['parent', 'marriage', 'child'] : ['marriage', 'child'];
}

/** Why somebody cannot be picked: the person themselves, already this kin, a ring in the family, two parents written. */
export type KinBar = 'self' | 'held' | 'ring' | 'two-parents';

/** Said after the name of somebody who cannot be picked. */
export function kinBarWords(bar: KinBar | undefined, kind: KinKind, me: string): string {
  if (bar === 'self') return 'is the one this family is drawn for, so cannot be picked.';
  if (bar === 'held') return kind === 'marriage' ? `is married to ${me} already.` : `is ${me}'s ${kind} already.`;
  if (bar === 'two-parents') return 'has two parents already.';
  if (bar === 'ring') return kind === 'parent' ? `descends from ${me}, so cannot be a parent here.` : `is among the ancestors of ${me}, so cannot be a child here.`;
  return 'is in this world, but cannot be picked here.';
}

/**
 * Who is not offered for a tie: the person, whoever holds it already, a child
 * with two parents written, and anyone it would make their own ancestor; each with its reason.
 */
export function kinLeftOut(elements: readonly Element[], id: string, kind: KinKind): Map<string, KinBar> {
  const r = readOf(elements);
  const f = familyOfPerson(r, id);
  const out = new Map<string, KinBar>([[id, 'self']]);
  if (kind === 'marriage') {
    for (const u of f.unions) if (u.partner !== null && u.marriages.length) out.set(u.partner, 'held');
    return out;
  }
  const children = (of: OwFamily): string[] => of.unions.flatMap(u => u.children.map(c => c.id));
  const parents = (of: OwFamily): string[] => of.parents.flatMap(p => (p.id === null ? [] : [p.id]));
  // A new parent from among the descendants, or a new child from among the ancestors, would close a ring.
  const step = kind === 'parent' ? children : parents;
  const walk = [id];
  for (let i = 0; i < walk.length; i++) {
    for (const next of step(familyOfPerson(r, walk[i]))) if (!out.has(next)) { out.set(next, 'ring'); walk.push(next); }
  }
  for (const held of kind === 'parent' ? parents(f) : children(f)) out.set(held, 'held');
  if (kind === 'child') for (const el of r.byId.values()) if (el.type === 'character' && !out.has(el.id) && familyOfPerson(r, el.id).parents.length > 1) out.set(el.id, 'two-parents');
  return out;
}

/**
 * The Relation that says a tie, as the standard's convention writes it: a
 * parent is the `actor` and the child in `characters`; a marriage names its
 * two in `characters` and has no `actor`.
 */
export function kinRelation(kind: KinKind, me: Element, other: Element): Partial<Element> {
  if (kind === 'marriage') {
    return {
      name: `Marriage of ${nameOrUnnamed(me)} and ${nameOrUnnamed(other)}`,
      supertype: 'Kinship', subtype: 'Marriage', characters: [me.id, other.id],
    } as Partial<Element>;
  }
  const [parent, child] = kind === 'parent' ? [other, me] : [me, other];
  return {
    name: `${nameOrUnnamed(parent, { start: true })}, parent of ${nameOrUnnamed(child)}`,
    supertype: 'Kinship', subtype: 'Parent', actor: parent.id, characters: [child.id],
  } as Partial<Element>;
}
