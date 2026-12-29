/**
 * An element's page that has just begun, drawn (Atlas 1.149.0): what one opening of the page remembers, its
 * Description as a box that stands open, the lines that say how it belongs, each a tick that writes at once,
 * and Show all fields at the foot. The rules are `core/short-page.ts`; `element-detail.ts` places the parts.
 *
 *   The box has no Save: leaving it writes, one field, only when the text changed. What is typed lives in
 *   memory by world and element until it is written, so a redraw, another element or a refused write loses
 *   none of it; Escape gives back what the world holds.
 *
 *   The ticks and the box may be pressed while the page waits to redraw (`LIVE`): each reads the world as it
 *   is at the press, never the element it was drawn with.
 */

import type { Element } from '../core/types';
import { getState } from '../core/state';
import { getActiveStore } from '../core/active-store';
import { markEscapeOwned } from '../core/escape-mark';
import { pressOncePerKey } from '../core/dom-utils';
import { nameOrUnnamed } from '../core/type-words';
import { sameStored } from '../core/strand-journey';
import { replacesWords } from '../core/strand-ties';
import {
  belongKey, belongLines, belongNames, belongSentence, belongTitle, belongView, belongWords, hasLittle, type BelongLine,
} from '../core/short-page';
import { fieldHint } from '../editor/field-hint';
import { isKeptHere } from '../sync/sync-attach';
import { afterPress } from '../ui/press';
import { editStrandElement } from '../ui/strand-write';
import { pressTie } from '../ui/strand-three-write';
import { toastManager } from '../ui/toast-manager';
import { isFieldFilled } from './filled-fields';
import { promiseRow } from './home-three-acts';
import { wayGroup, wayRow } from './home-three-card';
// view-only-ok: a page opens short only where this person may write (`mayOpenShort`), and each write asks again in storeFor.

/** On what may be pressed while the page's redraw waits. */
export const LIVE = 'data-live-press';
const KEY = 'data-strand-key';
const CONFIRM = 'belong:confirm';
const SHOW_ALL = 'belong:show-all';
export const HIDE_AGAIN = 'belong:hide-empty';

/** Elements whose every field somebody asked for in this session: their pages open whole from then on. */
const shownWhole = new Set<string>();

/** What is typed in a box and not written yet; `base`: the stored value it was typed over. */
interface BoxDraft { text: string; base: unknown }
const drafts = new Map<string, BoxDraft>();
/** One save of a box at a time, each against what the one before it left. */
const saves = new Map<string, Promise<void>>();
/** A phone puts a page away, or a tab is closed, with the focus still in the box: what is typed is written then. */
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  for (const key of drafts.keys()) { const at = key.indexOf('|'); void saveBox(key.slice(0, at), key.slice(at + 1)); }
});
const draftKey = (worldId: string, id: string): string => `${worldId}|${id}`;

/** One opening of an element's page: read once, and kept until another element is opened. */
export interface PageVisit {
  worldId: string;
  id: string;
  little: boolean;
  /** Null until Show all fields is pressed in this opening; then the fields that stood above the press, which stay there. */
  lead: ReadonlySet<string> | null;
  /** Description was empty as the page opened: it stands as a box until the page is left. */
  box: boolean;
  /** Null until the world is read. */
  lines: BelongLine[] | null;
  /** Fields of this element a tick filled: the tick says them, so no row comes for them under the hand. */
  ticked: Set<string>;
  /** Ticks pressed and not landed yet. */
  pending: Map<string, boolean>;
  /** A Location that would take another's place, said and waiting for its second press. */
  ask: { line: BelongLine; words: string } | null;
  said: string;
  queue: Promise<void>;
  /** What takes the focus at the next draw. */
  focus: string | null;
  repaint: () => void;
}

export function openVisit(worldId: string, el: Element): PageVisit {
  return {
    worldId, id: el.id, little: hasLittle(el) && !shownWhole.has(el.id), lead: null,
    box: !isFieldFilled(el, 'description') || drafts.has(draftKey(worldId, el.id)),
    lines: null, ticked: new Set(), pending: new Map(), ask: null, said: '', queue: Promise.resolve(), focus: null, repaint: () => {},
  };
}

