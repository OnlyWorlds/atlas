/**
 * Home's Strand tab, its reading and its memory (this tab's, never stored): the one reading of the
 * strand a draw hands to every part, and what the panel keeps between draws. Kept in one module so the
 * head, the cards and the boxes (`home-strand.ts`, `home-strand-card.ts`, `home-strand-box.ts`) read
 * and clear the same memory.
 *
 *   - The cards' fields (R3): what was typed in each card, per world and slot (an Edit card's apart),
 *     restored by every draw; cleared by a Make or Save that wrote, by Escape, or a world switch. A
 *     three's cards keep more (the ticks touched, a pick) and are kept across a world switch; what is written on
 *     the story's card is kept through a reload too (`home-story-kept.ts`).
 *   - The skips (R2): the slots "Skip for now" set aside, per world, until Add or a world switch.
 *   - The slot asked for out of order (the frame's Pick on Home, an Add press) and the box being edited.
 *   - The tab chosen per world, the focus asked for after the next draw, the change opened on a box, the
 *     panel's own line, and the writes in flight.
 */

import type { Element, WorldMeta, WorldRegistryEntry } from '../core/types';
import { getState, subscribe } from '../core/state';
import { worldIsWholeHere } from '../core/world-copy';
import { elementIndex, storedMark, strandBegun, strandMarkKey, strandView, type OwStrand, type StrandSlot } from '../core/strand';
import { drawnForm, markUnseen, topOf, type ThreeSlot } from '../core/strand-ties';
import { isKeptHere, keptSetOf } from '../sync/sync-attach';
import { EMPTY_VALUES, type CardValues } from '../core/strand-journey';
import type { OwnedTicks, WhoTicks } from '../core/opener-card';
import { dropStory, forgetWaitingStoriesForTests, keepStory, keptStory } from './home-story-kept';
import type { SecondLeft } from '../ui/second-person-write';
import type { StrandDrawn } from '../ui/strand-write';
import type { StrandPanelOptions } from './home-strand-acts';

export type HomeTab = 'picture' | 'strand';

/** A slot of either form, as the memory keys it: a three's opener is one slot whatever its kind. */
export type AnySlot = StrandSlot | ThreeSlot;

// ---- The reading ----

export interface StrandContext {
  worldId: string;
  entry: WorldRegistryEntry | undefined;
  meta: WorldMeta;
  /** The store's array, the kept-here copies included: read through `kept` (Pick filters it only when opened). */
  all: readonly Element[];
  /** Whether an element is a kept-here copy outside the key's view (conv. 151). */
  kept: (id: string) => boolean;
  /** This copy's elements by id, less the kept-here copies; the array's own index when none is kept (C7). */
  byId: ReadonlyMap<string, Element>;
  strand: OwStrand;
  /** The form drawn: a five only while its story is here, else a three (`drawnForm`). */
  form: 'three' | 'five';
  /** The whole stored mark as canonical JSON (null: none): what every write of a three is guarded by. */
  mark: string | null;
  /** The mark holds something drawn as no strand here: the first write says so and asks. */
  unseen: boolean;
  /** Nothing of the world lies anywhere but here (`worldIsWholeHere`). */
  whole: boolean;
}

/** The kept-filtered index, once per elements array and kept set (rare: a member's kept copies). */
const filtered = new WeakMap<readonly Element[], { set: ReadonlySet<string>; byId: Map<string, Element> }>();

function byIdLessKept(all: readonly Element[], keptSet: ReadonlySet<string> | undefined): ReadonlyMap<string, Element> {
  if (!keptSet || keptSet.size === 0) return elementIndex(all);
  const hit = filtered.get(all);
  if (hit && hit.set === keptSet) return hit.byId;
  const byId = new Map<string, Element>();
  for (const el of all) if (!keptSet.has(el.id)) byId.set(el.id, el);
  filtered.set(all, { set: keptSet, byId });
  return byId;
}

