/**
 * Flush-before-leaving-a-world (the F1 data loss).
 *
 * The writing, knowledge and share rooms debounce their prose saves (1 s by
 * default, up to an hour by setting). A world switch used to empty the
 * element cache synchronously before anything flushed, the room saw its
 * element vanish, and the pending text was dropped with no undo.
 *
 * Each room registers its "save what is pending, now" function here beside
 * its `pagehide` safety net (same job, different trigger), and every flow
 * that swaps the active world awaits `flushBeforeLeavingWorld()` FIRST, while
 * the old store and the old elements are still in place.
 */

type Flush = () => Promise<unknown> | void;

const flushes = new Set<Flush>();

/** Register a room's leave-flush. Returns the unregister call for its cleanup. */
export function onLeaveWorld(fn: Flush): () => void {
  flushes.add(fn);
  return () => { flushes.delete(fn); };
}

/**
 * Run every registered flush and wait for all of them. Never throws. In the
 * desktop shell's build it also says whether every flush wrote: the shell's
 * close and an update's install wait for `true`.
 */
export async function flushBeforeLeavingWorld(): Promise<void | boolean> {
  if (import.meta.env.VITE_ATLAS_SHELL) return flushAndSay();
  if (flushes.size === 0) return;
  const results = await Promise.allSettled([...flushes].map(fn => Promise.resolve().then(fn)));
  for (const r of results) {
    if (r.status !== 'rejected') continue;
    console.warn('[atlas] a pending save failed while leaving the world:', r.reason);
    sayOnce(r.reason);
  }
}

/**
 * Said, not only logged: the last keystrokes did not reach the folder. Once:
 * a room that already toasted this error (`showProblem` marks it shown) is not
 * said again here. Loaded on demand: core does not import the UI layer statically.
 */
function sayOnce(reason: unknown): void {
  void Promise.all([import('../ui/problem-fixes'), import('./problems')]).then(([{ showProblem }, { problemWasShown }]) => {
    if (problemWasShown(reason)) return;
    showProblem(reason, { doing: 'saving your last changes before leaving the world' });
  }).catch(() => {});
}

/**
 * The desktop shell's flush (contract §8): the same flushes, said the same way,
 * and `true` only when every one wrote. A room that catches its own failure
 * (the knowledge and share rooms resolve after a refused save) is read by the
 * shell's write watch: a write its adapter could not commit while the flushes
 * ran is a flush that did not write.
 */
async function flushAndSay(): Promise<boolean> {
  const shell = (globalThis as unknown as { __owShell?: { watchWrites(): { failed(): boolean; stop(): void } } }).__owShell;
  const watch = shell?.watchWrites();
  try {
    if (flushes.size === 0) return true;
    const results = await Promise.allSettled([...flushes].map(fn => Promise.resolve().then(fn)));
    let wrote = true;
    for (const r of results) {
      if (r.status !== 'rejected') continue;
      wrote = false;
      console.warn('[atlas] a pending save failed while leaving the world:', r.reason);
      sayOnce(r.reason);
    }
    return wrote && !watch?.failed();
  } finally {
    watch?.stop();
  }
}
