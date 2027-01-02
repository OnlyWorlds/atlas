/**
 * A strand of three, its pure rules (schema-dist `profiles/strand.md`; Atlas 1.144.0): a story or something
 * that happened, a Character and a Location. Which of them is asked next, each card's question, how two of
 * them can belong together (the tie lines, which are ticked to begin with, what a tick writes and what it
 * would replace), the mark after each write, and what a strand of five keeps when it becomes a three. The
 * surfaces draw and press; `ui/strand-three-write.ts` writes.
 *
 * The opener is one slot, whatever its kind: `opener` in every memory, draft, skip and focus key. Its kind
 * (a Narrative or an Event) is read from the element: one made on a card is a Narrative (1.169.0), an Event is picked.
 */
import type { Element } from './types';
import {
  isThree, offerable, openerOf, strandBegun, strandForm, unreadMark, type OwStrand,
} from './strand';
import { threeMarkOf } from './strand-three';
import { slotName } from './strand-journey';
import { nameOrUnnamed, type Nameable } from './type-words';
import { apart, inText } from './bidi';
import { isStoryNarrative } from './narrative-kind';
import { playKindOf, playNarrativeIds } from './records';
import { isFilled, linkIdOf } from './guide';

export type ThreeSlot = 'opener' | 'character' | 'location';
export type OpenerKind = 'narrative' | 'event';

export const THREE_SLOTS: readonly ThreeSlot[] = ['opener', 'character', 'location'];

/** The order they are asked in, and drawn in, below the one on top. Under a Location who is there comes before what happened: whoever begins with one has somebody in mind. */
export function threeOrder(top: ThreeSlot): readonly ThreeSlot[] {
  return top === 'location' ? ['location', 'character', 'opener'] : [top, ...THREE_SLOTS.filter(s => s !== top)];
}

export type ThreeFilled = NonNullable<OwStrand['narrative']>;

/** A slot's element as read. */
export function threeSlot(s: OwStrand, slot: ThreeSlot): ThreeFilled | null {
  return slot === 'opener' ? openerOf(s) : slot === 'character' ? s.character : s.location;
}

/** A filled slot's name as the strand says it, or null for an empty one. */
export function threeName(s: OwStrand, slot: ThreeSlot, start = false): string | null {
  const f = threeSlot(s, slot);
  return f ? slotName(f.type, s, start) : null;
}

/** The same name inside a sentence (`inText`). */
export function threeNameIn(s: OwStrand, slot: ThreeSlot, start = false): string | null {
  const name = threeName(s, slot, start);
  return name === null ? null : inText(name);
}

/** An element's name, or its unnamed form, inside a sentence. */
export const nameIn = (el: Nameable, start = false): string => inText(nameOrUnnamed(el, { start }));

/** The same as a press or a row that is the name alone: with its full stop, if it has one. */
export const nameAlone = (el: Nameable): string => apart(nameOrUnnamed(el, { start: true }));

// ---- The form a world draws ----

/**
 * What Home draws: a five only while its story is here to hang it on, else a three, the empty one for a
 * world with no mark or with one Atlas cannot draw. No strand of five is ever begun again.
 */
export function drawnForm(mark: unknown, s: OwStrand): 'three' | 'five' {
  return strandForm(mark) === 'five' && s.narrative ? 'five' : 'three';
}

/** A mark of five whose story isn't here: it can be read, and draws as no strand. */
function storyGone(mark: unknown, s: OwStrand): boolean {
  return strandForm(mark) === 'five' && !s.narrative;
}

/** The mark holds something that draws as no strand here: said, and asked, before a first write takes its place. */
export function markUnseen(mark: unknown, s: OwStrand): boolean {
  return unreadMark(mark) || storyGone(mark, s);
}

export const UNREAD_WORDS = "Atlas can't read how this world began. Yours takes its place.";

// ---- What is asked ----

