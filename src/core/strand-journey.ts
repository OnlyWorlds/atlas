/**
 * The strand as a journey (Atlas 1.120.0), for a strand of five (a three's rules are `strand-ties.ts`), and
 * the cards' fields both forms share: the pure rules behind Home's Strand tab, so the surfaces only
 * draw and press. The words for each slot, which slot is asked next (the reveal), each card's question
 * read from what is filled, the story card's two lines, whether Home opens with its tab head, each card's
 * date (When, Born, Founded: 1.122.0) and an Edit's changed fields.
 *
 * Every reading is the strand as `strandView` gives it (`core/strand.ts`), never the stored mark: a mark
 * whose event the story does not list reads as no event here too.
 */
import { DATE_FIELD } from '@onlyworlds/sdk';
import { markdownToPlainText } from '../middle/writing-word-count';
import type { Element } from './types';
import { isThree, SLOT_TYPE, STRAND_SLOTS, type OwStrand, type StrandSlot } from './strand';
import { inText } from './bidi';
import { nameOrUnnamed } from './type-words';
import { guideElements } from './guide';
import { aidKind } from './charter';
import { isMessage } from './message-parties';
import { isKnownOf } from '../sync/known-of';
import { canonicalExtValue } from '../sync/world-meta-sync';
import { parseTemporalValue } from '../visualization/timeline/temporal-fields';

// ---- The words ----

/** Each slot's word: the box's head, the frame's rows, "Add <word>". */
export const SLOT_WORD: Record<StrandSlot, string> = {
  narrative: 'Story',
  event: 'Event',
  location: 'Where it happened',
  character: 'Character',
  now: 'Where they are now',
};

/** The slot as a sentence names it ("Mira will be the main character in place of Ana"). */
export const SLOT_PHRASE: Record<StrandSlot, string> = {
  narrative: 'the story',
  event: 'the event',
  location: 'where it happened',
  character: 'the main character',
  now: 'where they are now',
};

/** The word after "Use another": the slot's kind as the questions say it. */
export const SLOT_OTHER: Record<StrandSlot, string> = {
  narrative: 'story',
  event: 'event',
  location: 'location',
  character: 'character',
  now: 'location',
};

/** The Event to its Location, and the main character to where they are now: the words between two boxes. An Event's `locations` are those that matter to it, where it happened or not. */
export const JOIN_PLACE = 'involves';
export const JOIN_NOW = 'is now in or at';

/** The strand's own word for a kind, where it has one: a Narrative is its story. */
export function strandWord(type: string): string | undefined {
  return type === 'narrative' ? 'story' : undefined;
}

/**
 * A slot's name as the strand says it: the filled element's own name, or the unnamed form of the kind the
 * slot holds, in the strand's word ("the unnamed story", "the unnamed event"); `start` where it begins a line.
 */
export function slotName(slot: StrandSlot, s: OwStrand, start = false): string {
  return nameOrUnnamed({ name: s[slot]?.name, type: SLOT_TYPE[slot] }, { start, word: strandWord(SLOT_TYPE[slot]) });
}

/** The same name inside a sentence (`inText`). */
const slotIn = (slot: StrandSlot, s: OwStrand, start = false): string => inText(slotName(slot, s, start));

/** A card's question, the one line under it (none: null), and its text field's label. */
export interface CardCopy {
  title: string;
  what: string | null;
  text: string;
}

/**
 * The card's words, read from what is filled (the strand as read, never the stored mark). 1.122.0: each
 * line under a title says what its kind is for; the Event's title is always the story's, never the main
 * character's.
 */
export function cardCopy(slot: StrandSlot, s: OwStrand): CardCopy {
  switch (slot) {
    case 'narrative':
      return { title: 'Start with a story', what: 'Narratives are stories or tellings of any kind.', text: 'The story' };
    case 'event':
      return { title: `What happens in ${slotIn('narrative', s)}?`, what: 'Events are happenings of any size, each a part of a larger story.', text: 'What happens' };
    case 'location':
      return { title: `Where did ${slotIn('event', s)} happen?`, what: 'Locations are where your stories happen.', text: 'About this location' };
    case 'character':
      return { title: 'Who is the story about?', what: 'Characters drive your stories: start with its main character.', text: 'About them' };
    case 'now':
      return {
        title: `Where is ${slotIn('character', s)} now?`,
        what: s.event ? `${slotIn('event', s, true)} may be long past; ${slotIn('character', s)} is still somewhere.` : null,
        text: 'About this location',
      };
  }
}

// ---- The reveal (R2) ----

/**
 * What a strand of five still asks (1.144.0): its Character when there is none, then one Location when it
 * has neither (where it happened when there is an Event, else where they are now). Never its Event, never a
 * second Location, whatever the frame or an Add press asks for.
 */
