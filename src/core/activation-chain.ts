/**
 * The activation chain — ONE serializer for every flow that touches the
 * SHARED active FolderStore: world activation (worlds-sidebar), the
 * link-existing download (LinkWorldModal), and the account-mode open flow.
 *
 * Why (2026-07-13, generalizing an earlier activation race):
 * concurrent flows interleave on the shared store — a world click's
 * `prior.close()` closes a mid-flight download's just-opened store, or a
 * download's trailing `setActiveStore` clobbers the world the user just
 * activated. Everything that closes/opens/sets the active store runs here.
 *
 * Two entry shapes:
 *   - `enqueueActivation(fn)` — for world activations: carries a sequence
 *     number so a queued activation superseded by a NEWER click is skipped
 *     instead of run (the double-click case).
 *   - `enqueueActivationTask(fn)` — for link/download flows: never
 *     superseded, always runs, serialized with everything else.
 *
 * A pick may have something to wait for first (`enqueueActivation(fn, first)`: in
 * the desktop app, its folder's drive). It takes its number at the press and its
 * place on the chain only when that is over, so a drive that never answers holds
 * nothing here. A newer pick passes one that still waits, which then ends at once.
 *
 * The chain itself never rejects downstream — failures reach only the caller.
 */

let activationSeq = 0;
/** The picks whose open has not ended. Counted, never compared by number: one that waits can end after a newer one. */
let picksOpen = 0;
let chain: Promise<unknown> = Promise.resolve();
/** Told when a newer pick is made: each pick that still waits for something before its turn. */
const passed = new Set<() => void>();
/** The picks that still wait, each over once it has its place on the chain or has ended. */
const waiting = new Set<Promise<void>>();

/** The next pick's number. Whatever pick still waits for its turn is passed by it, and ends. */
export function nextActivationGen(): number {
  const gen = ++activationSeq;
  for (const tell of [...passed]) tell();
  return gen;
}

export function currentActivationGen(): number {
  return activationSeq;
}

/** `fn` runs once, when the next pick is made. Answers its removal. */
export function onNextPick(fn: () => void): () => void {
  const tell = (): void => { passed.delete(tell); fn(); };
  passed.add(tell);
  return () => { passed.delete(tell); };
}

/** A world has been picked and its open has not ended: it waits for its turn on the chain or for its drive, or runs (an import is off the chain, so one can run beside it). */
export function pickPending(): boolean {
  return picksOpen > 0;
}

/**
 * Queue an activation. `fn` receives its generation; it should early-return
 * when superseded (`gen !== currentActivationGen()`).
 *
 * `first`: what the pick waits for before it takes its place on the chain. It
 * answers false when the pick is no longer wanted, and must do so as soon as a
 * newer one is made (`onNextPick`); the open then ends with false. It never rejects.
 */
export function enqueueActivation<T>(fn: (gen: number) => Promise<T>): Promise<T>;
export function enqueueActivation<T>(fn: (gen: number) => Promise<T>, first: ((gen: number) => Promise<boolean>) | undefined): Promise<T | false>;
export function enqueueActivation<T>(fn: (gen: number) => Promise<T>, first?: (gen: number) => Promise<boolean>): Promise<T | false> {
  const gen = nextActivationGen();
  picksOpen++;
  const turn = (): Promise<T> => {
    const run = chain.then(() => fn(gen)).finally(() => { picksOpen--; });
    chain = run.then(() => undefined, () => undefined);
    return run;
  };
  if (!first) return turn();
  const ready = first(gen);
  const run = ready.then((go): T | false | Promise<T> => {
    if (go) return turn();
    picksOpen--;
    return false;
  });
  // After `run`'s own reaction, so what waits for this finds the pick on the chain already.
  const placed: Promise<void> = ready.then(() => { waiting.delete(placed); });
  waiting.add(placed);
  return run;
}

/**
 * Queue a non-supersedable task (link download, account open). Always runs;
 * serialized against activations and other tasks.
 */
export function enqueueActivationTask<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn);
  chain = run.then(() => undefined, () => undefined);
  return run;
}

/** What is on the chain now, over. */
export function chainAsItStands(): Promise<void> {
  return chain.then(() => undefined);
}

/**
 * Every open and download asked for so far is over: a flow that reads which
 * world is open waits for this. A pick that still waits for its drive counts
 * too, for `limitMs` at most when one is given (a silent drive holds up no other door).
 */
export async function opensSettled(limitMs?: number): Promise<void> {
  if (waiting.size > 0) {
    const all = Promise.all([...waiting]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await (limitMs === undefined ? all : Promise.race([all, new Promise<void>(r => { timer = setTimeout(r, limitMs); })]));
    clearTimeout(timer);
  }
  await chainAsItStands();
}
