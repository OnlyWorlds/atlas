/**
 * W1: a world list and a folder world made in the port's build are there, open and writable, after
 * this build is put in its place: the same address, the same storage, no move. The port's build is
 * the pin's test exe, named by OW_PIN_TEST_EXE (scripts/build.mjs run in a worktree at the pin);
 * without it this check is skipped and says so.
 */
import { test, expect } from 'playwright/test';
import { existsSync } from 'node:fs';
import { launchApp, freshDir } from '../lib/app';
import { freshAtlas, makeFolderWorld, createElement, whereIsIt, waitWorld } from '../lib/world';
import { sandbox, ready, cleanupAll, chromePage } from './lib';

test.beforeAll(ready);
test.afterEach(cleanupAll);

const PIN_EXE = process.env.OW_PIN_TEST_EXE ?? '';

test('W1: a world made in the port\'s build is there, open and writable, in this build', async () => {
  test.skip(!PIN_EXE || !existsSync(PIN_EXE), 'OW_PIN_TEST_EXE names no built test exe of the pin');
  const sb = sandbox('w1up');
  const dataDir = freshDir('upgrade-data');
  const grant = freshDir('upgrade-grant');
  // the port's build: a world made, an element written
  const before = await launchApp({ exe: PIN_EXE, dataDir, grant, env: sb.env });
  const { worldId } = await (async () => { await freshAtlas(before.page); return makeFolderWorld(before.page, 'Made Before'); })();
  await createElement(before.page, 'character', { name: 'Kept across' });
  const list = await before.page.evaluate(() => localStorage.getItem('atlas_worlds_registry'));
  await before.close();
  // this build, in its place: same data folder, same grant
  const after = await launchApp({ dataDir, grant, env: sb.env });
  try {
    await chromePage(after.browser);
    expect(await after.page.evaluate(() => localStorage.getItem('atlas_worlds_registry'))).toBe(list);
    await waitWorld(after.page, worldId, 30000);
    const where = await whereIsIt(after.page);
    expect(where.worldId).toBe(worldId);
    expect(where.writable).toBe(true);
    const names = await after.page.evaluate(async () => (await (window as any).__atlasTestApi.getActiveStore().listElements()).map((e: any) => e.name));
    expect(names).toContain('Kept across');
  } finally {
    await after.close().catch(() => after.kill());
  }
});
