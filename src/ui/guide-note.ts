/**
 * The guide's notes (onboarding step 1): one quiet line after a gesture made
 * by hand. What a gesture earns is the kernel's (`core/guide.ts`); this file
 * owns the one note on screen: where it lives, when it draws, when it leaves,
 * and its actions.
 *
 *   One node, one slot: the slot is the shell's (`.atlas-guide-slot`, a
 *   zero-height row at the foot of the middle pane, an empty live region from
 *   the start), and the note floats up from it over the page, so it never
 *   reflows the page and no room's rebuild can touch it. On a narrow window it
 *   takes its own room instead (1.129.0), so it covers nothing; there the page
 *   moves as it comes and goes, never under a press that is down (`onPage`).
 *   On Home that room is Home's own, right under the squares, so nothing above
 *   them moves (`setGuideHomeSeat`): Home seats the one node again after each
 *   redraw, with what was typed in it and its focus. On a wide window it takes
 *   its own room too where it would lie over the ticks of a page just begun, or
 *   over what was pressed a moment ago (1.156.0, `standClear`).
 *
 *   One at a time: a note earned while another shows is dropped, never
 *   stamped, except a note earned by a note's own action, which replaces it,
 *   and an offer of a Location, which comes every time (1.129.0) and replaces
 *   what the last person left there; and `copy`, which is never queued, only
 *   re-checked when the slot empties.
 *
 *   Placing people (1.129.0): the offer and the sentence after its press are
 *   not once per browser. The offer's × leaves its one person without a
 *   Location (`core/place-offers.ts`); from a world's second offer on, a
 *   quieter press stops them there, with an Undo.
 *
 *   An action writes only the field it names, only when it is empty, inside
 *   the element's lock (`updateElementWith`), on the ids captured when the
 *   note was earned.
 *
 * Contract: a design note of 2026-10-27 (the guide, step 1, draft 2).
 */

import { dateOf, isLens } from '@onlyworlds/sdk';
import { ALL_ELEMENT_TYPES, type Element } from '../core/types';
import { loreFor } from '../core/parlor-room';
import { getState, patchSlice, subscribe } from '../core/state';
import { saveRegistry, updateWorldEntry } from '../registry/registry';
import { getActiveStore } from '../core/active-store';
import { elementHash, navigate, parseHash, timelineHash, writingHash } from '../core/router';
import { inText } from '../core/bidi';
import { missingWords, nameOrUnnamed } from '../core/type-words';
import { countedElements, strandWord } from '../core/strand-journey';
import { worldIsViewOnly } from '../core/view-only';
import { mayChange } from '../core/may-change';
import { isMoppetopiaOpen } from '../core/moppetopia';
import { isTourFlagActive } from '../tour/tour-flag';
import { hasFolderMode } from '../core/capabilities';
import { isPartialSlice } from '../core/provenance';
import { resolveCalendarLens } from '../core/calendar-lens';
import { isKeptHere, refreshElementsAfterWrite, requestPushIfLinked } from '../sync/sync-attach';
import { getTierForNarrative, getWritingLabels } from '../middle/writing-helpers';
import { keepSafeCard } from '../middle/home-keepsafe';
import { keepSafeStrand } from '../middle/keepsafe-strand';
import { anyModalOpen } from './modal-base';
import { afterPress } from './press';
import { isNarrowSidebar, onNarrowChange } from '../layout/narrow-layout';
import { linkIdsOf } from '../core/link-ids';
import { toastManager } from './toast-manager';
import { showProblem } from './problem-fixes';
import { isProposed } from '../core/review-mark';
import { webRingOne } from '../tabs/right/context-pane-graph';
import { onWebDrawerReleased, openWebOn, webDrawerHolds } from './open-web';
import { keepLensField } from '../core/web-lens';
import {
  firstPlaced, guideDots, guideElements, isFilled, lensNoteEarned, loadGuideState, markNoteSeen, namesToSay, newestOf, noteEarned, PATH_NOTES,
  placeIdOf, residentsOf, rewardEarned,
  type EarnedNote, type Gesture, type NoteId, type Reward,
} from '../core/guide';
import { pathShowing } from '../core/guide-path';
import { leaveWithout, placeMemory, rememberGiven, rememberMade, rememberOffered, setPlaceOffersOff } from '../core/place-offers';
import { pickElement } from './element-picker-modal';
import { keptOnlyHereLine } from '../core/changed-here';
import { waitsOnPin } from '../core/saves-online';
import { possessive } from '../core/possessive';
import { openStoryToWrite } from '../middle/story-caret';
import { pageAsksLocation } from '../core/short-page';

interface Showing {
  note: EarnedNote;
  worldId: string;
  /** The address it was drawn on: a later change of address is a change of room. */
  drawnHash: string;
  /** What it drew (`drawnKey`): redrawn only when that changes. */
  key?: string;
  node: HTMLElement;
  /** The reward's button on this note: the note's own rider, or Were there's, earned while it showed. */
  rider?: Reward;
  /** The button has been drawn (and `reading` stamped): later redraws keep it. */
  riderDrawn?: boolean;
  /** It is on the page (a press that was down when it was drawn has landed). */
  placed?: boolean;
  /** An offer of a Location that can stop them all: not the world's first (1.129.0). */
  mayStop?: boolean;
}

let showing: Showing | null = null;
/** Earned while a modal was open: drawn when the last modal closes, if its world is still open. */
let pending: { note: EarnedNote; worldId: string; forced: boolean; always?: boolean } | null = null;
/** An Event made by hand in this opening of the world: `copy` may speak when the slot is free. */
let copyEarnedIn: string | null = null;
/** A note's action is running: `copy` waits until it is done (and has moved, if it moves). */
let acting = false;
/** `copy` was due while a dialog was up: re-checked when the last one closes. */
let copyAfterDialog = false;
let wired = false;
let lastWorldId: string | null = null;
let lastElements: unknown = null;