/** For tests: nothing typed, and no page asked for whole. */
export function resetShortPagesForTests(): void {
  shownWhole.clear();
  drafts.clear();
  saves.clear();
}

/** The part of a short page that has the focus, by its key, so the redraw that takes it away gives it back. */
export function shortFocus(root: HTMLElement): string | null {
  const a = document.activeElement;
  return a instanceof HTMLElement && root.contains(a) && a.closest(`[${LIVE}]`) ? a.getAttribute(KEY) : null;
}

export function giveShortFocus(root: HTMLElement, key: string | null): void {
  const el = key ? [...root.querySelectorAll<HTMLElement>(`[${KEY}]`)].find(x => x.getAttribute(KEY) === key) : undefined;
  el?.focus({ preventScroll: true });
}

// ---- Description ----

/** Write what is typed, when it differs from what it was typed over; a text of spaces alone is none. */
function saveBox(worldId: string, id: string): Promise<void> {
  const key = draftKey(worldId, id);
  const next = (saves.get(key) ?? Promise.resolve()).then(async () => {
    const d = drafts.get(key);
    if (!d) return;
    const text = d.text;
    const value = text.trim() === '' ? null : text;
    if (sameStored(value, d.base)) { drafts.delete(key); return; }
    const out = await editStrandElement(worldId, id, { description: value }, { description: d.base });
    if (out === 'wrote') {
      // Typed on while it was written: the rest is typed over what now stands there.
      if (d.text === text) drafts.delete(key); else d.base = value;
    } else if (out === 'moved') {
      const now = await getActiveStore()?.getElement(id).catch(() => null);
      if (!now) return;
      d.base = now.description;
      toastManager.info(`${nameOrUnnamed(now, { start: true })} changed meanwhile, so what you typed is not saved. It is still in the box: leave the box again to save it.`);
    }
  });
  saves.set(key, next);
  return next;
}

/** Description, standing open to write in: it keeps its height, and takes no focus by itself. */
export function buildDescriptionBox(v: PageVisit, el: Element): HTMLElement {
  const key = draftKey(v.worldId, v.id);
  const row = document.createElement('div');
  row.className = 'atlas-field atlas-short-description';
  row.dataset.field = 'description';
  row.setAttribute(LIVE, '');
  const label = document.createElement('label');
  label.className = 'atlas-field-label atlas-field-label-clickable';
  label.textContent = 'Description';
  const hint = fieldHint(el.type, 'description');
  if (hint) label.title = hint;
  const text = document.createElement('textarea');
  text.className = 'atlas-textarea atlas-short-text';
  text.id = `atlas-short-description-${v.id}`;
  label.htmlFor = text.id;
  const words = (raw: unknown): string => (typeof raw === 'string' ? raw : '');
  const shown = el.description as unknown;
  text.value = drafts.get(key)?.text ?? words(shown);
  /** What the world held when this box last showed it: the text itself once a save of it landed. */
  let base = shown;
  text.addEventListener('input', () => {
    const d = drafts.get(key);
    if (d) d.text = text.value; else drafts.set(key, { text: text.value, base });
  });
  text.addEventListener('blur', () => {
    const typed = text.value;
    void saveBox(v.worldId, v.id).then(() => { if (!drafts.has(key)) base = typed.trim() === '' ? null : typed; });
  });
  text.addEventListener('keydown', e => {
    const d = drafts.get(key);
    if (e.key !== 'Escape' || !d) return;
    e.preventDefault();
    markEscapeOwned(e);
    drafts.delete(key);
    base = d.base;
    text.value = words(base);
  });
  row.append(label, text);
  return row;
}

// ---- How it belongs ----

const byIdNow = (): Map<string, Element> => new Map(getState().data.elements.map(e => [e.id, e] as const));

