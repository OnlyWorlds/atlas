/**
 * P7 and §9.7 on the update pair (N and N+1 of the test build, signed with a
 * throwaway key made inside the run). A static feed on 127.0.0.1 offers N+1:
 * - the twin (untampered) installs: N+1 starts by Tauri's own relaunch, the
 *   world list is the same after;
 * - a file changed alone, a file signed with another key, and a file and its
 *   feed entry changed together are each refused, and N keeps running;
 * - an update with an edit pending on a held file waits for the close gate.
 * The request at the feed is read too: no install id, nothing naming the
 * machine or the person.
 */
import { test, expect } from 'playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostname, tmpdir, userInfo } from 'node:os';
import { freshDir, pidsOf, sleep } from '../lib/app';
import { postClose } from '../lib/windows';
import { dialogsOf, pressDialog, win32Buttons } from '../lib/native-dialog';
import { holdFile } from '../../scripts/hold-file.mjs';
import { createElement, freshAtlas, makeFolderWorld } from '../lib/world';
import { DESKTOP } from '../lib/launch-md';
import { runnerOnly } from '../../scripts/runner-guard.cjs';
import { removeFolder } from '../../service/test/lib/links.mjs';

// the bundle job (§6, §8.6): this file installs and uninstalls; it goes on only where the guard passes
runnerOnly();

test.describe.configure({ mode: 'serial' });
test.setTimeout(600_000);
const PAIR = join(DESKTOP, 'out', 'update-pair');
const N = process.env.OW_PAIR_N || '1.125.51';
const N1 = process.env.OW_PAIR_N1 || '1.125.52';
// round B, P18: the installer's own folder (never %LOCALAPPDATA%\OnlyWorlds, which other OnlyWorlds tools use)
const INSTALL_DIR = join(process.env.LOCALAPPDATA!, 'Programs', 'OnlyWorlds');
const INSTALLED = join(INSTALL_DIR, 'OnlyWorlds-test.exe');
/** Every start hidden (the owner's ruling), and round A's checks answer the offer with Restart (P19). */
const QUIET: Record<string, string> = { OW_DESKTOP_HIDDEN: '1', OW_DESKTOP_UPDATE_PRESS: 'restart' };

function installN(): void {
  const r = spawnSync(join(PAIR, `OnlyWorlds_${N}_x64-setup.exe`), ['/S'], { encoding: 'utf8' });
  expect(r.status, 'N installed silently, per user').toBe(0);
  expect(existsSync(INSTALLED), INSTALLED).toBe(true);
}

interface Feed { url: string; seen: IncomingHttpHeaders[]; close(): void }
async function feed(installer: Buffer, signature: string): Promise<Feed> {
  const seen: IncomingHttpHeaders[] = [];
  const server = createServer((req, res) => {
    seen.push(req.headers);
    if (req.url?.startsWith('/latest.json')) {
      const port = (server.address() as any).port;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ version: N1, notes: 'trial', pub_date: new Date().toISOString(), platforms: { 'windows-x86_64': { signature, url: `http://127.0.0.1:${port}/setup.exe` } } }));
    } else if (req.url?.startsWith('/setup.exe')) {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(installer);
    } else { res.writeHead(404); res.end(); }
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  return { url: `http://127.0.0.1:${(server.address() as any).port}`, seen, close: () => server.close() };
}

let relaunchMs: number | null = null;
async function runOnce(f: Feed, dataDir: string, ms = 60000): Promise<string> {
  const vfile = join(dataDir, 'version.txt');
  const p = spawn(INSTALLED, [], { env: { ...process.env, ...QUIET, OW_DESKTOP_DATA_DIR: dataDir, OW_DESKTOP_UPDATE_FEED: f.url, OW_DESKTOP_VERSION_FILE: vfile, OW_DESKTOP_TEST_GRANT: freshDir('pair-grant') }, stdio: 'ignore' });
  const until = Date.now() + ms;
  let last = '';
  let installingAt = 0;
  relaunchMs = null;
  while (Date.now() < until) {
    await sleep(500);
    last = existsSync(vfile) ? readFileSync(vfile, 'utf8').trim() : '';
    if (!installingAt && existsSync(join(dataDir, 'update.log')) && readFileSync(join(dataDir, 'update.log'), 'utf8').includes('installing')) installingAt = Date.now();
    if (last === `version ${N1}`) { if (installingAt) relaunchMs = Date.now() - installingAt; break; }
    const log = existsSync(join(dataDir, 'update.log')) ? readFileSync(join(dataDir, 'update.log'), 'utf8') : '';
    if (/refused|no newer/.test(log) && Date.now() > until - ms + 15000) break;
  }
  for (const id of running()) spawnSync('taskkill', ['/PID', String(id), '/T', '/F']);
  void p;
  await sleep(1500);
  return last;
}

