/**
 * LoadingOverlay — a minimal blocking overlay for multi-second flows that
 * would otherwise freeze silently (account-mode world open, a Titus
 * smoke finding). Glass panel, spinner, title + live status line.
 *
 * Blocking is deliberate: the flows that show this (mint + initial download)
 * already serialize on the activation chain — the overlay makes the "don't
 * click other worlds right now" contract visible instead of mysterious.
 *
 * A screen reader hears it too (`data-role="loading-said"`): the title with the
 * first line, then each new kind of line once. A count that moves, or a type
 * named in turn, is the same line as before and is not said again.
 *
 * Usage:
 *   const overlay = showLoadingOverlay('Opening Emberwatch');
 *   overlay.update('Downloading 47 of 412 elements…');
 *   overlay.showBelow(card);  // something to read meanwhile
 *   overlay.close();  // always in finally
 */

export interface LoadingOverlayHandle {
  update(status: string): void;
  /** Something to read while it runs, under the status line (one; a second call replaces it). Takes the focus. */
  showBelow(node: HTMLElement): void;
  /** Out of the way for a question the flow asks midway (it blocks every click while shown). */
  hide(): void;
  show(): void;
  close(): void;
}

/** Let the page take the empty live region in before the first words go into it, or they are not read out. */
export const SAY_FIRST_AFTER_MS = 150;

/** A line without what only ticks on in it: its numbers, and a part after a middle dot. */
const kindOfLine = (status: string): string => status.replace(/ · [^…]*/, '').replace(/[\d.,]+/g, '#');

export function showLoadingOverlay(title: string): LoadingOverlayHandle {
  const overlay = document.createElement('div');
  overlay.className = 'atlas-loading-overlay';
  overlay.setAttribute('data-role', 'loading-overlay');
  overlay.innerHTML = `
    <div class="atlas-loading-panel">
      <span class="atlas-loading-spinner"></span>
      <div class="atlas-loading-title"></div>
      <div class="atlas-loading-status" data-role="loading-status"></div>
      <div class="atlas-loading-said" data-role="loading-said" role="status"></div>
    </div>
  `;
  overlay.querySelector('.atlas-loading-title')!.textContent = title;
  document.body.appendChild(overlay);
  // Force reflow so the CSS fade-in transition runs.
  overlay.offsetHeight;
  overlay.classList.add('visible');

  const statusEl = overlay.querySelector<HTMLElement>('[data-role="loading-status"]')!;
  const saidEl = overlay.querySelector<HTMLElement>('[data-role="loading-said"]')!;
  let closed = false;
  /** The kind of line said last; null until the first words are in. */
  let said: string | null = null;
  const say = (words: string): void => { said = kindOfLine(statusEl.textContent ?? ''); saidEl.textContent = words; };
  const first = setTimeout(() => say([title, statusEl.textContent].filter(Boolean).join('. ')), SAY_FIRST_AFTER_MS);
  let below: HTMLElement | null = null;
  /** Where the focus was, under the overlay, before what is shown below took it. */
  let before: Element | null = null;
  return {
    update(status: string): void {
      if (closed) return;
      statusEl.textContent = status;
      if (said !== null && kindOfLine(status) !== said) say(status);
    },
    showBelow(node: HTMLElement): void {
      if (closed) return;
      if (below) below.replaceWith(node);
      else {
        before = document.activeElement;
        overlay.querySelector('.atlas-loading-panel')!.append(node);
        overlay.classList.add('has-below');
      }
      below = node;
      // The page under the overlay takes no press, so it keeps no focus either: what is shown is read and scrolled by key.
      node.focus({ preventScroll: true });
    },
    hide(): void {
      overlay.style.display = 'none';
    },
    show(): void {
      if (!closed) overlay.style.display = '';
    },
    close(): void {
      if (closed) return;
      closed = true;
      clearTimeout(first);
      // The focus goes back where it was, unless something took it meanwhile or that place is gone.
      if (below?.contains(document.activeElement) && before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
      overlay.classList.remove('visible');
      // Match the CSS transition; remove after it completes.
      setTimeout(() => overlay.remove(), 220);
    },
  };
}
