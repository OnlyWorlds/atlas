/**
 * What somebody has told already (Atlas 1.173.0), pure: the Events with a description that no story names, so that
 * whoever comes to write finds their own words to go on from, and the story that is made of one.
 *
 * An Event counts only where this person may see the whole of it, and where making a story of it gives nothing away: not
 * one known of only by name, kept here outside the key's view, held for review, hidden, a parlor's own, or what a game
 * recorded.
 */
import type { Element } from './types';
import { newestEditFirst } from './guide';
import { isHiddenMark } from './hidden-mark';
import { linkIdsOf } from './link-ids';
import { isStoryNarrative } from './narrative-kind';
import { playKindOf } from './records';
import { offerable } from './strand';

/** How many stand before "+N more". */
export const TOLD_SHOWN = 6;
export const TOLD_HEADING = "What you've told already";
export const TOLD_PRESS = 'Go on with this';
/** Beside a story made of an Event, in the folder alone: the Event, and its text as it was taken over (ATLAS_FIELDS.md). */
export const TOLD_FIELD = 'atlas_told';

const field = (el: Element, f: string): unknown => (el as unknown as Record<string, unknown>)[f];
const textOf = (el: Element): string => { const d = field(el, 'description'); return typeof d === 'string' ? d : ''; };

const hasTold = (el: Element, kept: (id: string) => boolean): boolean =>
  offerable(el, 'event') && textOf(el).trim() !== '' && !isHiddenMark(el) && !kept(el.id) && playKindOf(el) === null;
const names = (story: Element, eventId: string): boolean => linkIdsOf(field(story, 'events')).includes(eventId);

/** The Events told and not gone on from, the one edited last first. */
export function toldEvents(elements: readonly Element[], kept: (id: string) => boolean): Element[] {
  const told = elements.filter(e => e.type === 'event' && hasTold(e, kept));
  if (told.length === 0) return told;
  const named = new Set(elements.filter(isStoryNarrative).flatMap(s => linkIdsOf(field(s, 'events'))));
  // Two edited in the same instant stand by their ids, so a redraw never swaps them.
  return told.filter(e => !named.has(e.id)).sort((a, b) => newestEditFirst(a, b) || (a.id < b.id ? -1 : 1));
}

/** Is this one of them? */
export const isTold = (el: Element, elements: readonly Element[], kept: (id: string) => boolean): boolean =>
  hasTold(el, kept) && !storyNaming(el.id, elements);

/** A story that names this Event. */
export const storyNaming = (eventId: string, elements: readonly Element[]): Element | undefined =>
  elements.find(e => isStoryNarrative(e) && names(e, eventId));

/** The story made of an Event: its name, its text, whom and which Locations it names, and the Event itself. */
export function storyOfTold(event: Element, supertype: string, order: number): Partial<Element> {
  const text = textOf(event);
  const list = (f: string): Record<string, string[]> => { const ids = [...new Set(linkIdsOf(field(event, f)))]; return ids.length > 0 ? { [f]: ids } : {}; };
  return {
    name: typeof event.name === 'string' ? event.name : '', supertype, order, story: text,
    events: [event.id], ...list('characters'), ...list('locations'), [TOLD_FIELD]: { event: event.id, text },
  } as Partial<Element>;
}