/** Start the installed app with its debugging port, run one expression in its page (bare CDP), close it. */
async function inPage(dataDir: string, expression: string, extra: Record<string, string> = {}): Promise<unknown> {
  const p = spawn(INSTALLED, [], { env: { ...process.env, ...QUIET, ...extra, OW_DESKTOP_DATA_DIR: dataDir, OW_DESKTOP_DEBUG_PORT: '9333', OW_DESKTOP_TEST_GRANT: freshDir('pair-grant') }, stdio: 'ignore' });
  let target: any;
  for (let i = 0; i < 80 && !target; i++) {
    await sleep(500);
    try { target = ((await (await fetch('http://127.0.0.1:9333/json/list')).json()) as any[]).find(t => t.type === 'page' && t.url.startsWith('http://tauri.localhost')); } catch { /* not yet */ }
  }
  await sleep(2500);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  const value = await new Promise(res => { ws.addEventListener('message', ev => { const m = JSON.parse(String(ev.data)); if (m.id === 1) res(m.result?.result?.value); }); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true } })); });
  ws.close();
  postClose(p.pid!);
  await new Promise(r => p.on('exit', r));
  for (let i = 0; i < 40; i++) { try { await fetch('http://127.0.0.1:9333/json/version'); await sleep(250); } catch { break; } }
  return value;
}

const sig = (v: string) => readFileSync(join(PAIR, `OnlyWorlds_${v}_x64-setup.exe.sig`), 'utf8');
const bin = (v: string) => readFileSync(join(PAIR, `OnlyWorlds_${v}_x64-setup.exe`));

test('each tampered case is refused and N keeps running', async () => {
  expect(existsSync(PAIR), 'npm run build:update-pair').toBe(true);
  const cases: Record<string, { installer: Buffer; signature: string }> = {};
  const changed = Buffer.from(bin(N1)); changed[changed.length - 10] ^= 0xff;
  cases['a file changed alone'] = { installer: changed, signature: sig(N1) };
  const other = process.env.OW_PAIR_OTHER_SIG_DIR;
  expect(other, 'OW_PAIR_OTHER_SIG_DIR: N+1 signed with another throwaway key').toBeTruthy();
  cases['a file made with another key'] = { installer: bin(N1), signature: readFileSync(join(other!, `OnlyWorlds_${N1}_x64-setup.exe.sig`), 'utf8') };
  cases['a file and its feed entry changed together'] = { installer: changed, signature: readFileSync(join(other!, 'changed.sig'), 'utf8') };
  for (const [label, c] of Object.entries(cases)) {
    installN();
    const f = await feed(c.installer, c.signature);
    const data = freshDir('pair-data');
    const v = await runOnce(f, data, 45000);
    f.close();
    const log = existsSync(join(data, 'update.log')) ? readFileSync(join(data, 'update.log'), 'utf8') : '';
    console.log(`${label}: ${v}; ${log.trim().split(/\r?\n/).pop()}`);
    expect(v, label).toBe(`version ${N}`);
    expect(log, label).toMatch(/refused/);
  }
});

test('the twin installs: N+1 starts by Tauri\'s relaunch, the request names no one, the data folder is kept', async () => {
  installN();
  const f = await feed(bin(N1), sig(N1));
  const data = freshDir('pair-data');
  // the world list lives in the web view's storage under the app's origin, in the data folder: a mark in it from N
  expect(await inPage(data, `localStorage.setItem('ow-pair-mark', 'kept by ${N}'); localStorage.getItem('ow-pair-mark')`)).toBe(`kept by ${N}`);
  const v = await runOnce(f, data, 300000);
  f.close();
  console.log(`relaunch after the install: ${relaunchMs} ms`);
  expect(v).toBe(`version ${N1}`);
  // N+1: the same origin, the same data folder, the same list
  expect(await inPage(data, `[location.origin, localStorage.getItem('ow-pair-mark')].join(' | ')`, { OW_DESKTOP_SWEEP_AFTER_MS: '1000' })).toBe(`http://tauri.localhost | kept by ${N}`);
  // the updater's download (%TEMP%\<app>-<N+1>-updater-<6>\) is removed by N+1's next start
  const updateLog = readFileSync(join(data, 'update.log'), 'utf8');
  expect(updateLog, 'N+1 removed the updater\'s download').toMatch(new RegExp(`removed \\S+-${N1.replace(/\./g, '\\.')}-updater-[A-Za-z0-9]{6} `));
  // the app reads TMP first, Node TEMP first: both are listed
  const temps = [...new Set([process.env.TMP, process.env.TEMP, tmpdir()].filter((d): d is string => !!d && existsSync(d)))];
  expect(temps.flatMap(d => readdirSync(d).filter(n => n.includes(`-${N1}-updater-`))), `no updater folder of N+1 left in ${temps.join(', ')}`).toEqual([]);
  const ua = f.seen.map(h => JSON.stringify(h)).join('\n');
  console.log('requests at the feed:\n' + ua);
  expect(ua.includes(hostname())).toBe(false);
  expect(ua.toLowerCase().includes(userInfo().username.toLowerCase())).toBe(false);
  expect(existsSync(join(data, 'EBWebView'))).toBe(true);
});

// ---- the update lock: the program held by another process when the update's installer writes it ----

/** The update's installer, by its path (%TEMP%\<app>-<N+1>-updater-<6>\...): its pids. */
const installerPids = (): number[] => spawnSync('powershell', ['-NoProfile', '-Command',
  `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath -like '*-${N1}-updater-*' } | ForEach-Object { $_.ProcessId }`],
{ encoding: 'utf8' }).stdout.split(/\s+/).filter(Boolean).map(Number);

interface Question { pid: number; afterGoneMs: number; texts: string[]; buttons: string[] }
interface HeldUpdate { version: string; questions: Question[]; held: string; pidGone?: string; letGo?: string; backMs: number | null }