/**
 * The slot asked now. While the strand is empty: the start somebody chose (`forced`) and no other, so null, none
 * chosen, stays none; nothing can be skipped then. After that the slot asked for while it is empty, else the first
 * empty one not set aside.
 */
export function askedThree(s: OwStrand, skipped: (slot: ThreeSlot) => boolean, forced: ThreeSlot | null = null): ThreeSlot | null {
  if (!strandBegun(s)) return forced;
  if (!isThree(s)) return forced ?? 'opener';
  if (forced && !threeSlot(s, forced)) return forced;
  return threeOrder(topOf(s) ?? 'opener').find(slot => !threeSlot(s, slot) && !skipped(slot)) ?? null;
}

export function threeWhole(s: OwStrand): boolean {
  return isThree(s) && THREE_SLOTS.every(slot => !!threeSlot(s, slot));
}

/** What stands on top: the opener, else the Character, else the Location; null while nothing is there. */
export function topOf(s: OwStrand): ThreeSlot | null {
  return THREE_SLOTS.find(slot => !!threeSlot(s, slot)) ?? null;
}

// ---- The words of a card ----

/** A card's question, read from what stands on top (what the world began with); null: nothing is there yet. `named`: the card begins with those the opener names, to pick from. */
export function threeQuestion(slot: ThreeSlot, s: OwStrand, top: ThreeSlot | null, named = false): string {
  // Whoever is in it already stands under it by name: the question is which of them it is about, and nothing is made.
  if (named && slot === 'character') return 'Who is it about?';
  if (named && slot === 'location') return 'Where does it happen?';
  const first = top && threeSlot(s, top) && top !== slot ? top : null;
  if (slot === 'opener') {
    if (first === 'character') return `Create a story, or something that happened with ${threeNameIn(s, 'character')}.`;
    if (first === 'location') return `Create a story, or something that happened at ${threeNameIn(s, 'location')}.`;
    return THREE_TEXT.opener;
  }
  if (slot === 'character') {
    if (first === 'opener') return 'Create a Character who was involved.';
    if (first === 'location') return `Create a Character at ${threeNameIn(s, 'location')}.`;
    return 'Name someone in your world: a Character.';
  }
  if (first === 'character') return `Create a Location for ${threeNameIn(s, 'character')}.`;
  return first ? 'Create a Location.' : 'Define a physical space in your world: a Location.';
}

/** The title once one is picked: nothing is created there. */
export function pickedTitle(type: OpenerKind | 'character' | 'location'): string {
  return { narrative: 'A story from your world', event: 'An Event from your world', character: 'A Character from your world', location: 'A Location from your world' }[type];
}

/** The text field's label. The story's stands first on its card, and asks for the story itself; on a world's first card it is the heading too. */
export const THREE_TEXT: Record<ThreeSlot, string> = { opener: 'What happened?', character: 'About them', location: 'About it' };

/** The story's card is sent with neither a text nor a name. */
export const STORY_EMPTY = 'Write a line first';
/** Its Name's label: nobody has to fill it. */
export const STORY_NAME = 'Name, if it has one';
/** Said wherever a story is being written and its card is not in sight, and the press that brings it back. */
export const STORY_WAITS = "You were writing a story here that isn't created yet.";
export const STORY_GO_ON = 'Go on writing';
export const STORY_COPY = 'Copy what you wrote';

export const START_QUESTION = 'What do you want to start with?';
/** The three ways to begin, in the order they stand: a door's title and the words under it, and its name once it is one of a row. */
export const STARTS: ReadonlyArray<{ slot: ThreeSlot; title: string; under: string; short: string }> = [
  { slot: 'character', title: 'Character', under: 'somebody in this world', short: 'Character' },
  { slot: 'opener', title: 'A story, or something that happened', under: 'a chapter, a legend, a battle', short: 'Story' },
  { slot: 'location', title: 'Location', under: 'a city, an island, a house', short: 'Location' },
];

