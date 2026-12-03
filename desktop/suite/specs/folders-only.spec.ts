/**
 * P13: worlds in folders only. No road in the app leaves a new world in the
 * web view's storage. Each case drives one road, waits for its last message,
 * then reads the web view's storage (OPFS's `browser-worlds/` and Atlas's
 * list of worlds, where each keeps its files), closes the app and starts it
 * again with the same data folder and grant, and reads again: no new world
 * kept inside the app, and the world in a folder under the grant (the disk
 * read by this process).
 *
 * A road a case cannot reach here is named at the end, shown by its source.
 */
import { test, expect, type Page } from 'playwright/test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { launchApp, type App } from '../lib/app';
import { freshAtlas, makeFolderWorld } from '../lib/world';

test.setTimeout(300_000);

let app: App | null = null;
test.afterEach(async () => { await app?.close().catch(() => app?.kill()); app = null; });

const j = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
/** A world file of its own id (the standard's `.owworld`, as tests/e2e/world-copy.spec.ts makes one). */
function worldFile(id: string, name: string): Buffer {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return Buffer.from(zipSync({
    [`${slug}/world.json`]: strToU8(j({ id, name, source: { server: 'https://www.onlyworlds.com', world: id, at: '2026-11-20T10:00:00+00:00' } })),
    [`${slug}/elements/character/ana--${id.slice(-8)}.json`]: strToU8(j({ id: `${id.slice(0, -4)}a0a0`, name: 'Ana' })),
  }));
}

interface Inside {
  /** Directories under OPFS's `browser-worlds/`: the worlds kept inside the app. */
  browserWorlds: string[];
  rows: { id: string; name: string; where: string; dir: string; cleared: boolean; demo: boolean; copy: boolean; movedFrom: string | null }[];
}

/** The web view's storage as it stands: OPFS's browser home and Atlas's list of worlds. */
async function readInside(page: Page): Promise<Inside> {
  return page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const browserWorlds: string[] = [];
    try {
      const home = await root.getDirectoryHandle('browser-worlds');
      for await (const [n, h] of (home as any).entries()) if (h.kind === 'directory') browserWorlds.push(n);
    } catch { /* no browser home at all */ }
    const st = (window as any).__atlasTestApi.getState();
    const rows = st.registry.worlds.map((w: any) => ({
      id: w.id, name: w.name, where: w.where ?? 'folder', dir: w.folder?.folder_name ?? '',
      cleared: Boolean(w.cleared_at), demo: w.demo === true, copy: Boolean(w.copy_of), movedFrom: w.moved_from ?? null,
    }));
    return { browserWorlds, rows };
  });
}

/** Every world.json under the grant whose text holds this world id (the folders the app made, read by this process). */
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

async function restart(): Promise<void> {
  const { dataDir, grant } = app!;
  await app!.close();
  app = await launchApp({ dataDir, grant });
  await app.page.waitForSelector('.atlas-shell');
  // The boot's pass (the staged sweep, the reconciliation, move recovery) runs first in the activation chain.
  await app.page.waitForTimeout(3000);
}

/** Nothing kept inside the app, but what a committed move names for removal at the next start. */
function noWorldInside(s: Inside, opts: { afterStart: boolean }): void {
  expect(s.rows.filter(r => r.where === 'browser' && !r.copy), 'a row kept inside the app').toEqual([]);
  const allowed = opts.afterStart ? [] : s.rows.map(r => r.movedFrom).filter(Boolean);
  expect(s.browserWorlds.filter(d => !allowed.includes(d)), 'a world directory inside the app').toEqual([]);
}

const toast = (page: Page, text: string | RegExp) => page.locator('.ow-toast', { hasText: text });
const noWhereQuestion = async (page: Page) => {
  await expect(page.locator('[data-modal="where-ask"]')).toHaveCount(0);
  await expect(page.locator('fieldset.atlas-where-choice, [data-role="where-browser"], [data-role="where-short"], [data-role="persist-note"]')).toHaveCount(0);
};

