/**
 * The line that asks what a Character wants, drawn (Atlas 1.171.0): "What does Marit Oske want?" over one box, under
 * the line that says who they are to another (`element-detail-tie.ts`), which says when it may stand: once such a word
 * is written. Its rules are `core/want-line.ts`, its write `ui/want-write.ts`.
 *
 *   Enter writes, and so does leaving the box; another window beside it is no leaving, the page put away is. Left
 *   empty it writes nothing, and a box emptied after a write has that text again. What is typed is never changed under
 *   the hand: only what is written is trimmed. On a Location's page Enter goes on to the line for the next name.
 *   Written, it stays a box with the text in it and "Saved" by its question, to be typed on.
 *   A text somebody else wrote there meanwhile stands under the box, and what was typed stays in it to be copied.
 *   What could not be written stays in the box; with the page left it is said where the person is now, to be copied.
 *
 *   The line goes by itself where there is nothing of its own to keep: the word taken away again, or the field changed
 *   by another way. Never with the caret in it.
 */
import type { Element } from '../core/types';
import { getState } from '../core/state';
import { markEscapeOwned } from '../core/escape-mark';
import { onLeaveWorld } from '../core/leave-flush';
import { savedWords } from '../core/saved-words';
import { nameIn } from '../core/strand-ties';
import { wantOf, wantQuestion } from '../core/want-line';
import { afterPress } from '../ui/press';
import { sayQuietly } from '../ui/say-quietly';
import { toastManager } from '../ui/toast-manager';
import { writeWant, type WantOutcome } from '../ui/want-write';
// view-only-ok: a page opens short, and somebody is made at a Location, only where this person may write; the write asks again in its lock.

/** Under a text not written yet: a box beside it has a Save, and this one none. */
export const WANT_KEEPS = 'Kept as you leave the line.';

/** What one opening of the page remembers of its line. */
export interface WantVisit {
  worldId: string;
  id: string;
  /** Who it is about, for when they are gone from the world. */
  name: string;
  /** A word between them and another stands: the line may ask. */
  asked: boolean;
  text: string;
  /** What this line wrote there, null for nothing yet. */
  base: string | null;
  /** What the world's list said as that landed: a list that could not be read back says an old thing, not a new one. */
  behind: unknown;
  /** On its way into the folder. */
  writing: string | null;
  theirs: { value: unknown } | null;
  said: string;
  /** The text that was refused: leaving the box again does not try the same again. */
  refused: string;
  /** It was refused by a write that failed, not for a reason: it may do another time. */
  failed: boolean;
  /** The text that was said off its page: one is said once, until a letter is typed or Enter asks for it again. */
  told: string | null;
  /** Its page was left. */
  gone: boolean;
  /** Told what the field may hold once this write runs, before it does. */
  writes: (values: readonly unknown[]) => void;
  /** It landed, and says so by its question: an older "Saved" above it gives way. */
  landed: () => void;
  repaint: () => void;
  /** Has the box the caret? */
  held: () => boolean;
  /** The caret into the box, where it stands and nobody has answered yet; false where not. */
  take: () => boolean;
}

const elementNow = (id: string): Element | undefined => getState().data.elements.find(e => e.id === id);

/** The line of this opening; null where the field holds something as the page opens. */
export function openWant(worldId: string, id: string): WantVisit | null {
  const el = elementNow(id);
  if (!el || wantOf(el) !== null) return null;
  return {
    worldId, id, name: nameIn(el), asked: false, text: '', base: null, behind: null, writing: null, theirs: null, said: '',
    refused: '', failed: false, told: null, gone: false, writes: () => {}, landed: () => {}, repaint: () => {}, held: () => false, take: () => false,
  };
}

/** Is what the field holds this line's own words? Then no row of the field's own stands for them in this opening. */
export function wantSays(w: WantVisit | null | undefined, el: Element): boolean {
  const now = wantOf(el);
  return !!w && now !== null && (now === w.base || now === w.writing);
}

/** Writes under way, and the line on the page now: both finished before a world is left. */
const writes = new Set<Promise<void>>();
let onPage: { root: HTMLElement; line: WantVisit } | null = null;
const pageLine = (): WantVisit | null => (onPage?.root.isConnected ? onPage.line : null);
onLeaveWorld(async () => {
  const line = pageLine();
  if (line) commit(line, 'leaving');
  while (writes.size > 0) await Promise.all([...writes]);
  // What was under way already when the world was left had its first try only.
  if (line?.failed && line.told !== line.refused) { commit(line, 'leaving'); while (writes.size > 0) await Promise.all([...writes]); }
});
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
  const line = pageLine();
  if (document.visibilityState === 'hidden' && line) commit(line, 'left');
});

