/**
 * Put this first (the strand profile; Atlas's contract S7): a keeper's offer on a Narrative's or an
 * Event's page (under its name, beside the charter's Mark) and, for a Narrative, in the
 * writing room's sticky bar. It becomes the strand's opener: a three keeps its Character and its Location,
 * and where one of them is empty the opener brings along the one it names itself (1.173.0,
 * `core/strand-named.ts`), in the same write of the mark and with no link, since they are all there.
 * A five becomes a three (1.144.0) and says first what it keeps and what leaves it, before a second press.
 * One predicate with the Strand tab's Pick (`offerable`): never a proposed Narrative, a known-of stub,
 * a room element or a reading aid; a chapter may be the story.
 *
 *   Not the strand's: "Put this first" ("…instead of <name>" when another one is), a quiet button that says
 *   under it where that shows; one press writes the change and says "This stands first in your world now ·
 *   Open it" (Home on the Strand tab; no Open it while the path shows, where Home draws no tab).
 *   Already the strand's: the page says "This stands first in your world · Open it · Take it from there", the
 *   last after a promise line and a second press; the sticky bar shows nothing.
 */

import type { Element } from '../core/types';
import { getState } from '../core/state';
import { worldIsWholeHere } from '../core/world-copy';
import { elementIndex, isStrandKeeper, isThree, offerable, openerOf, storedMark, strandMarkKey, strandView, type OwStrand } from '../core/strand';
import { bringsAlong, type Brings } from '../core/strand-named';
import { drawnForm, fiveToThreeWords, keptFromFive, markPromises, markWithoutOpener, nameIn, threeNameIn } from '../core/strand-ties';
import { worldIsViewOnly } from '../core/view-only';
import { pathShowing } from '../core/guide-path';
import { isKeptHere } from '../sync/sync-attach';
import { clearStrand, STRAND_MOVED_UNSAVED, type StrandWriteResult } from '../ui/strand-write';
import { nextFor, nextFromFive, pressThree, type BroughtIds } from '../ui/strand-three-write';
import { StrandChangeModal } from '../ui/strand-change-modal';
import { toastManager } from '../ui/toast-manager';
import { openStrandTab } from './home-strand';
import { strandWord } from '../core/strand-journey';
import { nameOrUnnamed } from '../core/type-words';
import { inText } from '../core/bidi';

/** `lines`: what the press lets go of, said before a second press (none: one press writes). */
export type StrandOffer = { kind: 'make'; instead: string | null; lines: string[] } | { kind: 'is' };

/** What a press writes against: the whole mark as stored when the offer was drawn, what a five keeps, and whom the element brings along. */
export interface OfferDrawn { mark: string | null; five: { character: string | null; location: string | null } | null; brings?: BroughtIds }

/** What stays of the strand as it stands, in the two slots that are not the opener's. */
function stays(strand: OwStrand): { character: OwStrand['character']; location: OwStrand['location'] } {
  return drawnForm(storedMark(getState().active?.meta), strand) === 'five' ? keptFromFive(strand) : { character: strand.character, location: strand.location };
}

/** Whom this element brings along into the slots nobody fills. */
function bringsNow(el: Element, worldId: string, strand: OwStrand): Brings {
  const kept = stays(strand);
  return bringsAlong(el, slot => !!kept[slot], elementIndex(getState().data.elements), id => isKeptHere(worldId, id));
}