const activeWorldId = (): string | null => getState().active?.worldId ?? null;
const entryOf = (worldId: string) => getState().registry.worlds.find(w => w.id === worldId);

/**
 * The states in which a note does not speak (a forced offer is the person asking). While the
 * path shows, its card is the one voice: the eight path notes are silent in every room (#964).
 */
function silent(worldId: string, noteId?: NoteId): boolean {
  const entry = entryOf(worldId);
  // The tour's sandbox and Moppetopia are worlds to look at: no note speaks in either (#840's gate, G2).
  if (!entry || entry.demo === true || isMoppetopiaOpen(worldId) || worldIsViewOnly(worldId) || isTourFlagActive()) return true;
  // The old first steps card's × (`home-cards` in tour_dismissed) silences nothing: the card is gone,
  // and with it Settings' way to undo the flag (1.115.0's gate, S4).
  return !!noteId && PATH_NOTES.includes(noteId) && pathShowing(worldId);
}

function speaksCalendar(): boolean {
  const s = getState();
  const id = s.active ? entryOf(s.active.worldId)?.active_calendar_id : null;
  return resolveCalendarLens(s.data.elements, id, { fallbackToOnly: true, world: s.active?.meta }) !== null;
}

/**
 * A gesture made by hand. Callers: the create modal (opened with no
 * contextual callback, after its callbacks settled), the editor's location
 * and start-date commits, and this file's own actions (`fromAction`).
 */
export function reportGesture(
  gesture: Gesture,
  opts: {
    fromAction?: boolean; pair?: { character: string; location: string }; was?: unknown;
    /** The room says itself who was placed where (Home's grid): only the world's first is said here too. */
    saidThere?: boolean;
  } = {},
): void {
  wire();
  const worldId = activeWorldId();
  if (!worldId) return;
  const els = getState().data.elements;
  if (gesture.kind === 'created' && els.find(e => e.id === gesture.id)?.type === 'event') copyEarnedIn = worldId;
  noteHand(gesture);
  const memory = placeMemory(worldId);
  let note = noteEarned(gesture, els, speaksCalendar(), memory);
  // A member who may not change that Character is never offered a press that would be refused.
  if (note?.id === 'place-offer' && !mayChange(entryOf(worldId), elementOf(note.character)!)) note = null;
  // Its own page asks where they are, among its lines: one place asks (1.149.0).
  if (note?.id === 'place-offer' && gesture.kind === 'created' && pageShownAsksLocation(gesture.id, worldId)) note = null;
  let always = note?.id === 'place-offer';
  // The first Character of a world hears of a Location in every world, not once per browser.
  if (note?.id === 'someone') always = guideElements(els).filter(e => e.type === 'character').length === 1;
  if (gesture.kind === 'location-set') {
    // A Location given to somebody who had none is said each time; a move, or a world whose offers were
    // stopped, says only what it always did: the world's first, once.
    always = !isFilled(opts.was) && !memory.off && !opts.saidThere;
    if (!always && !firstPlaced(els, gesture.character)) note = null;
  }
  // The reward rides only on the commit that lit `placed` or `happened` (#840's C2); Were there earns its own.
  // A field that held something before (a move, a changed year) made no new link (the code gate's C4).
  const reward = isFilled(opts.was) ? null
    : note?.id === 'placed' && firstPlaced(els, note.character!) ? earnReading(worldId, note.character!, note.location!)
    : note?.id === 'dated' ? earnReading(worldId, datedAnchor(note.event!, opts.pair), note.event!)
    : null;
  const how = { fromAction: opts.fromAction === true, forced: false, always };
  const took = note ? offer(reward ? { ...note, rider: reward } : note, worldId, how) : false;
  // Its gesture's note seen before: the reward speaks alone.
  if (reward && !took) offer({ id: 'reading', character: reward.anchor, rider: reward }, worldId, how);
  // A world this size hears of lenses once, into a free slot (#841's P5).
  if (!showing && !pending) {
    const lensNote = lensNoteEarned(gesture, els, countedElements(els, id => isKeptHere(worldId, id)), entryOf(worldId)?.lens_note_at, ch => keepLensField(worldId, ch, true) !== null);
    if (lensNote) offer(lensNote, worldId, how);
  }
  if (!showing && !pending) tryCopy();
}

/** Is this element's own page the one on screen, and does it ask about a Location itself (`core/short-page.ts`)? */
function pageShownAsksLocation(id: string, worldId: string): boolean {
  const route = parseHash(window.location.hash);
  const el = elementOf(id);
  if (route.mode !== 'element' || route.elementId !== id || !el) return false;
  const s = getState();
  return pageAsksLocation(el, s.data.elements, s.registry, entryOf(worldId), isTourFlagActive(), x => isKeptHere(worldId, x));
}

/**
 * What a hand made or gave, remembered for the next offer (1.129.0), and nothing said: `reportGesture`
 * calls it, and so does a make that speaks for itself (a link field's create, a pin's, the strand's).
 * Never in the tour's world, Moppetopia or a world only viewed.
 */
export function noteHand(gesture: Gesture): void {
  const worldId = activeWorldId();
  if (!worldId || silent(worldId)) return;
  if (gesture.kind === 'created') {
    const el = elementOf(gesture.id);
    if (el) rememberMade(worldId, el);
  } else if (gesture.kind === 'location-set') {
    const ch = elementOf(gesture.character);
    const at = ch ? placeIdOf(ch) : null;
    if (elementOf(at ?? undefined)?.type === 'location') rememberGiven(worldId, at!);
  }
}

