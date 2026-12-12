/**
 * A probe, not a case: which way of pressing a key from outside reaches the page and the web
 * view's own reload (F5), and whether a page's keydown handler that prevents F5 stops that reload.
 * Logs only.
 */
import { test, type Page } from 'playwright/test';
import { launchApp, sleep, type App } from '../lib/app';
import { freshAtlas } from '../lib/world';
import { postKey, sendKey, windowTreeOf } from '../lib/keys';

test.setTimeout(900_000);

let app: App | null = null;
test.afterEach(async () => { await app?.close().catch(() => app?.kill()); app = null; });

/** Marks the document and counts every keydown the page sees, by key. */
async function mark(page: Page): Promise<void> {
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi), null, { timeout: 30000 });
  await page.evaluate(() => {
    const w = window as any;
    w.__probeMark = 1;
    w.__probeKeys = [];
    if (!w.__probeListening) {
      w.__probeListening = true;
      window.addEventListener('keydown', (e) => { w.__probeKeys.push(`${e.key}${e.isTrusted ? '' : '(untrusted)'}`); }, true);
    }
  });
}
/** The page's state after a press: reloaded (the mark gone), and the keys it saw meanwhile. */
async function after(page: Page, ms = 3500): Promise<string> {
  const until = Date.now() + ms;
  let keys: string[] = [];
  while (Date.now() < until) {
    const v = await page.evaluate(() => ({ m: (window as any).__probeMark, k: (window as any).__probeKeys })).catch(() => null);
    if (!v || v.m !== 1) return `reloaded (keys before: ${JSON.stringify(keys)})`;
    keys = v.k;
    await sleep(200);
  }
  return `not reloaded, keys seen ${JSON.stringify(keys)}`;
}

const VK = { F5: { vk: 0x74, scan: 0x3f }, A: { vk: 0x41, scan: 0x1e } };

test('probe 2: keys from outside, by each road', async () => {
  app = await launchApp();
  const page = app.page;
  await freshAtlas(page);
  const tree = windowTreeOf(app.pid).filter(w => /^Chrome_|WRY_WEBVIEW|Tauri Window/.test(w.cls));
  console.log(`probe: window tree ${JSON.stringify(tree)}`);

  await mark(page);
  await page.keyboard.press('F5');
  console.log(`probe: page.keyboard.press F5 -> ${await after(page)}`);

  for (const how of ['post', 'send'] as const) {
    for (const w of tree) {
      for (const k of ['A', 'F5'] as const) {
        await mark(page);
        (how === 'post' ? postKey : sendKey)(w.hwnd, VK[k]);
        console.log(`probe: ${how} ${k} to ${w.hwnd} ${w.cls} (pid ${w.pid}) -> ${await after(page, k === 'A' ? 1500 : 3500)}`);
      }
    }
  }
  // with the page focused by the debugging port first (Page.bringToFront, an element focused)
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.bringToFront').catch(e => console.log(`probe: bringToFront failed ${e}`));
  await page.evaluate(() => (document.querySelector('button, input') as HTMLElement | null)?.focus());
  for (const w of tree) {
    await mark(page);
    postKey(w.hwnd, VK.F5);
    console.log(`probe: after bringToFront, post F5 to ${w.hwnd} ${w.cls} -> ${await after(page)}`);
  }
});
