/**
 * The shell's test build, started and reached from outside: the exe LAUNCH.md
 * names, its web view reached through the debugging port the test build opens
 * when OW_DESKTOP_DEBUG_PORT is set (P8c), the disk read by this process.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright/test';
import { DESKTOP, launchPath, readLaunch } from './launch-md';
import { postClose } from './windows';

export const PORT = 9333;
export const APP_ORIGIN = 'http://tauri.localhost';

/**
 * The owner's ruling (round B): every case starts the app hidden
 * (`OW_DESKTOP_HIDDEN=1`, LAUNCH.md's hidden start). A case that needs a
 * visible window runs only with `OW_SUITE_VISIBLE=1`, set by the owner alone.
 */
export const VISIBLE = process.env.OW_SUITE_VISIBLE === '1';
export const NEEDS_VISIBLE = 'needs a visible window: runs only with OW_SUITE_VISIBLE=1 (the owner runs it)';

export function testExe(): string {
  // a run against another build of the test exe (the branch as handed in, for a red case)
  if (process.env.OW_SUITE_TEST_EXE) return process.env.OW_SUITE_TEST_EXE;
  const v = readLaunch().keys['test exe'];
  if (!v) throw new Error('LAUNCH.md has no "test exe" line');
  return launchPath(v);
}
export function shippedExe(): string {
  const v = readLaunch().keys['shipped exe'];
  if (!v) throw new Error('LAUNCH.md has no "shipped exe" line');
  return launchPath(v);
}

// Outside the repository: each run's web view profile is thousands of files,
// and Vite's dev server (Atlas's own e2e) watches everything under the repository.
const RUNS = join(tmpdir(), 'ow-desktop-suite-runs');
/** A fresh, empty folder for one run (data folder or grant). */
export function freshDir(label: string): string {
  mkdirSync(RUNS, { recursive: true });
  return mkdtempSync(join(RUNS, label + '-'));
}

export interface LaunchOpts {
  grant?: string | null;
  dataDir?: string;
  env?: Record<string, string>;
  exe?: string;
  /** Wait for Atlas's test door in the main window (default true). */
  waitDoor?: boolean;
}

export interface App {
  proc: ChildProcess;
  pid: number;
  browser: Browser;
  page: Page;
  dataDir: string;
  grant: string | null;
  exited: Promise<number | null>;
  /** The close a person makes: the window's close request, then the exit. */
  close(timeoutMs?: number): Promise<number | null>;
  kill(): Promise<void>;
  detach(): Promise<void>;
}

async function waitPort(ms: number, exited: () => boolean): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (exited()) throw new Error('the app exited before its debugging port opened');
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (r.ok) return;
    } catch { /* not yet */ }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`no debugging port on ${PORT} within ${ms} ms`);
}

export async function mainPage(browser: Browser, ms = 20000): Promise<Page> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    for (const ctx of browser.contexts()) {
      for (const p of ctx.pages()) {
        if (p.url().startsWith(APP_ORIGIN) && !(await isAux(p))) return p;
      }
    }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('no app page reached over the debugging port');
}

async function isAux(p: Page): Promise<boolean> {
  try { return await p.evaluate(() => !(window as any).__owShell); } catch { return true; }
}

/** The last run's web view lets go of the debugging port a moment after its app exits. */
export async function portClosed(ms = 20000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { await fetch(`http://127.0.0.1:${PORT}/json/version`); } catch { return; }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`port ${PORT} still answers ${ms} ms after the app exited`);
}

