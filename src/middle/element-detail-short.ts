/**
 * An element's page that has just begun, drawn (Atlas 1.149.0): what one opening of the page remembers, its
 * Description as a box that stands open, the lines that say how it belongs, each a tick that writes at once,
 * and Show all fields at the foot. The rules are `core/short-page.ts`; `element-detail.ts` places the parts.
 *
 *   The box has no Save: a pause in the typing writes, and so does leaving it, one field, only when the text
 *   changed, and "Saved", with where, stands by its label. A save at a pause leaves the box as it is under the hand, writes no
 *   emptied box, and asks for no push: leaving the box does, or putting the page away, or leaving the world.
 *   What is typed (a draft) lives in memory by world and element until it is written, and is always
 *   shown: a page whose draft waits opens with the box on it, short or whole. Escape gives back what the
 *   world holds, so never less than "Saved" was said of. Somebody else's text is never written over by itself:
 *   a refused save shows their text under the box, and only a press writes after that. A draft no save can reach
 *   any more is said, to be copied.
 *
 *   The ticks and the box may be pressed while the page waits to redraw (`LIVE`): each reads the world as it
 *   is at the press, never the element it was drawn with.
 */

import type { Element } from '../core/types';
import { getState } from '../core/state';
import { getActiveStore } from '../core/active-store';
import { savedWords } from '../core/saved-words';
import { markEscapeOwned } from '../core/escape-mark';
import { elementHash, navigate } from '../core/router';
import { pressOncePerKey } from '../core/dom-utils';
import { mayChange } from '../core/may-change';
import { entryIsViewOnly } from '../core/view-only';
import { onLeaveWorld } from '../core/leave-flush';
import { sameStored } from '../core/strand-journey';
import { nameAlone, nameIn, replacesWords } from '../core/strand-ties';
import { shownWhole, takeWholeOnce,
  belongAsk, belongKey, belongLines, belongNames, belongSentence, belongTitle, belongView, belongWords, ELSEWHERE, hasLittle, saidByTitle, whereLines, whereQuestion, type BelongLine,
} from '../core/short-page';
import { linkIdOf } from '../core/guide';
import { WANT_FIELD } from '../core/want-line';
import { writtenOf, type WrittenOf } from '../core/written-of';
import { fieldHint } from '../editor/field-hint';
import { isKeptHere } from '../sync/sync-attach';
import { afterPress } from '../ui/press';
import { sayQuietly } from '../ui/say-quietly';
import { editStrandElement, refreshSaid } from '../ui/strand-write';
import { listChanged, pressTie } from '../ui/strand-three-write';
import { toastManager } from '../ui/toast-manager';
import { forgetSentForTests } from '../ui/want-write';
import { isFieldFilled } from './filled-fields';
import { promiseRow } from './home-three-acts';
import { wayGroup, wayRow } from './home-three-card';
import { buildTie, openTie, type TieVisit } from './element-detail-tie';
// view-only-ok: a page opens short only where this person may write (`mayOpenShort`), and each write asks again in storeFor.

/** On what may be pressed while the page's redraw waits. */
export const LIVE = 'data-live-press';
const KEY = 'data-strand-key';
const CONFIRM = 'belong:confirm';
const SHOW_ALL = 'belong:show-all';
export const HIDE_AGAIN = 'belong:hide-empty';


/** What is typed in a box and not written yet; `base`: the stored value it was typed over; `name`: who it is about. */
interface BoxDraft {
  text: string;
  base: unknown;
  name: string;
  /** Another hand's value a save met: nothing is written until the person presses. */
  theirs?: { value: unknown };
  /** That it can't be saved any more was said once, away from its page. */
  told?: boolean;
  /** A write of it failed, and that was said: a pause does not try again, leaving the box does. */
  failed?: boolean;
  /** Nothing is typed in it: the text it was typed over stands there again, and the store is asked whether it holds that. */
  back?: boolean;
}
const drafts = new Map<string, BoxDraft>();
/** One save of a box at a time, each against what the one before it left. */
const saves = new Map<string, Promise<void>>();
const draftKey = (worldId: string, id: string): string => `${worldId}|${id}`;

/** How long after the last letter a text is written while its box is not left. */
export const PAUSE_MS = 1500;
/** The wait of each box typed in. It outlives its page: what it finds when it ends decides. */
const waits = new Map<string, ReturnType<typeof setTimeout>>();
/**
 * What a pause wrote in a box nobody has left since. The list read back, and the push, are still to come: a page
 * drawn from the very element the list held then (`was`) shows this instead. One read back since is newer, whatever
 * it says, and so is another hand's text a save met (null): only the push is due then.
 */
