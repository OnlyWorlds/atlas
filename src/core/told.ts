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
import { rewriteOwLinks } from './ow-links';
import { isStoryNarrative } from './narrative-kind';
import { playKindOf } from './records';
import { offerable } from './strand';

/** How many stand before "+N more". */
export const TOLD_SHOWN = 6;
export const TOLD_HEADING = 'Told already';
export const TOLD_PRESS = 'Go on with this';
/**
 * Beside a story made of an Event, in the folder alone: the Event, and how much of its text was taken over, by its
 * length and a print of it (ATLAS_FIELDS.md), so that what the Event gains later can be told apart (`told-since.ts`).
 * Never the text: a world file carries an element's file as it lies, and the words somebody has taken out of both would
 * go with it.
 */
export const TOLD_FIELD = 'atlas_told';
const NOBODY = '00000000-0000-0000-0000-000000000000';
/** The words alone: the ids in a link's address, its lens's too, change when a world goes online. */
export const wordsAlone = (text: string): string => rewriteOwLinks(text, () => ({ id: NOBODY, lens: NOBODY }));
/** A print of the first `length` letters of such words. */
export function printOf(words: string, length = words.length): string {
  let h = 5381;
  for (let i = 0; i < length; i++) h = ((h << 5) + h + words.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
export function takenOver(text: string): { length: number; print: string } {
  const words = wordsAlone(text);
  return { length: words.length, print: printOf(words) };
}

const field = (el: Element, f: string): unknown => (el as unknown as Record<string, unknown>)[f];
const textOf = (el: Element): string => { const d = field(el, 'description'); return typeof d === 'string' ? d : ''; };

/** May the text of this Event be seen and passed on, and is there any? */
export const hasTold = (el: Element, kept: (id: string) => boolean): boolean =>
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
    events: [event.id], ...list('characters'), ...list('locations'), [TOLD_FIELD]: { event: event.id, ...takenOver(text) },
  } as Partial<Element>;
}
