/**
 * An element's page that has just begun, its pure rules (Atlas 1.149.0): when a page opens short, which of its
 * fields stand first, and the lines that say how a new element belongs to what the world holds. The page
 * draws them (`middle/element-detail-short.ts`) and the guide asks them, so an offer of a Location is not
 * made twice.
 *
 * Between a Character, a Location, a story and an Event the lines are a strand of three's own
 * (`core/strand-ties.ts`): the same fields, words and promise, a row each in `BELONG`. An Object, a Creature and a
 * Phenomenon (1.157.0) belong by the rows of `THINGS`, which say their field and their words themselves.
 */
import type { Element, WorldRegistryEntry, WorldsRegistry } from './types';
import { isConverterNote, isCustomEditableField, isPopulatedCustomValue } from './constants';
import { isFilled, linkIdOf, newestEditFirst } from './guide';
import { aidKind } from './charter';
import { linkIdsOf } from './link-ids';
import { mayChange } from './may-change';
import { isMessage } from './message-parties';
import { isStoryNarrative } from './narrative-kind';
import { playKindOf, playNarrativeIds } from './records';
import { plainTiesOf } from './plain-tie';
import { offerable } from './strand';
import { countedElements } from './strand-journey';
import { belongQuestion, nameIn, tieGroup, tieViews, tieWords, type ThreeIds, type ThreeNames, type ThingKey, type ThreeSlot, type PageTie, type TieKey } from './strand-ties';
import { entryIsViewOnly } from './view-only';
import { isKnownOf } from '../sync/known-of';
import { sectionsFor } from '../editor/field-schema';
import { isFieldFilled } from '../middle/filled-fields';

/** A page with at most this many fields filled, the name not counted, has little in it. */
export const LITTLE = 4;
/** The lines stand only in a world of at most this many elements a person made. */
export const SMALL_WORLD = 12;
/** At most this many lines, and this many for one element. */
export const MOST_LINES = 6;
export const MOST_FOR_ONE = 2;

/** Pages that carry sections of their own. */
const OWN_SECTIONS: ReadonlySet<string> = new Set(['map', 'pin', 'zone', 'marker']);

/** What one word wrote of two people (`core/plain-tie.ts`): their Relation's name says all four. */
const TIE_FIELDS: ReadonlySet<string> = new Set(['supertype', 'subtype', 'actor', 'characters']);
const NONE: ReadonlySet<string> = new Set();

/** What one sees on the map, its shape, and the shape's word, which Atlas writes into a Zone's supertype where the person left it empty (`zone-shape-word.ts`). */
const SHAPE: ReadonlySet<string> = new Set(['shape']);
const SHAPE_AND_WORD: ReadonlySet<string> = new Set(['shape', 'supertype']);
const SHAPE_WORDS: ReadonlySet<unknown> = new Set(['polygon', 'line']);

/**
 * The fields a page's own title says, so a short page neither counts nor shows them: a plain tie's four, and an area's
 * shape with the word for it, which nobody typed.
 */
export const saidByTitle = (el: Element, all: readonly Element[]): ReadonlySet<string> => {
  if (el.type === 'zone') return SHAPE_WORDS.has((el as { supertype?: unknown }).supertype) ? SHAPE_AND_WORD : SHAPE;
  return el.type === 'relation' && plainTiesOf(all).some(t => t.id === el.id) ? TIE_FIELDS : NONE;
};

/** How many fields hold something, the name not counted: the standard's, the aliases and the person's own, not a converter's notes. `but`: not these. */
export function filledCount(el: Element, but: ReadonlySet<string> = NONE): number {
  const standard = sectionsFor(el.type).flatMap(s => s.fields).filter(f => f.name !== 'name' && !but.has(f.name) && isFieldFilled(el, f.name)).length;
  // An object another tool keeps under a key of its own is something too, though Atlas only shows it.
  const own = Object.entries(el).filter(([k, v]) => isCustomEditableField(k) && !isConverterNote(el, k) && (isPopulatedCustomValue(v) || (typeof v === 'object' && v !== null && !Array.isArray(v)))).length;
  return standard + own;
}

