/**
 * What only the shipped build can show (P8), on desktop/out/shipped:
 * - no test door defined in the bundle (§9.1), no worker, no manifest link;
 * - started in place with no arguments: no listening socket in its process
 *   tree (P5), and its connections at start listed (P6: what is found);
 * - attached from outside in a separate run, by the machine's own WebView2
 *   policy value (cover note 2; LAUNCH.md's attach line is the method for
 *   machines that read the variable): window.__atlasTestApi undefined, no
 *   service worker registration, the test grant unknown (its folder picker
 *   opens the native dialog, which is then cancelled).
 */
import { test, expect, chromium } from 'playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { freshDir, NEEDS_VISIBLE, pidsOf, shippedExe, sleep, VISIBLE } from '../lib/app';
import { DESKTOP } from '../lib/launch-md';
// the bundle job (§6, §8.6): each start of the shipped app here is behind the guard; off the runner it exits 1, `runner only`
import { runnerOnly } from '../../scripts/runner-guard.cjs';

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);
const WEB = join(DESKTOP, 'out', 'web-shipped');

function filesUnder(d: string, acc: string[] = []): string[] {
  for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) filesUnder(p, acc); else acc.push(p); }
  return acc;
}

test('the shipped bundle defines no door, no worker and no manifest link', () => {
  expect(existsSync(WEB), 'the shipped web build').toBe(true);
  const files = filesUnder(WEB);
  const names = files.map(f => basename(f));
  expect(names).not.toContain('sw.js');
  expect(names).not.toContain('registerSW.js');
  expect(names).not.toContain('manifest.webmanifest');
  expect(names.filter(n => n.startsWith('workbox-'))).toEqual([]);
  const index = readFileSync(join(WEB, 'index.html'), 'utf8');
  expect(index).not.toMatch(/rel=["']?manifest/);
  for (const f of files.filter(f => /\.(js|html)$/.test(f))) {
    const t = readFileSync(f, 'utf8');
    for (const door of ['setNextDirectory(', 'resetAll(', 'opfsRoot(', 'opfsRoot:', 'grantRoot', '__atlasTestApi=', '__atlasTestApi =']) {
      expect(t.includes(door), `${basename(f)} defines ${door}`).toBe(false);
    }
    expect(t.includes('serviceWorker.register'), `${basename(f)} registers a worker`).toBe(false);
  }
});

test('the shipped exe holds none of the test build\'s variables or commands', () => {
  const exe = readFileSync(shippedExe());
  for (const s of ['OW_DESKTOP_TEST_GRANT', 'OW_DESKTOP_DEBUG_PORT', 'OW_DESKTOP_DATA_DIR', 'OW_DESKTOP_ONE_BY_ONE', 'OW_DESKTOP_UPDATE_FEED', 'OW_DESKTOP_OPEN_LOG_ONLY', 'OW_DESKTOP_HIDDEN', 'OW_DESKTOP_UPDATE_PRESS', 'OW_DESKTOP_SAVE_TO', 'OW_DESKTOP_TEST_DRAWN', 'OW_DESKTOP_TEST_WORK_AREA', 'OW_DESKTOP_TEST_HOLD_HELLO', 'OW_DESKTOP_TEST_REFUSE_CONNECT', 'OW_DESKTOP_TEST_HOLD_CONNECT', 'OW_DESKTOP_TEST_NO_MONITOR', 'OW_DESKTOP_TEST_HIDDEN_YES', 'OW_DESKTOP_TEST_OFFER', 'keel-staging', 'remote-debugging-port']) {
    expect(exe.includes(Buffer.from(s, 'utf8')), s).toBe(false);
    expect(exe.includes(Buffer.from(s, 'utf16le')), s + ' (utf-16)').toBe(false);
  }
});

function tree(pid: number): number[] {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `$all = Get-CimInstance Win32_Process; $ids = @(${pid}); for ($i=0; $i -lt 4; $i++) { $ids = @($ids + @($all | Where-Object { $ids -contains $_.ParentProcessId } | ForEach-Object { $_.ProcessId })) | Select-Object -Unique }; $ids`], { encoding: 'utf8' });
  return r.stdout.split(/\s+/).filter(Boolean).map(Number);
}
function sockets(pids: number[], state: 'Listen' | 'Established'): string[] {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `$ids=@(${pids.join(',')}); Get-NetTCPConnection -State ${state} -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess } | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort) -> $($_.RemoteAddress):$($_.RemotePort)" }`], { encoding: 'utf8' });
  return r.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
}

