// The owner's runs at 6884b59e, as ruled (RULINGS-owner-runs.md): O-M1 (the tray's Start), O-S1 (a
// panic reaches service.log), O-S2 (no window on a direct start), O-N1 (the program's icon).
// Everything runs hidden: no icon, no menu, no dialog, no visible window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox, startService, copyWorld, hold, verb, cleanup, Bridge, alive, sleep, waitFor, servicePids, EXE, SERVICE } from '../lib/harness.mjs';

const log = (sb) => (existsSync(join(sb.data, 'service.log')) ? readFileSync(join(sb.data, 'service.log'), 'utf8') : '');

test("O-M1: the menu's Start, posted to the tray window after a Stop, starts the service and a call is answered", async () => {
  const sb = sandbox('o-m1-tray', { OW_SERVICE_TRAY_START: '1', OW_SERVICE_ASK: 'always' });
  try {
    const svc = await startService(sb);
    hold(sb, copyWorld(sb));
    const b = new Bridge(sb);
    await b.init('o-m1');
    const before = await b.tool('list_elements', { type: 'character', limit: 1 });
    assert.equal(before.result.isError, false);
    await b.close();
    assert.equal(verb(sb, ['stop']).code, 0);
    assert.equal(verb(sb, ['status']).json.state, 'stopped');
    // the switch posts the menu's Start command 300 ms after the Stop
    await waitFor(() => /the menu's Start command posted/.test(log(sb)), 10000, 'the posted Start');
    const on = await Promise.race([
      waitFor(() => verb(sb, ['status']).json?.state === 'on', 15000, 'the state on').then(() => true),
      svc.exited.then((code) => `the service ended (exit ${code})`),
    ]);
    assert.equal(on, true, String(on));
    assert.ok(alive(svc.pid), 'the service is still running');
    await waitFor(() => verb(sb, ['worlds']).json?.worlds?.[0]?.state === 'ready', 20000, 'the world ready again');
    const b2 = new Bridge(sb);
    await b2.init('o-m1-after');
    const after = await b2.tool('list_elements', { type: 'character', limit: 1 });
    assert.equal(after.result.isError, false, JSON.stringify(after));
    await b2.close();
    assert.ok(alive(svc.pid), 'the service is still running after the call');
  } finally {
    await cleanup(sb);
  }
});

test('O-S1: a panic leaves its message and place in service.log', async () => {
  const sb = sandbox('o-s1-panic', { OW_SERVICE_PANIC: '1' });
  try {
    const svc = await startService(sb, { wait: false });
    const code = await Promise.race([svc.exited, sleep(20000).then(() => 'still running')]);
    assert.notEqual(code, 'still running', 'the service should have ended by its panic');
    const text = log(sb);
    assert.match(text, /panic: test: a panic on purpose \(OW_SERVICE_PANIC\) at src[\\/]main\.rs:\d+:\d+/, text.slice(-2000));
  } finally {
    await cleanup(sb);
  }
});

const CONSOLE = join(SERVICE, 'out', 'test-tools', 'ow-console.exe');
const tool = (sb, args, timeout = 60000) => {
  const r = spawnSync(CONSOLE, args, { env: sb.env, encoding: 'utf8', timeout, windowsHide: true });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
};

test('O-S2: started in a console of its own, the service gives it up and has no window; a verb still prints in a shell', async () => {
  const sb = sandbox('o-s2-console');
  try {
    // a new console that no other process shares (a pseudo console: no window is ever shown)
    const r = tool(sb, ['start', '4000', EXE]);
    assert.equal(r.code, 0, r.err);
    const seen = JSON.parse(r.out.trim().split(/\r?\n/).pop());
    for (const pid of servicePids(sb)) sb.pids.add(pid);
    sb.pids.add(seen.pid);
    assert.equal(seen.alive, true, 'the service is running: ' + r.out);
    assert.equal(seen.attached, false, 'the service still holds its console: ' + r.out);
    assert.equal(seen.visible_windows, 0, 'a visible window of its own: ' + r.out);
    assert.equal(verb(sb, ['status']).json?.state, 'on');
    // its own verbs still print in a terminal that ran them: a shell in a console of its own
    const shell = join(process.env.SystemRoot || 'C:/Windows', 'System32', 'cmd.exe');
    const s = tool(sb, ['run', shell, '/d', '/c', EXE, 'connect', 'status']);
    assert.equal(s.code, 0, s.err);
    assert.match(s.out, /"claude-code"/, s.out);
    assert.match(s.out, /\[exit 0\]/, s.out);
  } finally {
    await cleanup(sb);
  }
});

test("O-N1: the program file carries the packet's icon, the globe, as its first icon group", async () => {
  const sb = sandbox('o-n1-icon');
  const r = tool(sb, ['icons', EXE]);
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out.trim()).icons, 1, r.out);
  // the group's images are the packet's tray-on.ico's, size for size (group 1, read from the file)
  const ico = readFileSync(join(SERVICE, 'icons', 'tray-on.ico'));
  const count = ico.readUInt16LE(4);
  const sizes = JSON.parse(r.out.trim()).sizes;
  const want = [];
  for (let i = 0; i < count; i++) want.push(ico[6 + i * 16] || 256);
  assert.deepEqual(sizes.sort((a, b) => a - b), want.sort((a, b) => a - b), r.out);
});
