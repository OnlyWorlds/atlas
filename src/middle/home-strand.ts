/**
 * Home's Strand tab (the strand profile; Atlas 1.114, the journey since 1.120.0): the tab head, the focus
 * and the rows' hold for a strand of either form, and the panel of a strand of five (a three's, and the
 * empty world's, is `home-three.ts`): a short journey in the designer's grid. The story across the top; the Event and the main character on the
 * left, their places on the right, the joining words between. A filled box is always drawn; the one
 * slot asked for next is drawn as its card (a name and a text, `home-strand-card.ts`); the story's box
 * says in two lines how the parts join (`home-strand-box.ts`).
 *
 *   The tab head ("Picture" / "Strand") is decided once per Home opening (`StrandHeadLatch`): today's
 *   `strandTabShows`, and the world holds a counted element outside the strand's five bodies or the
 *   strand is whole. Nothing made during the visit adds or removes it. With no head the strand draws
 *   alone. With a head, the default is Strand when it holds anything, or when a small world is offered all
 *   it holds (1.144.0), else Picture, and a world's
 *   first draw in a session records its tab as if pressed (kept per world in memory, never stored).
 *
 *   The reveal (R2): a five asks only its Character and one Location (1.144.0, `fiveAsks`); the asked slot
 *   is the first of them this reader may write and has not set aside with "Skip for now" (a skipped slot's cell offers "Add <slot>"); the frame's
 *   Pick on Home asks its slot out of order. Every write is `ui/strand-write.ts`, through `run`.
 *
 *   After a write the focus goes to the next card's first field (a story's text, any other's Name), else the box written, else the whole line,
 *   scrolled into view; never to the page. Whoever was just made stays in sight with it (`scrollAfterMake`).
 */

import { navigate, worldHash } from '../core/router';
import { isCoarsePointer } from '../core/pointer';
import { getState } from '../core/state';
import { anySlotWritable, isStrandKeeper, maySetSlot, strandBegun, STRAND_SLOTS, type StrandSlot } from '../core/strand';
import { askedSlot, countedOutsideStrand, fiveAsks, strandWhole, JOIN_NOW, JOIN_PLACE, SLOT_WORD } from '../core/strand-journey';
import { worldEmptyForPath } from '../core/guide-path';
import {
  askSlot, caretKey, closeStart, dropEditDraftsNotOn, flightKey, flying, forcedSlot, giveStoryBack, holdsStory, isSkipped, memory, resetStrandMemoryForTests, strandContext,
  type AnySlot, type HomeTab, type StrandContext,
} from './home-strand-model';
import { act, holdActs, stampOf as stampNow, type StrandPanelOptions } from './home-strand-acts';
import { buildEditCard, buildMakeCard } from './home-strand-card';
import { buildFilledBox, buildSameLine, buildWholeLine } from './home-strand-box';
import { resetSameOne } from './home-same-one';
import { buildStrandLine, withLine, holdStrandLines, resetLineHold } from './home-strand-room';
import { buildThreePanel } from './home-three';
import { buildThreeCard } from './home-three-card';
import { GO_ON_KEY, sayWhatWaits } from './home-story-waits';
import { resetMapQuestion } from './home-map-question';
import { holdsOnlyFirst } from './home-three-acts';
import { scrollAfterMake, scrollForStart } from './home-scroll';

export { SLOT_WORD } from '../core/strand-journey';
export { strandContext, type HomeTab, type StrandContext } from './home-strand-model';
export { drawnFor, pickRows, rawHeld, rawWords, type StrandPanelOptions } from './home-strand-acts';

/** What a person reads for the strand: the tab and the heading. The word itself stays in the code, the address and the standard's key. */
export const HOW_IT_BEGAN = 'How it began';

export const READ_ONLY_LINE = 'The owner and co-builders choose what the world begins with.';

/** S3, G16: a tab when the world has a strand, whatever it began with, or when some slot is writable here. */
export function strandTabShows(worldId: string, c: StrandContext | null = strandContext(worldId)): boolean {
  if (!c) return false;
  return strandBegun(c.strand) || anySlotWritable(c.entry, c.meta, c.strand, c.byId);
}

/**
 * R1: the tab head, as a Home opening decides it: `strandTabShows`, and a counted element outside the
 * strand's five bodies or all five filled.
 */
export function strandHeadShows(c: StrandContext): boolean {
  return strandTabShows(c.worldId, c) && (countedOutsideStrand(c.all, c.kept, c.strand) || strandWhole(c.strand));
}