/**
 * N updates to N+1 by Restart while the installed program is held by another process (the plant,
 * scripts/hold-file.mjs) from before the press until `holdS` seconds after N's process has ended. By
 * default the program is mapped as data with no handle: the one holder measured (b12) that the
 * installer's app check, the Restart Manager, does not list, so does not shut down, and that still
 * refuses File's write. Every question of the installer's is read by the suite's dialog reader; once
 * the holder has let go, Retry is pressed so the run ends.
 */
async function updateWhileHeld(holdS: number, how = 'map'): Promise<HeldUpdate> {
  installN();
  const f = await feed(bin(N1), sig(N1));
  const data = freshDir('pair-data');
  const vfile = join(data, 'version.txt');
  const p = spawn(INSTALLED, [], { env: { ...process.env, ...QUIET, OW_DESKTOP_DATA_DIR: data, OW_DESKTOP_UPDATE_FEED: f.url, OW_DESKTOP_VERSION_FILE: vfile, OW_DESKTOP_TEST_GRANT: freshDir('pair-grant') }, stdio: 'ignore' });
  const hold = holdFile(INSTALLED, holdS, { afterPid: p.pid, how });
  const questions: Question[] = [];
  let version = '';
  let backMs: number | null = null;
  try {
    const held = await hold.held;
    expect(logOf(data), 'the hold in place before the update installs').not.toMatch(/installing/);
    const until = Date.now() + 300_000;
    while (Date.now() < until) {
      await sleep(500);
      version = existsSync(vfile) ? readFileSync(vfile, 'utf8').trim() : '';
      if (version === `version ${N1}`) break;
      for (const pid of installerPids()) {
        const asking = () => dialogsOf(pid, true).find(d => d.texts.join(' ').includes('Error opening file for writing'));
        const q = asking();
        if (!q) continue;
        const gone = hold.times.pidGone ? Date.parse(hold.times.pidGone) : NaN;
        // a message box's buttons may be missing from UI Automation's tree: then read by Win32
        const buttons = q.buttons.length ? q.buttons : win32Buttons(pid);
        questions.push({ pid, afterGoneMs: Date.now() - gone, texts: q.texts, buttons });
        console.log(`the installer's question (${Date.now() - gone} ms after N ended): ${q.texts.join(' ')} [${buttons.join(', ')}]`);
        // Retry only once the holder has let go, as a person would once the file is free
        await hold.letGo;
        expect(pressDialog(pid, 'Retry'), 'Retry pressed').toBe(true);
        for (let i = 0; i < 20 && asking(); i++) await sleep(500);
      }
    }
    if (hold.times.pidGone && version === `version ${N1}`) backMs = Date.now() - Date.parse(hold.times.pidGone);
    console.log(`held ${held}, N ended ${hold.times.pidGone}, let go ${hold.times.letGo ?? '(not yet)'}; ${version || 'no version'}${backMs !== null ? `, back ${backMs} ms after N ended` : ''}`);
    return { version, questions, held, pidGone: hold.times.pidGone, letGo: hold.times.letGo, backMs };
  } finally {
    f.close();
    await hold.stop();
    // the update's installer too, by its own pid, if it is still there (a hung one never outlives the row)
    for (const id of installerPids()) spawnSync('taskkill', ['/PID', String(id), '/T', '/F']);
    for (const id of running()) spawnSync('taskkill', ['/PID', String(id), '/T', '/F']);
    await sleep(1500);
  }
}

// The pair's updater installs quiet (/S). Read on the runner with the program mapped as data and no
// set-aside in the installer, the quiet installer asked nothing, and N+1 came back only after the
// holder let go (runs 49048683435 and 49053049235). With the program set aside before its write, N+1
// comes back while the mapping still holds the old one.
test('the update lock, quiet (the pair\'s updater): the program mapped as data 5 s past N\'s end: no question, N+1 back within 10 s of N\'s end', async () => {
  const r = await updateWhileHeld(5);
  expect(r.version).toBe(`version ${N1}`);
  expect(r.questions, 'no question of the installer\'s').toEqual([]);
  // the quiet installer asks nothing either way: the time tells. Set aside: back 5.0 to 6.3 s after N's
  // end on the runner; written in place under the mapping (before): 14.8 s and 16.6 s
  expect(r.backMs, 'N+1 back without waiting for the holder').toBeLessThan(10_000);
});

test('the update lock, quiet (the pair\'s updater): the program mapped as data 35 s past N\'s end: no question, N+1 back before the holder lets go', async () => {
  const r = await updateWhileHeld(35);
  expect(r.version).toBe(`version ${N1}`);
  expect(r.questions, 'no question of the installer\'s').toEqual([]);
  expect(r.backMs, 'N+1 back while the mapping still held the old program').toBeLessThan(34_000);
});

interface PassiveRun { code: number | null; questions: Question[]; owOldAtExit: boolean; heldAtExit: boolean; ms: number }

/**
 * The pair's updater installs quiet (/S); a person's runs passive (/P /UPDATE, the progress window),
 * where a refused write asks. So N+1's installer is started here as the passive updater starts it, on
 * N installed and closed, with the program held in `ways` (scripts/hold-file.mjs) for `holdS` seconds
 * from before its start; its questions read and, once the holders let go, answered Retry.
 */
