/**
 * "Who is here?", first on a Location's page (Atlas 1.170.0): the Characters here by name, and one line to type the
 * next one in. Enter, or Add, and somebody lives there. The rules are `core/who-here.ts`, the writes
 * `ui/who-here-write.ts`.
 *
 *   The line empties at the press, so the next name can be typed while the folder is slow; whoever is on the way
 *   stands dim in the row, and somebody being moved here does too. A name that was refused goes back into the line,
 *   or, where another is being typed by then, stands under it with "Try again" until somebody of that name is here.
 *   What is typed is kept by world and Location until it is somebody, through a redraw and another page too, for as
 *   long as Atlas is open.
 *   While the line has the focus the page around it waits to be drawn again, and this part draws itself (`pulled`).
 *   The line is the same node through that, so the caret and a word half composed stay.
 *   A name the world has already is offered under the line, and only a press moves anybody: Enter makes.
 *   In a small world one more thing is asked, once, of somebody just made where others are: who they are to one of
 *   them, in the line a Character's own page has (`element-detail-tie.ts`). It goes as the next name is typed.
 */
import type { Element } from '../core/types';
import { getState } from '../core/state';
import { inText } from '../core/bidi';
import { pressOncePerKey } from '../core/dom-utils';
import { markEscapeOwned } from '../core/escape-mark';
import { hiddenRowWord } from '../core/hidden-mark';
import { isMoppetopiaOpen } from '../core/moppetopia';
import { pageLore } from '../core/parlor-room';
import { proposedRowWord } from '../core/review-mark';
import { savedWords } from '../core/saved-words';
import { putByHand } from '../core/standing';
import { nameIn } from '../core/strand-ties';
import { othersOf } from '../core/tie-line';
import { asksWhoIsHere, NAME_MOST, offeredFor, offerWords, nameKey, sameNameHere, tidyName, WHO_MORE, WHO_SHOWN, whoIsHere } from '../core/who-here';
import { isKeptHere } from '../sync/sync-attach';
import { isTourFlagActive } from '../tour/tour-flag';
import { afterPress } from '../ui/press';
import { toastManager } from '../ui/toast-manager';
import { lookOutside, makeHere, moveHere, thereWords, type WhoOutcome } from '../ui/who-here-write';
import { buildRefChip } from './element-detail-refs';
import { LIVE } from './element-detail-short';
import { buildTie, leaveTie, tieFor, type TieVisit } from './element-detail-tie';

/** What one opening of the page remembers. */
export interface WhoVisit {
  worldId: string;
  id: string;
  /** How many the row shows: more at each press of "+2 more". */
  shown: number;
  said: string;
  /** Names on their way into the folder, and of those on their way here. */
  coming: string[];
  /** Who is being moved here, by id. */
  moving: Set<string>;
  /** Who the one just made is to another here. */
  tie: TieVisit | null;
  composing: boolean;
  gone: boolean;
  /** The list the row was last drawn from. */
  seen: readonly Element[] | null;
  repaint: () => void;
  /** The world's list may have moved while the page waits to redraw. */
  pulled: () => void;
  focus: () => void;
  /** Whom the row shows before "+2 more" is pressed. */
  inSight: () => ReadonlySet<string>;
}

/** What stands in a line, and the names refused while another was typed there: by world and Location. */
const typed = new Map<string, string>();
const refused = new Map<string, string[]>();
/**
 * The names whose write failed, by world, Location and name: the file may stand there all the same. They are looked
 * for before they are tried again, and whoever turns up is here, and not refused any more (`turnedUp`).
 */