/** What a Home opening draws: the strand with its tab head, the strand alone, or the picture alone. */
export type HomeShape = 'head' | 'alone' | 'picture';

/** R1 whole: no strand to show here, the picture; else the head when it is earned, else the strand alone. */
export function homeShapeOf(c: StrandContext): HomeShape {
  if (!strandTabShows(c.worldId, c)) return 'picture';
  return strandHeadShows(c) ? 'head' : 'alone';
}

/**
 * R1's latch: one per Home opening (Home's mount). The first loaded reading of a world decides the whole
 * shape for the visit, `strandTabShows` included (the code gate's C3): a make, a pull giving or taking
 * the strand, or a role kept by the first round changes nothing; another world, or Home opened again,
 * reads afresh. The whole line's Picture shows the head on a press (`reveal`).
 */
export class StrandHeadLatch {
  private worldId: string | null = null;
  private shape: HomeShape = 'picture';
  constructor(private readonly onReveal: () => void = () => {}) {}
  read(c: StrandContext): HomeShape {
    if (this.worldId !== c.worldId) {
      this.worldId = c.worldId;
      this.shape = homeShapeOf(c);
    }
    return this.shape;
  }
  reveal(worldId: string): void {
    if (this.worldId !== worldId || this.shape !== 'alone') return;
    this.shape = 'head';
    this.onReveal();
  }
}

let currentLatch: StrandHeadLatch | null = null;

/** Home opened: its latch for this visit, and the rows' and the lines' held heights let go (W5, G2). */
export function openHeadLatch(onReveal: () => void): StrandHeadLatch {
  currentLatch = new StrandHeadLatch(onReveal);
  rowHold = null;
  memory.threeTop = null;
  resetLineHold();
  resetMapQuestion();
  resetSameOne();
  return currentLatch;
}

/** Test seam: the open Home's head shown, as the whole line's Picture shows it (a spec of the grid on an empty world). */
export function showStrandHeadForTests(): void {
  const w = getState().active?.worldId;
  if (w) currentLatch?.reveal(w);
}

/** The tab chosen for this world: the first draw in a session is recorded as if pressed (G13). */
export function chosenTab(worldId: string, c: StrandContext | null = strandContext(worldId)): HomeTab {
  let t = memory.tabs.get(worldId);
  if (!t) {
    // A world with nothing in it yet opens on Strand. Not recorded: once the world holds something made
    // elsewhere, the next draw reads it afresh; a press on a tab is recorded as always.
    const begun = !!c && strandBegun(c.strand);
    if (!begun && worldEmptyForPath()) return 'strand';
    // A small world offered all it holds opens where the offer stands (1.144.0); one that holds more, on its Picture.
    // And a story that was being written when the page was left is on its Strand.
    giveStoryBack(worldId);
    t = begun || (c && holdsOnlyFirst(c)) || (holdsStory(worldId, 'opener') && strandTabShows(worldId, c)) ? 'strand' : 'picture';
    memory.tabs.set(worldId, t);
  }
  return t;
}

/** The whole line's Picture: the Picture tab chosen, as a press on the tab records it. */
export function choosePicture(worldId: string): void {
  memory.tabs.set(worldId, 'picture');
}

/**
 * Home drew its picture with no tab head (no strand and nothing writable here, G16): recorded as the
 * Picture tab if nothing is yet, so a strand pulled later never takes the picture from under the
 * person (C4).
 */
export function notePictureShown(worldId: string): void {
  if (worldEmptyForPath()) return;
  if (!memory.tabs.has(worldId)) memory.tabs.set(worldId, 'picture');
}

/** Home on the Strand tab (S7's Open it, S8's Pick on Home): with `slot`, that slot asked, the caret in its card. */
export function openStrandTab(worldId: string, slot?: AnySlot): void {
  memory.tabs.set(worldId, 'strand');
  if (slot) {
    askSlot(worldId, slot);
    memory.askFocus = { worldId, key: caretKey(slot) };
  } else memory.askFocus = { worldId, key: 'tab-strand' };
  navigate(worldHash(worldId));
}

// ---- Focus across Home's redraws ----

/** The strand control holding the focus in `root`, by its key, before a redraw takes it. */
export function strandFocusKey(root: HTMLElement): string | null {
  const a = document.activeElement;
  if (!(a instanceof HTMLElement) || !root.contains(a)) return null;
  return a.closest<HTMLElement>('[data-strand-key]')?.getAttribute('data-strand-key') ?? null;
}