/** What this Narrative's or Event's page or bar offers the person here, or null. */
export function strandOfferFor(el: Element, worldId: string): StrandOffer | null {
  const s = getState();
  if (!s.active || s.active.worldId !== worldId || worldIsViewOnly(worldId)) return null;
  const entry = s.registry.worlds.find(w => w.id === worldId);
  // A kept-here copy is outside the key's view: a strand on it would read empty here (C9).
  if (!isStrandKeeper(entry, s.active.meta) || !(offerable(el, 'narrative') || offerable(el, 'event')) || isKeptHere(worldId, el.id)) return null;
  const strand = strandView(s.active.meta, s.data.elements, id => isKeptHere(worldId, id));
  if (openerOf(strand)?.id === el.id) return { kind: 'is' };
  const mark = storedMark(s.active.meta);
  const byId = elementIndex(s.data.elements);
  const whole = worldIsWholeHere(entry);
  const brings = bringsNow(el, worldId, strand);
  const lines = drawnForm(mark, strand) === 'five' ? fiveToThreeWords(strand, mark, el.id, byId, whole, Object.values(brings).map(e => e.id))
    : markPromises(mark, strand, 'opener', { name: nameIn(el, true), type: el.type, id: el.id, brings }, byId, true, whole);
  return { kind: 'make', instead: threeNameIn(strand, 'opener'), lines };
}

/** The drawn state a press writes against. */
function drawnNow(worldId: string, el: Element): OfferDrawn {
  const s = getState();
  const strand = strandView(s.active?.meta, s.data.elements, id => isKeptHere(worldId, id));
  const kept = drawnForm(storedMark(s.active?.meta), strand) === 'five' ? keptFromFive(strand) : null;
  const { character, location } = bringsNow(el, worldId, strand);
  return {
    mark: strandMarkKey(s.active?.meta), five: kept && { character: kept.character?.id ?? null, location: kept.location?.id ?? null },
    brings: { ...(character ? { character: character.id } : {}), ...(location ? { location: location.id } : {}) },
  };
}

/**
 * The page's and the bar's writes under way, by world and story (C1): set before the first await, so a
 * second press while one runs is dropped, never a second write and never "changed meanwhile".
 */
const pressing = new Set<string>();
const pressKey = (worldId: string, el: Element): string => `${worldId}\u0000${el.id}`;

/** Whether a press on this story's offer is under way (its buttons draw disabled). */
export function strandPressing(worldId: string, el: Element): boolean {
  return pressing.has(pressKey(worldId, el));
}

async function hold<T>(worldId: string, el: Element, run: () => Promise<T>): Promise<T | 'held'> {
  const key = pressKey(worldId, el);
  if (pressing.has(key)) return 'held';
  pressing.add(key);
  try {
    return await run();
  } finally {
    pressing.delete(key);
  }
}

/** The button's words. */
export function makeLabel(offer: { instead: string | null }): string {
  return offer.instead ? `Put this first instead of ${offer.instead}` : 'Put this first';
}

/** Where that shows. The world's page on onlyworlds.com shows it too, where the world is there. */
function whereLine(worldId: string): string {
  return getState().registry.worlds.find(w => w.id === worldId)?.state === 'api-linked' ? "On Home and on your world's page." : 'On Home.';
}

/**
 * After a press settles (D2): the page's block as it is drawn now is drawn again, so nothing stays
 * disabled (a refusal or a failure patches no state, so the page's own render never comes), and the
 * bar's Make button as drawn now is live again; never the button the press was made on, which a
 * redraw may have taken.
 */
function drawAgain(el: Element, worldId: string): void {
  const block = document.querySelector<HTMLElement>('[data-role="strand-offer"]');
  if (block) {
    const next = buildPageStrandOffer(el, worldId);
    if (next) block.replaceWith(next); else block.remove();
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('.atlas-writing-workspace-strand[data-action="strand-make"]')) b.disabled = false;
}

/** A write that landed had the page drawn while it ran, its presses held: they are live again. */
const live = (): void => { for (const b of document.querySelectorAll<HTMLButtonElement>('[data-action="strand-make"], [data-action="strand-clear"]')) b.disabled = false; };