export const hasLittle = (el: Element, but?: ReadonlySet<string>): boolean => filledCount(el, but) <= LITTLE;

/**
 * An element of the world itself. A message, a charter, a guide or a domain, a knowledge entry, a page and what a
 * game recorded each have a page that is read their own way, and open whole. `played`: what a game recorded, asked of many.
 */
export function isOrdinary(el: Element, all: readonly Element[], played?: ReadonlySet<string>): boolean {
  if (OWN_SECTIONS.has(el.type) || isMessage(el) || aidKind(el) !== null || playKindOf(el) !== null) return false;
  return el.type !== 'narrative' || (isStoryNarrative(el) && !(played ?? playNarrativeIds(all)).has(el.id));
}

/**
 * May this page open short, however little it holds? Only while nobody has chosen what happens to empty fields,
 * where this person may write, and for an ordinary element or an area somebody drew. The tour has its own rule.
 */
export function mayOpenShort(el: Element, all: readonly Element[], reg: WorldsRegistry, entry: WorldRegistryEntry | undefined, touring: boolean): boolean {
  return reg.editor_settings?.hide_empty_fields == null && !touring
    && !isKnownOf(el) && !entryIsViewOnly(entry) && mayChange(entry, el) && (el.type === 'zone' || isOrdinary(el, all));
}

/**
 * Are empty fields away on a whole page? As somebody has chosen; while nobody has, on an ordinary element's page, where
 * they come at a press for as long as it is open. A map's, a message's or a charter's page is read its own way.
 */
export const emptyAway = (el: Element, all: readonly Element[], reg: WorldsRegistry, asked: boolean): boolean =>
  reg.editor_settings?.hide_empty_fields ?? (!asked && isOrdinary(el, all));

/**
 * Empty, and still in sight while empty fields are away by themselves: what somebody comes to write, and the date the
 * chart and Home send them here for.
 */
export const stillAsked = (el: Element): readonly string[] => (el.type === 'event' ? ['description', 'start_date'] : ['description']);

/** Elements whose every field somebody asked for in this session: their pages open whole from then on. */
export const shownWhole = new Set<string>();
/** Opened again in this session, the page stands as it was left: with its empty fields, or without. */
export function rememberWhole(id: string, whole: boolean): void {
  if (whole) shownWhole.add(id); else shownWhole.delete(id);
}

const wholeOnce = new Set<string>();
/** The next opening of this page alone shows every field: somebody was sent there for one that is empty. */
export const openWholeOnce = (id: string): void => { wholeOnce.add(id); };
/** Whether this opening does; asked once, and then it is used up. */
export const takeWholeOnce = (id: string): boolean => wholeOnce.delete(id);

/** The sections with only the fields in `shown`, and the rest of them; a section with none on a side is left out there. */
export function splitSections<S extends { fields: ReadonlyArray<{ name: string }> }>(sections: readonly S[], shown: ReadonlySet<string>): { lead: S[]; rest: S[] } {
  const side = (on: boolean): S[] => sections.map(s => ({ ...s, fields: s.fields.filter(f => shown.has(f.name) === on) })).filter(s => s.fields.length > 0);
  return { lead: side(true), rest: side(false) };
}

// ---- How it belongs ----

type StrandKind = 'character' | 'location' | 'event' | 'story';
type ThingKind = 'object' | 'creature' | 'phenomenon';
export type BelongKind = StrandKind | ThingKind;

/** One line a page of `page` offers for an element of `holds`: the tie it writes, by its key. */
interface BelongRow { page: StrandKind; holds: StrandKind; tie: TieKey }

