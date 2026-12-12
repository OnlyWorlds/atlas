/**
 * A probe, not a case: which way of pressing F5 from outside reaches the web view's own reload,
 * and whether a page's keydown handler that prevents F5 stops that reload. Logs only.
 */
import { test, type Page } from 'playwright/test';
import { launchApp, sleep, type App } from '../lib/app';
import { freshAtlas } from '../lib/world';
import { KEYS, postKey, windowTreeOf } from '../lib/keys';

test.setTimeout(600_000);

let app: App | null = null;
test.afterEach(async () => { await app?.close().catch(() => app?.kill()); app = null; });

async function mark(page: Page): Promise<void> {
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi), null, { timeout: 30000 });
  await page.evaluate(() => { (window as any).__probeMark = 1; });
}
/** True when the page reloaded within `ms` (the mark gone, or the page between documents). */
async function reloadedWithin(page: Page, ms = 4000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const v = await page.evaluate(() => (window as any).__probeMark).catch(() => 'gone');
    if (v !== 1) return true;
    await sleep(200);
  }
  return false;
}

test('probe: F5 from outside, by each road', async () => {
  app = await launchApp();
  const page = app.page;
  await freshAtlas(page);
  const state = await page.evaluate(() => ({ focus: document.hasFocus(), vis: document.visibilityState }));
  console.log(`probe: page focus ${state.focus}, visibility ${state.vis}`);
  const tree = windowTreeOf(app.pid);
  console.log(`probe: window tree ${JSON.stringify(tree)}`);

  await mark(page);
  await page.keyboard.press('F5');
  console.log(`probe: page.keyboard.press F5 -> reloaded ${await reloadedWithin(page)}`);

  await mark(page);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'F5', code: 'F5', windowsVirtualKeyCode: 116, nativeVirtualKeyCode: 116 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F5', code: 'F5', windowsVirtualKeyCode: 116, nativeVirtualKeyCode: 116 });
  console.log(`probe: CDP rawKeyDown F5 -> reloaded ${await reloadedWithin(page)}`);

  const order = [...tree].sort((a, b) => rank(a.cls) - rank(b.cls));
  const reaching: number[] = [];
  for (const w of order) {
    await mark(page);
    postKey(w.hwnd, KEYS.F5);
    const r = await reloadedWithin(page);
    console.log(`probe: posted F5 to ${w.hwnd} ${w.cls} (pid ${w.pid}) -> reloaded ${r}`);
    if (r) reaching.push(w.hwnd);
  }

  // the fix's shape on this build: a page handler that prevents F5, then the posted key again
  for (const h of reaching) {
    await mark(page);
    await page.evaluate(() => {
      (window as any).__probeSeen = 0;
      window.addEventListener('keydown', (e) => { if (e.key === 'F5') { e.preventDefault(); (window as any).__probeSeen++; } }, true);
    });
    postKey(h, KEYS.F5);
    const r = await reloadedWithin(page);
    const seen = await page.evaluate(() => (window as any).__probeSeen).catch(() => 'gone');
    console.log(`probe: with a page handler preventing F5, posted F5 to ${h} -> reloaded ${r}, handler ran ${seen}`);
  }
});

function rank(cls: string): number {
  if (cls === 'Chrome_RenderWidgetHostHWND') return 0;
  if (cls === 'Chrome_WidgetWin_1') return 1;
  if (cls === 'Chrome_WidgetWin_0') return 2;
  return 3;
}