/** Whose web a year made: the event note's pair if the Event links them, else the newest placed Character it links. */
function datedAnchor(eventId: string, pair: { character: string } | undefined): string | null {
  const ev = elementOf(eventId) as Record<string, unknown> | undefined;
  if (!ev) return null;
  const linked = linkIdsOf(ev.characters);
  if (pair && linked.includes(pair.character)) return pair.character;
  const placed = guideElements(getState().data.elements).filter(e =>
    e.type === 'character' && linked.includes(e.id) && !!elementOf(placeIdOf(e) ?? undefined));
  return newestOf(placed)?.id ?? null;
}

/** The anchor's ring as the Web draws it at depth 1, less what is only proposed: a doubt is not a link made. */
function readingRing(worldId: string, anchor: Element): string[] {
  const hidden = new Set<string>(entryOf(worldId)?.context_filters_off ?? []);
  return webRingOne(anchor, hidden).filter(id => !isProposed(elementOf(id)));
}

/**
 * Whether this gesture just gave the anchor its web (the kernel's `rewardEarned`), or null:
 * never once seen, with the notes off, or where no note speaks.
 */
function earnReading(worldId: string, anchorId: string | null, elementId: string): Reward | null {
  const anchor = elementOf(anchorId ?? undefined);
  // An anchor not placed has no button to draw (the code gate's C5): nothing is earned.
  if (!anchor || anchor.type !== 'character' || silent(worldId) || !riderHolds({ anchor: anchor.id, names: [], more: 0 })) return null;
  const s = loadGuideState();
  if (s.off || s.seen.reading) return null;
  const els = getState().data.elements;
  return rewardEarned(guideDots(els, entryOf(worldId)), anchor.id, readingRing(worldId, anchor), elementId, placeIdOf(anchor));
}

/**
 * The path card's Place (#964's G3): the same write as the offer's, into an empty
 * `location` only, on the ids the card drew, then the gesture, so #840's reward can earn.
 */
export async function placeFromCard(worldId: string, character: string, location: string): Promise<boolean> {
  wire();
  const wrote = await writePlace(worldId, character, location);
  if (wrote === 'wrote') reportGesture({ kind: 'location-set', character }, { fromAction: true });
  return wrote !== 'failed';
}

/** The path card's Were there (#964's G4): the note's write, then the reward it may have earned, spoken alone. */
export async function wereThereFromCard(worldId: string, event: string, pair: { character: string; location: string }): Promise<boolean> {
  wire();
  const wrote = await writeWereThere(worldId, event, pair);
  if (wrote === 'wrote') {
    const reward = earnReading(worldId, pair.character, event);
    if (reward) offer({ id: 'reading', character: reward.anchor, rider: reward }, worldId, { fromAction: true, forced: false });
  }
  return wrote !== 'failed';
}

/** The path card's Start a story (#964's G12): a Narrative made from it takes the world's first writing label, if it has no supertype. */
export async function labelStoryFromCard(worldId: string, narrative: string, label: string): Promise<void> {
  await writeIfEmpty(worldId, narrative, ex =>
    ex.type !== 'narrative' || isFilled((ex as { supertype?: unknown }).supertype) ? null : { supertype: label } as Partial<Element>);
}

/** Stamp the path's notes seen once its card has said them all (the path's Done, #964's N2). */
export function stampPathNotesSeen(): void {
  for (const id of PATH_NOTES) markNoteSeen(id);
}

const writePlace = (worldId: string, character: string, location: string) =>
  writeIfEmpty(worldId, character, ex =>
    isFilled((ex as { location?: unknown }).location) ? null : { location } as Partial<Element>);

/** Were there: the pair joins the Event's own lists, read as ids whatever shape another tool wrote, written back as ids. */
const writeWereThere = (worldId: string, event: string, pair: { character: string; location: string }) =>
  writeIfEmpty(worldId, event, ex => {
    const r = ex as Record<string, unknown>;
    const chars = linkIdsOf(r.characters);
    const locs = linkIdsOf(r.locations);
    if (chars.includes(pair.character) && locs.includes(pair.location)) return null;
    return {
      characters: chars.includes(pair.character) ? chars : [...chars, pair.character],
      locations: locs.includes(pair.location) ? locs : [...locs, pair.location],
    } as Partial<Element>;
  });

/** Whether the note drew, or waits for a dialog to close. */
function offer(note: EarnedNote, worldId: string, how: { fromAction: boolean; forced: boolean; always?: boolean }): boolean {
  // A note on a page the person has left goes first, as `clear()` removes it: its
  // hashchange has not run yet (a create that navigated), and it must not block this one.
  if (showing && showing.drawnHash !== window.location.hash) { const old = showing.node; showing = null; onPage(old, null); }
  if (!how.forced) {
    if (silent(worldId, note.id)) return false;
    const s = loadGuideState();
    if (s.off || (!how.always && s.seen[note.id])) return false;
    // One at a time: dropped, never stamped, so a later gesture can earn it. An offer of a Location comes
    // every time, over all but the copy's note (said once, ever) and a year being typed.
    const gives = !showing || how.fromAction
      || (note.id === 'place-offer' && showing.note.id !== 'copy' && !showing.node.querySelector<HTMLInputElement>('.atlas-guide-note-year-input')?.value);
    if (!gives) return false;
  }
  if (anyModalOpen()) {
    pending = { note, worldId, forced: how.forced, always: how.always };
    return true;
  }
  draw(note, worldId, how.forced);
  return true;
}