/** The strand as this copy reads it, for one draw: Home computes it once and hands it to each part (C7). */
export function strandContext(worldId: string): StrandContext | null {
  const s = getState();
  if (!s.active || s.active.worldId !== worldId) return null;
  noteWorld(worldId);
  const kept = (id: string) => isKeptHere(worldId, id);
  const strand = strandView(s.active.meta, s.data.elements, kept);
  const stored = storedMark(s.active.meta);
  return {
    worldId,
    entry: s.registry.worlds.find(w => w.id === worldId),
    meta: s.active.meta,
    all: s.data.elements,
    kept,
    byId: byIdLessKept(s.data.elements, keptSetOf(worldId)),
    strand,
    form: drawnForm(stored, strand),
    mark: strandMarkKey(s.active.meta),
    unseen: markUnseen(stored, strand),
    whole: worldIsWholeHere(s.registry.worlds.find(w => w.id === worldId)),
  };
}

// ---- The memory ----

/** A box opened for a change, or a change said and waiting for its second press. */
export interface Opened {
  worldId: string;
  slot: StrandSlot;
  /** 'acts': Use another pressed, the box offers its ways; 'promise': a pick or a name said, the second press writes. */
  mode: 'acts' | 'promise';
  pick?: string;
  name?: string;
  /** The promise was said on the slot's card (a held Character or Now field): its Make carries the card's fields. */
  card?: boolean;
  /** What the promise named: the second press writes against this, never against a newer draw. */
  drawn?: StrandDrawn;
  /** The box's state when it opened, to let go of it once the world moved. */
  stamp: string;
}

/** The box drawn as its Edit card: the values it opened with, shown and compared at Save. */
export interface Editing {
  worldId: string;
  slot: StrandSlot;
  id: string;
  opened: CardValues;
  raw: Record<string, unknown>;
}

/** What a three's card holds: its fields as typed, the ticks touched, and a pick with its own. */
export interface ThreeDraft {
  values: CardValues;
  /** The card's own lines as touched, each under the id of whom or what it is about. */
  ticks: OwnedTicks;
  /** Who else was in it (the opener's card), as touched. */
  who: WhoTicks;
  pick: string | null;
  pickTicks: OwnedTicks;
  pickWho: WhoTicks;
}

/** A three's promise waiting for its second press: what it says, and the write as the first press read it. */
export interface ThreeAsk {
  worldId: string;
  slot: ThreeSlot;
  lines: string[];
  /** The confirming button's words. */
  press: string;
  /** Said on the slot's card, on a tick in its box, or for Clear the strand. */
  where: 'card' | 'tie' | 'clear';
  /** The mark when it was said: it lets go once that moved. */
  mark: string | null;
  /** The focus a Cancel gives back. */
  back: string;
  /** The write, handed the draw its second press was made on: Home may have been left and opened again since. */
  go: (c: StrandContext, opts: StrandPanelOptions) => void;
}

/** The card for another Character (`home-three-second.ts`): whether it stands, and what is typed in it. */
export interface SecondDraft {
  open: boolean;
  name: string;
  text: string;
  word: string;
  /** Whose the word is: set as soon as one is typed or somebody is chosen, so it stays theirs whoever the box holds next. Null: nobody named yet. */
  other: string | null;
  /** The story or Event they are ticked as in too, by its id. */
  inIt: string | null;
  /** While a press writes, whom the line offered at that press. */
  asked: string[] | null;
  /** Made by a press of which not all landed, and what is `left` of it; `seen` once the list held them. */
  made: { id: string; name: string; seen: boolean; left: SecondLeft } | null;
  /** What came of the last press, until something is typed. */
  said: string;
}