/** A key for a selector: the browser's escape where there is one (jsdom has no `CSS`); the keys are Atlas's own words. */
const cssEscape = (s: string): string => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&'));

const panelFirst = (root: ParentNode): HTMLElement | null =>
  root.querySelector<HTMLElement>('[data-role="home-strand"] input:not([type="hidden"]), [data-role="home-strand"] textarea, [data-role="home-strand"] button');

/** A slot's cell: a three keeps its story or its Event in the one cell `opener`. */
function slotCell(root: ParentNode, slot: string): HTMLElement | null {
  const at = (s: string): HTMLElement | null => root.querySelector<HTMLElement>(`[data-role="home-strand"] [data-slot="${cssEscape(s)}"]`);
  return at(slot) ?? (slot === 'narrative' || slot === 'event' ? at('opener') : null);
}

/** The journey's next stop after a write on `slot` (S10): the asked card's first field (a story's text, any other's Name), else the box, else the whole line. */
function nextStop(root: ParentNode, slot: string): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-role="strand-card"][data-mode="make"] :is([data-field="name"], [data-field="text"])')
    ?? root.querySelector<HTMLElement>(`[data-strand-key="${cssEscape(slot)}:open"]`)
    ?? slotCell(root, slot)?.querySelector<HTMLElement>('[data-box] [data-strand-key$=":open"]')
    ?? root.querySelector<HTMLElement>('[data-role="strand-whole"]')
    // Skip for now on the last card it could ask: the slot's own "Add" that just appeared (the code gate's C5).
    ?? root.querySelector<HTMLElement>(`[data-strand-key="${cssEscape(slot)}:add"]`)
    ?? panelFirst(root);
}

/** The box a write just filled, by the key its focus was asked with: a slot's own, or the one another Character is listed in. */
function madeBox(root: ParentNode, ask: string, target: HTMLElement): HTMLElement | null {
  if (ask.startsWith('next:')) return slotCell(root, ask.slice(5))?.querySelector<HTMLElement>('[data-box]') ?? null;
  return ask.startsWith('second:open:') ? target.closest<HTMLElement>('[data-box]') : null;
}

/** After a draw: the control a press asked for, else the one that held the focus before it. */
export function settleStrandFocus(root: HTMLElement, kept: string | null): void {
  const worldId = getState().active?.worldId;
  const ask = memory.askFocus && memory.askFocus.worldId === worldId ? memory.askFocus.key : null;
  memory.askFocus = null;
  const key = ask ?? kept;
  if (!key) return;
  const firstIn = (slot: string): HTMLElement | null => {
    const cell = slotCell(root, slot);
    return cell ? cell.querySelector<HTMLElement>('[data-strand-key]') ?? null : null;
  };
  let target: HTMLElement | null;
  // What was just made is asked about first (1.185.0): on a phone the next card would take its question out of sight.
  if (key.startsWith('next:')) target = (ask ? slotCell(root, key.slice(5))?.querySelector<HTMLElement>('[data-box] > [data-role="same-one"][role="group"]') : null) ?? nextStop(root, key.slice(5));
  else if (key.startsWith('box:')) target = firstIn(key.slice(4));
  else target = root.querySelector<HTMLElement>(`[data-strand-key="${cssEscape(key)}"]`);
  // A line's link whose line has gone (its page or room opened): the box's first control (1.122.0).
  if (!target && key.startsWith('line:')) target = firstIn(key.split(':')[1] ?? '');
  // An item of a closed ⋯ (Edit here, a room door, after Back or Cancel): the ⋯ that holds it (A2).
  const menu = target?.closest<HTMLElement>('.atlas-home-strand-menu');
  if (menu?.hidden) target = menu.parentElement?.querySelector<HTMLElement>('[data-act="more"]') ?? null;
  // An asked control not drawn (no head for "tab-strand", a slot not asked): the panel's first control.
  if (!target && ask && (key.startsWith('tab-') || key.startsWith('card:'))) target = panelFirst(root);
  // A refused press whose card is gone with somebody else's story in its place: what was written is one press away.
  if (key === caretKey('opener') && target?.getAttribute('data-strand-key') !== key) target = root.querySelector<HTMLElement>(`[data-strand-key="${GO_ON_KEY}"]`) ?? target;
  if (!target) return;
  target.focus({ preventScroll: true });
  if (!ask) return;
  const made = madeBox(root, ask, target);
  const row = isCoarsePointer() && target.getAttribute('data-field') === 'name' ? root.querySelector<HTMLElement>('[data-role="strand-doors"] .is-row') : null;
  if (row) root.scrollTop += scrollForStart(root.getBoundingClientRect(), row.getBoundingClientRect(), target.getBoundingClientRect());
  else if (made) root.scrollTop += scrollAfterMake(root.getBoundingClientRect(), made.getBoundingClientRect(), target.getBoundingClientRect());
  else target.scrollIntoView?.({ block: 'nearest' });
}

