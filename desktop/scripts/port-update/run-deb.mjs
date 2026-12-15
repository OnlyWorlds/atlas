// The .deb, read end to end on a CI runner (Ubuntu 22.04): built beside the AppImage, installed as a
// person installs it, walked, updated and removed. The AppImage's own read is run-pair.mjs.
//   node scripts/port-update/run-deb.mjs build   <evidence>  N and N+1 of the test build, an AppImage
//                                                            and a .deb from one build each
//                                                            (build-pair.mjs), signed for the updater
//                                                            with a throwaway key made here
//   node scripts/port-update/run-deb.mjs install <evidence>  the web view's libraries removed from the
//                                                            runner first (they came with the build's
//                                                            own packages), then `apt-get install
//                                                            ./<N>.deb`, so apt pulls what the
//                                                            control file names; the installed
//                                                            program's path to $GITHUB_ENV as
//                                                            OW_WALK_BIN (the walk runs on it next)
//   node scripts/port-update/run-deb.mjs update  <evidence>  (under a display) the installed N
//                                                            offered N+1 by a feed that carries both
//                                                            files (feed.mjs): the .deb's taken, the
//                                                            updater's install (pkexec, then zenity
//                                                            or kdialog, then sudo, read by the road
//                                                            each took), back as N+1
//   node scripts/port-update/run-deb.mjs remove  <evidence>  `apt-get remove`: what goes, what stays
//   node scripts/port-update/run-deb.mjs pkexec  <evidence> ok|cancel|retry
//                                                            (under a display) N installed again,
//                                                            then run by a test user (an
//                                                            administrator in polkit's sense, its
//                                                            password made by the step, in
//                                                            OW_WALK_PASSWORD, never printed) in a
//                                                            login session of its own with
//                                                            polkit-gnome's authentication agent:
//                                                            the update's install meets the agent's
//                                                            dialog, the password typed and Return
//                                                            pressed (ok), or Escape (cancel)
// Text and pictures only go to the evidence folder, never a run file.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeThrowawayKey } from '../throwaway-key.mjs';
import { serveFeed } from './feed.mjs';

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || process.platform !== 'linux') {
  console.log('Linux runner only: run-deb.mjs installs and removes a package with sudo');
  process.exit(1);
}
const HERE = dirname(fileURLToPath(import.meta.url));
const DESKTOP = join(HERE, '..', '..');
const N = process.env.OW_PAIR_N || '1.125.51';
const N1 = process.env.OW_PAIR_N1 || '1.125.52';
const PAIR = join(DESKTOP, 'out', 'port-update');
const debOf = (v) => join(PAIR, v, `OnlyWorlds_${v}_amd64.deb`);
const appImageOf = (v) => join(PAIR, v, `OnlyWorlds_${v}_amd64.AppImage`);
const [phase, EVIDENCE] = process.argv.slice(2);
if (!['build', 'install', 'update', 'remove', 'pkexec'].includes(phase) || !EVIDENCE) {
  console.log('usage: run-deb.mjs build|install|update|remove|pkexec <evidence folder> [ok|cancel|retry]');
  process.exit(2);
}
mkdirSync(EVIDENCE, { recursive: true });
const ANSWER = phase === 'pkexec' ? (process.argv[4] || 'ok') : '';
const M = join(EVIDENCE, `deb-${phase}${ANSWER ? '-' + ANSWER : ''}.txt`);
writeFileSync(M, '');
const say = (...a) => { const l = a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); console.log(l); appendFileSync(M, l + '\n'); };
let fail = 0;
const check = (ok, line) => { say(`${ok ? 'ok' : 'FAIL'}: ${line}`); if (!ok) fail = 1; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const sh = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opts });
const bash = (script, ...args) => sh('bash', ['-c', script, '_', ...args]);
const until = async (pred, ms, what) => {
  const t = Date.now() + ms;
  while (Date.now() < t) { if (await pred()) return true; await sleep(500); }
  say(`(waited ${ms} ms for ${what})`);
  return false;
};
const PKG = () => sh('dpkg-deb', ['-f', debOf(N), 'Package']).stdout.trim();
const installedVersion = (pkg) => sh('dpkg-query', ['-W', '-f=${Status}|${Version}', pkg]).stdout.trim();
const STATE = join(process.env.RUNNER_TEMP || tmpdir(), 'deb-walk-state.json');
const state = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {});
const keep = (o) => writeFileSync(STATE, JSON.stringify({ ...state(), ...o }, null, 2));

if (phase === 'build') {
  const key = makeThrowawayKey();
  try {
    const r = spawnSync('node', [join(HERE, 'build-pair.mjs')], { cwd: DESKTOP, stdio: 'inherit', env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: key.TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: key.TAURI_SIGNING_PRIVATE_KEY_PASSWORD, OW_DESKTOP_UPDATE_PUBKEY: key.OW_DESKTOP_UPDATE_PUBKEY } });
    if (r.status !== 0) throw new Error('build-pair.mjs exited ' + r.status);
  } finally {
    // the key's folder: its files by name, then the folder, never a recursive removal
    if (/ow-throwaway-key-/.test(key.dir)) {
      for (const n of readdirSync(key.dir)) if (lstatSync(join(key.dir, n)).isFile()) rmSync(join(key.dir, n));
      rmdirSync(key.dir);
    }
  }
  for (const v of [N, N1]) {
    check(existsSync(debOf(v)) && existsSync(debOf(v) + '.sig'), `${v}: the .deb and its updater signature built (${statSync(debOf(v)).size} bytes; the AppImage beside it ${statSync(appImageOf(v)).size} bytes)`);
  }
  say(`the test build's .deb (N), its control file:\n${sh('dpkg-deb', ['-I', debOf(N)]).stdout.trim()}`);
  say(`its files:\n${sh('dpkg-deb', ['-c', debOf(N)]).stdout.trim()}`);
}

