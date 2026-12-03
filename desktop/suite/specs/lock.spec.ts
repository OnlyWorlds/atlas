/**
 * P4: Atlas's lock, as Atlas holds it. The app is single instance (a second
 * launch brings the first window forward, no second window); a folder another
 * holder has open (a live `.atlas/lock` of another tab id, as Chrome's Atlas
 * writes it) is not opened at a silent start, and "Take over?" is asked on a
 * press. Chrome itself on the same folder is a person's walk (§9's closing line).
 */
import { test, expect } from 'playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { launchApp, NEEDS_VISIBLE, pidsOf, sleep, testExe, VISIBLE, type App } from '../lib/app';
import { foregroundPid } from '../lib/native-dialog';
import { freshAtlas, makeFolderWorld, waitWorld } from '../lib/world';

// in order, and a failure does not skip the next case (the first one's foreground step depends on the desktop)
test.describe.configure({ mode: 'default' });
test.setTimeout(180_000);
let app: App;
test.afterAll(async () => { await app?.close().catch(() => app.kill()); });

test('a second launch exits and opens no second window: one process, one page', async () => {
  app = await launchApp();
  expect(pidsOf(testExe())).toEqual([app.pid]);
  // started hidden as well, so a broken single instance shows nothing on the person's desktop
  const second = spawn(testExe(), [], { env: { ...process.env, OW_DESKTOP_HIDDEN: VISIBLE ? '' : '1', OW_DESKTOP_DATA_DIR: app.dataDir, OW_DESKTOP_TEST_GRANT: app.grant! }, stdio: 'ignore', windowsHide: true });
  const code = await new Promise<number | null>(res => second.on('exit', res));
  await sleep(1000);
  expect(code).toBe(0);
  expect(pidsOf(testExe())).toEqual([app.pid]);
  const pages = app.browser.contexts().flatMap(c => c.pages()).filter(p => p.url().startsWith('http://tauri.localhost'));
  expect(pages.length).toBe(1);
});

test('a second launch brings the first window forward and opens no second window', async () => {
  // the foreground is read on the person's desktop, with a window of the suite's own in front (the owner's ruling)
  test.skip(!VISIBLE, NEEDS_VISIBLE);
  if (app && app.proc.exitCode === null) await app.close().catch(() => app.kill());
  app = await launchApp();
  const before = pidsOf(testExe());
  expect(before).toEqual([app.pid]);
  // something else in front
  // something else in front: a window of the suite's own (never a person's program)
  const other = spawn('powershell', ['-NoProfile', '-Command', "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.Form; $f.Text = 'ow-suite-front'; $f.TopMost = $false; [void]$f.ShowDialog()"]);
  await sleep(1500);
  const second = spawn(testExe(), [], { env: { ...process.env, OW_DESKTOP_DATA_DIR: app.dataDir, OW_DESKTOP_TEST_GRANT: app.grant! }, stdio: 'ignore' });
  const code = await new Promise<number | null>(res => second.on('exit', res));
  await sleep(1000);
  spawnSync('taskkill', ['/PID', String(other.pid), '/T', '/F']);
  expect(code).toBe(0);
  expect(pidsOf(testExe())).toEqual([app.pid]);
  expect(foregroundPid()).toBe(app.pid);
  const pages = app.browser.contexts().flatMap(c => c.pages()).filter(p => p.url().startsWith('http://tauri.localhost'));
  expect(pages.length).toBe(1);
});

/**
 * Another holder (Atlas in a browser on the same folder): its lock, live, as
 * folder-store-fs.ts writes it at the pin (another browser id, a Web Lock the
 * app cannot see), its heartbeat kept by this process. The app's own lock went
 * at its close. Returns the world's id and the heartbeat's stop.
 */
