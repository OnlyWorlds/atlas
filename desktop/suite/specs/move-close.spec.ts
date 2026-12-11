/**
 * A close while Atlas moves a world into its folder. The world-file road (the same move as
 * Explore, a world brought down again, the tour's Keep and Settings' Move: one function,
 * `moveBrowserWorldToFolder`), with a home folder set, and a world file of many small files so the
 * copy is still running when the case closes the window (WM_CLOSE, the title bar's X).
 * - The close waits: the app still runs 3 s after it, the gate asks once in the move's own words
 *   (dialogs.log: the hidden start answers Wait), the move finishes, a later close exits 0, and
 *   after a restart the world is a folder row with one folder on disk and nothing inside the app.
 * - An update's gate mid-move answers "moving" (its restart holds), as it does for a landing.
 * - Close anyway mid-move exits; the next start undoes the move and lists no world (P13, kept).
 * Each read is soft where a red build fails it, so a run on a build without the fix shows every
 * fault: the exit, the empty dialogs.log, and the listing after the restart.
 * The world's size: `OW_SUITE_MOVE_FILES` (default 1200 element files). On the windows runner the
 * copy ran about 21 files a second (3002 files in 144 s), and posting the close took up to 8 s, so
 * the move is still copying when the gate's 5 s wait ends.
 */
import { test, expect, type Page } from 'playwright/test';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { launchApp, sleep, closeWindowOf, type App } from '../lib/app';
import { DESKTOP } from '../lib/launch-md';
import { freshAtlas, makeFolderWorld } from '../lib/world';

// each case stands alone: a red one does not skip the next
test.setTimeout(600_000);

const FILES = Number(process.env.OW_SUITE_MOVE_FILES || 1200);

let app: App | null = null;
test.afterEach(async () => { await app?.close().catch(() => app?.kill()); app = null; });

/** The shell's own sentence, read from its source (words.rs), never copied here; a build without it reads as one. */
function shellWord(name: string): string {
  const src = readFileSync(join(DESKTOP, 'src-tauri', 'src', 'words.rs'), 'utf8');
  return src.match(new RegExp(`pub const ${name}: &str = "([^"]*)";`))?.[1] ?? `(words.rs has no ${name})`;
}

/**
 * The close as the title bar's X sends it, and when the app ended after it (or null while it runs).
 * Timed from the message posted: the post itself starts PowerShell, which took up to 6 s on the runner.
 */
function closeTimed(a: App): { t0: number; endedAfter: () => number | null } {
  let ended: number | null = null;
  let t0 = Date.now();
  void a.exited.then(() => { ended = Date.now(); });
  closeWindowOf(a.pid);
  console.log(`move-close: the close posted in ${Date.now() - t0} ms`);
  t0 = Date.now();
  return { t0, endedAfter: () => (ended === null ? null : Math.max(0, ended - t0)) };
}

const j = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
/** A world file of `n` Characters, each its own small file (the standard's `.owworld`, as folders-only.spec.ts makes one). */
function bigWorldFile(id: string, name: string, n: number): Buffer {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const files: Record<string, Uint8Array> = {
    [`${slug}/world.json`]: strToU8(j({ id, name, source: { server: 'https://www.onlyworlds.com', world: id, at: '2026-11-20T10:00:00+00:00' } })),
  };
  for (let i = 0; i < n; i++) {
    const eid = `0192a000-0000-7000-8000-${(0x100000 + i).toString(16).padStart(12, '0')}`;
    files[`${slug}/elements/character/c${i}--${eid.slice(-8)}.json`] = strToU8(j({ id: eid, name: `C${i}` }));
  }
  return Buffer.from(zipSync(files));
}

const dialogs = (a: App): { title: string; text: string; buttons: string[] }[] => {
  const f = join(a.dataDir, 'dialogs.log');
  return existsSync(f) ? readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l)) : [];
};

/** Every world.json under the grant whose text holds this world id. */
function worldFoldersOnDisk(grant: string, id: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (n === 'world.json' && readFileSync(p, 'utf8').includes(id)) out.push(relative(grant, dir).split(sep).join('/'));
    }
  };
  walk(grant);
  return out;
}

