/**
 * The app (desktop) only: what a world moving into its folder holds until its
 * commit (`setup/browser-world-move.ts`). Two leaves are held:
 *
 * - **a close**: the shell's close gate asks the page with a `beforeunload` of
 *   its own (desktop/bridge/adapter.js); the handler here sets its `owMoving`
 *   to a promise that settles once no move is left before its commit, and the
 *   gate waits a little for it, then asks. A real navigation's
 *   `BeforeUnloadEvent` is left alone: the shell answers those in the
 *   landing's words.
 * - **a reload**: F5, Ctrl+R and Ctrl+Shift+R (Ctrl+F5 and Shift+F5 too) are
 *   caught at keydown, before the web view acts on them, and the page asks in
 *   the move's own words; the page's own reloads (`reloadAfterFlush`, the
 *   forget's Reload) ask the same through `mayReloadNow`. The web view's own
 *   right-click menu, whose Reload would leave with no question, is not
 *   opened while a move holds (Atlas's own menus still run).
 *
 * At the next start a move that never committed is undone (P13), as before.
 * The web build holds nothing: every road here is a no-op without
 * `VITE_ATLAS_SHELL`.
 */

import { askReloadWhileMoving } from '../ui/reload-moving-modal';

const leaveHolds = new Set<symbol>();
let leaveSettled: { promise: Promise<void>; resolve: () => void } | null = null;
/** The question on screen, while it is: its answer, and how to take it down unanswered. */
let asking: { answer: Promise<boolean>; dismiss: () => void } | null = null;

function onLeaveWhileMoving(e: Event): void {
  if (!leaveSettled) return;
  if (typeof BeforeUnloadEvent !== 'undefined' && e instanceof BeforeUnloadEvent) return;
  // No preventDefault here: the gate tells a move from a move beside a landing
  // by the landing's own handler, which prevents the event (land-behind.ts).
  (e as Event & { owMoving?: Promise<void> }).owMoving = leaveSettled.promise;
}

/**
 * The keys that reload the web view: F5 (alone, with Ctrl or with Shift),
 * Ctrl+R and Ctrl+Shift+R (Cmd on a Mac), and a keyboard's own refresh key.
 * Alt with any of them is no reload.
 */
export function isReloadKey(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey'>): boolean {
  if (e.altKey) return false;
  if (e.key === 'F5' || e.key === 'BrowserRefresh') return true;
  return (e.ctrlKey || e.metaKey) && (e.key === 'r' || e.key === 'R' || e.code === 'KeyR');
}

function onReloadKeyWhileMoving(e: KeyboardEvent): void {
  if (!leaveSettled || !isReloadKey(e)) return;
  // Before the web view acts: a key the page prevents is never its reload.
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.repeat || asking) return;
  void mayReloadNow().then(go => { if (go) location.reload(); });
}

/** The web view's own menu (Back, Reload, Print) stays shut while a move holds; Atlas's menus still run. */
function onMenuWhileMoving(e: Event): void {
  if (leaveSettled) e.preventDefault();
}

/** Is a move holding the leave now (the app only)? */
export function moveHoldsLeave(): boolean {
  return leaveSettled !== null;
}

/**
 * Hold the leave from here to the move's commit. Returns the release, safe to
 * call more than once; the web build holds nothing.
 */
export function holdLeaveWhileMoving(): () => void {
  if (!import.meta.env.VITE_ATLAS_SHELL || typeof window === 'undefined') return () => {};
  const hold = Symbol('move');
  if (!leaveSettled) {
    let resolve!: () => void;
    const promise = new Promise<void>(r => { resolve = r; });
    leaveSettled = { promise, resolve };
    window.addEventListener('beforeunload', onLeaveWhileMoving);
    window.addEventListener('keydown', onReloadKeyWhileMoving, true);
    window.addEventListener('contextmenu', onMenuWhileMoving, true);
  }
  leaveHolds.add(hold);
  return () => {
    if (!leaveHolds.delete(hold) || leaveHolds.size > 0) return;
    window.removeEventListener('beforeunload', onLeaveWhileMoving);
    window.removeEventListener('keydown', onReloadKeyWhileMoving, true);
    window.removeEventListener('contextmenu', onMenuWhileMoving, true);
    leaveSettled?.resolve();
    leaveSettled = null;
    // The move reached its commit or ended: the question no longer stands.
    asking?.dismiss();
  };
}

/** How the question is put: tests give their own, the app shows `ui/reload-moving-modal.ts`. */
export type AskReload = () => { answer: Promise<boolean>; dismiss: () => void };
let askReload: AskReload | null = null;
/** Tests only: put the question with this instead of the dialog (null restores it). */
export function setAskReloadForTests(fn: AskReload | null): void {
  askReload = fn;
}

/** Imported statically: on the road where a lazy file failed to load (the Reload banner), a lazy question would fail too. */
function showQuestion(): { answer: Promise<boolean>; dismiss: () => void } {
  return askReload ? askReload() : askReloadWhileMoving();
}

/**
 * May the page reload now? True at once while no move holds the leave (the
 * web build always); while one does, the person is asked in the move's words
 * and only Reload anyway answers true. A question already on screen is the
 * same question. A move that commits while it is asked takes it down: false.
 */
export async function mayReloadNow(): Promise<boolean> {
  if (!import.meta.env.VITE_ATLAS_SHELL || !leaveSettled) return true;
  if (asking) return asking.answer;
  let settle!: (v: boolean) => void;
  const answer = new Promise<boolean>(r => { settle = r; });
  let shown: { answer: Promise<boolean>; dismiss: () => void } | null = null;
  let gone = false;
  asking = { answer, dismiss: () => { gone = true; shown?.dismiss(); settle(false); } };
  try {
    shown = showQuestion();
    if (gone || !leaveSettled) { shown.dismiss(); settle(false); }
    else void shown.answer.then(settle, () => settle(false));
  } catch (err) {
    console.warn('[atlas:move] the reload question could not be shown', err); // raw-error-ok: a console record
    settle(false);
  }
  const go = await answer;
  asking = null;
  return go;
}