/** The keep-safe card asks for the same copy: while it would show, `copy` stays quiet (the two never offer at once). */
function keepSafeShowing(worldId: string): boolean {
  const els = getState().data.elements;
  return !!keepSafeCard({ entry: entryOf(worldId), elements: guideElements(els), loading: !!getState().data.loading, now: Date.now(), strand: keepSafeStrand(worldId), waitsOnPin: waitsOnPin(entryOf(worldId), getState().registry) });
}

/**
 * `copy` speaks only into a free slot, never while a note's action runs (an
 * action that empties the slot and then moves would draw it, stamp it seen,
 * and take it away again unseen), and never under a dialog.
 */
function tryCopy(): void {
  // Nor under the Web's drawer, from the press that opens it until it closes (#840's C1).
  if (showing || pending || acting || webDrawerHolds()) return;
  const worldId = activeWorldId();
  if (!worldId || copyEarnedIn !== worldId || silent(worldId, 'copy')) return;
  const s = loadGuideState();
  if (s.off || s.seen.copy) return;
  if (keepSafeShowing(worldId) || guideDots(getState().data.elements, entryOf(worldId)).copy) return;
  if (anyModalOpen()) { copyAfterDialog = true; return; }
  draw({ id: 'copy' }, worldId, false);
}

function slot(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.atlas-guide-slot');
}

/** Home's own room for the note, on a narrow window: directly under its squares. Null when Home is not on screen. */
let homeSeat: HTMLElement | null = null;

/** Where the note stands now: Home's seat on a narrow window, else the shell's slot. */
const seat = (): HTMLElement | null => (homeSeat?.isConnected && isNarrowSidebar() ? homeSeat : slot());

/** The note that stands, moved to where it belongs now; `focus` is what in it had the focus before Home redrew. */
function reseat(focus: HTMLElement | null = null): void {
  const node = showing?.placed ? showing.node : null;
  const host = seat();
  if (!node || !host || node.parentElement === host) return;
  const had = focus ?? (node.contains(document.activeElement) ? document.activeElement as HTMLElement : null);
  host.appendChild(node);
  standClear(node);
  if (had && node.contains(had)) had.focus({ preventScroll: true });
}

/**
 * Home's "<name> isn't connected to anything yet." is left away while an offer of a Location stands for the
 * same person, and comes back when the offer goes and they are still unconnected (Home draws it, or not).
 */
function hushLoose(): void {
  const offered = showing?.placed && showing.note.id === 'place-offer' ? showing.note.character : null;
  for (const el of document.querySelectorAll<HTMLElement>('[data-role="grow-loose"]')) {
    el.hidden = !!offered && el.getAttribute('data-loose-id') === offered;
  }
}

/** What in the note has the focus: Home asks before a redraw empties it, and hands it back with the seat. */
export function guideNoteFocus(): HTMLElement | null {
  const a = document.activeElement;
  return a instanceof HTMLElement && showing?.node.contains(a) ? a : null;
}

/** Home drew: its seat for the note (null: it has none, or Home went). */
export function setGuideHomeSeat(el: HTMLElement | null, focus: HTMLElement | null = null): void {
  homeSeat = el;
  reseat(focus);
  hushLoose();
}

/** The last press on the page itself: where, on which page, and when. */
let lastPress: { x: number; y: number; at: number; hash: string } | null = null;
if (typeof document !== 'undefined') document.addEventListener('pointerdown', e => {
  lastPress = e.target instanceof globalThis.Element && e.target.closest('.atlas-middle-content')
    ? { x: e.clientX, y: e.clientY, at: performance.now(), hash: window.location.hash } : null;
}, true);
/** How long a press is one of a moment ago, and the room around it that is still what was pressed. */
const JUST_PRESSED_MS = 4000;
const PRESS_ROOM_PX = 22;

/**
 * A note that floats at the page's foot never comes up over what was pressed a moment ago: it takes its own room
 * there instead, as it always does beside the ticks of a page just begun (atlas.css). The page is then shorter by
 * the note, and moves only as far as it takes to keep what was pressed in sight.
 */
function standClear(node: HTMLElement): void {
  const host = node.parentElement;
  if (host !== slot() || !host || isNarrowSidebar()) return;
  const press = lastPress && performance.now() - lastPress.at < JUST_PRESSED_MS && lastPress.hash === window.location.hash ? lastPress : null;
  host.classList.remove('takes-room');
  if (!press) return;
  const r = node.getBoundingClientRect();
  host.classList.toggle('takes-room', press.x >= r.left && press.x <= r.right && press.y >= r.top - PRESS_ROOM_PX && press.y <= r.bottom + PRESS_ROOM_PX);
  const page = host.parentElement?.querySelector<HTMLElement>('.atlas-middle-content');
  const under = page ? press.y + PRESS_ROOM_PX - page.getBoundingClientRect().bottom : 0;
  if (!page || under <= 0) return;
  // The room itself scrolls, not the pane that holds it.
  for (const el of page.querySelectorAll<HTMLElement>(':scope > *, :scope > * > *')) {
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) { el.scrollTop += under; return; }
  }
}

/** Put `next` where `old` stood, or take `old` away; once a press in flight has landed, since the page may move. */
function onPage(old: HTMLElement | null, next: HTMLElement | null): void {
  afterPress(() => {
    old?.remove();
    // Left again, or replaced, while the press was down: nothing to put there.
    if (next && showing?.node === next) { seat()?.appendChild(next); showing.placed = true; standClear(next); }
    hushLoose();
  });
}

function draw(note: EarnedNote, worldId: string, forced: boolean): void {
  if (!slot()) return;
  const old = showing?.node ?? null;
  const node = document.createElement('div');
  node.className = 'atlas-guide-note';
  node.setAttribute('data-role', 'guide-note');
  node.setAttribute('data-note', note.id);
  showing = { note, worldId, drawnHash: window.location.hash, node, ...(note.rider ? { rider: note.rider } : {}) };
  // The lens note is stamped per world, on its registry entry; the others per browser.
  if (!forced && note.id === 'lens') stampLensNote(worldId);
  else if (!forced) markNoteSeen(note.id);
  if (note.id === 'place-offer') {
    showing.mayStop = placeMemory(worldId).offered === true;
    rememberOffered(worldId);
  }
  fill();
  onPage(old, node);
}