const owed = new Map<string, { value: unknown; was: Element | null | undefined }>();

/** The box on the page now, by its element: what a save tells when it ends. */
interface BoxView {
  text: HTMLTextAreaElement;
  /** What the world held when the box last showed it. */
  base: unknown;
  visit: PageVisit;
  /** What stands under the box, and the word by its label, drawn again. */
  paint: () => void;
}
const views = new Map<string, BoxView>();
const viewOf = (key: string): BoxView | undefined => { const v = views.get(key); return v?.text.isConnected ? v : undefined; };

/** Every text typed and not written, written now, and the saves under way waited for: each as if its box were left. */
async function flushBoxes(): Promise<void> {
  for (const key of new Set([...drafts.keys(), ...owed.keys(), ...saves.keys()])) { const at = key.indexOf('|'); void saveBox(key.slice(0, at), key.slice(at + 1)); }
  await Promise.all([...saves.values()]);
}
/** A phone puts a page away, or a tab is closed, with the focus still in the box: what is typed is written then. */
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') void flushBoxes();
});
// Before a world is left or the page reloads. For good, not per page: a save may still be under way once its page is gone.
onLeaveWorld(flushBoxes);

/** One opening of an element's page: read once, and kept until another element is opened. */
export interface PageVisit {
  worldId: string;
  id: string;
  little: boolean;
  /** On a whole page whose empty fields are away by themselves (`core/short-page.ts` `emptyAway`): they were asked for in this opening. */
  empties: boolean;
  /** Fields the page's title says: a short page leaves them to Show all fields, filled as they are. */
  titled: ReadonlySet<string>;
  /** Null until Show all fields is pressed in this opening; then the fields that stood above the press, which stay there. */
  lead: ReadonlySet<string> | null;
  /** Description was empty as the page opened, or a draft of it waits: it stands as a box until the page is left. */
  box: boolean;
  /** The box stood on this page while it was whole, for a draft: it stays, though the draft is written. */
  boxOnWhole: boolean;
  /** A save of the box landed, and the box holds what it wrote. */
  saved: boolean;
  /** One has landed in this opening: from then on a box given back its text is called saved again, once the store says it holds it. */
  kept: boolean;
  /** That one landed was said aloud in this opening: at a pause it is said once, then only as the box is left. */
  heard: boolean;
  /** What this page's own box and ticks last wrote on the element, by field, with what stood there before: its redraw may wait for a press. */
  wrote: Map<string, readonly unknown[]>;
  /** Null until the world is read. */
  lines: BelongLine[] | null;
  /** Who has written of this one before, read as the page opens; null until the world is read. */
  written: WrittenOf[] | null;
  /** "and 4 more" was pressed. */
  writtenAll: boolean;
  /** The line that says who this Character is to another, read with them; null where it has nobody to offer. */
  tie: TieVisit | null;
  /** Fields of this element a tick filled: the tick says them, so no row comes for them under the hand. */
  ticked: Set<string>;
  /** Ticks pressed and not landed yet. */
  pending: Map<string, boolean>;
  /** "Somewhere else" was pressed in this opening. */
  elsewhere: boolean;
  /** It was pressed, and what stood there is not taken away yet: that press's own number. 0: nothing waits. */
  leaving: number;
  /** Ticks pressed in this opening: each stays to be taken away again. */
  pressed: Set<string>;
  /** The last of them, by its key on the page. */
  lastTick: string | null;
  /** "Who is here?" stands on this page: whoever its row shows is offered no tick for the same. */
  who: boolean;
  /** A Location that would take another's place, said and waiting for its second press. */
  ask: { line: BelongLine; words: string } | null;
  said: string;
  queue: Promise<void>;
  /** What takes the focus at the next draw. */
  focus: string | null;
  repaint: () => void;
}

export function openVisit(worldId: string, el: Element): PageVisit {
  const titled = saidByTitle(el, getState().data.elements);
  const whole = takeWholeOnce(el.id) || shownWhole.has(el.id);
  return {
    worldId, id: el.id, titled, little: hasLittle(el, titled) && !whole, empties: whole, lead: null,
    box: !isFieldFilled(el, 'description') || drafts.has(draftKey(worldId, el.id)),
    boxOnWhole: false, saved: false, kept: false, heard: false, wrote: new Map(), lines: null, written: null, writtenAll: false, tie: null, ticked: new Set(), pending: new Map(), elsewhere: false, leaving: 0, pressed: new Set(), lastTick: null, who: false, ask: null, said: '', queue: Promise.resolve(), focus: null, repaint: () => {},
  };
}

