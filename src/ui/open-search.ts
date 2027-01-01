/**
 * The way to the search box (Ctrl+K, /, the room strip's Search). Its code comes when it is first asked for, and on a
 * page just opened that takes a moment. Whoever types on at once means the box: their keys are held here and stand in
 * it when it comes, where a letter that fell through opened Notes, or went into the text they were writing.
 */
import { isMac } from '../core/hotkeys';

/** How long keys are held for a box that does not come. */
const HOLD_MS = 5000;
/** Keys with no letter that mean the box too: none of them does anything before it stands. */
const IDLE = new Set(['Enter', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Delete']);

let opening = false;

export function openSearch(): void {
  if (opening) return;
  opening = true;
  let typed = '';
  let calledOff = false;
  const onKey = (e: KeyboardEvent): void => {
    const altGr = e.getModifierState('AltGraph');
    // The browser's own, and Atlas's with Ctrl; Option writes letters on a Mac.
    if (e.metaKey || (e.ctrlKey && !altGr) || (e.altKey && !altGr && !isMac())) return;
    const letter = [...e.key].length === 1;
    if (letter) typed += e.key;
    else if (e.key === 'Backspace') typed = [...typed].slice(0, -1).join('');
    else if (e.key === 'Escape') { calledOff = true; letGo(); }
    else if (!IDLE.has(e.key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const letGo = (): void => { clearTimeout(timer); window.removeEventListener('keydown', onKey, true); };
  const timer = setTimeout(letGo, HOLD_MS);
  window.addEventListener('keydown', onKey, true);
  // A box whose code does not come is told by whoever listens for that (`core/reload-offer.ts`): the refusal goes on.
  void import('./command-palette')
    .then(m => { if (!calledOff) m.openCommandPalette(typed); })
    .finally(() => { letGo(); opening = false; });
}