export function fiveAsks(s: OwStrand): StrandSlot[] {
  if (!s.narrative) return [];
  const out: StrandSlot[] = [];
  if (!s.character) out.push('character');
  if (!s.location && !s.now) out.push(s.event ? 'location' : 'now');
  return out;
}

/**
 * The slot asked for now, of what a five still asks: the slot `forced` when this reader may write it (the
 * frame's Pick on Home, an Add press), else the first one they may write and have not skipped. Null:
 * nothing to ask.
 */
export function askedSlot(
  s: OwStrand,
  may: (slot: StrandSlot) => boolean,
  skipped: (slot: StrandSlot) => boolean,
  forced: StrandSlot | null = null,
): StrandSlot | null {
  const asks = fiveAsks(s);
  if (forced && asks.includes(forced) && may(forced)) return forced;
  return asks.find(slot => may(slot) && !skipped(slot)) ?? null;
}

/** Nothing left to ask: a three with all three, a five with its Character and one Location (1.144.0). */
export function strandWhole(s: OwStrand): boolean {
  if (isThree(s)) return !!(s.narrative || s.event) && !!s.character && !!s.location;
  return !!s.narrative && fiveAsks(s).length === 0;
}

// ---- The tab head (R1) ----

/**
 * Does the world hold a counted element outside the strand's own bodies (in a three, where its Character is
 * now is no part of it)? Counted: the guide's elements
 * (no room or proposed ones) less pins, markers and zones, reading aids, Messages, known-of stubs and the
 * kept-here copies. Only such an element earns Home its tab head while the strand is not whole.
 */
export function countedOutsideStrand(all: readonly Element[], kept: (id: string) => boolean, s: OwStrand): boolean {
  const bodies = new Set<string>();
  for (const slot of STRAND_SLOTS) { const f = slot === 'now' && isThree(s) ? null : s[slot]; if (f) bodies.add(f.id); }
  return countedBeside(all, kept, bodies);
}

/** The elements a person made, counted as above. */
export function countedElements(all: readonly Element[], kept: (id: string) => boolean): Element[] {
  return guideElements(all).filter(el => el.type !== 'pin' && el.type !== 'marker' && el.type !== 'zone'
    && !kept(el.id) && !isKnownOf(el) && !isMessage(el) && aidKind(el) === null);
}

/** Does the world hold a counted element (as above) beside these? */
export function countedBeside(all: readonly Element[], kept: (id: string) => boolean, bodies: ReadonlySet<string>): boolean {
  return countedElements(all, kept).some(el => !bodies.has(el.id));
}

// ---- The story card's lines (R5) ----

/** A run of words, or a chip naming a filled slot's element. */
export type LinePart = { text: string } | { chip: StrandSlot; id: string; name: string };

/**
 * Where they are now is where it happened: "still" (1.122.0, one rule in every world). The SDK's `same`
 * alone: the strand's cards no longer put the main character into the Event, so its `characters` list
 * says nothing of the strand, in old worlds or new.
 */
export function stillThere(s: OwStrand): boolean {
  return s.same === true;
}

/** The story card's two lines, only what is filled. */
export function storyLines(s: OwStrand): LinePart[][] {
  const lines: LinePart[][] = [];
  // Inside the line's sentence, so lower case: "It tells of the unnamed event."
  const chip = (slot: StrandSlot): LinePart => ({ chip: slot, id: s[slot]!.id, name: slotIn(slot, s) });
  if (s.event) {
    const line: LinePart[] = [{ text: 'It tells of ' }, chip('event')];
    if (s.location) line.push({ text: ', which involves ' }, chip('location'));
    line.push({ text: '.' });
    lines.push(line);
  }
  if (s.character) {
    const line: LinePart[] = [{ text: 'Its main character is ' }, chip('character')];
    if (s.now) {
      if (stillThere(s)) line.push({ text: ', still in or at ' }, chip('location'));
      else line.push({ text: ', now in or at ' }, chip('now'));
    }
    line.push({ text: '.' });
    lines.push(line);
  }
  return lines;
}

/** The Now cell's words when where they are now is where it happened (R7, by R5's rule). */
export function sameCellWords(s: OwStrand): string {
  return `${stillThere(s) ? 'is still in or at' : 'is in or at'} ${slotIn('location', s)}`;
}

// ---- The cards' fields ----

/** What a card's three fields hold, as typed. */
export interface CardValues {
  name: string;
  text: string;
  when: string;
}

export const EMPTY_VALUES: CardValues = { name: '', text: '', when: '' };

