/**
 * "What would you like to find out next?" on Home (Atlas 1.174.0, DESIGN_HOME "The second evening"; rules and record in
 * `core/find-out.ts`). At the foot, over Recent, one line to type in, kept as it is typed. From the first opening of Home
 * in the next visit (`core/visit.ts`) it stands right under the world's name, in the person's own words, with the names in
 * it that the world knows, "I know now" and "Something else".
 *
 * Where it stands is decided once for each world and visit, as Home opens (`openFindOut`), so nothing typed at the foot
 * jumps to the top under a hand. While the caret is in the line Home's redraws wait, as for a strand's card
 * (`holdWhileFocused`), and what it writes redraws nothing, so a Tab from the foot goes on where it should.
 */
import { ELEMENT_TYPE_COLORS } from '../core/constants';
import { markEscapeOwned } from '../core/escape-mark';
import {
  FIND_OUT_EXAMPLE, FIND_OUT_KEPT, FIND_OUT_MAX, FIND_OUT_QUESTION, FIND_OUT_WHY, findOutNames, findOutOf, foundNames, foundOf, hasTheirOwn, isStored, leftHere, mayFindOut,
  oneLine, writeFindOut, writeFound, type FindOut, type Found,
} from '../core/find-out';
import { isMoppetopiaOpen } from '../core/moppetopia';
import { mayChange } from '../core/may-change';
import { elementHash, navigate } from '../core/router';
import { sendSentence } from '../core/sentence-to';
import { getState } from '../core/state';
import { nameOrUnnamed } from '../core/type-words';
import type { Element, WorldRegistryEntry, WorldsRegistry } from '../core/types';
import { visitNumber } from '../core/visit';
import { isKeptHere } from '../sync/sync-attach';
import { isTourFlagActive } from '../tour/tour-flag';
import { beginSomebody, buildSomebody, followAnswer, letSomebodyGo, somebodyBegun } from './home-find-new';
import { gridClosed } from './home-grid-kinds';
import { holdWhileFocused } from './home-strand-card';
import { fitText } from './home-three-card';
import { afterPress, pressHeld } from '../ui/press';

/** Short: Firefox reloads a page without a last word to it. */
const KEEP_AFTER_MS = 50;
const KEY = 'data-find-key';

/** Where the line stands in this visit, by world. `known`: they have found it out in this visit. */
const places = new Map<string, { visit: number; top: boolean; known?: true }>();
/**
 * The question that was put away, by world, until Home is left or something new is written. `answer`: it is being
 * answered ("I know now"), and the answer typed under it goes by this time. Until there is one, or "Done" over an empty
 * line, the question stays stored and only isn't shown as one (`lineOf`): a phone that is put away then has lost nothing.
 */
const away = new Map<string, FindOut & { answer?: string }>();
/** An answer taken out of an old block, until Home is left. */
const dropped = new Map<string, Found>();
/** What is typed and not written down yet, in the one line there is. `was`: the question that was being answered then, which outlives Home. */
let typed: { worldId: string; text: string; at: string; asked?: string; was?: FindOut & { answer?: string } } | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
/** The line that has the caret, and how to let Home's redraws go on. */
let open: { box: HTMLTextAreaElement; letGo: () => void } | null = null;
/** The control the next draw gives the focus to. */
let focusNext: string | null = null;
/** The open Home's ear: a write of the line's own changes nothing else on it. */
let wrote: ((was: WorldsRegistry, is: WorldsRegistry) => void) | undefined;

const entryOf = (worldId: string): WorldRegistryEntry | undefined => getState().registry.worlds.find(w => w.id === worldId);
const kept = (worldId: string) => (id: string): boolean => isKeptHere(worldId, id);
const may = (worldId: string): boolean => mayFindOut(entryOf(worldId), { touring: isTourFlagActive(), demo: isMoppetopiaOpen(worldId) });

/** Is this stored line the question somebody is answering right now? */
function isAnswered(worldId: string, line: FindOut | null): boolean {
  const was = away.get(worldId);
  return !!was?.answer && line?.text === was.text && line.at === was.at;
}

/** The line as it is now, what is typed a moment ago included; none while it is being answered. */
function lineOf(worldId: string): FindOut | null {
  if (typed?.worldId !== worldId || typed.asked !== undefined) {
    const line = findOutOf(entryOf(worldId));
    return isAnswered(worldId, line) ? null : line;
  }
  const text = oneLine(typed.text);
  return text === '' ? null : { text, at: typed.at };
}