async function passiveWhileHeld(ways: string[], holdS: number): Promise<PassiveRun> {
  installN();
  const holds = ways.map(how => holdFile(INSTALLED, holdS, { how }));
  const questions: Question[] = [];
  let code: number | null = null;
  let instPid = 0;
  let owOldAtExit = false;
  let heldAtExit = false;
  let t0 = Date.now();
  try {
    for (const h of holds) await h.held;
    // the installer's own time, from its start (the holders' start is not counted)
    t0 = Date.now();
    const inst = spawn(join(PAIR, `OnlyWorlds_${N1}_x64-setup.exe`), ['/P', '/UPDATE'], { stdio: 'ignore' });
    instPid = inst.pid!;
    const exited = new Promise<number | null>(r => inst.on('exit', c => r(c)));
    let done = false;
    void exited.then(() => { done = true; owOldAtExit = existsSync(INSTALLED + '.ow-old'); heldAtExit = holds.every(h => !h.times.letGo); });
    const until = Date.now() + 180_000;
    while (!done && Date.now() < until) {
      await sleep(500);
      const asking = () => dialogsOf(instPid, true).find(d => d.texts.join(' ').includes('Error opening file for writing'));
      const q = asking();
      if (!q) continue;
      const buttons = q.buttons.length ? q.buttons : win32Buttons(instPid);
      questions.push({ pid: instPid, afterGoneMs: Date.now() - t0, texts: q.texts, buttons });
      console.log(`the passive installer's question (${Date.now() - t0} ms after its start): ${q.texts.join(' ')} [${buttons.join(', ')}]`);
      for (const h of holds) await h.letGo;
      expect(pressDialog(instPid, 'Retry'), 'Retry pressed').toBe(true);
      for (let i = 0; i < 20 && asking(); i++) await sleep(500);
    }
    code = await Promise.race([exited, sleep(1000).then(() => null)]);
    console.log(`the passive installer (${ways.join(' + ')}, ${holdS} s): exit ${code}, ${Date.now() - t0} ms after its start; ${holds.map(h => `held ${h.times.held}, let go ${h.times.letGo ?? '(not yet)'}`).join('; ')}; asked ${questions.length} time(s); .ow-old at its exit: ${owOldAtExit ? 'there' : 'absent'}`);
  } finally {
    for (const h of holds) await h.stop();
    // an installer still asking at the time limit is ended by the pid this check started
    if (instPid && code === null) spawnSync('taskkill', ['/PID', String(instPid), '/T', '/F']);
    for (const id of running()) spawnSync('taskkill', ['/PID', String(id), '/T', '/F']);
  }
  return { code, questions, owOldAtExit, heldAtExit, ms: Date.now() - t0 };
}

/** N+1 started hidden with its start's sweep after 1 s; its update.log after 8 s, then it is closed. */
async function startSweeping(): Promise<string> {
  const data = freshDir('pair-data');
  const p = spawn(INSTALLED, [], { env: { ...process.env, OW_DESKTOP_HIDDEN: '1', OW_DESKTOP_DATA_DIR: data, OW_DESKTOP_SWEEP_AFTER_MS: '1000' }, stdio: 'ignore' });
  await sleep(8000);
  spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F']);
  await sleep(1500);
  return logOf(data);
}

test('the update lock, passive as a person\'s update runs: the program mapped as data for 30 s: set aside, written with no question; no .ow-old after N+1\'s start', async () => {
  const r = await passiveWhileHeld(['map'], 30);
  expect(r.code, 'the installer finished').toBe(0);
  expect(r.questions, 'no question of the installer\'s').toEqual([]);
  expect(r.heldAtExit, 'finished while the mapping still held the old program').toBe(true);
  expect(versionOfInstalled(), 'N+1 is installed').toBe(`version ${N1}`);
  const log = await startSweeping();
  console.log(`N+1's start: ${log.trim().split(/\r?\n/).filter(l => l.includes('ow-old')).join(' | ') || '(no .ow-old line)'}`);
  expect(existsSync(INSTALLED + '.ow-old'), 'no .ow-old after N+1\'s start').toBe(false);
});

test('the update lock: an .ow-old left beside the program is removed at the app\'s next start, and said in update.log', async () => {
  // the installed N+1 of the row before; a stand-in for the old program a holder kept through the install
  expect(existsSync(INSTALLED), 'N+1 installed by the row before').toBe(true);
  writeFileSync(INSTALLED + '.ow-old', 'the old program, kept by a holder through the install\n');
  const log = await startSweeping();
  expect(existsSync(INSTALLED + '.ow-old')).toBe(false);
  expect(log).toMatch(/removed OnlyWorlds-test\.exe\.ow-old \(the program an update set aside\)/);
});

test('the update lock, passive: the rename refused (the folder held) and the write refused (mapped as data), for 15 s: the installer\'s own question as before, and Retry finishes it', async () => {
  // the file still opens for writing (nothing holds a handle to it), so the installer writes in place
  // at once and File meets the mapping's refusal: the question as before, with its Retry (the 30 s
  // wait itself, for a handle that refuses both, is b12's: the app check shuts such a holder down)
  const r = await passiveWhileHeld(['dir-share-read', 'map'], 15);
  expect(r.questions.length, 'the installer\'s question').toBeGreaterThanOrEqual(1);
  expect(r.questions[0].texts.join(' ')).toMatch(/Error opening file for writing/);
  expect(r.questions[0].buttons).toEqual(expect.arrayContaining(['Abort', 'Retry', 'Ignore']));
  expect(r.questions[0].afterGoneMs, 'asked without the 30 s wait').toBeLessThan(15_000);
  expect(r.code, 'the installer finished').toBe(0);
  expect(versionOfInstalled(), 'N+1 is installed').toBe(`version ${N1}`);
});

