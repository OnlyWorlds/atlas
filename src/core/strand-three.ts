/**
 * A stopgap reader for a strand of three (schema-dist `profiles/strand.md`, "The reading"), behind the
 * SDK's own `strandOf`: a mark with the member `character` is read here, every other value by the SDK
 * as before. It goes the day the SDK pin reads a strand of three itself; its cases are the profile's
 * fixture (`tests/fixtures/strand.fixture.json`), and nothing but `core/strand.ts` imports it.
 *
 * Whether an element is in the reader's view and of a slot's kind is never decided here: each slot is
 * asked of the SDK's reader through a probe story that hangs the element where a strand of five would
 * (its Event, its protagonist, a protagonist's Location), so the view's rule keeps its one home. Ties
 * are read from the bodies as they stand, which is what the owner is served: the owner's rung only.
 */
import { strandOf as strandOfFive, type OwStrand as SdkStrand } from '@onlyworlds/sdk';

/** One link field from one of the strand's elements to another. */
export interface StrandTie { from: string; field: string; to: string }

/** The strand as read: the SDK's six keys, and for a strand of three with a filled slot its `ties`. */
export type OwStrand = SdkStrand & { ties?: StrandTie[] };

export interface ThreeMark { narrative: string | null; event: string | null; character: string | null; location: string | null }

/** A member as the profile reads it: a non-empty string, or null for unset; undefined when it is neither. */
function member(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** The member that tells a three: an own `character`, whatever it holds. */
export function hasCharacter(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.prototype.hasOwnProperty.call(value, 'character');
}

/**
 * The stored value as a mark of three, or null: an object with its own member `character` (null counts),
 * each of the four members a non-empty string, null or absent, and at least one of them set.
 */
export function threeMarkOf(value: unknown): ThreeMark | null {
  if (!hasCharacter(value)) return null;
  const v = value as Record<string, unknown>;
  const [narrative, event, character, location] = [member(v.narrative), member(v.event), member(v.character), member(v.location)];
  if (narrative === undefined || event === undefined || character === undefined || location === undefined) return null;
  if (!narrative && !event && !character && !location) return null;
  return { narrative, event, character, location };
}

/** The profile's table of ties, in its order. */
const TIES: ReadonlyArray<readonly ['narrative' | 'event' | 'character' | 'location', string, 'character' | 'location']> = [
  ['narrative', 'protagonist', 'character'],
  ['narrative', 'antagonist', 'character'],
  ['narrative', 'narrator', 'character'],
  ['narrative', 'characters', 'character'],
  ['event', 'characters', 'character'],
  ['character', 'location', 'location'],
  ['character', 'birthplace', 'location'],
  ['location', 'founders', 'character'],
  ['narrative', 'locations', 'location'],
  ['event', 'locations', 'location'],
];

const LISTS: ReadonlySet<string> = new Set(['characters', 'founders', 'locations']);

const PROBE_STORY = 'atlas-strand-probe-story';
const PROBE_CHARACTER = 'atlas-strand-probe-character';

type World = Parameters<typeof strandOfFive>[0];
type Reader = Parameters<typeof strandOfFive>[1];

/** The world's strand, of either form, at the owner's rung. */
export function strandOf(world: World, reader: Reader): OwStrand {
  const mark = threeMarkOf(world.x_strand);
  // A value with the member `character` that is no mark of three is no mark at all, never one of five.
  if (!mark) return strandOfFive(hasCharacter(world.x_strand) ? { ...world, x_strand: undefined } : world, reader);
  const elements = world.elements as unknown as ReadonlyArray<Record<string, unknown>>;
  const ask = (probes: Array<Record<string, unknown>>, x_strand: unknown): SdkStrand =>
    strandOfFive({ ...world, elements: [...elements, ...probes], x_strand } as never, reader);
  const probe = (extra: Record<string, unknown>) => ({ id: PROBE_STORY, type: 'narrative', name: '', ...extra });
  const narrative = mark.narrative ? ask([], { narrative: mark.narrative }).narrative : null;
  // Both openers set: the Narrative is the opener, and the Event's slot stays empty whatever the Narrative is.
  const eventId = mark.narrative ? null : mark.event;
  const first = ask([probe({ events: eventId ? [eventId] : [], protagonist: mark.character })], { narrative: PROBE_STORY, event: eventId });
  const location = mark.location
    ? ask([probe({ protagonist: PROBE_CHARACTER }), { id: PROBE_CHARACTER, type: 'character', name: '', location: mark.location }], { narrative: PROBE_STORY }).now
    : null;
  const { event, character, now } = first;
  const same = now && location ? now.id === location.id : null;
  const out: OwStrand = { narrative, event, location, character, now, same };
  if (!narrative && !event && !character && !location) return out;
  const slots = { narrative, event, character, location };
  const ties: StrandTie[] = [];
  for (const [from, field, to] of TIES) {
    const a = slots[from];
    const b = slots[to];
    if (!a || !b) continue;
    const v = elements.find(e => e.id === a.id)?.[field];
    if (LISTS.has(field) ? Array.isArray(v) && v.includes(b.id) : v === b.id) ties.push({ from: a.id, field, to: b.id });
  }
  out.ties = ties;
  return out;
}
