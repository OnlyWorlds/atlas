/**
 * An element's page that has just begun, its pure rules (Atlas 1.149.0): when a page opens short, which of its
 * fields stand first, and the lines that say how a new element belongs to what the world holds. The page
 * draws them (`middle/element-detail-short.ts`) and the guide asks them, so an offer of a Location is not
 * made twice.
 *
 * The lines are a strand of three's own (`core/strand-ties.ts`): the same fields, words and promise. A new
 * line is a row in `BELONG`, and its words in `belongWords`.
 */
import type { Element, WorldRegistryEntry, WorldsRegistry } from './types';
import { isCustomEditableField, isPopulatedCustomValue } from './constants';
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
import { belongQuestion, nameIn, tieGroup, tieViews, tieWords, type ThreeIds, type ThreeNames, type ThreeSlot, type TieKey, type TieView } from './strand-ties';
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

/** The fields a page's own title says, so a short page neither counts nor shows them: a plain tie's four. */
export const saidByTitle = (el: Element, all: readonly Element[]): ReadonlySet<string> =>
  (el.type === 'relation' && plainTiesOf(all).some(t => t.id === el.id) ? TIE_FIELDS : NONE);

/** How many fields hold something, the name not counted: the standard's, the aliases and the person's own. `but`: not these. */
export function filledCount(el: Element, but: ReadonlySet<string> = NONE): number {
  const standard = sectionsFor(el.type).flatMap(s => s.fields).filter(f => f.name !== 'name' && !but.has(f.name) && isFieldFilled(el, f.name)).length;
  // An object another tool keeps under a key of its own is something too, though Atlas only shows it.
  const own = Object.entries(el).filter(([k, v]) => isCustomEditableField(k) && (isPopulatedCustomValue(v) || (typeof v === 'object' && v !== null && !Array.isArray(v)))).length;
  return standard + own;
}

export const hasLittle = (el: Element, but?: ReadonlySet<string>): boolean => filledCount(el, but) <= LITTLE;

/**
 * An element of the world itself. A message, a charter, a guide or a domain, a knowledge entry, a page and what a
 * game recorded each have a page that is read their own way, and open whole.
 */
export function isOrdinary(el: Element, all: readonly Element[]): boolean {
  if (OWN_SECTIONS.has(el.type) || isMessage(el) || aidKind(el) !== null || playKindOf(el) !== null) return false;
  return el.type !== 'narrative' || (isStoryNarrative(el) && !playNarrativeIds(all).has(el.id));
}

/**
 * May this page open short, however little it holds? Only while nobody has chosen what happens to empty fields,
 * where this person may write, and for an ordinary element. The tour has its own rule.
 */
export function mayOpenShort(el: Element, all: readonly Element[], reg: WorldsRegistry, entry: WorldRegistryEntry | undefined, touring: boolean): boolean {
  return reg.editor_settings?.hide_empty_fields === undefined && !touring
    && !isKnownOf(el) && !entryIsViewOnly(entry) && mayChange(entry, el) && isOrdinary(el, all);
}

/** The sections with only the fields in `shown`, and the rest of them; a section with none on a side is left out there. */
export function splitSections<S extends { fields: ReadonlyArray<{ name: string }> }>(sections: readonly S[], shown: ReadonlySet<string>): { lead: S[]; rest: S[] } {
  const side = (on: boolean): S[] => sections.map(s => ({ ...s, fields: s.fields.filter(f => shown.has(f.name) === on) })).filter(s => s.fields.length > 0);
  return { lead: side(true), rest: side(false) };
}

// ---- How it belongs ----

export type BelongKind = 'character' | 'location' | 'event' | 'story';

/** One line a page of `page` offers for an element of `holds`: the tie it writes, by its key. */
interface BelongRow { page: BelongKind; holds: BelongKind; tie: TieKey }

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

const SLOT: Record<BelongKind, ThreeSlot> = { character: 'character', location: 'location', event: 'opener', story: 'opener' };