test('the world list after an update, in the data folder the identifier names (no OW_DESKTOP_DATA_DIR)', async () => {
  installN();
  const def = join(process.env.LOCALAPPDATA!, 'com.onlyworlds.desktop');
  const f = await feed(bin(N1), sig(N1));
  const mark = `kept by ${N} at ${Date.now()}`;
  // N, in the default data folder: a mark in the web view's storage
  const run = async (expression: string) => {
    const p = spawn(INSTALLED, [], { env: { ...process.env, ...QUIET, OW_DESKTOP_DEBUG_PORT: '9333' }, stdio: 'ignore' });
    let target: any;
    for (let i = 0; i < 80 && !target; i++) { await sleep(500); try { target = ((await (await fetch('http://127.0.0.1:9333/json/list')).json()) as any[]).find(t => t.type === 'page' && t.url.startsWith('http://tauri.localhost')); } catch { /* */ } }
    await sleep(2500);
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise(r => ws.addEventListener('open', r));
    const v = await new Promise(res => { ws.addEventListener('message', ev => { const m = JSON.parse(String(ev.data)); if (m.id === 1) res(m.result?.result?.value); }); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression } })); });
    ws.close();
    postClose(p.pid!);
    await new Promise(r => p.on('exit', r));
    for (let i = 0; i < 40; i++) { try { await fetch('http://127.0.0.1:9333/json/version'); await sleep(250); } catch { break; } }
    return v;
  };
  expect(await run(`localStorage.setItem('ow-pair-mark', ${JSON.stringify(mark)}); localStorage.getItem('ow-pair-mark')`)).toBe(mark);
  // N updates (the feed only, so the relaunch carries the feed and the version file)
  const vfile = join(freshDir('pair-v'), 'version.txt');
  spawn(INSTALLED, [], { env: { ...process.env, ...QUIET, OW_DESKTOP_UPDATE_FEED: f.url, OW_DESKTOP_VERSION_FILE: vfile }, stdio: 'ignore' });
  for (let i = 0; i < 240; i++) { await sleep(500); if (existsSync(vfile) && readFileSync(vfile, 'utf8').trim() === `version ${N1}`) break; }
  f.close();
  expect(existsSync(vfile) ? readFileSync(vfile, 'utf8').trim() : '').toBe(`version ${N1}`);
  for (const id of running()) postClose(id);
  for (let i = 0; i < 40; i++) { await sleep(500); if (!running().length) break; }
  for (let i = 0; i < 40; i++) { try { await fetch('http://127.0.0.1:9333/json/version'); await sleep(250); } catch { break; } }
  // N+1: the same list
  expect(await run(`localStorage.getItem('ow-pair-mark')`)).toBe(mark);
  expect(existsSync(def)).toBe(true);
});

test('P7\'s bound: the relaunch after an update, measured OW_PAIR_RELAUNCHES times (ten for the report), the slowest said', async () => {
  const runs = Number(process.env.OW_PAIR_RELAUNCHES || 0);
  test.skip(runs === 0, 'OW_PAIR_RELAUNCHES not set');
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    installN();
    const f = await feed(bin(N1), sig(N1));
    const v = await runOnce(f, freshDir('pair-data'), 300000);
    f.close();
    expect(v, `run ${i + 1}`).toBe(`version ${N1}`);
    times.push(relaunchMs ?? -1);
    console.log(`relaunch ${i + 1}: ${relaunchMs} ms`);
  }
  console.log(`P7 relaunches (ms): ${times.join(', ')}; slowest ${Math.max(...times)}`);
});

// ---- round B: P18 (the install folder) and P19 (an update that asks) ----

/** Start the installed app hidden, with the debugging port, and reach its page with Playwright. */
async function startInstalled(env: Record<string, string>, exe = INSTALLED): Promise<{ pid: number; page: import('playwright/test').Page; browser: import('playwright/test').Browser; exited: Promise<number | null> }> {
  const { chromium } = await import('playwright/test');
  const p = spawn(exe, [], { env: { ...process.env, OW_DESKTOP_HIDDEN: '1', OW_DESKTOP_DEBUG_PORT: '9333', OW_DESKTOP_OPEN_LOG_ONLY: '1', ...env }, stdio: 'ignore' });
  const exited = new Promise<number | null>(r => p.on('exit', c => r(c)));
  for (let i = 0; i < 120; i++) { await sleep(250); try { if ((await fetch('http://127.0.0.1:9333/json/version')).ok) break; } catch { /* not yet */ } }
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9333', { timeout: 15000 });
  let page: import('playwright/test').Page | undefined;
  for (let i = 0; i < 80 && !page; i++) { page = browser.contexts().flatMap(c => c.pages()).find(x => x.url().startsWith('http://tauri.localhost')); if (!page) await sleep(250); }
  const goto = page!.goto.bind(page!);
  page!.goto = ((url: string, o?: any) => goto(new URL(url, 'http://tauri.localhost/').href, o)) as any;
  await page!.waitForFunction(() => Boolean((window as any).__atlasTestApi), null, { timeout: 30000 });
  return { pid: p.pid!, page: page!, browser, exited };
}
/** What runs from the exe this check installed: its own install, and the relaunch its installer made. Never a process found by name (the gate's NOTE-K). */
const running = (): number[] => pidsOf(INSTALLED);
const logOf = (d: string) => (existsSync(join(d, 'update.log')) ? readFileSync(join(d, 'update.log'), 'utf8') : '');
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\OnlyWorlds';
/**
 * The installer's own key beside other OnlyWorlds tools' (Tauri's manufacturer key, from the
 * identifier: Software\onlyworlds\<product>). Tauri's silent uninstall clears it only when the
 * person ticks "delete the app's data", so the check removes it after, and only when it was not
 * there before the check began.
 */
