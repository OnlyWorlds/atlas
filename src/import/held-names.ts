/**
 * Who and what is already in the open world, for a prompt a person gives a chat (1.131.0): the names by type, so
 * that what the chat sends back comes in under them. Without it an evening told by an older chat brought "Number
 * One" in beside No. 1. Pure.
 *
 * Left out: what is hidden, what is no part of the story as it stands (`forAChat`), and what nobody names in one
 * (a Pin, a Marker, a Zone, a Map).
 */
import { ALL_ELEMENT_TYPES, type Element, type ElementType } from '../core/types';
import { isHiddenMark } from '../core/hidden-mark';
import { isKnownOf } from '../sync/known-of';
import { handsOnAsProposed } from '../core/review-mark';
import { isRoomElement } from '../core/parlor-room';
import { isMessage } from '../core/message-parties';

/** Characters of names a prompt carries: some 10,000 tokens. Past it the list says how many it leaves out. */
export const NAMES_TAKE = 40_000;

/** Whom a story speaks of first; the rest in the standard's order. */
const FIRST: readonly ElementType[] = ['character', 'location', 'object', 'creature', 'institution', 'collective', 'family'];
const NOT_NAMED: ReadonlySet<ElementType> = new Set<ElementType>(['pin', 'marker', 'zone', 'map']);

/**
 * What a chat is told of a world: not what is only proposed (a doubt never reaches an AI as fact), what this
 * world only knows of, a room's working elements, or a message somebody sent.
 */
export const forAChat = (e: Element): boolean => !(handsOnAsProposed(e) || isKnownOf(e) || isRoomElement(e) || isMessage(e));

export interface HeldNames { text: string; listed: number; left: number }

export const heldNames = (elements: readonly Element[], take = NAMES_TAKE): string => namesHeld(elements, take).text;

export function namesHeld(elements: readonly Element[], take = NAMES_TAKE): HeldNames {
  const byType = new Map<ElementType, Set<string>>();
  for (const e of elements) {
    if (typeof e.name !== 'string' || NOT_NAMED.has(e.type) || isHiddenMark(e) || !forAChat(e)) continue;
    const name = e.name.trim();
    if (!name) continue;
    const names = byType.get(e.type) ?? new Set<string>();
    names.add(name);
    byType.set(e.type, names);
  }
  const lines: string[] = [];
  let room = take;
  let left = 0;
  let listed = 0;
  for (const type of [...FIRST, ...ALL_ELEMENT_TYPES.filter(t => !FIRST.includes(t))]) {
    const fit: string[] = [];
    for (const name of byType.get(type) ?? []) {
      const said = JSON.stringify(name); // quoted: a name may hold a comma or a line's end
      if (said.length + 2 > room) { left++; continue; }
      room -= said.length + 2;
      fit.push(said);
      listed++;
    }
    if (fit.length > 0) lines.push(`${type.charAt(0).toUpperCase()}${type.slice(1)}: ${fit.join(', ')}`);
  }
  if (left > 0) lines.push(`(and ${left} more, not listed here)`);
  return { text: lines.join('\n'), listed, left };
}
