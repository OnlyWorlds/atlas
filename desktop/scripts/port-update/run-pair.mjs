// The update off Windows, read end to end on a CI runner (the Windows read is
// scripts/run-update-pair.mjs with suite/shipped/update.spec.ts): a throwaway key made inside the
// run, the pair built and signed with it (build-pair.mjs), N placed where a person puts it, a feed
// served on 127.0.0.1 offering N+1, N started; the offer taken by the test build's own press
// (OW_DESKTOP_UPDATE_PRESS=restart: off Windows it is logged and answered, no dialog shown), the
// close gate passed, the updater writes N+1 over N in place, and the app comes back as N+1, its
// version read from the app itself (OW_DESKTOP_VERSION_FILE, written by every start), not from a
// file name. Then: nothing of N's download or of the old program left behind, and N+1 closed.
//   Linux: N is ~/Applications/OnlyWorlds_<N>_amd64.AppImage, replaced in place (its name stays N's).
//   macOS: N is ~/Applications/OnlyWorlds.app, replaced from N+1's .app.tar.gz.
//   Linux under Wayland (a headless weston with the walk's seat, walk/weston/weston.sh): the app a
//   Wayland client, N+1 found by its window at the compositor and closed by the compositor's own
//   xdg_toplevel close (walk/lib/wl.mjs), the pictures weston's.
//   Linux without FUSE (OW_PAIR_FUSE=absent, FUSE taken away by the step that runs this; which, in
//   OW_PAIR_FUSE_CASE): a measure.
//   N started plainly first; if it does not run, what it printed is kept and it is started again
//   with APPIMAGE_EXTRACT_AND_RUN=1, the road its runtime names; the mount checks become reports.
// Everything it reads goes to the evidence folder (text and pictures, never a run file).
//   node scripts/port-update/run-pair.mjs <evidence folder> [--no-build]
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeThrowawayKey } from '../throwaway-key.mjs';
import { SEAT, closeWindow, screenshot, windowsOf as wlWindowsOf } from '../../walk/lib/wl.mjs';

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') {
  console.log('runner only: run-pair.mjs places and replaces an app in the home folder');
  process.exit(1);
}
const mac = process.platform === 'darwin';
const HERE = dirname(fileURLToPath(import.meta.url));
const DESKTOP = join(HERE, '..', '..');
const N = process.env.OW_PAIR_N || '1.125.51';
const N1 = process.env.OW_PAIR_N1 || '1.125.52';
const EVIDENCE = process.argv[2];
mkdirSync(EVIDENCE, { recursive: true });
const WAYLAND = !mac && SEAT;
const NOFUSE = !mac && process.env.OW_PAIR_FUSE === 'absent';
// OW_PAIR_FUSE_CASE names which FUSE was taken away, in the evidence's file names
const SYS = mac ? 'macos' : `linux${WAYLAND ? '-wayland' : ''}${NOFUSE ? `-nofuse${process.env.OW_PAIR_FUSE_CASE ? '-' + process.env.OW_PAIR_FUSE_CASE : ''}` : ''}`;
const M = join(EVIDENCE, `update-${SYS}.txt`);
writeFileSync(M, '');
const say = (...a) => { const l = a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); console.log(l); appendFileSync(M, l + '\n'); };
let fail = 0;
const check = (ok, line) => { say(`${ok ? 'ok' : 'FAIL'}: ${line}`); if (!ok) fail = 1; };
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const picture = (name) => {
  const file = join(EVIDENCE, name);
  if (WAYLAND) { say(`picture ${name}: ${screenshot(file)}`); return; }
  const r = mac ? spawnSync('screencapture', ['-x', file]) : spawnSync('import', ['-window', 'root', file]);
  say(`picture ${name}: ${r.status === 0 ? 'taken' : 'FAILED'}`);
};

