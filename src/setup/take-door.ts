/**
 * The `#/take/<world file>` door: a page that made a world (onlyworlds.com's
 * create space) hands it to Atlas inside Atlas's own link. The capture
 * (`core/take-capture.ts`) has already taken it out of the address and bounded
 * it; this door decides whether it opens.
 *
 * A take link is shareable by design: whoever follows it is handed the link
 * maker's world, as a world file a stranger sent them (conv. 93). So:
 *   - nothing is kept before one question, and the question names the world;
 *   - the world is read with the door's own limits, smaller than a picked
 *     file's, before the question and again in the open after it;
 *   - the world is always a NEW world of the person's own, under a fresh id
 *     (`openWorldFile`'s `fresh`), matched to nothing here: never "already
 *     here", never a restore, never a held seat, never a view-only copy;
 *   - during the tour it opens nothing and keeps nothing;
 *   - every refusal is one sentence of the door's own, about a link (the
 *     person never had a file).
 *
 * The question: with a folder picker, the where-question itself, under a
 * fixed title, the world's name only inside its line; without one (Firefox,
 * Safari) and in the desktop app, a card with Open and Not now, whose Open
 * asks the browser to keep worlds inside its own click. The name is always the
 * shown name (`takeName`: cut, its quote marks made plain, bidi-isolated). A
 * real move of the address, the tour's start or a newer take puts the
 * question down, and a put-down is said; a link pasted into the running tab
 * is no move (its door puts the address back first), so a broken second link
 * never takes down a good question.
 */
import type { ToastManager } from '../ui/toast-manager';
import type { WorldMap } from '../core/types';
import { getState } from '../core/state';
import { decodeTake, takeName, TAKE_TITLE, type CapturedTake } from '../core/take-capture';
import { isTourFlagActive } from '../tour/tour-flag';
import { hasFolderMode, opfsStatus, NO_BROWSER_STORAGE_LINE } from '../core/capabilities';
import { browserStorageFullSentence } from '../core/problems';
import { PlainError } from '../core/plain-error';
import { askWhereWithHome, WHERE_PUT_DOWN } from '../ui/where-choice';
import { PublicAskModal } from '../ui/public-ask-modal';
import { requestPersistOnFirstBrowserWorld } from './world-parent';
import { appWords } from '../core/app-words';

/** The world a take link carries is read with these limits: 16 MiB unpacked, 5,000 files. */
export const TAKE_MAX_BYTES = 16 * 1024 * 1024;
export const TAKE_MAX_ENTRIES = 5_000;
export const TAKE_LIMITS = { maxBytes: TAKE_MAX_BYTES, maxEntries: TAKE_MAX_ENTRIES } as const;

const OPEN_AGAIN = 'Open the link again from the page that made it.';
export const TAKE_MALFORMED_LINE = `This link to open a world is not complete, so nothing was opened. ${OPEN_AGAIN}`;
/** No remedy: the same link would be refused the same way. */
export const TAKE_TOO_BIG_LINE = 'This world is too big to open from a link, so nothing was opened.';
export const TAKE_UNREADABLE_LINE = `Atlas could not read the world in this link, so nothing was opened. ${OPEN_AGAIN}`;
export const TAKE_TOUR_LINE = 'Finish the tour first, then open the link again from the page that made it. Nothing was opened.';
/** The question went down without an answer: the page moved on, the tour began, or another card took its place. */
export const TAKE_PUT_DOWN_LINE = `The question went away before you answered, so nothing was opened. ${OPEN_AGAIN}`;
/** The open's code did not load after the answer (a tab older than a deploy): nothing was kept. */
export const TAKE_NOT_LOADED_LINE = `Atlas could not finish opening the world from the link. Reload Atlas, then open the link again from the page that made it.`;
/** The window refuses browser storage. The world is no longer in the address, so the link itself is handed back on a press. */
export const TAKE_NO_STORAGE_LINE = 'This window does not let Atlas keep a world, so the one in this link was not opened. If it is a private window, copy the link and open it in a normal one.';
export const TAKE_COPIED_LINE = 'The link is copied. Paste it into a normal window to open the world there.';
export const TAKE_NOT_COPIED_LINE = 'The link could not be copied. In a normal window, open it again from the page that made it.';

export { TAKE_TITLE };

/** The line above the where-question's choice. `name` is the shown name (`takeName`). */
export function takeAskLine(name: string): string {
  return `A link carries a world named "${name}". It opens as a new world of your own: choose where it lives.`;
}
/** The card (no folder picker, or the desktop app). `name` is the shown name. */
export function takeCardLine(name: string): string {
  return import.meta.env.VITE_ATLAS_SHELL
    ? appWords('take.cardLine', { name })
    : `A link carries a world named "${name}". It opens as a new world of your own, in this browser.`;
}
/** The question went down because a newer take link came. `name` is the shown name. */
export function takeReplacedLine(name: string): string {
  return `"${name}" from the earlier link was not opened: a newer link took its place.`;
}

const PURPOSE = 'Opening a world from a link puts it in a new folder.';

/** The question up now, so a newer take can put it down. */
let current: { putDown: () => void } | null = null;
/** Each take that reaches its question takes the next turn; a put-down whose turn is not the last was replaced. */
let turns = 0;

type Answer = 'browser' | { home: FileSystemDirectoryHandle; hint: string } | 'cancel' | 'put-down';