/** The type a slot's card makes; the opener's makes a Narrative, and a picked one is what it is (`kind`). */
export function threeType(slot: ThreeSlot, kind: OpenerKind): OpenerKind | 'character' | 'location' {
  return slot === 'opener' ? kind : slot;
}

// ---- How they belong together ----

export type TieKey = 'lead' | 'part' | 'involved' | 'here' | 'born' | 'founded' | 'placed';
/** How an Object, a Creature or a Phenomenon belongs, on a page that has just begun (`core/short-page.ts`): no strand holds one. */
export type ThingKey = 'at' | 'happens' | 'has' | 'there' | 'plays';
export type TieTicks = Partial<Record<TieKey, boolean>>;

interface TieRow { key: TieKey; on: ThreeSlot; to: ThreeSlot; field: string; single: boolean; opener?: OpenerKind }

const TIE_ROWS: readonly TieRow[] = [
  { key: 'lead', on: 'opener', to: 'character', field: 'protagonist', single: true, opener: 'narrative' },
  { key: 'part', on: 'opener', to: 'character', field: 'characters', single: false, opener: 'narrative' },
  { key: 'involved', on: 'opener', to: 'character', field: 'characters', single: false, opener: 'event' },
  { key: 'here', on: 'character', to: 'location', field: 'location', single: true },
  { key: 'born', on: 'character', to: 'location', field: 'birthplace', single: true },
  { key: 'founded', on: 'location', to: 'character', field: 'founders', single: false },
  { key: 'placed', on: 'opener', to: 'location', field: 'locations', single: false },
];

/** Who fills each slot, by id: null for the one being made, absent for one that is empty. */
export type ThreeIds = Partial<Record<ThreeSlot, string | null>>;

/** One line of "how it belongs", with what the world holds for it now. */
export interface TieView {
  key: TieKey;
  field: string;
  single: boolean;
  on: ThreeSlot;
  to: ThreeSlot;
  /** The element that carries the field, and the one it names: null for the one being made. */
  onId: string | null;
  toId: string | null;
  /** The field names the other element now. */
  now: boolean;
  /** The field's stored value (null: empty). */
  raw: unknown;
  /** Ticked before anybody touched it: what is true, and one line for a pair with no tie yet. */
  start: boolean;
}

/** A line on a page that has just begun, a thing's among them. */
export type PageTie = Omit<TieView, 'key'> & { key: TieKey | ThingKey };

const value = (el: Element | undefined, field: string): unknown => {
  const v = el ? (el as unknown as Record<string, unknown>)[field] : undefined;
  return v === undefined || v === '' ? null : v;
};
const names = (v: unknown, id: string | null): boolean => id !== null && (Array.isArray(v) ? v.includes(id) : v === id);
/** A single link reads a list as nothing, a list link a bare string as nothing, as the profile's table does. */
const tied = (v: unknown, single: boolean, id: string | null): boolean => (single ? !Array.isArray(v) : Array.isArray(v)) && names(v, id);

/** The lines between `slot` and each other slot that `ids` holds, in the table's order. */
export function tieViews(slot: ThreeSlot, ids: ThreeIds, kind: OpenerKind, byId: ReadonlyMap<string, Element>): TieView[] {
  const has = (x: ThreeSlot): boolean => ids[x] !== undefined;
  const el = (x: ThreeSlot): Element | undefined => (ids[x] ? byId.get(ids[x]!) : undefined);
  const rows = TIE_ROWS.filter(r => (r.on === slot || r.to === slot) && has(r.on) && has(r.to) && (!r.opener || r.opener === kind));
  const read = (r: Pick<TieRow, 'on' | 'to' | 'field' | 'single'>): boolean => tied(value(el(r.on), r.field), r.single, ids[r.to] ?? null);
  const pair = (r: TieRow): string => [r.on, r.to].sort().join(' ');
  const pairTied = new Set(rows.filter(read).map(pair));
  // The story's other two words for a Character tie them too, though no line here writes them.
  if (kind === 'narrative' && otherWords(ids, byId).length > 0) pairTied.add(['character', 'opener'].join(' '));
  return rows.map(r => {
    const raw = value(el(r.on), r.field);
    const now = read(r);
    const free = r.key === 'part' ? value(el('opener'), 'protagonist') !== null : r.single ? raw === null : r.key !== 'founded';
    return {
      key: r.key, field: r.field, single: r.single, on: r.on, to: r.to, onId: ids[r.on] ?? null, toId: ids[r.to] ?? null,
      now, raw, start: now || (!pairTied.has(pair(r)) && r.key !== 'born' && free),
    };
  });
}

