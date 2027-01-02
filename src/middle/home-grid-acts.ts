/**
 * The home grid's acts (the home that grows): three ways in, one write.
 *
 *   A press (or Enter) selects a square. Whom it is tied to stands out with
 *   the lines between, and every square it could be linked to next carries a +
 *   ("lit" below); one it is tied to already carries none, and a press there
 *   looks at that one. A press on a lit square that holds (a Character onto a
 *   Location) places it there. A press on a lit square that would draw a line
 *   (a Character onto an Event) first says what it would write, with a Place
 *   button, and keeps the press: a second press on it, or Place, writes. So
 *   a browse by presses on a phone never writes a line. Between two
 *   Characters it asks for a word first (`home-grid-ask.ts`), a drop too, and
 *   no other square is lit meanwhile. A press on any other
 *   square changes the selection and writes nothing; a pair the table offers
 *   nothing for says so. A second press on the selected square opens its page
 *   (1.172.0), and an arrow on its corner says so; while a promise
 *   stands it takes the promise back and the square stays selected. Escape, a
 *   press on empty space or anywhere on Home that is no control lets go.
 *
 *   A mouse or pen drag past 4 px lifts the square and drops on the lit
 *   square under the pointer (a line pair too, at once), or springs back.
 *   Touch never drags: the page's scroll owns it, and two presses serve.
 *   Ctrl or Cmd and a press opens the element, as in the Web. A double press
 *   is its two presses: it opens once, and where the first one said or wrote a
 *   link, the second is never a press to open.
 *
 *   The grid is one Tab stop: arrows move by the grid as drawn, skipping an
 *   empty column to the next square that way; once a square is selected
 *   they move among it, whom it is tied to and its lit squares only, and Tab and Shift+Tab walk
 *   the same squares in grid order. Tab past the last, or Shift+Tab before
 *   the selected square, leaves the grid and lets go. Each lit square
 *   carries what a drop on it would write as its description.
 *
 * The selection is memory for one world, kept across the home's redraws.
 */

import { GRID_WORDS, tieWords } from './home-grid-ties';
import { markEscapeOwned } from '../core/escape-mark';
import type { AskEnd } from './home-grid-ask';
import { afterPress } from '../ui/press';

export interface ActsOptions {
  worldId: string;
  /** The squares `id` can be dropped on (P4, P5, P8 already applied). */
  targetsOf(id: string): string[];
  /** The squares a link already joins to `id`: they stand out with their lines while it is selected; the lit ones are the offer. */
  linkedTo(id: string): string[];
  /** What a drop of `from` on the lit `to` would write: its promise, and whether one square holds the other. */
  writeOf(from: string, to: string): { promise: string; holds: boolean; asks?: boolean } | null;
  /** The sentence for a pair the table offers no link for at all ("Mira and Ilse cannot be linked by placing"), else null. */
  cannotLink(from: string, to: string): string | null;
  /** Say a line under the grid (null: the card's own line again); with `place`, a Place button that writes. */
  say(text: string | null, place?: () => void): void;
  drop(from: string, to: string): void;
  /** Ask for the word between two people, in the line a promise is said in; `still`: a press there belongs to the one that asked; `ended` says how that line went. Returns leaving it. */
  ask?(from: string, to: string, still: (t: Node) => boolean, ended: (how: AskEnd) => void): () => void;
  open(id: string): void;
  /** The selection changed (null: none), for the card's Open line. */
  onSelect(id: string | null): void;
}

let selected: { worldId: string; id: string } | null = null;
/** A line target's first press: its promise said, the write waiting for a second press or Place. */
let pending: { worldId: string; from: string; to: string; asks?: boolean } | null = null;
let focusId: string | null = null;
/**
 * A page was opened from the picture: the rest of a quick pair, landing on the grid still on screen, opens nothing more,
 * and whoever comes back finds nobody lit, or a press to look at somebody would place the one lit before.
 */