const missed = new Set<string>();
const keyOf = (v: { worldId: string; id: string }): string => `${v.worldId}|${v.id}`;
const typedIn = (v: WhoVisit): string => typed.get(keyOf(v)) ?? '';
const setTyped = (v: WhoVisit, text: string): void => { if (text === '') typed.delete(keyOf(v)); else typed.set(keyOf(v), text); };
const nameAt = (v: WhoVisit, name: string): string => `${keyOf(v)}|${nameKey(name)}`;
/** Not among the refused any more: tried again, here, or left. */
function forget(v: WhoVisit, name: string): void {
  const rest = (refused.get(keyOf(v)) ?? []).filter(n => nameKey(n) !== nameKey(name));
  if (rest.length > 0) refused.set(keyOf(v), rest); else refused.delete(keyOf(v));
}
/** Whoever of the refused is here by now, by a look at the folder or another way: under the line, and in it. */
function turnedUp(v: WhoVisit, world: readonly Element[]): void {
  const inLine = tidyName(typedIn(v));
  const mayClear = !v.composing && missed.has(nameAt(v, inLine));
  for (const name of [...(refused.get(keyOf(v)) ?? []), ...(mayClear ? [inLine] : [])]) {
    const el = sameNameHere(world, v.id, name);
    if (!el) continue;
    forget(v, name);
    missed.delete(nameAt(v, name));
    putByHand(v.worldId, el.id, v.id);
    if (name !== inLine || !mayClear) continue;
    setTyped(v, '');
    v.said = `${inText(name)} is here. ${savedWords(v.worldId)}.`;
  }
}

/** The line on the page now: what a write tells when it lands, whichever opening asked for it. */
let onPage: WhoVisit | null = null;

/** For tests: nothing typed anywhere. */
export function resetWhoForTests(): void { typed.clear(); refused.clear(); missed.clear(); onPage = null; }

const entryNow = (worldId: string) => getState().registry.worlds.find(w => w.id === worldId);
const elementNow = (id: string): Element | undefined => getState().data.elements.find(e => e.id === id);

/** Does this element's page, drawn now, ask who is here? */
export const whoAsked = (worldId: string, el: Element): boolean =>
  asksWhoIsHere(el, entryNow(worldId), { demo: isMoppetopiaOpen(worldId), touring: isTourFlagActive(), kept: isKeptHere(worldId, el.id) });

export function openWho(worldId: string, id: string): WhoVisit {
  const v: WhoVisit = {
    worldId, id, shown: WHO_SHOWN, said: '', coming: [], moving: new Set(), tie: null, composing: false, gone: false, seen: null,
    repaint: () => {}, pulled: () => { if (v.seen !== getState().data.elements) afterPress(() => v.repaint()); }, focus: () => {},
    inSight: () => new Set(whoIsHere(pageLore(elementNow(id)), id).slice(0, WHO_SHOWN).map(e => e.id)),
  };
  return v;
}

/** The page is left: a word typed about the last one made is written, as on their own page. */
export function leaveWho(v: WhoVisit | null): void {
  if (!v || v.gone) return;
  v.gone = true;
  if (onPage === v) onPage = null;
  dropTie(v);
}

function dropTie(v: WhoVisit): void {
  const t = v.tie;
  v.tie = null;
  leaveTie(t);
}

/** Who somebody just made is to another here, where the world is small and there is another. */
function askTie(v: WhoVisit, id: string): void {
  const all = getState().data.elements;
  const el = elementNow(id);
  const others = (el && othersOf(el, all, entryNow(v.worldId), x => isKeptHere(v.worldId, x))) ?? [];
  const here = new Set(whoIsHere(all, v.id).map(e => e.id));
  v.tie = tieFor(v.worldId, id, others.filter(e => here.has(e.id)).map(e => e.id), { done: () => v.focus() });
}

const blank = (text: string): boolean => tidyName(text) === '';

/** Enter, or Add. */
function add(v: WhoVisit): void {
  const name = tidyName(typedIn(v));
  if (name === '') {
    if (v.said === '' && !v.tie) v.said = 'Type a name first';
    v.repaint();
    return;
  }
  const same = sameNameHere(getState().data.elements, v.id, name);
  if (same) { v.said = thereWords(same); v.repaint(); return; }
  setTyped(v, '');
  attempt(v, name);
}

/** A name on its way into the folder, for the first time or again. */
function attempt(v: WhoVisit, name: string): void {
  forget(v, name);
  v.said = '';
  v.coming.push(name);
  dropTie(v);
  v.repaint();
  const make = (): Promise<WhoOutcome> => makeHere(v.worldId, v.id, name);
  void (missed.has(nameAt(v, name)) ? lookOutside().then(make) : make()).catch(failed).then(out => {
    v.coming.splice(v.coming.indexOf(name), 1);
    landed(v, name, out);
  });
}