/** The story's `antagonist` and `narrator`, when it is the strand's Character: said in words, never pressed. */
export function otherWords(ids: ThreeIds, byId: ReadonlyMap<string, Element>): Array<'antagonist' | 'narrator'> {
  const story = ids.opener ? byId.get(ids.opener) : undefined;
  if (!story || !ids.character) return [];
  return (['antagonist', 'narrator'] as const).filter(f => value(story, f) === ids.character);
}

/** Is a line ticked: as the person left it, else as it began. */
export const isTicked = (v: TieView, touched: TieTicks): boolean => touched[v.key] ?? v.start;

/** The lines whose tick says something the world does not hold yet: exactly what a press writes. */
export function tieChanges(views: readonly TieView[], touched: TieTicks): Array<{ view: TieView; set: boolean }> {
  return views.filter(v => isTicked(v, touched) !== v.now).map(view => ({ view, set: isTicked(view, touched) }));
}

/** The names in a line, as a sentence says them (`inText`): each slot's, for a line's start and for its middle; absent for one still without a name. */
export type ThreeNames = Partial<Record<ThreeSlot, { start: string; mid: string }>>;

/** The one being made, until its name is typed: it has no name to miss yet. */
const YET = { character: { start: 'They' }, opener: { start: 'It', mid: 'it' }, location: { start: 'This Location', mid: 'this Location' } } as const;

/** The question over the lines of how something belongs, by its name inside a sentence (`nameIn`). */
export const belongQuestion = (name: string): string => `How does ${name} belong? Tick all that fit.`;

/** The question over a group of lines: what the Character does in the opener, or how the one whose card or box it is (`of`) belongs; in the opener's, the Location. */
export function tieQuestion(group: 'do' | 'belong', n: ThreeNames, of: ThreeSlot = 'location'): string {
  if (group === 'do') return n.character ? `What does ${n.character.mid} do in it?` : 'What do they do in it?';
  if (of === 'character') return n.character ? belongQuestion(n.character.mid) : 'How do they belong? Tick all that fit.';
  return belongQuestion(n.location?.mid ?? YET.location.mid);
}

export const tieGroup = (key: TieKey): 'do' | 'belong' => (key === 'lead' || key === 'part' || key === 'involved' ? 'do' : 'belong');

/** A line's words. The one being made is "they", "it" or "this Location" until its name is typed. */
export function tieLine(key: TieKey, n: ThreeNames): string {
  const who = n.character?.start;
  switch (key) {
    case 'lead': return who ? `${who} takes the lead.` : 'They take the lead.';
    case 'part': return who ? `${who} plays a part.` : 'They play a part.';
    case 'involved': return who ? `${who} was involved.` : 'They were involved.';
    case 'here': return who ? `${who} is here now.` : 'They are here now.';
    case 'born': return who ? `${who} was born here.` : 'They were born here.';
    case 'founded': return `${who ?? YET.character.start} founded ${n.location?.mid ?? YET.location.mid}.`;
    case 'placed': return `${n.opener?.start ?? YET.opener.start} takes place here.`;
  }
}

/** The smaller words under a line, where it has them. */
export const TIE_UNDER: Partial<Record<TieKey, string>> = { lead: 'The story follows them.', part: 'They step in along the way.' };