test('started in place with no arguments: no listening socket in its process tree; its connections listed', async () => {
  // the shipped exe reads no variable, so it cannot start hidden: its window would open on the person's desktop
  test.skip(!VISIBLE, NEEDS_VISIBLE);
  const exe = shippedExe();
  // a copy of this build already running was not started by this run: the check stops none it did not start (NOTE-K)
  expect(pidsOf(exe), 'this build\'s shipped exe is already running: close it first').toEqual([]);
  const env = { ...process.env, OW_DESKTOP_TEST_GRANT: freshDir('shipped-grant'), OW_DESKTOP_DEBUG_PORT: '9333' };
  runnerOnly();
  const proc = spawn(exe, [], { env, stdio: 'ignore' });
  await sleep(8000);
  const ids = tree(proc.pid!);
  const listen = sockets(ids, 'Listen');
  const est = sockets(ids, 'Established');
  console.log(`P6 (as found): ${ids.length} processes; established at start: ${JSON.stringify(est)}`);
  spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F']);
  expect(listen).toEqual([]);
  // nothing answers on the test build's port
  let open = false;
  try { open = (await fetch('http://127.0.0.1:9333/json/version')).ok; } catch { open = false; }
  expect(open).toBe(false);
});

test('attached from outside: no door, no worker, no test grant', async () => {
  // Needs the WebView2 policy value under HKLM (the cover note's attach road on a machine that ignores the variable).
  test.skip(process.env.OW_SUITE_NO_HKLM === '1', 'OW_SUITE_NO_HKLM=1: HKLM cannot be written on this machine');
  // the shipped exe starts visible (it reads no variable)
  test.skip(!VISIBLE, NEEDS_VISIBLE);
  // the guard before anything is written (gate 1, A-M1): off the runner it exits here, and nothing is left behind
  runnerOnly();
  const exe = shippedExe();
  const key = 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments';
  const set = spawnSync('powershell', ['-NoProfile', '-Command', `New-Item -Path '${key}' -Force | Out-Null; New-ItemProperty -Path '${key}' -Name '${basename(exe)}' -Value '--remote-debugging-port=9334' -PropertyType String -Force | Out-Null; 'ok'`], { encoding: 'utf8' });
  expect(set.stdout, set.stderr).toContain('ok');
  const grant = freshDir('shipped-grant');
  const proc = spawn(exe, [], { env: { ...process.env, OW_DESKTOP_TEST_GRANT: grant }, stdio: 'ignore' });
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) { await sleep(500); try { up = (await fetch('http://127.0.0.1:9334/json/version')).ok; } catch { up = false; } }
    expect(up, 'the attach port the machine opened').toBe(true);
    const browser = await chromium.connectOverCDP('http://127.0.0.1:9334');
    const page = browser.contexts().flatMap(c => c.pages()).find(p => p.url().startsWith('http://tauri.localhost'))!;
    await page.waitForSelector('.atlas-shell', { timeout: 30000 });
    const r = await page.evaluate(async () => ({
      door: typeof (window as any).__atlasTestApi,
      workers: (await navigator.serviceWorker?.getRegistrations?.() ?? []).length,
      testApi: typeof (window as any).__owShell?.test,
      manifest: document.querySelectorAll('link[rel="manifest"]').length,
    }));
    expect(r).toEqual({ door: 'undefined', workers: 0, testApi: 'undefined', manifest: 0 });
    // the folder picker opens the native dialog: the test grant is not known
    void page.evaluate(() => (window as any).showDirectoryPicker().catch(() => null));
    let dialog = '';
    for (let i = 0; i < 20 && !dialog; i++) {
      await sleep(500);
      dialog = spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName UIAutomationClient; $ae=[System.Windows.Automation.AutomationElement]; $c = New-Object System.Windows.Automation.PropertyCondition($ae::ProcessIdProperty, ${proc.pid}); foreach ($w in $ae::RootElement.FindAll('Children', $c)) { foreach ($d in $w.FindAll('Descendants', (New-Object System.Windows.Automation.PropertyCondition($ae::ClassNameProperty, '#32770')))) { $d.Current.Name } }`], { encoding: 'utf8' }).stdout.trim();
    }
    expect(dialog, 'the native folder dialog').not.toBe('');
    spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('{ESC}')`]);
    await browser.close();
  } finally {
    spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F']);
    spawnSync('powershell', ['-NoProfile', '-Command', `Remove-ItemProperty -Path '${key}' -Name '${basename(exe)}' -ErrorAction SilentlyContinue`]);
  }
  expect(readdirSync(grant)).toEqual([]);
});
