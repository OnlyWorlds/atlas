/**
 * The desktop app: a folder's drive is asked before the open begins.
 *
 * A network drive that is off, or a cloud folder that hangs, may give no answer for a long time, or none:
 * whoever asks it waits. An open that had begun would hold the activation chain meanwhile, and no other
 * world could open. So the pick waits here first, beside the chain, and the world somebody is in stays open
 * and whole until the drive has answered. An answer that took longer than two seconds moves nobody: with a
 * world open it is said, and one press opens the world. A drive that is away, or fails after two seconds,
 * ends the pick: the open never asks it again on the chain. Only the app does this. On the web an open goes
 * straight to its turn: a wait there could lose the press that a permission prompt needs.
 */
import { getState, patchSlice, subscribe } from './state';
import { chainAsItStands, onNextPick } from './activation-chain';
import { worldHandleFor } from './browser-worlds';
import { WORLD_META_FILE } from './constants';
import { appWords } from './app-words';
import { isNotFound, isUnreachableError } from '../store/fs-utils';
import { storedTokenOf } from '../store/handle-vault';
import type { WorldRegistryEntry } from './types';
import type { ToastManager } from '../ui/toast-manager';

/** How many questions may wait at one folder. Each holds a thread of the shell for as long as its drive is silent. */
const ASKS_AT_ONCE = 3;
/** Past that, a press asks one more when the newest question is this old: the drive may be back, and the old ones never answered. */
export const ASK_AGAIN_AFTER_MS = 10_000;
/** What the disk said: `error` is why it could not be asked. That a file is not there is an answer. */
interface Answer { error?: unknown }
interface Asks { out: number; newest: number; waiting: Array<(a: Answer) => void> }
/** By the stored folder, not by the world: a copy of the world in another folder is asked for itself. */
const asks = new Map<string, Asks>();

/**
 * What the folder's disk answers. `ask` puts one question to it. A press on a world already asked about asks
 * again, since a drive that is back answers the new question and may never answer the old one; past
 * `ASKS_AT_ONCE` it waits with the others. The first answer is everybody's.
 */
function diskAnswers(folder: string, ask: () => Promise<unknown>): Promise<Answer> {
  let a = asks.get(folder);
  if (!a) asks.set(folder, a = { out: 0, newest: 0, waiting: [] });
  const mine = a;
  return new Promise<Answer>(resolve => {
    mine.waiting.push(resolve);
    if (mine.out >= ASKS_AT_ONCE && Date.now() - mine.newest < ASK_AGAIN_AFTER_MS) return;
    mine.out++;
    mine.newest = Date.now();
    const answered = (answer: Answer): void => {
      if (--mine.out === 0) asks.delete(folder);
      for (const go of mine.waiting.splice(0)) go(answer);
    };
    ask().then(() => answered({}), (error: unknown) => answered(isNotFound(error) ? {} : { error }));
  });
}

/**
 * The question: is there a world.json? The shell looks the folder up on its disk, then the file, and reads
 * nothing. A stored handle, its permission and `isSameEntry` with itself come from the shell's memory: they
 * say nothing of the drive.
 */
const lookUp = async (handle: FileSystemDirectoryHandle | undefined): Promise<void> => { await handle?.getFileHandle(WORLD_META_FILE); };

const folderOf = async (handleKey: string): Promise<string> => {
  try { return (await storedTokenOf(handleKey)) ?? handleKey; } catch { return handleKey; }
};