/** What an element is for these lines; null for one no line is about (a knowledge entry, a page, what a game recorded). */
export function belongKind(el: Element, played: ReadonlySet<string>): BelongKind | null {
  if (!offerable(el, el.type)) return null;
  switch (el.type) {
    case 'character':
    case 'location': return el.type;
    case 'event': return playKindOf(el) === null ? 'event' : null;
    case 'narrative': return isStoryNarrative(el) && !played.has(el.id) ? 'story' : null;
    default: return null;
  }
}

/** One line: which tie, between the page's element and which other. */
export interface BelongLine { page: BelongKind; holds: BelongKind; tie: TieKey; otherId: string }

/** A line's own name on its page. */
export const belongKey = (l: BelongLine): string => `${l.tie}:${l.otherId}`;

const idsOf = (l: BelongLine, id: string): ThreeIds => ({ [SLOT[l.page]]: id, [SLOT[l.holds]]: l.otherId });

/** What the world holds for a line now; null once either element is gone. */
export function belongView(l: BelongLine, id: string, byId: ReadonlyMap<string, Element>): TieView | null {
  if (!byId.has(id) || !byId.has(l.otherId)) return null;
  const story = l.page === 'story' || l.holds === 'story';
  return tieViews(SLOT[l.page], idsOf(l, id), story ? 'narrative' : 'event', byId).find(v => v.key === l.tie) ?? null;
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
  if (story && tieGroup(l.tie) === 'do') return STORY_WORDS.some(f => linksTo(story[f], v.toId));
  return linksTo(v.raw, v.toId);
}

/**
 * The lines an element's page offers as it opens: the elements touched last first, none that is true already
 * and none this person may not write. None at all in a larger world, where they would be a lottery.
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
  return counted.filter(e => e.id !== el.id).sort(newestEditFirst).flatMap(other => {
    const holds = belongKind(other, played);
    return BELONG.filter(r => r.page === page && r.holds === holds)
      .map((r): BelongLine => ({ ...r, otherId: other.id }))
      .filter(l => writable(l) && !saidAlready(l, el.id, byId))
      .slice(0, MOST_FOR_ONE);
  }).slice(0, MOST_LINES);
}

/** The names a line's words and its promise need. */
export function belongNames(l: BelongLine, id: string, byId: ReadonlyMap<string, Element>): ThreeNames {
  const said = (x: string): { start: string; mid: string } | undefined => {
    const el = byId.get(x);
    return el && { start: nameIn(el, true), mid: nameIn(el) };
  };
  return { [SLOT[l.page]]: said(id), [SLOT[l.holds]]: said(l.otherId) };
}

/** "How does Joren Oske belong? Tick all that fit." */
export const belongTitle = (el: Element): string => belongQuestion(nameIn(el));

/** The same over a page with no ticks, where a word is all there is to give. */
export const belongAsk = (el: Element): string => `How does ${nameIn(el)} belong?`;

/** A line's words on its page: the page's own element is the one spoken of, so a Character's page leaves its name out. */
export function belongWords(l: BelongLine, n: ThreeNames): string {
  // A strand's box stands in its strand, which names the story; this page has to name it.
  if (l.page === 'character' && l.tie === 'involved') return `was involved in ${n.opener!.mid}`;
  if (l.page === 'character' && l.tie === 'part') return `plays a part in ${n.opener!.mid}`;
  return tieWords(l.tie, SLOT[l.page], n);
}

/** The same as a sentence of its own, for a write that did not land. */
export function belongSentence(l: BelongLine, n: ThreeNames): string {
  const words = belongWords(l, n);
  if (l.page === 'character') return `${n.character!.start} ${words}.`;
  return l.tie === 'placed' && l.page !== 'location' ? `${n.opener!.start} ${words}.` : `${words}.`;
}

/** Does this element's page, as it would open now, ask about a Location? Then no note offers one too. */
export function pageAsksLocation(el: Element, all: readonly Element[], reg: WorldsRegistry, entry: WorldRegistryEntry | undefined, touring: boolean, kept: (id: string) => boolean): boolean {
  return hasLittle(el) && mayOpenShort(el, all, reg, entry, touring) && belongLines(el, all, entry, kept).some(l => l.tie === 'here');
}