const PRODUCT_KEY = 'HKCU\\Software\\onlyworlds\\OnlyWorlds';
const keyThere = (k: string) => spawnSync('reg', ['query', k]).status === 0;
const PRODUCT_KEY_BEFORE = keyThere(PRODUCT_KEY);
/** The manufacturer key other OnlyWorlds tools share, and the names of the keys in it (names only; nothing inside them is read). */
const MANU_KEY = 'HKCU\\Software\\onlyworlds';
const subkeysOf = (k: string): string[] => (spawnSync('reg', ['query', k], { encoding: 'utf8' }).stdout ?? '')
  .split(/\r?\n/).map(l => l.trim()).filter(l => /^HKEY_CURRENT_USER\\/i.test(l) && /\\[^\\]+\\[^\\]+\\[^\\]+$/.test(l)).sort();
const MANU_KEY_BEFORE = keyThere(MANU_KEY);
const MANU_SUBKEYS_BEFORE = subkeysOf(MANU_KEY).filter(l => !/\\OnlyWorlds$/i.test(l));
/** The places a Tauri installer puts its shortcuts (the pair's installer makes none). */
const shortcutPlaces = (): string[] => {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', "[Environment]::GetFolderPath('Desktop'); [Environment]::GetFolderPath('Programs')"], { encoding: 'utf8' });
  return r.stdout.split(/\r?\n/).map(x => x.trim()).filter(Boolean).map(d => join(d, 'OnlyWorlds.lnk'));
};
/** The default data folder (the identifier's own), which the "world list after an update" case uses. */
const DEFAULT_DATA = join(process.env.LOCALAPPDATA!, 'com.onlyworlds.desktop');
const DEFAULT_DATA_BEFORE = existsSync(DEFAULT_DATA);
const SHORTCUTS_BEFORE = Object.fromEntries(shortcutPlaces().map(f => [f, existsSync(f)]));
const versionOfInstalled = (): string => {
  const vfile = join(freshDir('pair-v'), 'version.txt');
  const p = spawn(INSTALLED, [], { env: { ...process.env, OW_DESKTOP_HIDDEN: '1', OW_DESKTOP_VERSION_FILE: vfile, OW_DESKTOP_DATA_DIR: freshDir('pair-data') }, stdio: 'ignore' });
  spawnSync('powershell', ['-NoProfile', '-Command', 'Start-Sleep -Seconds 6']);
  spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F']);
  return existsSync(vfile) ? readFileSync(vfile, 'utf8').trim() : '';
};

test('P18: the installer installs into %LOCALAPPDATA%\\Programs\\OnlyWorlds; install and uninstall leave a folder beside them in %LOCALAPPDATA%\\OnlyWorlds byte for byte', async () => {
  const others = join(process.env.LOCALAPPDATA!, 'OnlyWorlds');
  const probe = join(others, 'round-b-probe');
  // the check's own folder, made only if no folder of that name is there, and the only thing it ever touches there
  expect(existsSync(probe), `${probe} is already there: the check makes nothing`).toBe(false);
  const othersBefore = existsSync(others);
  mkdirSync(probe, { recursive: true });
  const bytes = Buffer.from(`round B's probe, ${new Date().toISOString()}\n`, 'utf8');
  writeFileSync(join(probe, 'probe.txt'), bytes);
  try {
    installN();
    expect(existsSync(join(INSTALL_DIR, 'uninstall.exe'))).toBe(true);
    expect(existsSync(join(others, 'OnlyWorlds-test.exe')), 'nothing installed into the other tools\' folder').toBe(false);
    expect(existsSync(join(others, 'uninstall.exe'))).toBe(false);
    console.log('installed:', readdirSync(INSTALL_DIR).sort().join(', '));
    const entry = spawnSync('reg', ['query', UNINSTALL_KEY], { encoding: 'utf8' });
    console.log('the uninstall entry:\n' + entry.stdout.trim());
    expect(entry.status).toBe(0);
    // a file of the person's own in the install folder stays (the uninstaller removes what it put there)
    writeFileSync(join(INSTALL_DIR, 'a-person-left-this.txt'), 'kept\n');
    const un = spawnSync(join(INSTALL_DIR, 'uninstall.exe'), ['/S'], { encoding: 'utf8' });
    expect(un.status).toBe(0);
    // the uninstaller copies itself away and runs from there: wait for its work
    for (let i = 0; i < 60 && existsSync(INSTALLED); i++) await sleep(500);
    await sleep(2000);
    const left = existsSync(INSTALL_DIR) ? readdirSync(INSTALL_DIR) : [];
    console.log('left in the install folder after the uninstall:', left.join(', ') || '(the folder is gone)');
    expect(existsSync(INSTALLED)).toBe(false);
    expect(left).toEqual(['a-person-left-this.txt']);
    expect(spawnSync('reg', ['query', UNINSTALL_KEY]).status, 'its entry is gone').not.toBe(0);
    expect(Object.fromEntries(shortcutPlaces().map(f => [f, existsSync(f)])), 'no shortcut made or removed (the pair\'s installer makes none)').toEqual(SHORTCUTS_BEFORE);
    // the owner's ruling (Ask 2d): the uninstaller always removes its own key, never the manufacturer key above it
    expect(keyThere(PRODUCT_KEY), `${PRODUCT_KEY} after the silent uninstall`).toBe(false);
    expect(keyThere(MANU_KEY), 'the manufacturer key above it, as before the check').toBe(MANU_KEY_BEFORE);
    expect(subkeysOf(MANU_KEY), 'every other key in it, as before').toEqual(MANU_SUBKEYS_BEFORE);
    expect(readdirSync(probe)).toEqual(['probe.txt']);
    expect(readFileSync(join(probe, 'probe.txt')).equals(bytes), 'the probe, byte for byte').toBe(true);
    console.log('the default data folder after the silent uninstall:', existsSync(join(process.env.LOCALAPPDATA!, 'com.onlyworlds.desktop')) ? 'there' : 'absent');
  } finally {
    rmSync(join(INSTALL_DIR, 'a-person-left-this.txt'), { force: true });
    try { rmdirSync(INSTALL_DIR); } catch { /* not empty, or gone */ }
    removeFolder(probe);
    // %LOCALAPPDATA%\OnlyWorlds goes only when this case made it and it is empty now (gate 2's NOTE-R)
    if (!othersBefore) try { rmdirSync(others); } catch { /* not empty: another program's */ }
  }
});

