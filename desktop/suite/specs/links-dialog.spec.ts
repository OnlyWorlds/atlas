/**
 * §2b: the dialog's refusals (the test grant passes them, §9.4), the scheme
 * list, the second window has no bridge, an element's file does not replace
 * the app's page, the window's title follows the page's title.
 */
import { test, expect, chromium } from 'playwright/test';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { APP_ORIGIN, PORT, freshDir, launchApp, sleep, testExe, type App } from '../lib/app';
import { readLaunch } from '../lib/launch-md';
import { appWindowsOf } from '../lib/windows';
import { freshAtlas, makeFolderWorld } from '../lib/world';
/** The main window's title, read by Win32 (a hidden window's too). */
const windowTitle = (pid: number): string => appWindowsOf(pid).map(w => w.title)[0] ?? '';

test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

async function pickAnswer(grant: string, extraEnv: Record<string, string> = {}): Promise<string> {
  const app = await launchApp({ grant, waitDoor: true, env: extraEnv });
  try {
    return await app.page.evaluate(async () => {
      try { const h = await (window as any).showDirectoryPicker({ mode: 'readwrite' }); return 'granted ' + h.name; } catch (e: any) { return e.name; }
    });
  } finally { await app.close().catch(() => app.kill()); }
}

test('the test grant passes the dialog\'s refusals: Desktop, Documents and Downloads tops, the app\'s own folders', async () => {
  const home = homedir();
  const dataDir = freshDir('data-refusal');
  for (const top of ['Desktop', 'Documents', 'Downloads']) {
    expect(await pickAnswer(join(home, top)), top).toBe('AbortError');
  }
  // a folder no refusal names is granted (a fresh temporary folder: nothing is made in the person's own folders)
  expect(await pickAnswer(freshDir('granted'))).toMatch(/^granted /);
  // round B, P18 (over round A's §9.3): an exe run from anywhere but the installer's folder does not
  // fence its own folder (nothing is planted beside it: round-b.spec.ts); the data folder is refused
  expect(await pickAnswer(dirname(testExe()))).toMatch(/^granted /);
  const app = await launchApp({ dataDir, grant: dataDir, waitDoor: true });
  const r = await app.page.evaluate(async () => { try { await (window as any).showDirectoryPicker(); return 'granted'; } catch (e: any) { return e.name; } });
  await app.close().catch(() => app.kill());
  expect(r).toBe('AbortError');
});

test('with a test grant set, the save picker answers as a cancel and no native dialog opens', async () => {
  const app = await launchApp();
  try {
    const r = await app.page.evaluate(async () => { try { await (window as any).showSaveFilePicker({ suggestedName: 'x.zip' }); return 'opened'; } catch (e: any) { return e.name; } });
    expect(r).toBe('AbortError');
  } finally { await app.close().catch(() => app.kill()); }
});

test('links: http, https and mailto leave for the person\'s browser; every other scheme is refused; the page stays', async () => {
  const app = await launchApp();
  try {
    const tries = ['https://example.com/a', 'http://example.org/b', 'mailto:someone@example.com', 'file:///C:/Windows/win.ini', 'javascript:alert(1)', 'ftp://example.com/x', 'ms-settings:privacy', 'data:text/html,<b>x</b>', 'vbscript:x', 'chrome://version', 'edge://settings'];
    for (const url of tries) {
      await app.page.evaluate((u) => {
        const a = document.createElement('a'); a.href = u; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
      }, url);
      await sleep(400);
      await app.page.evaluate((u) => { try { window.open(u, '_blank', 'noopener'); } catch { /* refused */ } }, url);
      await sleep(400);
      await app.page.evaluate((u) => { try { location.href = u; } catch { /* refused */ } }, url).catch(() => {});
      await sleep(600);
    }
    expect(app.page.url().startsWith(APP_ORIGIN)).toBe(true);
    const log = existsSync(join(app.dataDir, 'opened.log')) ? readFileSync(join(app.dataDir, 'opened.log'), 'utf8').split(/\r?\n/).filter(Boolean) : [];
    const opened = new Set(log);
    expect([...opened].sort()).toEqual(['http://example.org/b', 'https://example.com/a', 'mailto:someone@example.com']);
    // no other window of the app was made for an outside address (job 2: the window's second view,
    // the app's own page at its own address, is one of the pages the debugging port lists)
    const appPages = app.browser.contexts().flatMap(c => c.pages());
    expect(appPages.every(p => p.url().startsWith(APP_ORIGIN) || p.url().startsWith('blob:' + APP_ORIGIN) || p.url() === 'http://owwindow.localhost/window/index.html')).toBe(true);
  } finally { await app.close().catch(() => app.kill()); }
});