/** Where a type keeps its text: a Narrative's `story`, every other type's `description`. */
export function textFieldOf(type: string): 'story' | 'description' {
  return type === 'narrative' ? 'story' : 'description';
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * The text a box shows: a Narrative's `story`, else its `description` (another tool's Narrative may have only that).
 * A story from the writing room (it carries the room's rich text) and any text with a link in it are shown as they
 * read, a link by its label; one typed in a card is as typed.
 */
export function boxTextOf(el: Element | undefined): string {
  if (!el) return '';
  const rec = el as unknown as Record<string, unknown>;
  const read = (text: string, rich = false): string => (rich || text.includes('](') ? markdownToPlainText(text, true).trim() : text);
  const story = el.type === 'narrative' ? read(str(rec.story).trim(), !!rec.atlas_richtext_json) : '';
  return story || read(str(rec.description).trim());
}

/** A story the card leaves to the writing room: it carries the room's rich text, or runs past six lines. */
export function storyForWritingRoom(el: Element | undefined): boolean {
  if (!el || el.type !== 'narrative') return false;
  const rec = el as unknown as Record<string, unknown>;
  const side = rec.atlas_richtext_json;
  if (side !== undefined && side !== null && side !== '') return true;
  return str(rec.story).split('\n').length > 6;
}

/** When, as typed: empty is none, a whole number is the number, anything else is not a When. */
export function parseWhen(typed: string): number | null | 'bad' {
  const t = typed.trim();
  if (t === '') return null;
  if (!/^-?\d+$/.test(t)) return 'bad';
  const n = Number(t);
  return Number.isSafeInteger(n) ? n : 'bad';
}

/**
 * The date a card asks for, by the element's type (1.122.0, G9): an Event's When, a Character's Born, a
 * Location's Founded, each written to the SDK's `DATE_FIELD` for the type (`start_date`, `birth_date`,
 * `founding_date`). A Narrative's card asks none (the SDK maps it to `start_date`, which no card writes).
 */
const WHEN_LABEL: Readonly<Record<string, 'When' | 'Born' | 'Founded'>> = { event: 'When', character: 'Born', location: 'Founded' };

export function whenOf(type: string): { field: string; label: 'When' | 'Born' | 'Founded' } | null {
  const label = WHEN_LABEL[type];
  const field = DATE_FIELD[type];
  return label && field ? { field, label } : null;
}

/** A card's refusal of a date that is no whole number, naming its field ("Born is a whole number."). */
export function badWhenWords(type: string): string {
  return `${whenOf(type)?.label ?? 'When'} is a whole number.`;
}

/** A Make's create: the name, the text where the type keeps it and its date, each only when given. */
export function createFields(type: string, v: CardValues): Record<string, unknown> | 'bad-when' {
  const out: Record<string, unknown> = { name: v.name.trim() };
  if (v.text.trim() !== '') out[textFieldOf(type)] = v.text;
  const w = whenOf(type);
  if (w) {
    const when = parseWhen(v.when);
    if (when === 'bad') return 'bad-when';
    if (when !== null) out[w.field] = when;
  }
  return out;
}

/** An Edit card's values as the element holds them when it opens, and the raw stored values compared at Save. */
export function editOpening(el: Element): { values: CardValues; raw: Record<string, unknown> } {
  const rec = el as unknown as Record<string, unknown>;
  const field = textFieldOf(el.type);
  const w = whenOf(el.type);
  const when = w ? rec[w.field] : undefined;
  const raw: Record<string, unknown> = { name: rec.name, [field]: rec[field] };
  if (w) raw[w.field] = when;
  // A date stored as a numeric string ("1119") opens as the timeline and the box read it (the code gate's
  // C7); a number as it is; anything else opens empty, and Save compares against the raw value stored.
  const read = parseTemporalValue(when);
  const shown = typeof when === 'number' && Number.isFinite(when) ? String(when) : read !== null && Number.isInteger(read) ? String(read) : '';
  return {
    values: { name: str(rec.name), text: str(rec[field]), when: shown },
    raw,
  };
}

/**
 * Save's patch: only the fields the person changed from the values the card opened with. An empty name
 * is no change; a cleared text or When writes null. `textShown` false: the card drew no text field.
 */
export function changedFields(type: string, opened: CardValues, now: CardValues, textShown = true): Record<string, unknown> | 'bad-when' {
  const out: Record<string, unknown> = {};
  if (now.name.trim() !== '' && now.name !== opened.name && now.name.trim() !== opened.name.trim()) out.name = now.name.trim();
  if (textShown && now.text !== opened.text) out[textFieldOf(type)] = now.text.trim() === '' ? null : now.text;
  const w = whenOf(type);
  if (w && now.when.trim() !== opened.when.trim()) {
    const when = parseWhen(now.when);
    if (when === 'bad') return 'bad-when';
    out[w.field] = when;
  }
  return out;
}

/** A stored value still the one the card opened with (absent, null and '' are one: nothing). */
export function sameStored(current: unknown, opened: unknown): boolean {
  const norm = (v: unknown) => (v === undefined || v === '' ? null : v);
  return canonicalExtValue(norm(current)) === canonicalExtValue(norm(opened));
}
