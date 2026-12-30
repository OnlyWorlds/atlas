/**
 * The line that says who a new Character is to another, drawn (Atlas 1.150.0): "is Marit Oske's [ brother ]",
 * under the ticks of a short page (`element-detail-short.ts`). Its rules are `core/tie-line.ts`, its writes
 * `ui/tie-write.ts`.
 *
 *   Whoever types has said it: the word is written on Enter, or when the line is left; left empty it writes
 *   nothing. Going from the word to whose it is does not leave the line, and neither does another window beside
 *   it; the page put away does, as it does for the Description.
 *   Written, it is a line of its own above, to open, take away, or press to have its words back in the box and
 *   put them right in the same Relation; and the box stands empty for the next.
 *   What was refused stays in the box; a write that failed is tried once more as the page is left, and then said.
 *
 *   The box is the same node for as long as its page stands, so what is typed next is never under a redraw.
 */
import type { Element } from '../core/types';
import { getState } from '../core/state';
import { markEscapeOwned } from '../core/escape-mark';
import { onLeaveWorld } from '../core/leave-flush';
import { possessive } from '../core/possessive';
import { elementHash, navigate } from '../core/router';
import { nameIn } from '../core/strand-ties';
import { tiePeople, tieReads, tiesOfPerson, tieOf, waitingTie, wordSentence } from '../core/tie-line';
import { isSentence, tidyWord, WORD_MOST } from '../core/tie-word';
import { nameOrUnnamed } from '../core/type-words';
import { isKeptHere } from '../sync/sync-attach';
import { afterPress } from '../ui/press';
import { takeTieAway, writeTie, type TieOutcome } from '../ui/tie-write';
import { toastManager } from '../ui/toast-manager';
import { act } from './home-strand-acts';

/** What one opening of the page remembers of its line. */
export interface TieVisit {
  worldId: string;
  id: string;
  /** Whom the line offers, read once as the page opens. */
  people: readonly string[];
  /** Whose it is, and what is typed. */
  other: string;
  text: string;
  writing: boolean;
  said: string;
  /** The word that was refused, with whose it was: leaving the box again does not try the same again. */
  refused: string;
  /** That word was refused by a write that failed, not for a reason: it may do another time. */
  failed: boolean;
  /** Its page was left. */
  gone: boolean;
  /** What this page wrote, as the folder kept it, by the Relation's id. */
  made: Map<string, Element>;
  /** Of those, the one whose words are back in the box to be put right. */
  hand: string | null;
  /** Of those, the ones being taken away. */
  taking: Set<string>;
  repaint: () => void;
}

/** The line of this opening; null where it has nobody to offer. */
export function openTie(worldId: string, el: Element): TieVisit | null {
  const s = getState();
  const people = tiePeople(el, s.data.elements, s.registry.worlds.find(w => w.id === worldId), id => isKeptHere(worldId, id));
  return people.length === 0 ? null
    : { worldId, id: el.id, people, other: people[0], text: '', writing: false, said: '', refused: '', failed: false, gone: false, made: new Map(), hand: null, taking: new Set(), repaint: () => {} };
}

/** Writes under way, and the line on the page now: both finished before a world is left. */
const writes = new Set<Promise<void>>();
let onPage: { root: HTMLElement; line: TieVisit } | null = null;
const pageLine = (): TieVisit | null => (onPage?.root.isConnected ? onPage.line : null);
const landedAll = async (): Promise<void> => { while (writes.size > 0) await Promise.all([...writes]); };
onLeaveWorld(async () => {
  const line = pageLine();
  if (line) commit(line, 'leaving');
  await landedAll();
  // What was under way already when the world was left had its first try only.
  if (line?.failed) { commit(line, 'leaving'); await landedAll(); }
});
/**
 * The page put away, a phone's or a tab's, or closed: a new word is written then, as the Description is, and half of
 * one can be taken away again. A line in hand is not: half its words would stand where the whole of them stood. They
 * are still in the box when the page comes back.
 */
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
  const line = pageLine();
  if (document.visibilityState === 'hidden' && line && line.hand === null) commit(line, 'left');
});

/** The page is left for another: a word still in its box is written, one that failed tried once more, and said where the person is now if it can't be. */
export function leaveTie(t: TieVisit | null | undefined): void {
  if (!t || t.gone) return;
  t.gone = true;
  commit(t, 'leaving');
}

const KEY = 'data-strand-key';
const byIdNow = (): Map<string, Element> => new Map(getState().data.elements.map(e => [e.id, e] as const));

/**
 * Write what is typed. `asked` by Enter; `left` when the line is left, which does not try the same refused word
 * again; `leaving` with the page or the world, which tries once more what failed, and says it when that fails too.
 */