function stampLensNote(worldId: string): void {
  const reg = getState().registry;
  if (!reg.worlds.some(w => w.id === worldId)) return;
  const next = updateWorldEntry(reg, worldId, { lens_note_at: new Date().toISOString() });
  saveRegistry(next);
  patchSlice('registry', next);
}

/** Leave: the slot empties, then `copy` may speak. */
function leave(): void {
  if (!showing) return;
  const old = showing.node;
  showing = null;
  onPage(old, null);
  tryCopy();
}

/** Leave without letting `copy` take the freed slot (the world closed, the switch went off). */
function clear(): void {
  pending = null;
  const old = showing?.node;
  showing = null;
  if (old) onPage(old, null);
}

const elementOf = (id: string | undefined): Element | undefined =>
  id ? getState().data.elements.find(e => e.id === id) : undefined;

/**
 * The person's own name, or its unnamed form ("the unnamed character", a Narrative "the unnamed story" as
 * the home says it); an id that names nothing says it is missing. `start` at a line's start or a button's whole label.
 */
function nameOf(id: string | undefined, type: string, start = false): string {
  const el = elementOf(id);
  const word = strandWord(type);
  return el ? inText(nameOrUnnamed(el, { start, word })) : missingWords(type, { start, word });
}

/** Whether what the note is about still holds; it leaves when not. */
function stillHolds(n: EarnedNote): boolean {
  const ch = elementOf(n.character);
  switch (n.id) {
    case 'someone': return !!ch;
    case 'place-offer': return !!ch && !!elementOf(n.location) && !isFilled((ch as { location?: unknown }).location);
    case 'placed':
    case 'listed': return !!ch && !!elementOf(n.location) && placeIdOf(ch) === n.location;
    case 'place-stopped': return placeMemory(showing?.worldId ?? '').off === true;
    case 'event': return !!elementOf(n.event);
    case 'dated': { const ev = elementOf(n.event); return !!ev && dateOf(ev) !== null; }
    case 'story':
    case 'chapter': return !!elementOf(n.narrative);
    // The reward alone (#840): its anchor still placed, and its web still two or more.
    case 'reading': return riderHolds(n.rider) && readingRing(showing?.worldId ?? '', ch!).filter(id => id !== ch!.id).length >= 2;
    // Its button goes with its Character; the line stands until the world holds a lens.
    case 'lens': return !getState().data.elements.some(e => isLens(e));
    case 'copy': {
      const worldId = activeWorldId();
      return !!worldId && !guideDots(getState().data.elements, entryOf(worldId)).copy && !keepSafeShowing(worldId);
    }
  }
}

/** The reward's button stands while its anchor is there and placed somewhere that is (G17a). */
function riderHolds(r: Reward | undefined): boolean {
  const ch = elementOf(r?.anchor);
  return !!ch && !!elementOf(placeIdOf(ch) ?? undefined);
}

/** An element's name as text, for a line that names elements of any type. */
function anyName(id: string): string {
  return nameOf(id, elementOf(id)?.type ?? 'element');
}

/** "Hollow Mill lists Ada, Bram and Cole.", as its page does now; past four names, "and 3 more". */
function listsLine(n: EarnedNote): string {
  const at = residentsOf(getState().data.elements, n.location!).map(e => e.id);
  const { say, more } = namesToSay(at, n.character!);
  const names = say.map(id => nameOf(id, 'character'));
  const last = more > 0 ? `${more} more` : names.pop()!;
  return `${nameOf(n.location, 'location', true)} lists ${names.length ? `${names.join(', ')} and ` : ''}${last}.`;
}

/** What a note draws from the store: its names, and the Event fields its actions read. */
function drawnKey(n: EarnedNote): string {
  const ev = elementOf(n.event) as Record<string, unknown> | undefined;
  const r = showing?.note === n ? showing.rider : n.rider;
  const anchor = elementOf(r?.anchor);
  return JSON.stringify([
    r ? [nameOf(r.anchor, 'character'), !!anchor, anchor ? placeIdOf(anchor) : null, riderHolds(r), r.names.map(anyName)] : null,
    nameOf(n.character, 'character'), nameOf(n.location, 'location'), nameOf(n.event, 'event'), nameOf(n.narrative, 'narrative'),
    n.pair ? [nameOf(n.pair.character, 'character'), nameOf(n.pair.location, 'location')] : null,
    ev ? [linkIdsOf(ev.characters), linkIdsOf(ev.locations), ev.start_date ?? null] : null,
    n.id === 'listed' ? listsLine(n) : '',
    n.id === 'copy' ? getState().active?.meta.name ?? '' : '',
  ]);
}