// the pair, signed with a key made here and gone at the end
const key = makeThrowawayKey();
try {
  if (!process.argv.includes('--no-build')) {
    const r = spawnSync('node', [join(HERE, 'build-pair.mjs')], { cwd: DESKTOP, stdio: 'inherit', env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: key.TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: key.TAURI_SIGNING_PRIVATE_KEY_PASSWORD, OW_DESKTOP_UPDATE_PUBKEY: key.OW_DESKTOP_UPDATE_PUBKEY } });
    if (r.status !== 0) throw new Error('build-pair.mjs exited ' + r.status);
  }
} finally {
  // the key's folder, made by throwaway-key.mjs in this run (links.mjs's removeFolder reads Windows
  // paths only): its files by name, each a plain file, then the folder itself, never a recursive removal
  if (/ow-throwaway-key-/.test(key.dir)) {
    for (const n of readdirSync(key.dir)) if (lstatSync(join(key.dir, n)).isFile()) rmSync(join(key.dir, n));
    rmdirSync(key.dir);
  }
}
const PAIR = join(DESKTOP, 'out', 'port-update');
const artifact = mac ? join(PAIR, N1, 'OnlyWorlds.app.tar.gz') : join(PAIR, N1, `OnlyWorlds_${N1}_amd64.AppImage`);
const signature = readFileSync(artifact + '.sig', 'utf8').trim();
say(`N ${N}, N+1 ${N1}; N+1's artifact ${artifact.split('/').pop()}: ${statSync(artifact).size} bytes, sha256 ${sha(artifact)}`);

// N, where a person puts it
const place = join(homedir(), 'Applications');
mkdirSync(place, { recursive: true });
let placed, bin;
if (mac) {
  placed = join(place, 'OnlyWorlds.app');
  // ditto keeps the bundle as Finder's copy would
  spawnSync('ditto', [join(PAIR, N, 'OnlyWorlds.app'), placed]);
  bin = join(placed, 'Contents', 'MacOS', 'OnlyWorlds-test');
  say(`N placed: ${placed}`);
  say(spawnSync('codesign', ['-dv', placed], { encoding: 'utf8' }).stderr.trim());
} else {
  placed = join(place, `OnlyWorlds_${N}_amd64.AppImage`);
  cpSync(join(PAIR, N, `OnlyWorlds_${N}_amd64.AppImage`), placed);
  spawnSync('chmod', ['755', placed]);
  bin = placed;
  say(`N placed: ${placed}, sha256 ${sha(placed)}`);
}
const placedBefore = readdirSync(place);
const nBinSha = sha(bin);