/** Has the folder kept under `key` answered within `ms`? For a flow on the activation chain, which must not wait for longer. */
export async function driveAnswersWithin(key: string, handle: () => Promise<FileSystemDirectoryHandle | undefined>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>(r => { timer = setTimeout(() => r(false), ms); });
  const answer = folderOf(key).then(folder => diskAnswers(folder, async () => lookUp(await handle())));
  try {
    return await Promise.race([answer.then(a => !isUnreachableError(a.error)), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Said while a pressed world's drive does not answer, once that has lasted two seconds. */
export function waitingForDriveLine(name: string): string {
  return appWords('open.waitingDrive', { name });
}
/** When the pressed world's row says it is opening: an ordinary folder has answered long before. */
export const OPENING_MARK_AFTER_MS = 250;
export const WAITING_LINE_AFTER_MS = 2_000;
/** The same, shorter, for a test that walks many opens. */
let waits = { mark: OPENING_MARK_AFTER_MS, line: WAITING_LINE_AFTER_MS };
export function setDriveWaitsForTests(ms: { mark: number; line: number } | null): void {
  waits = ms ?? { mark: OPENING_MARK_AFTER_MS, line: WAITING_LINE_AFTER_MS };
}
const LINE_KEY = 'waiting-for-drive';

/** The one wait a person is told about: the newest pick's. */
let told: { worldId: string; since: number; line: boolean; timers: Array<ReturnType<typeof setTimeout>>; toasts: ToastManager } | null = null;

const untell = (): void => {
  if (!told) return;
  told.timers.forEach(clearTimeout);
  if (told.line) told.toasts.dismiss(LINE_KEY);
  told = null;
  if (getState().waitingDrive !== null) patchSlice('waitingDrive', null);
};

/** Tell of the wait for this world. Pressed again meanwhile, its row and its line stay as they stand; a line closed by hand comes back. Answers the wait's end. */
function tell(entry: WorldRegistryEntry, toasts: ToastManager): () => void {
  const line = waitingForDriveLine(entry.name);
  const again = told?.worldId === entry.id ? told : null;
  if (again) again.timers.forEach(clearTimeout); else untell();
  const mine = { worldId: entry.id, since: again?.since ?? Date.now(), line: !!again?.line && toasts.update(LINE_KEY, line), timers: [] as Array<ReturnType<typeof setTimeout>>, toasts };
  told = mine;
  const at = (ms: number, fn: () => void): void => { mine.timers.push(setTimeout(fn, Math.max(0, mine.since + ms - Date.now()))); };
  if (getState().waitingDrive !== entry.id) at(waits.mark, () => patchSlice('waitingDrive', entry.id));
  if (!mine.line) at(waits.line, () => {
    mine.line = true;
    toasts.show(line, 'info', 0, { dedupeKey: LINE_KEY, sticky: true });
  });
  return () => { if (told === mine) untell(); };
}

const OFFER_KEY = 'drive-answered';

/** The world that is open once what was asked for before now has ended: `undefined` until then. */
function openBefore(then: (worldId: string | null) => void = () => {}): () => string | null | undefined {
  let before: string | null | undefined;
  void chainAsItStands().then(() => { before = getState().active?.worldId ?? null; then(before); });
  return () => before;
}

/**
 * `gone` runs once, when a wait or an offer for this world has lost its sense: another world was picked,
 * another one than `before` came to be open, or its row went. `before` undefined: not known yet.
 */
function whenPassed(worldId: string, before: () => string | null | undefined, gone: () => void): () => void {
  const watches: Array<() => void> = [];
  const unwatch = (): void => { for (const f of watches.splice(0)) f(); };
  const pass = (): void => { unwatch(); gone(); };
  watches.push(onNextPick(pass), subscribe(() => {
    const { active, registry } = getState();
    const now = active?.worldId ?? null, was = before();
    if ((was !== undefined && now !== null && now !== was) || !registry.worlds.some(w => w.id === worldId)) pass();
  }));
  return unwatch;
}

/** The drive answered late, and nobody is moved: said, with the press that opens the pressed one. It goes as the wait would have. */
function offer(entry: WorldRegistryEntry, toasts: ToastManager, open: () => void): void {
  whenPassed(entry.id, openBefore(), () => toasts.dismiss(OFFER_KEY));
  toasts.show(appWords('open.driveAnswered', { name: entry.name }), 'info', 0, { dedupeKey: OFFER_KEY, actions: [{ label: 'Open it', run: open }] });
}

export interface DriveWait {
  /**
   * `go`: the open may take its turn. `passed`: the pick is no longer wanted, or is offered instead.
   * `failed`: the drive is away or gave an error late, and `failed` was told.
   */
  ready: Promise<'go' | 'passed' | 'failed'>;
  /** The open's turn has come, which other work on the chain may have put off. Is the pick still wanted? */
  begin: () => boolean;
}

/**
 * Wait for the drive of a pressed world. The wait ends unwanted when another world is picked, when
 * another one came to be open meanwhile by a way of its own (one just made, or downloaded), or when
 * this one was taken off the list. A drive that answers late pulls nobody out of what they are doing:
 * past `WAITING_LINE_AFTER_MS` from the press, with a world open or something typed since, the world is
 * offered (`open` is a press on it). Else it opens, however late. `failed(error, late)`: the drive is
 * away, or gave an error late.
 */
export function waitForDrive(entry: WorldRegistryEntry, toasts: ToastManager, open: () => void, failed: (error: unknown, late: boolean) => void): DriveWait {
  const pressed = Date.now();
  let wanted = true;
  let late = false;
  let typed = false;
  /** Its open has its turn, or ended: an answer that comes after that says nothing. */
  let done = false;
  const typing = (): void => { typed = true; };
  document.addEventListener('input', typing, true);
  let end = (_as: Awaited<DriveWait['ready']>): void => {};
  const ready = new Promise<Awaited<DriveWait['ready']>>(resolve => { end = resolve; });
  const untold = tell(entry, toasts);
  const over = (): void => { unwatch(); document.removeEventListener('input', typing, true); };
  // What was asked for before this pick ends first, and may open its own world: that is no newer word.
  // The world somebody is in, pressed while another opened that then did not: it is open, and asks nothing.
  const before = openBefore(now => { if (now === entry.id && wanted) { done = true; untold(); end('go'); } });
  const unwatch = whenPassed(entry.id, before, () => {
    wanted = false;
    over();
    queueMicrotask(untold); // a moment later: the same world pressed again takes over what is said of it
    end('passed');
  });
  /** Whether the pick may go on. Late, with another world open or something typed, it is offered, and ends. */
  const goesOn = (): boolean => {
    const now = getState().active?.worldId ?? null;
    if (wanted && late && (now === null ? typed : now !== entry.id)) {
      wanted = false;
      offer(entry, toasts, open);
    }
    if (!wanted) over();
    return wanted;
  };
  void folderOf(entry.folder.handle_key).then(folder => diskAnswers(folder, async () => {
    const found = await worldHandleFor(entry);
    if (found.kind === 'ok') await lookUp(found.handle);
  })).then(({ error }) => {
    if (!wanted || done) return;
    untold();
    late = Date.now() - pressed >= waits.line;
    // Never onto the chain: the open would ask the same drive again there, and hold every other world shut.
    if (error !== undefined && (late || isUnreachableError(error))) {
      wanted = false;
      over();
      failed(error, late);
      end('failed');
      return;
    }
    end(goesOn() ? 'go' : 'passed');
  });
  // A world opened by a pick made before this one may be the one somebody is in by the time its turn comes.
  return { ready, begin: () => { done = true; const go = goesOn(); over(); return go; } };
}