const BELONG: readonly BelongRow[] = [
  { page: 'character', holds: 'event', tie: 'involved' },
  { page: 'character', holds: 'story', tie: 'part' },
  { page: 'character', holds: 'location', tie: 'here' },
  { page: 'location', holds: 'character', tie: 'here' },
  { page: 'location', holds: 'event', tie: 'placed' },
  { page: 'location', holds: 'story', tie: 'placed' },
  { page: 'event', holds: 'character', tie: 'involved' },
  { page: 'event', holds: 'location', tie: 'placed' },
  { page: 'story', holds: 'character', tie: 'part' },
  { page: 'story', holds: 'location', tie: 'placed' },
];

/**
 * How a thing belongs to one of the four: the field, on the thing itself or on the other, and the words on either's
 * page (`x`: the other's name inside a sentence; `t`: the thing's, at its start). Only what fits anything of the kind:
 * no maker, no cause, no wielder.
 */
interface ThingRow { thing: ThingKind; other: StrandKind; tie: ThingKey; on: 'thing' | 'other'; field: string; single?: true; mine: (x: string) => string; theirs: (t: string) => string }
const at = (thing: ThingKind): ThingRow => ({ thing, other: 'location', tie: 'at', on: 'thing', field: 'location', single: true, mine: x => `is in ${x} now`, theirs: t => `${t} is here now` });
const there = (thing: ThingKind, field: string): ThingRow => ({ thing, other: 'event', tie: 'there', on: 'other', field, mine: x => `was part of ${x}`, theirs: t => `${t} was part of it` });
const plays = (thing: ThingKind, field: string): ThingRow => ({ thing, other: 'story', tie: 'plays', on: 'other', field, mine: x => `plays a part in ${x}`, theirs: t => `${t} plays a part` });
const THINGS: readonly ThingRow[] = [
  at('object'), at('creature'),
  { thing: 'phenomenon', other: 'location', tie: 'happens', on: 'thing', field: 'environments', mine: x => `happens in ${x}`, theirs: t => `${t} happens here` },
  { thing: 'object', other: 'character', tie: 'has', on: 'other', field: 'objects', mine: x => `belongs to ${x}`, theirs: t => `has ${t}` },
  there('object', 'objects'), there('creature', 'creatures'), there('phenomenon', 'phenomena'),
  plays('object', 'objects'), plays('creature', 'creatures'), plays('phenomenon', 'phenomena'),
];
const isThing = (k: BelongKind | null): k is ThingKind => k === 'object' || k === 'creature' || k === 'phenomenon';
const thingRow = (l: BelongLine): ThingRow | undefined => THINGS.find(r => r.tie === l.tie && (r.thing === l.page ? r.other === l.holds : r.thing === l.holds && r.other === l.page));

const SLOT: Record<StrandKind, ThreeSlot> = { character: 'character', location: 'location', event: 'opener', story: 'opener' };

/** What an element is for these lines; null for one no line is about (a knowledge entry, a page, what a game recorded). */
export function belongKind(el: Element, played: ReadonlySet<string>): BelongKind | null {
  if (!offerable(el, el.type)) return null;
  switch (el.type) {
    case 'character':
    case 'location':
    case 'object':
    case 'creature':
    case 'phenomenon': return el.type;
    case 'event': return playKindOf(el) === null ? 'event' : null;
    case 'narrative': return isStoryNarrative(el) && !played.has(el.id) ? 'story' : null;
    default: return null;
  }
}

/** One line: which tie, between the page's element and which other. */
export interface BelongLine { page: BelongKind; holds: BelongKind; tie: TieKey | ThingKey; otherId: string }

/** A line's own name on its page. */
export const belongKey = (l: BelongLine): string => `${l.tie}:${l.otherId}`;

/** A thing takes the Character's part in a promise: it is what is somewhere now. */
const slotOf = (k: BelongKind): ThreeSlot => (isThing(k) ? 'character' : SLOT[k]);
const idsOf = (l: BelongLine, id: string): ThreeIds => ({ [slotOf(l.page)]: id, [slotOf(l.holds)]: l.otherId });

