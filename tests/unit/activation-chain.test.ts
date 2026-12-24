/**
 * The activation chain with picks that wait for something before their turn (in the
 * desktop app, a folder's drive): such a pick holds nothing, a newer one passes it, and
 * "a pick is pending" is right whatever order they end in.
 */
import { describe, expect, it } from 'vitest';
import { currentActivationGen, enqueueActivation, enqueueActivationTask, onNextPick, opensSettled, pickPending } from '../../src/core/activation-chain';

const tick = (ms = 0) => new Promise<void>(r => { setTimeout(r, ms); });
/** A drive: `answer()` lets the pick go on, and a newer pick ends its wait. */
function drive() {
  let answer = (): void => {};
  const first = () => new Promise<boolean>(resolve => { answer = () => resolve(true); onNextPick(() => resolve(false)); });
  return { first, answer: () => answer() };
}

describe('the activation chain', () => {
  it('a pick that waits holds no other pick and no task', async () => {
    const d = drive(), ran: string[] = [];
    const silent = enqueueActivation(async () => { ran.push('silent'); return true; }, d.first);
    await enqueueActivationTask(async () => { ran.push('task'); });
    expect(ran).toEqual(['task']);
    expect(await enqueueActivation(async () => { ran.push('newer'); return true; })).toBe(true);
    expect(await silent).toBe(false);
    d.answer();
    await tick();
    expect(ran).toEqual(['task', 'newer']);
  });

  it('takes its place on the chain when it is ready, behind what runs', async () => {
    const d = drive(), ran: string[] = [];
    let land = (): void => {};
    const task = enqueueActivationTask(() => new Promise<void>(r => { land = () => { ran.push('task'); r(); }; }));
    const pick = enqueueActivation(async gen => { ran.push(gen === currentActivationGen() ? 'pick' : 'stale'); return true; }, d.first);
    d.answer();
    await tick();
    expect(ran).toEqual([]);
    land();
    await task;
    expect(await pick).toBe(true);
    expect(ran).toEqual(['task', 'pick']);
  });

  it('a pick is pending until the last one has ended, in any order', async () => {
    expect(pickPending()).toBe(false);
    const d = drive();
    let done = (): void => {};
    const older = enqueueActivation(() => new Promise<boolean>(r => { done = () => r(true); }));
    await tick();
    const newer = enqueueActivation(async () => true, d.first);
    expect(pickPending()).toBe(true);
    // The newer one ends first, passed by one that ends at once; the older still runs.
    const newest = enqueueActivation(async () => true, async () => false);
    await Promise.all([newer, newest]);
    expect(pickPending()).toBe(true);
    done();
    await older;
    expect(pickPending()).toBe(false);
  });

  it('an open that fails is over too', async () => {
    await expect(enqueueActivation(async () => { throw new Error('no'); }, async () => true)).rejects.toThrow('no');
    expect(pickPending()).toBe(false);
  });

  it('opensSettled waits for a pick that still waits, its open included, or for as long as it is told', async () => {
    const d = drive(), seen: string[] = [];
    const pick = enqueueActivation(async () => { await tick(5); seen.push('open'); return true; }, d.first);
    const settled = opensSettled().then(() => { seen.push('settled'); });
    await opensSettled(20);
    seen.push('no longer');
    d.answer();
    await Promise.all([pick, settled]);
    expect(seen).toEqual(['no longer', 'open', 'settled']);
  });
});
