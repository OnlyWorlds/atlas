/**
 * Three doors, and nothing open yet (Atlas 1.153.0): what an empty strand asks first. Whoever made this world has one
 * thing in mind, and nobody can say which, so none of the three starts is chosen for them, no card is open and
 * nothing takes the focus. A press opens that start's card with the caret in its first field, and the doors become one row
 * of small buttons above it, in the doors' own columns, the open one lit; another button swaps the card, and each
 * keeps what was typed on it. Escape on a card that holds nothing closes it (`home-three-card.ts`).
 *
 * The group says its question, and each button whether its card is open.
 */
import { BRING_URL, ELEMENT_ICONS, ELEMENT_TYPE_COLORS } from '../core/constants';
import { escapeText } from '../core/dom-utils';
import { START_QUESTION, STARTS, type ThreeSlot } from '../core/strand-ties';
import { openCreateDoor } from '../ui/create-element-door';
import { toastManager } from '../ui/toast-manager';
import { act, type StrandPanelOptions } from './home-strand-acts';
import { caretKey, memory, openStart, type StrandContext } from './home-strand-model';

/** How soon after a door was pressed a second click in the same spot is that press again. */
const TWICE_MS = 400;
let doorPressedAt = -Infinity;

/** The second press of a double click on a door may land anywhere in the panel drawn since: it takes no caret from the field it is in. */
export function keepCaretFromSecondPress(panel: HTMLElement): void {
  panel.addEventListener('mousedown', e => { if (performance.now() - doorPressedAt < TWICE_MS) e.preventDefault(); });
}

/** The open start's card, as its button names it. */
export const START_CARD_ID = 'atlas-home-start-card';

/** The doors, or with `open` the row over that start's card. */
export function buildDoors(open: ThreeSlot | null, c: StrandContext, opts: StrandPanelOptions, level: 2 | 3): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'atlas-home-doors';
  wrap.setAttribute('data-role', 'strand-doors');
  wrap.setAttribute('role', 'group');
  const h = document.createElement(`h${level}`);
  h.className = 'atlas-home-doors-title';
  h.id = 'atlas-home-doors-title';
  h.textContent = START_QUESTION;
  wrap.setAttribute('aria-labelledby', h.id);
  const list = document.createElement('div');
  list.className = `atlas-home-doors-list${open ? ' is-row' : ''}`;
  for (const s of STARTS) {
    const type = s.slot === 'opener' ? 'narrative' : s.slot;
    const b = act('', `start:${s.slot}`, (e?: Event) => {
      // The second click of a double one lands on the row that took the doors' place: it is no other choice, and the
      // caret goes back into the open card. A finger that comes to the same spot a moment later is one.
      const twice = open !== null && e instanceof MouseEvent && e.detail > 1 && performance.now() - doorPressedAt < TWICE_MS;
      const slot = twice ? open : s.slot;
      if (!open) doorPressedAt = performance.now();
      memory.said = null;
      memory.ask = null;
      openStart(c.worldId, slot);
      memory.askFocus = { worldId: c.worldId, key: caretKey(slot) };
      opts.redraw();
    }, 'atlas-home-door');
    b.style.setProperty('--type-color', ELEMENT_TYPE_COLORS[type]);
    b.setAttribute('aria-expanded', String(s.slot === open));
    if (s.slot === open) b.setAttribute('aria-controls', START_CARD_ID);
    b.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">${escapeText(ELEMENT_ICONS[type] ?? 'category')}</span><span class="atlas-home-door-words"><span class="atlas-home-door-title"></span></span>`;
    b.querySelector('.atlas-home-door-title')!.textContent = open ? s.short : s.title;
    if (!open) {
      const under = document.createElement('span');
      under.className = 'atlas-home-door-under';
      under.textContent = s.under;
      // The space is for a reader: the two are drawn as two lines.
      b.querySelector('.atlas-home-door-words')!.append(' ', under);
    }
    list.appendChild(b);
  }
  wrap.append(h, list);
  return wrap;
}

/** Under the shut doors, for whoever has none of the three in mind: New, with no type chosen; or a world made elsewhere. */
export function buildElse(): HTMLElement {
  const p = document.createElement('p');
  p.className = 'atlas-home-doors-else';
  p.setAttribute('data-role', 'strand-else');
  const bring = document.createElement('a');
  bring.className = 'atlas-btn-link';
  bring.href = BRING_URL;
  bring.target = '_blank';
  bring.rel = 'noopener';
  bring.textContent = 'bring a world from another app';
  p.append('Something else? An Object, a Creature, a Language and more are under ', act('+ New', 'start:else', () => openCreateDoor(toastManager, { noTypeYet: true }), 'atlas-btn-link'), '. Or ', bring, '.');
  return p;
}