if (phase === 'install') {
  const pkg = PKG();
  const debFile = debOf(N);
  // the web view's libraries leave the runner first, with every package that needs them (the
  // build's -dev packages among them) and every package only they needed (autoremove)
  const gone = ['libwebkit2gtk-4.1-0', 'libjavascriptcoregtk-4.1-0', 'gstreamer1.0-plugins-good', 'gstreamer1.0-plugins-base'];
  const purge = sh('sudo', ['DEBIAN_FRONTEND=noninteractive', 'apt-get', 'purge', '-y', ...gone]);
  const auto = sh('sudo', ['DEBIAN_FRONTEND=noninteractive', 'apt-get', 'autoremove', '--purge', '-y']);
  const removed = (out) => [...out.matchAll(/^(?:Purging|Removing) (\S+)/gm)].map(m => m[1].split(':')[0]);
  writeFileSync(join(EVIDENCE, 'deb-install-apt.log'), purge.stdout + purge.stderr + '\n--- autoremove ---\n' + auto.stdout + auto.stderr);
  say(`removed from the runner before the install (apt-get purge ${gone.join(' ')}, then autoremove --purge): ${[...new Set([...removed(purge.stdout), ...removed(auto.stdout)])].join(', ')}`);
  for (const p of gone) check(!/^install ok installed/.test(installedVersion(p)), `${p} is not installed before the .deb`);
  say(`libwebkit2gtk-4.1 in the linker's cache before: ${bash('ldconfig -p | grep -c "libwebkit2gtk-4.1.so" || true').stdout.trim()}`);
  // as a person installs a downloaded .deb: apt, from the file, pulling what it names
  const copy = join(tmpdir(), `OnlyWorlds_${N}_amd64.deb`);
  writeFileSync(copy, readFileSync(debFile));
  chmodSync(copy, 0o644);
  const t0 = Date.now();
  const inst = sh('sudo', ['DEBIAN_FRONTEND=noninteractive', 'apt-get', 'install', '-y', copy]);
  appendFileSync(join(EVIDENCE, 'deb-install-apt.log'), '\n--- apt-get install ./the.deb ---\n' + inst.stdout + inst.stderr);
  rmSync(copy);
  const pulled = [...inst.stdout.matchAll(/^Setting up (\S+)/gm)].map(m => m[1].split(':')[0]).filter(p => p !== pkg);
  say(`apt-get install ./OnlyWorlds_${N}_amd64.deb: exit ${inst.status} in ${Math.round((Date.now() - t0) / 1000)} s; it set up ${pulled.length} other packages: ${pulled.join(', ')}`);
  check(inst.status === 0, 'apt installed the .deb and what it needs');
  for (const p of ['libwebkit2gtk-4.1-0', 'libjavascriptcoregtk-4.1-0', 'gstreamer1.0-plugins-good', 'gstreamer1.0-plugins-base']) say(`after: ${p} ${installedVersion(p) || 'not installed'}`);
  check(installedVersion(pkg) === `install ok installed|${N}`, `dpkg says ${pkg} ${installedVersion(pkg)}`);
  const files = sh('dpkg', ['-L', pkg]).stdout.split('\n').filter(f => f && existsSync(f) && statSync(f).isFile());
  const bin = files.find(f => f.startsWith('/usr/bin/'));
  say(`installed files: ${files.join(', ')}`);
  check(Boolean(bin), `the program installed at ${bin}`);
  const desktop = files.find(f => f.endsWith('.desktop'));
  const exec = desktop ? (readFileSync(desktop, 'utf8').match(/^Exec=(.*)$/m) || [])[1] : null;
  say(`the menu's entry: ${desktop ?? 'none'}${exec ? `, Exec=${exec}` : ''}`);
  check(Boolean(exec) && exec.split(/\s+/)[0].split('/').pop() === bin.split('/').pop(), 'the menu entry starts the installed program');
  check(bash('ldd "$1" | grep -c "not found"', bin).stdout.trim() === '0', 'every library the program links is found');
  keep({ pkg, bin, files });
  if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `OW_WALK_BIN=${bin}\n`);
}

