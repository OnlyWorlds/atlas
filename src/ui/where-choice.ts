/**
 * The where-question (1.17, ruling 2, conv. 129; contract §1.4, §2.3, §9
 * invariant 12): every dialog that makes a world or brings one down asks it
 * the same way, but for a world that stays on onlyworlds.com, which says a
 * browser answer in one line (`online`). With the folder picker: two rows, the folder first (pre-
 * selected when a home folder is set, and showing its path; else the user's
 * last pick decides). Without it: one line, that it lives in this browser and what removes it, and
 * on Firefox a note about its storage prompt while nothing is persisted yet.
 *
 * The answer is taken in two steps because of the gesture rules:
 * `takeWhereInClick` runs synchronously in the submit handler, before its
 * first await (it asks `persist()`, which must be inside the gesture);
 * `readyWhere` then checks the browser can hold a world here, or asks for a
 * home folder when the folder row was chosen without one.
 */

import { getState } from '../core/state';
import { hasFolderMode, opfsStatus, NO_BROWSER_STORAGE_LINE } from '../core/capabilities';
import { browserStorageFullSentence } from '../core/problems';
import { escapeText } from '../core/dom-utils';
import { isBrowserWorld } from '../core/browser-worlds';
import { setNewWorldWherePref } from '../core/ui-prefs';
import {
  defaultWorldWhere,
  requestPersistOnFirstBrowserWorld,
  keepsABrowserWorld,
  FIREFOX_PERSIST_NOTE,
  WHERE_BROWSER_CAPTION,
  WHERE_BROWSER_ONLY_LINE,
  type WorldWhere,
} from '../setup/world-parent';
import { BaseModal } from './modal-base';
import { appWords } from '../core/app-words';
import { TOUR_STARTED_EVENT } from '../tour/tour-flag';
import type { ToastManager } from './toast-manager';

/** Why this window cannot hold a world in its storage, in a sentence; null when it can. */
async function browserStorageProblem(doing: string): Promise<string | null> {
  const status = await opfsStatus();
  if (status === 'ok') return null;
  return status === 'full' ? browserStorageFullSentence(doing) : NO_BROWSER_STORAGE_LINE;
}

/** Firefox's own storage prompt, explained before it appears. */
export { FIREFOX_PERSIST_NOTE };

/**
 * A world that stays on onlyworlds.com (Download a world, View a shared
 * world; Titus's call, 2026-10-22; since 1.169.0 one opened from the account
 * and a new online one too): clearing this browser loses only what has not
 * synced, so the question folds to one line. That it stays comes first: whoever
 * has just signed in read both rows as taking the world out of their account.
 * A world with no other copy keeps the whole question (1.17, conv. 129).
 */
export const WHERE_ONLINE_LINE = import.meta.env.VITE_ATLAS_SHELL ? appWords('where.onlineLine') : 'The world stays on onlyworlds.com. Atlas keeps a copy of it in this browser.';

/**
 * The question's markup: the two rows, or the browser-only line. `online`:
 * the world stays on onlyworlds.com, so a browser answer is said in one line
 * with "Choose a folder instead" opening the rows (`wireWhereChoice`); a
 * folder already preselected shows the rows, under a question that says so too.
 */
