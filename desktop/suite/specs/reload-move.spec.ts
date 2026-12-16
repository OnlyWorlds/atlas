/**
 * A reload while Atlas moves a world into its folder (the world-file road, as move-close.spec.ts
 * starts it). While the move holds, the page catches the reload keys at keydown and asks in its
 * own dialog, in the move's words; the page's own reload roads ask the same.
 * - F5 mid-move: the page asks (Wait focused first) and does not reload; Wait keeps the move, which
 *   finishes, and after a restart the world is a folder row with one folder on disk.
 * - Reload anyway: the page reloads, and the start after it undoes the move (P13, as today).
 * - The reload banner's Reload (a code file that failed to load) mid-move asks the same.
 * - The keyboard's own F5 (SendInput) into a visible window: the web view's own reload is stopped.
 *   A visible window only (`OW_SUITE_VISIBLE=1`, the owner's run).
 * The key in the hidden start: WM_KEYDOWN posted to the window of Atlas's view that takes it,
 * after the page is given focus (the probe on the runner: a key sent over the debugging port
 * reaches the page only, as an untrusted key's path; a posted one reaches it as the keyboard's).
 * On the runner the hidden web view never reloads on F5 from outside, the build without the fix
 * included: there the hidden cases read the page's catch and question, and the visible case is the
 * one that reads the web view's own reload.
 * Each read is soft where a build without the fix fails it, so a run on master's build shows every fault.
 */
import { test, expect, type Page } from 'playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, sleep, VISIBLE, NEEDS_VISIBLE, type App } from '../lib/app';
import { DESKTOP } from '../lib/launch-md';
import { readInside, relaunch, startMove, worldFoldersOnDisk } from '../lib/move';
import { KEYS, postKey, sendInputKey, windowTreeOf } from '../lib/keys';
import { appWindowsOf } from '../lib/windows';

test.setTimeout(600_000);

let app: App | null = null;
test.afterEach(async () => { await app?.close().catch(() => app?.kill()); app = null; });

/** The app's sentence, read from Atlas's source (app-words.ts), never copied here; a build without it reads as one. */
function appWord(key: string): string {
  const src = readFileSync(join(DESKTOP, '..', 'src', 'core', 'app-words.ts'), 'utf8');
  return src.match(new RegExp(`'${key.replace(/\./g, '\\.')}': '([^']*)'`))?.[1] ?? `(app-words.ts has no ${key})`;
}

const question = (page: Page) => page.locator('[data-modal="reload-moving"]');
const movedToast = (page: Page, name: string) => page.locator('.ow-toast', { hasText: `"${name}" now lives in a folder on your drive` });
const door = (page: Page) => page.waitForFunction(() => Boolean((window as any).__atlasTestApi), null, { timeout: 30000 });

/** Focus in the page, as a click in it gives: the debugging port's Page.bringToFront, then the element that has focus. */
async function focusPage(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.bringToFront').catch(() => {});
  await cdp.detach().catch(() => {});
  await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    (el && el !== document.body ? el : document.querySelector<HTMLElement>('button'))?.focus();
  });
}

/** Marks the document: a reload drops the mark. */
const mark = (page: Page) => page.evaluate(() => { (window as any).__suiteMark = 1; });
const reloaded = async (page: Page) => (await page.evaluate(() => (window as any).__suiteMark).catch(() => undefined)) !== 1;

/** The window of Atlas's view that takes a posted key, found before the move by the page's own count of trusted F5s. */
async function keyWindow(a: App): Promise<number> {
  const views = windowTreeOf(a.pid).filter(w => w.pid !== a.pid && /^Chrome_(WidgetWin_1|RenderWidgetHostHWND)$/.test(w.cls));
  for (const w of views) {
    await mark(a.page);
    await a.page.evaluate(() => {
      const g = window as any;
      g.__suiteKeys = 0;
      if (!g.__suiteListening) { g.__suiteListening = true; window.addEventListener('keydown', (e) => { if (e.isTrusted && e.key === 'F5') g.__suiteKeys++; }, true); }
    });
    await focusPage(a.page);
    postKey(w.hwnd, KEYS.F5);
    await sleep(1500);
    const seen = await a.page.evaluate(() => (window as any).__suiteKeys).catch(() => undefined);
    const again = await reloaded(a.page);
    if (again) await door(a.page);
    if (seen || again) {
      console.log(`reload-move: a posted F5 reaches Atlas's page through ${w.hwnd} ${w.cls} (the page ${again ? 'reloaded' : 'saw it as a trusted key and did not reload'})`);
      return w.hwnd;
    }
  }
  throw new Error(`no window of Atlas's view took a posted F5: ${JSON.stringify(views)}`);
}

/** F5 posted to Atlas's view with the page focused; then whether the page asked, its words, and whether it reloaded. */
async function f5MidMove(a: App, hwnd: number): Promise<{ asked: boolean; text: string | null; reloaded: boolean }> {
  await mark(a.page);
  await focusPage(a.page);
  postKey(hwnd, KEYS.F5);
  return readQuestion(a.page);
}

