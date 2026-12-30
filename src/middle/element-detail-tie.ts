/**
 * The line that says who a new Character is to another, drawn (Atlas 1.150.0): "is Marit Oske's [ brother ]",
 * under the ticks of a short page (`element-detail-short.ts`). Its rules are `core/tie-line.ts`, its writes
 * `ui/tie-write.ts`.
 *
 *   Whoever types has said it: the word is written on Enter, or when the line is left; left empty it writes
 *   nothing. Going from the word to whose it is does not leave the line, and neither does another window.
 *   Written, it is a line of its own above, to open or take away, and the box stands empty for the next.
 *   What was refused stays in the box, and is said beside the page when the page is gone.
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
import { tiePeople, tieReads, tiesOfPerson, wordSentence } from '../core/tie-line';
import { tidyWord, WORD_MOST } from '../core/tie-word';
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
  /** What this page wrote, as the folder kept it, by the Relation's id. */
  made: Map<string, Element>;
  /** Of those, the ones being taken away. */
  taking: Set<string>;
  repaint: () => void;
}

/** The line of this opening; null where it has nobody to offer. */
export function openTie(worldId: string, el: Element): TieVisit | null {
  const s = getState();
  const people = tiePeople(el, s.data.elements, s.registry.worlds.find(w => w.id === worldId), id => isKeptHere(worldId, id));
  return people.length === 0 ? null
    : { worldId, id: el.id, people, other: people[0], text: '', writing: false, said: '', refused: '', made: new Map(), taking: new Set(), repaint: () => {} };
}

/** Writes under way, and the line on the page now: both finished before a world is left. */
const writes = new Set<Promise<void>>();
let onPage: { root: HTMLElement; commit: () => void } | null = null;
onLeaveWorld(async () => {
  if (onPage?.root.isConnected) onPage.commit();
  await Promise.all([...writes]);
});

const KEY = 'data-strand-key';
const byIdNow = (): Map<string, Element> => new Map(getState().data.elements.map(e => [e.id, e] as const));

/** Write what is typed. `asked`: by Enter, which tries a refused word again. */
function commit(t: TieVisit, asked: boolean): void {
  const word = tidyWord(t.text);
  const at = `${t.other}|${word}`;
  if (t.writing || word === '' || (!asked && t.refused === at)) return;
  const byId = byIdNow();
  const me = byId.get(t.id);
  const other = byId.get(t.other);
  const sentence = me && other ? wordSentence(me, other, word) : word;
  t.writing = true;
  t.said = '';
  t.repaint();
  const landed = (out: TieOutcome): void => {
    t.writing = false;
    t.refused = '';
    if (out.result === 'wrote') { t.made.set(out.made.id, out.made); t.text = ''; t.said = 'Saved'; }
    else if (out.result === 'there') { t.text = ''; t.said = out.words; }
    else {
      t.refused = at;
      t.said = out.words === null ? 'Not saved' : `Not saved: ${out.words}`;
      // The page is gone, and the word with it: said where the person is now.
      if (onPage?.root.isConnected !== true || lineOf !== t) toastManager.show(`Not saved: ${sentence}.`, 'info', 20000);
    }
    afterPress(() => t.repaint());
  };
  const run: Promise<void> = writeTie(t.worldId, t.id, t.other, word).then(landed)
    .catch(err => { console.error('[element-detail] a word between two failed:', err); landed({ result: 'not', words: null }); })
    .finally(() => { writes.delete(run); });
  writes.add(run);
}
/** Whose line is on the page now. */
let lineOf: TieVisit | null = null;

