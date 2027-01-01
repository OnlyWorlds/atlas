/**
 * Whom a story or an Event names already, for the strand it opens (Atlas 1.173.0), pure: its Characters and its
 * Locations that could stand there, and the one of each it takes along into a slot nobody fills. Somebody who has
 * just said who was in it is never asked to make them up again.
 *
 * Never somebody hidden, held for review, kept here outside the key's view, or known of only by name.
 */
import type { Element } from './types';
import { linkIdOf } from './guide';
import { isHiddenMark } from './hidden-mark';
import { linkIdsOf } from './link-ids';
import { offerable } from './strand';

export type NamedSlot = 'character' | 'location';
export const NAMED_SLOTS: readonly NamedSlot[] = ['character', 'location'];
/** At most this many by name on a card before "+2 more". */
export const NAMED_SHOWN = 6;

/** Could this element fill the slot by being named: what a press writes asks it again of the folder. */
export const mayBeNamed = (el: Element | null | undefined, slot: NamedSlot): boolean => !!el && offerable(el, slot) && !isHiddenMark(el);

/**
 * Who the opener names for a slot, each once, in the order they are offered: a story's lead, then its list of
 * Characters, then its antagonist and its narrator; an Event's own list; for the Location, either's list.
 */
export function namedIn(opener: Element | undefined, slot: NamedSlot, byId: ReadonlyMap<string, Element>, kept: (id: string) => boolean): Element[] {
  if (!opener) return [];
  const field = (f: string): unknown => (opener as unknown as Record<string, unknown>)[f];
  const one = (f: string): string[] => { const id = opener.type === 'narrative' ? linkIdOf(field(f)) : null; return id ? [id] : []; };
  const ids = slot === 'location' ? linkIdsOf(field('locations'))
    : [...one('protagonist'), ...linkIdsOf(field('characters')), ...one('antagonist'), ...one('narrator')];
  return [...new Set(ids)].flatMap(id => { const el = byId.get(id); return mayBeNamed(el, slot) && !kept(id) ? [el!] : []; });
}

export type Brings = Partial<Record<NamedSlot, Element>>;

/**
 * Whom a story or an Event made the strand's brings along: for each slot nobody fills (`filled`), the one it names, and
 * nobody where it names several. A story's lead counts first: one lead is one, whoever else is in it.
 */
export function bringsAlong(opener: Element, filled: (slot: NamedSlot) => boolean, byId: ReadonlyMap<string, Element>, kept: (id: string) => boolean): Brings {
  const out: Brings = {};
  for (const slot of NAMED_SLOTS) {
    if (filled(slot)) continue;
    const named = namedIn(opener, slot, byId, kept);
    const lead = slot === 'character' && opener.type === 'narrative' ? linkIdOf((opener as unknown as Record<string, unknown>).protagonist) : null;
    const one = named.find(e => e.id === lead) ?? (named.length === 1 ? named[0] : undefined);
    if (one) out[slot] = one;
  }
  return out;
}