// ---- The head ----

/**
 * The two tabs, one Tab stop, arrows between (automatic activation). A press records the tab and
 * asks Home to redraw (`choose`), the focus kept on the tab.
 */
export function buildStrandHead(worldId: string, chosen: HomeTab, choose: () => void): HTMLElement {
  const head = document.createElement('div');
  head.className = 'atlas-home-tabs';
  head.setAttribute('role', 'tablist');
  head.setAttribute('aria-label', 'What Home shows');
  head.setAttribute('data-role', 'home-tabs');
  const pick = (t: HomeTab): void => {
    memory.askFocus = { worldId, key: `tab-${t}` };
    if (memory.tabs.get(worldId) === t) { settleStrandFocus(head, null); return; }
    memory.tabs.set(worldId, t);
    choose();
  };
  const order: HomeTab[] = ['picture', 'strand'];
  for (const t of order) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'atlas-home-tab';
    b.id = `atlas-home-tab-${t}`;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(t === chosen));
    b.setAttribute('aria-controls', 'atlas-home-tabpanel');
    b.setAttribute('data-strand-key', `tab-${t}`);
    b.setAttribute('data-tab', t);
    b.tabIndex = t === chosen ? 0 : -1;
    b.textContent = t === 'picture' ? 'Picture' : HOW_IT_BEGAN;
    b.addEventListener('click', () => pick(t));
    b.addEventListener('keydown', e => {
      const at = order.indexOf(t);
      let next: HomeTab | null = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = order[(at + 1) % order.length];
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = order[(at + order.length - 1) % order.length];
      else if (e.key === 'Home') next = order[0];
      else if (e.key === 'End') next = order[order.length - 1];
      if (!next) return;
      e.preventDefault();
      pick(next);
    });
    head.appendChild(b);
  }
  return head;
}

/** The panel's wrapper, labelled by the chosen tab. */
export function tabPanel(chosen: HomeTab): HTMLElement {
  const panel = document.createElement('div');
  panel.className = 'atlas-home-tabpanel';
  panel.id = 'atlas-home-tabpanel';
  panel.setAttribute('role', 'tabpanel');
  panel.setAttribute('aria-labelledby', `atlas-home-tab-${chosen}`);
  panel.setAttribute('data-tabpanel', chosen);
  return panel;
}

// ---- The grid ----

/** The joining words at the head of a right-hand cell (inside the cell, never a child of the list). */
function join(words: string): HTMLElement {
  const s = document.createElement('span');
  s.className = 'atlas-home-strand-join';
  s.setAttribute('data-role', 'strand-join');
  s.textContent = words;
  return s;
}