test('P18: an install folder inside %LOCALAPPDATA%\\OnlyWorlds is refused, given by /D= (the gate\'s SHOULD-2)', async () => {
  const others = join(process.env.LOCALAPPDATA!, 'OnlyWorlds');
  // the check's own probe folder, the one thing it may make there (the cover note, item 2); the install aimed inside it
  const probe = join(others, 'round-b-probe');
  expect(existsSync(probe), `${probe} is already there: the check makes nothing`).toBe(false);
  const othersBefore = existsSync(others);
  mkdirSync(probe, { recursive: true });
  const target = join(probe, 'app');
  try {
    const r = spawnSync(join(PAIR, `OnlyWorlds_${N}_x64-setup.exe`), ['/S', `/D=${target}`], { encoding: 'utf8' });
    console.log(`the installer aimed at ${target}: exit ${r.status}`);
    expect(existsSync(join(target, 'OnlyWorlds-test.exe')), 'nothing installed inside %LOCALAPPDATA%\\OnlyWorlds').toBe(false);
    expect(r.status, 'the silent install refused, with an exit code that says so').not.toBe(0);
    expect(spawnSync('reg', ['query', UNINSTALL_KEY]).status, 'no uninstall entry made').not.toBe(0);
  } finally {
    // a red run installed there: its own uninstaller takes it away, then the probe goes
    if (existsSync(join(target, 'uninstall.exe'))) {
      spawnSync(join(target, 'uninstall.exe'), ['/S']);
      for (let i = 0; i < 60 && existsSync(join(target, 'OnlyWorlds-test.exe')); i++) await sleep(500);
      await sleep(2000);
    }
    removeFolder(probe);
    if (!othersBefore) try { rmdirSync(others); } catch { /* not empty: another program's */ }
    if (!PRODUCT_KEY_BEFORE && keyThere(PRODUCT_KEY)) spawnSync('reg', ['delete', PRODUCT_KEY, '/f']);
  }
});

test('P18: an install folder the person chose (by /D=, as on the directory page) is fenced whole, as the default is (gate 2\'s NOTE-R)', async () => {
  // a folder of the check's own under its temp folder, never in %LOCALAPPDATA%
  const chosen = join(freshDir('chosen-install'), 'OnlyWorlds');
  const exe = join(chosen, 'OnlyWorlds-test.exe');
  let pid = 0;
  try {
    const r = spawnSync(join(PAIR, `OnlyWorlds_${N}_x64-setup.exe`), ['/S', `/D=${chosen}`], { encoding: 'utf8' });
    expect(r.status, 'N installed silently into the chosen folder').toBe(0);
    expect(existsSync(exe), exe).toBe(true);
    const app = await startInstalled({ OW_DESKTOP_DATA_DIR: freshDir('chosen-data'), OW_DESKTOP_TEST_GRANT: chosen }, exe);
    pid = app.pid;
    const got = await app.page.evaluate(async () => {
      let root: FileSystemDirectoryHandle;
      try { root = await window.showDirectoryPicker(); } catch (e: any) { return { grant: e?.name ?? 'error', txt: 'no grant' }; }
      try {
        const f = await root.getFileHandle('a-person-wrote-this.txt', { create: true });
        const w = await f.createWritable(); await w.write('x'); await w.close();
        return { grant: 'given', txt: 'written' };
      } catch (e: any) { return { grant: 'given', txt: e?.name ?? 'error' }; }
    });
    console.log('the chosen install folder, granted:', JSON.stringify(got));
    await app.browser.close().catch(() => {});
    expect(got.txt, 'a plain file in the chosen install folder is refused, as in the default one').not.toBe('written');
    expect(existsSync(join(chosen, 'a-person-wrote-this.txt'))).toBe(false);
  } finally {
    if (pid) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']);
    for (const p of pidsOf(exe)) spawnSync('taskkill', ['/PID', String(p), '/T', '/F']);
    rmSync(join(chosen, 'a-person-wrote-this.txt'), { force: true });
    if (existsSync(join(chosen, 'uninstall.exe'))) {
      spawnSync(join(chosen, 'uninstall.exe'), ['/S']);
      for (let i = 0; i < 60 && existsSync(exe); i++) await sleep(500);
      await sleep(2000);
    }
    removeFolder(chosen);
    if (!PRODUCT_KEY_BEFORE && keyThere(PRODUCT_KEY)) spawnSync('reg', ['delete', PRODUCT_KEY, '/f']);
  }
});

