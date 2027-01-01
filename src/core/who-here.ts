/**
 * "Who is here?" on a Location's own page (Atlas 1.170.0), the pure rules: on which page it is asked, who shows in
 * its row, whom a name being typed may already mean, and the words for them. The page draws it
 * (`middle/element-detail-who.ts`) and `ui/who-here-write.ts` writes it.
 *
 *   Characters alone, by their own `location`: whoever is in a Location within this one, and a Creature or an Object
 *   here, stay with Located here (`middle/element-detail-refs.ts`).
 */
import { compareInstants, instantOf, trimAndFold } from '@onlyworlds/sdk';
import type { Element, WorldRegistryEntry } from './types';
import { isFilled, linkIdOf } from './guide';
import { mayAdd, mayChange } from './may-change';
import { isRoomElement } from './parlor-room';
import { offerable } from './strand';
import { nameIn } from './strand-ties';
import { ownName } from './type-words';
import { isKnownOf } from '../sync/known-of';

/** At most this many names before "+2 more". */
export const WHO_SHOWN = 6;
/** And at most this many more at each press: a hall of five thousand is not drawn at once. */
export const WHO_MORE = 50;
/** At most this many of the world's Characters under a name being typed. */
export const WHO_OFFERED = 3;
/** The most OnlyWorlds holds in a name. */
export const NAME_MOST = 255;

/**
 * Does this page ask who is here? A Location's, wherever this person may add to the world: never in the tour or the
 * demo world (`demo`), on a Location known of only by name, on one kept here outside their view (`kept`), nor on a
 * parlor's own.
 */
export function asksWhoIsHere(el: Element, entry: WorldRegistryEntry | undefined, where: { demo: boolean; touring: boolean; kept: boolean }): boolean {
  return el.type === 'location' && !isKnownOf(el) && !isRoomElement(el)
    && entry?.demo !== true && !where.demo && !where.touring && !where.kept && mayAdd(entry);
}

const isHere = (el: Element, locationId: string): boolean =>
  el.type === 'character' && linkIdOf((el as { location?: unknown }).location) === locationId;

/**
 * The last touched first, as `newestEditFirst` (`core/guide.ts`) has it, each time read once: this runs at every letter,
 * over a whole world's Characters. Two touched in the same instant stand by their ids, so a redraw never swaps them.
 */
function lastTouchedFirst(els: readonly Element[]): Element[] {
  return els.map(el => ({ el, at: instantOf((el as { local_updated_at?: unknown }).local_updated_at) }))
    .sort((a, b) => (a.at === null || b.at === null ? Number(a.at === null) - Number(b.at === null) : compareInstants(b.at, a.at)) || (a.el.id < b.el.id ? -1 : 1))
    .map(x => x.el);
}

/** The Characters whose `location` is this very Location, the last touched first. */
export const whoIsHere = (all: readonly Element[], locationId: string): Element[] =>
  lastTouchedFirst(all.filter(el => isHere(el, locationId)));

/** What draws nothing at all. They stay in a name that has something else in it: an emoji of two people is held by one. */
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** A name as it is kept: one line, no space around it; empty where nobody could see it. */
export const tidyName = (typed: string): string => {
  const name = typed.replace(/\s+/g, ' ').trim();
  return name.replace(UNSEEN, '').trim() === '' ? '' : name;
};

/** Two names are the same whatever their capitals: a phone writes its own. */
export const nameKey = (name: string): string => trimAndFold(tidyName(name).normalize('NFC'));

/** Whoever is here already by the very name typed. */
export function sameNameHere(all: readonly Element[], locationId: string, name: string): Element | undefined {
  const key = nameKey(name);
  return all.find(el => isHere(el, locationId) && nameKey(ownName(el)) === key);
}

/**
 * The Characters elsewhere in the world whose name begins with what is typed, whom this person may move here: one of
 * that very name first, then the last touched. Whoever is here already stands in the row.
 */
export function offeredFor(all: readonly Element[], locationId: string, typed: string, entry: WorldRegistryEntry | undefined, kept: (id: string) => boolean): Element[] {
  const key = nameKey(typed);
  // One letter is nobody's name yet: in a large world it would offer three strangers.
  if ([...key].length < 2) return [];
  const same: Element[] = [];
  const begin: Element[] = [];
  for (const el of all) {
    if (el.type !== 'character') continue;
    const own = nameKey(ownName(el));
    if (!own.startsWith(key) || isHere(el, locationId) || !offerable(el, 'character') || kept(el.id) || !mayChange(entry, el)) continue;
    (own === key ? same : begin).push(el);
  }
  const first = lastTouchedFirst(same).slice(0, WHO_OFFERED);
  return first.length === WHO_OFFERED ? first : [...first, ...lastTouchedFirst(begin)].slice(0, WHO_OFFERED);
}

/** What the press on one offered does, with the Location it would take them from: that says who it is too. */
export function offerWords(el: Element, all: readonly Element[]): string {
  const raw = (el as { location?: unknown }).location;
  if (!isFilled(raw)) return `Put ${nameIn(el)} here`;
  const id = linkIdOf(raw);
  const at = id === null ? undefined : all.find(e => e.id === id);
  return `Move ${nameIn(el)} here from ${at ? nameIn(at) : "somewhere Atlas can't find here"}`;
}