/** Write down what is typed. */
function writeDown(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  const t = typed;
  typed = null;
  if (!t) return;
  if (t.asked !== undefined) {
    writeFound(t.worldId, t.asked, t.text, t.at, wrote);
    // Answered, the question goes; with the answer taken out again it is one as before.
    const { was } = t, stored = findOutOf(entryOf(t.worldId));
    if (was?.answer !== t.at) return;
    if (oneLine(t.text) !== '') { if (stored?.text === was.text && stored.at === was.at) writeFindOut(t.worldId, '', t.at, wrote); }
    else if (!stored) writeFindOut(t.worldId, was.text, was.at, wrote);
    return;
  }
  writeFindOut(t.worldId, t.text, t.at, wrote);
  // A letter typed at the foot and taken out again is no new question: the one nobody has answered yet stays.
  const { was } = t;
  if (oneLine(t.text) === '' && was?.answer && !foundOf(entryOf(t.worldId)).some(f => f.at === was.answer)) writeFindOut(t.worldId, was.text, was.at, wrote);
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', writeDown);
  document.addEventListener('visibilitychange', () => { if (document.hidden) writeDown(); });
}

/**
 * Home opens on this world. Answers whether it is the first time in this visit: then the line there is goes to the top,
 * and Home begins there.
 */
export function openFindOut(worldId: string): boolean {
  const visit = visitNumber();
  if (places.get(worldId)?.visit === visit) return false;
  away.delete(worldId);
  dropped.delete(worldId);
  places.set(worldId, { visit, top: lineOf(worldId) !== null });
  return true;
}

/** The open Home hears of the line's own writes; gone with Home, when what was put away stays away. */
export function wireFindOut(hear: (was: WorldsRegistry, is: WorldsRegistry) => void): () => void {
  wrote = hear;
  return () => {
    if (wrote === hear) wrote = undefined;
    // Left with a question nobody has answered yet: it is one again when Home is next opened, in this visit too.
    for (const w of away.keys()) {
      const p = places.get(w);
      if (p && isAnswered(w, findOutOf(entryOf(w)))) places.set(w, { visit: p.visit, top: true });
    }
    away.clear();
    dropped.clear();
    madeNew.clear();
    open = null;
    // Never inside the state's own round that took Home away.
    queueMicrotask(writeDown);
  };
}

/** Somebody comes back to a line that still has the caret from the last visit: let it go, so Home can open anew. */
export function leaveFindOutBox(): void {
  if (!open) return;
  const { box, letGo } = open;
  open = null;
  letGo();
  writeDown();
  box.blur();
}

/** The control that has the focus, by its key, so a redraw gives it back. */
export function findOutFocusKey(root: HTMLElement): string | null {
  const now = document.activeElement;
  return now instanceof HTMLElement && root.contains(now) ? now.getAttribute(KEY) : null;
}

export function settleFindOutFocus(root: HTMLElement, had: string | null): void {
  const key = focusNext ?? had;
  focusNext = null;
  if (key === null) return;
  [...root.querySelectorAll<HTMLElement>(`[${KEY}]`)].find(el => el.getAttribute(KEY) === key)?.focus({ preventScroll: true });
}