/** The page is left, or the next name typed: a text still in the box is written, and said where the person is if it can't be. */
export function leaveWant(w: WantVisit | null): void {
  if (!w || w.gone) return;
  w.gone = true;
  commit(w, 'leaving');
}

/** What was said off its page, by world, Character and text: it goes once that very text is written, from whatever opening. */
const toldKey = (w: WantVisit, text: string): string => `want:${w.worldId}:${w.id}:${text}`;
/** Said off its page, with the text to take along. */
function tell(w: WantVisit, text: string): void {
  if (w.told === text) return;
  w.told = text;
  toastManager.show(`Not saved, what ${w.name} wants: ${text}`, 'info', 20000, {
    dedupeKey: toldKey(w, text),
    actions: [{ label: 'Copy the text', run: () => { void (async () => navigator.clipboard.writeText(text))().catch(() => toastManager.error('The text could not be copied.')); } }],
  });
}

/** What the world holds of this line's again, and nothing typed. */
function putBack(w: WantVisit): void {
  w.text = w.base ?? '';
  clear(w);
}
/** Nothing left to say of what is in the box. */
function clear(w: WantVisit): void {
  w.theirs = null;
  w.said = '';
  w.refused = '';
  w.failed = false;
}

let turns = 0;
/**
 * Write what is typed. `asked` by Enter; `left` with the box, which does not try the same refused text again;
 * `leaving` with the page or the world, which tries once more what failed, and says it when that fails too.
 * `turn`: a text tried once more by itself keeps the turn it had, so it never goes over one typed since.
 */
function commit(w: WantVisit, how: 'asked' | 'left' | 'leaving', turn = ++turns): void {
  // One under way says for itself what came of it, on its page or off it.
  if (w.writing !== null) return;
  const text = w.text.trim();
  if (text === '' || text === w.base) {
    if (!w.held() || (how === 'asked' && text === '' && w.base !== null)) putBack(w); else clear(w);
    w.repaint();
    return;
  }
  const again = w.failed && w.refused === text;
  if (w.refused === text && how === 'left') return;
  if (w.refused === text && how === 'leaving' && !w.failed) { tell(w, text); return; }
  w.writing = text;
  w.said = '';
  w.writes([w.base, text]);
  w.repaint();
  const landed = (out: WantOutcome): void => {
    w.writing = null;
    w.refused = '';
    w.failed = false;
    if (out.result === 'wrote') {
      w.base = text;
      w.behind = wantOf(elementNow(w.id));
      toastManager.dismiss(toldKey(w, text));
      w.landed();
      if (w.held()) clear(w); else putBack(w);
      if (pageLine() === w) sayQuietly(savedWords(w.worldId));
    } else {
      w.refused = text;
      w.theirs = out.result === 'theirs' ? { value: out.theirs } : null;
      // Nothing of this line's stands there any more.
      if (w.theirs) w.base = null;
      w.failed = out.result === 'not' && out.words === null;
      w.said = out.result === 'theirs' ? '' : out.words === null ? 'Not saved' : `Not saved: ${out.words}`;
      if (how === 'leaving' || w.gone || pageLine() !== w) {
        if (w.failed && !again) { commit(w, 'leaving', turn); return; }
        tell(w, text);
      }
    }
    afterPress(() => w.repaint());
  };
  const run: Promise<void> = writeWant(w.worldId, w.id, text, turn)
    .catch((err): WantOutcome => { console.error('[element-detail] what somebody wants failed:', err); return { result: 'not', words: null }; })
    .then(landed)
    .finally(() => { writes.delete(run); });
  writes.add(run);
}