// the feed: latest.json and N+1's artifact, every request kept
const seen = [];
const server = createServer((req, res) => {
  seen.push({ url: req.url, headers: req.headers });
  const port = server.address().port;
  if (req.url.startsWith('/latest.json')) {
    const platform = mac ? 'darwin-aarch64' : 'linux-x86_64';
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ version: N1, notes: 'trial', pub_date: new Date().toISOString(), platforms: { [platform]: { signature, url: `http://127.0.0.1:${port}/update` } } }));
  } else if (req.url.startsWith('/update')) {
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(readFileSync(artifact));
  } else { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const feed = `http://127.0.0.1:${server.address().port}/latest.json`;

const data = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'port-update-data-'));
const versionFile = join(data, 'version.txt');
const readVersion = () => (existsSync(versionFile) ? readFileSync(versionFile, 'utf8').trim() : '');
const updateLog = () => (existsSync(join(data, 'update.log')) ? readFileSync(join(data, 'update.log'), 'utf8') : '');
const env = { ...process.env, OW_DESKTOP_DATA_DIR: data, OW_DESKTOP_VERSION_FILE: versionFile, OW_DESKTOP_UPDATE_FEED: feed, OW_DESKTOP_UPDATE_PRESS: 'restart', OW_DESKTOP_OPEN_LOG_ONLY: '1', NO_AT_BRIDGE: '1', ...(WAYLAND ? { GDK_BACKEND: 'wayland' } : {}) };
const startedAt = Date.now();
const nLog = join(EVIDENCE, `update-${SYS}-n.log`);
let nExit = null;
const startN = (extra = {}) => {
  nExit = null;
  const p = spawn(bin, [], { env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', d => appendFileSync(nLog, d));
  p.stderr.on('data', d => appendFileSync(nLog, d));
  p.on('exit', (c, s) => { nExit = s ? `signal ${s}` : c; });
  return p;
};
const until = async (pred, ms, what) => {
  const t = Date.now() + ms;
  while (Date.now() < t) { if (pred()) return true; await sleep(500); }
  say(`(waited ${ms} ms for ${what})`);
  return false;
};

let nProc;
let extractedBefore = new Set();
if (!mac) { extractedBefore = new Set(extracted()); if (extractedBefore.size) say(`unpacked AppImages in the temp folder before N (not this run's): ${[...extractedBefore].join(', ')}`); }
if (NOFUSE) {
  // FUSE taken away by the step before this one (the workflow says how): what is left of it, and
  // what the AppImage's runtime asks for, then N started as a person starts it (a double click:
  // no variable set), and only if that fails, by the road the runtime's own message names
  const sh1 = (c) => spawnSync('bash', ['-c', c], { encoding: 'utf8' }).stdout.trim();
  say(`FUSE on this system: fusermount ${sh1('command -v fusermount || echo absent')}, fusermount3 ${sh1('command -v fusermount3 || echo absent')}, libfuse.so.2 ${sh1('ldconfig -p | grep -q "libfuse.so.2 " && echo present || echo absent')}, libfuse3 ${sh1('ldconfig -p | grep -q "libfuse3.so" && echo present || echo absent')}, /dev/fuse ${existsSync('/dev/fuse') ? 'present' : 'absent'}`);
  const head = readFileSync(bin).subarray(0, 4 * 1024 * 1024).toString('latin1');
  say(`the AppImage's runtime names: ${['libfuse.so.2', 'libfuse3.so', 'fusermount3', 'fusermount', 'APPIMAGE_EXTRACT_AND_RUN'].map(n => `${n} ${head.includes(n) ? 'yes' : 'no'}`).join(', ')}`);
  const plain = startN();
  say(`N started plainly: pid ${plain.pid}`);
  const plainUp = await until(() => readVersion() === `version ${N}` || nExit !== null, 30000, 'N\'s plain start');
  const plainLog = existsSync(nLog) ? readFileSync(nLog, 'utf8') : '';
  if (plainUp && readVersion() === `version ${N}`) {
    say(`the plain start: N runs (${mounts().length ? 'mounted through what FUSE is left: ' + mounts().join(', ') : 'with no FUSE mount'})`);
    nProc = plain;
  } else {
    say(`the plain start: N does not run (exit ${nExit ?? 'none yet'}); what it printed (to a terminal; what a file manager shows of it is not read here):\n${plainLog.trim().split('\n').slice(0, 20).join('\n')}`);
    if (nExit === null) { try { plain.kill('SIGKILL'); } catch { /* gone */ } await until(() => nExit !== null, 5000, 'the plain start to end'); }
    appendFileSync(nLog, '\n--- the start with APPIMAGE_EXTRACT_AND_RUN=1 ---\n');
    nProc = startN({ APPIMAGE_EXTRACT_AND_RUN: '1' });
    say(`N started again with APPIMAGE_EXTRACT_AND_RUN=1: pid ${nProc.pid}`);
  }
} else {
  nProc = startN();
}
say(`N started: pid ${nProc.pid}, the feed ${feed}`);
check(await until(() => readVersion() === `version ${N}`, 60000, 'N\'s start'), `N started as ${readVersion() || 'nothing'} (read from the app)`);
if (NOFUSE) say(`while N runs: its programs ${programsOfThisRun()}; unpacked copies ${extracted().map(described).join('; ') || 'none'}`);
await sleep(4000);
picture(`update-${SYS}-1-n-running.png`);
const installed = await until(() => /installed: restarting|install failed|refused/.test(updateLog()), 180000, 'the install');
say('update.log (N):\n' + updateLog().trim());
check(installed && /installed: restarting/.test(updateLog()), 'the offer was taken and N+1 installed');
const back = await until(() => readVersion() === `version ${N1}`, 90000, 'N+1\'s start');
check(back, `the app came back as ${readVersion() || 'nothing'} (read from the app; the file is still named ${placed.split('/').pop()})`);
await until(() => nExit !== null, 20000, 'N\'s own process to end');
check(nExit === 0, `N's own process ended with ${nExit} after the relaunch`);
await sleep(8000);
picture(`update-${SYS}-2-n1-running.png`);
const dialogs = existsSync(join(data, 'dialogs.log')) ? readFileSync(join(data, 'dialogs.log'), 'utf8').trim() : '(none)';
say('dialogs.log:\n' + dialogs);

// what N+1 checked at its own start: the same feed, now nothing newer
await until(() => (updateLog().match(/checking /g) || []).length >= 2 && /no newer build/.test(updateLog()), 60000, 'N+1\'s own check');
say('update.log (N and N+1):\n' + updateLog().trim());
check(/no newer build/.test(updateLog()), 'N+1 asked the feed and found nothing newer');

// the program in place is N+1's, and nothing of the download or of N was left behind
if (mac) {
  const plist = spawnSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString', join(placed, 'Contents', 'Info.plist')], { encoding: 'utf8' }).stdout.trim();
  check(plist === N1, `the .app in place says ${plist} in its Info.plist`);
  check(sha(bin) !== nBinSha, 'the program in the .app is no longer N\'s');
} else {
  check(sha(placed) === sha(artifact), 'the AppImage in place is N+1\'s, byte for byte');
}
const leftovers = [];
for (const dir of [tmpdir(), process.env.TMPDIR, join(homedir(), '.cache'), place].filter(Boolean)) {
  if (!existsSync(dir)) continue;
  for (const n of readdirSync(dir)) if (/^tauri_(current|updated)_app/.test(n)) leftovers.push(join(dir, n));
}
check(leftovers.length === 0, `nothing of N or of its download left in the system's temp, the cache or beside the app${leftovers.length ? ': ' + leftovers.join(', ') : ''}`);
const placedAfter = readdirSync(place);
check(JSON.stringify(placedAfter.sort()) === JSON.stringify(placedBefore.sort()), `beside the app, only what was there before (${placedAfter.join(', ')})`);
const handoff = mac ? join(homedir(), 'Library', 'Application Support', 'com.onlyworlds.desktop', 'relaunch-variables.json') : join(homedir(), '.local', 'share', 'com.onlyworlds.desktop', 'relaunch-variables.json');
say(`the test build's relaunch hand-over (${handoff}): ${existsSync(handoff) ? 'still there' : 'gone (read once by N+1, or never needed)'}`);

// the request at the feed: no install id, nothing naming the machine or the person
const asked = seen.map(r => ({ url: r.url, headers: r.headers }));
say('requests at the feed:', asked);
const flat = JSON.stringify(asked);
const user = process.env.USER || '';
check(!flat.includes(user) || !user, 'no request names the user');


// N+1 closed through the gate, as a person closes it
if (mac) {
  const n1 = findN1Mac();
  say(`N+1's process: ${n1 || 'not found'}`);
  if (n1) {
    spawnSync('osascript', ['-e', `tell application "System Events" to set frontmost of (first process whose unix id is ${n1}) to true`]);
    await sleep(1000);
    const front = spawnSync('osascript', ['-e', 'tell application "System Events" to unix id of first process whose frontmost is true'], { encoding: 'utf8' }).stdout.trim();
    if (front === String(n1)) spawnSync('osascript', ['-e', 'tell application "System Events" to keystroke "q" using command down']);
    else say(`N+1 is not in front (${front}); no key sent`);
    const gone = await until(() => !alive(n1), 30000, 'N+1 to end');
    check(gone, 'N+1 ended at its close (Cmd+Q)');
    if (!gone) { try { process.kill(n1, 'SIGKILL'); } catch { /* gone */ } }
  } else check(false, 'N+1 found');
} else {
  // Linux: every process of this run carries its data folder in the environment it started with
  // (N+1 inherits N's, through the relaunch): the app among them is the one with a window
  const ours = () => processesOfThisRun();
  say(`this run's processes after the update: ${ours().map(p => `${p.pid} ${p.argv0}`).join('; ')}`);
  say(`AppImage mounts after the update: ${mounts().join(', ') || 'none'}`);
  let app = null;
  for (const p of ours()) {
    const wins = await windowsOf(p.pid);
    if (wins.length) { app = { ...p, wins }; break; }
  }
  say(`N+1's process: ${app ? `${app.pid} ${app.argv0}, windows ${app.wins.join(', ')}` : 'not found'}`);
  // what keeps a mount alive: each AppImage runtime of this run (a process running as the placed
  // file) and N+1's program, their open files, and the pipes they share
  if (app) {
    const runtimes = ours().filter(p => p.argv0 === placed);
    const shared = new Map();
    for (const p of [...runtimes, app]) {
      const open = fdsOf(p.pid);
      say(`open files of ${p.pid} (${p === app ? 'N+1\'s program' : 'a runtime'}, parent ${parentOf(p.pid)}, started ${startOf(p.pid)}): ${open.map(f => `${f.fd}=${f.to}${f.cloexec ? ' (cloexec)' : ''}`).join(' ')}`);
      for (const f of open) if (/^pipe:|^anon_inode:|^\/dev\/fuse/.test(f.to)) shared.set(f.to, [...(shared.get(f.to) ?? []), `${p.pid}:${f.fd}${f.cloexec ? 'c' : ''}`]);
    }
    const both = [...shared].filter(([, who]) => new Set(who.map(w => w.split(':')[0])).size > 1);
    say(`pipes and devices held by more than one of them: ${both.map(([to, who]) => `${to} by ${who.join(', ')}`).join('; ') || 'none'}`);
    // the relaunch hands N+1 nothing of N's (update.rs, close_on_exec_all): N's runtime ends with
    // N, so one runtime and one mount are left while N+1 runs
    const left = mounts();
    if (NOFUSE) {
      // without FUSE nothing is mounted (the runtime unpacks the app into the temp folder instead)
      say(`without FUSE, while N+1 runs: AppImage mounts ${left.join(', ') || 'none'}; runtimes ${runtimes.map(r => r.pid).join(', ') || 'none'}; its programs ${programsOfThisRun()}; unpacked copies ${extracted().map(described).join('; ') || 'none'}`);
    } else {
      check(left.length === 1, `one AppImage mount while N+1 runs (${left.join(', ') || 'none'})`);
      check(runtimes.length === 1, `one AppImage runtime while N+1 runs (${runtimes.map(r => r.pid).join(', ')})`);
    }
  }
  if (app) {
    if (WAYLAND) say('the compositor\'s close sent:', await closeWindow(app.pid));
    else spawnSync('python3', [join(DESKTOP, 'walk', 'lib', 'x.py'), 'close', app.wins[0]]);
    const gone = await until(() => !alive(app.pid), 30000, 'N+1 to end');
    check(gone, `N+1 ended at its close (${WAYLAND ? 'the compositor\'s xdg_toplevel close' : 'WM_DELETE_WINDOW'})`);
    await sleep(3000);
    const left = ours();
    check(left.length === 0, `nothing of this run still running after N+1's close${left.length ? ': ' + left.map(p => `${p.pid} ${p.argv0}`).join('; ') : ''}`);
    say(`AppImage mounts after N+1's close: ${mounts().join(', ') || 'none'}`);
    const unpacked = extracted();
    check(unpacked.length === 0, `no unpacked copy of the app left in the temp folder after N+1's close${unpacked.length ? ': ' + unpacked.map(described).join('; ') : ''}`);
    for (const p of left) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (NOFUSE && unpacked.length) {
      // left by the update's relaunch, or by every start by this road? N+1 started once more the same
      // way, no update in between, closed as a person closes it, and the temp folder read again
      const v = spawnSync(bin, ['--appimage-version'], { encoding: 'utf8', timeout: 10000 });
      say(`the runtime says: ${`${v.stdout || ''}${v.stderr || ''}`.trim() || '(nothing)'}`);
      const before = new Set(extracted());
      const again = startN({ APPIMAGE_EXTRACT_AND_RUN: '1' });
      let shown = null;
      for (const t = Date.now() + 60000; Date.now() < t && !shown;) {
        for (const p of ours()) { const wins = await windowsOf(p.pid); if (wins.length) { shown = { ...p, wins }; break; } }
        if (!shown) await sleep(500);
      }
      // the copy it runs from, read from its program's own file (the same content unpacks to the same
      // folder name, so a copy the update left is used again)
      let from = null;
      try { from = (readlinkSync(`/proc/${shown?.pid}/exe`).match(/^(.*\/appimage_extracted_[0-9a-f]+)\//) || [])[1] ?? null; } catch { /* no program */ }
      say(`a start of N+1 by APPIMAGE_EXTRACT_AND_RUN=1 with no update: ${shown ? `its program ${shown.pid} runs from ${from ?? 'no unpacked copy'}${from && before.has(from) ? ' (a copy the update left, used again)' : ''}` : 'no window within 60 s'}`);
      if (shown) {
        if (WAYLAND) await closeWindow(shown.pid);
        else spawnSync('python3', [join(DESKTOP, 'walk', 'lib', 'x.py'), 'close', shown.wins[0]]);
      }
      await until(() => nExit !== null, 30000, 'that start\'s runtime to end');
      await sleep(2000);
      const mine = [...new Set([...extracted().filter(p => !before.has(p)), ...(from && existsSync(from) ? [from] : [])])];
      say(`after its close: its runtime ended with ${nExit}; the copy it ran from ${from ? (existsSync(from) ? 'still there' : 'removed') : '(none read)'}; unpacked copies of this start left: ${mine.map(described).join('; ') || 'none'}; the temp folder's copies now: ${extracted().join(', ') || 'none'}`);
      for (const p of ours()) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
      if (nExit === null) { try { again.kill('SIGKILL'); } catch { /* gone */ } }
    }
  } else check(false, 'N+1 found');
}
server.close();
say(`done in ${Math.round((Date.now() - startedAt) / 1000)} s: ${fail ? 'FAILED' : 'every check held'}`);
process.exit(fail);

function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }

/** macOS: N+1's process, the program in the placed .app (never a search by name alone). */
function findN1Mac() {
  const r = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).stdout.split('\n');
  const hit = r.map(l => l.trim().match(/^(\d+)\s+(.*)$/)).find(m => m && m[2].startsWith(bin));
  return hit ? Number(hit[1]) : 0;
}

/** Linux: the processes whose starting environment names this run's data folder (this user's only). */
function processesOfThisRun() {
  const mark = `OW_DESKTOP_DATA_DIR=${data}`;
  const out = [];
  for (const n of readdirSync('/proc')) {
    if (!/^\d+$/.test(n) || Number(n) === process.pid) continue;
    try {
      if (!readFileSync(`/proc/${n}/environ`, 'utf8').split('\0').includes(mark)) continue;
      out.push({ pid: Number(n), argv0: readFileSync(`/proc/${n}/cmdline`, 'utf8').split('\0')[0] });
    } catch { /* gone, or another user's */ }
  }
  return out;
}

/** Linux: a process's open files, each with what it points at and whether it closes on exec. */
function fdsOf(pid) {
  let names = [];
  try { names = readdirSync(`/proc/${pid}/fd`); } catch { return []; }
  return names.map(Number).sort((a, b) => a - b).map(fd => {
    let to = '?', cloexec = false;
    try { to = readlinkSync(`/proc/${pid}/fd/${fd}`); } catch { /* gone */ }
    try { cloexec = (parseInt((readFileSync(`/proc/${pid}/fdinfo/${fd}`, 'utf8').match(/flags:\s*([0-7]+)/) || [])[1] || '0', 8) & 0o2000000) !== 0; } catch { /* gone */ }
    return { fd, to, cloexec };
  });
}
function parentOf(pid) { try { return Number(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[1]); } catch { return 0; } }
function startOf(pid) { try { return Number(readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[19]); } catch { return 0; } }

/** A process's windows: X ids from xdotool, or under Wayland its toplevel windows at the compositor. */
async function windowsOf(pid) {
  if (WAYLAND) return (await wlWindowsOf(pid)).map(w => `${w.id} (${w.width}x${w.height} "${w.title}")`);
  return spawnSync('xdotool', ['search', '--onlyvisible', '--pid', String(pid)], { encoding: 'utf8' }).stdout.split(/\s+/).filter(Boolean);
}

/**
 * Copies of the app its runtime unpacked into the temp folder (APPIMAGE_EXTRACT_AND_RUN) since this
 * run started N (the build's own tools may leave theirs from before).
 */
function extracted() {
  return [...new Set([tmpdir(), process.env.TMPDIR, '/tmp'].filter(Boolean))].filter(existsSync)
    .flatMap(d => readdirSync(d).filter(n => /^appimage_extracted_/.test(n)).map(n => join(d, n)))
    .filter(p => !extractedBefore.has(p));
}

/** An unpacked copy, read: its files and folders, and the folders its owner cannot write in. */
function described(dir) {
  const count = (args) => spawnSync('bash', ['-c', `find "$1" ${args} 2>/dev/null | wc -l`, '_', dir], { encoding: 'utf8' }).stdout.trim();
  return `${dir} (${count('-type f')} files, ${count('-type d')} folders, ${count('-type d ! -perm -u+w')} folders not writable by their owner)`;
}

/** Each running program of this run, with where its file is (an unpacked copy, a mount, or elsewhere). */
function programsOfThisRun() {
  return processesOfThisRun().map(p => { let exe = '?'; try { exe = readlinkSync(`/proc/${p.pid}/exe`); } catch { /* gone */ } return `${p.pid} ${exe}`; }).join(', ') || 'none';
}

/** The AppImage mounts of this app (its runtime's FUSE mounts, /tmp/.mount_OnlyWo...). */
function mounts() {
  return readFileSync('/proc/mounts', 'utf8').split('\n').map(l => l.split(' ')[1]).filter(m => m && /\/\.mount_OnlyWo/.test(m));
}