export async function launchApp(opts: LaunchOpts = {}): Promise<App> {
  const exe = opts.exe ?? testExe();
  if (!existsSync(exe)) throw new Error('the test exe is not built: ' + exe);
  await portClosed();
  const dataDir = opts.dataDir ?? freshDir('data');
  const grant = opts.grant === undefined ? freshDir('grant') : opts.grant;
  const env: Record<string, string> = { ...process.env as Record<string, string>, OW_DESKTOP_DATA_DIR: dataDir, OW_DESKTOP_DEBUG_PORT: String(PORT), OW_DESKTOP_OPEN_LOG_ONLY: '1', ...(VISIBLE ? {} : { OW_DESKTOP_HIDDEN: '1' }), ...opts.env };
  if (grant) env.OW_DESKTOP_TEST_GRANT = grant; else delete env.OW_DESKTOP_TEST_GRANT;
  const proc = spawn(exe, [], { env, stdio: 'ignore', detached: false, windowsHide: !VISIBLE });
  let done = false;
  const exited = new Promise<number | null>(res => proc.on('exit', c => { done = true; res(c); }));
  await waitPort(30000, () => done);
  let browser!: Browser;
  for (let attempt = 1; ; attempt++) {
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 15000 }); break; } catch (e) {
      if (attempt >= 3 || done) throw e;
      await new Promise(r => setTimeout(r, 1000));
    }
  }
  const page = await mainPage(browser);
  // A context reached over CDP has no baseURL: `page.goto('/')` (the copied
  // specs' beforeEach) is resolved against the app's own origin here.
  const goto = page.goto.bind(page);
  page.goto = ((url: string, o?: Parameters<Page['goto']>[1]) => goto(new URL(url, APP_ORIGIN + '/').href, o)) as Page['goto'];
  if (opts.waitDoor !== false) await page.waitForFunction(() => Boolean((window as any).__atlasTestApi), null, { timeout: 30000 });
  const app: App = {
    proc, pid: proc.pid!, browser, page, dataDir, grant, exited,
    async close(timeoutMs = 20000) {
      await browser.close().catch(() => {});
      closeWindowOf(proc.pid!);
      const code = await Promise.race([exited, new Promise<number | null>((_, rej) => setTimeout(() => rej(new Error('the app did not exit after its close')), timeoutMs))]);
      await portClosed().catch(() => {});
      return code;
    },
    async kill() {
      await browser.close().catch(() => {});
      spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F']);
      await exited;
      await portClosed().catch(() => {});
    },
    async detach() { await browser.close().catch(() => {}); },
  };
  return app;
}

/** WM_CLOSE to the process's main window: what the title bar's X sends (found by EnumWindows, hidden or not). */
export function closeWindowOf(pid: number): void {
  if (postClose(pid) > 0) return;
  spawnSync('powershell', ['-NoProfile', '-Command', `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { [void]$p.CloseMainWindow() }`]);
}

/** Every entry under `root`, as the disk holds it: 'a/b.json' -> text, 'a' -> '<dir>'. */
export function readDisk(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const rel = relative(root, full).split(sep).join('/');
      if (statSync(full).isDirectory()) { out[rel] = '<dir>'; walk(full); } else out[rel] = readFileSync(full, 'utf8');
    }
  };
  walk(root);
  return out;
}

/** Bytes of every file under `root` (and its empty folders), for byte comparisons. */
export function readTreeBytes(root: string, skip: (rel: string) => boolean = () => false): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    const names = readdirSync(dir);
    const relDir = relative(root, dir).split(sep).join('/');
    if (names.length === 0 && relDir) out[relDir + '/'] = '<empty dir>';
    for (const name of names) {
      const full = join(dir, name);
      const rel = relative(root, full).split(sep).join('/');
      if (skip(rel)) continue;
      if (statSync(full).isDirectory()) walk(full); else out[rel] = readFileSync(full).toString('base64');
    }
  };
  walk(root);
  return out;
}

/** Process ids running this very exe file (its whole path, so another program's or an owner's copy is never one: the gate's NOTE-K). */
export function pidsOf(exe: string): number[] {
  // resolved (forward slashes, `..`), and its long name where it exists (an 8.3 part: gate 2's NOTE-U).
  // Both are compared: the real path also resolves a junction, a subst drive or a mapped drive, and
  // ExecutablePath may keep the path the process was started by (gate 3's NOTE-AB)
  const full = resolve(exe);
  let long = full;
  try { long = realpathSync.native(full); } catch { /* not there: the resolved path */ }
  const q = (p: string) => `'${p.replace(/'/g, "''")}'`;
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and ($_.ExecutablePath -ieq ${q(full)} -or $_.ExecutablePath -ieq ${q(long)}) } | ForEach-Object { $_.ProcessId }`], { encoding: 'utf8' });
  return r.stdout.split(/\s+/).filter(Boolean).map(Number);
}

export function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

export { tmpdir };
