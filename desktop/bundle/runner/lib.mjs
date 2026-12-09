// The install rows' own helpers (the bundle job, §6). GitHub's hosted runner only: every file here
// takes the guard (scripts/runner-guard.cjs) before anything else, and the runner holds no person's
// install, so the real install folder, data folder and settings paths of the user the rows run as
// are the test's own. Nothing here is run on a person's computer.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { runnerOnly, installFolder } from '../../scripts/runner-guard.cjs';
import { removeFolder } from '../../service/test/lib/links.mjs';
import { DESKTOP, OUT, SERVICE, SERVICE_FILES, sleep, waitFor, alive, read, json, versions, versionOf, currentMeta, UPDATED, NOT_OURS } from '../lib.mjs';

runnerOnly();

export { DESKTOP, OUT, SERVICE, SERVICE_FILES, sleep, waitFor, alive, read, json, versions, versionOf, currentMeta, UPDATED, NOT_OURS };
export const NAME = 'onlyworlds-local';
export const PAIR = join(OUT, 'update-pair');
export const N = process.env.OW_PAIR_N || '1.125.51';
export const N1 = process.env.OW_PAIR_N1 || '1.125.52';
export const LOCAL = process.env.LOCALAPPDATA;
export const HOME = process.env.USERPROFILE;
export const ROAMING = process.env.APPDATA;
/** The per-user install folder the template picks, and the service's real data folder (the runner's own). */
export const INSTALL = installFolder();
export const DATA = join(LOCAL, 'OnlyWorlds', 'service');
export const EXE = join(INSTALL, 'onlyworlds-service.exe');
/** The environment every install row gives what it starts: no tray icon on the runner, nothing else switched. */
export const ENV = { ...process.env, OW_SERVICE_NO_TRAY: '1' };

export const pairInstaller = (v) => join(PAIR, `OnlyWorlds_${v}_x64-setup.exe`);
export const shippedInstaller = () => {
  const dir = join(OUT, 'installer');
  const f = readdirSync(dir).find((n) => n.endsWith('-setup.exe'));
  return join(dir, f);
};

/** Runs an installer or an uninstaller and waits for it: its exit code. */
export function runInstaller(file, args = ['/S'], env = ENV) {
  const r = spawnSync(file, args, { env, encoding: 'utf8', timeout: 600000, windowsHide: true });
  return r.status;
}
/** The installed uninstaller, run in place (`_?=` last) so its end is waited for. */
export function uninstall(args = ['/S'], dir = INSTALL, env = ENV) {
  return runInstaller(join(dir, 'uninstall.exe'), [...args, `_?=${dir}`], env);
}
/** After an uninstall run in place: the uninstaller itself, which `_?=` leaves, goes too. */
export function tidyAfterInPlace(dir = INSTALL) {
  rmSync(join(dir, 'uninstall.exe'), { force: true });
}

/** A verb of the installed service. */
export function verb(args, { exe = EXE, env = ENV, timeout = 150000 } = {}) {
  const r = spawnSync(exe, args, { env, encoding: 'utf8', timeout, windowsHide: true });
  const lines = (r.stdout || '').trim().split(/\r?\n/).filter(Boolean);
  let j = null;
  try { j = JSON.parse(lines[lines.length - 1]); } catch { /* not JSON */ }
  return { code: r.status, json: j, stdout: r.stdout };
}
export const state = (opts) => verb(['status'], opts).json?.state;
/** The running service's pid, from its log's last start line (the test build writes one). */
export function servicePid(data = DATA) {
  const log = join(data, 'service.log');
  if (!existsSync(log)) return null;
  const all = [...read(log).matchAll(/ start pid (\d+) /g)];
  return all.length ? Number(all[all.length - 1][1]) : null;
}
export async function launchAndWait(opts = {}) {
  verb(['launch'], opts);
  await waitFor(() => ['on', 'stopped'].includes(state(opts)), 30000, 'the service');
}
export async function quitAndWait(opts = {}) {
  verb(['quit'], opts);
  await waitFor(() => state(opts) === 'not_running', 15000, 'the service to quit');
}