/** The opening this page has now, where it was left and opened again meanwhile. */
const nowOf = (from: WhoVisit): WhoVisit => (onPage && keyOf(onPage) === keyOf(from) ? onPage : from);

function failed(err: unknown): WhoOutcome {
  console.error('[element-detail] somebody at a Location failed:', err);
  return { result: 'not', words: null };
}

/** What came of a name, on the page if it is still there. */
function landed(from: WhoVisit, name: string, came: WhoOutcome): void {
  const v = nowOf(from);
  // Tried again and found: the first try had made them.
  const found = came.result === 'there' && missed.has(nameAt(v, name)) ? sameNameHere(getState().data.elements, v.id, name) : undefined;
  if (found) putByHand(v.worldId, found.id, v.id);
  const out: WhoOutcome = found ? { result: 'wrote', id: found.id } : came;
  const said = inText(name);
  const free = blank(typedIn(v)) && !v.composing;
  if (out.result !== 'not') missed.delete(nameAt(v, name));
  else if (out.words === null) { missed.add(nameAt(v, name)); void lookOutside(); }
  if (out.result === 'wrote') {
    v.said = `${said} is here. ${savedWords(v.worldId)}.`;
    // Not over the next name, nor about one of several on their way.
    if (free && !v.gone && v.coming.length === 0) askTie(v, out.id);
  } else {
    if (free) setTyped(v, name);
    else if (out.result === 'not') { forget(v, name); refused.set(keyOf(v), [...(refused.get(keyOf(v)) ?? []), name]); }
    v.said = out.result === 'there' ? out.words
      : free ? `${said} is not saved${out.words === null ? ' yet.' : `: ${out.words}`} The name is still in the line.`
        // Under the line it says so itself, with "Try again"; here only why, where that is known.
        : out.words === null ? '' : `${said} is not saved: ${out.words}`;
    if (v.gone && out.result === 'not') {
      const at = elementNow(v.id);
      toastManager.show(`Not saved: ${said}${at ? ` in ${nameIn(at)}. The name is kept on its page` : ''}.`, 'info', 20000);
    }
  }
  afterPress(() => v.repaint());
}

/**
 * A press on somebody offered: here, from where the press said. The line empties as at Enter, since the letters in it
 * have found who they were for: an Enter while the folder is slow makes nobody of them.
 */
function move(from: WhoVisit, el: Element): void {
  if (from.moving.has(el.id)) return;
  const text = typedIn(from);
  const name = nameIn(el, true);
  from.moving.add(el.id);
  from.coming.push(name);
  setTyped(from, '');
  from.said = '';
  dropTie(from);
  from.repaint();
  void moveHere(from.worldId, from.id, el.id, (el as { location?: unknown }).location).catch(failed).then(out => {
    from.moving.delete(el.id);
    from.coming.splice(from.coming.indexOf(name), 1);
    const v = nowOf(from);
    if (out.result === 'wrote') {
      v.said = `${name} is here. ${savedWords(v.worldId)}.`;
    } else if (out.result === 'not') {
      const free = blank(typedIn(v)) && !v.composing;
      if (free) setTyped(v, text);
      const not = out.words === null ? `${name} is not moved.` : `Not saved: ${out.words}`;
      v.said = not;
      // That write can have landed too, and the look finds it.
      if (out.words === null) void lookOutside().then(() => {
        if (v.said !== not || !whoIsHere(getState().data.elements, v.id).some(e => e.id === el.id)) return;
        if (typedIn(v) === text) setTyped(v, '');
        v.said = `${name} is here. ${savedWords(v.worldId)}.`;
        putByHand(v.worldId, el.id, v.id);
        v.repaint();
      });
      // With the next name begun, or the page left, the next letter would take the words away unread.
      if (v.gone || !free) toastManager.show(out.words === null ? v.said : `${name} is not moved: ${out.words}`, 'info', 20000);
    }
    afterPress(() => v.repaint());
  });
}