export function whereChoiceHtml(opts: { online?: boolean } = {}): string {
  if (import.meta.env.VITE_ATLAS_SHELL) {
    // The app (P13): one answer, a folder, so the question is not shown.
    return '';
  }
  if (!hasFolderMode()) {
    return `<p class="atlas-modal-hint" data-role="where-browser">${opts.online ? WHERE_ONLINE_LINE : WHERE_BROWSER_ONLY_LINE}</p>
      <p class="atlas-modal-hint" data-role="persist-note" hidden>${FIREFOX_PERSIST_NOTE}</p>`;
  }
  const root = getState().atlasRoot;
  const rootDisplay = root?.pathHint ?? root?.folderName;
  const preselect = defaultWorldWhere();
  const short = opts.online === true && preselect === 'browser';
  return `${short ? `<p class="atlas-modal-hint" data-role="where-short">${WHERE_ONLINE_LINE}
      <button type="button" class="atlas-btn-link" data-action="where-folder">Choose a folder instead</button></p>` : ''}
    <fieldset class="atlas-where-choice" data-role="where"${short ? ' hidden' : ''}>
      <legend>${opts.online ? 'The world stays on onlyworlds.com. Where should Atlas keep its copy?' : 'Where should this world live?'}</legend>
      <label class="atlas-where-row">
        <input type="radio" name="where" value="folder" ${preselect === 'folder' ? 'checked' : ''} />
        <span><strong>In a folder on your drive</strong>
        <span>${rootDisplay ? `In <code>${escapeText(rootDisplay)}</code>` : 'Pick a folder once; Atlas keeps your new worlds in it as plain files.'}</span></span>
      </label>
      <label class="atlas-where-row">
        <input type="radio" name="where" value="browser" ${preselect === 'browser' ? 'checked' : ''} />
        <span><strong>${import.meta.env.VITE_ATLAS_SHELL ? appWords('where.insideRow') : 'In this browser'}</strong><span>${WHERE_BROWSER_CAPTION}</span></span>
      </label>
    </fieldset>`;
}

/**
 * After the markup is in the page: show the Firefox note while this origin is
 * not persisted and no world of the user's own lives in this browser yet (the
 * prompt comes with the first one).
 */
export function wireWhereChoice(root: ParentNode): void {
  if (import.meta.env.VITE_ATLAS_SHELL) {
    // The app: no question, and no Firefox note (P13, P17).
    return;
  }
  // The one-line form: "Choose a folder instead" opens the rows with the folder picked.
  const short = root.querySelector<HTMLElement>('[data-role="where-short"]');
  const rows = root.querySelector<HTMLElement>('[data-role="where"]');
  short?.querySelector<HTMLButtonElement>('[data-action="where-folder"]')?.addEventListener('click', () => {
    const folder = rows?.querySelector<HTMLInputElement>('input[name="where"][value="folder"]');
    if (!rows || !folder) return;
    folder.checked = true;
    rows.hidden = false;
    short.hidden = true;
    folder.focus();
  });
  const note = root.querySelector<HTMLElement>('[data-role="persist-note"]');
  if (!note || !/firefox/i.test(navigator.userAgent)) return;
  if (keepsABrowserWorld()) return;
  const storage = (navigator as unknown as { storage?: { persisted?: () => Promise<boolean> } }).storage;
  if (typeof storage?.persisted !== 'function') return;
  void storage.persisted().then(kept => { note.hidden = kept; }).catch(() => {});
}

/** Disable or enable the rows while the dialog works. */
export function lockWhereChoice(root: ParentNode, locked: boolean): void {
  root.querySelectorAll<HTMLInputElement>('input[name="where"]').forEach(i => { i.disabled = locked; });
}

/**
 * Read the answer, SYNCHRONOUSLY, inside the click and before its first
 * await: a browser answer asks the browser to keep worlds (never awaited),
 * and the pick is remembered for the next dialog.
 */
export function takeWhereInClick(root: ParentNode): WorldWhere {
  if (import.meta.env.VITE_ATLAS_SHELL) {
    // The app (P13): always the folder; nothing asks to keep storage (P17).
    return 'folder';
  }
  if (!hasFolderMode()) {
    requestPersistOnFirstBrowserWorld();
    return 'browser';
  }
  const picked = root.querySelector<HTMLInputElement>('input[name="where"]:checked')?.value;
  const where: WorldWhere = picked === 'folder' ? 'folder' : 'browser';
  if (where === 'browser') requestPersistOnFirstBrowserWorld();
  setNewWorldWherePref(where);
  return where;
}

/**
 * Make the chosen place ready: `true` to go on, `false` when the user
 * cancelled the home-folder step (nothing to say), or a sentence to show.
 */