test('a link to the web in the app\'s own window, to an address that does not resolve, leaves for the browser and the page stays', async () => {
  const app = await launchApp();
  try {
    const before = app.page.url();
    for (const url of ['http://no-such-host.invalid/a', 'https://no-such-host.invalid/b']) {
      await app.page.evaluate((u) => { const a = document.createElement('a'); a.href = u; document.body.appendChild(a); a.click(); a.remove(); }, url);
      await sleep(1500);
    }
    expect(app.page.url()).toBe(before);
    expect(await app.page.evaluate(() => Boolean((window as any).__atlasTestApi))).toBe(true);
    expect(readFileSync(join(app.dataDir, 'opened.log'), 'utf8').split(/\r?\n/).filter(Boolean)).toEqual(['http://no-such-host.invalid/a', 'https://no-such-host.invalid/b']);
  } finally { await app.close().catch(() => app.kill()); }
});

test('an element\'s file (a[download] to the file host) does not replace the app\'s page', async () => {
  const app = await launchApp();
  try {
    const before = app.page.url();
    await app.page.evaluate(() => {
      const a = document.createElement('a'); a.href = 'https://upload.onlyworlds.com/files/abc/download?sig=1'; a.rel = 'noopener noreferrer'; a.download = 'map.png';
      document.body.appendChild(a); a.click(); a.remove();
    });
    await sleep(1500);
    expect(app.page.url()).toBe(before);
    expect(await app.page.evaluate(() => Boolean((window as any).__atlasTestApi))).toBe(true);
  } finally { await app.close().catch(() => app.kill()); }
});

test('an address of the app\'s own origin opens in a second window that has no bridge; its links pass the same list', async () => {
  const app = await launchApp();
  try {
    const root = await app.page.evaluate(() => (window as any).__owShell.test.rootToken());
    await app.page.evaluate(() => { const a = document.createElement('a'); a.href = 'changelog.html'; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); });
    // a web view made after the CDP connection is listed by the port but not
    // attached to it: a second connection reaches it
    let aux = null as any;
    let second: Awaited<ReturnType<typeof chromium.connectOverCDP>> | null = null;
    for (let i = 0; i < 20 && !aux; i++) {
      await sleep(500);
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json() as Array<{ url: string }>;
      if (!list.some(t => t.url.includes('/changelog.html'))) continue;
      second = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
      aux = second.contexts().flatMap(c => c.pages()).find(p => p.url().includes('/changelog.html')) ?? null;
    }
    expect(aux, 'a second window for changelog.html').toBeTruthy();
    const { commands } = readLaunch();
    const answers = await aux.evaluate(async ({ names, root }: { names: string[]; root: string }) => {
      const out: Record<string, string> = {};
      const inv = (window as any).__TAURI_INTERNALS__?.invoke;
      out.__owShell = typeof (window as any).__owShell;
      for (const n of names) {
        if (!inv) { out[n] = 'no invoke'; continue; }
        try { await inv(n, { token: root, name: 'x', kind: 'file', create: false, url: 'https://x' }); out[n] = 'answered'; } catch (e: any) { out[n] = 'refused: ' + String(e).slice(0, 60); }
      }
      return out;
    }, { names: commands.map(c => c.name), root });
    expect(answers.__owShell).toBe('undefined');
    for (const c of commands) expect(answers[c.name], c.name).not.toBe('answered');
    // a link pressed there passes the same list
    await aux.evaluate(() => { const a = document.createElement('a'); a.href = 'file:///C:/Windows/win.ini'; document.body.appendChild(a); a.click(); });
    await sleep(800);
    expect(aux.url()).toContain('/changelog.html');
    await second?.close();
  } finally { await app.close().catch(() => app.kill()); }
});

test('the window\'s title is the open world\'s name · OnlyWorlds, or OnlyWorlds alone (job 2, §2b over the port)', async () => {
  const app = await launchApp();
  try {
    // no world open: `OnlyWorlds` alone, whatever Atlas's page calls itself
    await app.page.waitForTimeout(1000);
    await expect.poll(() => windowTitle(app.pid), { timeout: 5000 }).toBe('OnlyWorlds');
    await app.page.evaluate(() => { location.hash = '#/settings'; });
    await app.page.waitForTimeout(1000);
    await expect.poll(() => windowTitle(app.pid), { timeout: 5000 }).toBe('OnlyWorlds');
    // a title the page sets outright is not the window's
    await app.page.evaluate(() => { const t = document.querySelector('title') ?? document.head.appendChild(document.createElement('title')); t.textContent = 'A title ✦ from the page'; });
    await app.page.waitForTimeout(1000);
    await expect.poll(() => windowTitle(app.pid), { timeout: 5000 }).toBe('OnlyWorlds');
    // a world open in Atlas: its name (Atlas's, until the service answers its hold), then ` · OnlyWorlds`
    await freshAtlas(app.page);
    await makeFolderWorld(app.page, 'Title World');
    await expect.poll(() => windowTitle(app.pid), { timeout: 5000 }).toBe('Title World · OnlyWorlds');
  } finally { await app.close().catch(() => app.kill()); }
});