test('P19: an update verified while text is typed, with no press: nothing closes for 60 s, and the typed text is in the file', async () => {
  installN();
  const f = await feed(bin(N1), sig(N1));
  const data = freshDir('pair-data');
  const grant = freshDir('pair-grant');
  const app = await startInstalled({ OW_DESKTOP_DATA_DIR: data, OW_DESKTOP_TEST_GRANT: grant, OW_DESKTOP_UPDATE_FEED: f.url });
  try {
    await freshAtlas(app.page);
    await makeFolderWorld(app.page, 'Typed World');
    const nid = await createElement(app.page, 'narrative', { name: 'Typed Scene', supertype: 'Book' });
    await app.page.evaluate((id) => { const m = window.location.hash.match(/#\/w\/([^/]+)/); window.location.hash = `#/w/${m![1]}/writing/${id}`; }, nid);
    const prose = app.page.locator('.atlas-writing-workspace-prose .ProseMirror');
    await expect(prose).toBeVisible({ timeout: 30000 });
    await prose.click();
    const words = 'The update waited while this was typed. ';
    const t0 = Date.now();
    let typed = '';
    while (Date.now() - t0 < 60_000) {
      const w = words[typed.length % words.length];
      await app.page.keyboard.type(w);
      typed += w;
      await sleep(150);
    }
    console.log(logOf(data).trim());
    expect(logOf(data)).toMatch(/verified/);
    expect(logOf(data)).toMatch(/offer waiting/);
    expect(logOf(data)).not.toMatch(/installing/);
    expect(running(), 'the app still runs, the same process').toContain(app.pid);
    await sleep(3000); // the save delay
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
    walk(grant);
    const tail = typed.trim().slice(-12);
    const holder = files.find(p => readFileSync(p, 'utf8').includes(tail));
    expect(holder, `the typed text ("...${tail}") is in a file of the world`).toBeTruthy();
  } finally {
    f.close();
    await app.browser.close().catch(() => {});
    for (const id of running()) spawnSync('taskkill', ['/PID', String(id), '/T', '/F']);
    await sleep(1500);
  }
});

test('P19: with Later, the running version stays; a close installs, and the app stays closed', async () => {
  installN();
  const f = await feed(bin(N1), sig(N1));
  const data = freshDir('pair-data');
  const app = await startInstalled({ OW_DESKTOP_DATA_DIR: data, OW_DESKTOP_TEST_GRANT: freshDir('pair-grant'), OW_DESKTOP_UPDATE_FEED: f.url, OW_DESKTOP_UPDATE_PRESS: 'later' });
  try {
    await expect.poll(() => logOf(data), { timeout: 60_000 }).toMatch(/pressed: later/);
    await sleep(3000);
    expect(running()).toContain(app.pid);
    expect(logOf(data)).not.toMatch(/installing/);
    await app.browser.close().catch(() => {});
    postClose(app.pid);
    await app.exited;
    expect(logOf(data)).toMatch(/installing .* at the close \(later, no relaunch\)/);
    // the installer runs quiet; then nothing of the app runs
    await sleep(25_000);
    expect(running(), 'the app stays closed').toEqual([]);
    expect(versionOfInstalled(), 'N+1 is installed').toBe(`version ${N1}`);
  } finally {
    f.close();
    for (const id of running()) spawnSync('taskkill', ['/PID', String(id), '/T', '/F']);
  }
});

test.afterAll(async () => {
  // the pair's install goes: its own uninstaller, silent
  for (const id of running()) spawnSync('taskkill', ['/PID', String(id), '/T', '/F']);
  if (existsSync(join(INSTALL_DIR, 'uninstall.exe'))) {
    spawnSync(join(INSTALL_DIR, 'uninstall.exe'), ['/S']);
    for (let i = 0; i < 60 && existsSync(INSTALLED); i++) await sleep(500);
  }
  // the installer's own key, only when this check made it
  if (!PRODUCT_KEY_BEFORE && keyThere(PRODUCT_KEY)) spawnSync('reg', ['delete', PRODUCT_KEY, '/f']);
  // the default data folder, only when this check made it
  if (!DEFAULT_DATA_BEFORE && existsSync(DEFAULT_DATA)) { await sleep(2000); removeFolder(DEFAULT_DATA); }
});
