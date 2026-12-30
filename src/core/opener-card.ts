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
import { otherWordsLine, tieGroup, tieViews, tieWords, type OpenerKind, type ThreeSlot, type TieKey, type TieTicks, type TieView } from './strand-ties';
import { tiesOfPerson } from './tie-line';
import { ownName } from './type-words';

export const WHO_QUESTION = 'Who else was in it?';
export const HAVE_QUESTION = 'Use one you have?';
/** At most this many ticks before "+2 more", and this many names in the box. */
export const WHO_SHOWN = 6;
export const WHO_NAMED = 4;
/** With more than this many written already they are a list's business, at the card's foot. */
export const HAVE_MOST = 2;

type Kept = (id: string) => boolean;

/**
 * A tick somebody touched, by the Character it is about: what the card showed when it was touched, and what it was
 * left at. Left as it was shown it is no change, and the row follows the world again.
 */
export type WhoTicks = Readonly<Record<string, { was: boolean; on: boolean }>>;
/** The touched ticks of a card's own lines, by whom or what each line is about: they never pass to another in that place. */
export type OwnedTicks = Readonly<Record<string, TieTicks>>;

/** A word a story has for somebody beside its list of Characters. */
export type WhoRole = 'protagonist' | 'antagonist' | 'narrator';
const ROLES: readonly WhoRole[] = ['protagonist', 'antagonist', 'narrator'];

const field = (el: Element, f: string): unknown => (el as unknown as Record<string, unknown>)[f];
const names = (raw: unknown, id: string): boolean => linkIdOf(raw) === id || linkIdsOf(raw).includes(id);

/** What this opener calls the Character beside its list, read in any shape a tool writes a link in. */
export const rolesIn = (opener: Element, id: string): WhoRole[] =>
  (opener.type === 'narrative' ? ROLES.filter(f => names(field(opener, f), id)) : []);

/** "takes the lead", "is the antagonist and the narrator", "plays a part": the strand's own words, without the name. */
export function roleWords(roles: readonly WhoRole[], kind: OpenerKind): string {
  if (roles.length === 0) return tieWords(kind === 'event' ? 'involved' : 'part', 'character', {});
  return roles.map(r => (r === 'protagonist' ? tieWords('lead', 'character', {}) : otherWordsLine(r, 'character', {})))
    .join(' and ').replace(' and is the narrator', roles.includes('antagonist') ? ' and the narrator' : '$&');
}

// ---- Whose tick it is ----

const isDo = (key: TieKey): boolean => tieGroup(key) === 'do';
const changed = (t: WhoTicks[string] | undefined): boolean => !!t && t.on !== t.was;
const aboutOf = (v: TieView, slot: ThreeSlot): string => (v.on === slot ? v.toId : v.onId) ?? '';

/**
 * The touched ticks of the lines drawn now. Somebody ticked as one of the others who is the strand's Character since
 * keeps that tick on their own line: in it, and not the lead.
 */
export function ticksOn(views: readonly TieView[], slot: ThreeSlot, ticks: OwnedTicks, who: WhoTicks): TieTicks {
  const out: TieTicks = {};
  for (const v of views) {
    const about = aboutOf(v, slot);
    const mine = ticks[about]?.[v.key];
    const w = who[about];
    const said = mine !== undefined || !isDo(v.key) || !changed(w) ? mine : v.key === 'lead' ? (w.on && !v.now ? false : undefined) : w.on;
    if (said !== undefined) out[v.key] = said;
  }
  return out;
}

/** The ticks of the others, with whoever was the strand's Character when their own lines were touched. */
export function whoOn(ticks: OwnedTicks, who: WhoTicks): WhoTicks {
  const out: Record<string, { was: boolean; on: boolean }> = { ...who };
  for (const [id, t] of Object.entries(ticks)) {
    const on = t.lead || t.part || t.involved ? true : t.part === false || t.involved === false ? false : null;
    if (on !== null && !out[id]) out[id] = { was: !on, on };
  }
  return out;
}

/** One of the card's own lines touched: from here on that is what is known of whom it is about. */
export function touchLine(v: TieView, on: boolean, views: readonly TieView[], slot: ThreeSlot, ticks: OwnedTicks, who: WhoTicks): { ticks: OwnedTicks; who: WhoTicks } {
  const about = aboutOf(v, slot);
  const { [about]: before, ...rest } = who;
  const kept = isDo(v.key) && before ? ticksOn(views.filter(x => isDo(x.key)), slot, ticks, who) : {};
  const next: TieTicks = { ...ticks[about], ...kept, [v.key]: on };
  // "Plays a part" and "was involved" are one field: ticked in a story it is ticked in an Event, and gone with it.
  const twin = v.key === 'part' ? 'involved' : v.key === 'involved' ? 'part' : null;
  if (twin && on) next[twin] = true;
  else if (twin && next[twin]) delete next[twin];
  return { ticks: { ...ticks, [about]: next }, who: isDo(v.key) ? rest : who };
}

/** One of the others touched. `shown`: how the row stood before the press; `start`: how it stands with nobody's hand on it. */
export function touchWho(id: string, shown: boolean, start: boolean, ticks: OwnedTicks, who: WhoTicks): { ticks: OwnedTicks; who: WhoTicks } {
  const { lead: _l, part: _p, involved: _i, ...rest } = ticks[id] ?? {};
  return { ticks: { ...ticks, [id]: rest }, who: { ...who, [id]: { was: changed(who[id]) ? who[id].was : start, on: !shown } } };
}