async function openFileInDataRoom(page: Page, hash: string, bytes: Buffer, name: string): Promise<void> {
  await page.evaluate((h) => { window.location.hash = h; }, hash);
  await page.locator('[data-role="file"]').setInputFiles({ name, mimeType: 'application/zip', buffer: bytes });
}

test('a new world: the where-question is not shown, the home folder is asked for directly, the world is a folder', async () => {
  app = await launchApp();
  await freshAtlas(app.page);
  const page = app.page;
  // the first screen with no home folder yet: its Create a world button
  await page.waitForSelector('[data-action="start-world"], [data-action="create-local"]');
  await page.locator('[data-action="start-world"], [data-action="create-local"]').first().click();
  await noWhereQuestion(page);
  await page.fill('input[name="world-name"]', 'Folder Only');
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  // No home folder yet: the folder answer's own step, then the shell's picker answers the grant.
  await page.locator('[data-modal="home-folder"] [data-action="choose"]').click();
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible({ timeout: 20000 });
  const id = await page.evaluate(() => (window as any).__atlasTestApi.getState().active.worldId as string);
  const meta = await page.evaluate(async () => (await (window as any).__atlasTestApi.worldMetaOnDisk()) as { id: string });
  noWorldInside(await readInside(page), { afterStart: false });
  await restart();
  const after = await readInside(app.page);
  noWorldInside(after, { afterStart: true });
  expect(after.rows.find(r => r.id === id)?.where).toBe('folder');
  expect(worldFoldersOnDisk(app.grant!, meta.id).length).toBe(1);
});

test('a world file opened with no home folder: the home folder asked for first, then the world lands and moves into it', async () => {
  app = await launchApp();
  await freshAtlas(app.page);
  const page = app.page;
  const WID = '0192a000-0000-7000-8000-0000000f0001';
  await page.goto('/#/bring-in');
  await page.waitForSelector('[data-role="file"]', { state: 'attached' });
  await page.locator('[data-role="file"]').setInputFiles({ name: 'river-file.owworld', mimeType: '', buffer: worldFile(WID, 'River File') });
  await page.locator('[data-modal="home-folder"] [data-action="choose"]').click();
  await noWhereQuestion(page);
  // Its last message: the move's own.
  await expect(toast(page, '"River File" now lives in a folder on your drive')).toBeVisible({ timeout: 60000 });
  const now = await readInside(page);
  noWorldInside(now, { afterStart: false });
  expect(now.rows.filter(r => r.name === 'River File').map(r => r.where)).toEqual(['folder']);
  await restart();
  noWorldInside(await readInside(app.page), { afterStart: true });
  expect(worldFoldersOnDisk(app.grant!, WID).length).toBe(1);
});

test('a world file opened with a home folder set: no question, straight into the home folder', async () => {
  app = await launchApp();
  await freshAtlas(app.page);
  const page = app.page;
  const { worldId } = await makeFolderWorld(page, 'Home Here');
  const WID = '0192a000-0000-7000-8000-0000000f0002';
  await openFileInDataRoom(page, `#/w/${worldId}/import`, worldFile(WID, 'Second File'), 'second-file.zip');
  await noWhereQuestion(page);
  await expect(toast(page, '"Second File" now lives in a folder on your drive')).toBeVisible({ timeout: 60000 });
  noWorldInside(await readInside(page), { afterStart: false });
  await restart();
  noWorldInside(await readInside(app.page), { afterStart: true });
  expect(worldFoldersOnDisk(app.grant!, WID).length).toBe(1);
});

test('a world file that does not open leaves nothing inside the app, then or after a start', async () => {
  app = await launchApp();
  await freshAtlas(app.page);
  const page = app.page;
  const { worldId } = await makeFolderWorld(page, 'Home For Broken');
  // A zip's first bytes, then nothing a world file holds.
  const broken = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64, 7)]);
  await openFileInDataRoom(page, `#/w/${worldId}/import`, broken, 'broken.owworld');
  await expect(page.locator('.ow-toast-error').first()).toBeVisible({ timeout: 20000 });
  const before = await readInside(page);
  noWorldInside(before, { afterStart: false });
  expect(before.rows.length).toBe(1);
  await restart();
  const after = await readInside(app.page);
  noWorldInside(after, { afterStart: true });
  expect(after.rows.length).toBe(1);
});