/** The press: this element the strand's opener, then the line that says it. */
export async function makeThisTheStrand(el: Element, worldId: string, drawn: OfferDrawn = drawnNow(worldId, el)): Promise<StrandWriteResult | 'held'> {
  // The offer was drawn before the press, and a page can hold its picture for a press (conv. 146): a
  // copy kept here since then, outside the key's view, is no strand online (C9), so it asks again.
  if (isKeptHere(worldId, el.id)) { drawAgain(el, worldId); return 'nothing'; }
  const type = el.type === 'event' ? 'event' : 'narrative';
  const result = await hold(worldId, el, async () => (await pressThree({
    worldId, mark: drawn.mark, pick: el.id, brings: drawn.brings, next: drawn.five ? nextFromFive(type, drawn.five) : nextFor('opener', type),
  })).result);
  if (result === 'held') return result;
  if (result !== 'wrote') drawAgain(el, worldId);
  else live();
  if (result === 'refused') { toastManager.info(STRAND_MOVED_UNSAVED); return result; }
  if (result !== 'wrote') return result;
  const said = 'This stands first in your world now';
  if (pathShowing(worldId)) toastManager.success(said);
  else toastManager.show(said, 'success', 6000, { actions: [{ label: 'Open it', run: () => openStrandTab(worldId) }], dedupeKey: 'strand-made' });
  return result;
}

/** Clear the strand's promise, or a change's, waiting for its second press: this tab's memory, by element. */
let confirming: string | null = null;

/** A promise's row: its words, the press that keeps it, and Cancel. */
function promiseBlock(role: string, words: string, go: HTMLElement, cancel: HTMLElement): HTMLElement[] {
  const promise = document.createElement('p');
  promise.className = 'atlas-strand-offer-line';
  promise.dataset.role = role;
  promise.textContent = words;
  const row = document.createElement('div');
  row.className = 'atlas-strand-offer-acts';
  row.append(go, cancel);
  return [promise, row];
}

/** The page's block under the name, or null. */
export function buildPageStrandOffer(el: Element, worldId: string): HTMLElement | null {
  const offer = strandOfferFor(el, worldId);
  if (confirming && (!offer || (offer.kind === 'make' && offer.lines.length === 0) || confirming !== el.id)) confirming = null;
  if (!offer) return null;
  const box = document.createElement('div');
  box.className = 'atlas-strand-offer';
  box.dataset.role = 'strand-offer';
  const btn = (label: string, action: string, run: () => void, cls = 'atlas-btn-link'): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.dataset.action = action;
    b.textContent = label;
    b.addEventListener('click', run);
    // A redraw while a press runs keeps its writes waiting (C1).
    if (action !== 'strand-open' && strandPressing(worldId, el)) b.disabled = true;
    return b;
  };
  const sep = (): HTMLSpanElement => {
    const s = document.createElement('span');
    s.className = 'atlas-strand-offer-sep';
    s.setAttribute('aria-hidden', 'true');
    s.textContent = '·';
    return s;
  };
  /** The block drawn again with the promise open or closed, the focus on `action`. */
  const again = (open: boolean, action: string): void => {
    confirming = open ? el.id : null;
    const next = buildPageStrandOffer(el, worldId);
    if (box.parentElement && next) { box.replaceWith(next); next.querySelector<HTMLElement>(`[data-action="${action}"]`)?.focus(); }
  };
  if (offer.kind === 'make') {
    const drawn = drawnNow(worldId, el);
    const under = document.createElement('p');
    under.className = 'atlas-page-offer-under';
    under.textContent = whereLine(worldId);
    if (offer.lines.length > 0) {
      if (confirming !== el.id) {
        box.append(btn(makeLabel(offer), 'strand-make', () => again(true, 'strand-make-confirm'), 'atlas-btn-ghost'), under);
        return box;
      }
      const go = btn(makeLabel(offer), 'strand-make-confirm', () => {
        if (strandPressing(worldId, el)) return;
        for (const b of box.querySelectorAll<HTMLButtonElement>('button')) b.disabled = true;
        confirming = null;
        void makeThisTheStrand(el, worldId, drawn);
      }, 'atlas-btn-primary');
      box.append(...promiseBlock('strand-make-promise', offer.lines.join(' '), go, btn('Cancel', 'strand-make-cancel', () => again(false, 'strand-make'), 'atlas-btn-ghost')));
      return box;
    }
    const b = btn(makeLabel(offer), 'strand-make', () => { b.disabled = true; void makeThisTheStrand(el, worldId, drawn); }, 'atlas-btn-ghost');
    box.append(b, under);
    return box;
  }
  const line = document.createElement('p');
  line.className = 'atlas-strand-offer-line';
  const word = document.createElement('span');
  word.textContent = 'This stands first in your world';
  line.appendChild(word);
  if (!pathShowing(worldId)) {
    const open = btn('Open it', 'strand-open', () => openStrandTab(worldId));
    open.setAttribute('role', 'link');
    line.append(sep(), open);
  }
  if (confirming !== el.id) {
    line.append(sep(), btn('Take it from there', 'strand-clear', () => again(true, 'strand-clear-confirm')));
    box.appendChild(line);
    return box;
  }
  box.appendChild(line);
  const strand = strandView(getState().active?.meta, getState().data.elements, id => isKeptHere(worldId, id));
  const three = isThree(strand);
  // Whoever stands there beside it was put there too, and stays.
  const beside = three ? (['character', 'location'] as const).map(slot => threeNameIn(strand, slot)).filter((n): n is string => n !== null) : [];
  const after = beside.length > 0 ? `${beside.join(' and ')} ${beside.length > 1 ? 'stay' : 'stays'} there.` : 'Nothing takes its place.';
  const words = `${inText(nameOrUnnamed(el, { start: true, word: strandWord(el.type) }))} will no longer stand first in your world. ${after} ${three ? 'The elements and their links stay as they are.' : 'The story and its links stay as they are.'}`;
  const drawn = drawnNow(worldId, el);
  box.append(...promiseBlock('strand-clear-promise', words,
    btn('Take it from there', 'strand-clear-confirm', () => {
      if (strandPressing(worldId, el)) return;
      for (const b of box.querySelectorAll<HTMLButtonElement>('button')) b.disabled = true;
      confirming = null;
      void hold(worldId, el, () => clearStrand(worldId, drawn.mark, three ? markWithoutOpener : undefined)).then(r => {
        if (r === 'wrote') live();
        if (r === 'held' || r === 'wrote') return;
        // Refused or failed: the block is drawn again, its two presses live (D2).
        drawAgain(el, worldId);
        if (r === 'refused') toastManager.info(STRAND_MOVED_UNSAVED);
      });
    }, 'atlas-btn-primary'),
    btn('Cancel', 'strand-clear-cancel', () => again(false, 'strand-clear'), 'atlas-btn-ghost'),
  ));
  return box;
}