export async function readyWhere(where: WorldWhere, toasts: ToastManager, purpose: string): Promise<true | false | string> {
  if (import.meta.env.VITE_ATLAS_SHELL) {
    // The app (P13): the folder answer, whatever was passed; the home folder asked for when none is set.
    if (getState().atlasRoot) return true;
    const { ensureAtlasRoot } = await import('../setup/world-doors');
    return ensureAtlasRoot(toasts, purpose);
  }
  if (where === 'browser') return (await browserStorageProblem('making the world')) ?? true;
  if (getState().atlasRoot) return true;
  const { ensureAtlasRoot } = await import('../setup/world-doors');
  return ensureAtlasRoot(toasts, purpose);
}

/**
 * The question as its own small step, for a door with no dialog of its own
 * (the account row's open, import as new).
 * Resolves the ready place, or null when the user cancelled or the place
 * cannot hold a world (said in a toast). Call it before the caller's first
 * await: without the folder picker it asks `persist()` at once.
 */
export async function askWhere(opts: {
  title: string; action: string; purpose: string; toasts: ToastManager;
  /** The world stays on onlyworlds.com (`WHERE_ONLINE_LINE`). */
  online?: boolean;
  /**
   * The open from a link (1.125.0, 2026-11-22, R2): the question goes down, as a Cancel, on the tour's start and on
   * a real move of the address (a `navigate()` to the same hash fires a synthetic hashchange: compared away).
   */
  putDownOnMove?: boolean;
}): Promise<WorldWhere | null> {
  if (import.meta.env.VITE_ATLAS_SHELL) {
    // The open from a link (the owner's ruling, Ask 2b.4): a one-line confirm stands in the question's
    // place before any key is made on onlyworlds.com; Cancel makes nothing.
    if (opts.putDownOnMove) {
      const pending = new WhereAskModal().ask(opts);
      document.querySelector('[data-modal="where-ask"] form')?.insertAdjacentHTML('afterbegin', `<p class="atlas-modal-hint" data-role="where-confirm">${escapeText(appWords('where.confirmLine'))}</p>`);
      return (await pending)?.where ?? null;
    }
    // The app (P13): no question; the folder answer, the home folder asked for when none is set.
    if (getState().atlasRoot) return 'folder';
    const { ensureAtlasRoot } = await import('../setup/world-doors');
    return (await ensureAtlasRoot(opts.toasts, opts.purpose)) ? 'folder' : null;
  }
  if (!hasFolderMode()) {
    requestPersistOnFirstBrowserWorld();
    const problem = await browserStorageProblem('making the world');
    if (!problem) return 'browser';
    opts.toasts.error(problem);
    return null;
  }
  return (await new WhereAskModal().ask(opts))?.where ?? null;
}

/** The same said afterwards, where nobody was asked. */
export const stillOnlineLine = (where: WorldWhere): string => (where === 'browser' ? WHERE_ONLINE_LINE : 'The world stays on onlyworlds.com. Atlas keeps a copy of it in your OnlyWorlds folder.');

/**
 * The answer without the question, for an open that needs none (the owner's press on onlyworlds.com, 1.172.0): the place
 * the question would stand on, where that needs no click. Null where it does, so the question is asked: a home folder
 * the browser has not allowed this time, Firefox, whose click is also the one that asks it to keep worlds, a storage
 * that says no or nothing, and the app, which confirms.
 */
export async function whereUnasked(): Promise<WorldWhere | null> {
  if (import.meta.env.VITE_ATLAS_SHELL || /firefox/i.test(navigator.userAgent)) return null;
  const where = await Promise.race([placeWithoutClick(), new Promise<null>(r => { setTimeout(() => r(null), NO_CLICK_WAIT_MS); })]);
  if (where === 'browser') requestPersistOnFirstBrowserWorld();
  return where;
}

/** A storage or a drive that gives no answer is asked about in the question, never waited for in silence. */
const NO_CLICK_WAIT_MS = 2_000;

