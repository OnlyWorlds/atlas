/**
 * The shell's test build, started and reached from outside: the exe LAUNCH.md
 * names, its web view reached through the debugging port the test build opens
 * when OW_DESKTOP_DEBUG_PORT is set (P8c), the disk read by this process.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright/test';
import { DESKTOP, launchPath, readLaunch } from './launch-md';
import { postClose } from './windows';

export const PORT = 9333;
/** The tools in tabs have a browser of their own, and its debugging port is the next one. It is open once a tool was pressed. */
export const TOOLS_PORT = PORT + 1;
/** The mapper's own browser, open once its tab was pressed. */
export const MAPPER_PORT = PORT + 2;
export const APP_ORIGIN = 'http://tauri.localhost';

/**
 * The owner's ruling (round B): every case starts the app hidden
 * (`OW_DESKTOP_HIDDEN=1`, LAUNCH.md's hidden start). A case that needs a
 * visible window runs only with `OW_SUITE_VISIBLE=1`, set by the owner alone,
 * or by a workflow on GitHub's runner, whose screen nobody sits at.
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

/**
 * The service the app starts (the hub's job 1) outlives the app's close by design, so the suite ends
 * what its runs started. Each launch writes its service to this run's ledger (the program,
 * its data folder, its pipe and its switches); the run's teardown (`suite/global-teardown.ts`) quits
 * each one with the service's own `quit`, stops by pid what is left of it, then counts every process
 * still running from the test build's folder, and a count above none fails the run.
 */
export interface ServiceEntry { exe: string; data: string; pipe: string; switches: Record<string, string> }
export function ledgerPath(): string {
  return join(RUNS, `services-${process.env.OW_SUITE_RUN || 'loose'}.jsonl`);
}
function recordService(exe: string, env: Record<string, string>, dataDir: string): void {
  const switches = Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith('OW_SERVICE_')));
  const entry: ServiceEntry = {
    exe: env.OW_DESKTOP_SERVICE_EXE || join(dirname(exe), 'onlyworlds-service.exe'),
    // the shell's own defaults for its test build (panel.rs: service_data_dir, pipe_suffix)
    data: env.OW_SERVICE_DATA_DIR || join(dataDir, 'service'),
    pipe: env.OW_SERVICE_PIPE || 'desktop-test',
    switches,
  };
  mkdirSync(RUNS, { recursive: true });
  appendFileSync(ledgerPath(), JSON.stringify(entry) + '\n');
}
export function readLedger(): ServiceEntry[] {
  if (!existsSync(ledgerPath())) return [];
  const seen = new Set<string>();
  const out: ServiceEntry[] = [];
  for (const line of readFileSync(ledgerPath(), 'utf8').split('\n').filter(Boolean)) {
    const e = JSON.parse(line) as ServiceEntry;
    const key = `${e.exe}|${e.data}|${e.pipe}`.toLowerCase();
    if (!seen.has(key)) { seen.add(key); out.push(e); }
  }
  return out;
}