/**
 * A tie as the box it stands on says it, read from the world: `box` is the later of its two in drawn order.
 * `locations` holds whatever Location matters to an Event or a story, where it happened or not, so a box says no more
 * than "involves"; "takes place" is for a tick, where somebody says it themselves (`tieLine`).
 */
export function tieWords(key: TieKey, box: ThreeSlot, n: ThreeNames): string {
  const who = n.character?.start ?? YET.character.start;
  const loc = n.location?.mid ?? YET.location.mid;
  const own = box === 'character';
  switch (key) {
    case 'lead': return own ? 'takes the lead' : `${who} takes the lead`;
    case 'part': return own ? 'plays a part' : `${who} plays a part`;
    case 'involved': return own ? 'was involved' : `${who} was involved`;
    case 'here': return own ? `is in ${loc} now` : `${who} is here now`;
    case 'born': return own ? `was born in ${loc}` : `${who} was born here`;
    case 'founded': return own ? `founded ${loc}` : `${who} founded it`;
    case 'placed': return box === 'opener' ? `involves ${loc}` : `${n.opener?.start ?? YET.opener.start} involves it`;
  }
}

export function otherWordsLine(field: 'antagonist' | 'narrator', box: ThreeSlot, n: ThreeNames): string {
  return box === 'character' ? `is the ${field}` : `${n.character?.start ?? YET.character.start} is the ${field}`;
}

/**
 * What a single link's change would replace, in words; null when it replaces nothing, the same element
 * written another way included. The link is read for its words by the rule every page reads one
 * (`linkIdOf`: an id, a list of one, an `{id, name}` from another tool), though only a plain id is a tie.
 */
export function replacesWords(view: PageTie, n: ThreeNames, byId: ReadonlyMap<string, Element>): string | null {
  if (!view.single || !isFilled(view.raw)) return null;
  // A list of more than one holds more than a line could name: said as what it is, never by its first alone.
  const id = Array.isArray(view.raw) && view.raw.length > 1 ? null : linkIdOf(view.raw);
  if (id !== null && id === view.toId) return null;
  const el = id === null ? undefined : byId.get(id);
  const old = (start: boolean): string => (el ? nameIn(el, start) : '');
  const who = n.character?.start ?? YET.character.start;
  const loc = n.location?.start ?? YET.location.start;
  if (view.key === 'lead') {
    const story = n.opener?.mid ?? YET.opener.mid;
    const now = el ? `${old(true)} takes the lead in ${story} now.`
      : id !== null ? `Somebody Atlas can't find here takes the lead in ${story} now.` : `Who takes the lead in ${story} is written in a way Atlas can't read.`;
    return `${now} ${who} takes their place.`;
  }
  const is = view.key === 'here' || view.key === 'at';
  if (id === null) return `Where ${who} ${is ? 'is now' : 'was born'} is written in a way Atlas can't read. ${loc} takes its place.`;
  const was = is ? (el ? `${who} is in ${old(false)} now.` : `${who} is somewhere Atlas can't find here.`)
    : el ? `${who} was born in ${old(false)}.` : `${who} was born somewhere Atlas can't find here.`;
  return `${was} ${loc} takes its place.`;
}

// ---- The mark ----

export interface ThreeChange {
  opener?: { type: OpenerKind; id: string };
  character?: string | null;
  location?: string | null;
}

/** The members of a mark that no form has: another tool's, carried through every write. */
export function extraMembers(stored: unknown): Record<string, unknown> {
  if (strandForm(stored) === 'none') return {};
  return Object.fromEntries(Object.entries(stored as object).filter(([k]) => !['narrative', 'event', 'character', 'location'].includes(k)));
}

/**
 * The mark of three after a change, from the one stored: `{narrative or event, character, location}`, the
 * opener left out while there is none, the other two null while empty, never both openers. Members no form
 * has are carried as they are. A stored value of any other shape starts a new mark.
 */