async function placeWithoutClick(): Promise<WorldWhere | null> {
  if (hasFolderMode() && defaultWorldWhere() === 'folder') {
    const { loadHandle } = await import('../store/handle-vault');
    const { ATLAS_ROOT_HANDLE_KEY } = await import('../core/constants');
    const home = await loadHandle(ATLAS_ROOT_HANDLE_KEY).catch(() => undefined) as { queryPermission?: (o: { mode: 'readwrite' }) => Promise<string> } | undefined;
    return getState().atlasRoot && await home?.queryPermission?.({ mode: 'readwrite' }).catch(() => 'denied') === 'granted' ? 'folder' : null;
  }
  return await browserStorageProblem('making the world') ? null : 'browser';
}

/** A browser answer, or a folder answer with the home folder made writable inside the click. */
export type WhereWithHome =
  | { where: 'browser' }
  | { where: 'folder'; home: FileSystemDirectoryHandle; hint: string };

/** The where-question went down without an answer because the page moved on, the tour began or its caller put it down: not a Cancel. */
export const WHERE_PUT_DOWN = 'put-down' as const;

export interface AskWhereWithHomeOpts {
  title: string; action: string; purpose: string; toasts: ToastManager;
  /** A line above the choice, set as text (it may carry a world's name, conv. 93). */
  line?: string;
  /**
   * The question from a link: it goes down on the tour's start and on a real move of the address (as
   * `askWhere`'s), and when `signal` aborts; each resolves `WHERE_PUT_DOWN`, apart from a Cancel's null.
   */
  putDownOnMove?: boolean;
  signal?: AbortSignal;
}

/**
 * The question for a world that lands in this browser first and then moves to
 * the home folder (opening a world file, contract §5.2: the unpack, then the
 * §4 move). A folder answer makes the home folder writable INSIDE the answer's
 * click, the gesture the permission prompt needs, so the move can run later
 * without one. For a browser with the folder picker; null when cancelled.
 */
export function askWhereWithHome(opts: AskWhereWithHomeOpts & { putDownOnMove: true }): Promise<WhereWithHome | typeof WHERE_PUT_DOWN | null>;
export function askWhereWithHome(opts: AskWhereWithHomeOpts): Promise<WhereWithHome | null>;
export async function askWhereWithHome(opts: AskWhereWithHomeOpts): Promise<WhereWithHome | typeof WHERE_PUT_DOWN | null> {
  if (import.meta.env.VITE_ATLAS_SHELL) {
    // The app (P13): no question; the home folder asked for when none is set,
    // then handed over writable (the app's folders need no prompt).
    if (!getState().atlasRoot) {
      const { ensureAtlasRoot } = await import('../setup/world-doors');
      if (!(await ensureAtlasRoot(opts.toasts, opts.purpose))) return null;
    }
    const home = await writableHome();
    if (typeof home === 'string') {
      opts.toasts.error(home);
      return null;
    }
    return { where: 'folder', ...home };
  }
  const modal = new WhereAskModal();
  const answer = await modal.ask({ ...opts, withHome: true });
  if (!answer) return modal.wasPutDown && opts.putDownOnMove ? WHERE_PUT_DOWN : null;
  return answer.where === 'folder' && answer.home
    ? { where: 'folder', home: answer.home, hint: answer.hint ?? answer.home.name }
    : { where: 'browser' };
}

/** The home folder, writable, from inside a click; a sentence when it cannot be. */
async function writableHome(): Promise<{ home: FileSystemDirectoryHandle; hint: string } | string> {
  const { loadHandle, ensureWritable } = await import('../store/handle-vault');
  const { ATLAS_ROOT_HANDLE_KEY } = await import('../core/constants');
  const home = await loadHandle(ATLAS_ROOT_HANDLE_KEY).catch(() => undefined);
  if (!home || !(await ensureWritable(home).catch(() => false))) {
    return import.meta.env.VITE_ATLAS_SHELL ? appWords('where.folderRefused') : 'Atlas needs to be allowed to change your OnlyWorlds folder to put the world there. Allow it, or choose this browser.';
  }
  const root = getState().atlasRoot;
  return { home, hint: root?.pathHint ?? root?.folderName ?? home.name };
}