export interface Proc { pid: number; ppid: number; path: string }
/** Every process running a program file inside one of `dirs` (each its resolved and long name, as pidsOf). */
export function procsIn(dirs: string[]): Proc[] {
  const roots = new Set<string>();
  for (const d of dirs) {
    const full = resolve(d);
    roots.add(full);
    try { roots.add(realpathSync.native(full)); } catch { /* not there */ }
  }
  const q = (p: string) => `'${(p.replace(/[\\/]+$/, '') + '\\').replace(/'/g, "''")}'`;
  const test = [...roots].map(r => `$_.ExecutablePath.StartsWith(${q(r)}, [StringComparison]::OrdinalIgnoreCase)`).join(' -or ');
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and (${test}) } | ForEach-Object { "$($_.ProcessId)|$($_.ParentProcessId)|$($_.ExecutablePath)" }`], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('the process census did not run: ' + (r.stderr || r.error));
  return r.stdout.split(/\r?\n/).filter(Boolean).map(l => { const [pid, ppid, ...p] = l.split('|'); return { pid: Number(pid), ppid: Number(ppid), path: p.join('|') }; });
}

/** The pids of every service that started on `data`, by the test build's start line in its log. */
function startPids(data: string): number[] {
  const log = join(data, 'service.log');
  if (!existsSync(log)) return [];
  return [...readFileSync(log, 'utf8').matchAll(/ start pid (\d+) /g)].map(m => Number(m[1]));
}

/**
 * Ends every service this run's ledger names: `quit` on its pipe, then, after a wait, its process
 * tree by pid; only a process whose pid its own log names and whose program is the ledger's (a pid
 * the system has given to another program since is never touched). Returns what each step ended.
 */
export async function stopRunServices(waitMs = 15000): Promise<{ quit: number[]; killed: number[] }> {
  const entries = readLedger();
  if (!entries.length) return { quit: [], killed: [] };
  const dirs = [...new Set(entries.map(e => dirname(e.exe)))];
  const before = procsIn(dirs);
  const ours = new Set<number>();
  for (const e of entries) {
    const logged = new Set(startPids(e.data));
    for (const p of before) if (logged.has(p.pid) && resolve(p.path).toLowerCase() === resolve(e.exe).toLowerCase()) ours.add(p.pid);
  }
  // the glue each of them started (node.exe beside it)
  for (const p of before) if (ours.has(p.ppid)) ours.add(p.pid);
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('OW_SERVICE_'))) as Record<string, string>;
  for (const e of entries) {
    if (!existsSync(e.exe)) continue;
    spawnSync(e.exe, ['quit'], { env: { ...base, ...e.switches, OW_SERVICE_DATA_DIR: e.data, OW_SERVICE_PIPE: e.pipe }, stdio: 'ignore', windowsHide: true, timeout: 10000 });
  }
  const aliveOurs = () => { const now = new Set(procsIn(dirs).map(p => p.pid)); return [...ours].filter(pid => now.has(pid)); };
  const until = Date.now() + waitMs;
  let left = aliveOurs();
  while (left.length && Date.now() < until) { await sleep(300); left = aliveOurs(); }
  for (const pid of left) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  return { quit: [...ours].filter(pid => !left.includes(pid)), killed: left };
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

/** A first start on a cold machine: the port usually answers in a few seconds, and past PORT_SLOW_MS the launch says what it left. */
export const PORT_SLOW_MS = 30_000;
export const PORT_MAX_MS = 90_000;

async function portAnswers(): Promise<boolean> {
  try { return (await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok; } catch { return false; }
}

/**
 * Waits for the launch's debugging port. At PORT_SLOW_MS it prints the launch's state once and keeps
 * waiting, so a cold web view (measured on the Windows runner: 5 to 7 s as a rule, 31 s at the most
 * in a green run) is told from an app that never comes up; at PORT_MAX_MS it fails with that state.
 */
async function waitPort(proc: ChildProcess, dataDir: string, exited: () => boolean): Promise<void> {
  const t0 = Date.now();
  let said = false;
  while (Date.now() - t0 < PORT_MAX_MS) {
    if (exited()) throw new Error(`the app exited (code ${proc.exitCode}) before its debugging port opened\n${launchState(proc, dataDir)}`);
    if (await portAnswers()) {
      if (said) console.log(`launch: the port answered ${Date.now() - t0} ms after the start: a slow start, not a lost one`);
      return;
    }
    if (!said && Date.now() - t0 >= PORT_SLOW_MS) {
      said = true;
      console.log(`launch: no debugging port on ${PORT} after ${PORT_SLOW_MS} ms, still waiting\n${launchState(proc, dataDir)}`);
    }
    await sleep(200);
  }
  throw new Error(`no debugging port on ${PORT} within ${PORT_MAX_MS} ms\n${launchState(proc, dataDir)}`);
}

/** What a launch with no port left behind: the app, its process tree, who holds the port, its data folder and logs, the machine's busiest processes. */
export function launchState(proc: ChildProcess, dataDir: string): string {
  const out = [`  the app: pid ${proc.pid}, ${proc.exitCode === null && proc.signalCode === null ? 'running' : `exited (code ${proc.exitCode}, signal ${proc.signalCode})`}`];
  const ps = [
    '$all = @(Get-CimInstance Win32_Process)',
    `$ids = @(${Number(proc.pid)})`,
    'do { $n = $ids.Count; $ids = @($ids + @($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId }) | Select-Object -Unique) } while ($ids.Count -gt $n)',
    '$now = Get-Date',
    "foreach ($p in $all | Where-Object { $ids -contains $_.ProcessId }) { $kind = if ($p.CommandLine -match '--type=([a-z-]+)') { $Matches[1] } else { 'main' }; \"tree: $($p.ProcessId) (parent $($p.ParentProcessId)) $($p.Name) $kind, $([int]($now - $p.CreationDate).TotalSeconds) s old, $([math]::Round(($p.KernelModeTime + $p.UserModeTime) / 1e7, 1)) s of CPU\" }",
    `foreach ($c in Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue) { "port ${PORT}: listened on by pid $($c.OwningProcess)" }`,
    "foreach ($p in $all | Where-Object { $_.ProcessId -ne 0 } | Sort-Object { $_.KernelModeTime + $_.UserModeTime } -Descending | Select-Object -First 6) { \"busiest: $($p.Name) $($p.ProcessId), $([math]::Round(($p.KernelModeTime + $p.UserModeTime) / 1e7, 1)) s of CPU, $([math]::Round($p.ReadTransferCount / 1MB)) MB read\" }",
  ].join('; ');
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
  const lines = (r.stdout ?? '').split(/\r?\n/).filter(Boolean);
  out.push(...(lines.length ? lines : [`the process list did not run: ${r.stderr || r.error}`]).map(l => `  ${l}`));
  try {
    const names = readdirSync(dataDir);
    out.push(`  the data folder: ${names.join(', ') || 'empty'}`);
    for (const n of names.filter(f => f.endsWith('.log'))) out.push(`  ${n}: ${JSON.stringify(readFileSync(join(dataDir, n), 'utf8').slice(-600))}`);
    const service = join(dataDir, 'service', 'service.log');
    if (existsSync(service)) out.push(`  service.log: ${JSON.stringify(readFileSync(service, 'utf8').slice(-600))}`);
  } catch (e) { out.push(`  the data folder could not be read: ${(e as Error).message}`); }
  return out.join('\n');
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

/** The last run's web views let go of their debugging ports a moment after its app exits. */
export async function portClosed(ms = 20000): Promise<void> {
  const until = Date.now() + ms;
  for (const port of [PORT, TOOLS_PORT, MAPPER_PORT]) {
    for (;;) {
      try { await fetch(`http://127.0.0.1:${port}/json/version`); } catch { break; }
      if (Date.now() >= until) throw new Error(`port ${port} still answers ${ms} ms after the app exited`);
      await new Promise(r => setTimeout(r, 250));
    }
  }
}