/** A stand-in bridge from the installed file, attached under `name`. */
export async function bridge(name, { exe = EXE, env = ENV } = {}) {
  const p = spawn(exe, ['mcp'], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const waiting = new Map();
  let buf = '';
  p.stdout.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0;) {
      const l = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try { const m = JSON.parse(l); waiting.get(m.id)?.(m); waiting.delete(m.id); } catch { /* not JSON */ }
    }
  });
  let id = 0;
  const request = (method, params = {}, ms = 60000) => new Promise((res, rej) => {
    const my = ++id;
    const t = setTimeout(() => rej(new Error(`no answer to ${method}`)), ms);
    waiting.set(my, (m) => { clearTimeout(t); res(m); });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: my, method, params }) + '\n');
  });
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1.0' } });
  // a tool call attaches it under its name
  await request('tools/call', { name: 'list_worlds', arguments: {} });
  return { pid: p.pid, proc: p, request, close: () => p.stdin.end(), exited: new Promise((r) => p.on('exit', r)) };
}

/** The bytes of each service file in `dir` equal those in `want`. */
export function sameFiles(dir, want) {
  return SERVICE_FILES.every((f) => existsSync(join(dir, f)) && readFileSync(join(dir, f)).equals(readFileSync(join(want, f))));
}

// ---- the AI apps' stand-ins, at their real paths under this user's home (§6) ------------------

const CLAUDE_CODE_FILE = '.claude' + '.json';
export const CODEX = join(HOME, '.codex', 'config.toml');
export const DESKTOP_ROAMING = join(ROAMING, 'Claude', 'claude_desktop_config.json');
export const DESKTOP_PKG = join(LOCAL, 'Packages', 'Claude_owtest', 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json');
export const CLAUDE_CODE = join(HOME, CLAUDE_CODE_FILE);
export const STANDIN_DIR = join(LOCAL, 'ow-standin-bin');
export const CLAUDE_ARGS = join(LOCAL, 'ow-standin-claude-args.txt');

/** Before any plant: no real `claude`, `codex` or Claude Desktop on this machine. */
export function noRealApps() {
  for (const c of ['claude', 'codex']) {
    const r = spawnSync('where', [c], { encoding: 'utf8' });
    if (r.status === 0 && !r.stdout.includes(STANDIN_DIR)) throw new Error(`a real ${c} is on this machine: ${r.stdout.trim()}`);
  }
  for (const p of [join(ROAMING, 'Claude'), join(LOCAL, 'AnthropicClaude')]) if (existsSync(p) && !existsSync(join(p, '.ow-standin'))) throw new Error(`Claude Desktop is on this machine: ${p}`);
  if (existsSync(join(LOCAL, 'Packages'))) for (const n of readdirSync(join(LOCAL, 'Packages'))) if (n.startsWith('Claude_') && n !== 'Claude_owtest') throw new Error(`Claude Desktop (a package) is on this machine: ${n}`);
}

function put(p, text) { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, text); }

/** The stand-in `claude`: writes its arguments to a file, exits `exit` (`hang`: never exits by itself). */
export function setClaude(exit = 0) {
  mkdirSync(STANDIN_DIR, { recursive: true });
  const tail = exit === 'hang' ? 'ping -n 100000 127.0.0.1 >nul\r\n' : `exit /b ${exit}\r\n`;
  writeFileSync(join(STANDIN_DIR, 'claude.cmd'), `@echo off\r\necho %*>> "${CLAUDE_ARGS}"\r\n${tail}`);
  // on this user's sign-in Path (HKCU\Environment): `connect` reads the sign-in environment, never the step's
  const ps = `$p=[Environment]::GetEnvironmentVariable('Path','User'); if (-not $p) { $p='' }; if (-not ($p -split ';' -contains '${STANDIN_DIR}')) { [Environment]::SetEnvironmentVariable('Path', ($p.TrimEnd(';') + ';${STANDIN_DIR}').TrimStart(';'), 'User') }`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps]);
}

