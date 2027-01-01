/**
 * Writing a story on a phone (Atlas 1.169.0): with the caret in its text the keyboard takes the lower half of the
 * screen, and the doors and the title took most of the upper one. So under a finger the page scrolls until the text,
 * with "What happened?" over it, stands right under the room bar: when the text takes the focus, and once more when the
 * keyboard has come. The question stays in sight, for an empty box that asks nothing is a riddle. From the first letter or the first scroll on the page is the writer's, and stays where they have it. Nothing
 * here runs at a desk, and nothing without a focus: a text that stands open again after a reload scrolls nothing.
 */
import { isCoarsePointer } from '../core/pointer';

/** Between the room bar and the text. */
const AIR_PX = 8;

/** The room lent to Home under its last line, so that a short page can scroll so far; given back when the card is left. */
let lent: { home: HTMLElement; letGo: () => void } | null = null;

function lend(home: HTMLElement, px: number): void {
  const had = parseFloat(getComputedStyle(home).paddingBottom) || 0;
  home.style.paddingBottom = `${Math.ceil(had + px)}px`;
  if (lent?.home === home) return;
  lent?.letGo();
  const onFocus = (e: FocusEvent): void => {
    if (!(e.target instanceof Element) || !e.target.closest('[data-role="strand-card"][data-card-slot="opener"]')) lent?.letGo();
  };
  lent = { home, letGo: () => { home.style.paddingBottom = ''; document.removeEventListener('focusin', onFocus); lent = null; } };
  document.addEventListener('focusin', onFocus);
}

function putUnderBar(text: HTMLTextAreaElement): void {
  const home = text.closest<HTMLElement>('.atlas-world-home');
  if (!home) return;
  // A phone may have moved its window over the page by itself: what is seen begins there.
  const top = Math.max(home.getBoundingClientRect().top, window.visualViewport?.offsetTop ?? 0) + AIR_PX;
  const to = home.scrollTop + (text.labels[0] ?? text).getBoundingClientRect().top - top;
  const short = to - (home.scrollHeight - home.clientHeight);
  if (short > 0) lend(home, short);
  home.scrollTop = to;
}

export function keepUnderBar(text: HTMLTextAreaElement): void {
  let stop: () => void = () => {};
  /** The focus went with the window, to another app: the page is found as it was left. */
  let away = false;
  text.addEventListener('focus', () => {
    if (away) { away = false; return; }
    // A text that is there already is pressed at the line somebody means, and that line has to stay in sight.
    if (!isCoarsePointer() || text.value !== '') return;
    stop();
    const vv = window.visualViewport;
    const home = text.closest<HTMLElement>('.atlas-world-home');
    let on = true;
    let height = vv?.height ?? 0;
    const resized = (): void => {
      const smaller = vv!.height < height;
      height = vv!.height;
      if (smaller) putUnderBar(text);
    };
    stop = () => {
      on = false;
      vv?.removeEventListener('resize', resized);
      text.removeEventListener('input', stop);
      for (const e of ['touchmove', 'wheel'] as const) home?.removeEventListener(e, stop);
    };
    vv?.addEventListener('resize', resized);
    text.addEventListener('input', stop);
    for (const e of ['touchmove', 'wheel'] as const) home?.addEventListener(e, stop, { passive: true });
    // After the press that gave it the focus is done with the page as it was.
    requestAnimationFrame(() => { if (on && document.activeElement === text) putUnderBar(text); });
  });
  text.addEventListener('blur', () => { away = document.activeElement === text; stop(); });
}