if (phase === 'update') {
  const { pkg, bin } = state();
  // one feed, both files: the AppImage under its own key, the .deb under its own
  const served = await serveFeed(N1, { 'linux-x86_64-appimage': appImageOf(N1), 'linux-x86_64-deb': debOf(N1) });
  // the road the updater takes (pkexec, then zenity or kdialog, then sudo): each of these that the
  // system has is reached through a stand-in first on the PATH that writes its call and its exit,
  // then runs the real one with the same arguments and input
  const { road, roadLog, roads } = makeRoad(mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'deb-road-')));
  say(`the updater's roads on this system: ${Object.entries(roads).map(([k, v]) => `${k} ${v}`).join(', ')}; a polkit authentication agent running: ${bash('ps -eo comm= | grep -E "polkit.*(agent|auth)|lxpolkit|xfce-polkit" | sort -u | tr "\\n" " "').stdout.trim() || 'none'}`);
  const data = mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), 'deb-update-data-'));
  const versionFile = join(data, 'version.txt');
  const readVersion = () => (existsSync(versionFile) ? readFileSync(versionFile, 'utf8').trim() : '');
  const updateLog = () => (existsSync(join(data, 'update.log')) ? readFileSync(join(data, 'update.log'), 'utf8') : '');
  const env = { ...process.env, PATH: `${road}:${process.env.PATH}`, OW_DESKTOP_DATA_DIR: data, OW_DESKTOP_VERSION_FILE: versionFile, OW_DESKTOP_UPDATE_FEED: served.url, OW_DESKTOP_UPDATE_PRESS: 'restart', OW_DESKTOP_OPEN_LOG_ONLY: '1', NO_AT_BRIDGE: '1' };
  keep({ updateData: data });
  const leftovers = () => [tmpdir(), join(homedir(), '.cache'), dirname(bin)].filter(existsSync).flatMap(d => readdirSync(d).filter(n => /^tauri_deb_update/.test(n)).map(n => join(d, n)));
  const before = new Set(leftovers());
  const nLog = join(EVIDENCE, 'deb-update-n.log');
  const n = spawn(bin, [], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  n.stdout.on('data', d => appendFileSync(nLog, d));
  n.stderr.on('data', d => appendFileSync(nLog, d));
  let nExit = null;
  n.on('exit', (c, s) => { nExit = s ? `signal ${s}` : c; });
  say(`N started from ${bin}: pid ${n.pid}, the feed ${served.url}`);
  check(await until(() => readVersion() === `version ${N}`, 60000, 'N\'s start'), `N started as ${readVersion() || 'nothing'} (read from the app)`);
  await sleep(4000);
  picture('deb-update-1-n-running.png');
  const settled = await until(() => /installed: restarting|install failed|refused|no newer build/.test(updateLog()), 180000, 'the install');
  say('update.log (N):\n' + updateLog().trim());
  check(settled && /installed: restarting/.test(updateLog()), 'the offer was taken and N+1 installed');
  check(JSON.stringify(served.taken()) === '["linux-x86_64-deb"]', `the .deb install took the .deb from a feed that offers both (downloaded: ${served.taken().join(', ') || 'nothing'})`);
  const back = await until(() => readVersion() === `version ${N1}`, 90000, 'N+1\'s start');
  check(back, `the app came back as ${readVersion() || 'nothing'} (read from the app)`);
  check(installedVersion(pkg) === `install ok installed|${N1}`, `dpkg says ${pkg} ${installedVersion(pkg)}`);
  await until(() => nExit !== null, 20000, 'N\'s own process to end');
  check(nExit === 0, `N's own process ended with ${nExit} after the relaunch`);
  const calls = existsSync(roadLog) ? readFileSync(roadLog, 'utf8').trim() : '';
  say(`the road the install took (each call and its exit, in order):\n${calls || '(no call reached a stand-in)'}`);
  check(/ sudo dpkg -i /.test(calls) && / sudo exited 0/.test(calls), 'the install ran dpkg -i through sudo and it exited 0');
  await sleep(6000);
  picture('deb-update-2-n1-running.png');
  await until(() => (updateLog().match(/checking /g) || []).length >= 2 && /no newer build/.test(updateLog()), 60000, 'N+1\'s own check');
  check((updateLog().match(/no newer build/g) || []).length >= 1, 'N+1 asked the feed and found nothing newer');
  const left = leftovers().filter(p => !before.has(p));
  check(left.length === 0, `nothing of the download left in the system's temp, the cache or beside the program${left.length ? ': ' + left.join(', ') : ''}`);
  // N+1 closed through the gate, as a person closes it
  const ours = () => readdirSync('/proc').filter(p => /^\d+$/.test(p) && Number(p) !== process.pid).filter(p => { try { return readFileSync(`/proc/${p}/environ`, 'utf8').split('\0').includes(`OW_DESKTOP_DATA_DIR=${data}`); } catch { return false; } }).map(Number);
  const withWindow = ours().map(pid => ({ pid, wins: sh('xdotool', ['search', '--onlyvisible', '--pid', String(pid)]).stdout.split(/\s+/).filter(Boolean) })).find(p => p.wins.length);
  say(`N+1's process: ${withWindow ? `${withWindow.pid}, windows ${withWindow.wins.join(', ')}, its program ${bash('readlink "/proc/$1/exe"', String(withWindow.pid)).stdout.trim()}` : 'not found'}`);
  if (withWindow) {
    sh('python3', [join(DESKTOP, 'walk', 'lib', 'x.py'), 'close', withWindow.wins[0]]);
    const gone = await until(() => { try { process.kill(withWindow.pid, 0); return false; } catch { return true; } }, 30000, 'N+1 to end');
    check(gone, 'N+1 ended at its close (WM_DELETE_WINDOW)');
    await sleep(2000);
    const still = ours();
    check(still.length === 0, `nothing of this run still running${still.length ? ': ' + still.join(', ') : ''}`);
    for (const p of still) { try { process.kill(p, 'SIGKILL'); } catch { /* gone */ } }
  } else check(false, 'N+1 found');
  say('requests at the feed:', served.seen.map(r => r.url));
  served.close();
}