/** (Re)write the note's words and actions from the store, so a rename reads at once. */
function fill(): void {
  if (!showing) return;
  const { note, node } = showing;
  showing.key = drawnKey(note);
  // A year being typed survives the redraw, and its focus with it.
  const oldYear = node.querySelector<HTMLInputElement>('.atlas-guide-note-year-input');
  const keptYear = oldYear?.value ?? '';
  const hadFocus = node.contains(document.activeElement);
  const hadPress = hadFocus ? document.activeElement!.getAttribute('data-note-action') : null;
  const hadClose = hadFocus && document.activeElement!.hasAttribute('data-note-close');
  node.textContent = '';
  const line = document.createElement('span');
  line.className = 'atlas-guide-note-line';
  const actions = document.createElement('span');
  actions.className = 'atlas-guide-note-actions';
  const act = (verb: string, label: string, run: () => void | Promise<void>, quiet = false): void => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = quiet ? 'atlas-guide-note-act is-quiet' : 'atlas-guide-note-act';
    b.setAttribute('data-note-action', verb);
    b.textContent = label;
    // The second press of a double press lands on what took the first one's place (Open, under Place): never meant.
    b.addEventListener('click', e => { if (e.detail < 2) void runAction(run); });
    actions.appendChild(b);
  };
  const ch = nameOf(note.character, 'character');
  const loc = nameOf(note.location, 'location');
  // The same names where they begin a line.
  const chStart = nameOf(note.character, 'character', true);
  const worldId = showing.worldId;

  switch (note.id) {
    case 'someone':
      line.textContent = `${chStart} is someone.`;
      act('add-place', 'Add a Location', async () => {
        leave();
        const { ElementCreateModal } = await import('./element-create-modal');
        new ElementCreateModal(toastManager, { initialType: 'location', suppressNavigate: true }).open();
      });
      break;
    case 'place-offer':
      line.textContent = `${chStart} has no Location yet.`;
      act('place', `Place ${ch} at ${loc}`, () => placeAt(note, worldId, note.location!));
      // Somebody just made may belong elsewhere; a Location just made is what the line is about.
      if (note.elsewhere) act('another-place', 'Another Location', () => pickAnother(note, worldId));
      if (showing.mayStop) {
        act('stop-offers', 'Stop offering Locations in this world', () => {
          setPlaceOffersOff(worldId, true);
          offer({ ...note, id: 'place-stopped' }, worldId, { fromAction: true, forced: false, always: true });
        }, true);
      }
      break;
    case 'place-stopped':
      line.textContent = "Atlas won't offer Locations in this world.";
      act('undo-stop', 'Undo', () => {
        setPlaceOffersOff(worldId, false);
        const back: EarnedNote = { ...note, id: 'place-offer' };
        // The offer it stopped comes back, while it still holds.
        if (stillHolds(back)) offer(back, worldId, { fromAction: true, forced: false, always: true });
        else leave();
      });
      break;
    case 'placed':
    case 'listed':
      line.textContent = note.id === 'listed' ? listsLine(note) : `${chStart} is at ${loc}, and ${loc} lists ${ch}.`;
      // On the Location's own page there is nothing to open.
      if (window.location.hash !== elementHash(worldId, note.location!)) {
        act('open-place', `Open ${loc}`, () => { leave(); navigate(elementHash(worldId, note.location!)); });
      }
      break;
    case 'event': {
      line.textContent = 'An Event is something that happened.';
      const ev = elementOf(note.event) as Record<string, unknown> | undefined;
      const pair = note.pair;
      const names = (f: string): string[] => (Array.isArray(ev?.[f]) ? (ev![f] as unknown[]).filter((v): v is string => typeof v === 'string') : []);
      if (pair && ev && !names('characters').includes(pair.character) && !names('locations').includes(pair.location)) {
        const pc = nameOf(pair.character, 'character', true);
        const pl = nameOf(pair.location, 'location');
        act('were-there', `${pc} and ${pl} were there`, async () => {
          const wrote = await writeWereThere(worldId, note.event!, pair);
          // Were there can be what gave the pair's Character its web (#840's C2): the button joins this note.
          if (wrote === 'wrote' && showing?.note === note) {
            const reward = earnReading(worldId, pair.character, note.event!);
            if (reward) showing.rider = reward;
          }
          // Not a leave: the note keeps its year (fill carries it), and redraws without this action.
          fill();
        });
      }
      if (note.askYear && ev && !isFilled(ev.start_date)) addYear(actions, note, worldId);
      break;
    }
    case 'dated': {
      const ev = elementOf(note.event);
      line.textContent = `${nameOf(note.event, 'event', true)} is on the chart at year ${ev ? dateOf(ev) : ''}.`;
      act('open-chart', 'Open the chart', () => { leave(); navigate(timelineHash(worldId, note.event)); });
      break;
    }
    case 'story': {
      const labels = getWritingLabels(worldId);
      line.textContent = 'A Narrative is a story that is told.';
      act('write', `Write it as a ${labels.l1.toLowerCase()}`, async () => {
        const id = note.narrative!;
        const made = await writeIfEmpty(worldId, id, ex => (isFilled((ex as { supertype?: unknown }).supertype) ? null : { supertype: labels.l1 } as Partial<Element>));
        // A write that failed has said so (showProblem): no move to a room that cannot hold it. Nor
        // into a world that left the screen.
        if (made === 'failed' || made === 'away') { if (showing?.note === note) leave(); return; }
        const el = elementOf(id);
        // Nothing written yet: to the white page, and nothing is said of chapters.
        if (el && !String((el as { story?: unknown }).story ?? '').trim()) {
          if (showing?.note === note) leave();
          openStoryToWrite(worldId, id);
          return;
        }
        navigate(writingHash(worldId, id));
        if (el && getTierForNarrative(el, worldId) === 'l1') {
          offer({ id: 'chapter', narrative: id }, worldId, { fromAction: true, forced: false });
          if (showing?.note.id === 'chapter') return;
        }
        if (showing?.note === note) leave();
      });
      break;
    }
    case 'chapter': {
      const labels = getWritingLabels(worldId);
      const chapter = labels.l2.toLowerCase();
      line.textContent = `${nameOf(note.narrative, 'narrative', true)} is open for writing, and a ${chapter} goes inside it.`;
      act('add-chapter', `Add a ${chapter}`, async () => {
        const el = elementOf(note.narrative);
        leave();
        if (!el) return;
        const { openWritingChildCreate } = await import('../middle/element-detail-header');
        openWritingChildCreate(el, 'l2', worldId);
      });
      break;
    }
    case 'copy': {
      const entry = entryOf(worldId);
      line.textContent = keptOnlyHereLine(getState().active?.meta.name || 'This world', waitsOnPin(entry, getState().registry));
      act('download', 'Download', async () => {
        leave();
        const now = entryOf(worldId);
        if (!now) return;
        const { downloadWorldFromClick } = await import('./download-world');
        void downloadWorldFromClick(now, toastManager);
      });
      if (hasFolderMode()) {
        act('move', 'Move to a folder', async () => {
          leave();
          const now = entryOf(worldId);
          if (!now) return;
          const { MoveBrowserWorldModal } = await import('./move-browser-world-modal');
          new MoveBrowserWorldModal(now, toastManager).open();
        });
      }
      if (entry && entry.state !== 'api-linked' && !entry.copy_of && !isPartialSlice(getState().active?.meta)) {
        act('online', 'Make online', async () => {
          leave();
          const { MakeOnlineModal } = await import('./make-online-modal');
          new MakeOnlineModal(toastManager).open();
        });
      }
      break;
    }
    case 'reading': {
      const r = note.rider!;
      // "Ada, Hollow Keep and The Fall are linked now.", "and N more" past two.
      const all = [chStart, ...r.names.map(anyName)];
      const last = r.more > 0 ? `${r.more} more` : all.pop()!;
      line.textContent = `${all.join(', ')} and ${last} are linked now.`;
      break;
    }
    case 'lens':
      line.textContent = 'A world this size reads well through a lens. Open someone\'s web and keep a lens on them.';
      if (elementOf(note.character)) {
        act('open-web', `Open ${ch}'s web`, () => { leave(); openWebOn(worldId, note.character!); });
      }
      break;
  }

  // The reward (#840's C2): See <name>'s world, the note's second button, drawn only while the
  // note carries it. Its first drawing stamps `reading`; a later redraw keeps it.
  // A button that stopped holding is gone for good: a later write that puts it back is no gesture (C6).
  if (showing.rider && note.id !== 'reading' && !riderHolds(showing.rider)) showing.rider = undefined;
  const rider = showing.rider;
  if (rider && riderHolds(rider) && (note.id === 'reading' || showing.riderDrawn || !loadGuideState().seen.reading)) {
    if (!showing.riderDrawn) {
      showing.riderDrawn = true;
      markNoteSeen('reading');
    }
    act('see-world', `See ${possessive(nameOf(rider.anchor, 'character'))} world`, () => {
      leave();
      openWebOn(worldId, rider.anchor);
    });
  }

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'atlas-icon-btn-sm atlas-guide-note-close';
  close.setAttribute('data-note-close', '');
  const closes = note.id === 'place-offer' ? `Leave ${ch} without a Location` : 'Close this note';
  close.setAttribute('aria-label', closes);
  close.title = closes;
  close.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">close</span>';
  close.addEventListener('click', () => {
    if (note.id === 'place-offer') leaveWithout(worldId, note.character!);
    leave();
  });

  node.append(line);
  if (actions.childElementCount) node.append(actions);
  node.append(close);
  const newYear = node.querySelector<HTMLInputElement>('.atlas-guide-note-year-input');
  if (newYear) {
    newYear.value = keptYear;
  }
  if (hadFocus) {
    // The same press again; one that is gone hands on to the year, else to the line itself, never to the ×
    // (on an offer it leaves the person without a Location for good).
    const same = hadClose ? close : hadPress ? node.querySelector<HTMLElement>(`[data-note-action="${hadPress}"]`) : null;
    if (!same && !newYear) node.tabIndex = -1;
    (same ?? newYear ?? node).focus({ preventScroll: true });
  }
}