/** The Strand panel: the designer's grid, one box asked at a time. */
export function buildStrandPanel(worldId: string, opts: StrandPanelOptions): HTMLElement {
  const section = document.createElement('section');
  section.className = 'atlas-home-strand';
  section.setAttribute('data-role', 'home-strand');
  const c = opts.context !== undefined ? opts.context : strandContext(worldId);
  if (!c) return section;
  const titled = opts.alone && opts.heading !== false;
  if (titled) {
    const h = document.createElement('h2');
    h.className = 'atlas-home-section-title';
    h.textContent = HOW_IT_BEGAN;
    section.appendChild(h);
  } else section.setAttribute('aria-label', HOW_IT_BEGAN);
  // The cards' question is the panel's first heading when nothing heads it.
  const level: 2 | 3 = opts.alone && opts.heading === false ? 2 : 3;
  const may = (slot: StrandSlot): boolean => maySetSlot(slot, c.entry, c.meta, c.strand, c.byId);
  const writable = STRAND_SLOTS.filter(may);
  if (c.form === 'three' ? !isStrandKeeper(c.entry, c.meta) : writable.length === 0) {
    const p = document.createElement('p');
    p.className = 'atlas-home-strand-note';
    p.setAttribute('data-role', 'strand-read-only');
    p.textContent = READ_ONLY_LINE;
    section.appendChild(p);
  }
  giveStoryBack(worldId);
  if (c.form === 'three') {
    buildThreePanel(section, c, opts, level);
    sayWhatWaits(section, c, opts);
    memory.storyBack.delete(worldId);
    return section;
  }
  // A part asked of a five (`askSlot`) is no start: cleared, its world asks afresh.
  closeStart(worldId);
  // An open change lets go once its slot moved (a pull, another tab, a write elsewhere).
  const o = memory.opened;
  if (o && (o.worldId !== worldId || !writable.includes(o.slot) || o.stamp !== stampNow(o.slot, c))) memory.opened = null;
  // So does the story's card over the story, drawn here only for a text that waited (`home-story-waits.ts`).
  const an = memory.another;
  if (an && (an.worldId !== worldId || !isStrandKeeper(c.entry, c.meta) || c.strand.narrative?.id !== an.id)) memory.another = null;
  if (memory.ask && (memory.ask.worldId !== worldId || memory.ask.mark !== c.mark)) memory.ask = null;
  // An Edit lets go once its box holds another element, or none.
  const ed = memory.editing;
  if (ed && (ed.worldId !== worldId || c.strand[ed.slot]?.id !== ed.id || !c.byId.get(ed.id))) memory.editing = null;
  // An Edit draft lives only while its slot holds that element (the code gate's C2).
  for (const slot of STRAND_SLOTS) dropEditDraftsNotOn(worldId, slot, c.strand[slot]?.id ?? null);
  const forced = forcedSlot(worldId);
  const asked = askedSlot(c.strand, may, s => isSkipped(worldId, s), forced === 'opener' ? null : forced);

  const grid = document.createElement('ol');
  grid.className = 'atlas-home-strand-grid';
  for (const slot of STRAND_SLOTS) grid.appendChild(cell(slot, c, opts, asked, may(slot), level));
  const sayLine = document.createElement('p');
  sayLine.className = 'atlas-home-strand-say';
  sayLine.setAttribute('data-role', 'strand-say');
  sayLine.setAttribute('role', 'status');
  section.append(grid, sayLine);
  sayWhatWaits(section, c, opts);
  memory.storyBack.delete(worldId);
  if (strandWhole(c.strand)) section.appendChild(buildWholeLine(c, opts));
  // A write in flight anywhere in the panel: every act waits (C1, D1), so no other press races it.
  if (flying(worldId)) holdActs(section);
  return section;
}

function cell(slot: StrandSlot, c: StrandContext, opts: StrandPanelOptions, asked: StrandSlot | null, writable: boolean, level: 2 | 3): HTMLElement {
  const li = document.createElement('li');
  li.className = `atlas-home-strand-cell is-${slot}`;
  li.setAttribute('data-slot', slot);
  if (memory.inFlight.has(flightKey(c.worldId, slot))) li.setAttribute('aria-busy', 'true');
  const joinWords = slot === 'location' ? JOIN_PLACE : slot === 'now' ? JOIN_NOW : null;
  const filled = c.strand[slot];
  if (filled) {
    if (slot === 'now' && c.strand.same === true) {
      li.classList.add('is-same');
      li.appendChild(buildSameLine(c, opts));
      return li;
    }
    const el = c.byId.get(filled.id);
    if (joinWords) li.appendChild(join(joinWords));
    const ed = memory.editing;
    if (slot === 'narrative' && memory.another) li.appendChild(buildThreeCard('opener', c, 'opener', opts, level));
    else if (ed && ed.worldId === c.worldId && ed.slot === slot && el) li.appendChild(buildEditCard(slot, c, el, opts, level));
    else li.appendChild(withLine(buildFilledBox(slot, c, opts), el ? buildStrandLine(slot, el, c, opts.redraw) : null));
    return li;
  }
  if (slot === asked) {
    // 1.122.0: no join words over an asked card (its question already says them). Above the card in the
    // box's column (G11) they made the Location's card taller than the Event's card beside it, so the
    // Event make grew the row and moved the main character's box below (W5).
    li.appendChild(buildMakeCard(slot, c, opts, level));
    return li;
  }
  if (writable && isSkipped(c.worldId, slot) && fiveAsks(c.strand).includes(slot)) {
    li.classList.add('is-add');
    li.appendChild(act(`Add ${SLOT_WORD[slot].toLowerCase()}`, `${slot}:add`, () => {
      askSlot(c.worldId, slot);
      memory.askFocus = { worldId: c.worldId, key: `card:${slot}:name` };
      opts.redraw();
    }, 'atlas-btn-link atlas-home-strand-quiet'));
    return li;
  }
  // Nothing asked here yet: the cell keeps its place in the grid, and takes none in one column.
  li.classList.add('is-empty');
  li.setAttribute('aria-hidden', 'true');
  return li;
}

