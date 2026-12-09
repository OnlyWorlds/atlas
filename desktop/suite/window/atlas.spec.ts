/**
 * W1's parts this suite reads itself (the port's whole check, the service's suites and the web
 * build against the pin's are run apart, as the report says): `git diff --name-only <pin>` lists
 * only files under desktop/ and, over the window (the bundle job, §2), the runner's workflow
 * `.github/workflows/desktop.yml`; Atlas is the same page at the same address as in the port.
 */
import { test, expect } from 'playwright/test';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { DESKTOP } from '../lib/launch-md';
import { sandbox, openWindow, closeAll, ready, cleanupAll, type Win } from './lib';

test.beforeAll(ready);
test.afterEach(cleanupAll);

const PIN = process.env.OW_PIN || '5bd5799435914eda11c96992a8011ff85b3e5e6f';

/** The one file outside desktop/ the bundle job changes (its §2g). */
const RUNNER = '.github/workflows/desktop.yml';

test('W1: nothing outside desktop/ differs from the pin, bar the runner\'s workflow', () => {
  const r = spawnSync('git', ['diff', '--name-only', PIN], { cwd: join(DESKTOP, '..'), encoding: 'utf8' });
  expect(r.status, r.stderr).toBe(0);
  const outside = r.stdout.split(/\r?\n/).filter(Boolean).filter((f) => !f.startsWith('desktop/') && f !== RUNNER);
  expect(outside).toEqual([]);
  // and nothing untracked outside desktop/ waits to be added
  const u = spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: join(DESKTOP, '..'), encoding: 'utf8' });
  expect(u.stdout.split(/\r?\n/).filter(Boolean).map((l) => l.slice(3)).filter((f) => !f.startsWith('desktop/') && f !== RUNNER)).toEqual([]);
});

test('W1: Atlas is the same page at the same address, with the port\'s adapter', async () => {
  const sb = sandbox('w1');
  let w: Win | null = null;
  try {
    w = await openWindow(sb, { waitService: false });
    expect(new URL(w.atlas.url()).origin).toBe('http://tauri.localhost');
    expect(['/', '/index.html']).toContain(new URL(w.atlas.url()).pathname);
    expect(await w.atlas.evaluate(() => typeof (window as any).__owShell)).toBe('object');
    expect(new URL(w.chrome.url()).origin).toBe('http://owwindow.localhost');
    expect(await w.chrome.title()).toBe('OnlyWorlds');
  } finally {
    await closeAll(w, sb);
  }
});