/** What the world holds for a line now; null once either element is gone. */
export function belongView(l: BelongLine, id: string, byId: ReadonlyMap<string, Element>): PageTie | null {
  if (!byId.has(id) || !byId.has(l.otherId)) return null;
  const thing = thingRow(l);
  if (thing) {
    const [thingId, otherId] = isThing(l.page) ? [id, l.otherId] : [l.otherId, id];
    const [onId, toId] = thing.on === 'thing' ? [thingId, otherId] : [otherId, thingId];
    const stored = (byId.get(onId) as unknown as Record<string, unknown>)[thing.field];
    const raw = stored === undefined || stored === '' ? null : stored;
    const single = thing.single === true;
    const now = single ? raw === toId : Array.isArray(raw) && raw.includes(toId);
    return { key: thing.tie, field: thing.field, single, on: 'character', to: 'location', onId, toId, now, raw, start: now };
  }
  const story = l.page === 'story' || l.holds === 'story';
  return tieViews(slotOf(l.page), idsOf(l, id), story ? 'narrative' : 'event', byId).find(v => v.key === l.tie) ?? null;
}

/** Does a stored link name this element, in any shape a tool writes one (an id, `{id, name}`, a list of either)? */
const linksTo = (raw: unknown, id: string | null): boolean => id !== null && (linkIdOf(raw) === id || linkIdsOf(raw).includes(id));

/** The words a story has for a Character in it: any of them says what "plays a part" would. */
const STORY_WORDS = ['protagonist', 'antagonist', 'narrator', 'characters'] as const;

/**
 * Is there nothing left to ask? The link is there already, by this field or by another word of the same; or the
 * Character is at some Location, which a page just opened has no business moving.
 */
function saidAlready(l: BelongLine, id: string, byId: ReadonlyMap<string, Element>): boolean {
  const v = belongView(l, id, byId);
  if (!v) return true;
  if (v.single && isFilled(v.raw)) return true;
  const story = l.holds === 'story' || l.page === 'story' ? byId.get(v.onId ?? '') as Record<string, unknown> | undefined : undefined;
  if (story && !thingRow(l) && tieGroup(l.tie as TieKey) === 'do') return STORY_WORDS.some(f => linksTo(story[f], v.toId));
  return linksTo(v.raw, v.toId);
}

/**
 * The lines an element's page offers as it opens: the elements touched last first, a Character, a Location, a story or
 * an Event before any thing; none that is true already and none this person may not write. None at all in a larger world, where they would be a lottery.
 */
export function belongLines(el: Element, all: readonly Element[], entry: WorldRegistryEntry | undefined, kept: (id: string) => boolean): BelongLine[] {
  const counted = countedElements(all, kept);
  if (counted.length > SMALL_WORLD) return [];
  const played = playNarrativeIds(all);
  const page = belongKind(el, played);
  if (!page || kept(el.id)) return [];
  const byId = new Map(all.map(e => [e.id, e] as const));
  const writable = (l: BelongLine): boolean => {
    const on = byId.get(belongView(l, el.id, byId)?.onId ?? '');
    return !!on && mayChange(entry, on);
  };
  const others = counted.filter(e => e.id !== el.id).sort(newestEditFirst).map(other => ({ other, holds: belongKind(other, played) }));
  const lines = [...others.filter(o => !isThing(o.holds)), ...others.filter(o => isThing(o.holds))].flatMap(({ other, holds }) => {
    if (!holds) return [];
    const ties = isThing(page) || isThing(holds)
      ? THINGS.filter(r => (r.thing === page && r.other === holds) || (r.thing === holds && r.other === page)).map(r => r.tie)
      : BELONG.filter(r => r.page === page && r.holds === holds).map(r => r.tie);
    return ties
      .map((tie): BelongLine => ({ page, holds, tie, otherId: other.id }))
      .filter(l => writable(l) && !saidAlready(l, el.id, byId))
      .slice(0, MOST_FOR_ONE);
  });
  // A choice with some of its Locations left out would be a wrong question: all of them stand in it, and it counts as one line.
  const where = whereLines(lines);
  let left = where.length > 0 ? MOST_LINES - 1 : MOST_LINES;
  return lines.filter(l => where.includes(l) || left-- > 0);
}