// ---- Who may be offered ----

export interface WhoTick {
  el: Element;
  view: TieView;
  /** Ticked before anybody touched it: in it now, or its lead until this press. */
  start: boolean;
  /** Its lead, whose place the strand's Character takes with this press. */
  leads: boolean;
}

export interface WhoElse {
  /** Whom a tick puts into it or takes out, in the order they are offered. */
  ticks: WhoTick[];
  /** Who is in the picked story by a word no tick here writes. */
  said: Array<{ el: Element; roles: WhoRole[] }>;
}

export interface WhoAsk {
  me: Element | undefined;
  /** The story or Event chosen from the world, whose own people start ticked; null for one being made. */
  picked: Element | null;
  kind: OpenerKind;
  all: readonly Element[];
  entry: WorldRegistryEntry | undefined;
  kept: Kept;
  /** Somebody has been ticked on this card: it goes on asking whatever the world has grown to. */
  stays?: boolean;
  /** The strand's Character is ticked as the lead, in another's place. */
  leadGoes?: boolean;
}

/**
 * Whom the card asks about beside the strand's Character: whoever is tied to them first, then the last touched.
 * Null for nobody to ask about: a larger world, no Character yet, or no other in it. Who is hidden or waits for
 * review is not offered, and nobody is where this person may not change the picked one.
 */
export function whoElse({ me, picked, kind, all, entry, kept, stays, leadGoes }: WhoAsk): WhoElse | null {
  const none: ReadonlySet<string> = new Set();
  if (!me || belongKind(me, none) !== 'character' || kept(me.id) || !mayAdd(entry) || (picked && !mayChange(entry, picked))) return null;
  const counted = countedElements(all, kept);
  if (!stays && counted.length > SMALL_WORLD) return null;
  const others = counted.filter(e => e.id !== me.id && belongKind(e, none) === 'character' && !isHiddenMark(e)).sort(newestEditFirst);
  if (others.length === 0) return null;
  const tied = new Set(tiesOfPerson(all, me.id).flatMap(t => [t.a, t.b]));
  const byId = new Map(all.map(e => [e.id, e] as const));
  const out: WhoElse = { ticks: [], said: [] };
  for (const el of [...others.filter(e => tied.has(e.id)), ...others.filter(e => !tied.has(e.id))]) {
    const view = tieViews('opener', { opener: picked?.id ?? null, character: el.id }, kind, byId).find(v => v.field === 'characters')!;
    const named = picked ? rolesIn(picked, el.id) : [];
    const leads = !!leadGoes && named.includes('protagonist');
    const roles = leads ? named.filter(r => r !== 'protagonist') : named;
    // Named in the list in a shape a tick can't take out again: said, as a role is.
    const odd = picked ? linkIdsOf(field(picked, 'characters')).filter(x => x === el.id).length > (Array.isArray(view.raw) ? view.raw.filter(x => x === el.id).length : 0) : false;
    if (roles.length > 0 || odd) out.said.push({ el, roles });
    else out.ticks.push({ el, view, start: view.now || leads, leads });
  }
  return out;
}

export const whoTicked = (t: WhoTick, touched: WhoTicks): boolean => (changed(touched[t.el.id]) ? touched[t.el.id].on : t.start);

/** The ticks as the card shows them: the first ones, whoever is ticked and whoever was touched, or all. */
export const whoShown = (w: WhoElse, touched: WhoTicks, all: boolean): WhoTick[] =>
  w.ticks.filter((t, i) => all || i < WHO_SHOWN || whoTicked(t, touched) || !!touched[t.el.id]);

/** What a press writes of them: exactly the ticks somebody changed, and a replaced lead who stays in it. The write joins each to the file as it is then. */
export function whoChanges(w: WhoElse | null, touched: WhoTicks): Array<{ view: TieView; set: boolean; who: true }> {
  return (w?.ticks ?? []).filter(t => (changed(touched[t.el.id]) || t.start !== t.view.now) && (t.view.onId !== null || whoTicked(t, touched)))
    .map(t => ({ view: t.view, set: whoTicked(t, touched), who: true }));
}

/**
 * Who was in the strand's opener beside its Character, as the world holds it: first those its list alone names, in
 * the list's order, then whoever it has a word for. Null in a larger world, unless who was in it was asked of this one
 * (`asked`), and in one nothing may be added to.
 */
export function whoWasIn(opener: Element | undefined, meId: string | null, all: readonly Element[], entry: WorldRegistryEntry | undefined, kept: Kept, asked = false): Array<{ el: Element; roles: WhoRole[] }> | null {
  if (!opener || !mayAdd(entry)) return null;
  const counted = countedElements(all, kept);
  if (!asked && counted.length > SMALL_WORLD) return null;
  const people = new Map(counted.filter(e => e.type === 'character' && e.id !== meId).map(e => [e.id, e] as const));
  const ids = [...linkIdsOf(field(opener, 'characters')), ...(opener.type === 'narrative' ? ROLES.flatMap(f => [linkIdOf(field(opener, f)) ?? '', ...linkIdsOf(field(opener, f))]) : [])];
  const named = [...new Set(ids)].flatMap(id => { const el = people.get(id); return el ? [{ el, roles: rolesIn(opener, id) }] : []; });
  return [...named.filter(n => n.roles.length === 0), ...named.filter(n => n.roles.length > 0)];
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