/** For tests: nothing typed, and no page asked for whole. */
export function resetShortPagesForTests(): void {
  shownWhole.clear();
  drafts.clear();
  saves.clear();
  views.clear();
  for (const t of waits.values()) clearTimeout(t);
  waits.clear();
  owed.clear();
  forgetSentForTests();
}

/** The part of a short page that has the focus, by its key, so the redraw that takes it away gives it back. */
export function shortFocus(root: HTMLElement): string | null {
  const a = document.activeElement;
  return a instanceof HTMLElement && root.contains(a) && a.closest(`[${LIVE}]`) ? a.getAttribute(KEY) : null;
}

/** The focus to the part with `key`; to the line after it when that line went with its element, else to Description. */
export function giveShortFocus(root: HTMLElement, key: string | null, v: PageVisit): void {
  if (!key) return;
  const parts = new Map([...root.querySelectorAll<HTMLElement>(`[${KEY}]`)].map(x => [x.getAttribute(KEY), x] as const));
  const lines = (v.lines ?? []).map(tickKey);
  const at = lines.indexOf(key);
  const to = parts.get(key) ?? (at < 0 ? undefined
    : lines.slice(at + 1).map(k => parts.get(k)).find(x => x)
      ?? root.querySelector<HTMLElement>('.atlas-short-text, .atlas-field[data-field="description"] .atlas-field-label[role="button"]'));
  to?.focus({ preventScroll: true });
}

// ---- Description ----

const words = (raw: unknown): string => (typeof raw === 'string' ? raw : '');
const elementNow = (id: string): Element | undefined => getState().data.elements.find(e => e.id === id);
const entryNow = (worldId: string) => getState().registry.worlds.find(w => w.id === worldId);

/** Why nothing typed for this element can be saved here any more, as a sentence; null while it can, or in a world not open. */
function lostWords(worldId: string, id: string, name: string): string | null {
  const s = getState();
  if (s.active?.worldId !== worldId || s.data.loading) return null;
  const el = elementNow(id);
  const why = entryIsViewOnly(entryNow(worldId)) ? 'this world is view-only now'
    : !el ? 'it is not in this world any more'
      : !mayChange(entryNow(worldId), el) ? 'you may not change it any more' : null;
  return why && `What you typed for ${name} can't be saved: ${why}.`;
}

/** On the clipboard; rejects where a page has none too. */
const copyNow = async (text: string): Promise<void> => navigator.clipboard.writeText(text);

/** Said beside its page when the page isn't the one on screen: a text is never lost without a word. */
function tellLost(worldId: string, id: string): void {
  const key = draftKey(worldId, id);
  // The page says it itself, once it has redrawn.
  setTimeout(() => {
    const d = drafts.get(key);
    const lost = d && lostWords(worldId, id, d.name);
    if (!d || !lost || d.told || [...document.querySelectorAll<HTMLElement>('[data-role="short-lost"]')].some(x => x.dataset.for === id)) return;
    d.told = true;
    toastManager.show(lost, 'info', 20000, { actions: [{ label: 'Copy the text', run: () => { copyNow(d.text).catch(() => toastManager.error('The text could not be copied.')); } }] });
  }, 0);
}

/** `savedWords` for whoever hears the page: never at every pause, which would talk over their own typing. */
function sayLanded(view: BoxView, paused: boolean): void {
  if (!view.visit.saved || (paused && view.visit.heard)) return;
  view.visit.heard = true;
  sayQuietly(savedWords(view.visit.worldId));
}

/** A text given back while a save ran is no draft of its own once that save landed: the box says what it wrote. */
function letGoBack(key: string): void {
  if (drafts.get(key)?.back) drafts.delete(key);
}

/** A save that landed: only the draft it began with goes, and one typed since is typed over what stands there now. */
function landed(key: string, d: BoxDraft, text: string, base: unknown, value: unknown, paused: boolean): void {
  letGoBack(key);
  const now = drafts.get(key);
  if (now === d && d.text === text) drafts.delete(key);
  else if (now === d) { d.base = value; delete d.theirs; delete d.failed; }
  else if (now && sameStored(now.base, base)) now.base = value;
  const view = viewOf(key);
  if (!view) return;
  view.base = value;
  if (!drafts.has(key)) {
    // Escape while it was written: what stands in the world is this text, so the box says it.
    if (view.text.value.trim() !== words(value).trim()) view.text.value = words(value);
    view.visit.saved = true;
  }
  view.visit.kept = true;
  view.paint();
  sayLanded(view, paused);
}