function commit(t: TieVisit, how: 'asked' | 'left' | 'leaving'): void {
  const word = tidyWord(t.text);
  const instead = (t.hand && t.made.get(t.hand)) || null;
  // Asked for with its line gone meanwhile, the same words are a new line; only left, they are let go with it.
  const stands = how !== 'asked' || byIdNow().has(t.hand ?? '');
  if (instead && !t.writing && (word === '' || (stands && unchanged(t, instead, word)))) { putDown(t); t.repaint(); return; }
  const at = asked(t);
  if (t.writing || word === '' || (t.refused === at && (how === 'left' || (how === 'leaving' && !t.failed)))) return;
  const byId = byIdNow();
  const me = byId.get(t.id);
  const other = byId.get(t.other);
  const sentence = me && other ? wordSentence(me, other, word) : word;
  const again = t.failed && t.refused === at;
  t.writing = true;
  t.said = '';
  t.repaint();
  const landed = (out: TieOutcome): void => {
    t.writing = false;
    t.refused = '';
    t.failed = false;
    if (out.result === 'wrote') { t.made.set(out.made.id, out.made); putDown(t); t.said = 'Saved'; }
    else if (out.result === 'there') { putDown(t); t.said = out.words; }
    else {
      t.refused = at;
      t.failed = out.words === null;
      t.said = out.words === null ? 'Not saved' : `Not saved: ${out.words}`;
      if (how === 'leaving' || t.gone || pageLine() !== t) {
        if (t.failed && !again) { commit(t, 'leaving'); return; }
        // The page is gone, and the word with it: said where the person is now.
        toastManager.show(`Not saved: ${sentence}.`, 'info', 20000);
        t.failed = false;
      }
    }
    afterPress(() => t.repaint());
  };
  const run: Promise<void> = writeTie(t.worldId, t.id, t.other, word, instead)
    .catch((err): TieOutcome => { console.error('[element-detail] a word between two failed:', err); return { result: 'not', words: null }; })
    .then(landed)
    .finally(() => { writes.delete(run); });
  writes.add(run);
}

/** What a write would say now, and of whom: a refusal is remembered by it. */
const asked = (t: TieVisit): string => `${t.other}|${tidyWord(t.text)}|${t.hand ?? ''}`;

/** The box empty, and nothing in hand: what was there stands as it did. */
function putDown(t: TieVisit): void {
  t.text = '';
  t.hand = null;
  t.said = '';
  t.refused = '';
}

/** What a Relation this page wrote says, for the box: its word, and whose it is. */
function wordOf(t: TieVisit, made: Element): { other: string; word: string } | null {
  const tie = tieOf(made, byIdNow());
  return tie && { other: tie.a === t.id ? tie.b : tie.a, word: tie.word };
}
function unchanged(t: TieVisit, made: Element, word: string): boolean {
  const was = wordOf(t, made);
  return was?.word === word && was.other === t.other;
}

/** A row's own Relation, as this page wrote it last: a word put right on the way to the press lands first, and counts as this page's. */
async function takeAway(t: TieVisit, id: string): Promise<void> {
  t.taking.add(id);
  t.repaint();
  await landedAll();
  const made = t.made.get(id);
  if (!made) { t.taking.delete(id); return; }
  if (t.hand === id) putDown(t);
  const out = await takeTieAway(t.worldId, made);
  t.taking.delete(id);
  if (typeof out === 'object') {
    toastManager.info(`Not taken away: ${out.kept}`);
    navigate(elementHash(t.worldId, made.id));
    return;
  }
  if (out === 'gone') t.made.delete(made.id);
  t.said = out === 'gone' ? 'Taken away' : 'Not taken away';
  afterPress(() => t.repaint());
}

/** On a tie's own short page: a sentence whole, since the title has room for its beginning; null for a word, which the title says. */
export function buildTieWhole(el: Element): HTMLElement | null {
  const byId = byIdNow();
  const tie = tieOf(el, byId);
  if (!tie || !isSentence(tie.word)) return null;
  const p = document.createElement('p');
  p.className = 'atlas-tie-whole';
  p.dataset.role = 'tie-whole';
  p.textContent = `${tieReads(tie, '', byId)}.`;
  return p;
}