test('Open a copy beside it: view-only, in memory, said where it is shown, never restored at start', async () => {
  app = await launchApp();
  await freshAtlas(app.page);
  const page = app.page;
  const { worldId } = await makeFolderWorld(page, 'Home For Copies');
  const WID = '0192a000-0000-7000-8000-0000000f0003';
  const bytes = worldFile(WID, 'Twice Opened');
  await openFileInDataRoom(page, `#/w/${worldId}/import`, bytes, 'twice-opened.owworld');
  await expect(toast(page, '"Twice Opened" now lives in a folder on your drive')).toBeVisible({ timeout: 60000 });
  const moved = (await readInside(page)).rows.find(r => r.name === 'Twice Opened')!;
  // The same file again: already here, and the copy beside it.
  await openFileInDataRoom(page, `#/w/${moved.id}/import`, bytes, 'twice-opened.owworld');
  const already = toast(page, 'This world is already in Atlas.');
  await expect(already).toBeVisible();
  await already.getByRole('button', { name: 'Open a copy beside it' }).click();
  await expect(toast(page, /The app shows it from memory only: it is not kept, and it is gone when the app closes\./)).toBeVisible({ timeout: 30000 });
  const during = await readInside(page);
  const copy = during.rows.find(r => r.copy)!;
  expect(copy).toBeTruthy();
  expect(copy.dir.startsWith('memory-')).toBe(true);
  noWorldInside(during, { afterStart: false });
  expect(during.browserWorlds.includes(copy.dir)).toBe(false);
  await restart();
  const after = await readInside(app.page);
  noWorldInside(after, { afterStart: true });
  expect(after.rows.filter(r => r.copy)).toEqual([]);
  expect(after.rows.map(r => r.name).sort()).toEqual(['Home For Copies', 'Twice Opened']);
  expect(worldFoldersOnDisk(app.grant!, WID).length).toBe(1);
});

test('Explore Moppetopia: into the home folder (needs onlyworlds.com: OW_SUITE_ONLINE=1)', async () => {
  test.skip(process.env.OW_SUITE_ONLINE !== '1', 'Explore Moppetopia downloads the demo world from onlyworlds.com');
  app = await launchApp();
  await freshAtlas(app.page);
  const page = app.page;
  await page.goto('/#/try-demo');
  await page.locator('[data-modal="home-folder"] [data-action="choose"]').click({ timeout: 120000 });
  await noWhereQuestion(page);
  await expect(toast(page, /"Moppetopia" now lives in a folder on your drive/)).toBeVisible({ timeout: 180000 });
  noWorldInside(await readInside(page), { afterStart: false });
  await restart();
  const after = await readInside(app.page);
  noWorldInside(after, { afterStart: true });
  expect(after.rows.filter(r => r.name === 'Moppetopia').map(r => r.where)).toEqual(['folder']);
});

/*
 * Shown by its source (no case reaches it here):
 * - the other where-question doors (Create online, Download a world, View a shared world, Join,
 *   the account row's open, Import as new): `src/ui/where-choice.ts` answers 'folder' in the app
 *   (`takeWhereInClick`, `readyWhere`, `askWhere`), with no question, the home folder asked for when
 *   none is set; each needs keel (or an import payload) to finish.
 * - Bring it down again / a cleared world restored: a cleared world and keel. The landing then
 *   Atlas's move, the row put back cleared when the move does not finish
 *   (`src/ui/bring-down-again-modal.ts`; the sweep at start in `src/app.ts`).
 * - the tour's Keep this world: the finale is sixteen hands-on steps; `keepTourWorld`
 *   (`src/tour/tour-engine.ts`) takes Save it to a folder's road in the app.
 * - a public world opened to look at: keel's public reader; the same memory copy as
 *   Open a copy beside it (`openCopy` in `src/setup/world-file-open.ts`).
 * - a move that fails part way, and an app closed between the landing and the move's commit:
 *   cannot be forced from outside; `dropStaged` in `src/ui/open-world-file.ts` and the start sweep in `src/app.ts`.
 * - a world kept inside the app from round A: no road in this build makes one to start from.
 */