/** Another hand wrote meanwhile: the list is read back, and what they wrote waits under the box for a press. */
async function refused(worldId: string, id: string, d: BoxDraft, text: string, base: unknown, value: unknown, paused: boolean): Promise<void> {
  const store = getActiveStore();
  if (!store || getState().active?.worldId !== worldId) return;
  let now: Element | null;
  try { now = await store.getElement(id); } catch { return; }
  const key = draftKey(worldId, id);
  if (now && !sameStored(now.description, value)) d.theirs = { value: now.description };
  // What a pause wrote stands no more; its push is still due.
  const o = owed.get(key);
  if (o) o.was = null;
  await refreshSaid(store, worldId, false);
  if (!now) { tellLost(worldId, id); return; }
  // The very same text, written by both: it stands there.
  if (!d.theirs) { landed(key, d, text, base, value, paused); return; }
  const view = viewOf(key);
  if (view && !drafts.has(key)) { view.base = now.description; view.text.value = words(now.description); }
  view?.paint();
  // On another page already: the choice waits on this element's own, so the way there is said.
  if (!view && drafts.has(key)) toastManager.show(`Somebody changed the Description of ${d.name} meanwhile, so yours is not saved yet.`, 'info', 20000, { actions: [{ label: 'See both', run: () => navigate(elementHash(worldId, id)) }] });
}

/** The wait for a pause begins again with every letter. */
function waitForPause(worldId: string, id: string): void {
  const key = draftKey(worldId, id);
  clearTimeout(waits.get(key));
  waits.set(key, setTimeout(() => { void saveBox(worldId, id, true); }, PAUSE_MS));
}

/**
 * Write what is typed, when it differs from what it was typed over; a text of spaces alone is none. Never once
 * another hand's text was met: that waits for the person (`Save mine`). At a pause (`paused`) an emptied box and
 * a text whose write failed wait until the box is left, and so does the push.
 */
function saveBox(worldId: string, id: string, paused = false): Promise<void> {
  const key = draftKey(worldId, id);
  clearTimeout(waits.get(key));
  waits.delete(key);
  const next: Promise<void> = (saves.get(key) ?? Promise.resolve()).then(async () => {
    await writeBox(worldId, id, paused);
    if (paused || !owed.has(key)) return;
    // Nothing was left to write, or it could not be: what the pauses wrote goes on its way.
    const store = getActiveStore();
    // A list that could not be read back is said; the next leaving of the box asks for it again.
    if (store && getState().active?.worldId === worldId && !(await refreshSaid(store, worldId))) return;
    owed.delete(key);
    const view = viewOf(key);
    if (view) sayLanded(view, false);
  }).catch(err => { console.error('[element-detail] saving the description failed:', err); })
    .finally(() => { if (saves.get(key) === next) saves.delete(key); });
  saves.set(key, next);
  return next;
}

/** The write itself. */
async function writeBox(worldId: string, id: string, paused: boolean): Promise<void> {
  const key = draftKey(worldId, id);
  const d = drafts.get(key);
  if (!d || d.theirs || (paused && d.failed)) return;
  const { text, base } = d;
  const value = text.trim() === '' ? null : text;
  if (sameStored(value, base)) {
    if (viewOf(key)?.visit.kept) await givenBack(worldId, id, d, paused);
    else drafts.delete(key);
    return;
  }
  // Somebody who clears a text to begin again pauses there: the old one stands in the world through it.
  if (paused && value === null) return;
  if (lostWords(worldId, id, d.name)) { tellLost(worldId, id); return; }
  viewOf(key)?.visit.wrote.set('description', [base, value]);
  const out = await editStrandElement(worldId, id, { description: value }, { description: base }, paused);
  if (out === 'wrote') {
    if (paused) owed.set(key, { value, was: elementNow(id) }); else owed.delete(key);
    landed(key, d, text, base, value, paused);
  } else if (out === 'moved') await refused(worldId, id, d, text, base, value, paused);
  else if (out === 'failed') d.failed = true;
}

/**
 * Typed and taken back, or given back by Escape, after a save of this opening. Another hand may have written since, so
 * the store is asked, not the box's own memory: Saved where it holds this text, their text under the box where it holds
 * another, the way of a lost element where it is gone, and no word where it can't be read. A letter typed meanwhile
 * makes it a draft again, for a save of its own.
 */
