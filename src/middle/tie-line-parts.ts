/**
 * The line that says who a Character is to another, as it is drawn wherever it is asked (Atlas 1.151.0): "is Marit
 * Oske's [ brother ]", whose it is as a name or, with several to choose from, a list; and the one box for the word.
 * A Character's page (`element-detail-tie.ts`) and the card for another Character on Home (`home-three-second.ts`)
 * share it; when the word is written, and what is said of it, is theirs.
 */
import type { Element } from '../core/types';
import { possessive } from '../core/possessive';
import { nameIn } from '../core/strand-ties';
import { WORD_MOST } from '../core/tie-word';
import { nameOrUnnamed } from '../core/type-words';

export interface TieLineParts {
  line: HTMLElement;
  /** Whose it is; the list in it, where there is one. */
  who: HTMLElement;
  box: HTMLTextAreaElement;
  /** Says that the word is as long as it can be. */
  full: HTMLElement;
  /** Whose it is drawn, of `people`; the list keeps its node, and the focus, and is filled again only when a name or the choice moved. */
  drawWho(me: string, people: readonly Element[], other: Element): void;
  /** The box as tall as what is typed, up to the lines its style lets it take; and at its end, said. */
  fit(): void;
}

export function buildTieLine(on: {
  /** Begins the keys the focus comes back by. */
  key: string;
  typed: (text: string) => void;
  chose: (id: string) => void;
  /** Enter in the box, a phone's too. */
  enter: () => void;
  toList?: () => void;
}): TieLineParts {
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
  box.setAttribute('data-strand-key', `${on.key}:word`);
  line.append(who, box);
  const full = document.createElement('p');
  full.className = 'atlas-home-strand-card-note';
  full.dataset.role = 'tie-full';
  full.setAttribute('role', 'status');

  let whoDrawn = '';
  const drawWho = (me: string, people: readonly Element[], other: Element): void => {
    const name = nameIn(other);
    box.setAttribute('aria-label', `Who ${me} is to ${name}`);
    const now = JSON.stringify(people.map(p => [p.id, nameIn(p)]).concat([[other.id]]));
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
      list.setAttribute('data-strand-key', `${on.key}:who`);
      if (on.toList) list.addEventListener('pointerdown', on.toList);
      list.addEventListener('change', () => on.chose(list.value));
      who.replaceChildren('is ', list, document.createElement('span'));
    }
    list.replaceChildren(...people.map(p => {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = nameOrUnnamed(p, { start: true });
      return o;
    }));
    list.value = other.id;
    who.lastElementChild!.textContent = possessive(name).slice(name.length);
  };

  const fit = (): void => {
    full.textContent = box.value.length >= WORD_MOST ? "That's as long as it can be here. There's room for the rest on its own page." : '';
    if (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')) return;
    box.style.height = 'auto';
    if (box.scrollHeight > 0) box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
  };
  box.addEventListener('input', () => {
    // One line of words, however they came in (a drop, a phone's own Enter): a break is a space.
    if (/[\r\n]/.test(box.value)) { const at = box.selectionStart; box.value = box.value.replace(/\r?\n|\r/g, ' '); box.setSelectionRange(at, at); }
    fit();
    on.typed(box.value);
  });
  // A phone's keyboard may say no key for its Enter, only what it is about to do.
  box.addEventListener('beforeinput', e => {
    if (e.inputType !== 'insertLineBreak' && e.inputType !== 'insertParagraph') return;
    e.preventDefault();
    if (!e.isComposing) on.enter();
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
    if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) on.enter(); }
  });
  return { line, who, box, full, drawWho, fit };
}