if (phase === 'remove') {
  const { pkg, files, updateData } = state();
  // what the person made and what the app keeps for them: the walk's home folders (its worlds),
  // the data folders the walk and the update used, the app's own folders under the home folder
  const runs = join(process.env.RUNNER_TEMP || tmpdir(), 'walk-runs');
  const kept = [
    ...(existsSync(runs) ? readdirSync(runs).filter(n => /^(home|data)-/.test(n)).map(n => join(runs, n)) : []),
    ...(updateData ? [updateData] : []),
    ...['.local/share', '.cache', '.config'].map(d => join(homedir(), d, 'com.onlyworlds.desktop')),
  ];
  const count = (p) => (existsSync(p) ? bash('find "$1" -type f | wc -l', p).stdout.trim() : 'absent');
  const worlds = (p) => (existsSync(join(p, 'onlyworlds-atlas')) ? readdirSync(join(p, 'onlyworlds-atlas')).join(', ') : '');
  const beforeCounts = Object.fromEntries(kept.map(p => [p, count(p)]));
  say('before the removal:', kept.map(p => `${p}: ${beforeCounts[p]} files${worlds(p) ? ' (worlds: ' + worlds(p) + ')' : ''}`).join('; '));
  const r = sh('sudo', ['DEBIAN_FRONTEND=noninteractive', 'apt-get', 'remove', '-y', pkg]);
  writeFileSync(join(EVIDENCE, 'deb-remove-apt.log'), r.stdout + r.stderr);
  check(r.status === 0, `apt-get remove ${pkg}: exit ${r.status}`);
  say(`dpkg now: ${installedVersion(pkg) || 'no record'}`);
  const stay = files.filter(f => existsSync(f));
  check(stay.length === 0, `every file the package installed is gone (${files.length} files${stay.length ? '; still there: ' + stay.join(', ') : ''})`);
  for (const p of kept) {
    const after = count(p);
    if (beforeCounts[p] === 'absent') say(`${p}: absent before and after`);
    else check(after === beforeCounts[p], `${p} stays: ${after} files (${beforeCounts[p]} before)${worlds(p) ? ', worlds ' + worlds(p) : ''}`);
  }
  say(`what apt says it left (config files, folders not empty): ${(r.stdout.match(/^dpkg: warning: .*$/gm) || []).join(' | ') || 'nothing'}`);
}

