/**
 * Go on with this (Atlas 1.173.0): an Event somebody has told becomes a story of the world's first tier, opened to write
 * on, the caret after its last letter. The press stands in the writing room's list of what is told and on the Event's
 * own page; the rules are `core/told.ts`. The Event is only read.
 *
 * Nowhere in a world one may only read, in the guided tour and in the demo.
 */
import type { Element } from '../core/types';
import { getActiveStore } from '../core/active-store';
import { inText } from '../core/bidi';
import { excerpt } from '../core/excerpt';
import { madeByOther } from '../core/made-by';
import { mayAdd } from '../core/may-change';
import { isMoppetopiaOpen } from '../core/moppetopia';
import { getState } from '../core/state';
import { isTold, storyNaming, storyOfTold, TOLD_HEADING, TOLD_PRESS, TOLD_SHOWN, toldEvents } from '../core/told';
import { nameOrUnnamed, typeNameStart } from '../core/type-words';
import { worldIsViewOnly } from '../core/view-only';
import { isKeptHere, refreshElementsAfterWrite } from '../sync/sync-attach';
import { rosterFor, rosterNow } from '../sync/world-roster';
import { isTourFlagActive } from '../tour/tour-flag';
import { showProblem } from '../ui/problem-fixes';
import { toastManager } from '../ui/toast-manager';
import { openStoryToWrite } from './story-caret';
import { buildNarrativeIndex, isWritingNarrative, nextOrder, supertypeForTier } from './writing-helpers';

const WORDS = 160;

/** May a story be made here, or go on from what was told? */
export function offeredIn(worldId: string): boolean {
  const entry = getState().registry.worlds.find(w => w.id === worldId);
  return !worldIsViewOnly(worldId) && mayAdd(entry) && entry?.demo !== true && !isMoppetopiaOpen(worldId) && !isTourFlagActive();
}

/** The presses under way, by world and Event, from before the first await: a second one, on either surface, makes no twin. */
const going = new Set<string>();
const keyOf = (worldId: string, id: string): string => `${worldId}\u0000${id}`;
const buttons = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('[data-action="told-go-on"]')];

/** The press. The Event is read in its own lock, after a text that was being saved as its box was left. */
export async function goOnWith(id: string, worldId: string): Promise<void> {
  const key = keyOf(worldId, id);
  const store = getActiveStore();
  if (going.has(key) || !store || getState().active?.worldId !== worldId || !offeredIn(worldId)) return;
  going.add(key);
  for (const b of buttons()) if (b.dataset.told === id) b.disabled = true;
  try {
    const event = await store.updateElementWith(id, () => null);
    const elements = await store.listElements();
    const there = storyNaming(id, elements);
    if (there && isWritingNarrative(there, worldId) && await refreshElementsAfterWrite(store)) { openStoryToWrite(worldId, there.id); return; }
    if (!event || !isTold(event, elements, x => isKeptHere(worldId, x))) {
      toastManager.info(`This ${typeNameStart('event')} was changed meanwhile. Nothing was made of it.`);
      await refreshElementsAfterWrite(store);
      return;
    }
    const made = await store.createElement('narrative', storyOfTold(event, supertypeForTier('l1', worldId), nextOrder(buildNarrativeIndex(elements, worldId), null)));
    // Its world left the screen meanwhile: the story is there, and nothing opens over what is.
    if (await refreshElementsAfterWrite(store)) openStoryToWrite(worldId, made.id);
  } catch (err) {
    showProblem(err, { doing: 'making the story', toasts: toastManager });
  } finally {
    going.delete(key);
    for (const b of buttons()) if (b.dataset.told === id) b.disabled = false;
  }
}

function goOnButton(id: string, worldId: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'atlas-btn-ghost';
  b.dataset.action = 'told-go-on';
  b.dataset.told = id;
  b.textContent = TOLD_PRESS;
  b.disabled = going.has(keyOf(worldId, id));
  b.addEventListener('click', () => void goOnWith(id, worldId));
  return b;
}

/** What the press does, said where it stands. */
const underLine = (inRoom: boolean): string => `${inRoom ? 'Each opens as a story of its own.' : 'Opens as a story in Writing.'} The ${typeNameStart('event')} stays as it is.`;

