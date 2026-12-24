/**
 * The desktop app: a folder's drive is asked before the open begins.
 *
 * A network drive that is off, or a cloud folder that hangs, gives no error: whoever asks it
 * waits. An open that had begun would hold the activation chain meanwhile, and no other world
 * could open. So the pick waits here first, beside the chain, and the world somebody is in stays
 * open and whole until the drive has answered. When that took longer than two seconds and a world is
 * open, the answer is said and moves nobody: one press opens the world. Only the app does this. On the web an open goes
 * straight to its turn: a wait there could lose the press that a permission prompt needs.
 */
import { getState, patchSlice, subscribe } from './state';
import { chainAsItStands, onNextPick } from './activation-chain';
import { worldHandleFor } from './browser-worlds';
import { WORLD_META_FILE } from './constants';
import { appWords } from './app-words';
import type { WorldRegistryEntry } from './types';
import type { ToastManager } from '../ui/toast-manager';

/** How many questions may wait at one folder. Each holds a thread of the shell for as long as its drive is silent. */
const ASKS_AT_ONCE = 3;
interface Asks { out: number; waiting: Array<() => void> }
const asks = new Map<string, Asks>();

/**
 * Resolves once the folder's disk has answered anything, an error included: what is wrong with a
 * folder is the open's to say. `ask` puts one question to the disk. A press on a world already
 * asked about asks again, since a drive that is back answers the new question and may never answer
 * the old one; past `ASKS_AT_ONCE` it waits with the others. The first answer is everybody's.
 */
function diskAnswers(key: string, ask: () => Promise<unknown>): Promise<void> {
  let a = asks.get(key);
  if (!a) asks.set(key, a = { out: 0, waiting: [] });
  const mine = a;
  return new Promise<void>(resolve => {
    mine.waiting.push(resolve);
    if (mine.out >= ASKS_AT_ONCE) return;
    mine.out++;
    const answered = (): void => {
      if (--mine.out === 0) asks.delete(key);
      for (const go of mine.waiting.splice(0)) go();
    };
    ask().then(answered, answered);
  });
}

/**
 * The question: is there a world.json? The shell looks the folder up on its disk, then the file, and reads
 * nothing. A stored handle, its permission and `isSameEntry` with itself come from the shell's memory: they
 * say nothing of the drive.
 */
const lookUp = async (handle: FileSystemDirectoryHandle | undefined): Promise<void> => { await handle?.getFileHandle(WORLD_META_FILE); };

/** Has the folder kept under `key` answered within `ms`? For a flow on the activation chain, which must not wait for longer. */
export async function driveAnswersWithin(key: string, handle: () => Promise<FileSystemDirectoryHandle | undefined>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>(r => { timer = setTimeout(() => r(false), ms); });
  try {
    return await Promise.race([diskAnswers(key, async () => lookUp(await handle())).then(() => true), late]);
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

/** Tell of the wait for this world. Pressed again meanwhile, its row and its line stay as they stand. Answers the wait's end. */
function tell(entry: WorldRegistryEntry, toasts: ToastManager): () => void {
  const again = told?.worldId === entry.id ? told : null;
  if (again) again.timers.forEach(clearTimeout); else untell();
  const mine = { worldId: entry.id, since: again?.since ?? Date.now(), line: again?.line ?? false, timers: [] as Array<ReturnType<typeof setTimeout>>, toasts };
  told = mine;
  const at = (ms: number, fn: () => void): void => { mine.timers.push(setTimeout(fn, Math.max(0, mine.since + ms - Date.now()))); };
  if (getState().waitingDrive !== entry.id) at(OPENING_MARK_AFTER_MS, () => patchSlice('waitingDrive', entry.id));
  if (!mine.line) at(WAITING_LINE_AFTER_MS, () => {
    mine.line = true;
    toasts.show(waitingForDriveLine(entry.name), 'info', 0, { dedupeKey: LINE_KEY, sticky: true });
  });
  return () => { if (told === mine) untell(); };
}

const OFFER_KEY = 'drive-answered';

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

/** The drive answered late, with a world open: said, with the press that opens the pressed one. It goes as the wait would have. */
function offer(entry: WorldRegistryEntry, toasts: ToastManager, open: () => void): void {
  const here = getState().active?.worldId ?? null;
  whenPassed(entry.id, () => here, () => toasts.dismiss(OFFER_KEY));
  toasts.show(appWords('open.driveAnswered', { name: entry.name }), 'info', 0, { dedupeKey: OFFER_KEY, actions: [{ label: 'Open it', run: open }] });
}

export interface DriveWait {
  /** True when the open may take its turn; false as soon as the pick is no longer wanted, or is offered instead. */
  ready: Promise<boolean>;
  /** The open's turn has come, which other work on the chain may have put off. Is the pick still wanted? */
  begin: () => boolean;
}

/**
 * Wait for the drive of a pressed world. The wait ends unwanted when another world is picked, when
 * another one came to be open meanwhile by a way of its own (one just made, or downloaded), or when
 * this one was taken off the list. A drive that answers late pulls nobody out of the world they are
 * in: past `WAITING_LINE_AFTER_MS` from the press, with a world open, the world is offered (`open` is
 * a press on it). With none open it opens, however late.
 */
export function waitForDrive(entry: WorldRegistryEntry, toasts: ToastManager, open: () => void): DriveWait {
  const pressed = Date.now();
  let wanted = true;
  let late = false;
  let end = (_go: boolean): void => {};
  const ready = new Promise<boolean>(resolve => { end = resolve; });
  const untold = tell(entry, toasts);
  // What was asked for before this pick ends first, and may open its own world: that is no newer word.
  let before: string | null | undefined;
  void chainAsItStands().then(() => { before = getState().active?.worldId ?? null; });
  const unwatch = whenPassed(entry.id, () => before, () => {
    wanted = false;
    queueMicrotask(untold); // a moment later: the same world pressed again takes over what is said of it
    end(false);
  });
  /** Whether the pick may go on. Late, with another world open, it is offered, and ends. */
  const goesOn = (): boolean => {
    const now = getState().active?.worldId ?? null;
    if (wanted && late && now !== null && now !== entry.id) {
      wanted = false;
      unwatch();
      offer(entry, toasts, open);
    }
    return wanted;
  };
  void diskAnswers(entry.folder.handle_key, async () => {
    const found = await worldHandleFor(entry);
    if (found.kind === 'ok') await lookUp(found.handle);
  }).then(() => {
    if (!wanted) return;
    untold();
    late = Date.now() - pressed >= WAITING_LINE_AFTER_MS;
    end(goesOn());
  });
  // A world opened by a pick made before this one may be the one somebody is in by the time its turn comes.
  return { ready, begin: () => { unwatch(); return goesOn(); } };
}
