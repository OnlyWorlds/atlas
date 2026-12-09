// B8 on the runner (the bundle job, §3, §2d): one update moves the app and the service. The pair's N
// installed and running hidden, its service and a stand-in bridge; the service's pipe and data
// switches set in the test app's own environment to the test app's own defaults (`desktop-test`, and
// <OW_DESKTOP_DATA_DIR>\service), so the installer the updater starts, the hooks' verbs and the
// service they start again all inherit them. A local feed offers N+1.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  spawn, existsSync, readFileSync, mkdirSync, rmSync, join, LOCAL, INSTALL, EXE, PAIR, N, N1, pairInstaller, runInstaller,
  verb, bridge, sameFiles, clean, alive, waitFor, sleep, feed, postClose, UPDATED, removeFolder, exitedWithin, nothingLeftRunning } from './lib.mjs';

beforeEach(clean);
after(clean);
const APP = join(INSTALL, 'OnlyWorlds-test.exe');
const sig = (v) => readFileSync(join(PAIR, `OnlyWorlds_${v}_x64-setup.exe.sig`), 'utf8');

/** N running hidden, its service on the test app's own pipe and data folder, a bridge on them, the feed offering N+1. */
async function startN(press) {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  const data = join(LOCAL, `ow-r08-${press}`);
  removeFolder(data);
  mkdirSync(data, { recursive: true });
  const svcEnv = { ...process.env, OW_SERVICE_NO_TRAY: '1', OW_SERVICE_PIPE: 'desktop-test', OW_SERVICE_DATA_DIR: join(data, 'service') };
  const f = await feed(readFileSync(pairInstaller(N1)), sig(N1));
  const vfile = join(data, 'version.txt');
  const app = spawn(APP, [], { env: { ...svcEnv, OW_DESKTOP_HIDDEN: '1', OW_DESKTOP_DATA_DIR: data, OW_DESKTOP_UPDATE_FEED: f.url, OW_DESKTOP_UPDATE_PRESS: press, OW_DESKTOP_VERSION_FILE: vfile }, stdio: 'ignore' });
  await waitFor(() => verb(['status'], { env: svcEnv }).json?.state === 'on', 60000, 'the app\'s service');
  const br = await bridge(`r08-${press}`, { env: svcEnv });
  return { data, svcEnv, f, vfile, app, br };
}


/** The app's processes now running from the install folder (N's, or N+1's started again), by pid. */
function appPids() {
  return spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq '${APP}' } | % { $_.ProcessId }`], { encoding: 'utf8' }).stdout.split(/\s+/).filter(Boolean).map(Number);
}

/**
 * Ends what startN started and waits for each to be gone (R14, the runner's ninth run: B8 Restart's
 * bridge, closed with no wait, was still running from the renamed-aside file when clean() came): the
 * app's processes, the service on the test app's pipe, the bridge, then nothing left in the install folder.
 */
async function endN(s) {
  const apps = appPids();
  for (const pid of apps) { try { process.kill(pid); } catch { /* gone */ } }
  verb(['quit'], { env: s.svcEnv });
  s.br.close();
  await exitedWithin(s.br.exited, s.br.pid, 'the stand-in bridge');
  await waitFor(() => apps.every((pid) => !alive(pid)), 30000, "the app's processes to end");
  await waitFor(() => verb(['status'], { env: s.svcEnv }).json?.state === 'not_running', 30000, 'the service on desktop-test to quit');
  await nothingLeftRunning();
}

/** A B8 case: N started, the case run, then endN, whose failure is the case's own only when the case passed. */
async function withN(press, body) {
  const s = await startN(press);
  let passed = false;
  try {
    await body(s);
    passed = true;
  } finally {
    s.f.close();
    try { await endN(s); } catch (e) {
      if (passed) throw e;
      console.log(`# after the failed case, its end too: ${e.message}`);
    }
  }
}

test('B8: Restart: after the close gate, the app and the service are N+1, on the test app\'s pipe and data folder; the bridge is told', () => withN('restart', async (s) => {
  await waitFor(() => existsSync(s.vfile) && readFileSync(s.vfile, 'utf8').trim() === `version ${N1}`, 300000, 'N+1 started again');
  assert.ok(sameFiles(INSTALL, join(PAIR, `service-${N1}`)), 'the service\'s files are N+1\'s');
  await waitFor(() => verb(['status'], { env: s.svcEnv }).json?.version === N1, 60000, 'the service answering N+1 on desktop-test');
  const r = await s.br.request('tools/call', { name: 'list_worlds', arguments: {} });
  assert.deepEqual(r.result?.content, [{ type: 'text', text: UPDATED }]);
}));

test('B8: Later: nothing changes until the app is closed; then the files are N+1\'s, the app is not started again, the service by §2b\'s rule', () => withN('later', async (s) => {
  await waitFor(() => existsSync(join(s.data, 'update.log')) && readFileSync(join(s.data, 'update.log'), 'utf8').includes('pressed: later'), 120000, 'Later');
  await sleep(5000);
  assert.ok(sameFiles(INSTALL, join(PAIR, `service-${N}`)), 'nothing changed before the close');
  assert.ok(postClose(s.app.pid) > 0, "the app's window closed as a person closes it");
  await waitFor(() => sameFiles(INSTALL, join(PAIR, `service-${N1}`)), 300000, 'N+1\'s files after the close');
  await sleep(5000);
  assert.equal(alive(s.app.pid), false);
  assert.equal(appPids().length, 0, 'the app is not started again');
  // the hook found the service running before: it is running again, N+1
  await waitFor(() => verb(['status'], { env: s.svcEnv }).json?.version === N1, 60000, 'the service running again, N+1');
}));