// ---- W5: a card's row never gets shorter within a visit; a box's lets go with its press (1.125.39) ----

/**
 * The grid's rows as this visit to Home has drawn them (1.121.2): per cell, the tallest it stood while a
 * filled box lay below it, read at the grid's width. A card giving way to a shorter box (the Event's card
 * beside the Location's, a Location's card) would shorten its row and lift every filled box below; the
 * cell keeps that height instead, so no filled box moves when another is made. A row may still grow. Read
 * only where a filled box lies below, so the story's card never holds its row once it is a box, and the
 * last row never holds. Let go at Home's next opening, another world or another width; never stored. One
 * column holds nothing (the stylesheet), where each make draws the next card above the boxes anyway.
 */
let rowHold: { worldId: string; width: number; tallest: Map<string, number> } | null = null;

const HOLD_VAR = '--strand-hold';

function strandGridIn(root: ParentNode): HTMLElement | null {
  const g = root.querySelector<HTMLElement>('[data-role="home-strand"] .atlas-home-strand-grid');
  return g && g.isConnected ? g : null;
}

/**
 * After Home's draw: each cell held at its tallest this visit (the stylesheet reads it as a min-height),
 * then the draw read. A draw while a write runs is read too: its card keeps the Pick it had when pressed
 * (`pickAtPress`), so it stands as tall as it did, never a passing height.
 */
export function holdStrandRows(root: ParentNode, worldId: string): void {
  const grid = strandGridIn(root);
  if (!grid) return;
  const width = grid.getBoundingClientRect().width;
  if (width <= 0) return;
  // The lines in the boxes keep their tallest height too, at every width, one column included (G2).
  holdStrandLines(grid, worldId, width);
  if (!rowHold || rowHold.worldId !== worldId || Math.abs(width - rowHold.width) > 0.5) rowHold = { worldId, width, tallest: new Map() };
  const cells = [...grid.querySelectorAll<HTMLElement>(':scope > .atlas-home-strand-cell')];
  // Whole (1.122.0, the lead's ruling): nothing is left to ask, so no make can move a box any more; the
  // rows let go of what they held in one settle, closing with a short transition (`is-letting-go`, none
  // under reduced motion), and hold nothing more while the strand stays whole. The lines' struts stay (G2).
  if (grid.parentElement?.querySelector(':scope > [data-role="strand-whole"]')) {
    if (rowHold.tallest.size > 0) {
      const held = rowHold.tallest;
      for (const li of cells) {
        const h = held.get(li.getAttribute('data-slot') ?? '');
        if (h) li.style.setProperty(HOLD_VAR, `${h}px`);
      }
      grid.classList.add('is-letting-go');
      void grid.offsetHeight;
      const letGo = (): void => { for (const li of cells) li.style.removeProperty(HOLD_VAR); };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(letGo); else letGo();
    }
    rowHold = { worldId, width, tallest: new Map() };
    return;
  }
  // A cell whose card has become its box lets go in the draw of the press that made it (1.125.39, the
  // designer's ruling): the band a held box left read to a stranger as a failed load. Only a card is held,
  // so what moves, moves with that one press; a card being typed in, and anything between presses, never.
  const isBox = (li: HTMLElement): boolean => !!li.querySelector('[data-box]') && !li.querySelector('[data-card-slot]');
  for (const li of cells) {
    const slot = li.getAttribute('data-slot') ?? '';
    if (isBox(li)) { rowHold.tallest.delete(slot); li.style.removeProperty(HOLD_VAR); continue; }
    const h = rowHold.tallest.get(slot);
    if (h) li.style.setProperty(HOLD_VAR, `${h}px`);
  }
  const boxTops = [...grid.querySelectorAll<HTMLElement>('[data-box]')].map(b => b.getBoundingClientRect().top);
  for (const li of cells) {
    if (isBox(li)) continue;
    const slot = li.getAttribute('data-slot');
    const r = li.getBoundingClientRect();
    if (!slot || r.height <= 0 || !boxTops.some(t => t >= r.bottom - 0.5)) continue;
    if (r.height > (rowHold.tallest.get(slot) ?? 0)) rowHold.tallest.set(slot, r.height);
  }
}

/** Test seam. */
export function resetStrandTabForTests(): void {
  resetStrandMemoryForTests();
  currentLatch = null;
  rowHold = null;
  resetLineHold();
  resetMapQuestion();
}