async function readQuestion(page: Page): Promise<{ asked: boolean; text: string | null; reloaded: boolean }> {
  const asked = await question(page).waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false);
  const text = asked ? await question(page).locator('[data-role="reload-moving-text"]').textContent().catch(() => null) : null;
  return { asked, text, reloaded: await reloaded(page) };
}

/** The question's own reads: its words, Wait focused first. */
async function expectQuestion(page: Page, q: { asked: boolean; text: string | null; reloaded: boolean }, what: string): Promise<void> {
  expect.soft(q.asked, `${what}: the page asks`).toBe(true);
  expect.soft(q.reloaded, `${what}: the page did not reload`).toBe(false);
  if (!q.asked) return;
  expect.soft(q.text, `${what}: in the move's words`).toBe(appWord('reload.moving'));
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-action'));
  expect.soft(focused, `${what}: Wait is focused first`).toBe('reload-moving-wait');
  const buttons = await question(page).locator('button').allTextContents();
  expect.soft(buttons.sort(), `${what}: two presses`).toEqual([appWord('reload.movingYes'), appWord('reload.movingWait')].sort());
}

/** Wait pressed, the move let finish, the app closed and started again: the world is a folder. */
async function waitThenFolder(a: App, wid: string, name: string, pressWait: boolean): Promise<App> {
  if (pressWait) {
    await question(a.page).locator('[data-action="reload-moving-wait"]').click();
    await expect.soft(question(a.page), 'Wait takes the question down').toHaveCount(0);
  }
  await expect(movedToast(a.page, name)).toBeVisible({ timeout: 300_000 });
  console.log('reload-move: the move finished');
  const code = await a.close();
  expect.soft(code, 'the close after the move exits 0').toBe(0);
  const next = await relaunch(a);
  const after = await readInside(next.page);
  console.log(`reload-move: after the restart: rows ${JSON.stringify(after.rows)}, inside the app ${JSON.stringify(after.browserWorlds)}, folders on disk ${JSON.stringify(worldFoldersOnDisk(next.grant!, wid))}`);
  expect.soft(after.rows.filter(r => r.name === name).map(r => r.where), 'the moved world: one folder row').toEqual(['folder']);
  expect.soft(worldFoldersOnDisk(next.grant!, wid).length, 'one world folder on disk').toBe(1);
  expect.soft(after.browserWorlds, 'no world directory inside the app').toEqual([]);
  return next;
}

test('F5 mid-move asks in the move\'s words; Wait keeps the move, and the world is a folder after a restart', async () => {
  const WID = '0192a000-0000-7000-8000-0000000c2001';
  const NAME = 'Reload Wait';
  app = await launchApp();
  const hwnd = await keyWindow(app);
  await startMove(app, WID, NAME);
  const q = await f5MidMove(app, hwnd);
  console.log(`reload-move: F5 mid-move: question ${q.asked ? JSON.stringify(q.text) : 'none'}; the page ${q.reloaded ? 'reloaded' : 'did not reload'}`);
  await expectQuestion(app.page, q, 'F5 mid-move');
  // a second F5 while it asks: the same question, nothing reloads
  if (q.asked) {
    await focusPage(app.page);
    postKey(hwnd, KEYS.F5);
    await sleep(1500);
    const n = await question(app.page).count();
    console.log(`reload-move: a second F5 while it asks: ${n} question(s), the page ${(await reloaded(app.page)) ? 'reloaded' : 'did not reload'}`);
    expect.soft(n, 'one question').toBe(1);
  }
  // a reload ended the move: no moved toast can come, and the read above has already failed the case
  if (q.reloaded) return;
  app = await waitThenFolder(app, WID, NAME, q.asked);
});