/** Atlas's list of worlds and the worlds kept inside the app (OPFS's `browser-worlds/`). */
async function readInside(page: Page): Promise<{ browserWorlds: string[]; rows: { name: string; where: string }[] }> {
  return page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const browserWorlds: string[] = [];
    try {
      const home = await root.getDirectoryHandle('browser-worlds');
      for await (const [n, h] of (home as any).entries()) if (h.kind === 'directory') browserWorlds.push(n);
    } catch { /* no browser home at all */ }
    const st = (window as any).__atlasTestApi.getState();
    return { browserWorlds, rows: st.registry.worlds.map((w: any) => ({ name: w.name, where: w.where ?? 'folder' })) };
  });
}

/** The home folder set (a folder world made in the grant), then the big world file opened in its data room. */
async function startMove(a: App, wid: string, name: string): Promise<void> {
  await freshAtlas(a.page);
  const { worldId } = await makeFolderWorld(a.page, 'Home For Moves');
  const bytes = bigWorldFile(wid, name, FILES);
  const t0 = Date.now();
  await a.page.evaluate((h) => { window.location.hash = h; }, `#/w/${worldId}/import`);
  await a.page.locator('[data-role="file"]').setInputFiles({ name: 'big.owworld', mimeType: 'application/zip', buffer: bytes });
  console.log(`move-close: a world file of ${FILES} element files (${bytes.length} bytes) opened`);
  await caughtMidCopy(a.page, t0);
}

/** Polls the move's progress until it reads "Copying: k of N files" with 0 < k < N/2. */
async function caughtMidCopy(page: Page, t0: number): Promise<void> {
  const progress = page.locator('[data-role="move-progress"]');
  let first: { k: number; at: number } | null = null;
  let last = '';
  while (Date.now() - t0 < 300_000) {
    last = (await progress.textContent({ timeout: 1000 }).catch(() => null)) ?? '';
    const m = last.match(/Copying: (\d+) of (\d+) files/);
    if (m) {
      const k = Number(m[1]);
      const n = Number(m[2]);
      if (!first) first = { k, at: Date.now() };
      if (k > 0 && k < n / 2) {
        console.log(`move-close: copying ${k} of ${n} files, ${Date.now() - t0} ms after the open (first seen at ${first.k}, ${first.at - t0} ms)`);
        return;
      }
      if (k >= n / 2) throw new Error(`the copy passed half way (${k} of ${n}) before a poll caught it: make the world bigger (OW_SUITE_MOVE_FILES)`);
    } else if (first) {
      throw new Error(`the copy ended before a poll caught it mid-way (now: "${last}"): make the world bigger (OW_SUITE_MOVE_FILES)`);
    }
    await sleep(150);
  }
  throw new Error(`no copy seen within 300 s of the open (progress: "${last}")`);
}

async function relaunch(a: App, env?: Record<string, string>): Promise<App> {
  const next = await launchApp({ dataDir: a.dataDir, grant: a.grant, env });
  await next.page.waitForSelector('.atlas-shell');
  // The boot's pass (the staged sweep, the reconciliation, move recovery) runs first in the activation chain.
  await next.page.waitForTimeout(3000);
  return next;
}