export const memory = {
  tabs: new Map<string, HomeTab>(),
  /** A control to focus after the next draw (a tab press, a write). */
  askFocus: null as { worldId: string; key: string } | null,
  opened: null as Opened | null,
  /** The panel's own line (a refusal, an element made and kept), for this world, until the next act. `typed`: the slot whose card was refused; while that card stands with what was typed, the line says so. */
  said: null as { worldId: string; text: string; typed?: AnySlot } | null,
  drafts: new Map<string, CardValues>(),
  /** An Edit card's typed fields, keyed by world, slot and the element's id: only what the person typed (C1, C2). */
  editDrafts: new Map<string, Partial<CardValues>>(),
  skips: new Map<string, Set<AnySlot>>(),
  forced: null as { worldId: string; slot: AnySlot } | null,
  /** A three's cards, by world and slot. Kept across a world switch: nothing chosen or typed is lost by one. */
  threeDrafts: new Map<string, ThreeDraft>(),
  /** The worlds whose kept story was asked for since the page opened: once each, so nothing cleared comes back. */
  storyAsked: new Set<string>(),
  /** The worlds where it gave a text back and no panel has been drawn since. */
  storyBack: new Set<string>(),
  /** The card for another Character, by world, kept as a three's are. */
  second: new Map<string, SecondDraft>(),
  /** The world whose other Characters are all listed in the Character's box. */
  peopleAll: null as string | null,
  /** The world whose Characters are all listed on the opener's card, and the one whose are all named in its box. */
  whoAll: null as string | null,
  whoNamed: null as string | null,
  /** The world and slot whose card lists everybody the opener names. */
  namedAll: null as string | null,
  /** The openers whose card or whose Character's card asked who was in them: their box says it whatever the world has grown to. */
  whoAsked: new Set<string>(),
  /** The start open in a world whose strand is still empty; no entry: none is (`startOf`). */
  threeStart: new Map<string, ThreeSlot>(),
  /** What stands on top of a three, for this visit to Home. */
  threeTop: null as { worldId: string; slot: ThreeSlot } | null,
  /** The box whose Make card is open for another element, and the element it held then. */
  another: null as { worldId: string; slot: ThreeSlot; id: string } | null,
  /** The box whose lines are open as ticks. */
  tiesOpen: null as { worldId: string; slot: ThreeSlot } | null,
  ask: null as ThreeAsk | null,
  editing: null as Editing | null,
  /** The slots with a write under way (C1): set before the write's first await, cleared after its redraw. */
  inFlight: new Set<string>(),
  /** Per write under way, whether its card offered a Pick when pressed: the card keeps that while the write flies (W5). */
  pickAtPress: new Map<string, boolean>(),
  /** The open name boxes, pick lists, menus and held cards, each with its quiet close. */
  openClosers: new Set<() => void>(),
};

const draftKey = (worldId: string, slot: AnySlot): string => `${worldId}\u0000${slot}`;

/** A Make card's fields as last typed (empty when none). */
export function draftOf(worldId: string, slot: StrandSlot): CardValues {
  return memory.drafts.get(draftKey(worldId, slot)) ?? EMPTY_VALUES;
}

export function keepDraft(worldId: string, slot: StrandSlot, v: CardValues): void {
  memory.drafts.set(draftKey(worldId, slot), { ...v });
}

export function clearDraft(worldId: string, slot: StrandSlot): void {
  memory.drafts.delete(draftKey(worldId, slot));
}

const editKey = (worldId: string, slot: StrandSlot, id: string): string => `${worldId}\u0000${slot}\u0000${id}`;

/** What the person typed in an Edit card for this element: only the fields typed in, never one left alone. */
export function editDraftOf(worldId: string, slot: StrandSlot, id: string): Partial<CardValues> {
  return memory.editDrafts.get(editKey(worldId, slot, id)) ?? {};
}

export function typeInEdit(worldId: string, slot: StrandSlot, id: string, field: keyof CardValues, value: string): void {
  const key = editKey(worldId, slot, id);
  memory.editDrafts.set(key, { ...memory.editDrafts.get(key), [field]: value });
}

export function clearEditDraft(worldId: string, slot: StrandSlot, id: string): void {
  memory.editDrafts.delete(editKey(worldId, slot, id));
}