/** A press beside the line leaves the caret, and a phone's keyboard, where they are. */
const keepsCaret = (b: HTMLElement): void => b.addEventListener('mousedown', e => e.preventDefault());

export function buildWho(v: WhoVisit): HTMLElement {
  const root = document.createElement('div');
  root.className = 'atlas-who';
  root.dataset.role = 'who-here';
  root.setAttribute(LIVE, '');
  const label = document.createElement('label');
  label.className = 'atlas-who-label';
  label.textContent = 'Who is here?';
  const row = document.createElement('ul');
  row.className = 'atlas-who-row';
  row.setAttribute('aria-label', 'Here now');
  const line = document.createElement('form');
  line.className = 'atlas-who-line';
  line.noValidate = true;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'atlas-input atlas-who-name';
  input.id = `atlas-who-${v.id}`;
  label.htmlFor = input.id;
  input.placeholder = 'A name';
  input.maxLength = NAME_MOST;
  input.autocomplete = 'off';
  input.autocapitalize = 'words';
  input.spellcheck = false;
  input.enterKeyHint = 'done';
  input.dir = 'auto';
  input.setAttribute('data-strand-key', 'who:name');
  const go = document.createElement('button');
  go.type = 'submit';
  go.className = 'atlas-btn-primary atlas-who-add';
  go.textContent = 'Add';
  go.setAttribute('data-strand-key', 'who:add');
  keepsCaret(go);
  line.append(input, go);
  const offers = document.createElement('div');
  offers.className = 'atlas-who-offers';
  const said = document.createElement('p');
  said.className = 'atlas-home-strand-card-note';
  said.setAttribute('role', 'status');
  const again = document.createElement('div');
  again.className = 'atlas-who-again';
  again.setAttribute('aria-live', 'polite');
  const asked = document.createElement('div');
  asked.className = 'atlas-who-asked';
  root.append(label, row, line, offers, again, said, asked);

  let rowDrawn = '';
  const drawRow = (world: readonly Element[]): void => {
    const people = whoIsHere(world, v.id);
    const shown = people.slice(0, v.shown);
    const state = entryNow(v.worldId)?.state;
    const marks = (el: Element): string => proposedRowWord(el) + hiddenRowWord(el, state);
    const now = JSON.stringify([shown.map(el => [el.id, nameIn(el, true), marks(el)]), people.length, v.coming]);
    if (now === rowDrawn) return;
    rowDrawn = now;
    const had = row.contains(document.activeElement) ? document.activeElement!.closest('li')?.dataset.whoId : undefined;
    const items = shown.map(el => {
      const li = document.createElement('li');
      li.dataset.whoId = el.id;
      li.append(buildRefChip(el, 'element'));
      li.insertAdjacentHTML('beforeend', marks(el));
      return li;
    });
    const coming = v.coming.map(name => {
      const li = document.createElement('li');
      li.className = 'is-coming';
      const chip = document.createElement('span');
      chip.className = 'atlas-link-chip is-static';
      chip.textContent = name;
      li.append(chip);
      return li;
    });
    row.replaceChildren(...coming, ...items);
    if (people.length > shown.length) {
      const li = document.createElement('li');
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'atlas-btn-ghost atlas-who-more';
      more.setAttribute('data-strand-key', 'who:more');
      more.textContent = `+${people.length - shown.length} more`;
      more.addEventListener('click', e => {
        v.shown += WHO_MORE;
        v.repaint();
        if (e.detail === 0) focusOn(people[shown.length]?.id);
      });
      li.append(more);
      row.append(li);
    }
    if (had) focusOn(had);
  };
  const focusOn = (id: string | undefined): void => {
    [...row.children].find((li): li is HTMLElement => li instanceof HTMLElement && li.dataset.whoId === id)?.querySelector<HTMLElement>('[role="link"]')?.focus({ preventScroll: true });
  };

  let offersDrawn = '';
  const drawOffers = (world: readonly Element[]): void => {
    const people = offeredFor(world, v.id, typedIn(v), entryNow(v.worldId), id => v.moving.has(id) || isKeptHere(v.worldId, id));
    const state = entryNow(v.worldId)?.state;
    const words = people.map(el => offerWords(el, world));
    const now = JSON.stringify(people.map((el, i) => [el.id, words[i], hiddenRowWord(el, state), (el as { location?: unknown }).location]));
    if (now === offersDrawn) return;
    offersDrawn = now;
    const had = offers.contains(document.activeElement);
    offers.replaceChildren(...people.map((el, i) => {
      const one = document.createElement('div');
      one.className = 'atlas-who-offer';
      const press = document.createElement('button');
      press.type = 'button';
      press.className = 'atlas-btn-ghost';
      press.setAttribute('data-strand-key', `who:move:${el.id}`);
      press.textContent = words[i];
      keepsCaret(press);
      pressOncePerKey(press);
      press.addEventListener('click', () => {
        // The press goes with its line: the caret is in the line for the next name.
        input.focus({ preventScroll: true });
        move(v, el);
      });
      one.append(press);
      one.insertAdjacentHTML('beforeend', hiddenRowWord(el, state));
      return one;
    }));
    if (had) input.focus({ preventScroll: true });
  };

  let againDrawn = '[]';
  const drawAgain = (): void => {
    const names = refused.get(keyOf(v)) ?? [];
    const now = JSON.stringify(names);
    if (now === againDrawn) return;
    againDrawn = now;
    const had = again.contains(document.activeElement);
    again.replaceChildren(...names.map(name => {
      const one = document.createElement('div');
      one.className = 'atlas-who-offer';
      const words = document.createElement('span');
      words.textContent = `${inText(name)} is not saved yet.`;
      const press = (does: string, key: string, run: () => void): HTMLButtonElement => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'atlas-btn-ghost';
        b.textContent = does;
        b.setAttribute('data-strand-key', `who:${key}:${nameKey(name)}`);
        b.setAttribute('aria-label', `${does}: ${inText(name)}`);
        keepsCaret(b);
        pressOncePerKey(b);
        b.addEventListener('click', () => { input.focus({ preventScroll: true }); run(); });
        return b;
      };
      one.append(words, press('Try again', 'again', () => attempt(v, name)), press('Leave it', 'leave', () => { forget(v, name); v.repaint(); }));
      return one;
    }));
    if (had) input.focus({ preventScroll: true });
  };

  let tieDrawn: TieVisit | null = null;
  /** `letters`: only what is typed has changed, so the row stands as it was last drawn. */
  const paint = (letters = false): void => {
    const elements = getState().data.elements;
    const self = elementNow(v.id);
    if (!self || getState().active?.worldId !== v.worldId) return;
    const world = pageLore(self);
    turnedUp(v, world);
    if (!letters || v.seen !== elements) drawRow(world);
    v.seen = elements;
    drawOffers(world);
    drawAgain();
    if (!v.composing && input.value !== typedIn(v)) input.value = typedIn(v);
    said.textContent = v.said;
    if (v.tie && v.tie === tieDrawn) v.tie.repaint();
    else if (v.tie !== tieDrawn) {
      tieDrawn = v.tie;
      asked.replaceChildren(...(v.tie ? [buildTie(v.tie)] : []));
    }
  };

  input.addEventListener('compositionstart', () => { v.composing = true; });
  input.addEventListener('compositionend', () => { v.composing = false; });
  input.addEventListener('input', () => {
    setTyped(v, input.value);
    if (!blank(input.value)) { v.said = ''; dropTie(v); }
    paint(true);
  });
  // Enter held down is one press, and an Escape takes back what is typed, as in the other boxes of this page.
  line.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'Enter' && e.repeat) e.preventDefault();
    if (e.key !== 'Escape' || typedIn(v) === '') return;
    e.preventDefault();
    markEscapeOwned(e);
    setTyped(v, '');
    v.said = '';
    paint();
  });
  line.addEventListener('submit', e => {
    e.preventDefault();
    input.focus({ preventScroll: true });
    // A phone's keyboard composes every word, and its Enter may come before it says the last one is done.
    v.composing = false;
    add(v);
  });

  v.repaint = () => paint();
  v.focus = () => input.focus({ preventScroll: true });
  v.composing = false;
  onPage = v;
  paint();
  return root;
}