test('a close mid-move waits for the move, asks in its words, and the world is listed after a restart', async () => {
  const WID = '0192a000-0000-7000-8000-0000000c1001';
  const NAME = 'Moving Close';
  app = await launchApp();
  await startMove(app, WID, NAME);
  const { t0, endedAfter } = closeTimed(app);
  await sleep(3000);
  const running = app.proc.exitCode === null;
  const at3 = running ? await app.page.locator('[data-role="move-progress"]').textContent({ timeout: 1000 }).catch(() => null) : null;
  console.log(`move-close: 3 s after the close the app is ${running ? `still running (progress: "${at3}")` : `gone (exit ${app.proc.exitCode}, ${endedAfter()} ms after the close)`}`);
  expect.soft(running, 'the app still runs 3 s after a close mid-move').toBe(true);
  // the gate waits up to 5 s for the commit, then asks: the hidden start logs the question and answers Wait
  const until = t0 + 15_000;
  while (Date.now() < until && dialogs(app).length === 0 && app.proc.exitCode === null) await sleep(250);
  const asked = dialogs(app);
  console.log(`move-close: dialogs.log after the close (${Date.now() - t0} ms): ${JSON.stringify(asked)}`);
  expect.soft(asked, 'one question, in the move\'s words').toEqual([{ title: 'OnlyWorlds', text: shellWord('MOVING_CLOSE'), buttons: [shellWord('MOVING_CLOSE_YES'), shellWord('MOVING_WAIT')] }]);
  if (app.proc.exitCode === null) {
    await expect(app.page.locator('.ow-toast', { hasText: `"${NAME}" now lives in a folder on your drive` })).toBeVisible({ timeout: 300_000 });
    console.log(`move-close: the move finished ${Date.now() - t0} ms after the close`);
    const code = await app.close();
    expect.soft(code, 'the close after the move exits 0').toBe(0);
    expect.soft(dialogs(app).length, 'that close asks nothing').toBe(1);
  } else {
    await app.exited;
  }
  app = await relaunch(app);
  const after = await readInside(app.page);
  console.log(`move-close: after the restart: rows ${JSON.stringify(after.rows)}, inside the app ${JSON.stringify(after.browserWorlds)}, folders on disk ${JSON.stringify(worldFoldersOnDisk(app.grant!, WID))}`);
  expect.soft(after.rows.filter(r => r.name === NAME).map(r => r.where), 'the moved world: one folder row').toEqual(['folder']);
  expect.soft(worldFoldersOnDisk(app.grant!, WID).length, 'one world folder on disk').toBe(1);
  expect.soft(after.rows.filter(r => r.where === 'browser'), 'no row kept inside the app').toEqual([]);
  expect.soft(after.browserWorlds, 'no world directory inside the app').toEqual([]);
});

test('an update\'s gate mid-move answers moving: its restart holds, as for a landing', async () => {
  const WID = '0192a000-0000-7000-8000-0000000c1002';
  app = await launchApp();
  await startMove(app, WID, 'Moving Update');
  const t0 = Date.now();
  const said = await app.page.evaluate(() => (window as any).__owShell.__gate('update', 0));
  console.log(`move-close: an update's gate mid-move answered "${said}" after ${Date.now() - t0} ms`);
  expect(said).toBe('moving');
  expect(app.proc.exitCode).toBeNull();
  expect(dialogs(app)).toEqual([]);
  // a close now would wait for the move: this case ends by the process, not the gate
  await app.kill();
  app = null;
});

test('Close anyway mid-move exits, and the next start lists no world (P13)', async () => {
  const WID = '0192a000-0000-7000-8000-0000000c1003';
  const NAME = 'Moving Anyway';
  app = await launchApp({ env: { OW_DESKTOP_TEST_HIDDEN_YES: '1' } });
  await startMove(app, WID, NAME);
  const { endedAfter } = closeTimed(app);
  const code = await Promise.race([app.exited, sleep(20_000).then(() => 'still running' as const)]);
  console.log(`move-close: Close anyway: ${code === 'still running' ? 'still running 20 s after the close' : `exit ${code}, ${endedAfter()} ms after the close`}; dialogs.log ${JSON.stringify(dialogs(app))}`);
  expect(code).toBe(0);
  expect.soft(dialogs(app).map(d => d.text), 'one question, in the move\'s words').toEqual([shellWord('MOVING_CLOSE')]);
  app = await relaunch(app);
  const after = await readInside(app.page);
  console.log(`move-close: after the restart: rows ${JSON.stringify(after.rows)}, inside the app ${JSON.stringify(after.browserWorlds)}, folders on disk ${JSON.stringify(worldFoldersOnDisk(app.grant!, WID))}`);
  expect(after.rows.map(r => r.name)).toEqual(['Home For Moves']);
  expect(after.browserWorlds).toEqual([]);
  expect(worldFoldersOnDisk(app.grant!, WID)).toEqual([]);
});