test('Reload anyway mid-move reloads, and the start after it undoes the move (P13)', async () => {
  const WID = '0192a000-0000-7000-8000-0000000c2002';
  const NAME = 'Reload Anyway';
  app = await launchApp();
  const hwnd = await keyWindow(app);
  await startMove(app, WID, NAME);
  const q = await f5MidMove(app, hwnd);
  console.log(`reload-move: F5 mid-move: question ${q.asked ? 'shown' : 'none'}; the page ${q.reloaded ? 'reloaded' : 'did not reload'}`);
  expect.soft(q.asked, 'F5 mid-move asks in the page').toBe(true);
  let didReload = q.reloaded;
  if (q.asked) {
    await question(app.page).locator('[data-action="reload-moving-reload"]').click();
    const until = Date.now() + 15_000;
    while (!didReload && Date.now() < until) { didReload = await reloaded(app.page); await sleep(250); }
  }
  console.log(`reload-move: Reload anyway: the page ${didReload ? 'reloaded' : 'did not reload'}`);
  expect.soft(didReload, 'Reload anyway reloads').toBe(true);
  if (didReload) {
    await door(app.page);
    await app.page.waitForSelector('.atlas-shell');
    // the boot's pass (the staged sweep, move recovery) runs first in the activation chain; read until
    // it has undone the move, up to 15 s, and say how long it took (a fixed 3 s read raced it: 2 of 3
    // red on 12-16, each listing the world as a browser row that the pass then removed)
    const t0 = Date.now();
    let now = await readInside(app.page);
    while (now.rows.some(r => r.name === NAME) && Date.now() - t0 < 15_000) { await sleep(250); now = await readInside(app.page); }
    console.log(`reload-move: the move undone ${now.rows.some(r => r.name === NAME) ? 'not within 15 s' : `${Date.now() - t0} ms after the shell`}`);
    console.log(`reload-move: after the reload: rows ${JSON.stringify(now.rows)}, inside the app ${JSON.stringify(now.browserWorlds)}, folders on disk ${JSON.stringify(worldFoldersOnDisk(app.grant!, WID))}`);
    expect.soft(now.rows.map(r => r.name), 'the move undone: no row for the world').toEqual(['Home For Moves']);
    expect.soft(worldFoldersOnDisk(app.grant!, WID), 'no folder of it on disk').toEqual([]);
  } else {
    // no reload: the move runs on, and is let finish before the close, so the listing says what it did
    await expect(movedToast(app.page, NAME)).toBeVisible({ timeout: 300_000 });
  }
  const code = await app.close();
  expect.soft(code, 'the close exits 0').toBe(0);
  app = await relaunch(app);
  const after = await readInside(app.page);
  console.log(`reload-move: after the restart: rows ${JSON.stringify(after.rows)}, inside the app ${JSON.stringify(after.browserWorlds)}, folders on disk ${JSON.stringify(worldFoldersOnDisk(app.grant!, WID))}`);
  expect.soft(after.rows.map(r => r.name), 'the next start lists no world but the home').toEqual(['Home For Moves']);
  expect.soft(after.browserWorlds, 'nothing inside the app').toEqual([]);
  expect.soft(worldFoldersOnDisk(app.grant!, WID), 'no folder of it on disk').toEqual([]);
});

test('the reload banner\'s Reload mid-move asks the same; Wait keeps the move', async () => {
  const WID = '0192a000-0000-7000-8000-0000000c2003';
  const NAME = 'Reload Banner';
  app = await launchApp();
  await startMove(app, WID, NAME);
  await mark(app.page);
  // a code file that failed to load (Vite's own event): the banner offers Reload, `reloadAfterFlush`
  await app.page.evaluate(() => window.dispatchEvent(new Event('vite:preloadError')));
  await app.page.locator('.atlas-update-banner button.atlas-btn-primary').waitFor({ state: 'attached', timeout: 5000 });
  await app.page.evaluate(() => document.querySelector<HTMLButtonElement>('.atlas-update-banner button.atlas-btn-primary')!.click());
  const q = await readQuestion(app.page);
  console.log(`reload-move: the banner's Reload mid-move: question ${q.asked ? JSON.stringify(q.text) : 'none'}; the page ${q.reloaded ? 'reloaded' : 'did not reload'}`);
  await expectQuestion(app.page, q, 'the banner\'s Reload mid-move');
  if (q.reloaded) {
    // the build without the fix: the page reloaded mid-move; the start after it undoes the move
    await door(app.page);
    await app.page.waitForTimeout(3000);
    const code = await app.close();
    expect.soft(code).toBe(0);
    app = await relaunch(app);
    const after = await readInside(app.page);
    console.log(`reload-move: after the restart: rows ${JSON.stringify(after.rows)}, folders on disk ${JSON.stringify(worldFoldersOnDisk(app.grant!, WID))}`);
    expect.soft(after.rows.filter(r => r.name === NAME).map(r => r.where), 'the moved world: one folder row').toEqual(['folder']);
    return;
  }
  app = await waitThenFolder(app, WID, NAME, q.asked);
});

test('the keyboard\'s own F5 mid-move: the web view does not reload, and the page asks', async () => {
  test.skip(!VISIBLE, NEEDS_VISIBLE);
  const WID = '0192a000-0000-7000-8000-0000000c2004';
  const NAME = 'Reload Keyboard';
  app = await launchApp();
  await startMove(app, WID, NAME);
  await mark(app.page);
  const top = appWindowsOf(app.pid)[0];
  const sent = sendInputKey(top.hwnd, KEYS.F5);
  // 0: the window never took the keyboard, so nothing was sent (to it or to anything else)
  expect(sent, 'the app window had the keyboard when F5 was sent').toBe(2);
  const q = await readQuestion(app.page);
  console.log(`reload-move: SendInput F5 (${sent} events) into the window: question ${q.asked ? 'shown' : 'none'}; the page ${q.reloaded ? 'reloaded' : 'did not reload'}`);
  await expectQuestion(app.page, q, 'the keyboard\'s F5 mid-move');
  // a reload ended the move: no moved toast can come, and the read above has already failed the case
  // (S707's control on the old build logged "question none; the page reloaded", then waited out 300 s)
  if (q.reloaded) return;
  app = await waitThenFolder(app, WID, NAME, q.asked);
});