/** A press on a tick, at its turn: the promise where a Location would lose its place, else the write. */
async function runTick(v: PageVisit, line: BelongLine, on: boolean, promised: string | null): Promise<void> {
  const key = belongKey(line);
  const landed = (): void => {
    if (v.pending.get(key) === on) v.pending.delete(key);
    afterPress(() => v.repaint());
  };
  const byId = getState().active?.worldId === v.worldId ? byIdNow() : new Map<string, Element>();
  const view = belongView(line, v.id, byId);
  if (!view || view.now === on) { landed(); return; }
  const names = belongNames(line, v.id, byId);
  const words = on ? replacesWords(view, names, byId) : null;
  if (words && words !== promised) {
    v.ask = { line, words };
    v.focus = CONFIRM;
    landed();
    return;
  }
  const self = byId.get(v.id)!;
  if (view.onId === v.id && !isFieldFilled(self, view.field)) v.ticked.add(view.field);
  if (await pressTie(v.worldId, { view, set: on }) === 'refused') v.said = `${on ? 'Not saved' : 'Not taken away'}: ${belongSentence(line, names)}`;
  landed();
}

function press(v: PageVisit, line: BelongLine, on: boolean, promised: string | null = null): void {
  v.said = '';
  v.ask = null;
  v.pending.set(belongKey(line), on);
  v.queue = v.queue.then(() => runTick(v, line, on, promised)).catch(err => { console.error('[element-detail] a tie failed:', err); });
}

/** The lines of this opening, read from the world the first time it is whole; null while there are none. */
export function buildBelong(v: PageVisit, el: Element): HTMLElement | null {
  const s = getState();
  if (v.lines === null && !s.data.loading) {
    v.lines = belongLines(el, s.data.elements, s.registry.worlds.find(w => w.id === v.worldId), id => isKeptHere(v.worldId, id));
  }
  if (!v.lines?.length) return null;
  const block = document.createElement('div');
  block.className = 'atlas-belong';
  block.dataset.role = 'belong';
  block.setAttribute(LIVE, '');
  const paint = (): void => {
    const byId = byIdNow();
    const self = byId.get(v.id);
    if (!self) return;
    const had = shortFocus(block);
    // Whoever has gone on to type or press elsewhere keeps the focus.
    const free = had !== null || document.activeElement === document.body || document.activeElement === null;
    const { set, legend } = wayGroup();
    legend.textContent = belongTitle(self);
    for (const line of v.lines!) {
      const view = belongView(line, v.id, byId);
      if (!view) continue;
      const key = belongKey(line);
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = v.pending.get(key) ?? view.now;
      box.disabled = v.ask !== null;
      box.setAttribute('data-tie', line.tie);
      box.setAttribute('data-tie-to', line.otherId);
      box.setAttribute(KEY, `belong:${key}`);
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
    const back = (): void => { v.ask = null; v.focus = `belong:${belongKey(ask!.line)}`; };
    block.replaceChildren(set, said, ...(ask ? [promiseRow({
      lines: [ask.words], press: 'Change', key: 'belong',
      go: () => { back(); press(v, ask.line, true, ask.words); paint(); },
      cancel: () => { back(); paint(); },
    })] : []));
    // The page takes the focus itself while it draws the block; here it is the block's own redraw.
    if (block.isConnected) {
      if (free) giveShortFocus(block, v.focus ?? had);
      v.focus = null;
    }
  };
  v.repaint = paint;
  paint();
  return block.querySelector('[data-tie]') ? block : null;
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
 * The page's own press (Hide the empty fields) where Show all fields just stood: a second press of a double
 * press, or a key held down, lands on it and was never meant, and it writes a setting.
 */
export function standInForShowAll(line: HTMLElement): HTMLElement {
  const btn = line.querySelector('button')!;
  line.classList.add('atlas-short-foot');
  line.setAttribute(LIVE, '');
  btn.setAttribute(KEY, HIDE_AGAIN);
  pressOncePerKey(btn);
  line.addEventListener('click', e => { if (e.detail > 1) e.stopPropagation(); }, true);
  return line;
}