async function takeAway(t: TieVisit, made: Element): Promise<void> {
  t.taking.add(made.id);
  t.repaint();
  const out = await takeTieAway(t.worldId, made);
  t.taking.delete(made.id);
  if (typeof out === 'object') {
    toastManager.info(`Not taken away: ${out.kept}`);
    navigate(elementHash(t.worldId, made.id));
    return;
  }
  if (out === 'gone') t.made.delete(made.id);
  t.said = out === 'gone' ? 'Taken away' : 'Not taken away';
  afterPress(() => t.repaint());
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
  const box = document.createElement('input');
  box.type = 'text';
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
  root.append(held, line, said);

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
    const ties = tiesOfPerson(getState().data.elements, t.id);
    // Only when a line changed: leaving the box to press one of these begins a write, and the press must land.
    const now = JSON.stringify(ties.map(tie => [tie.id, tieReads(tie, t.id, byId), nameIn(byId.get(tie.id)!), t.made.has(tie.id), t.taking.has(tie.id)]));
    if (now === heldDrawn) return;
    heldDrawn = now;
    const had = held.contains(document.activeElement) ? document.activeElement!.getAttribute(KEY) : null;
    held.replaceChildren(...ties.map(tie => {
      const rel = byId.get(tie.id)!;
      const row = document.createElement('p');
      row.className = 'atlas-tie-row';
      row.dataset.tieId = tie.id;
      const words = document.createElement('span');
      words.className = 'atlas-tie-said';
      words.textContent = tieReads(tie, t.id, byId);
      const open = act('Open', `tie:open:${tie.id}`, () => navigate(elementHash(t.worldId, tie.id)));
      open.setAttribute('aria-label', `Open ${nameIn(rel)}`);
      row.append(words, open);
      const made = t.made.get(tie.id);
      if (made) {
        const take = act('Take away', `tie:take:${tie.id}`, () => {});
        take.disabled = t.taking.has(tie.id);
        take.addEventListener('click', e => {
          // The press goes with its line: a keyboard goes on in the box the next word goes in.
          if (e.detail === 0) box.focus({ preventScroll: true });
          void takeAway(t, made);
        });
        take.setAttribute('aria-label', `Take away ${nameIn(rel)}`);
        row.append(take);
      }
      return row;
    }));
    if (had) [...held.querySelectorAll<HTMLElement>(`[${KEY}]`)].find(x => x.getAttribute(KEY) === had)?.focus({ preventScroll: true });
  };

  function paint(): void {
    const byId = byIdNow();
    const me = byId.get(t.id);
    if (!me) return;
    const people = t.people.flatMap(id => byId.get(id) ?? []);
    if (!byId.has(t.other)) {
      // Whose it was is gone from the world: the word stays, and is said of nobody else unless it is asked for.
      t.other = people[0]?.id ?? '';
      if (t.text) { t.refused = `${t.other}|${tidyWord(t.text)}`; t.said = 'Not saved: that Character is not in this world any more.'; }
    }
    line.hidden = people.length === 0;
    if (people.length > 0) {
      drawWho(byId, me, people);
    }
    drawHeld(byId);
    if (box.value !== t.text) box.value = t.text;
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
      if (!line.contains(document.activeElement)) commit(t, false);
    };
    document.addEventListener('pointerdown', next, true);
  }
  line.addEventListener('focusin', () => { going = false; });
  line.addEventListener('focusout', e => {
    if (going || (e.relatedTarget instanceof Node && line.contains(e.relatedTarget))) return;
    // Another window took the focus, and gives it back here: nobody has left the line with half a word in it.
    if (line.contains(document.activeElement)) return;
    commit(t, false);
  });
  box.addEventListener('input', () => {
    t.text = box.value;
    if (t.said) { t.said = ''; said.textContent = ''; }
  });
  box.addEventListener('paste', e => {
    const text = e.clipboardData?.getData('text') ?? '';
    if (!/[\r\n]/.test(text) || box.readOnly) return;
    // A one-line box drops a line break and joins the words round it.
    e.preventDefault();
    box.setRangeText(text.replace(/\s+/g, ' ').slice(0, WORD_MOST), box.selectionStart ?? 0, box.selectionEnd ?? 0, 'end');
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
  box.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) commit(t, true); return; }
    if (e.key !== 'Escape' || t.text === '' || t.writing) return;
    e.preventDefault();
    markEscapeOwned(e);
    t.text = '';
    t.said = '';
    paint();
  });

  t.repaint = paint;
  onPage = { root, commit: () => commit(t, false) };
  lineOf = t;
  paint();
  return root;
}