/** The sticky bar's offer (right cluster): only while this story is not the strand. */
export function buildBarStrandOffer(el: Element, worldId: string): HTMLElement | null {
  const offer = strandOfferFor(el, worldId);
  if (!offer || offer.kind !== 'make') return null;
  const drawn = drawnNow(worldId, el);
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'atlas-btn-ghost atlas-writing-workspace-strand';
  b.dataset.action = 'strand-make';
  // Beside a book's text "first" alone would be the order of the books.
  b.textContent = makeLabel(offer).replace('Put this first', 'Put this first on Home');
  b.title = `${makeLabel(offer)}. ${whereLine(worldId)}`;
  if (strandPressing(worldId, el)) b.disabled = true;
  b.addEventListener('click', () => {
    // The bar stands while the story is written, and whom it names is read at the press: the strand is the one drawn.
    const now = getState().data.elements.find(e => e.id === el.id) ?? el;
    const offered = strandOfferFor(now, worldId);
    const lines = offered?.kind === 'make' ? offered.lines : offer.lines;
    const against: OfferDrawn = { ...drawn, brings: drawnNow(worldId, now).brings };
    if (lines.length === 0) { b.disabled = true; void makeThisTheStrand(now, worldId, against); return; }
    void new StrandChangeModal().ask(makeLabel(offer), lines).then(go => {
      if (go) { b.disabled = true; void makeThisTheStrand(now, worldId, against); }
    });
  });
  return b;
}

/** Test seam. */
export function resetStrandOfferForTests(): void {
  confirming = null;
  pressing.clear();
}
