// B3, B4, B4c (at an install) and B5 after B3, on the pair (the bundle job, §3): N installed, its
// service in each of three states, a stand-in bridge holding the program file; N+1's installer run
// `/S`. The pair's services are test builds: no tray icon (OW_SERVICE_NO_TRAY), every other path the
// runner user's own.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  spawn, existsSync, readdirSync, join, cpSync, LOCAL, INSTALL, EXE, PAIR, N, N1, SERVICE, ENV, pairInstaller, runInstaller,
  verb, state, servicePid, launchAndWait, bridge, sameFiles, plantStandIns, connectedAt, clean, alive, waitFor, versionOf,
  currentMeta, UPDATED, NOT_OURS, sleep,
} from './lib.mjs';

beforeEach(clean);
after(clean);
const svcN = join(PAIR, `service-${N}`);
const svcN1 = join(PAIR, `service-${N1}`);

test('B3 and B5: an upgrade quits the service, kills nothing, renames the held file aside and starts N+1; the old bridge says it is old', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  plantStandIns();
  await launchAndWait();
  const world = join(LOCAL, 'ow-r03-world');
  cpSync(join(SERVICE, 'test', 'fixtures', 'practice-world'), world, { recursive: true });
  assert.equal(verb(['hold', world]).json?.world?.state, 'ready');
  const br = await bridge('r03-bridge');
  const oldPid = servicePid();
  assert.ok(oldPid && alive(oldPid));

  assert.equal(runInstaller(pairInstaller(N1)), 0, 'N+1 installed, exit 0');
  assert.ok(sameFiles(INSTALL, svcN1), 'the service\'s files are N+1\'s');
  assert.equal(alive(oldPid), false, 'the old service is gone');
  assert.equal(alive(br.pid), true, 'the stand-in bridge was not ended');
  assert.ok(existsSync(EXE + '.old-1'), 'onlyworlds-service.exe.old-1');
  assert.equal(state(), 'on', 'running again');
  assert.equal(verb(['status']).json.version, N1);
  assert.ok(connectedAt(EXE), 'the AI app\'s entry names the same path');
  assert.equal(versionOf(EXE), N1, 'which now holds N+1');

  // B5 after B3: the old bridge, in each form of MCP
  for (const meta of [{}, { _meta: currentMeta('r03-current') }]) {
    const t = Date.now();
    const r = await br.request('tools/call', { name: 'list_worlds', arguments: {}, ...meta });
    assert.ok(Date.now() - t < 10000, 'inside 10 s');
    assert.notEqual(r.result?.content?.[0]?.text, NOT_OURS);
    assert.deepEqual(r.result?.content, [{ type: 'text', text: UPDATED }], JSON.stringify(r));
    const rr = await br.request('resources/read', { uri: 'onlyworlds://worlds', ...meta });
    assert.equal(rr.error?.code, -32000);
    assert.equal(rr.error?.data?.code, 'updated');
    assert.ok((await br.request('tools/list', { ...meta })).result?.tools?.length > 0);
  }
  const rec = verb(['record', '--limit', '500']).json.lines;
  // the new service's record starts at its own start: no AI app but the old bridge has called
  assert.ok(!rec.some((l) => l.kind === 'connection' && l.what === 'connected'), 'no connected line for the old bridge: ' + JSON.stringify(rec));
  br.close();
  await br.exited;
});

test('B4: a kept Stop stays kept: running afterwards, and stopped', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  await launchAndWait();
  verb(['stop']);
  await waitFor(() => state() === 'stopped', 10000, 'stopped');
  assert.equal(runInstaller(pairInstaller(N1)), 0);
  assert.equal(state(), 'stopped', 'running, and its status reads stopped');
  assert.equal(verb(['status']).json.version, N1);
});

test('B4: with no service running before, none afterwards', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  assert.equal(state(), 'not_running');
  assert.equal(runInstaller(pairInstaller(N1)), 0);
  await sleep(3000);
  assert.equal(state(), 'not_running');
});

test('B4c: the second rename failing after the first: the first renamed back, the install stops before the copy', async () => {
  assert.equal(runInstaller(pairInstaller(N)), 0);
  await launchAndWait();
  const br = await bridge('r04c-bridge');
  // node.exe held open with no delete sharing: its rename fails; the service's file, held by the
  // bridge's image, renames
  const holder = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${join(INSTALL, 'node.exe')}','Open','Read','Read'); Start-Sleep -Seconds 600`], { stdio: 'ignore' });
  await sleep(2000);
  try {
    assert.notEqual(runInstaller(pairInstaller(N1)), 0, 'the install stopped');
    assert.ok(sameFiles(INSTALL, svcN), 'N\'s files whole, under their own names, byte for byte');
    assert.deepEqual(readdirSync(INSTALL).filter((f) => /\.old-\d+$/.test(f)), [], 'nothing left renamed aside');
    assert.equal(state(), 'not_running', 'the service stopped');
  } finally {
    process.kill(holder.pid);
    br.close();
    await br.exited;
  }
});