/** Run the door for a take the capture held, once. */
export async function runTake(take: CapturedTake, toasts: ToastManager): Promise<void> {
  if (take.kind === 'refused') {
    toasts.error(take.why === 'too-long' ? TAKE_TOO_BIG_LINE : TAKE_MALFORMED_LINE);
    return;
  }
  if (isTourFlagActive()) {
    toasts.info(TAKE_TOUR_LINE);
    return;
  }
  const status = await opfsStatus();
  if (status !== 'ok') {
    if (status === 'full') toasts.error(browserStorageFullSentence('opening the world from the link'));
    else if (import.meta.env.VITE_ATLAS_SHELL) toasts.error(NO_BROWSER_STORAGE_LINE);
    else offerLink(take.payload, toasts);
    return;
  }
  let bytes: Uint8Array;
  try {
    bytes = decodeTake(take.payload);
  } catch {
    toasts.error(TAKE_MALFORMED_LINE);
    return;
  }
  let worldName: string;
  try {
    const { readWorldZip, TOO_BIG, TOO_MANY } = await import('../store/world-file');
    try {
      worldName = readWorldZip(bytes, TAKE_LIMITS).worldName;
    } catch (err) {
      const tooBig = err instanceof PlainError && (err.message === TOO_BIG || err.message === TOO_MANY); // raw-error-ok: a classification, never shown
      toasts.error(tooBig ? TAKE_TOO_BIG_LINE : TAKE_UNREADABLE_LINE);
      return;
    }
  } catch {
    // The reader's code did not load (a tab older than a deploy): said in the door's own words, nothing kept.
    toasts.error(TAKE_NOT_LOADED_LINE);
    return;
  }
  // The tour may have begun while the world was read.
  if (isTourFlagActive()) {
    toasts.info(TAKE_TOUR_LINE);
    return;
  }

  const name = takeName(worldName);
  const turn = ++turns;
  current?.putDown();
  const answer = await ask(name, toasts);
  if (answer === 'cancel') return;
  if (answer === 'put-down') {
    toasts.info(turn !== turns ? takeReplacedLine(name) : TAKE_PUT_DOWN_LINE);
    return;
  }
  let door: typeof import('../ui/open-world-file');
  try {
    door = await import('../ui/open-world-file');
  } catch {
    // Said by the door itself: the person said Open, and the world, held only here, goes.
    toasts.error(TAKE_NOT_LOADED_LINE);
    return;
  }
  const here = new Set(getState().registry.worlds.map(w => w.id));
  await door.openWorldBytes(async () => bytes, toasts, door.TAKE_WORDS, undefined, { readLimits: TAKE_LIMITS, fresh: true, where: answer });
  await showItsMap(here);
}

/**
 * A world with exactly one Map opens with that Map beside its home: somebody who drew an island and pressed Open in
 * Atlas sees the drawing they came with. Only for the world this take has just opened (`before`: the worlds until
 * then), and never in the tour.
 */
async function showItsMap(before: ReadonlySet<string>): Promise<void> {
  const { active, data } = getState();
  if (!active || before.has(active.worldId) || isTourFlagActive()) return;
  const maps = data.elements.filter((e): e is WorldMap => e.type === 'map');
  if (maps.length !== 1) return;
  try {
    const { showMapTab } = await import('../tabs/right/map-index-tab');
    if (getState().active?.worldId === active.worldId) showMapTab(maps[0]);
  } catch (err) {
    // The world is open either way; its Map stands in the list.
    console.warn('[take-door] the map was not opened:', err); // raw-error-ok: a console record
  }
}

/** No world can be kept in this window: say so, with the link the person came by one press away. It is written nowhere but the clipboard. */
function offerLink(payload: string, toasts: ToastManager): void {
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/#/take/${payload}`);
    } catch {
      toasts.error(TAKE_NOT_COPIED_LINE);
      return;
    }
    toasts.success(TAKE_COPIED_LINE, 8000);
  };
  toasts.show(TAKE_NO_STORAGE_LINE, 'error', 8000, { actions: [{ label: 'Copy the link', run: copy }] });
}

/** The one question. Nothing is kept before its answer. */
async function ask(name: string, toasts: ToastManager): Promise<Answer> {
  if (!import.meta.env.VITE_ATLAS_SHELL && hasFolderMode()) {
    const stop = new AbortController();
    const mine = { putDown: () => stop.abort() };
    current = mine;
    try {
      const a = await askWhereWithHome({ title: TAKE_TITLE, action: 'Open it', purpose: PURPOSE, toasts, line: takeAskLine(name), putDownOnMove: true, signal: stop.signal });
      if (a === WHERE_PUT_DOWN) return 'put-down';
      if (!a) return 'cancel';
      return a.where === 'folder' ? { home: a.home, hint: a.hint } : 'browser';
    } finally {
      if (current === mine) current = null;
    }
  }
  const card = await askCard(name);
  if (card !== 'open') return card === 'put-down' ? 'put-down' : 'cancel';
  if (!import.meta.env.VITE_ATLAS_SHELL) return 'browser';
  // The app (P13): always the home folder, asked for when none is set.
  const a = await askWhereWithHome({ title: TAKE_TITLE, action: 'Open it', purpose: PURPOSE, toasts });
  return a?.where === 'folder' ? { home: a.home, hint: a.hint } : 'cancel';
}

/** The card: Open (the browser asked to keep worlds inside its click), Not now, or put down. */
function askCard(name: string): Promise<'open' | 'not-now' | 'put-down'> {
  return new Promise(resolve => {
    const mine = { putDown: () => card.putDown() };
    const settle = (how: 'open' | 'not-now' | 'put-down'): void => {
      if (current === mine) current = null;
      resolve(how);
    };
    const card = new PublicAskModal({
      line: takeCardLine(name),
      dataModal: 'take-ask',
      // A link pasted into this tab puts the address back before this card hears its hashchange: no move.
      realMovesOnly: true,
      // Synchronous inside the click, before any await: the request needs the gesture.
      onOpen: () => {
        requestPersistOnFirstBrowserWorld();
        settle('open');
      },
      onDismiss: settle,
    });
    current = mine;
    card.open();
  });
}