/** The one line to type in, at the foot and at the top. `left`: the caret has left it. `answers`: it is the answer to that question. */
function buildBox(worldId: string, text: string, key: string, left: (how: 'key' | 'else') => void, answers?: { asked: string; at: string }, written?: () => void): HTMLTextAreaElement {
  const box = document.createElement('textarea');
  box.className = 'atlas-find-box';
  box.rows = 1;
  box.maxLength = FIND_OUT_MAX;
  box.dir = 'auto';
  box.autocomplete = 'off';
  box.enterKeyHint = 'done';
  box.setAttribute(KEY, key);
  box.value = text;
  const letGo = holdWhileFocused(box, worldId);
  let how: 'key' | 'else' = 'else';
  box.addEventListener('focus', () => { how = 'else'; open = { box, letGo }; });
  box.addEventListener('input', () => {
    // One line: what was pasted with more of them is joined.
    if (/[\r\n]/.test(box.value)) {
      const at = box.selectionStart;
      box.value = box.value.replace(/\r\n|[\r\n]/g, ' ');
      box.setSelectionRange(at, at);
    }
    fitText(box);
    if (typed && typed.asked !== answers?.asked) writeDown();
    typed = { worldId, text: box.value, at: answers?.at ?? new Date().toISOString(), ...(answers ? { asked: answers.asked } : {}), was: away.get(worldId) };
    timer ??= setTimeout(() => { writeDown(); written?.(); }, KEEP_AFTER_MS);
    // With something new written there is nothing to put back; its room stays, so nothing moves under the hand.
    for (const p of document.querySelectorAll<HTMLElement>('[data-role="find-out-away"]')) p.style.visibility = oneLine(box.value) === '' && !(answers && lineOf(worldId)) ? '' : 'hidden';
  });
  box.addEventListener('keydown', e => {
    if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    e.preventDefault();
    if (e.key === 'Escape') markEscapeOwned(e);
    how = 'key';
    box.blur();
  });
  box.addEventListener('blur', () => {
    // Another window in front is no leaving.
    setTimeout(() => {
      if (document.activeElement === box) return;
      if (open?.box === box) open = null;
      writeDown();
      letGo();
      if (!box.isConnected) return;
      const home = box.closest<HTMLElement>('.atlas-world-home');
      left(how);
      // A redraw that waited for the line runs now.
      if (home) gridClosed(home);
    }, 0);
  });
  queueMicrotask(() => { if (box.isConnected) fitText(box); });
  return box;
}

function press(words: string, key: string, run: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'atlas-find-press';
  b.setAttribute(KEY, key);
  const said = document.createElement('span');
  said.textContent = words;
  b.append(said);
  b.addEventListener('click', run);
  return b;
}

/** A name the line holds, its type's color under it: the way to its page. */
function nameLink(el: Element, worldId: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.className = 'atlas-find-press atlas-find-name';
  a.href = elementHash(worldId, el.id);
  a.setAttribute(KEY, `name:${el.id}`);
  a.style.setProperty('--type-color', ELEMENT_TYPE_COLORS[el.type] ?? 'var(--atlas-text-muted)');
  const name = document.createElement('bdi');
  name.textContent = nameOrUnnamed(el, { start: true });
  a.append(name);
  return a;
}

/** The line under the world's name, its row under it. */
function buildLine(worldId: string, line: FindOut, redraw: () => void): HTMLElement {
  const block = document.createElement('div');
  block.className = 'atlas-find-top';
  block.dataset.role = 'find-out-top';
  const said = document.createElement('span');
  said.className = 'atlas-find-said';
  said.textContent = `${leftHere(line.at, Date.now())}.`;
  const words = document.createElement('p');
  words.className = 'atlas-find-line';
  const text = document.createElement('bdi');
  text.textContent = line.text;
  words.append(text);

  const row = document.createElement('div');
  row.className = 'atlas-find-row';
  const { elements, loading } = getState().data;
  row.append(...findOutNames(line.text, elements, kept(worldId)).map(el => nameLink(el, worldId)));
  // The two stay together where the names take the room beside them.
  const acts = document.createElement('span');
  acts.className = 'atlas-find-acts';
  acts.append(
    press('I know now', 'know', () => {
      const was = lineOf(worldId);
      typed = null;
      if (was) away.set(worldId, { ...was, answer: new Date().toISOString() });
      places.set(worldId, { visit: visitNumber(), top: false, known: true });
      focusNext = 'answer';
      redraw();
    }),
    press('Something else', 'else', () => {
      const box = buildBox(worldId, lineOf(worldId)?.text ?? '', 'box', how => {
        if (how === 'key') focusNext = 'else';
        const now = lineOf(worldId);
        if (!now) {
          // Emptied, it is put away as by "I know now": one key may have done it, with the text selected.
          away.set(worldId, line);
          if (how === 'key') focusNext = 'undo';
          places.set(worldId, { visit: visitNumber(), top: false, known: true });
          redraw();
          return;
        }
        // The line alone is drawn again: the focus may have gone on to something else on Home.
        // Its names may take another row: never under a press, which would land on what has moved there.
        const put = (): void => {
          const next = buildLine(worldId, lineOf(worldId) ?? now, redraw);
          block.replaceWith(next);
          settleFindOutFocus(next, null);
        };
        if (pressHeld()) afterPress(put); else put();
      });
      box.classList.add('is-at-top');
      box.setAttribute('aria-label', FIND_OUT_QUESTION);
      words.replaceWith(box);
      said.remove();
      row.classList.add('is-waiting');
      fitText(box);
      box.focus({ preventScroll: true });
      // Whoever asks for something else writes another line: the first letter replaces this one, a click goes into it.
      box.select();
    }),
  );
  row.append(acts);
  // Before the world's elements are here its names aren't either: the row waits for them, so no press moves aside under a finger.
  if (loading && elements.length === 0) row.classList.add('is-waiting');
  block.append(said, words, row);
  return block;
}