/** An Edit draft lives only while its slot holds that element: every other draft for the slot goes. */
export function dropEditDraftsNotOn(worldId: string, slot: StrandSlot, id: string | null): void {
  const head = `${worldId}\u0000${slot}\u0000`;
  for (const key of [...memory.editDrafts.keys()]) if (key.startsWith(head) && key !== `${head}${id ?? ''}`) memory.editDrafts.delete(key);
}

// ---- A three's cards ----

const EMPTY_DRAFT: ThreeDraft = { values: EMPTY_VALUES, ticks: {}, who: {}, pick: null, pickTicks: {}, pickWho: {} };

export function threeDraftOf(worldId: string, slot: ThreeSlot): ThreeDraft {
  return memory.threeDrafts.get(draftKey(worldId, slot)) ?? EMPTY_DRAFT;
}

export function keepThreeDraft(worldId: string, slot: ThreeSlot, patch: Partial<ThreeDraft>): void {
  const next = { ...threeDraftOf(worldId, slot), ...patch };
  memory.threeDrafts.set(draftKey(worldId, slot), next);
  if (slot === 'opener' && patch.values) keepStory(worldId, next.values);
}

export function clearThreeDraft(worldId: string, slot: ThreeSlot): void {
  memory.threeDrafts.delete(draftKey(worldId, slot));
  if (slot === 'opener') dropStory(worldId);
}

/** The strand is about to be read for Home: a story that was being written when the page was last left comes back, unless this page knows better. */
export function giveStoryBack(worldId: string): void {
  if (memory.storyAsked.has(worldId)) return;
  memory.storyAsked.add(worldId);
  const key = draftKey(worldId, 'opener');
  const kept = memory.threeDrafts.has(key) ? null : keptStory(worldId);
  if (!kept) return;
  memory.threeDrafts.set(key, { ...EMPTY_DRAFT, values: { ...EMPTY_VALUES, ...kept } });
  memory.storyBack.add(worldId);
}

/**
 * An empty strand is drawn for the first time since the page opened: a text that was being written stands open again,
 * or whoever wrote it would see three shut doors and take it for lost. Nobody pressed anything, so it asks for no focus
 * and no scroll. Once per page: closed, it is opened by its door alone.
 */
export function reopenStory(worldId: string): void {
  if (memory.storyBack.has(worldId) && holdsStory(worldId, 'opener') && !memory.threeStart.has(worldId)) openStart(worldId, 'opener');
}

/** Has somebody written a text on the story's card? Create lets go of it, and the writer's own hand, and nothing else does. */
export const holdsStory = (worldId: string, slot: ThreeSlot): boolean => slot === 'opener' && threeDraftOf(worldId, slot).values.text.trim() !== '';

/** Where the caret goes when a card opens: into the text for a story, which is written first (1.169.0), into the Name for every other. */
export const caretKey = (slot: AnySlot): string => `card:${slot}:${slot === 'opener' ? 'text' : 'name'}`;

const EMPTY_SECOND: SecondDraft = { open: false, name: '', text: '', word: '', other: null, inIt: null, asked: null, made: null, said: '' };

export const secondOf = (worldId: string): SecondDraft => memory.second.get(worldId) ?? EMPTY_SECOND;

export function keepSecond(worldId: string, patch: Partial<SecondDraft>): SecondDraft {
  const next = { ...secondOf(worldId), ...patch };
  memory.second.set(worldId, next);
  return next;
}

export function clearSecond(worldId: string): void {
  memory.second.delete(worldId);
}

/** Another card is asked for: this one is put away with what it holds, so one thing is asked at a time. */
export function putSecondAway(worldId: string): void {
  if (secondOf(worldId).open) keepSecond(worldId, { open: false });
}

/** The start open while the strand is empty. Null: nobody chose one yet, a state of its own and never read as one of the three. */
export const startOf = (worldId: string): ThreeSlot | null => memory.threeStart.get(worldId) ?? null;