/** Every stand-in AI app holding `onlyworlds-local` (naming `exe`) and two other servers; `apps` picks which. */
export function plantStandIns({ exe = EXE, apps = ['claude-code', 'codex', 'claude-desktop'], desktopFiles = ['roaming'], claudeExit = 0 } = {}) {
  noRealApps();
  const servers = (withOurs) => ({ ...(withOurs ? { [NAME]: { command: exe, args: ['mcp'] } } : {}), 'other-one': { command: 'a.exe' }, 'other-two': { command: 'b.exe', args: [] } });
  put(CODEX, `[mcp_servers.other-one]\ncommand = "a.exe"\n\n${apps.includes('codex') ? `[mcp_servers.${NAME}]\ncommand = '${exe}'\nargs = ["mcp"]\n\n` : ''}[mcp_servers.other-two]\ncommand = "b.exe"\n`);
  mkdirSync(join(ROAMING, 'Claude'), { recursive: true });
  writeFileSync(join(ROAMING, 'Claude', '.ow-standin'), '');
  for (const [f, path] of [['roaming', DESKTOP_ROAMING], ['pkg', DESKTOP_PKG]]) {
    if (!desktopFiles.includes(f) && f === 'pkg') { removeFolder(join(LOCAL, 'Packages', 'Claude_owtest')); continue; }
    put(path, JSON.stringify({ mcpServers: servers(apps.includes('claude-desktop') && desktopFiles.includes(f)) }, null, 2) + '\n');
  }
  put(CLAUDE_CODE, JSON.stringify({ mcpServers: apps.includes('claude-code') ? { [NAME]: { command: exe, args: ['mcp'] } } : {} }));
  rmSync(CLAUDE_ARGS, { force: true });
  setClaude(claudeExit);
}
export const holds = (p) => existsSync(p) && read(p).includes(NAME);
/** Codex's and Claude Desktop's files hold `onlyworlds-local` naming `exe`, and still the two others. */
export function connectedAt(exe = EXE) {
  const codex = read(CODEX);
  const desk = JSON.parse(read(DESKTOP_ROAMING));
  return codex.includes(NAME) && codex.includes(exe) && desk.mcpServers?.[NAME]?.command === exe && codex.includes('other-one') && desk.mcpServers['other-two'];
}

/** The stand-in `claude` folder off this user's sign-in Path again, and the folder gone (gate 1, A-S4). */
export function takeStandInOffPath() {
  const ps = `$p=[Environment]::GetEnvironmentVariable('Path','User'); if ($p) { $n = (($p -split ';') | Where-Object { $_ -and $_ -ne '${STANDIN_DIR}' }) -join ';'; [Environment]::SetEnvironmentVariable('Path', $n, 'User') }`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps]);
  removeFolder(STANDIN_DIR);
}

/**
 * Each process whose image is under the install folder: [{ pid, path }]. Its edges (code gate 5, note
 * 4, left as ruled): a process started by its 8.3 path (...\ONLYWO~1\...) is not listed, since
 * ExecutablePath keeps the short spelling (nothing in the rows starts one so); the path is read from
 * PowerShell's output in the OEM code page as UTF-8, so a non-ASCII name prints wrong (the pid is
 * right); a query that fails lists nothing.
 */
export function runningFromInstall() {
  const ps = `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('${INSTALL.replace(/'/g, "''")}\\', [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { "$($_.ProcessId) $($_.ExecutablePath)" }`;
  return spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' }).stdout
    .split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => ({ pid: Number(l.split(' ')[0]), path: l.slice(l.indexOf(' ') + 1) }));
}

/**
 * A row's own end (R14, the runner's ninth run): waits until nothing runs from the install folder, so
 * what a case started has ended before the next case's clean(); throws naming each still running.
 */
