// S12. The service's own files are whole, and written before it answers. S13. One instance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXE, sandbox, startService, copyWorld, hold, verb, cleanup, sleep, waitFor, alive, servicePids } from '../lib/harness.mjs';

function pausedAt(sb, point) {
  const log = join(sb.data, 'service.log');
  return existsSync(log) && readFileSync(log, 'utf8').includes(`pause ${point}`);
}
function wholeOrAbsent(file) {
  if (!existsSync(file)) return 'absent';
  JSON.parse(readFileSync(file, 'utf8'));
  return 'whole';
}

// Each kept file, written by the request that changes it, killed at each pause point around the write.
const WRITES = {
  'held.json': { before: () => {}, run: (sb, world) => ['hold', world], check: (v) => Array.isArray(v.worlds) },
  'state.json': { before: () => {}, run: () => ['stop'], check: (v) => typeof v.stopped === 'boolean' },
};

for (const [file, w] of Object.entries(WRITES)) {
  for (const point of ['state-temp-written', 'state-swapped']) {
    test(`S12: ${file} killed at ${point} is the old file or the new one, whole`, async () => {
      const sb = sandbox('s12-kill', { OW_SERVICE_PAUSE: point });
      try {
        const world = copyWorld(sb);
        const svc = await startService(sb);
        const asking = spawn(EXE, w.run(sb, world), { env: sb.env, stdio: 'ignore', windowsHide: true });
        sb.pids.add(asking.pid);
        await waitFor(() => pausedAt(sb, point), 30000, `the pause ${point}`);
        process.kill(svc.pid);
        await waitFor(() => !alive(svc.pid), 5000, 'the kill');
        const p = join(sb.data, file);
        const state = wholeOrAbsent(p);
        if (state === 'whole') assert.ok(w.check(JSON.parse(readFileSync(p, 'utf8'))));
        // the next start reads it: nothing set aside
        const sb2 = { ...sb, env: { ...sb.env, OW_SERVICE_PAUSE: '' } };
        delete sb2.env.OW_SERVICE_PAUSE;
        await startService(sb2);
        assert.deepEqual(verb(sb2, ['status']).json.set_aside, []);
        verb(sb2, ['quit']);
        await sleep(300);
      } finally {
        await cleanup(sb);
      }
    });
  }
}

test('S12: the allow list is written before the answer, and a kill at the swap leaves it whole', async () => {
  const sb = sandbox('s12-allow', { OW_SERVICE_ASK: 'always', OW_SERVICE_PAUSE: 'state-swapped' });
  try {
    const world = copyWorld(sb);
    // hold and the answer each write a kept file: release the pauses as they come, then kill at the allow list's
    const svc = await startService(sb);
    const holder = spawn(EXE, ['hold', world], { env: sb.env, stdio: 'ignore', windowsHide: true });
    sb.pids.add(holder.pid);
    await waitFor(() => pausedAt(sb, 'state-swapped'), 30000, 'the held list');
    writeFileSync(join(sb.data, 'go-state-swapped'), '');
    await new Promise((r) => holder.on('exit', r));
    const { Bridge } = await import('../lib/harness.mjs');
    const b = new Bridge(sb);
    await b.init('always-app');
    const call = b.tool('count_elements', {});
    await waitFor(() => readFileSync(join(sb.data, 'service.log'), 'utf8').split('pause state-swapped').length >= 3, 30000, 'the allow list');
    // the call is not answered while the write waits: written before it is answered
    const raced = await Promise.race([call.then(() => 'answered'), sleep(500).then(() => 'waiting')]);
    assert.equal(raced, 'waiting');
    process.kill(svc.pid);
    await waitFor(() => !alive(svc.pid), 5000, 'the kill');
    const allow = JSON.parse(readFileSync(join(sb.data, 'allow.json'), 'utf8'));
    assert.deepEqual(allow.always.map((a) => a.name), ['always-app']);
    b.p.kill();
  } finally {
    await cleanup(sb);
  }
});

test('S12: a kept file that does not read is set aside, and log and status name it', async () => {
  const sb = sandbox('s12-aside');
  try {
    writeFileSync(join(sb.data, 'held.json'), 'not json');
    writeFileSync(join(sb.data, 'allow.json'), '{"always": 3}');
    await startService(sb);
    const s = verb(sb, ['status']).json;
    assert.equal(s.state, 'on');
    assert.equal(s.set_aside.length, 2);
    assert.ok(s.set_aside.some((n) => n.startsWith('held.json.unreadable-')));
    assert.ok(s.set_aside.some((n) => n.startsWith('allow.json.unreadable-')));
    const log = readFileSync(join(sb.data, 'service.log'), 'utf8');
    for (const n of s.set_aside) assert.ok(log.includes(n));
    for (const n of s.set_aside) assert.ok(existsSync(join(sb.data, n)), 'set aside, not removed');
    assert.deepEqual(verb(sb, ['worlds']).json.worlds, []);
  } finally {
    await cleanup(sb);
  }
});

test('S12: a settings write killed at its pause leaves a file beside it, removed at the next start', async () => {
  const sb = sandbox('s12-settings', { OW_SERVICE_PAUSE: 'settings-before-swap' });
  try {
    mkdirSync(join(sb.client, 'home', '.codex'), { recursive: true });
    const cfg = join(sb.client, 'home', '.codex', 'config.toml');
    writeFileSync(cfg, 'model = "x"\n');
    const c = spawn(EXE, ['connect', 'codex'], { env: sb.env, stdio: 'ignore', windowsHide: true });
    sb.pids.add(c.pid);
    const dir = join(cfg, '..');
    await waitFor(() => readdirSync(dir).some((f) => f.includes('.onlyworlds-')), 15000, 'the file beside it');
    process.kill(c.pid);
    await waitFor(() => !alive(c.pid), 5000, 'the kill');
    assert.equal(readFileSync(cfg, 'utf8'), 'model = "x"\n', 'the original is whole');
    assert.ok(existsSync(join(sb.data, 'connect-pending')));
    const env = { ...sb.env };
    delete env.OW_SERVICE_PAUSE;
    await startService(sb, { env });
    assert.ok(!readdirSync(dir).some((f) => f.includes('.onlyworlds-')), 'removed at the next start');
    assert.ok(!existsSync(join(sb.data, 'connect-pending')));
    verb(sb, ['quit'], { env });
  } finally {
    await cleanup(sb);
  }
});

test('S13: two starts released at the same moment: one service, the other exits 0 with its line', async () => {
  const sb = sandbox('s13', { OW_SERVICE_PAUSE: 'service-start' });
  try {
    const a = await startService(sb, { wait: false });
    const b = await startService(sb, { wait: false });
    const log = join(sb.data, 'service.log');
    await waitFor(() => existsSync(log) && (readFileSync(log, 'utf8').match(/pause service-start/g) || []).length >= 2, 15000, 'both at the pause');
    // each passing deletes the go file: it is made again at once for the other
    const go = join(sb.data, 'go-service-start');
    writeFileSync(go, '');
    await waitFor(() => !existsSync(go), 5000, 'the first to pass', 2);
    writeFileSync(go, '');
    const first = await Promise.race([a.exited.then((c) => ({ who: a, c })), b.exited.then((c) => ({ who: b, c }))]);
    assert.equal(first.c, 0);
    assert.equal(first.who.out.trim(), 'already running');
    const other = first.who === a ? b : a;
    assert.ok(alive(other.pid), 'one service runs');
    assert.equal(verb(sb, ['status']).json.state, 'on');
    void servicePids;
  } finally {
    await cleanup(sb);
  }
});