/** Somebody was made out of an answer: said where it stood, until Home is left. */
const madeNew = new Map<string, string>();

/**
 * The ways to put an answer somewhere, read as one sentence: with whom it is about, whose text opens with it at the end,
 * or with somebody new, who gets a small card here. It is gone from Home once it is kept there, and not before.
 */
function waysFor(worldId: string, found: Found, redraw: () => void): HTMLElement[] {
  /** As it is now: it may have been corrected since these were drawn. */
  const now = (): Found | undefined => foundOf(entryOf(worldId)).find(f => f.at === found.at);
  /** It has its place. One corrected since is not that one any more, and stays. */
  const gone = (text: string): void => { if (now()?.text === text) writeFound(worldId, found.asked, '', found.at); };
  const names = foundNames(found, getState().data.elements, kept(worldId));
  if (somebodyBegun(worldId, found)) {
    const people = names.filter(el => el.type === 'character');
    return [buildSomebody(worldId, people.length === 1 ? people[0] : null, () => { writeDown(); return now()?.text ?? found.text; }, (id, text) => {
      madeNew.set(worldId, id);
      gone(text);
      if (!now() && away.get(worldId)?.answer === found.at) away.delete(worldId);
      redraw();
    }, () => { focusNext = `new:${found.at}`; redraw(); })];
  }
  const lead = document.createElement('span');
  lead.className = 'atlas-find-with';
  lead.id = `atlas-find-with-${found.at.replace(/\W/g, '')}`;
  lead.textContent = 'Put this with';
  // With somebody this person may write about: another's element would take it here and be refused online.
  const ways = names.filter(el => mayChange(entryOf(worldId), el)).map(el => {
    const b = press(nameOrUnnamed(el, { start: true }), `to:${found.at}:${el.id}`, () => {
      leaveFindOutBox();
      const text = now()?.text;
      if (text === undefined) return; // emptied a moment ago
      sendSentence({ elementId: el.id, text, kept: () => gone(text) });
      navigate(elementHash(worldId, el.id));
    });
    b.classList.add('atlas-find-to');
    return b;
  });
  const fresh = press('Somebody new', `new:${found.at}`, () => {
    leaveFindOutBox();
    const is = now();
    if (!is) return;
    beginSomebody(worldId, is);
    focusNext = 'new-name';
    redraw();
  });
  for (const b of [...ways, fresh]) b.setAttribute('aria-describedby', lead.id);
  return [lead, ...ways, fresh];
}

/**
 * Under "I know now": their question, and an open line with the caret in it. Under that "Not yet" takes the press back,
 * and "Done" ends it: with an answer as Enter does, with none by putting the question away (1.186.0: a stranger read "Put
 * away. Undo" over an empty box and could tell neither what was put away nor what keeps an answer). With neither pressed
 * and nothing written the question is there again the next time.
 */