/** What a start is given, but for its debugging port. */
function startEnv(dataDir: string, grant: string | null, more: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = { ...process.env as Record<string, string>, OW_DESKTOP_DATA_DIR: dataDir, OW_DESKTOP_OPEN_LOG_ONLY: '1', ...(VISIBLE ? {} : { OW_DESKTOP_HIDDEN: '1', OW_SERVICE_NO_TRAY: '1' }), ...more };
  if (grant) env.OW_DESKTOP_TEST_GRANT = grant; else delete env.OW_DESKTOP_TEST_GRANT;
  return env;
}

/**
 * The test build started with no debugging port, as a person's app runs: no page of it can be reached, so a case reads
 * what its pages left in the data folder, and turns its tabs by a file (`OW_DESKTOP_TEST_PRESS`).
 */
export function launchClosed(opts: { dataDir: string; grant: string; env?: Record<string, string> }): { pid: number; kill(): Promise<void> } {
  const env = startEnv(opts.dataDir, opts.grant, opts.env);
  delete env.OW_DESKTOP_DEBUG_PORT;
  recordService(testExe(), env, opts.dataDir);
  const proc = spawn(testExe(), [], { env, stdio: 'ignore', detached: false, windowsHide: !VISIBLE });
  const exited = new Promise<void>(res => proc.on('exit', () => res()));
  return { pid: proc.pid!, async kill() { spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F']); await exited; } };
}

/**
 * Whether an app's web views can be looked into from outside, read from outside: how many browser processes it
 * has, each debugging switch their command lines name, and each port that they or the app listen on.
 */
export function debuggingOf(pid: number): { browsers: number; asked: string[]; listening: Array<{ name: string; port: number }> } {
  const body = [
    '$all = @(Get-CimInstance Win32_Process)',
    `$ids = @(${pid})`,
    'do { $n = $ids.Count; $ids = @($ids + @($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId }) | Select-Object -Unique) } while ($ids.Count -gt $n)',
    `$ours = @($all | Where-Object { $ids -contains $_.ProcessId -and ($_.ProcessId -eq ${pid} -or $_.Name -eq 'msedgewebview2.exe') })`,
    `foreach ($p in $ours) { if ($p.Name -eq 'msedgewebview2.exe' -and $p.CommandLine -and $p.CommandLine -notmatch '--type=') { 'browser' }; foreach ($m in [regex]::Matches([string]$p.CommandLine, '--remote-debugging-[a-z]+[^ "]*')) { 'asked ' + $m.Value } }`,
    "foreach ($c in @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue)) { $p = $ours | Where-Object { $_.ProcessId -eq $c.OwningProcess }; if ($p) { 'listening ' + $p.Name + ' ' + $c.LocalPort } }",
    "'whole'",
  ].join('; ');
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', body], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
  const lines = (r.stdout ?? '').split(/\r?\n/).filter(Boolean);
  if (lines.at(-1) !== 'whole') throw new Error('the processes could not be read: ' + (r.stderr || r.error));
  return {
    browsers: lines.filter(l => l === 'browser').length,
    asked: [...new Set(lines.filter(l => l.startsWith('asked ')).map(l => l.slice(6)))],
    listening: lines.filter(l => l.startsWith('listening ')).map(l => { const [, name, port] = l.split(' '); return { name, port: Number(port) }; }),
  };
}

export async function launchApp(opts: LaunchOpts = {}): Promise<App> {
  const exe = opts.exe ?? testExe();
  if (!existsSync(exe)) throw new Error('the test exe is not built: ' + exe);
  await portClosed();
  const dataDir = opts.dataDir ?? freshDir('data');
  const grant = opts.grant === undefined ? freshDir('grant') : opts.grant;
  const env = startEnv(dataDir, grant, { OW_DESKTOP_DEBUG_PORT: String(PORT), ...opts.env });
  recordService(exe, env, dataDir);
  const proc = spawn(exe, [], { env, stdio: 'ignore', detached: false, windowsHide: !VISIBLE });
  let done = false;
  const exited = new Promise<number | null>(res => proc.on('exit', c => { done = true; res(c); }));
  try { await waitPort(proc, dataDir, () => done); } catch (e) {
    // the caller has no App to kill yet, so a launch that failed ends what it started
    if (!done) spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    throw e;
  }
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
