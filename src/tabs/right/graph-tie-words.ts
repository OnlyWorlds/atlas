/**
 * The words on a line of the Web that stands for a plain tie (`core/plain-tie.ts`): each a press that opens its
 * Relation's page, one under the other, three at most and then "+2", a press that shows the rest in their place. Where they stand on
 * the line is `graph-labels.ts`'s. A word is somebody's own: text, never markup.
 */
import { pressOncePerKey } from '../../core/dom-utils';
import { drawnWord, headOf, lineText, lineWords, tieSaid, type PlainTie } from '../../core/plain-tie';

export interface TieWordsOpts {
  /** An element's name inside a sentence. */
  nameOf: (id: string, start?: boolean) => string;
  open: (relationId: string) => void;
  /** The tie whose own page is open, if it is among these: marked, and never behind the "+2". */
  here: string | null;
  /** The words take another size: place them again. */
  resized: () => void;
}

export function drawTieWords(ties: readonly PlainTie[], o: TieWordsOpts): HTMLElement {
  const root = document.createElement('div');
  root.className = 'atlas-context-graph-tie';
  root.dataset.role = 'tie-words';
  const head = headOf(ties);
  const press = (text: string, label: string, title: string, run: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'atlas-context-graph-tie-word';
    b.textContent = text;
    b.setAttribute('aria-label', label);
    b.title = title;
    // Its own press: neither the picture's (which lets go of who is chosen) nor a drag of it.
    b.addEventListener('click', e => { e.stopPropagation(); run(); });
    return b;
  };
  const word = (t: PlainTie): HTMLElement => {
    const said = tieSaid(t, o.nameOf);
    const b = press(lineText(t, head, drawnWord), `${said}. Open`, said, () => o.open(t.id));
    b.dataset.tieId = t.id;
    b.dir = 'auto';
    if (t.id === o.here) {
      b.classList.add('is-here');
      b.setAttribute('aria-current', 'page');
      b.setAttribute('aria-label', said);
    }
    return b;
  };
  const draw = (shown: readonly PlainTie[], more: number): void => {
    const parts: HTMLElement[] = shown.map(word);
    if (more > 0) {
      const [{ a, b }] = ties;
      const rest = press(`+${more}`, `+${more} more between ${o.nameOf(a)} and ${o.nameOf(b)}. Show`, ties.slice(shown.length).map(t => lineText(t, head)).join(', '), () => {
        draw(ties, 0);
        o.resized();
        root.querySelectorAll('button')[shown.length]?.focus({ preventScroll: true });
      });
      pressOncePerKey(rest);
      parts.push(rest);
    }
    root.replaceChildren(...parts);
  };
  const { shown, more } = lineWords(ties);
  if (ties.findIndex(t => t.id === o.here) >= shown.length) draw(ties, 0); else draw(shown, more);
  return root;
}

/** The arrow head of a line whose word goes one way: a mark, since the word's own name says the same. */
export function drawTieHead(): HTMLElement {
  const head = document.createElement('span');
  head.className = 'atlas-context-graph-tie-head';
  head.setAttribute('aria-hidden', 'true');
  return head;
}