/** The offer's press: the one empty field, then what it made of the two. */
async function placeAt(note: EarnedNote, worldId: string, location: string): Promise<void> {
  const held = guideNoteFocus() !== null;
  const wrote = await writePlace(worldId, note.character!, location);
  if (wrote === 'failed') return; // said by the write itself; the offer stays, for a second try
  if (wrote === 'wrote') reportGesture({ kind: 'location-set', character: note.character! }, { fromAction: true });
  if (showing?.note === note) leave();
  // Pressed by the keyboard: the line that took this one's place has the focus, not the top of the page.
  if (held) setTimeout(() => {
    if (!showing?.placed || document.activeElement !== document.body) return;
    showing.node.tabIndex = -1;
    showing.node.focus({ preventScroll: true });
  }, 0);
}

/**
 * Another Location: the picker the page's own field opens, with a new one possible in it; with no other
 * in the world, the create dialog at once, as the field does. The offer stays until one is chosen.
 */
async function pickAnother(note: EarnedNote, worldId: string): Promise<void> {
  const ch = elementOf(note.character);
  if (!ch) return;
  const title = `Pick a Location for ${nameOrUnnamed(ch)}`;
  const makeNew = (name: string): void => {
    void import('./element-create-modal').then(({ ElementCreateModal, isCreatableType }) => new ElementCreateModal(toastManager, {
      initialType: 'location',
      initialName: name,
      excludeTypes: ALL_ELEMENT_TYPES.filter(t => t !== 'location' && isCreatableType(t)),
      suppressNavigate: true,
      title: `New Location for ${nameOrUnnamed(ch)}`,
      // The link it writes is the gesture, never the create.
      reportsOwnGesture: true,
      afterCreate: id => { void runAction(() => placeAt(note, worldId, id)); },
    }).open());
  };
  const others = loreFor(ch).some(e => e.type === 'location' && e.id !== note.location);
  if (!others) { makeNew(''); return; }
  const picked = await pickElement({
    restrictToType: 'location', source: ch, excludeIds: [note.location!], title,
    create: { label: 'New Location', run: makeNew },
  });
  if (picked) await placeAt(note, worldId, picked.id);
}