/** The names a line's words and its promise need: by the slots of a strand, and the other's own. */
export type BelongNames = ThreeNames & { other?: { start: string; mid: string } };
export function belongNames(l: BelongLine, id: string, byId: ReadonlyMap<string, Element>): BelongNames {
  const said = (x: string): { start: string; mid: string } | undefined => {
    const el = byId.get(x);
    return el && { start: nameIn(el, true), mid: nameIn(el) };
  };
  // A Character beside a thing: only the promise reads these by their slots, and it is never about the two of them.
  return { [slotOf(l.holds)]: said(l.otherId), [slotOf(l.page)]: said(id), other: said(l.otherId) };
}

/** "How does Joren Oske belong? Tick all that fit." */
export const belongTitle = (el: Element): string => belongQuestion(nameIn(el));

/**
 * The Locations this page offers for where somebody or something is now, where there are several: one can only be at one
 * of them, so they are one choice and no ticks. One alone stays a tick among the others; empty then.
 */
export function whereLines(lines: readonly BelongLine[]): BelongLine[] {
  const at = lines.filter(l => l.holds === 'location' && (l.tie === 'here' || l.tie === 'at'));
  return at.length > 1 ? at : [];
}

/** "Where is Bram Tolley now?" */
export const whereQuestion = (el: Element): string => `Where is ${nameIn(el)} now?`;
/** The last of that choice: none of the Locations over it. */
export const ELSEWHERE = 'Somewhere else';

/** The same over a page with no ticks, where a word is all there is to give. */
export const belongAsk = (el: Element): string => `How does ${nameIn(el)} belong?`;

/** A line's words on its page: the page's own element is the one spoken of, so a Character's page leaves its name out. */
export function belongWords(l: BelongLine, n: BelongNames): string {
  const thing = thingRow(l);
  if (thing) return l.page === thing.thing ? thing.mine(n.other!.mid) : l.page === 'character' ? thing.theirs(n.other!.mid) : thing.theirs(n.other!.start);
  // A strand's box stands in its strand, which names the story; this page has to name it.
  if (l.page === 'character' && l.tie === 'involved') return `was involved in ${n.opener!.mid}`;
  if (l.page === 'character' && l.tie === 'part') return `plays a part in ${n.opener!.mid}`;
  // Offered only while it isn't so yet: whoever ticks it says where it happens.
  if (l.tie === 'placed') return l.page === 'location' ? `${n.opener!.start} takes place here` : `takes place in ${n.location!.mid}`;
  return tieWords(l.tie as TieKey, slotOf(l.page), n);
}

/** The same as a sentence of its own, for a write that did not land. */
export function belongSentence(l: BelongLine, n: BelongNames): string {
  const words = belongWords(l, n);
  if (l.page === 'character' || isThing(l.page)) return `${n.character!.start} ${words}.`;
  return l.tie === 'placed' && l.page !== 'location' ? `${n.opener!.start} ${words}.` : `${words}.`;
}

/** Does this element's page, as it would open now, ask about a Location? Then no note offers one too. */
export function pageAsksLocation(el: Element, all: readonly Element[], reg: WorldsRegistry, entry: WorldRegistryEntry | undefined, touring: boolean, kept: (id: string) => boolean): boolean {
  return hasLittle(el) && mayOpenShort(el, all, reg, entry, touring) && belongLines(el, all, entry, kept).some(l => l.tie === 'here');
}