async function givenBack(worldId: string, id: string, d: BoxDraft, paused: boolean): Promise<void> {
  const key = draftKey(worldId, id);
  const { text, base } = d;
  d.back = true;
  const still = (): boolean => drafts.get(key) === d && d.back === true;
  const store = getActiveStore();
  let now: Element | null;
  try {
    if (!store || getState().active?.worldId !== worldId) { letGoBack(key); return; }
    // Asked as a write asks, from the file itself, with nothing to write: `getElement` answers from what Atlas last read.
    now = await store.updateElementWith(id, () => null);
  } catch {
    if (still()) drafts.delete(key);
    return;
  }
  if (!still()) return;
  if (!now || !sameStored(now.description, base)) {
    delete d.back;
    await refused(worldId, id, d, text, base, text.trim() === '' ? null : text, paused);
    return;
  }
  drafts.delete(key);
  const view = viewOf(key);
  if (view) { view.visit.saved = true; view.paint(); }
}

/** A quiet block under the box: a line, a text of the world's or the person's own, and what may be pressed. */
function underBox(line: string, text: string, presses: readonly HTMLElement[]): HTMLElement[] {
  const p = document.createElement('p');
  p.className = 'atlas-short-under-line';
  p.textContent = line;
  const acts = document.createElement('div');
  acts.className = 'atlas-short-under-acts';
  acts.append(...presses);
  if (!text) return [p, acts];
  const quote = document.createElement('div');
  quote.className = 'atlas-short-under-text';
  quote.textContent = text;
  // It scrolls: a keyboard reaches it.
  quote.tabIndex = 0;
  return [p, quote, acts];
}

function underPress(label: string, act: string, run: (e: MouseEvent) => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'atlas-btn-ghost';
  b.dataset.action = act;
  b.textContent = label;
  pressOncePerKey(b);
  b.addEventListener('click', run);
  return b;
}

/** What is typed and can't be saved any more, with the reason and a way to take it along; null when nothing is. */
export function buildLostText(worldId: string, id: string): HTMLElement | null {
  const d = drafts.get(draftKey(worldId, id));
  const lost = d && lostWords(worldId, id, d.name);
  if (!d || !lost) return null;
  const block = document.createElement('div');
  block.className = 'atlas-short-under';
  block.dataset.role = 'short-lost';
  block.dataset.for = id;
  block.setAttribute('role', 'status');
  const copy = underPress('Copy the text', 'short-copy', () => {
    copyNow(d.text).then(() => { copy.textContent = 'Copied'; }, () => {
      // No clipboard here: the text stands selected, to be copied by hand.
      const range = document.createRange();
      range.selectNodeContents(block.querySelector('.atlas-short-under-text')!);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      copy.textContent = 'Selected, copy it by hand';
    });
  });
  block.append(...underBox(lost, d.text, [copy]));
  return block;
}

/** The box a whole page shows for a draft that waits (and keeps until it is left), or the text that can't be saved; else null. */
export function buildWaiting(v: PageVisit, el: Element): { node: HTMLElement; box: boolean } | null {
  const lost = buildLostText(v.worldId, v.id);
  if (lost) return { node: lost, box: false };
  if (drafts.has(draftKey(v.worldId, v.id))) v.boxOnWhole = true;
  return v.boxOnWhole ? { node: buildDescriptionBox(v, el), box: true } : null;
}

/** Description, standing open to write in: it keeps its height, and takes no focus by itself. */
/** What is typed in somebody's Description box and not written yet; null for none. `asks`: the box asks first what becomes of somebody else's text. */
export const waitingText = (worldId: string, id: string): string | null => drafts.get(draftKey(worldId, id))?.text ?? null;
export const waitingAsks = (worldId: string, id: string): boolean => drafts.get(draftKey(worldId, id))?.theirs !== undefined;
/** It was written by another way, with what came to it. */
export const waitingLanded = (worldId: string, id: string): void => { drafts.delete(draftKey(worldId, id)); };