/**
 * Every action runs here: `copy` waits while it runs, and speaks only once it
 * is done: into the room it moved to, or after the dialog it opened closes.
 */
async function runAction(run: () => void | Promise<void>): Promise<void> {
  acting = true;
  try {
    await run();
  } finally {
    acting = false;
  }
  tryCopy();
}

const YEAR = /^-?\d+$/;

/** Year [ ] Set year: a whole number only, written only when the Event has none. */
function addYear(actions: HTMLElement, note: EarnedNote, worldId: string): void {
  const wrap = document.createElement('span');
  wrap.className = 'atlas-guide-note-year';
  const label = document.createElement('label');
  label.textContent = 'Year';
  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = 'numeric';
  input.className = 'atlas-input atlas-guide-note-year-input';
  input.placeholder = 'e.g. 120';
  input.setAttribute('aria-label', 'Year');
  label.appendChild(input);
  const set = document.createElement('button');
  set.type = 'button';
  set.className = 'atlas-guide-note-act';
  set.setAttribute('data-note-action', 'set-year');
  set.textContent = 'Set year';
  const err = document.createElement('span');
  err.className = 'atlas-guide-note-error';
  err.hidden = true;
  const run = async (): Promise<void> => {
    const text = input.value.trim();
    const year = YEAR.test(text) ? Number(text) : NaN;
    if (!Number.isSafeInteger(year)) {
      err.textContent = 'A year is a whole number, like 120 or -40.';
      err.hidden = false;
      return;
    }
    const wrote = await writeIfEmpty(worldId, note.event!, ex =>
      isFilled((ex as { start_date?: unknown }).start_date) ? null : { start_date: year } as Partial<Element>);
    if (wrote === 'wrote') reportGesture({ kind: 'date-set', event: note.event! }, { fromAction: true, pair: note.pair });
    if (showing?.note === note) leave();
  };
  set.addEventListener('click', () => { void runAction(run); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); void runAction(run); } });
  wrap.append(label, set, err);
  actions.appendChild(wrap);
}

/**
 * The one write path for every action: the check runs on the element as it
 * is on disk, inside its lock, and returns null to write nothing. A failure
 * is said (showProblem) and answered 'failed', so no action moves on from it.
 */
async function writeIfEmpty(worldId: string, id: string, mutate: (existing: Element) => Partial<Element> | null): Promise<'wrote' | 'nothing' | 'failed' | 'away'> {
  const store = getActiveStore();
  // The world the caller drew in (a note's, the card's), and only while it is still the open one.
  if (!store || activeWorldId() !== worldId) return 'nothing';
  let wrote = false;
  try {
    await store.updateElementWith(id, ex => {
      const patch = mutate(ex);
      wrote = patch !== null;
      return patch;
    });
  } catch (err) {
    showProblem(err, { doing: 'saving the change', toasts: toastManager });
    return 'failed';
  }
  if (!wrote) return 'nothing';
  // 'away': it landed, but its world left the screen meanwhile, so no gesture, move or note follows.
  if (!(await refreshElementsAfterWrite(store))) return 'away';
  requestPushIfLinked();
  return 'wrote';
}

/** Listeners, once: the world, the elements, the address, the modals, the switch. */
function wire(): void {
  if (wired) return;
  wired = true;
  lastWorldId = activeWorldId();
  lastElements = getState().data.elements;
  subscribe(() => {
    const worldId = activeWorldId();
    if (worldId !== lastWorldId) {
      lastWorldId = worldId;
      copyEarnedIn = null;
      clear();
      return;
    }
    if (showing && (worldIsViewOnly(worldId) || isTourFlagActive())) { clear(); return; }
    // The path started (a delete brought its block back): a path note showing gives way to the card (#964's G9).
    if (showing && PATH_NOTES.includes(showing.note.id) && pathShowing(showing.worldId)) { clear(); return; }
    const els = getState().data.elements;
    if (els !== lastElements) {
      lastElements = els;
      if (showing) {
        if (!stillHolds(showing.note)) leave();
        // The words follow a rename, and only a change of what the note draws redraws it: a sync
        // round that changed nothing never rebuilds its buttons under a press (conv. 146). A year
        // being typed and its focus survive a redraw (fill carries them).
        else if (drawnKey(showing.note) !== showing.key) {
          const it = showing;
          afterPress(() => { if (showing === it) fill(); });
        }
      }
    }
  });
  window.addEventListener('hashchange', () => {
    if (showing && window.location.hash !== showing.drawnHash) leave();
  });
  document.addEventListener('atlas:modal-closed', () => {
    if (anyModalOpen()) return;
    const p = pending;
    pending = null;
    // A note that waited for the dialog speaks only into a free slot (a mark's own offer still replaces).
    if (p && activeWorldId() === p.worldId) offer(p.note, p.worldId, { fromAction: false, forced: p.forced, always: p.always });
    if (copyAfterDialog) { copyAfterDialog = false; tryCopy(); }
  });
  document.addEventListener('atlas:guide-changed', () => {
    if (loadGuideState().off && showing) clear();
  });
  // The window crossed the phone's width: the note goes to where it stands there.
  onNarrowChange(() => reseat());
  // The Web's drawer closed (or never opened): `copy`, held from the press, may speak now.
  onWebDrawerReleased(() => tryCopy());
}

/** Test seam: forget everything this module holds. */
export function resetGuideNoteForTests(): void {
  clear();
  copyEarnedIn = null;
}
