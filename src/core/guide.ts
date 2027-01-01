/**
 * The guide (onboarding step 1): the dots and the notes.
 *
 *   The dots are five things the world can do, worked out from the world on
 *   every draw and never stored, so an imported, old or half-built world is
 *   lit on arrival for what it has.
 *
 *   The notes are the voice: one quiet line, drawn only right after a
 *   gesture made by hand, once per browser, one at a time.
 *
 * Contract: a design note of 2026-10-27 (the guide, step 1).
 */

import { compareInstants, dateOf, instantOf, isLens, type OwInstant } from '@onlyworlds/sdk';
import type { Element, WorldRegistryEntry } from './types';
import { isStoryNarrative } from './narrative-kind';
import { playNarrativeIds } from './records';
import { isBrowserWorld } from './browser-worlds';
import { getState } from './state';
import { changedHere } from './changed-here';
import { waitsOnPin } from './saves-online';
import { isRoomElement } from './parlor-room';
import { isProposed } from './review-mark';
import { isKnownOf } from '../sync/known-of';
import { linkIdsOf } from './link-ids';

export type DotId = 'someone' | 'placed' | 'happened' | 'story' | 'copy';

export interface DotDef {
  id: DotId;
  label: string;
  /** The Atlas chapter steps of the Journey this dot covers (its walk marks them). */
  chapter: readonly string[];
}

/** Display order is the "next" order. */
export const DOTS: readonly DotDef[] = [
  { id: 'someone', label: 'Someone', chapter: ['A5'] },
  { id: 'placed', label: 'Somewhere', chapter: ['A5', 'A6', 'A6-located'] },
  { id: 'happened', label: 'Something happened', chapter: ['A14'] },
  { id: 'story', label: 'A story', chapter: ['A13'] },
  { id: 'copy', label: 'A copy', chapter: ['A7'] },
];

export type Dots = Record<DotId, boolean>;

/** What the dots read: the world's own elements, never the parlor's room or a proposed one (`ui.hideRoom` cannot move a dot). */
export function guideElements(elements: readonly Element[]): Element[] {
  return elements.filter(el => !isRoomElement(el) && !isProposed(el));
}

/** A Character's place, by the link's first id (a string, a one-item list, or `{id, name}` as another tool may write it). */
export function placeIdOf(character: Element): string | null {
  return linkIdOf((character as { location?: unknown }).location);
}

/** The id a link's stored value names first: a string, a list's first, or `{id, name}`; null for none it can read. */
export function linkIdOf(raw: unknown): string | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const id = (raw as { id?: unknown }).id;
    return typeof id === 'string' && id ? id : null;
  }
  return linkIdsOf(raw)[0] ?? null;
}

/**
 * Whether a field already holds something an action must not overwrite: any
 * link id, or any other non-empty value (an object of a shape we do not read
 * is someone's data too).
 */