export function buildDescriptionBox(v: PageVisit, el: Element): HTMLElement {
  const key = draftKey(v.worldId, v.id);
  const row = document.createElement('div');
  row.className = 'atlas-field atlas-short-description';
  row.dataset.field = 'description';
  row.setAttribute(LIVE, '');
  const head = document.createElement('div');
  head.className = 'atlas-short-label';
  const label = document.createElement('label');
  label.className = 'atlas-field-label atlas-field-label-clickable';
  label.textContent = 'Description';
  const hint = fieldHint(el.type, 'description');
  if (hint) label.title = hint;
  // Beside the label, never in it: the box is called Description, and that a save landed is said by itself (`sayLanded`).
  const saved = document.createElement('span');
  saved.className = 'atlas-short-saved';
  saved.dataset.role = 'short-saved';
  head.append(label, saved);
  const text = document.createElement('textarea');
  text.className = 'atlas-textarea atlas-short-text';
  text.id = `atlas-short-description-${v.id}`;
  label.htmlFor = text.id;
  const o = owed.get(key);
  const stands = o?.was === el ? o.value : el.description;
  text.value = drafts.get(key)?.text ?? words(stands);
  // The page of a tie between two people says who they are over an empty box: what the box is for is said in it.
  if (el.type === 'zone') text.placeholder = 'What is it?';
  else if (v.little && v.titled.size > 0) text.placeholder = 'The story behind it';
  const under = document.createElement('div');
  under.className = 'atlas-short-under';
  under.dataset.role = 'short-theirs';
  under.setAttribute('role', 'status');
  const keepTheirs = (): void => {
    const d = drafts.get(key);
    if (!d?.theirs) return;
    drafts.delete(key);
    view.base = d.theirs.value;
    text.value = words(view.base);
    paint();
  };
  const saveMine = (): void => {
    const d = drafts.get(key);
    if (!d?.theirs) return;
    // Against what was shown: a text newer still is refused in its turn, and shown.
    d.base = d.theirs.value;
    delete d.theirs;
    paint();
    void saveBox(v.worldId, v.id);
  };
  /** The press took itself away: a keyboard goes back to the box it was about. */
  const then = (run: () => void) => (e: MouseEvent): void => { run(); if (e.detail === 0) text.focus({ preventScroll: true }); };
  let drawn: unknown = under;
  const paint = (): void => {
    saved.textContent = v.saved ? savedWords(v.worldId) : '';
    const theirs = drafts.get(key)?.theirs;
    if (drawn === theirs) return;
    drawn = theirs;
    const said = words(theirs?.value);
    under.replaceChildren(...(theirs ? underBox(said ? 'Somebody changed this meanwhile:' : 'Somebody emptied this meanwhile.', said, [
      underPress('Keep theirs', 'short-keep-theirs', then(keepTheirs)), underPress('Save mine', 'short-save-mine', then(saveMine)),
    ]) : []));
  };
  // Drawn again by a save that ended, not by the hand: whatever is under a finger stays there until it lifts.
  const view: BoxView = { text, base: drafts.has(key) ? drafts.get(key)!.base : stands, visit: v, paint: () => afterPress(paint) };
  views.set(key, view);
  paint();
  text.addEventListener('input', () => {
    const d = drafts.get(key);
    if (d) { d.text = text.value; delete d.back; } else drafts.set(key, { text: text.value, base: view.base, name: nameIn(elementNow(v.id) ?? el) });
    if (v.saved) { v.saved = false; paint(); }
    waitForPause(v.worldId, v.id);
  });
  text.addEventListener('blur', () => { void saveBox(v.worldId, v.id); });
  text.addEventListener('keydown', e => {
    const d = drafts.get(key);
    // While an input method composes, its Escape takes back what it composes, and nothing else.
    if (e.isComposing || e.key !== 'Escape' || !d) return;
    e.preventDefault();
    markEscapeOwned(e);
    if (d.theirs) { keepTheirs(); return; }
    drafts.delete(key);
    view.base = d.base;
    text.value = words(d.base);
    // The word waits for the store; a save under way comes first, and one that lands says it for itself.
    if (v.kept) {
      drafts.set(key, { text: text.value, base: d.base, name: d.name, back: true });
      void saveBox(v.worldId, v.id, true);
    }
  });
  const value = document.createElement('div');
  value.className = 'atlas-short-value';
  value.append(text, under);
  row.append(head, value);
  return row;
}

// ---- How it belongs ----

/** A tick's own key on the page. */
const tickKey = (l: BelongLine): string => `belong:${belongKey(l)}`;

const byIdNow = (): Map<string, Element> => new Map(getState().data.elements.map(e => [e.id, e] as const));

/** A press on a tick, at its turn: the promise where a Location would lose its place, else the write. */
async function runTick(v: PageVisit, line: BelongLine, on: boolean, promised: string | null): Promise<void> {
  const key = belongKey(line);
  const done = (): void => {
    if (v.pending.get(key) === on) v.pending.delete(key);
    afterPress(() => v.repaint());
  };
  const byId = getState().active?.worldId === v.worldId ? byIdNow() : new Map<string, Element>();
  const view = belongView(line, v.id, byId);
  if (!view || view.now === on) { done(); return; }
  const names = belongNames(line, v.id, byId);
  const holder = byId.get(view.onId ?? '');
  // Asked again here: a role can change while the page stands open.
  if (!holder || !mayChange(entryNow(v.worldId), holder)) {
    v.said = `${on ? 'Not saved' : 'Not taken away'}: you may not change ${holder ? nameIn(holder) : 'it'} any more.`;
    done();
    return;
  }
  // Another of the same choice gives way without a word: that is what choosing is.
  const among = new Set(whereLines(v.lines ?? []).map(l => l.otherId));
  const chosen = among.has(line.otherId) && among.has(linkIdOf(view.raw) ?? '');
  const promise = on && !chosen ? replacesWords(view, names, byId) : null;
  if (promise && promise !== promised) {
    v.ask = { line, words: promise };
    v.focus = CONFIRM;
    done();
    return;
  }
  if (view.onId === v.id && !isFieldFilled(holder, view.field)) v.ticked.add(view.field);
  // A field only the tick says has no row whose press would write an old value back.
  if (v.ticked.has(view.field)) v.wrote.set(view.field, [view.single ? (on ? view.toId : null) : listChanged(view.raw, view.toId!, on) ?? view.raw]);
  if (await pressTie(v.worldId, { view, set: on }) === 'refused') v.said = `${on ? 'Not saved' : 'Not taken away'}: ${belongSentence(line, names)}`;
  done();
}