function buildAnswer(worldId: string, was: FindOut, at: string, back: () => void, redraw: () => void): HTMLElement {
  const block = document.createElement('div');
  block.className = 'atlas-find-known';
  block.dataset.role = 'find-out-known';
  const asked = document.createElement('p');
  asked.className = 'atlas-find-asked';
  asked.id = 'atlas-find-asked';
  const words = document.createElement('bdi');
  words.textContent = was.text;
  asked.append(words);
  const row = document.createElement('div');
  row.className = 'atlas-find-row';
  const answer = (): Found | undefined => foundOf(entryOf(worldId)).find(f => f.at === at);
  const undo = press('Not yet', 'undo', back);
  undo.setAttribute('aria-describedby', asked.id);
  let ended = false;
  const done = press('Done', 'done', () => {
    if (oneLine(box.value) !== '') { ended = true; box.blur(); return; }
    leaveFindOutBox();
    typed = null;
    if (!lineOf(worldId)) writeFindOut(worldId, '', at);
    away.set(worldId, { text: was.text, at: was.at });
    focusNext = 'undo';
    redraw();
  });
  // The press takes the caret out of the line before its click is through: the line is left by that click, as by Enter.
  done.addEventListener('pointerdown', e => e.preventDefault());
  done.addEventListener('mousedown', e => e.preventDefault());
  let drawn: string | null = null;
  const fill = (): void => {
    const found = answer();
    // The card for somebody new reads the answer itself; and what would come out as it stands keeps its node, and the focus.
    const is = JSON.stringify([found?.text ?? null, !!lineOf(worldId)]);
    if (is === drawn) return;
    const card = row.querySelector<HTMLElement>('[data-role="find-out-new"]');
    if (found && card) { drawn = is; followAnswer(card); return; }
    // Emptied, nobody is made out of it.
    if (!found && somebodyBegun(worldId, { at })) letSomebodyGo(worldId);
    drawn = is;
    const had = findOutFocusKey(row);
    // The way back alone gives way to a new line at the foot; its room stays.
    if (found) delete row.dataset.role; else row.dataset.role = 'find-out-away';
    row.style.visibility = !found && lineOf(worldId) ? 'hidden' : '';
    row.replaceChildren(...(found ? waysFor(worldId, found, redraw) : [undo, done]));
    if (found && had === 'done') row.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    else if (had !== null) [...row.querySelectorAll<HTMLElement>(`[${KEY}]`)].find(el => el.getAttribute(KEY) === had)?.focus({ preventScroll: true });
  };
  fill();
  const box = buildBox(worldId, answer()?.text ?? '', 'answer', how => {
    const put = (): void => {
      fill();
      // Enter goes on to the first of the ways it has now.
      if ((how === 'key' || ended) && answer() && document.activeElement === document.body) row.querySelector<HTMLElement>('button, input')?.focus({ preventScroll: true });
      ended = false;
    };
    if (pressHeld()) afterPress(put); else put();
  }, { asked: was.text, at });
  box.classList.add('is-at-top');
  box.setAttribute('aria-labelledby', asked.id);
  box.addEventListener('input', () => {
    const writes = oneLine(box.value) !== '';
    // Whom it could go with, and the card for somebody new, stay while an answer is corrected.
    if (!done.isConnected || writes !== undo.isConnected) return;
    drawn = null; // drawn anew once the line is left
    if (writes) delete row.dataset.role; else row.dataset.role = 'find-out-away';
    row.style.visibility = !writes && lineOf(worldId) ? 'hidden' : '';
    row.replaceChildren(...(writes ? [done] : [undo, done]));
  });
  block.append(asked, box, row);
  return block;
}

/** Answers from before this visit that were not put anywhere: both lines, small, until they are. */
function buildFound(worldId: string, redraw: () => void): HTMLElement | null {
  const now = away.get(worldId)?.answer;
  const all = foundOf(entryOf(worldId)).filter(f => f.at !== now).slice(-3);
  const was = dropped.get(worldId);
  const born = getState().data.elements.find(e => e.id === madeNew.get(worldId));
  if (all.length === 0 && !was && !born) return null;
  const block = document.createElement('div');
  block.className = 'atlas-find-found';
  block.dataset.role = 'find-out-found';
  for (const f of all) {
    const one = document.createElement('div');
    const asked = document.createElement('p');
    asked.className = 'atlas-find-asked';
    const text = document.createElement('p');
    text.className = 'atlas-find-answer';
    for (const [p, words] of [[asked, f.asked], [text, f.text]] as const) { const b = document.createElement('bdi'); b.textContent = words; p.append(b); }
    const row = document.createElement('div');
    row.className = 'atlas-find-row';
    row.append(...waysFor(worldId, f, redraw), ...(somebodyBegun(worldId, f) ? [] : [press('Put away', `drop:${f.at}`, () => {
      dropped.set(worldId, f);
      focusNext = 'undrop';
      writeFound(worldId, f.asked, '', f.at);
    })]));
    one.append(asked, text, row);
    block.append(one);
  }
  if (born) {
    const p = document.createElement('p');
    p.className = 'atlas-find-away';
    const rest = document.createElement('span');
    rest.textContent = 'is in your world now.';
    p.append(nameLink(born, worldId), rest);
    block.append(p);
  }
  if (was) {
    const p = document.createElement('p');
    p.className = 'atlas-find-away';
    const said = document.createElement('span');
    said.textContent = 'Put away.';
    p.append(said, press('Undo', 'undrop', () => {
      dropped.delete(worldId);
      focusNext = `drop:${was.at}`;
      writeFound(worldId, was.asked, was.text, was.at);
      redraw();
    }));
    block.append(p);
  }
  return block;
}