let opened = false;
/** The press before took a promise back: the rest of its quick pair opens nothing. */
let tookBack = false;
/** The line under the picture opened the one lit. */
export function openedFromPicture(): void { opened = true; }
/** On no account a press on empty space: what answers a press by itself. */
const CONTROLS = 'a, button, input, select, textarea, label, summary, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"]), [contenteditable="true"], .is-press';
let describedSeq = 0;

export function selectedIn(worldId: string): string | null {
  return selected && selected.worldId === worldId ? selected.id : null;
}

const DRAG_PX = 4;
const DOUBLE_MS = 500;
const ENTER_OPENS = 'Enter opens its page';
/** Whom the pressed one is tied to, for whoever hears the picture. */
const tiedLine = (names: readonly string[]): string => (names.length === 0 ? '' : `Tied to ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`}. `);
const nameIn = (cell: HTMLElement): string => cell.querySelector('.atlas-home-grid-name')?.textContent ?? '';
/** As it is heard: the eye on its corner in a word. */
const heard = (cell: HTMLElement): string => (cell.hasAttribute('data-hidden') ? `${nameIn(cell)}, hidden` : nameIn(cell));

interface CellPos { id: string; line: number; pos: number; row: number; el: HTMLElement }

function cellsOf(host: HTMLElement): CellPos[] {
  return [...host.querySelectorAll<HTMLElement>('[data-grid-id]')].map(el => ({
    id: el.getAttribute('data-grid-id')!,
    line: Number(el.getAttribute('data-line')),
    pos: Number(el.getAttribute('data-pos')),
    row: Number(el.getAttribute('data-row')),
    el,
  }));
}

/** Grid order: line by line, row by row, left to right (never the order the squares were added in). */
const gridOrder = (a: CellPos, b: CellPos): number => a.line - b.line || a.row - b.row || a.pos - b.pos;

/** The next square from `from` in a direction, by the grid as drawn: rows count down a line, then the next line. */
function step(cells: CellPos[], from: CellPos, key: string): CellPos | null {
  const y = (c: CellPos): number => c.line * 1000 + c.row;
  const candidates = cells.filter(c => c.id !== from.id && (
    key === 'ArrowRight' ? y(c) === y(from) && c.pos > from.pos
      : key === 'ArrowLeft' ? y(c) === y(from) && c.pos < from.pos
        : key === 'ArrowDown' ? y(c) > y(from)
          : y(c) < y(from)));
  if (!candidates.length) return null;
  const score = (c: CellPos): number => key === 'ArrowRight' || key === 'ArrowLeft'
    ? Math.abs(c.pos - from.pos)
    : Math.abs(y(c) - y(from)) * 100 + Math.abs(c.pos - from.pos);
  return candidates.sort((a, b) => score(a) - score(b))[0];
}

/** Wire a freshly drawn grid. Returns its unwire. */
export function wireGridActs(host: HTMLElement, opts: ActsOptions): () => void {
  if (opened || (selected && selected.worldId !== opts.worldId)) { const was = selected; selected = null; opened = false; if (was) opts.onSelect(null); }
  const cells = cellsOf(host);
  if (selected && !cells.some(c => c.id === selected!.id)) { selected = null; opts.onSelect(null); }
  const byId = new Map(cells.map(c => [c.id, c] as const));

  // The lit squares' descriptions (what Enter or a drop there writes), hidden, read by `aria-describedby`.
  const notes = document.createElement('div');
  notes.hidden = true;
  notes.setAttribute('data-grid-promises', '');
  host.appendChild(notes);
  const prefix = `atlas-grid-promise-${++describedSeq}`;

  // The selected square has more to show: an arrow on its corner, over what is there, so nothing moves.
  /** The + on a square the selected one could be linked to. */
  const offer = (): HTMLElement => {
    const s = document.createElement('span');
    s.className = 'atlas-home-grid-offer';
    s.setAttribute('aria-hidden', 'true');
    s.textContent = '+';
    return s;
  };
  const more = document.createElement('span');
  more.className = 'material-symbols-outlined atlas-home-grid-more';
  more.setAttribute('aria-hidden', 'true');
  more.textContent = 'chevron_right';

  /** What a + stands on: whom it could be linked to, and isn't tied to yet. A drag still goes wherever something holds. */
  const offersOf = (id: string): string[] => { const tied = new Set(opts.linkedTo(id)); return opts.targetsOf(id).filter(x => !tied.has(x)); };

  const paint = (): void => {
    const sel = selectedIn(opts.worldId);
    const lit = new Set(sel && !pending?.asks ? offersOf(sel) : []);
    const linked = new Set(sel ? opts.linkedTo(sel).filter(id => byId.has(id)) : []);
    const asked = sel && pending?.asks ? pending.to : null;
    notes.innerHTML = '';
    cells.forEach((c, i) => {
      c.el.classList.toggle('is-selected', c.id === sel);
      c.el.classList.toggle('is-target', lit.has(c.id));
      c.el.classList.toggle('is-linked', linked.has(c.id) || c.id === asked);
      c.el.classList.toggle('is-pending', !!pending && pending.worldId === opts.worldId && pending.to === c.id);
      c.el.setAttribute('aria-pressed', String(c.id === sel));
      const square = c.el.querySelector('.atlas-home-grid-square');
      const mark = square?.querySelector('.atlas-home-grid-offer');
      if (lit.has(c.id) && !mark) square?.appendChild(offer()); else if (!lit.has(c.id)) mark?.remove();
      const promise = sel && lit.has(c.id) ? opts.writeOf(sel, c.id)?.promise : null;
      if (promise) {
        const note = document.createElement('span');
        note.id = `${prefix}-${i}`;
        note.textContent = promise;
        notes.appendChild(note);
        c.el.setAttribute('aria-describedby', note.id);
      } else if (c.id === sel && !pending) {
        const note = document.createElement('span');
        note.id = `${prefix}-${i}`;
        note.textContent = tiedLine([...linked].map(id => heard(byId.get(id)!.el))) + ENTER_OPENS;
        notes.appendChild(note);
        c.el.setAttribute('aria-describedby', note.id);
      } else if (sel && linked.has(c.id)) {
        const note = document.createElement('span');
        note.id = `${prefix}-${i}`;
        note.textContent = `Tied to ${nameIn(byId.get(sel)!.el)}`;
        notes.appendChild(note);
        c.el.setAttribute('aria-describedby', note.id);
      } else c.el.removeAttribute('aria-describedby');
    });
    const at = sel ? byId.get(sel)?.el.querySelector('.atlas-home-grid-square') : null;
    if (at) at.appendChild(more); else more.remove();
    // Its own lines stand out, so the lit squares do not read as the linked ones.
    for (const line of host.querySelectorAll('[data-ends]')) {
      const ends = line.getAttribute('data-ends')!.split(' ');
      line.classList.toggle('is-own', !!sel && ends.includes(sel) && ends.some(id => linked.has(id)));
    }
    host.classList.toggle('has-selection', !!sel);
    showWords();
  };
  /** The words on a line stand at rest where they have room, and always while one of its two is pressed, under the pointer or with the focus. */
  let over: string | null = null;
  let onKeys: string | null = null;
  const words = host.querySelector('[data-tie-ends]') ? tieWords(host) : null;
  function showWords(): void {
    words?.show(new Set([selectedIn(opts.worldId), over, onKeys].flatMap(id => id ?? [])));
  }
  const wordsAgain = (): void => words?.again();
  // The words take no press and no pointer, so a square under one stays whole to the hand: the grid says what they say in full.
  const onOverWord = (e: MouseEvent): void => {
    const said = words?.saidAt(e.clientX, e.clientY) ?? '';
    if (said === (host.getAttribute('title') ?? '')) return;
    if (said) host.title = said; else host.removeAttribute('title');
  };
  if (words) {
    host.addEventListener(GRID_WORDS, wordsAgain);
    host.addEventListener('mousemove', onOverWord);
  }
  if (words) for (const c of cells) {
    c.el.addEventListener('mouseenter', () => { over = c.id; showWords(); });
    c.el.addEventListener('mouseleave', () => { over = null; showWords(); });
    c.el.addEventListener('focus', () => { onKeys = c.id; showWords(); });
    c.el.addEventListener('blur', () => { onKeys = null; showWords(); });
  }
  const roving = (): void => {
    const keep = cells.find(c => c.id === focusId) ?? cells.find(c => c.id === selectedIn(opts.worldId)) ?? cells[0];
    for (const c of cells) c.el.tabIndex = c === keep ? 0 : -1;
  };
  /** A promise or a note said under the grid by a press: it lasts until the press changes. */
  let speaking = false;
  /** Leaves the line that asks for a word between two people, while it stands. */
  let leaveAsk: (() => void) | null = null;
  const speak = (text: string, placeIt?: () => void): void => { speaking = true; opts.say(text, placeIt); };
  /** Take back what a press said (any change of the press, Escape, any act). */
  const hush = (): void => {
    // The line that asks ends by its own road: what is typed in it is written, not wiped.
    leaveAsk?.();
    if (!pending && !speaking) return;
    pending = null;
    speaking = false;
    opts.say(null);
  };
  const select = (id: string | null): void => {
    hush();
    selected = id ? { worldId: opts.worldId, id } : null;
    paint();
    opts.onSelect(id);
  };
  const place = (from: string, to: string): void => {
    select(null);
    opts.drop(from, to);
  };
  /** A line target's first press: the promise and Place, the press kept. */
  const promise = (from: string, to: string, text: string): void => {
    pending = { worldId: opts.worldId, from, to };
    speak(text, () => place(from, to));
    paint();
  };
  /** A quick pair is one press: its second half is no press elsewhere. */
  let askedAt = 0;
  const sameAsk = (t: Node, to = pending?.asks ? pending.to : ''): boolean => performance.now() - askedAt < DOUBLE_MS && !!byId.get(to)?.el.contains(t);
  /** Two people: the line that asks for their word, the press kept while it stands. */
  const ask = (from: string, to: string): void => {
    if (!opts.ask) return;
    if (speaking) hush();
    pending = { worldId: opts.worldId, from, to, asks: true };
    askedAt = performance.now();
    paint();
    let over = false;
    const leave = opts.ask(from, to, t => sameAsk(t, to), how => {
      over = true;
      leaveAsk = null;
      // A press elsewhere is still on its way: it finds the line as it was, and looks at whom it is made on.
      if (how === 'press') { afterPress(() => { if (!leaveAsk && pending?.asks) { pending = null; paint(); } }); return; }
      pending = null;
      // The press is let go, so that what was written is said, with its Undo.
      if (how === 'wrote' || how === 'left-word') { selected = null; opts.onSelect(null); }
      paint();
      if (how === 'let-go') { focusId = to; roving(); byId.get(to)?.el.focus({ preventScroll: true }); }
    });
    leaveAsk = over ? null : leave;
  };
  const press = (id: string): void => {
    const sel = selectedIn(opts.worldId);
    if (sel === id) {
      // A promise stands: this press takes it back, and the square keeps the light.
      if (pending) { hush(); paint(); tookBack = true; } else { opened = true; opts.open(id); }
      return;
    }
    const waiting = pending && pending.worldId === opts.worldId && pending.from === sel ? pending : null;
    if (sel && waiting) {
      if (waiting.to === id && !waiting.asks) place(sel, id); else select(id);
      return;
    }
    if (sel && offersOf(sel).includes(id)) {
      const w = opts.writeOf(sel, id);
      if (w?.asks) ask(sel, id);
      else if (w && !w.holds) promise(sel, id, w.promise); else place(sel, id);
      return;
    }
    const no = sel && !opts.linkedTo(sel).includes(id) ? opts.cannotLink(sel, id) : null;
    select(id);
    if (no) speak(no);
  };

  for (const c of cells) {
    c.el.setAttribute('role', 'button');
    c.el.setAttribute('aria-label', heard(c.el));
  }
  // A promise said before a redraw is said again, while it is still true.
  if (pending) {
    const p = pending;
    const w = !p.asks && p.worldId === opts.worldId && selectedIn(opts.worldId) === p.from && byId.has(p.to)
      && offersOf(p.from).includes(p.to) ? opts.writeOf(p.from, p.to) : null;
    if (w && !w.holds) speak(w.promise, () => place(p.from, p.to)); else { pending = null; opts.say(null); }
  }
  roving();
  paint();

  let drag: { id: string; x: number; y: number; lifted: boolean; pointer: number; el: HTMLElement } | null = null;
  let swallowClick = false;

  // The rest of the press that asked leaves the caret in the box.
  const onMouseDown = (e: MouseEvent): void => { if (leaveAsk && sameAsk(e.target as Node)) e.preventDefault(); };
  const onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-grid-id]');
    if (!el || !host.contains(el)) return;
    drag = { id: el.getAttribute('data-grid-id')!, x: e.clientX, y: e.clientY, lifted: false, pointer: e.pointerId, el };
  };
  const onPointerMove = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.lifted && Math.hypot(dx, dy) < DRAG_PX) return;
    if (!drag.lifted) {
      drag.lifted = true;
      hush();
      selected = { worldId: opts.worldId, id: drag.id };
      paint();
      drag.el.classList.add('is-lifted');
      try { drag.el.setPointerCapture(e.pointerId); } catch { /* a pointer gone already */ }
    }
    drag.el.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  /** Let go without a drop: the square springs back, nothing is written. */
  const springBack = (d: NonNullable<typeof drag>): void => {
    d.el.classList.remove('is-lifted');
    d.el.style.transform = '';
    select(null);
  };
  const endDrag = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const d = drag;
    drag = null;
    if (!d.lifted) return;
    swallowClick = true;
    // A cancelled pointer (the browser took it: a scroll, a lost window) is never a drop (the code gate's SHOULD).
    if (e.type === 'pointercancel') { springBack(d); return; }
    d.el.classList.remove('is-lifted');
    d.el.style.transform = '';
    // The square under the pointer, the lifted one looked through.
    d.el.style.pointerEvents = 'none';
    const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-grid-id]');
    d.el.style.pointerEvents = '';
    const to = under && host.contains(under) ? under.getAttribute('data-grid-id') : null;
    const ok = to && opts.targetsOf(d.id).includes(to);
    const no = to && !ok && to !== d.id ? opts.cannotLink(d.id, to) : null;
    select(null);
    if (ok && opts.writeOf(d.id, to!)?.asks) { select(d.id); ask(d.id, to!); }
    else if (ok) opts.drop(d.id, to!);
    else if (no) speak(no);
  };
  const onClick = (e: MouseEvent): void => {
    if (swallowClick) { swallowClick = false; return; }
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-grid-id]');
    if (!el || !host.contains(el)) { if (selectedIn(opts.worldId)) select(null); return; }
    const id = el.getAttribute('data-grid-id')!;
    focusId = id;
    if (leaveAsk && sameAsk(el)) return;
    if (e.detail <= 1) opened = tookBack = false; else if (opened || tookBack) return;
    if (e.ctrlKey || e.metaKey) { opts.open(id); return; }
    press(id);
  };
  const onKey = (e: KeyboardEvent): void => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-grid-id]');
    if (!el) return;
    const id = el.getAttribute('data-grid-id')!;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      // The key that selected it, still held, is no second press.
      if (e.repeat) return;
      if (e.ctrlKey || e.metaKey) { opts.open(id); return; }
      press(id);
      return;
    }
    // Escape mid-drag lets go: the release that follows writes nothing (the code gate's SHOULD).
    if (e.key === 'Escape' && drag?.lifted) {
      markEscapeOwned(e);
      const d = drag;
      drag = null;
      swallowClick = true;
      springBack(d);
      return;
    }
    // Escape with nothing held still takes back a line the last press said.
    if (e.key === 'Escape' && !selectedIn(opts.worldId) && speaking) { hush(); return; }
    if (e.key === 'Escape' && selectedIn(opts.worldId)) {
      // Marked, never stopped: the global deselect-to-home reads the mark and steps aside.
      markEscapeOwned(e);
      select(null);
      return;
    }
    const sel = selectedIn(opts.worldId);
    if (e.key === 'Tab' && sel && !e.altKey && !e.ctrlKey && !e.metaKey) {
      // The selected square, then its lit squares in grid order: the DOM's order is arrival, never this.
      const lit = new Set([...offersOf(sel), ...opts.linkedTo(sel)]);
      const walk = [byId.get(sel)!, ...cells.filter(c => lit.has(c.id)).sort(gridOrder)].filter(Boolean);
      const at = walk.findIndex(c => c.id === id);
      if (at < 0) return;
      const next = walk[at + (e.shiftKey ? -1 : 1)];
      if (!next) {
        // Leaving the grid ends the press; the browser's own Tab then moves on from this square.
        focusId = id;
        select(null);
        roving();
        return;
      }
      e.preventDefault();
      focusId = next.id;
      roving();
      next.el.focus();
      return;
    }
    if (!e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const near = sel ? new Set([sel, ...offersOf(sel), ...opts.linkedTo(sel)]) : null;
    const pool = near ? cells.filter(c => near.has(c.id)) : cells;
    const from = cells.find(c => c.id === id)!;
    const next = step(pool, from, e.key);
    if (!next) return;
    focusId = next.id;
    roving();
    next.el.focus();
  };

  host.addEventListener('mousedown', onMouseDown);
  host.addEventListener('pointerdown', onPointerDown);
  host.addEventListener('pointermove', onPointerMove);
  host.addEventListener('pointerup', endDrag);
  host.addEventListener('pointercancel', endDrag);
  host.addEventListener('click', onClick);
  host.addEventListener('keydown', onKey);
  // On a phone a full picture may have no empty space: anywhere on Home beside it that is no control lets go too, a heading
  // whatever it does.
  const home = host.closest<HTMLElement>('.atlas-world-home');
  const onBeside = (e: MouseEvent): void => {
    const t = e.target as Element;
    // A press begun in the box and let go beside it (its word marked with the mouse) is none elsewhere.
    if (leaveAsk) return;
    if (host.contains(t) || !t.isConnected || t.closest('[data-role="grid-ask"]') || !selectedIn(opts.worldId) || (t.closest(CONTROLS) && !t.closest('h1, h2'))) return;
    select(null);
  };
  home?.addEventListener('click', onBeside);
  return () => {
    leaveAsk?.();
    host.removeEventListener('mousedown', onMouseDown);
    host.removeEventListener('pointerdown', onPointerDown);
    host.removeEventListener('pointermove', onPointerMove);
    host.removeEventListener('pointerup', endDrag);
    host.removeEventListener('pointercancel', endDrag);
    host.removeEventListener('click', onClick);
    home?.removeEventListener('click', onBeside);
    more.remove();
    host.removeEventListener('keydown', onKey);
    host.removeEventListener(GRID_WORDS, wordsAgain);
    host.removeEventListener('mousemove', onOverWord);
    host.removeAttribute('title');
    notes.remove();
  };
}

/** Test seam. */
export function resetGridActsForTests(): void {
  selected = null;
  pending = null;
  focusId = null;
  opened = tookBack = false;
}