export async function nothingLeftRunning(ms = 30000) {
  let left = [];
  try {
    await waitFor(() => (left = runningFromInstall()).length === 0, ms, 'nothing running from the install folder', 1000);
  } catch {
    throw new Error(`still running from the install folder after ${ms} ms: ${left.map((p) => `${p.path} (pid ${p.pid})`).join(', ')}`);
  }
}

/** Waits for a child's `exited` promise (R14); throws naming it when it has not ended within `ms`. */
export async function exitedWithin(exited, pid, what, ms = 30000) {
  let timer;
  const late = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`${what} (pid ${pid}) had not exited ${ms} ms after its close`)), ms); });
  try { await Promise.race([exited, late]); } finally { clearTimeout(timer); }
}

/** Removes everything a row made: the install, the data folder, the stand-ins. No real AI app first (gate 1, A-S3). */
/**
 * Stops what a case left running from the install folder (its image under INSTALL), waits until each
 * is gone, and names each in the log: a bridge started from a file an update renamed aside holds that
 * file, and the folder's removal then meets EPERM (the runner's eighth run, B8 Later's hook). A row
 * that should leave nothing running reads this line as its own fault.
 */
async function stopLeftInInstall() {
  const left = runningFromInstall();
  for (const p of left) {
    console.log(`# clean: stopped ${p.path} (pid ${p.pid}), left running from the install folder`);
    try { process.kill(p.pid); } catch { /* gone */ }
  }
  if (left.length) await waitFor(() => left.every((p) => !alive(p.pid)), 15000, 'what was left running to stop');
  return left;
}

export async function clean() {
  noRealApps();
  if (existsSync(EXE)) { try { await quitAndWait(); } catch { /* not running */ } }
  const stopped = existsSync(INSTALL) ? await stopLeftInInstall() : [];
  if (existsSync(join(INSTALL, 'uninstall.exe'))) { uninstall(['/S']); tidyAfterInPlace(); }
  for (const p of [INSTALL, join(LOCAL, 'OnlyWorlds'), join(HOME, '.codex'), join(ROAMING, 'Claude'), join(LOCAL, 'Packages', 'Claude_owtest'), CLAUDE_CODE, CLAUDE_ARGS]) removeFolder(p);
  takeStandInOffPath();
  // the removal is finished first, so the next case starts clean; then the hook fails (code gate 5,
  // note 5): since R14 every row waits for what it started, so a process left is a row's fault, red
  if (stopped.length) throw new Error(`clean() stopped what a case left running from the install folder: ${stopped.map((p) => `${p.path} (pid ${p.pid})`).join(', ')}`);
}

/** A static feed on 127.0.0.1 offering `installer` (the port's update.spec.ts, as a module). */
export async function feed(installer, signature, version = N1) {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.url);
    const port = server.address().port;
    if (req.url.startsWith('/latest.json')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ version, notes: 'trial', pub_date: new Date().toISOString(), platforms: { 'windows-x86_64': { signature, url: `http://127.0.0.1:${port}/setup.exe` } } }));
    } else if (req.url.startsWith('/setup.exe')) {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(installer);
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, close: () => server.close() };
}

export { spawn, spawnSync, existsSync, readFileSync, readdirSync, writeFileSync, rmSync, mkdirSync, cpSync, join, removeFolder };

/** WM_CLOSE to each of the app's own windows, hidden ones included: the title bar's X (as suite/lib/windows.ts). */
export function postClose(pid) {
  const ps = `Add-Type -TypeDefinition @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class OwClose {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static int Close(uint want) { int n = 0; EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); if (p == want) {
    var t = new StringBuilder(512); GetWindowText(h, t, 512); var c = new StringBuilder(256); GetClassName(h, c, 256); var cls = c.ToString();
    if (t.Length > 0 && !cls.StartsWith("Tao Thread Event Target") && (cls.StartsWith("Window Class") || cls.ToLower().Contains("tauri") || cls.StartsWith("Tao"))) { PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); n++; } } return true; }, IntPtr.Zero); return n; }
}
"@
[OwClose]::Close(${pid})`;
  return Number(spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' }).stdout.trim() || 0);
}