/** The Event's own page: the press, or null. */
export function buildToldOffer(el: Element, worldId: string): HTMLElement | null {
  if (el.type !== 'event' || !offeredIn(worldId) || !isTold(el, getState().data.elements, id => isKeptHere(worldId, id))) return null;
  const box = document.createElement('div');
  box.className = 'atlas-strand-offer';
  box.dataset.role = 'told-offer';
  const under = document.createElement('p');
  under.className = 'atlas-page-offer-under';
  under.textContent = underLine(false);
  box.append(goOnButton(el.id, worldId), under);
  return box;
}

export interface ToldRows { /** `by`: who told it, where it was somebody else. */ rows: Array<{ id: string; name: string; words: string; by: string | null }>; more: number; under: string }

/** Worlds whose members were asked for, once each: the list is drawn again when they come. */
const asked = new Set<string>();
function tellerIn(worldId: string, redraw: () => void): (el: Element) => string | null {
  const { registry, data } = getState();
  const entry = registry.worlds.find(w => w.id === worldId);
  if (entry?.state !== 'api-linked') return () => null;
  const roster = rosterNow(entry);
  if (!roster && !asked.has(worldId)) {
    asked.add(worldId);
    void rosterFor(entry).then(rows => { if (rows) redraw(); else asked.delete(worldId); });
  }
  const role = entry.api?.member_role ?? entry.api?.seat?.role;
  const reader = { mine: entry.api?.membership ?? null, owner: role === undefined || role === 'owner' };
  return el => madeByOther(el, reader, roster, id => { const c = data.elements.find(e => e.id === id); return typeof c?.name === 'string' ? c.name : undefined; });
}

/** The rows of the writing room's list as they are drawn; null where there is nothing to offer. `all`: the rest was asked for. */
export function toldRows(worldId: string, all: boolean, redraw: () => void = () => {}): ToldRows | null {
  if (!offeredIn(worldId)) return null;
  const told = toldEvents(getState().data.elements, id => isKeptHere(worldId, id));
  if (told.length === 0) return null;
  const shown = all ? told : told.slice(0, TOLD_SHOWN);
  const teller = tellerIn(worldId, redraw);
  return {
    rows: shown.map(el => ({ id: el.id, name: nameOrUnnamed(el, { start: true }), words: excerpt(el.description, WORDS), by: teller(el) })),
    more: told.length - shown.length, under: underLine(true),
  };
}

export function buildToldList(worldId: string, { rows, more, under }: ToldRows, showAll: () => void): HTMLElement {
  const wrap = document.createElement('section');
  wrap.className = 'atlas-writing-told';
  wrap.dataset.role = 'writing-told';
  const h = document.createElement('h2');
  h.id = 'atlas-writing-told-heading';
  h.textContent = TOLD_HEADING;
  wrap.setAttribute('aria-labelledby', h.id);
  const line = document.createElement('p');
  line.className = 'atlas-page-offer-under';
  line.textContent = under;
  const list = document.createElement('ul');
  rows.forEach((r, i) => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'atlas-writing-story-name';
    name.id = `atlas-writing-told-${i}`;
    name.dir = 'auto';
    name.textContent = r.name;
    const words = document.createElement('span');
    words.className = 'atlas-writing-story-words';
    words.dir = 'auto';
    words.textContent = r.words;
    const text = document.createElement('div');
    text.append(name, ' ', words);
    if (r.by) {
      const by = document.createElement('span');
      by.className = 'atlas-writing-told-by';
      by.textContent = `by ${inText(r.by)}`;
      text.append(' ', by);
    }
    const go = goOnButton(r.id, worldId);
    go.setAttribute('aria-describedby', name.id);
    li.append(text, go);
    list.appendChild(li);
  });
  wrap.append(h, line, list);
  if (more > 0) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'atlas-btn-link atlas-writing-stories-more';
    b.dataset.role = 'writing-told-more';
    b.textContent = `+${more} more`;
    b.addEventListener('click', showAll);
    wrap.appendChild(b);
  }
  return wrap;
}

/** Test seam. */
export function resetToldForTests(): void {
  going.clear();
}