interface WhereAnswer { where: WorldWhere; home?: FileSystemDirectoryHandle; hint?: string }

class WhereAskModal extends BaseModal {
  private resolve: ((answer: WhereAnswer | null) => void) | null = null;

  /** True once the question went down by `putDownOnMove` (a move, the tour, the caller's signal), not by a Cancel. */
  wasPutDown = false;

  ask(opts: { title: string; action: string; purpose: string; toasts: ToastManager; online?: boolean; withHome?: boolean; putDownOnMove?: boolean; line?: string; signal?: AbortSignal }): Promise<WhereAnswer | null> {
    return new Promise((resolve) => {
      this.resolve = resolve;
      if (opts.putDownOnMove) {
        const at = window.location.hash;
        const putDown = (): void => { this.wasPutDown = true; this.hide(); };
        const moved = (): void => { if (window.location.hash !== at) putDown(); };
        window.addEventListener('hashchange', moved);
        document.addEventListener(TOUR_STARTED_EVENT, putDown);
        opts.signal?.addEventListener('abort', putDown);
        this.unwatch = () => {
          window.removeEventListener('hashchange', moved);
          document.removeEventListener(TOUR_STARTED_EVENT, putDown);
          opts.signal?.removeEventListener('abort', putDown);
        };
        if (opts.signal?.aborted) queueMicrotask(putDown);
      }
      const { overlay, body } = this.buildModalShell({ title: opts.title, dataModal: 'where-ask' });
      body.innerHTML = `
        <form data-form="where-ask">
          ${opts.line !== undefined ? '<p class="atlas-modal-hint" data-role="where-line"></p>' : ''}
          ${whereChoiceHtml({ online: opts.online })}
          <div class="atlas-modal-error" data-role="error" hidden></div>
          <div class="atlas-modal-actions">
            <button type="button" class="atlas-btn-ghost" data-action="cancel">Cancel</button>
            <button type="submit" class="atlas-btn-primary" data-action="go">${escapeText(opts.action)}</button>
          </div>
        </form>`;
      wireWhereChoice(body);
      const form = body.querySelector<HTMLFormElement>('form')!;
      const lineEl = body.querySelector<HTMLElement>('[data-role="where-line"]');
      if (lineEl) lineEl.textContent = opts.line ?? '';
      const errorBox = body.querySelector<HTMLElement>('[data-role="error"]')!;
      body.querySelector('[data-action="cancel"]')?.addEventListener('click', () => this.settle(null));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errorBox.hidden = true;
        const where = takeWhereInClick(form);
        const ready = await readyWhere(where, opts.toasts, opts.purpose);
        if (ready !== true) {
          errorBox.textContent = ready || '';
          errorBox.hidden = !ready;
          return;
        }
        if (where === 'folder' && opts.withHome) {
          const home = await writableHome();
          if (typeof home === 'string') {
            errorBox.textContent = home;
            errorBox.hidden = false;
            return;
          }
          this.settle({ where, ...home });
          return;
        }
        this.settle({ where });
      });
      this.modal = overlay;
      this.show();
      queueMicrotask(() => body.querySelector<HTMLButtonElement>('[data-action="go"]')?.focus());
    });
  }

  private settle(answer: WhereAnswer | null): void {
    const r = this.resolve;
    this.resolve = null;
    this.hide();
    r?.(answer);
  }

  /** The put-down's listeners (`putDownOnMove`), removed with the dialog however it closed. */
  private unwatch: (() => void) | null = null;

  protected hide(): void {
    this.unwatch?.();
    this.unwatch = null;
    super.hide();
    if (this.resolve) {
      const r = this.resolve;
      this.resolve = null;
      r(null);
    }
  }
}