export function markOfThree(stored: unknown, change: ThreeChange): Record<string, unknown> {
  const was = threeMarkOf(stored);
  const opener = change.opener ? { [change.opener.type]: change.opener.id }
    : was?.narrative ? { narrative: was.narrative } : was?.event ? { event: was.event } : {};
  return {
    ...opener,
    character: change.character !== undefined ? change.character : was?.character ?? null,
    location: change.location !== undefined ? change.location : was?.location ?? null,
    ...(was ? extraMembers(stored) : {}),
  };
}

/** The mark with its story or Event taken away, the Character and the Location left where they stand; undefined: nobody is left, and the mark goes. */
export function markWithoutOpener(stored: unknown): Record<string, unknown> | undefined {
  const was = threeMarkOf(stored);
  return was && (was.character || was.location) ? { character: was.character, location: was.location, ...extraMembers(stored) } : undefined;
}

/** What a five keeps when a person makes another opener the strand: its Character, and the Event's Location, else where they are now. */
export function keptFromFive(s: OwStrand): { character: ThreeFilled | null; location: ThreeFilled | null } {
  return { character: s.character, location: s.location ?? s.now };
}

const listWords = (xs: readonly string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * What a five's change into a three keeps and lets go of, said before the second press. The story it
 * replaces is named by whoever asks; `mark` is the stored one, whose Event or Location may be named and
 * not shown (the story lists it no more, or this copy does not hold it): those leave too, and are said.
 * `whole`: nothing of the world can lie anywhere but here, so what is not here was deleted, and is not said.
 * `brought`: whom the new opener brings along (`core/strand-named.ts`): they leave nothing.
 */
export function fiveToThreeWords(s: OwStrand, mark: unknown, openerId: string, byId: ReadonlyMap<string, Element>, whole = false, brought: readonly string[] = []): string[] {
  const kept = keptFromFive(s);
  const stay = [kept.character, kept.location].filter((f): f is ThreeFilled => !!f);
  const m = (mark && typeof mark === 'object' ? mark : {}) as Record<string, unknown>;
  const out: string[] = [];
  if (stay.length > 0) out.push(`Your world still begins with ${listWords(stay.map(f => nameIn(f)))}.`);
  const gone = new Map<string, Element>();
  let unseen = false;
  for (const id of [s.event?.id, m.event, m.location, s.now?.id]) {
    if (typeof id !== 'string' || id === openerId || brought.includes(id) || stay.some(f => f.id === id)) continue;
    const el = byId.get(id);
    if (el) gone.set(id, el); else unseen = true;
  }
  // What is lost first, what stays after it: the last thing read is that nothing is gone.
  const left = [...gone.values()];
  if (left.length > 0) {
    // Only an unnamed one takes a capital at the start of a sentence: a name stays as the world wrote it.
    const rest = left.length === 1 ? `${nameIn(left[0]!, true)} stays` : left.length === 2 ? 'Both stay' : 'All of them stay';
    out.push(`Your world will no longer begin with ${listWords(left.map(el => nameIn(el)))}. ${rest} in it.`);
  }
  if (unseen && !whole) out.push("How it began also names something Atlas can't find here, and lets go of it.");
  return out;
}

// ---- A small world without a mark ----

export interface FirstThree { opener: Element | null; character: Element | null; location: Element | null }

/**
 * What a world with no mark already holds, when it is little enough to be nobody's guess: at most one
 * Narrative or Event, one Character and one Location that could stand in a strand, and at least one. A
 * Narrative that is no story (a knowledge entry, a page) and what a game recorded are neither offered nor counted.
 */
export function firstThreeOf(elements: readonly Element[], kept: (id: string) => boolean): FirstThree | null {
  const of = (type: string): Element[] => elements.filter(e => offerable(e, type) && !kept(e.id));
  const [characters, locations] = [of('character'), of('location')];
  if (characters.length > 1 || locations.length > 1) return null;
  const played = playNarrativeIds(elements);
  const openers = [...of('narrative').filter(e => isStoryNarrative(e) && !played.has(e.id)), ...of('event').filter(e => playKindOf(e) === null)];
  if (openers.length > 1) return null;
  if (openers.length + characters.length + locations.length === 0) return null;
  return { opener: openers[0] ?? null, character: characters[0] ?? null, location: locations[0] ?? null };
}

export function firstThreeWords(f: FirstThree): { line: string; press: string } {
  const els = [f.opener, f.character, f.location].filter((e): e is Element => !!e);
  const one = els.length === 1 && !f.character;
  return { line: `Your world already has ${listWords(els.map(e => nameIn(e)))}.`, press: one ? 'Make it your first' : 'Make them your first' };
}

/** "Your world will begin with Odile in place of Mara." Both names as they stand inside a sentence. */
export function inPlaceWords(next: string, old: string): string {
  return `Your world will begin with ${next} in place of ${old}.`;
}

/** The element a three's mark names for a slot that reads empty here. */
function heldId(mark: unknown, s: OwStrand, slot: ThreeSlot): string | null {
  const m = threeMarkOf(mark);
  if (!m || threeSlot(s, slot)) return null;
  return (slot === 'opener' ? m.narrative ?? m.event : m[slot]) ?? null;
}

/** What a three's mark names for a slot that reads empty here, as the middle of a sentence; null for nothing. */
export function heldByMark(mark: unknown, s: OwStrand, slot: ThreeSlot, byId: ReadonlyMap<string, Element>): string | null {
  const id = heldId(mark, s, slot);
  if (!id) return null;
  const el = byId.get(id);
  return el ? nameIn(el) : "one Atlas can't find here";
}

/**
 * What a write of the mark says before it is made, so nothing is written over unseen and nothing leaves the
 * strand unsaid: a stored value nobody can read, the element whose slot is taken (`filledSaid`: the press
 * named it already), one the mark names that does not show here, and a second opener the mark should not have
 * (but for the one that opener is made the strand's own: then it is the story whose place is taken).
 * In a world that is `whole` here, an element that is not here was deleted: a new one takes its place unsaid.
 * `next.name`: as it stands inside a sentence. `next.brings`: whom the new opener brings along, each into a slot that reads empty, and said the same way.
 */
export function markPromises(mark: unknown, s: OwStrand, slot: ThreeSlot, next: { name: string; id?: string; brings?: Partial<Record<'character' | 'location', Element>> }, byId: ReadonlyMap<string, Element>, filledSaid = false, whole = false): string[] {
  const brought = Object.values(next.brings ?? {});
  if (unreadMark(mark)) return [UNREAD_WORDS];
  if (storyGone(mark, s)) return [whole ? "The story it began with is gone." : "Atlas can't find the story it began with here.", ...fiveToThreeWords(s, mark, next.id ?? '', byId, whole, brought.map(e => e.id))];
  const out: string[] = [];
  // What the mark names for a slot that reads empty here.
  const unseen = (x: ThreeSlot): string | null => { const id = heldId(mark, s, x); return id && whole && !byId.has(id) ? null : heldByMark(mark, s, x, byId); };
  const held = (filledSaid ? null : threeNameIn(s, slot)) ?? unseen(slot);
  if (held) out.push(inPlaceWords(next.name, held));
  for (const el of brought) {
    const old = unseen(el.type as ThreeSlot);
    if (old) out.push(inPlaceWords(nameIn(el), old));
  }
  const m = threeMarkOf(mark);
  if (m?.narrative && m.event && !(slot === 'opener' && next.id === m.event)) {
    const el = byId.get(m.event);
    if (el || !whole) out.push(`Your world will no longer begin with ${el ? nameIn(el) : "one Atlas can't find here"}: it's a story or an Event, not both.`);
  }
  return out;
}