/** `done` takes the focus where the line goes from under it, and with `goesOn` at Enter too. */
export function buildWant(w: WantVisit, done: () => void, goesOn: boolean): HTMLElement {
  const root = document.createElement('div');
  root.className = 'atlas-want';
  root.dataset.role = 'want';
  root.hidden = true;
  const head = document.createElement('div');
  head.className = 'atlas-want-head';
  const label = document.createElement('label');
  label.className = 'atlas-want-label';
  // Beside the question, never in it: the box is called by the question alone.
  const saved = document.createElement('span');
  saved.className = 'atlas-short-saved';
  saved.dataset.role = 'want-saved';
  head.append(label, saved);
  const box = document.createElement('textarea');
  box.className = 'atlas-input atlas-want-text';
  box.id = `atlas-want-${w.id}`;
  label.htmlFor = box.id;
  box.rows = 1;
  box.placeholder = 'One line is enough';
  box.autocomplete = 'off';
  box.enterKeyHint = 'done';
  box.dir = 'auto';
  box.setAttribute('data-strand-key', 'want:text');
  const said = document.createElement('p');
  said.className = 'atlas-home-strand-card-note';
  said.setAttribute('role', 'status');
  const under = document.createElement('div');
  under.className = 'atlas-short-under';
  under.dataset.role = 'want-theirs';
  under.setAttribute('role', 'status');

  /** As tall as what is typed, up to the lines its style lets it take. */
  const fit = (): void => {
    if (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')) return;
    box.style.height = 'auto';
    if (box.scrollHeight > 0) box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
  };
  let drawn: unknown = null;
  const drawTheirs = (): void => {
    if (drawn === w.theirs) return;
    drawn = w.theirs;
    if (!w.theirs) { under.replaceChildren(); return; }
    const line = document.createElement('p');
    line.className = 'atlas-short-under-line';
    line.textContent = 'Somebody wrote this meanwhile:';
    const quote = document.createElement('div');
    quote.className = 'atlas-short-under-text';
    quote.textContent = typeof w.theirs.value === 'string' ? w.theirs.value : JSON.stringify(w.theirs.value);
    // It scrolls: a keyboard reaches it.
    quote.tabIndex = 0;
    under.replaceChildren(line, quote);
  };
  const paint = (): void => {
    const el = elementNow(w.id);
    if (el) { w.name = nameIn(el); label.textContent = wantQuestion(el); }
    const now = wantOf(el);
    const here = document.activeElement === box;
    const typed = w.text.trim() !== (w.base ?? '');
    // Changed by another way since, with nothing typed here: what this line wrote is its own no longer.
    if (w.base !== null && !typed && !here && w.writing === null && now !== w.base && now !== w.behind) { w.base = null; putBack(w); }
    const stands = here || w.text !== '' || w.base !== null || w.theirs !== null || w.writing !== null || (w.asked && now === null);
    // Its parts are on the page only while it stands: a question nobody is asked is nowhere in it.
    if (stands === root.hidden) { root.hidden = !stands; root.replaceChildren(...(stands ? [head, box, said, under] : [])); }
    if (box.value !== w.text) box.value = w.text;
    fit();
    box.readOnly = w.writing !== null;
    saved.textContent = w.base !== null && w.text.trim() === w.base && w.writing === null ? savedWords(w.worldId) : '';
    // No press keeps it, so it says what does; once it is kept, "Saved" stands by its question.
    // It stays while the text is on its way, and goes with the draw that waits for the press: what stands below never moves under one.
    const says = w.said || (w.theirs === null && w.text.trim() !== '' && typed ? WANT_KEEPS : '');
    if (said.textContent !== says) said.textContent = says;
    drawTheirs();
  };

  const enter = (): void => {
    w.told = null;
    commit(w, 'asked');
    // At once, not when it has landed: the next name can be typed while the folder is slow.
    if (goesOn) done();
  };
  box.addEventListener('input', () => { w.text = box.value; w.said = ''; w.told = null; paint(); });
  box.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) enter(); return; }
    if (e.key !== 'Escape' || w.writing !== null || (w.theirs === null && w.text === (w.base ?? ''))) return;
    e.preventDefault();
    markEscapeOwned(e);
    const theirs = w.theirs !== null;
    putBack(w);
    // Theirs stands in the field: it is that one's to show now, and this line has nothing left to ask.
    if (theirs) { w.base = null; w.text = ''; done(); }
    paint();
  });
  // A phone's keyboard may say no key for its Enter, only what it is about to do.
  box.addEventListener('beforeinput', e => {
    if (e.inputType !== 'insertLineBreak' && e.inputType !== 'insertParagraph') return;
    e.preventDefault();
    if (!e.isComposing) enter();
  });
  box.addEventListener('blur', () => {
    // Another window took the focus and gives it back here: nobody has left the box.
    if (document.activeElement !== box) commit(w, 'left');
  });

  w.repaint = paint;
  w.held = () => document.activeElement === box;
  // It may scroll: the question is read where it is answered.
  w.take = () => { if (root.hidden || w.text !== '') return false; box.focus(); return true; };
  onPage = { root, line: w };
  paint();
  return root;
}