/** What stands under the world's name: the line or what came of it, and under it what was found out and put nowhere yet; null for none. */
export function buildFindOutTop(worldId: string, redraw: () => void): { el: HTMLElement; line: boolean } | null {
  const top = buildTopLine(worldId, redraw);
  const found = may(worldId) ? buildFound(worldId, redraw) : null;
  if (!found) return top;
  if (!top) return { el: found, line: true };
  const both = document.createElement('div');
  both.append(top.el, found);
  return { el: both, line: true };
}

/** The line, or the way back to one just put away; null for neither. */
function buildTopLine(worldId: string, redraw: () => void): { el: HTMLElement; line: boolean } | null {
  if (!may(worldId)) return null;
  const line = lineOf(worldId);
  const place = places.get(worldId);
  if (line && place?.top) return { el: buildLine(worldId, line, redraw), line: true };
  // Put away in another tab: what is written next stands at the foot until the next visit.
  if (place?.top) place.top = false;
  const was = away.get(worldId);
  // With a new line at the foot there is nothing to put back; its room stays until Home is left, so nothing jumps.
  if (!was) return null;
  const back = (): void => {
    leaveFindOutBox(); // the caret may still be in the open line, which holds Home's redraws
    if (lineOf(worldId)) return;
    away.delete(worldId);
    typed = null;
    places.set(worldId, { visit: visitNumber(), top: true });
    focusNext = 'know';
    writeFindOut(worldId, was.text, was.at);
    redraw(); // still stored while it was being answered, that write changes nothing and draws nothing
  };
  if (was.answer) return { el: buildAnswer(worldId, was, was.answer, back, redraw), line: false };
  const p = document.createElement('p');
  p.className = 'atlas-find-away';
  p.dataset.role = 'find-out-away';
  const undo = press('Undo', 'undo', back);
  const said = document.createElement('span');
  said.id = 'atlas-find-away-said';
  said.textContent = 'Put away.';
  undo.setAttribute('aria-describedby', said.id);
  p.append(said, undo);
  if (line) p.style.visibility = 'hidden';
  return { el: p, line: false };
}

/** Has somebody found out in this visit what they wanted to? Then nothing else is asked of them where it stood. */
export const justKnown = (worldId: string): boolean => { const p = places.get(worldId); return p?.known === true && p.visit === visitNumber(); };

/** The question at Home's foot, its line under it; null where the line stands at the top, or may not stand here at all. */
export function buildFindOutFoot(worldId: string): HTMLElement | null {
  const all = getState().data.elements;
  if (!may(worldId) || !hasTheirOwn(entryOf(worldId), all, kept(worldId))) return null;
  const line = lineOf(worldId);
  if (line && places.get(worldId)?.top) return null;
  const foot = document.createElement('section');
  foot.className = 'atlas-find-foot';
  foot.dataset.role = 'find-out-foot';
  const label = document.createElement('label');
  label.htmlFor = 'atlas-find-box';
  label.textContent = FIND_OUT_QUESTION;
  const why = document.createElement('p');
  why.id = 'atlas-find-why';
  why.className = 'atlas-find-why';
  // Said once it is written down, while the caret is still in it too: a newcomer waited for a button and went to look at the top.
  const said = document.createElement('span');
  said.setAttribute('role', 'status');
  const say = (): void => {
    const words = isStored(worldId, lineOf(worldId)) ? FIND_OUT_KEPT : '';
    // The same again is not said to somebody who listens.
    if (said.textContent === words) return;
    // Where the longer sentence takes two lines its room stays: the line under it is being typed in.
    if (why.offsetHeight) why.style.minHeight = `${why.offsetHeight}px`;
    said.textContent = words;
    becomes.textContent = words ? '' : FIND_OUT_WHY;
  };
  const becomes = document.createElement('span');
  becomes.textContent = FIND_OUT_WHY;
  why.append(said, becomes);
  say();
  const box = buildBox(worldId, line?.text ?? '', 'foot', say, undefined, say);
  box.id = 'atlas-find-box';
  box.placeholder = FIND_OUT_EXAMPLE;
  box.setAttribute('aria-describedby', why.id);
  foot.append(label, why, box);
  return foot;
}

/** Test seam: the page opened anew. */
export function resetFindOutForTests(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  typed = null;
  open = null;
  focusNext = null;
  wrote = undefined;
  places.clear();
  away.clear();
  dropped.clear();
  madeNew.clear();
  letSomebodyGo();
}