async function heldByAnother(): Promise<{ worldId: string; name: string; stop: () => void }> {
  if (!app || app.proc.exitCode !== null) app = await launchApp();
  await freshAtlas(app.page);
  const name = 'Held World';
  const { worldId } = await makeFolderWorld(app.page, name);
  const folder = await app.page.evaluate(() => {
    const st = (window as any).__atlasTestApi.getState();
    return st.registry.worlds.find((w: any) => w.id === st.active.worldId).folder.folder_name as string;
  });
  const { dataDir, grant } = app;
  await app.close();
  // Atlas keeps its worlds in a home root of its own inside the picked folder (onlyworlds-atlas/)
  const findDir = (d: string): string | null => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (!statSync(p).isDirectory()) continue;
      if (n === folder) return p;
      const r = findDir(p); if (r) return r;
    }
    return null;
  };
  const worldDir = findDir(grant!);
  expect(worldDir, 'the world folder under the grant').toBeTruthy();
  const lockFile = join(worldDir!, '.atlas', 'lock');
  mkdirSync(dirname(lockFile), { recursive: true });
  const now = new Date().toISOString();
  const write = () => writeFileSync(lockFile, JSON.stringify({ tab_id: 'chrome-tab-elsewhere', browser_id: 'chrome-profile-elsewhere', web_lock: 'atlas-writer:00000000-0000-4000-8000-000000000001', started_at: now, last_heartbeat: new Date().toISOString() }, null, 2) + '\n');
  write();
  const beat = setInterval(write, 5000);
  app = await launchApp({ dataDir, grant });
  await app.page.waitForSelector('.atlas-shell');
  return { worldId, name, stop: () => clearInterval(beat) };
}

const LIST = /\b(browsers?|tabs?|site|chrome|edge|firefox|safari|brave|webview2?)\b/i;

test('a folder held by another Atlas: no world at a silent start, and the app says so in its own words', async () => {
  const held = await heldByAnother();
  try {
    await sleep(4000);
    const silent = await app.page.evaluate(() => ({
      active: (window as any).__atlasTestApi.getState().active?.worldId ?? null,
      dialogs: document.querySelectorAll('.atlas-modal-backdrop').length,
      toasts: [...document.querySelectorAll('#toast-container .atlas-toast, #toast-container [role="status"], #toast-container > *')].map(t => (t as HTMLElement).innerText.trim()).filter(Boolean),
    }));
    console.log('said at the start:', JSON.stringify(silent.toasts));
    expect(silent.active).toBeNull();
    expect(silent.dialogs).toBe(0);
    // the pin says a held world's start (sayLockHeld); round B: in the app's words (W)
    const said = silent.toasts.find(t => t.includes(held.name));
    expect(said, 'the held world named at the start').toBeTruthy();
    // "your browser" is P11's own word for the person's browser (Atlas there may hold the folder)
    const rest = said!.replace(/\byour\s+browser\b/gi, '');
    expect(rest, `no browser word in the app: ${JSON.stringify(rest)}`).not.toMatch(LIST);
  } finally { held.stop(); }
});

test('a folder held by another Atlas: Take over? on a press', async () => {
  // the question is a native dialog of the app's (P14), read from outside (the owner's ruling)
  test.skip(!VISIBLE, NEEDS_VISIBLE);
  const held = await heldByAnother();
  try {
    const asked: string[] = [];
    app.page.on('dialog', d => { asked.push(d.message()); void d.dismiss(); });
    const row = app.page.locator(`div[data-world-id="${held.worldId}"] [data-role="open-world"]`);
    if (!(await row.isVisible().catch(() => false))) await app.page.click('[data-action="mode-worlds"]', { timeout: 5000 }).catch(() => {});
    await row.click({ timeout: 15000 });
    await expect.poll(() => asked.length, { timeout: 15000 }).toBeGreaterThan(0);
    expect(asked[0]).toContain('Take over?');
  } finally { held.stop(); }
  await waitWorld(app.page, held.worldId, 1).catch(() => {});
});
