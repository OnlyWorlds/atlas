// B7b on the runner (the bundle job, §3, §2f's table): "uninstall first". N's uninstaller run silent
// as the template's reinstall page runs it (`/S _?=<dir>`, `_?=` last, no /UPDATE), then N+1's
// installer `/S`. The connections come back for that upgrade only, and the service only if it was
// running. The verbs alone (dropped, failed, past the hour) are bundle/test/b07b-verbs.test.mjs.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, writeFileSync, join, INSTALL, EXE, DATA, N, N1, pairInstaller, runInstaller, uninstall, tidyAfterInPlace, verb, state,
  launchAndWait, plantStandIns, connectedAt, holds, CODEX, DESKTOP_ROAMING, clean, read, sleep, quitAndWait, nothingLeftRunning,
} from './lib.mjs';

beforeEach(clean);
after(clean);
const reconnect = join(DATA, 'reconnect.json');

async function uninstallFirst({ running, apps = ['codex', 'claude-desktop'], box = false }) {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  plantStandIns({ apps });
  if (running) await launchAndWait();
  assert.equal(uninstall(box ? ['/S', '/OWDELETEDATA'] : ['/S']), 0, 'N uninstalled as the reinstall page runs it');
  tidyAfterInPlace();
  assert.equal(runInstaller(pairInstaller(N1)), 0, 'N+1 installed');
}

test('B7b: two AI apps connected, the service running: both connected again, the file gone, N+1 running', async () => {
  await uninstallFirst({ running: true });
  assert.ok(connectedAt(EXE), 'both stand-ins hold onlyworlds-local naming the installed service');
  assert.equal(existsSync(reconnect), false, 'reconnect.json is gone');
  assert.equal(state(), 'on');
  assert.equal(verb(['status']).json.version, N1);
});

test('B7b: the same with no service running before: none afterwards', async () => {
  await uninstallFirst({ running: false });
  assert.ok(connectedAt(EXE));
  await sleep(3000);
  assert.equal(state(), 'not_running');
});

test('B7b: no AI app connected and the service running: the file still written, and N+1 running after', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  plantStandIns({ apps: [] });
  await launchAndWait();
  assert.equal(uninstall(['/S']), 0);
  tidyAfterInPlace();
  const f = JSON.parse(read(reconnect));
  assert.deepEqual(f.clients, []);
  assert.equal(f.service_running, true);
  assert.equal(runInstaller(pairInstaller(N1)), 0);
  assert.equal(state(), 'on');
  assert.equal(verb(['status']).json.version, N1);
});

test('B7b: a file past the hour is removed unread: nothing reconnected or launched', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  plantStandIns();
  await launchAndWait();
  assert.equal(uninstall(['/S']), 0);
  tidyAfterInPlace();
  const f = JSON.parse(read(reconnect));
  f.written = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  writeFileSync(reconnect, JSON.stringify(f));
  assert.equal(runInstaller(pairInstaller(N1)), 0);
  assert.equal(existsSync(reconnect), false);
  for (const p of [CODEX, DESKTOP_ROAMING]) assert.equal(holds(p), false, `${p} not reconnected`);
  await sleep(3000);
  assert.equal(state(), 'not_running', 'not launched');
});

test('B7b: with the box ticked, nothing is reconnected', async () => {
  await uninstallFirst({ running: true, box: true });
  for (const p of [CODEX, DESKTOP_ROAMING]) assert.equal(holds(p), false, `${p} not reconnected`);
  assert.equal(existsSync(reconnect), false);
  // R14 (the runner's ninth run): clean() stopped an onlyworlds-service.exe this case left. It ends
  // what it started and waits: the service quit if one answers, then nothing left in the install folder
  if (state() !== 'not_running') await quitAndWait();
  await nothingLeftRunning();
});
