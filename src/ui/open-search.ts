/**
 * The way to the search box (Ctrl+K, /, the room strip's Search). Its code comes when it is first asked for, and on a
 * page just opened that takes a moment. Whoever types on at once means the box: their keys are held here and stand in
 * it when it comes, where a letter that fell through opened Notes, or went into the text they were writing.
 *
 * Escape, a press elsewhere and a window opened meanwhile call it off: no box comes then, and no key is held. Asking
 * again, before the code has come or after, begins anew.
 */
import { isModalOpen, isMac } from '../core/hotkeys';

/** How long keys are held for a box that does not come. */
const HOLD_MS = 5000;
/** Keys with no letter that mean the box too: none of them does anything before it stands. */
const IDLE = new Set(['Enter', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Delete']);

/** The box's code is on its way. */
let coming = false;
/** Somebody waits for the box, and this is what they have typed; null: nobody does, or no longer. */
let typed: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function onKey(e: KeyboardEvent): void {
  if (isModalOpen()) { callOff(); return; }
  // A letter being put together (an accent, an input method) is the field's own, and the browser does not let go of it.
  if (e.isComposing || e.key === 'Dead' || e.key === 'Process') return;
  const altGr = e.getModifierState('AltGraph');
  // The browser's own, and Atlas's with Ctrl; Option writes letters on a Mac.
  if (e.metaKey || (e.ctrlKey && !altGr) || (e.altKey && !altGr && !isMac())) return;
  if (e.key === 'Escape') callOff();
  // The key that asked for the box, still held, is no letter for it.
  else if ([...e.key].length === 1) { if (!e.repeat || typed) typed += e.key; }
  else if (e.key === 'Backspace') typed = [...(typed ?? '')].slice(0, -1).join('');
  else if (!IDLE.has(e.key)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
}

function letKeysGo(): void {
  clearTimeout(timer);
  window.removeEventListener('keydown', onKey, true);
}

function callOff(): void {
  typed = null;
  letKeysGo();
  window.removeEventListener('pointerdown', callOff, true);
}

export function openSearch(): void {
  letKeysGo();
  typed = '';
  timer = setTimeout(letKeysGo, HOLD_MS);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('pointerdown', callOff, true);
  if (coming) return;
  coming = true;
  // A box whose code does not come is told by whoever listens for that (`core/reload-offer.ts`): the refusal goes on.
  void import('./command-palette')
    .then(m => { if (typed !== null && !isModalOpen()) m.openCommandPalette(typed); })
    .finally(() => { callOff(); coming = false; });
}