export function buildTie(t: TieVisit): HTMLElement {
  const root = document.createElement('div');
  root.className = 'atlas-tie';
  root.dataset.role = 'tie';
  const held = document.createElement('div');
  held.className = 'atlas-tie-held';
  const line = document.createElement('div');
  line.className = 'atlas-tie-line';
  const who = document.createElement('span');
  who.className = 'atlas-tie-who';
  const box = document.createElement('textarea');
  box.rows = 1;
  box.className = 'atlas-input atlas-tie-word';
  box.maxLength = WORD_MOST;
  box.placeholder = 'brother, debtor, old friend…';
  box.autocomplete = 'off';
  box.enterKeyHint = 'done';
  box.dir = 'auto';
  box.setAttribute(KEY, 'tie:word');
  line.append(who, box);
  const said = document.createElement('p');
  said.className = 'atlas-home-strand-card-note';
  said.setAttribute('role', 'status');
  const full = document.createElement('p');
  full.className = 'atlas-home-strand-card-note';
  full.dataset.role = 'tie-full';
  full.setAttribute('role', 'status');
  root.append(held, line, said, full);

  let whoDrawn = '';
  const drawWho = (byId: ReadonlyMap<string, Element>, me: Element, people: readonly Element[]): void => {
    const other = byId.get(t.other)!;
    const name = nameIn(other);
    box.setAttribute('aria-label', `Who ${nameIn(me)} is to ${name}`);
    const now = JSON.stringify(people.map(p => [p.id, nameIn(p)]).concat([[t.other]]));
    if (now === whoDrawn) return;
    whoDrawn = now;
    const strong = document.createElement('strong');
    if (people.length === 1) {
      strong.textContent = name;
      who.replaceChildren('is ', strong, possessive(name).slice(name.length));
      return;
    }
    // Drawn again on a choice, for the letter after the name; the list itself keeps its node, and the focus.
    const had = who.querySelector('select');
    const list = had ?? document.createElement('select');
    if (!had) {
      list.className = 'atlas-select atlas-tie-list';
      list.setAttribute('aria-label', 'Whose');
      list.setAttribute(KEY, 'tie:who');
      list.addEventListener('pointerdown', toList);
      list.addEventListener('change', () => { t.other = list.value; t.said = ''; paint(); });
      who.replaceChildren('is ', list, document.createElement('span'));
    }
    list.replaceChildren(...people.map(p => {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = nameOrUnnamed(p, { start: true });
      return o;
    }));
    list.value = t.other;
    who.lastElementChild!.textContent = possessive(name).slice(name.length);
  };

  let heldDrawn = '';
  const drawHeld = (byId: ReadonlyMap<string, Element>): void => {
    const said = tiesOfPerson(getState().data.elements, t.id);
    // Written here, and held for review since: no tie of the world's yet, but still this person's own word.
    const waiting = [...t.made.keys()].flatMap(id => waitingTie(byId.get(id), byId) ?? []);
    const ties = [...said, ...waiting];
    // Only when a line changed: leaving the box to press one of these begins a write, and the press must land.
    const now = JSON.stringify(ties.map(tie => [tie.id, tieReads(tie, t.id, byId), nameIn(byId.get(tie.id)!), t.made.has(tie.id), t.taking.has(tie.id), waiting.includes(tie), t.hand === tie.id]));
    if (now === heldDrawn) return;
    heldDrawn = now;
    const had = held.contains(document.activeElement) ? document.activeElement!.getAttribute(KEY) : null;
    held.replaceChildren(...ties.map(tie => {
      const rel = byId.get(tie.id)!;
      const row = document.createElement('p');
      row.className = 'atlas-tie-row';
      row.dataset.tieId = tie.id;
      const made = t.made.get(tie.id);
      // What this page wrote can be put right: a press on the words has them back in the box.
      const words = document.createElement(made ? 'button' : 'span');
      words.className = 'atlas-tie-said';
      words.textContent = tieReads(tie, t.id, byId);
      if (words instanceof HTMLButtonElement) {
        words.type = 'button';
        words.title = 'Change it';
        words.setAttribute('aria-label', `Change: ${words.textContent}`);
        words.setAttribute(KEY, `tie:change:${tie.id}`);
        words.addEventListener('click', () => pick(tie.id));
      }
      row.classList.toggle('is-in-hand', t.hand === tie.id);
      const open = act('Open', `tie:open:${tie.id}`, () => navigate(elementHash(t.worldId, tie.id)));
      open.setAttribute('aria-label', `Open ${nameIn(rel)}`);
      if (waiting.includes(tie)) {
        const wait = document.createElement('span');
        wait.className = 'atlas-tie-wait';
        wait.textContent = 'waits for review';
        words.append(' ', wait);
      }
      const acts = document.createElement('span');
      acts.className = 'atlas-tie-acts';
      acts.append(open);
      row.append(words, acts);
      if (made) {
        const take = act('Take away', `tie:take:${tie.id}`, () => {});
        take.disabled = t.taking.has(tie.id);
        take.addEventListener('click', e => {
          // The press goes with its line: a keyboard goes on in the box the next word goes in.
          if (e.detail === 0) box.focus({ preventScroll: true });
          void takeAway(t, tie.id);
        });
        take.setAttribute('aria-label', `Take away ${nameIn(rel)}`);
        acts.append(take);
      }
      return row;
    }));
    if (had) [...held.querySelectorAll<HTMLElement>(`[${KEY}]`)].find(x => x.getAttribute(KEY) === had)?.focus({ preventScroll: true });
  };

  /** The words of a line this page wrote, back in the box, whose it is with them. A word still being written lands first. */
  function pick(id: string): void {
    void Promise.all([...writes]).then(() => {
      const made = t.made.get(id);
      const was = made && wordOf(t, made);
      if (!was || t.writing || !byIdNow().has(was.other)) return;
      // Words that were refused stand in the box, of a new line or of one in hand: they are not written over.
      if (tidyWord(t.text) !== '') {
        t.said = 'The words in the box are not saved yet. Press Enter to try them again, or Escape to let them go.';
        t.repaint();
        return;
      }
      putDown(t);
      t.hand = id;
      t.other = was.other;
      t.text = was.word;
      t.repaint();
      // The page may have been drawn again when the word before landed: the box that stands there now.
      const now = pageLine() === t ? onPage!.root.querySelector<HTMLTextAreaElement>('.atlas-tie-word') : null;
      now?.focus({ preventScroll: true });
      now?.setSelectionRange(t.text.length, t.text.length);
    });
  }

  function paint(): void {
    const byId = byIdNow();
    const me = byId.get(t.id);
    if (!me) return;
    const people = t.people.flatMap(id => byId.get(id) ?? []);
    if (!byId.has(t.other)) {
      // Whose it was is gone from the world: the word stays, and is said of nobody else unless it is asked for.
      t.other = people[0]?.id ?? '';
      // Nor of somebody else in the line that was in hand: that one stands as it is.
      t.hand = null;
      if (t.text) { t.refused = asked(t); t.said = 'Not saved: that Character is not in this world any more.'; }
    }
    line.hidden = people.length === 0;
    if (people.length > 0) {
      drawWho(byId, me, people);
    }
    drawHeld(byId);
    if (box.value !== t.text) box.value = t.text;
    fit();
    box.readOnly = t.writing;
    const list = who.querySelector('select');
    if (list) list.disabled = t.writing;
    said.textContent = t.said;
  }

  /** On the way to the list: some browsers give it no focus on a press, so what comes after is watched for once. */
  let going = false;
  function toList(): void {
    if (document.activeElement !== box) return;
    going = true;
    const next = (e: Event): void => {
      if (e.target instanceof Node && line.contains(e.target)) return;
      document.removeEventListener('pointerdown', next, true);
      if (!line.contains(document.activeElement)) commit(t, 'left');
    };
    document.addEventListener('pointerdown', next, true);
  }
  line.addEventListener('focusin', () => { going = false; });
  line.addEventListener('focusout', e => {
    if (going || (e.relatedTarget instanceof Node && line.contains(e.relatedTarget))) return;
    // Another window took the focus and gives it back here: the line is still in sight, and nobody has left it.
    if (line.contains(document.activeElement)) return;
    commit(t, 'left');
  });
  /** As tall as what is typed, up to the lines its style lets it take; and at its end, said. */
  function fit(): void {
    full.textContent = box.value.length >= WORD_MOST ? "That's as long as it can be here. There's room for the rest on its own page." : '';
    if (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')) return;
    box.style.height = 'auto';
    if (box.scrollHeight > 0) box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
  }
  box.addEventListener('input', () => {
    // One line of words, however they came in (a drop, a phone's own Enter): a break is a space.
    if (/[\r\n]/.test(box.value)) { const at = box.selectionStart; box.value = box.value.replace(/\r?\n|\r/g, ' '); box.setSelectionRange(at, at); }
    t.text = box.value;
    fit();
    if (t.said) { t.said = ''; said.textContent = ''; }
  });
  // A phone's keyboard may say no key for its Enter, only what it is about to do.
  box.addEventListener('beforeinput', e => {
    if (e.inputType !== 'insertLineBreak' && e.inputType !== 'insertParagraph') return;
    e.preventDefault();
    if (!e.isComposing) commit(t, 'asked');
  });
  box.addEventListener('paste', e => {
    const text = e.clipboardData?.getData('text') ?? '';
    if (!/[\r\n]/.test(text) || box.readOnly) return;
    // A line break is a space here.
    e.preventDefault();
    const [from, to] = [box.selectionStart, box.selectionEnd];
    box.setRangeText(text.replace(/\s+/g, ' ').slice(0, Math.max(0, WORD_MOST - box.value.length + to - from)), from, to, 'end');
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  box.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) commit(t, 'asked'); }
  });
  // From the box and from the list beside it: what is typed goes, and a line in hand stands as it was, the box empty or not.
  line.addEventListener('keydown', e => {
    if (e.isComposing || e.key !== 'Escape' || (t.text === '' && t.hand === null) || t.writing) return;
    e.preventDefault();
    markEscapeOwned(e);
    putDown(t);
    paint();
  });

  t.repaint = paint;
  onPage = { root, line: t };
  paint();
  return root;
}