if (phase === 'pkexec') {
  const USER = 'owwalk';
  const AGENT = '/usr/lib/policykit-1-gnome/polkit-gnome-authentication-agent-1';
  const password = process.env.OW_WALK_PASSWORD;
  if (!password || !existsSync(AGENT)) { say(`refused: ${!password ? 'OW_WALK_PASSWORD is not set' : AGENT + ' is not installed'}`); process.exit(1); }
  // N installed again, as root (the road starts from N, whatever the steps before left)
  const copy = join(tmpdir(), `OnlyWorlds_${N}_amd64.deb`);
  writeFileSync(copy, readFileSync(debOf(N)));
  chmodSync(copy, 0o644);
  const back = sh('sudo', ['dpkg', '-i', copy]);
  rmSync(copy);
  const pkg = PKG();
  check(back.status === 0 && installedVersion(pkg) === `install ok installed|${N}`, `N installed for this road: dpkg says ${pkg} ${installedVersion(pkg)}`);
  const bin = sh('dpkg', ['-L', pkg]).stdout.split('\n').find(f => f.startsWith('/usr/bin/'));
  // the test user: an administrator in polkit's sense (the sudo group, Ubuntu's AdminIdentities),
  // its password given to chpasswd on its input, never on a command line or in a log
  if (sh('id', [USER]).status !== 0) sh('sudo', ['useradd', '-m', '-s', '/bin/bash', '-G', 'sudo', USER]);
  const pw = sh('sudo', ['chpasswd'], { input: `${USER}:${password}\n` });
  check(pw.status === 0, `the test user ${USER}: groups ${sh('id', ['-nG', USER]).stdout.trim()}; its password set (${pw.status === 0 ? 'chpasswd exit 0' : 'chpasswd failed'})`);
  const xh = sh('xhost', [`+SI:localuser:${USER}`]);
  say(`the display ${process.env.DISPLAY} opened to ${USER}: xhost exit ${xh.status} ${(xh.stdout + xh.stderr).trim()}`);
  say(`polkit: ${sh('dpkg-query', ['-W', '-f=${Version}', 'policykit-1']).stdout.trim()}, polkitd ${sh('systemctl', ['is-active', 'polkit']).stdout.trim()}; the agent: ${AGENT}; admin identities: ${bash('cat /etc/polkit-1/localauthority.conf.d/*.conf 2>/dev/null | grep -i "^AdminIdentities" | tr "\\n" " "').stdout.trim()}`);
  // one folder the test user can reach: the stand-ins, the data folder, the session's files
  const shared = mkdtempSync(join('/tmp', `ow-pkexec-${ANSWER}-`));
  chmodSync(shared, 0o777);
  const { road, roadLog, roads } = makeRoad(join(shared, 'road'));
  chmodSync(road, 0o777);
  writeFileSync(roadLog, '');
  chmodSync(roadLog, 0o666);
  say(`the updater's roads for the test user: ${Object.entries(roads).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  const data = join(shared, 'data');
  mkdirSync(data);
  chmodSync(data, 0o777);
  const versionFile = join(data, 'version.txt');
  const readVersion = () => (existsSync(versionFile) ? readFileSync(versionFile, 'utf8').trim() : '');
  const updateLog = () => (existsSync(join(data, 'update.log')) ? readFileSync(join(data, 'update.log'), 'utf8') : '');
  const served = await serveFeed(N1, { 'linux-x86_64-appimage': appImageOf(N1), 'linux-x86_64-deb': debOf(N1) });
  // the display's cookie too, in a file of the run's own (the display is the run's xvfb-run)
  const cookie = join(shared, 'xauth');
  const xa = bash('xauth extract "$1" "$DISPLAY"', cookie);
  if (existsSync(cookie)) chmodSync(cookie, 0o644);
  say(`the display's cookie for ${USER}: xauth extract exit ${xa.status}${xa.stderr.trim() ? ' ' + xa.stderr.trim() : ''}`);
  const vars = { PATH: `${road}:/usr/local/bin:/usr/bin:/bin`, DISPLAY: process.env.DISPLAY, XAUTHORITY: cookie, OW_DESKTOP_DATA_DIR: data, OW_DESKTOP_VERSION_FILE: versionFile, OW_DESKTOP_UPDATE_FEED: served.url, OW_DESKTOP_OPEN_LOG_ONLY: '1', NO_AT_BRIDGE: '1' };
  // OK: the test build's own press answers the offer; Cancel: the offer's own dialog, pressed by keys
  if (ANSWER === 'ok') vars.OW_DESKTOP_UPDATE_PRESS = 'restart';
  writeFileSync(join(shared, 'app.env'), Object.entries(vars).map(([k, v]) => `${k}='${v}'`).join('\n') + '\n');
  // the session: logind's (systemd-run with PAM's login stack), its own D-Bus, the agent in it, then
  // the app, run from its installed path; the session stays while any of its programs runs
  writeFileSync(join(shared, 'session.sh'), [
    '#!/usr/bin/env bash',
    `cd "${shared}"`,
    `{ echo "$(whoami) session ${'$'}{XDG_SESSION_ID:-none} class ${'$'}{XDG_SESSION_CLASS:-none}"; cat /proc/self/cgroup; } >session.txt 2>&1`,
    // the session's own variables (the display, its cookie, the app's) before anything in it starts
    'set -a; . ./app.env; set +a',
    'exec dbus-run-session -- bash -c \'',
    `  "${AGENT}" >agent.log 2>&1 &`,
    '  sleep 3',
    '  echo "the agent: pid $! $(ps -o comm= -p $!)" >>session.txt',
    `  "${bin}" >>app.log 2>&1 &`,
    // by the program's name (pgrep -x), never -f: this script's own text names the program too
    `  sleep 5; while pgrep -u "$(id -u)" -x "${bin.split('/').pop().slice(0, 15)}" >/dev/null; do sleep 1; done`,
    '\'',
    '',
  ].join('\n'));
  chmodSync(join(shared, 'session.sh'), 0o755);
  const unit = `ow-pkexec-${ANSWER}-${process.pid}`;
  const started = sh('sudo', ['systemd-run', `--uid=${USER}`, '-p', 'PAMName=login', `--unit=${unit}`, '--collect', '--', join(shared, 'session.sh')]);
  say(`the session: ${(started.stdout + started.stderr).trim()}`);
  // the app's visible windows (X reads _NET_WM_PID whoever runs it), the largest first: its main window
  const appWindows = () => appPids().flatMap(p => sh('xdotool', ['search', '--onlyvisible', '--pid', String(p)]).stdout.split(/\s+/).filter(Boolean))
    .map(id => { const [, , w, h] = sh('python3', [join(DESKTOP, 'walk', 'lib', 'x.py'), 'geometry', id]).stdout.trim().split(/\s+/).map(Number); return { id, w, h, name: sh('xdotool', ['getwindowname', id]).stdout.trim() }; })
    .sort((a, b) => b.w * b.h - a.w * a.h);
  const appPids = () => bash('pgrep -u "$1" -x "$2" || true', USER, bin.split('/').pop().slice(0, 15)).stdout.split(/\s+/).filter(Boolean).map(Number);
  check(await until(() => readVersion() === `version ${N}`, 60000, 'N\'s start'), `N started as ${readVersion() || 'nothing'} (read from the app), run by ${USER}`);
  say(readFileSync(join(shared, 'session.txt'), 'utf8').trim());
  const nPids = appPids();
  await sleep(3000);
  picture(`deb-pkexec-${ANSWER}-1-n-running.png`);
  // the install asks for an administrator: the agent's dialog, found on the screen by its title, and
  // answered by a person's hand (the pointer in it, its keyboard focus, then keys by XTEST)
  const agentDialog = async (label, answer) => {
    let dialog = '';
    await until(() => { dialog = bash('xdotool search --onlyvisible --name "^Authenticate$" 2>/dev/null | head -1').stdout.trim(); return Boolean(dialog) || /install failed|refused|installed: restarting/.test(updateLog().split('installing ').pop()); }, 180000, 'the agent\'s dialog');
    check(Boolean(dialog), `${label}: the agent's dialog shows: window ${dialog || 'none'}, titled "${dialog ? sh('xdotool', ['getwindowname', dialog]).stdout.trim() : ''}"`);
    await sleep(1000);
    picture(`deb-pkexec-${ANSWER}-${label}-the-dialog.png`);
    if (!dialog) return;
    sh('xdotool', ['mousemove', '--window', dialog, '40', '40']);
    sh('xdotool', ['windowfocus', dialog]);
    await sleep(500);
    if (answer === 'ok') {
      sh('xdotool', ['type', '--delay', '40', '--file', '-'], { input: password });
      await sleep(400);
      picture(`deb-pkexec-${ANSWER}-${label}-typed.png`);
      sh('xdotool', ['key', 'Return']);
      say(`${label}: the password typed into the dialog and Return pressed`);
    } else {
      sh('xdotool', ['key', 'Escape']);
      say(`${label}: Escape pressed in the dialog`);
    }
  };
  // the shell's own offer: a window of the app's titled "OnlyWorlds" beside its main window (the
  // largest, shown) and not there before, with its text as the app logged it when it showed it
  // ("offer shown: …" in update.log)
  const shellDialog = async (label, before, offers) => {
    let found = null;
    await until(() => {
      if ((updateLog().match(/^offer shown: /gm) || []).length < offers) return false;
      const ws = appWindows();
      found = ws[0] && ws[0].w > 600 ? ws.slice(1).find(w => !before.includes(w.id) && w.name === 'OnlyWorlds') ?? null : null;
      return Boolean(found);
    }, 60000, `the shell's dialog (${label})`);
    const text = (updateLog().match(/^offer shown: (.*)$/gm) || [])[offers - 1]?.slice('offer shown: '.length) ?? '';
    say(`${label}: the shell's dialog: ${found ? `window ${found.id} "${found.name}" ${found.w}x${found.h}` : 'none'}; its text: ${text}`);
    if (!found) say(`${label}: the app's windows: ${appWindows().map(w => `${w.id} "${w.name}" ${w.w}x${w.h}`).join(', ') || 'none'}`);
    // the virtual display runs no window manager, which would keep a dialog above the window it
    // belongs to: the main window shown again can cover it there, so it is raised for the picture
    if (found) sh('xdotool', ['windowraise', found.id]);
    await sleep(800);
    picture(`deb-pkexec-${ANSWER}-${label}.png`);
    return { win: found, text };
  };
  // a button of the shell's dialog pressed by keys: its default is Later (the no), focused when it
  // shows; Tab moves the focus to Restart to update; space presses the focused button
  const press = async (win, keys) => {
    sh('xdotool', ['mousemove', '--window', win.id, '20', '20']);
    sh('xdotool', ['windowfocus', win.id]);
    await sleep(400);
    for (const k of keys) { sh('xdotool', ['key', k]); await sleep(300); }
  };
  if (ANSWER === 'ok') {
    await until(() => /pressed: restart/.test(updateLog()), 60000, 'the press');
    await agentDialog('2', 'ok');
    say(`update.log until the dialog's answer:\n${updateLog().trim()}`);
    check(await until(() => /installed: restarting|install failed/.test(updateLog()), 90000, 'the install'), 'the install settled');
    check(/installed: restarting/.test(updateLog()), 'the offer was taken and N+1 installed');
    check(await until(() => readVersion() === `version ${N1}`, 90000, 'N+1\'s start'), `the app came back as ${readVersion() || 'nothing'} (read from the app)`);
    check(installedVersion(pkg) === `install ok installed|${N1}`, `dpkg says ${pkg} ${installedVersion(pkg)}`);
    check(await until(() => nPids.every(p => !appPids().includes(p)), 20000, 'N to end'), `N's process (${nPids.join(', ')}) ended after the relaunch; N+1's: ${appPids().join(', ')}`);
    await sleep(6000);
    picture(`deb-pkexec-${ANSWER}-4-n1-running.png`);
    const calls = readFileSync(roadLog, 'utf8').trim();
    say(`the road the install took (each call and its exit, in order):\n${calls || '(no call reached a stand-in)'}`);
    check(/ pkexec dpkg -i /.test(calls) && / pkexec exited 0/.test(calls), 'the install ran dpkg -i through pkexec and it exited 0');
    check(!/ sudo /.test(calls), 'sudo was never called');
    check(/no newer build/.test(updateLog()) || await until(() => /no newer build/.test(updateLog()), 60000, 'N+1\'s own check'), 'N+1 asked the feed and found nothing newer');
    check(served.taken().includes('linux-x86_64-deb') && !served.taken().includes('linux-x86_64-appimage'), `the .deb install took the .deb (downloaded: ${served.taken().join(', ')})`);
  } else {
    // 1. the offer, pressed by hand: Restart to update
    // (no windows set aside: the offer may already show by now, a few seconds after the start)
    const first = await shellDialog('2-the-offer', [], 1);
    check(Boolean(first.win), 'the offer shows as the shell\'s dialog');
    if (first.win) await press(first.win, ['Tab', 'space']);
    check(await until(() => /pressed: restart/.test(updateLog()), 20000, 'the press'), `Restart to update pressed (update.log: ${(updateLog().match(/^pressed: .*$/m) || ['no press'])[0]})`);
    // 2. the agent's dialog, cancelled
    await agentDialog('3', 'cancel');
    await until(() => /install failed/.test(updateLog()), 60000, 'the install to fail');
    const failed = readFileSync(roadLog, 'utf8').trim();
    say(`the road the install took (each call and its exit, in order):\n${failed}`);
    say(`the Cancel road, read: pkexec ${(failed.match(/ pkexec exited (\d+)/) || [])[1] ?? 'not called'}; zenity ${/ zenity /.test(failed) ? 'called' : roads.zenity === 'absent' ? 'absent' : 'not called'}; kdialog ${/ kdialog /.test(failed) ? 'called' : roads.kdialog === 'absent' ? 'absent' : 'not called'}; sudo ${(failed.match(/ sudo exited (\d+)/) || [])[1] ? 'exited ' + failed.match(/ sudo exited (\d+)/)[1] : 'not called'}; the app's line: ${(updateLog().match(/^install failed.*$/m) || ['none'])[0]}`);
    // 3. the offer again, its reason first (R1): the shell's dialog, read by its text
    const again = await shellDialog('4-the-offer-again', [], 2);
    const want = `The update did not install, so the app did not restart. OnlyWorlds ${N1} is ready.`;
    check(Boolean(again.win) && again.text.startsWith(want), `the offer shows again with its reason first ("${want} …"): ${again.text || 'no second offer'}`);
    check(/waiting: the install did not finish; the offer stands/.test(updateLog()), 'the app logged that the offer stands');
    if (ANSWER === 'retry') {
      // 4. Restart to update on the offer shown again: the kept update, installed through the
      // agent's dialog again (the password and OK), and N+1 back by the app's own relaunch
      if (again.win) await press(again.win, ['Tab', 'space']);
      check(await until(() => (updateLog().match(/^pressed: restart$/gm) || []).length >= 2, 20000, 'the second press'), `Restart to update pressed on the offer again (update.log: ${(updateLog().match(/^pressed: .*$/gm) || ['no press']).pop()})`);
      await agentDialog('5', 'ok');
      check(await until(() => /installed: restarting/.test(updateLog()), 90000, 'the second install'), 'the second install succeeded: installed: restarting');
      check(await until(() => readVersion() === `version ${N1}`, 90000, 'N+1\'s start'), `the app came back as ${readVersion() || 'nothing'} (read from the app)`);
      check(installedVersion(pkg) === `install ok installed|${N1}`, `dpkg says ${pkg} ${installedVersion(pkg)}`);
      check(await until(() => nPids.every(p => !appPids().includes(p)), 20000, 'N to end'), `N's process (${nPids.join(', ')}) ended after the relaunch; N+1's: ${appPids().join(', ')}`);
      const calls = readFileSync(roadLog, 'utf8').trim();
      const second = calls.slice(failed.length).trim();
      say(`the road of the second install:\n${second}`);
      check(/ pkexec dpkg -i /.test(second) && / pkexec exited 0/.test(second) && !/ sudo /.test(second), 'the second install ran dpkg -i through pkexec, exit 0, no sudo');
      await until(() => /no newer build/.test(updateLog()), 60000, 'N+1\'s own check');
      check(/no newer build/.test(updateLog()), 'N+1 asked the feed and found nothing newer');
      await sleep(4000);
      picture(`deb-pkexec-${ANSWER}-6-n1-running.png`);
      const deb = served.taken().filter(k => k === 'linux-x86_64-deb').length;
      check(deb === 1 && !served.taken().includes('linux-x86_64-appimage'), `the .deb downloaded once, its bytes kept through the failed install (downloads: ${served.taken().join(', ')})`);
      say(`update.log:\n${updateLog().trim()}`);
    } else {
    // 4. Later
    if (again.win) await press(again.win, ['space']);
    check(await until(() => /pressed: later/.test(updateLog()), 20000, 'the press'), `Later pressed (update.log: ${(updateLog().match(/^pressed: .*$/gm) || ['no press']).pop()})`);
    await sleep(3000);
    picture(`deb-pkexec-${ANSWER}-5-after-later.png`);
    // 5. N still N, and whole
    const running = appPids();
    const main = appWindows()[0];
    check(nPids.length > 0 && nPids.every(p => running.includes(p)) && Boolean(main) && main.w > 600, `N keeps running, the same process (${running.join(', ')}), its window shown (${main ? `"${main.name}" ${main.w}x${main.h}` : 'none'})`);
    check(readVersion() === `version ${N}` && installedVersion(pkg) === `install ok installed|${N}`, `N is still N: ${readVersion()}, dpkg ${installedVersion(pkg)}`);
    check(readdirSync('/tmp').filter(n => /^tauri_deb_update/.test(n)).length === 0, 'nothing of the failed install left in /tmp');
    // 6. the person's own close: the update put off with Later installs now (install_on_close), the
    // agent's dialog again, the password and OK; the app stays closed, as built
    if (main) sh('python3', [join(DESKTOP, 'walk', 'lib', 'x.py'), 'close', main.id]);
    say('the person\'s close (WM_DELETE_WINDOW on the main window)');
    await agentDialog('6', 'ok');
    check(await until(() => /installing .* at the close/.test(updateLog()), 30000, 'the install at the close'), 'the install at the close started');
    check(await until(() => appPids().length === 0, 90000, 'the app to end'), 'the app ended after the install at its close');
    const calls = readFileSync(roadLog, 'utf8').trim();
    const second = calls.slice(failed.length).trim();
    say(`the road of the install at the close:\n${second}`);
    check(/ pkexec dpkg -i /.test(second) && / pkexec exited 0/.test(second) && !/ sudo /.test(second), 'the install at the close ran dpkg -i through pkexec, exit 0, no sudo');
    check(installedVersion(pkg) === `install ok installed|${N1}`, `dpkg says ${pkg} ${installedVersion(pkg)}`);
    // 7. the next start, N+1, from its installed path, in a session of its own
    const again2 = sh('sudo', ['systemd-run', `--uid=${USER}`, '-p', 'PAMName=login', `--unit=${unit}-2`, '--collect', '--', join(shared, 'session.sh')]);
    say(`the next start: ${(again2.stdout + again2.stderr).trim()}`);
    check(await until(() => readVersion() === `version ${N1}`, 60000, 'N+1\'s start'), `the next start is ${readVersion() || 'nothing'} (read from the app)`);
    await until(() => /no newer build/.test(updateLog()), 60000, 'N+1\'s own check');
    check(/no newer build/.test(updateLog()), 'N+1 asked the feed and found nothing newer');
    await sleep(4000);
    picture(`deb-pkexec-${ANSWER}-7-n1-running.png`);
    const deb = served.taken().filter(k => k === 'linux-x86_64-deb').length;
    check(deb === 1 && !served.taken().includes('linux-x86_64-appimage'), `the .deb downloaded once, its bytes kept through the failed install (downloads: ${served.taken().join(', ')})`);
    say(`update.log:\n${updateLog().trim()}`);
    }
  }
  const tmpLeft = readdirSync('/tmp').filter(n => /^tauri_deb_update/.test(n));
  const cacheLeft = bash('sudo ls -1 "$1" 2>/dev/null | grep "^tauri_deb_update" || true', `/home/${USER}/.cache`).stdout.trim();
  check(tmpLeft.length === 0 && !cacheLeft, `nothing of the download left in /tmp or the test user's cache${tmpLeft.length || cacheLeft ? ': ' + [...tmpLeft, cacheLeft].filter(Boolean).join(', ') : ''}`);
  // the end: N+1 closed as a person closes it, then the session's units stopped
  const last = appWindows()[0];
  if (last) sh('python3', [join(DESKTOP, 'walk', 'lib', 'x.py'), 'close', last.id]);
  check(await until(() => appPids().length === 0, 30000, 'N+1 to end'), 'N+1 ended at its close (WM_DELETE_WINDOW)');
  sh('sudo', ['systemctl', 'stop', `${unit}-2`]);
  sh('sudo', ['systemctl', 'stop', unit]);
  for (const f of ['agent.log', 'app.log', 'session.txt']) if (existsSync(join(shared, f))) writeFileSync(join(EVIDENCE, `deb-pkexec-${ANSWER}-${f.replace('.txt', '.log')}`), readFileSync(join(shared, f)));
  say('requests at the feed:', served.seen.map(r => r.url));
  served.close();
}

say(`${phase}${ANSWER ? ' ' + ANSWER : ''}: ${fail ? 'FAILED' : 'every check held'}`);
process.exit(fail);

/**
 * The stand-ins for the updater's roads (pkexec, then zenity or kdialog, then sudo): each one the
 * system has is reached through a stand-in first on the PATH that writes its call and its exit,
 * then runs the real one with the same arguments and input.
 */
function makeRoad(road) {
  mkdirSync(road, { recursive: true });
  const roadLog = join(road, 'calls.log');
  writeFileSync(join(road, 'stand-in'), [
    '#!/bin/bash',
    'name="$(basename "$0")"',
    'real=""',
    'IFS=: read -ra dirs <<<"$PATH"',
    `for d in "\${dirs[@]}"; do [ "$d" = "${road}" ] && continue; [ -x "$d/$name" ] && { real="$d/$name"; break; }; done`,
    `echo "$(date +%T.%N) $name $*" >>"${roadLog}"`,
    '"$real" "$@"',
    's=$?',
    `echo "$(date +%T.%N) $name exited $s" >>"${roadLog}"`,
    'exit $s',
    '',
  ].join('\n'));
  chmodSync(join(road, 'stand-in'), 0o755);
  const roads = {};
  for (const n of ['pkexec', 'zenity', 'kdialog', 'sudo']) {
    const where = bash('command -v "$1" || true', n).stdout.trim();
    roads[n] = where || 'absent';
    if (where) symlinkSync(join(road, 'stand-in'), join(road, n));
  }
  return { road, roadLog, roads };
}

function picture(name) {
  const r = sh('import', ['-window', 'root', join(EVIDENCE, name)]);
  say(`picture ${name}: ${r.status === 0 ? 'taken' : 'FAILED'}`);
}