/** Open one start; what was typed on another stays there. */
export function openStart(worldId: string, slot: ThreeSlot): void {
  memory.threeStart.set(worldId, slot);
}

/** None is open: before anybody chose, after the card was closed, and once the strand holds something. */
export function closeStart(worldId: string): void {
  memory.threeStart.delete(worldId);
}

/** Does the slot's card hold anything somebody typed or picked? */
export function holdsDraft(worldId: string, slot: ThreeSlot): boolean {
  const d = threeDraftOf(worldId, slot);
  return d.pick !== null || d.values.name.trim() !== '' || d.values.text.trim() !== '' || d.values.when !== '';
}

/**
 * What stands on top for this visit: decided at the visit's first draw that has anything, so no press moves a
 * filled box; an emptied strand decides again.
 */
export function topFor(c: StrandContext): ThreeSlot | null {
  if (!strandBegun(c.strand)) { memory.threeTop = null; return null; }
  if (memory.threeTop?.worldId !== c.worldId) memory.threeTop = { worldId: c.worldId, slot: topOf(c.strand)! };
  return memory.threeTop.slot;
}

export function isSkipped(worldId: string, slot: AnySlot): boolean {
  return memory.skips.get(worldId)?.has(slot) ?? false;
}

export function skip(worldId: string, slot: AnySlot): void {
  let set = memory.skips.get(worldId);
  if (!set) { set = new Set(); memory.skips.set(worldId, set); }
  set.add(slot);
  if (memory.forced?.worldId === worldId && memory.forced.slot === slot) memory.forced = null;
}

/** Ask a slot now, out of order if need be: it is un-skipped and drawn as its card. */
export function askSlot(worldId: string, slot: AnySlot): void {
  putSecondAway(worldId);
  memory.skips.get(worldId)?.delete(slot);
  memory.forced = { worldId, slot };
  // In a world with nothing in its strand yet that is its start; one that has begun lets go of it at its next draw.
  if (slot === 'opener' || slot === 'character' || slot === 'location') openStart(worldId, slot);
}

export function forcedSlot(worldId: string): AnySlot | null {
  return memory.forced?.worldId === worldId ? memory.forced.slot : null;
}

export const flightKey = (worldId: string, slot: AnySlot): string => `${worldId}\u0000${slot}`;

export function flying(worldId: string): boolean {
  for (const k of memory.inFlight) if (k.startsWith(`${worldId}\u0000`)) return true;
  return false;
}

/** The world the memory was last kept for: a switch to another clears the cards, the skips and the asks. */
let lastWorld: string | null = null;

function noteWorld(worldId: string | null): void {
  if (worldId === lastWorld) return;
  if (lastWorld !== null && worldId !== null) clearJourney();
  if (worldId !== null) lastWorld = worldId;
}

/** Every card's fields, the skips, the ask and the edit (a world switch, a reload). */
export function clearJourney(): void {
  memory.drafts.clear();
  memory.editDrafts.clear();
  memory.skips.clear();
  memory.forced = null;
  memory.editing = null;
  memory.opened = null;
  memory.said = null;
  memory.another = null;
  memory.tiesOpen = null;
  memory.ask = null;
  memory.peopleAll = null;
  memory.whoAll = null;
  memory.namedAll = null;
  memory.whoNamed = null;
}

// A world switch anywhere in the app (the sidebar, a room's link) clears the journey's memory, not only
// a switch while Home draws.
subscribe(() => noteWorld(getState().active?.worldId ?? null));

/** Test seam. */
export function resetStrandMemoryForTests(): void {
  memory.tabs.clear();
  memory.askFocus = null;
  memory.inFlight.clear();
  memory.pickAtPress.clear();
  memory.openClosers.clear();
  memory.threeDrafts.clear();
  memory.storyAsked.clear();
  memory.storyBack.clear();
  forgetWaitingStoriesForTests();
  memory.threeStart.clear();
  memory.whoAsked.clear();
  memory.second.clear();
  memory.threeTop = null;
  clearJourney();
  lastWorld = null;
}
