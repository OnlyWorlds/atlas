/**
 * P10's two shell times, reported and not judged: a world opened by the test
 * build with one bridge call per file, and with OW_DESKTOP_ONE_TRIP=1 (the
 * folder read in one trip, §9.8). The world is OW_P10_WORLD (a copy of
 * Sikelia at e82965f9e8, which was not in the packet: the owner's run gives
 * it); without it the conformance fixture is opened, only to show the switch
 * works. The web build's time is scripts/probe-open-scale.mjs (Atlas's own).
 */
import { test, expect } from 'playwright/test';
import { cpSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { freshDir, launchApp } from '../lib/app';
import { REPO } from '../lib/launch-md';

test.setTimeout(1_800_000);
const WORLD = process.env.OW_P10_WORLD || join(REPO, 'tests', 'fixtures', 'folder-conformance', 'world');

for (const oneTrip of [false, true]) {
  test(`open ${oneTrip ? 'in one trip' : 'one bridge call per file'}`, async () => {
    expect(existsSync(WORLD)).toBe(true);
    const grant = freshDir('p10');
    cpSync(WORLD, grant, { recursive: true });
    const app = await launchApp({ grant, env: oneTrip ? { OW_DESKTOP_ONE_TRIP: '1' } : {} });
    try {
      const r = await app.page.evaluate(async () => {
        const api = (window as any).__atlasTestApi;
        const root = await api.grantRoot();
        const t0 = performance.now();
        const store = new api.FsFolderStore({ tabId: 'p10', disableHeartbeat: true });
        await store.open(root);
        const all = await store.listElements();
        const ms = Math.round(performance.now() - t0);
        await store.close();
        return { ms, elements: all.length };
      });
      console.log(`P10 ${oneTrip ? 'one trip' : 'per file'}: ${r.elements} elements in ${r.ms} ms (${process.env.OW_P10_WORLD ? WORLD : 'the conformance fixture, not Sikelia'})`);
      expect(r.elements).toBeGreaterThan(0);
    } finally { await app.close().catch(() => app.kill()); }
  });
}