export function isFilled(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/**
 * Which dots are lit. Four read the world's elements alone; `copy` reads this
 * browser's entry, and is dark while the keep-safe card asks for a copy, so
 * the strip and the card never disagree. One pass, no storage.
 */
export function guideDots(
  all: readonly Element[],
  entry: WorldRegistryEntry | undefined,
  /** `pinWaits`: linked but waiting on the account PIN, so not a copy online (default: read from the registry). */
  opts: { keepSafeShowing?: boolean; pinWaits?: boolean } = {},
): Dots {
  const locations = new Set<string>();
  const places: string[] = [];
  let someone = false;
  let happened = false;
  let story = false;
  const fromPlay = playNarrativeIds(all);
  for (const el of guideElements(all)) {
    switch (el.type) {
      case 'character': {
        someone = true;
        const place = placeIdOf(el);
        if (place) places.push(place);
        break;
      }
      case 'location':
        locations.add(el.id);
        break;
      case 'event':
        if (!happened && dateOf(el) !== null) happened = true;
        break;
      case 'narrative':
        // A game's run told (core/records.ts) is a recorded artifact, not a story told.
        if (!story && isStoryNarrative(el) && !fromPlay.has(el.id)) story = true;
        break;
    }
  }
  const placed = places.some(p => locations.has(p));
  // A linked world waiting on the account PIN is online as it came; what was changed here is not (1.170.1): then only a
  // download or an export is its copy.
  const pinWaits = opts.pinWaits ?? (!!entry && waitsOnPin(entry, getState().registry));
  const copy = !!entry && !opts.keepSafeShowing && (!isBrowserWorld(entry) || (entry.state === 'api-linked' && (!pinWaits || !changedHere(all)))
    || !!entry.kept_download_at || !!entry.kept_export_at);
  return { someone, placed, happened, story, copy };
}

// ---- The path: a bar that shows, a card that leads (#964) ----

/** Where the path stands in a world: a dot, or `done` once the last step was confirmed. */
export type StepId = DotId | 'done';

/** The steps that are confirmed only after their room was seen: the chart, the writing room. */
export const VISIT_STEPS: readonly DotId[] = ['happened', 'story'];

/** Empty for the guide: none of the world's own elements (a pins-only or room-only world is empty too). */
export function worldIsEmptyForGuide(all: readonly Element[]): boolean {
  return guideElements(all).length === 0;
}

const order = (s: StepId): number => (s === 'done' ? DOTS.length : DOTS.findIndex(d => d.id === s));

/** The later of two places on the path: a stale tab can never move it back. */
export function laterStep(a: StepId | undefined, b: StepId): StepId {
  return a !== undefined && order(a) > order(b) ? a : b;
}

/**
 * The step the home's card speaks for (the home that grows): read from the world on every draw, the
 * first unlit dot, the copy card once all five are lit; `done` once the path was closed.
 */
export function cardStep(dots: Dots, pointer: StepId | undefined): StepId {
  if (pointer === 'done') return 'done';
  return DOTS.find(d => !dots[d.id])?.id ?? 'copy';
}

/** The step the card spoke for before the home grew: the pointer when set, else the first unlit dot. */
export function currentStep(dots: Dots, pointer: StepId | undefined): StepId {
  if (pointer && order(pointer) >= 0) return pointer;
  return DOTS.find(d => !dots[d.id])?.id ?? 'done';
}

/** Where Next goes: the next step in order that is not already lit, else `done`. */
export function nextStep(current: StepId, dots: Dots): StepId {
  if (current === 'done') return 'done';
  return DOTS.slice(order(current) + 1).find(d => !dots[d.id])?.id ?? 'done';
}

/** Whether a step's card offers Next: its dot lit and, for the chart and the writing room, the room seen. */
export function stepDone(step: DotId, dots: Dots, visited: readonly string[] | undefined): boolean {
  return dots[step] && (!VISIT_STEPS.includes(step) || (visited ?? []).includes(step));
}

// ---- The notes: what a gesture earns ----

export type NoteId = 'someone' | 'place-offer' | 'placed' | 'listed' | 'place-stopped' | 'event' | 'dated' | 'story' | 'chapter' | 'copy' | 'reading' | 'lens';

/** The notes the path's card speaks for: silent while the path shows (`reading` and `lens` are not among them). */
export const PATH_NOTES: readonly NoteId[] = ['someone', 'place-offer', 'placed', 'listed', 'place-stopped', 'event', 'dated', 'story', 'chapter', 'copy'];

/** The big-world note on lenses (#841's P5) speaks from this many elements a person made: a coast's Markers are none of them. */
export const LENS_NOTE_AT = 40;

/**
 * Whether a world this size, with no lens, hears of lenses: the note's own
 * gesture is any element made by hand. Once per world, stamped on its
 * registry entry (`lens_note_at`), never in the browser-wide `seen`. The
 * note names the newest Character, whose web it opens (none: no button).
 * `counted`: the elements a person made, as a small world counts them (`countedElements`).
 */
export function lensNoteEarned(
  gesture: Gesture, all: readonly Element[], counted: readonly Element[], stampedAt: string | undefined,
  canAnchor: (character: Element) => boolean = () => true,
): EarnedNote | null {
  if (gesture.kind !== 'created' || stampedAt) return null;
  if (counted.length < LENS_NOTE_AT || all.some(e => isLens(e))) return null;
  // Only a Character Keep a lens can take: the note says "keep a lens on them" (the code gate's C6).
  const ch = newestOf(counted.filter(e => e.type === 'character' && canAnchor(e)));
  return { id: 'lens', ...(ch ? { character: ch.id } : {}) };
}

/** A note as earned: its id and the ids its sentence and actions are about, captured at the gesture. */
export interface EarnedNote {
  id: NoteId;
  character?: string;
  location?: string;
  event?: string;
  narrative?: string;
  /** `place-offer`: the Character is what was made, so another Location may be the right one. */
  elsewhere?: boolean;
  /** `event`: a placed pair the Event names neither of (Were there). */
  pair?: { character: string; location: string };
  /** `event`: the Event has no date and the world speaks no calendar (Set year). */
  askYear?: boolean;
  /**
   * The reward this note's gesture earned (#840): its See <name>'s world
   * button, carried on the note so a dialog's wait keeps it. `reading` is the
   * reward alone, when the gesture's own note was seen before.
   */
  rider?: Reward;
}

/**
 * A gesture made by hand. Every caller is a gesture site (a create modal
 * opened with no contextual callback, reporting after its callbacks
 * settled; the editor's location and start-date commits; a note's own
 * action): never the store, sync, import, a world file, the demo or the tour.
 */
export type Gesture =
  | { kind: 'created'; id: string; /** The Location whose page was open when it was begun: offered before the one last used. */ on?: string }
  | { kind: 'location-set'; character: string }
  | { kind: 'date-set'; event: string };

/**
 * When it was made, as an instant: its `created_at` when that can be read, else its
 * `local_updated_at` (also when `created_at` is there but cannot be read); null when neither can.
 */
const stampOf = (el: Element): OwInstant | null => {
  const r = el as { created_at?: unknown; local_updated_at?: unknown };
  return instantOf(r.created_at) ?? instantOf(r.local_updated_at);
};

/**
 * The newest of a list, by when it was made, read as instants (the SDK's `instantOf` and
 * `compareInstants`, so offsets and microseconds count); the store's order breaks a tie: last wins.
 * One whose time cannot be read is never the newest while any time can be read. When none can, the
 * store's order alone answers (the last), so a world with no readable times still gets its offers.
 */
export function newestOf<T extends Element>(list: readonly T[]): T | null {
  let best: T | null = null;
  let bestAt: OwInstant | null = null;
  for (const el of list) {
    const at = stampOf(el);
    if (at === null) continue;
    if (bestAt === null || compareInstants(at, bestAt) >= 0) { best = el; bestAt = at; }
  }
  return best ?? list[list.length - 1] ?? null;
}

/**
 * Newest edit first, for Home's desk: `local_updated_at` read as an instant (another tool writing the
 * folder may write it with an offset or more digits), one that cannot be read after every readable one,
 * 0 for equal instants so a stable sort keeps the order given.
 */
export function newestEditFirst(a: Element, b: Element): number {
  const ia = instantOf((a as { local_updated_at?: unknown }).local_updated_at);
  const ib = instantOf((b as { local_updated_at?: unknown }).local_updated_at);
  if (ia === null || ib === null) return ia === ib ? 0 : ia === null ? 1 : -1;
  return compareInstants(ib, ia);
}

/** Characters an offer may place: no place at all (a gone place is not empty, and is never overwritten). */
export function unplacedCharacters(els: readonly Element[]): Element[] {
  return els.filter(e => e.type === 'character' && !isFilled((e as { location?: unknown }).location));
}

// ---- Placing people, one at a time (1.129.0) ----

/** What this browser remembers of a world's offers (`core/place-offers.ts` keeps it). */
export interface PlaceMemory {
  /** The Location last made or given to somebody by hand. */
  last?: string;
  /** Characters made by hand here, the newest last. */
  hand?: string[];
  /** Characters left without a Location by the line's ×: never offered again. */
  skipped?: string[];
  /** An offer was drawn in this world: from the second on, the line can stop them. */
  offered?: boolean;
  /** Stop offering Locations in this world. */
  off?: boolean;
}

/**
 * The Location a Character made by hand is offered by name: the one last made or last given to
 * somebody by hand, whichever came later. With nothing by hand yet in this browser, or that one gone:
 * the world's one Location, else none, since a wrong first offer is worse than none. One this reader only
 * knows of (a stub) is never offered.
 */
export function locationToOffer(els: readonly Element[], memory: PlaceMemory): Element | null {
  const locations = els.filter(e => e.type === 'location' && !isKnownOf(e));
  return locations.find(l => l.id === memory.last) ?? (locations.length === 1 ? locations[0] : null);
}

/**
 * The Character a Location made by hand is offered: the newest made by hand here who has none; never one
 * who came by an import, a sync or a file, nor one left without by the line's ×.
 */
export function characterToOffer(els: readonly Element[], memory: PlaceMemory): Element | null {
  const skipped = new Set(memory.skipped ?? []);
  const free = unplacedCharacters(els).filter(c => !skipped.has(c.id));
  const mine = (memory.hand ?? []).filter(id => free.some(c => c.id === id));
  return free.find(c => c.id === mine[mine.length - 1]) ?? null;
}

/** The Characters at a Location, the first made first (one whose time cannot be read keeps the store's order, last). */
export function residentsOf(all: readonly Element[], location: string): Element[] {
  return guideElements(all)
    .filter(e => e.type === 'character' && placeIdOf(e) === location)
    .map(e => ({ e, at: stampOf(e) }))
    .sort((a, b) => (a.at === null || b.at === null ? (a.at === b.at ? 0 : a.at === null ? 1 : -1) : compareInstants(a.at, b.at)))
    .map(r => r.e);
}

/** Most names a Location's sentence says before it counts. */
export const NAMES_SAID = 4;

/**
 * Whom a Location's sentence names: everybody up to four, in the order given; past that three, then the
 * one just placed (never left in the count), and how many more.
 */
export function namesToSay(residents: readonly string[], justPlaced: string): { say: string[]; more: number } {
  if (residents.length <= NAMES_SAID) return { say: [...residents], more: 0 };
  const say = [...residents.filter(id => id !== justPlaced).slice(0, NAMES_SAID - 1), justPlaced];
  return { say, more: residents.length - say.length };
}

/** Whether this Character is the world's one placed Character: the commit that lit the dot. */
export function firstPlaced(all: readonly Element[], character: string): boolean {
  const els = guideElements(all);
  const locations = new Set(els.filter(e => e.type === 'location').map(e => e.id));
  const placed = els.filter(e => e.type === 'character' && locations.has(placeIdOf(e) ?? ''));
  return placed.length === 1 && placed[0].id === character;
}

/**
 * The note a gesture earns in this world, or null. Pure: the world as it is
 * right after the gesture, its own elements only (`guideElements`).
 * `speaksCalendar`: the world's dates read through a calendar, so a bare year
 * would mean something else there. `memory`: the world's offers as this browser remembers them.
 *
 * A Location given to somebody says so each time (1.129.0): the pair's sentence for the first one
 * there, the Location's own list from the second on. Whether it speaks is the caller's.
 */
export function noteEarned(gesture: Gesture, all: readonly Element[], speaksCalendar: boolean, memory: PlaceMemory = {}): EarnedNote | null {
  const els = guideElements(all);
  const byId = new Map(els.map(e => [e.id, e] as const));
  const locations = els.filter(e => e.type === 'location');
  const locationIds = new Set(locations.map(e => e.id));
  const placedChars = els.filter(e => e.type === 'character' && locationIds.has(placeIdOf(e) ?? ''));
  const placeOffer = (character: Element | null, location: Element | null, elsewhere = false): EarnedNote | null =>
    character && location && !memory.off
      ? { id: 'place-offer', character: character.id, location: location.id, ...(elsewhere ? { elsewhere } : {}) } : null;

  if (gesture.kind === 'location-set') {
    const ch = byId.get(gesture.character);
    const at = ch && placedChars.includes(ch) ? placeIdOf(ch)! : null;
    if (!ch || !at) return null;
    return { id: residentsOf(els, at).length > 1 ? 'listed' : 'placed', character: ch.id, location: at };
  }
  if (gesture.kind === 'date-set') {
    const ev = byId.get(gesture.event);
    const dated = els.filter(e => e.type === 'event' && dateOf(e) !== null);
    if (!ev || dated.length !== 1 || dated[0].id !== ev.id) return null;
    return { id: 'dated', event: ev.id };
  }

  const made = byId.get(gesture.id);
  if (!made) return null;
  switch (made.type) {
    case 'character':
      if (locations.length === 0) return { id: 'someone', character: made.id };
      return unplacedCharacters([made]).length ? placeOffer(made, locationToOffer(els, gesture.on && byId.has(gesture.on) ? { ...memory, last: gesture.on } : memory), true) : null;
    case 'location':
      return placeOffer(characterToOffer(els, memory), made);
    case 'event': {
      const pairChar = newestOf(placedChars);
      const names = (f: string) => linkIdsOf((made as Record<string, unknown>)[f]);
      const pair = pairChar && !names('characters').includes(pairChar.id) && !names('locations').includes(placeIdOf(pairChar)!)
        ? { character: pairChar.id, location: placeIdOf(pairChar)! } : undefined;
      const askYear = !isFilled((made as { start_date?: unknown }).start_date) && !speaksCalendar;
      return { id: 'event', event: made.id, ...(pair ? { pair } : {}), ...(askYear ? { askYear } : {}) };
    }
    case 'narrative':
      return isStoryNarrative(made) && !playNarrativeIds(all).has(made.id)
        ? { id: 'story', narrative: made.id } : null;
    default:
      return null;
  }
}

// ---- The reward: See Ada's world (onboarding step 2, #840) ----

/** The three gestures that can make a web: the commit that placed, the commit that dated, Were there. */
export type RewardGesture = 'placed' | 'dated' | 'were-there';

export interface Reward {
  /** The Character whose web the gesture made. */
  anchor: string;
  /** The two the alone note names, by the contract's order; the count past them. */
  names: string[];
  more: number;
}

/**
 * Whether a gesture just gave the anchor its web (the #840 contract's C2, the gates' G1 and H2), pure:
 * right after it the three first dots are lit, the anchor's ring (the Web's own count, `webRingOne`,
 * proposed elements left out by the caller) holds at least two, the gesture's element (the place, or
 * the Event) is in it, and the ring without that element holds fewer than two. So an import, a sync,
 * an arrived world or a year on an Event that linked nothing new earns nothing.
 * `place`: the anchor's place, named first when the Web draws it (H17).
 */
export function rewardEarned(dots: Dots, anchor: string, ring: readonly string[], element: string, place: string | null): Reward | null {
  if (!dots.someone || !dots.placed || !dots.happened) return null;
  const others = ring.filter(id => id !== anchor);
  if (others.length < 2 || !others.includes(element)) return null;
  if (others.filter(id => id !== element).length >= 2) return null;
  const order = [...(place && others.includes(place) ? [place] : []), element, ...others];
  const names = [...new Set(order)].slice(0, 2);
  return { anchor, names, more: others.length - names.length };
}

// ---- The notes: what this browser remembers ----

const GUIDE_KEY = 'atlas_guide_v1';
const OLD_WAYPOINTS_KEY = 'atlas_waypoints_v1';
const OLD_WAYPOINT_COUNT = 13;

export interface GuideState {
  seen: Partial<Record<NoteId, string>>;
  off: boolean;
}

/**
 * Read fresh every time (another tab may have drawn a note). The first read
 * carries the old switch over: a person who turned the waypoint messages
 * off, or marked all thirteen familiar, starts with the notes off.
 */
export function loadGuideState(): GuideState {
  try {
    const raw = localStorage.getItem(GUIDE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<GuideState>;
      return { seen: { ...(p.seen ?? {}) }, off: p.off === true };
    }
    const old = JSON.parse(localStorage.getItem(OLD_WAYPOINTS_KEY) ?? 'null') as
      { muted?: unknown; completed?: Record<string, unknown> } | null;
    const veteran = !!old && (old.muted === true || Object.keys(old.completed ?? {}).length >= OLD_WAYPOINT_COUNT);
    const first: GuideState = { seen: {}, off: veteran };
    // Written quietly: a read may run inside a render, and this changes nothing anyone shows.
    localStorage.setItem(GUIDE_KEY, JSON.stringify(first));
    return first;
  } catch {
    return { seen: {}, off: false };
  }
}

/** Write, and tell listeners only when something changed (a stamp that changes nothing emits nothing). */
export function saveGuideState(next: GuideState): void {
  let before: string | null = null;
  const after = JSON.stringify(next);
  try {
    before = localStorage.getItem(GUIDE_KEY);
    localStorage.setItem(GUIDE_KEY, after);
  } catch {
    // Private mode or a full quota: the notes stay session-only.
  }
  if (before !== after) document.dispatchEvent(new CustomEvent('atlas:guide-changed'));
}

export function markNoteSeen(id: NoteId): void {
  const s = loadGuideState();
  if (s.seen[id]) return;
  saveGuideState({ ...s, seen: { ...s.seen, [id]: new Date().toISOString() } });
}

export function setNotesOff(off: boolean): void {
  saveGuideState({ ...loadGuideState(), off });
}

export function showNotesAgain(): void {
  saveGuideState({ ...loadGuideState(), seen: {} });
}
