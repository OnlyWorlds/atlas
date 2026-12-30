/**
 * What the card for a story or an Event offers a small world on Home (Atlas 1.155.0), pure: the other Characters who
 * may have been in it, a tick each (`whoElse`, `whoChanges`); who was in it, as its box says it
 * (`whoWasIn`); and a story or an Event written before the strand asked for one, by its name (`haveOne`).
 *
 * A tick writes the opener's `characters`, the same field for a story and an Event, so it outlives a change of kind.
 * Somebody the story has another word for (the lead, the antagonist, the narrator) is said in that word, never asked.
 */
import type { Element, WorldRegistryEntry } from './types';
import { linkIdOf, newestEditFirst } from './guide';
import { isHiddenMark } from './hidden-mark';
import { linkIdsOf } from './link-ids';
import { mayAdd, mayChange } from './may-change';
import { playNarrativeIds } from './records';
import { belongKind, SMALL_WORLD } from './short-page';
import { countedElements } from './strand-journey';
import { otherWordsLine, tieViews, tieWords, type OpenerKind, type TieView } from './strand-ties';
import { othersOf, tiesOfPerson } from './tie-line';
import { ownName } from './type-words';

export const WHO_QUESTION = 'Who else was in it?';
export const HAVE_QUESTION = 'Use one you have?';
/** At most this many ticks before "+2 more", and this many names in the box. */
export const WHO_SHOWN = 6;
export const WHO_NAMED = 4;
/** With more than this many written already they are a list's business, at the card's foot. */
export const HAVE_MOST = 2;

type Kept = (id: string) => boolean;

/** The ticks somebody touched, by the Character's id. */
export type WhoTicks = Readonly<Record<string, boolean>>;

/** The word a story has for somebody in it; `in`: its list alone, or an Event's. */
export type WhoRole = 'protagonist' | 'antagonist' | 'narrator' | 'in';

const ROLES = ['protagonist', 'antagonist', 'narrator'] as const;

const field = (el: Element, f: string): unknown => (el as unknown as Record<string, unknown>)[f];

/** What this opener calls the Character, read in any shape a tool writes a link in; null for nobody of its own. */
export function roleIn(opener: Element, id: string): WhoRole | null {
  if (opener.type === 'narrative') {
    const role = ROLES.find(f => linkIdOf(field(opener, f)) === id);
    if (role) return role;
  }
  return linkIdsOf(field(opener, 'characters')).includes(id) ? 'in' : null;
}

/** "takes the lead", "is the narrator", "plays a part": the strand's own words, without the name. */
export function roleWords(role: WhoRole, kind: OpenerKind): string {
  if (role === 'in') return tieWords(kind === 'event' ? 'involved' : 'part', 'character', {});
  return role === 'protagonist' ? tieWords('lead', 'character', {}) : otherWordsLine(role, 'character', {});
}

export interface WhoElse {
  /** Whom a tick puts into it or takes out, in the order they are offered. */
  ticks: Array<{ el: Element; view: TieView }>;
  /** Who is in the picked story by a word no tick here writes. */
  said: Array<{ el: Element; role: WhoRole }>;
}

/**
 * Whom the card asks about beside the strand's Character: whoever is tied to them first, then the last touched.
 * `picked`: the story or Event chosen from the world, whose own people start ticked; null for one being made.
 * Null for nobody to ask about: a larger world, no Character yet, or no other in it. Who is hidden or waits for
 * review is not offered, and nobody is where this person may not change the picked one.
 */
export function whoElse(me: Element | undefined, picked: Element | null, kind: OpenerKind, all: readonly Element[], entry: WorldRegistryEntry | undefined, kept: Kept): WhoElse | null {
  const others = me ? othersOf(me, all, entry, kept)?.filter(e => !isHiddenMark(e)) : null;
  if (!me || !others || others.length === 0 || (picked && !mayChange(entry, picked))) return null;
  const tied = new Set(tiesOfPerson(all, me.id).flatMap(t => [t.a, t.b]));
  const byId = new Map(all.map(e => [e.id, e] as const));
  const out: WhoElse = { ticks: [], said: [] };
  for (const el of [...others.filter(e => tied.has(e.id)), ...others.filter(e => !tied.has(e.id))]) {
    const view = tieViews('opener', { opener: picked?.id ?? null, character: el.id }, kind, byId).find(v => v.field === 'characters')!;
    const role = picked ? roleIn(picked, el.id) : null;
    // Named in the list in a shape a tick can't take out again: said, as a role is.
    if (role && (role !== 'in' || !view.now)) out.said.push({ el, role });
    else out.ticks.push({ el, view });
  }
  return out;
}

export const whoTicked = (t: WhoElse['ticks'][number], touched: WhoTicks): boolean => touched[t.el.id] ?? t.view.now;

/** The ticks as the card shows them: the first ones, or all, always all where somebody further down is ticked. */
export function whoShown(w: WhoElse, touched: WhoTicks, all: boolean): WhoElse['ticks'] {
  return all || w.ticks.slice(WHO_SHOWN).some(t => whoTicked(t, touched)) ? w.ticks : w.ticks.slice(0, WHO_SHOWN);
}

/** What a press writes of them: exactly the ticks that say something the world does not hold. */
export function whoChanges(w: WhoElse | null, touched: WhoTicks): Array<{ view: TieView; set: boolean; who: true }> {
  return (w?.ticks ?? []).filter(t => whoTicked(t, touched) !== t.view.now).map(t => ({ view: t.view, set: !t.view.now, who: true }));
}

/**
 * Who was in the strand's opener beside its Character, as the world holds it: first those its list alone names, in
 * the list's order, then whoever it has a word for. Null in a larger world and in one nothing may be added to.
 */
export function whoWasIn(opener: Element | undefined, meId: string | null, all: readonly Element[], entry: WorldRegistryEntry | undefined, kept: Kept): Array<{ el: Element; role: WhoRole }> | null {
  if (!opener || !mayAdd(entry)) return null;
  const counted = countedElements(all, kept);
  if (counted.length > SMALL_WORLD) return null;
  const people = new Map(counted.filter(e => e.type === 'character' && e.id !== meId).map(e => [e.id, e] as const));
  const ids = [...linkIdsOf(field(opener, 'characters')), ...(opener.type === 'narrative' ? ROLES.flatMap(f => linkIdOf(field(opener, f)) ?? []) : [])];
  const named = [...new Set(ids)].flatMap(id => { const el = people.get(id); return el ? [{ el, role: roleIn(opener, id)! }] : []; });
  return [...named.filter(n => n.role === 'in'), ...named.filter(n => n.role !== 'in')];
}

/**
 * The stories and Events a small world holds outside its strand, where they are few enough to be offered by name:
 * the last touched first, none at all with more than two. Never one without a name, a hidden one, one held for
 * review, a page, a knowledge entry or what a game recorded.
 */
export function haveOne(strandIds: readonly (string | undefined)[], all: readonly Element[], kept: Kept): Element[] {
  const counted = countedElements(all, kept);
  if (counted.length > SMALL_WORLD) return [];
  const played = playNarrativeIds(all);
  const mine = counted.filter(e => {
    const kind = belongKind(e, played);
    return (kind === 'story' || kind === 'event') && !strandIds.includes(e.id) && !isHiddenMark(e) && ownName(e) !== '';
  });
  return mine.length > HAVE_MOST ? [] : mine.sort(newestEditFirst);
}
