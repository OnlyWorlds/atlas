/** TEMPORARY, removed before merge: the two forms of the persist() stand-in, each called after a burst of garbage. */
import { test } from './engine';

test('@firefox probe: a persist() stand-in on the object and on the prototype, across a collection', async ({ page }) => {
  await page.goto('/');
  await page.waitForSelector('.atlas-shell');
  const burst = () => page.evaluate(() => { let n = 0; for (let k = 0; k < 30; k++) { const a: object[] = []; for (let j = 0; j < 200_000; j++) a.push({ j }); n += a.length; } return n; });
  const count = async (form: 'object' | 'prototype') => {
    await page.evaluate((f) => {
      (window as any).__n = 0;
      const on = f === 'object' ? (navigator.storage as any) : Object.getPrototypeOf(navigator.storage);
      on.persist = () => { (window as any).__n++; return new Promise(() => {}); };
    }, form);
    await burst();
    await page.waitForTimeout(250);
    return page.evaluate(() => { void navigator.storage.persist(); return (window as any).__n as number; });
  };
  const object: number[] = [];
  const prototype: number[] = [];
  for (let i = 0; i < 5; i++) object.push(await count('object'));
  // Take the last object stand-in off, so only the prototype's can count.
  await page.evaluate(() => { delete (navigator.storage as any).persist; });
  for (let i = 0; i < 5; i++) prototype.push(await count('prototype'));
  console.log(`PROBE persist stand-in counted after a collection: object ${object.join('')} prototype ${prototype.join('')}`);
});