function press(v: PageVisit, line: BelongLine, on: boolean, promised: string | null = null): void {
  v.said = '';
  v.ask = null;
  v.pending.set(belongKey(line), on);
  v.pressed.add(belongKey(line));
  v.lastTick = tickKey(line);
  v.queue = v.queue.then(() => runTick(v, line, on, promised)).catch(err => { console.error('[element-detail] a tie failed:', err); });
}

/** Read once, with the world whole: who has written of this one. */
export function readWritten(v: PageVisit, el: Element): void {
  const s = getState();
  if (v.written === null && !s.data.loading) v.written = writtenOf(el, s.data.elements, id => isKeptHere(v.worldId, id));
}

/** The lines of this opening, read from the world the first time it is whole, and the one with a word to type under them; null while there are none. */
export function buildBelong(v: PageVisit, el: Element): HTMLElement | null {
  const s = getState();
  if (v.lines === null && !s.data.loading) {
    v.lines = belongLines(el, s.data.elements, s.registry.worlds.find(w => w.id === v.worldId), id => isKeptHere(v.worldId, id));
    v.tie = openTie(v.worldId, el, (v.written ?? []).map(w => w.id));
    // With the field's own row on the page, that row holds the value it was drawn with: its redraw waits for no press.
    if (v.tie?.want) v.tie.want.writes = values => { if (!v.lead) v.wrote.set(WANT_FIELD, values); };
  }
  if (!v.lines || (v.lines.length === 0 && !v.tie)) return null;
  const block = document.createElement('div');
  block.className = 'atlas-belong';
  block.dataset.role = 'belong';
  block.setAttribute(LIVE, '');
  // The ticks draw themselves anew at each press; the line with the word keeps its box through that.
  const ticks = document.createElement('div');
  ticks.className = 'atlas-belong-ticks';
  block.append(ticks, ...(v.tie ? [buildTie(v.tie)] : []));
  const paint = (): void => {
    const byId = byIdNow();
    const self = byId.get(v.id);
    if (!self) return;
    const had = shortFocus(ticks);
    // Whoever has gone on to type or press elsewhere keeps the focus.
    const free = had !== null || document.activeElement === document.body || document.activeElement === null;
    const where = whereLines(v.lines!).filter(l => belongView(l, v.id, byId) !== null);
    const choice = where.length > 1 ? whereChoice(v, self, where, byId) : null;
    const rest = choice ? v.lines!.filter(l => !where.includes(l)) : v.lines!;
    const { set, legend } = wayGroup();
    legend.textContent = rest.length > 0 ? belongTitle(self) : belongAsk(self);
    for (const line of rest) {
      const view = belongView(line, v.id, byId);
      if (!view) continue;
      const key = belongKey(line);
      if (v.who && line.page === 'location' && line.tie === 'here' && view.now && !v.pressed.has(key)) continue;
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = v.pending.get(key) ?? view.now;
      box.disabled = v.ask !== null;
      box.setAttribute('data-tie', line.tie);
      box.setAttribute('data-tie-to', line.otherId);
      box.setAttribute(KEY, tickKey(line));
      box.addEventListener('change', () => press(v, line, box.checked));
      const { row, words } = wayRow(box);
      words.textContent = belongWords(line, belongNames(line, v.id, byId));
      set.appendChild(row);
    }
    const said = document.createElement('p');
    said.className = 'atlas-home-strand-card-note';
    said.setAttribute('role', 'status');
    said.textContent = v.said;
    const ask = v.ask;
    const back = (): void => { v.ask = null; v.focus = tickKey(ask!.line); };
    ticks.replaceChildren(...(choice ? [choice] : []), ...(choice && rest.length === 0 && !v.tie ? [] : [set]), said, ...(ask ? [promiseRow({
      lines: [ask.words], press: 'Change', key: 'belong',
      go: () => { back(); press(v, ask.line, true, ask.words); paint(); },
      cancel: () => { back(); paint(); },
    })] : []));
    // The page takes the focus itself while it draws the block; here it is the block's own redraw.
    if (block.isConnected) {
      if (free) giveShortFocus(block.closest<HTMLElement>('.atlas-detail') ?? block, v.focus ?? had, v);
      v.focus = null;
    }
  };
  v.repaint = paint;
  paint();
  return v.tie || block.querySelector('[data-tie]') ? block : null;
}

