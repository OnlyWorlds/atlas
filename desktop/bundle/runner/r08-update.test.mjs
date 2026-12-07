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
  verb, bridge, sameFiles, clean, alive, waitFor, sleep, feed, postClose, UPDATED,
} from './lib.mjs';

beforeEach(clean);
after(clean);
const APP = join(INSTALL, 'OnlyWorlds-test.exe');
const sig = (v) => readFileSync(join(PAIR, `OnlyWorlds_${v}_x64-setup.exe.sig`), 'utf8');

/** N running hidden, its service on the test app's own pipe and data folder, a bridge on them, the feed offering N+1. */
async function startN(press) {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  const data = join(LOCAL, `ow-r08-${press}`);
  rmSync(data, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });
  const svcEnv = { ...process.env, OW_SERVICE_NO_TRAY: '1', OW_SERVICE_PIPE: 'desktop-test', OW_SERVICE_DATA_DIR: join(data, 'service') };
  const f = await feed(readFileSync(pairInstaller(N1)), sig(N1));
  const vfile = join(data, 'version.txt');
  const app = spawn(APP, [], { env: { ...svcEnv, OW_DESKTOP_HIDDEN: '1', OW_DESKTOP_DATA_DIR: data, OW_DESKTOP_UPDATE_FEED: f.url, OW_DESKTOP_UPDATE_PRESS: press, OW_DESKTOP_VERSION_FILE: vfile }, stdio: 'ignore' });
  await waitFor(() => verb(['status'], { env: svcEnv }).json?.state === 'on', 60000, 'the app\'s service');
  const br = await bridge(`r08-${press}`, { env: svcEnv });
  return { data, svcEnv, f, vfile, app, br };
}

test('B8: Restart: after the close gate, the app and the service are N+1, on the test app\'s pipe and data folder; the bridge is told', async () => {
  const s = await startN('restart');
  try {
    await waitFor(() => existsSync(s.vfile) && readFileSync(s.vfile, 'utf8').trim() === `version ${N1}`, 300000, 'N+1 started again');
    assert.ok(sameFiles(INSTALL, join(PAIR, `service-${N1}`)), 'the service\'s files are N+1\'s');
    await waitFor(() => verb(['status'], { env: s.svcEnv }).json?.version === N1, 60000, 'the service answering N+1 on desktop-test');
    const r = await s.br.request('tools/call', { name: 'list_worlds', arguments: {} });
    assert.deepEqual(r.result?.content, [{ type: 'text', text: UPDATED }]);
  } finally {
    s.f.close();
    for (const line of spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq '${APP}' } | % { $_.ProcessId }`], { encoding: 'utf8' }).stdout.split(/\s+/).filter(Boolean)) {
      try { process.kill(Number(line)); } catch { /* gone */ }
    }
    verb(['quit'], { env: s.svcEnv });
    s.br.close();
  }
});

test('B8: Later: nothing changes until the app is closed; then the files are N+1\'s, the app is not started again, the service by §2b\'s rule', async () => {
  const s = await startN('later');
  try {
    await waitFor(() => existsSync(join(s.data, 'update.log')) && readFileSync(join(s.data, 'update.log'), 'utf8').includes('pressed: later'), 120000, 'Later');
    await sleep(5000);
    assert.ok(sameFiles(INSTALL, join(PAIR, `service-${N}`)), 'nothing changed before the close');
    assert.ok(postClose(s.app.pid) > 0, "the app's window closed as a person closes it");
    await waitFor(() => sameFiles(INSTALL, join(PAIR, `service-${N1}`)), 300000, 'N+1\'s files after the close');
    await sleep(5000);
    assert.equal(alive(s.app.pid), false);
    const apps = spawnSync('powershell', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq '${APP}' }).Count`], { encoding: 'utf8' }).stdout.trim();
    assert.equal(apps, '0', 'the app is not started again');
    // the hook found the service running before: it is running again, N+1
    await waitFor(() => verb(['status'], { env: s.svcEnv }).json?.version === N1, 60000, 'the service running again, N+1');
  } finally {
    s.f.close();
    verb(['quit'], { env: s.svcEnv });
    s.br.close();
  }
});
