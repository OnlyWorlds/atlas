/**
 * TEMPORARY probe, never merged: does WebKit drop a property set on navigator.storage
 * (the persist() stub of browser-worlds.spec.ts) when a garbage collection runs?
 * Prints per round whether the own property held and whether navigator.storage is still
 * the object the stub was set on (by a WeakRef, which does not keep it alive). Always passes.
 */
import { test } from './engine';

test('@firefox probe: a property on navigator.storage across garbage collections', async ({ page }) => {
  await page.goto('/');
  await page.waitForSelector('.atlas-shell');
  const rounds: string[] = [];
  for (let i = 0; i < 20; i++) {
    await page.evaluate(() => {
      (navigator.storage as any).persist = () => 'stub';
      (window as any).__ref = new WeakRef(navigator.storage);
    });
    await page.evaluate(() => { let n = 0; for (let k = 0; k < 30; k++) { const a: object[] = []; for (let j = 0; j < 200_000; j++) a.push({ j }); n += a.length; } return n; });
    await page.waitForTimeout(250);
    rounds.push(await page.evaluate(() => {
      const held = String((navigator.storage as any).persist).includes("'stub'");
      const ref = (window as any).__ref.deref();
      const same = ref === navigator.storage;
      return `${held ? 'H' : '-'}${same ? 'S' : ref === undefined ? 'x' : 'D'}`;
    }));
  }
  console.log(`PROBE storage wrapper (H held stub, S same object, x collected, D different): ${rounds.join(' ')}`);
  test.info().annotations.push({ type: 'probe', description: rounds.join(' ') });
});