/** The presses on "Somewhere else", counted: only the last of them is where it ends. */
let leavings = 0;

/** Where they are now: the Locations by name, one of them or none. What was pressed last is shown until it is written. */
function whereChoice(v: PageVisit, self: Element, lines: readonly BelongLine[], byId: ReadonlyMap<string, Element>): HTMLElement {
  const { set, legend } = wayGroup();
  set.dataset.role = 'belong-where';
  legend.textContent = whereQuestion(self);
  const waits = v.leaving ? undefined : [...v.pending].reverse().find(([k, on]) => on && lines.some(l => belongKey(l) === k))?.[0];
  const stands = v.leaving ? undefined : lines.find(l => (waits ? belongKey(l) === waits : v.pending.get(belongKey(l)) ?? belongView(l, v.id, byId)!.now));
  const option = (label: string, key: string, on: boolean, run: () => void): HTMLInputElement => {
    const box = document.createElement('input');
    box.type = 'radio';
    box.name = `belong-where-${v.id}`;
    box.checked = on;
    box.disabled = v.ask !== null;
    box.setAttribute(KEY, key);
    box.addEventListener('change', () => { if (box.checked) run(); });
    const { row, words } = wayRow(box);
    words.textContent = label;
    words.dir = 'auto';
    set.appendChild(row);
    return box;
  };
  for (const line of lines) {
    const box = option(nameAlone(byId.get(line.otherId)!), tickKey(line), line === stands, () => { v.elsewhere = false; v.leaving = 0; press(v, line, true); });
    box.setAttribute('data-tie', line.tie);
    box.setAttribute('data-tie-to', line.otherId);
  }
  option(ELSEWHERE, 'belong:elsewhere', !stands && v.elsewhere, () => {
    v.said = '';
    v.ask = null;
    const mine = ++leavings;
    v.elsewhere = true;
    v.leaving = mine;
    v.lastTick = 'belong:elsewhere';
    for (const l of lines) v.pending.delete(belongKey(l));
    // At its turn, after every Location pressed before it: which of them holds then is the one that goes.
    v.queue = v.queue.then(async () => {
      const now = lines.find(l => belongView(l, v.id, byIdNow())?.now);
      if (now && v.leaving === mine) await runTick(v, now, false, null);
    }).catch(err => { console.error('[element-detail] a tie failed:', err); }).then(() => { if (v.leaving === mine) v.leaving = 0; afterPress(() => v.repaint()); });
  });
  return set;
}

// ---- Show all fields ----

/** The press at the foot: this one element's fields, for this session, no setting written. */
export function buildShowAll(v: PageVisit, shown: ReadonlySet<string>, redraw: () => void): HTMLElement {
  const line = document.createElement('div');
  line.className = 'atlas-empty-fields-toggle atlas-short-foot';
  line.setAttribute(LIVE, '');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'atlas-btn-ghost';
  btn.dataset.action = 'show-all-fields';
  btn.setAttribute(KEY, SHOW_ALL);
  btn.textContent = 'Show all fields';
  btn.addEventListener('click', () => {
    shownWhole.add(v.id);
    v.lead = shown;
    // The page's own press takes its place, and the focus with it.
    if (document.activeElement === btn) v.focus = HIDE_AGAIN;
    redraw();
  });
  line.appendChild(btn);
  return line;
}

/**
 * The page's own press where Show all fields just stood: a second press of a double
 * press, or a key held down, lands on it and was never meant, and it writes a setting.
 */
export function standInForShowAll(line: HTMLElement): HTMLElement {
  const btn = line.querySelector('button')!;
  line.classList.add('atlas-short-foot');
  line.setAttribute(LIVE, '');
  btn.setAttribute(KEY, HIDE_AGAIN);
  // No number, as the press it follows: to somebody beginning it reads as a debt.
  btn.textContent = 'Hide empty fields';
  pressOncePerKey(btn);
  line.addEventListener('click', e => { if (e.detail > 1) e.stopPropagation(); }, true);
  return line;
}
