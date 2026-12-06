// S7. The bridge outlives the service, and the service outlives the AI app (spec §2c).
// The real AI apps (Claude Code, Codex) as the app are the owner's runs; here a stand-in app (a
// Node process that starts the bridge as its child) is ended with its whole tree, and the bridge is
// run inside job objects by the test tool ow-jobrun.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { EXE, SERVICE, sandbox, startService, copyWorld, hold, verb, cleanup, Bridge, text, alive, sleep, waitFor, startLines, servicePids, WORLD_ID } from '../lib/harness.mjs';

const JOBRUN = join(SERVICE, 'out', 'test-tools', 'ow-jobrun.exe');

async function allowedAlways(sb, b) {
  // the first read asks; the test switch answers `always`
  const r = await b.tool('count_elements', {});
  assert.equal(r.result.isError, false, JSON.stringify(r));
}

async function timedTool(b, name, args) {
  const t = Date.now();
  const r = await b.tool(name, args);
  return { r, ms: Date.now() - t };
}

test('S7: the bridge stays through stop, start, quit, start again and a kill mid-call; each call answered inside 10 s', async () => {
  const sb = sandbox('s7-bridge', { OW_SERVICE_ASK: 'always' });
  try {
    let svc = await startService(sb);
    const world = copyWorld(sb);
    hold(sb, world);
    const b = new Bridge(sb);
    await b.init('s7-app');
    await allowedAlways(sb, b);
    assert.deepEqual(verb(sb, ['allow', 'list']).json.always, [{ name: 's7-app', world: WORLD_ID }]);

    verb(sb, ['stop']);
    let c = await timedTool(b, 'count_elements', {});
    assert.ok(c.ms < 10000);
    assert.equal(text(c.r), 'OnlyWorlds is stopped on this computer, so nothing was read. The person can start it again from the OnlyWorlds icon near the clock.');
    verb(sb, ['start']);
    await waitFor(() => verb(sb, ['worlds']).json.worlds[0].state === 'ready', 15000, 'ready');
    c = await timedTool(b, 'count_elements', {});
    assert.equal(c.r.result.isError, false, 'answered from the world once the door is back');

    verb(sb, ['quit']);
    await waitFor(() => !alive(svc.pid), 5000, 'quit');
    c = await timedTool(b, 'count_elements', {});
    assert.ok(c.ms < 10000);
    assert.equal(text(c.r), 'OnlyWorlds is not running on this computer, so nothing was read. The person can open OnlyWorlds to start it.');
    svc = await startService(sb);
    await waitFor(() => verb(sb, ['worlds']).json.worlds[0]?.state === 'ready', 15000, 'ready');
    // the bridge looks for the door at each call and every 5 s
    c = await timedTool(b, 'count_elements', {});
    assert.equal(c.r.result.isError, false, JSON.stringify(c.r));

    // a kill in the middle of a call: one waiting on a question for a world the name is not allowed
    const w2 = join(sb.worlds, 'second');
    copyWorld(sb, 'second');
    const wj = join(w2, 'world.json');
    writeFileSync(wj, readFileSync(wj, 'utf8').replace(WORLD_ID, 'd3eae04c-a454-45e0-8243-905466cde463'));
    // the second world is asked with `wait` from a new service
    verb(sb, ['quit']);
    await waitFor(() => !alive(svc.pid), 5000, 'quit');
    svc = await startService(sb, { env: { ...sb.env, OW_SERVICE_ASK: 'wait' } });
    hold(sb, w2);
    const inflight = timedTool(b, 'count_elements', { world: 'd3eae04c-a454-45e0-8243-905466cde463' });
    await waitFor(() => (verb(sb, ['attachments']).json.attachments[0]?.worlds ?? []).some((w) => w.allowed === 'asking'), 15000, 'the question');
    process.kill(svc.pid);
    c = await inflight;
    assert.ok(c.ms < 46000);
    assert.equal(text(c.r), 'OnlyWorlds stopped answering during this read. Nothing was returned. Try again.');
    assert.ok(alive(b.pid), 'the bridge process is the same throughout');
    await b.close();
  } finally {
    await cleanup(sb);
  }
});

/** A stand-in AI app: a Node process that starts the bridge as its child and keeps it. */
function standInApp(sb, extraEnv = {}) {
  const script = `
    const { spawn } = require('node:child_process');
    const b = spawn(process.argv[1], ['mcp'], { stdio: ['pipe', 'pipe', 'ignore'] });
    b.stdout.on('data', (d) => process.stdout.write(d));
    process.stdin.on('data', (d) => b.stdin.write(d));
    setInterval(() => {}, 1000);
  `;
  const p = spawn(process.execPath, ['-e', script, EXE], { env: { ...sb.env, ...extraEnv }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  sb.pids.add(p.pid);
  return p;
}

test('S7: a service the bridge started outlives the app that ended its whole tree; its folder and environment', async () => {
  const sb = sandbox('s7-tree', { OW_SERVICE_ASK: 'always' });
  try {
    const app = standInApp(sb, { OW_TEST_APP_SET_THIS: 'from-the-app' });
    app.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'tree-app' } } }) + '\n');
    await waitFor(() => verb(sb, ['status']).json?.state === 'on', 20000, 'the service the bridge started');
    const pids = servicePids(sb);
    assert.equal(pids.length, 1);
    const servicePid = pids[0];
    // the app ends its child's whole process tree, as Claude Code does
    const k = spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true });
    assert.equal(k.status, 0, k.stdout + k.stderr);
    await sleep(1000);
    assert.ok(alive(servicePid), 'the service outlives the app');
    assert.equal(verb(sb, ['status']).json.state, 'on');
    const [line] = startLines(sb);
    assert.equal(line.cwd.toLowerCase(), sb.data.toLowerCase(), 'its working folder is its data folder');
    assert.ok(!line.env.includes('OW_TEST_APP_SET_THIS'), 'nothing the app set reaches it');
    for (const s of ['OW_SERVICE_DATA_DIR', 'OW_SERVICE_PIPE', 'OW_SERVICE_NO_TRAY']) assert.ok(line.env.includes(s), `the switch ${s} reaches it`);
  } finally {
    await cleanup(sb);
  }
});

for (const [kind, survives] of [['breakaway', true], ['none', false]]) {
  test(`S7: the bridge in a job that allows ${kind === 'breakaway' ? 'breakaway' : 'no breakaway'}, the job closed: the service ${survives ? 'lives on' : 'ends with it'}`, { skip: !existsSync(JOBRUN) && 'out/test-tools/ow-jobrun.exe is not built' }, async () => {
    const sb = sandbox(`s7-job-${kind}`);
    try {
      const j = spawn(JOBRUN, [kind, EXE, 'mcp'], { env: sb.env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      sb.pids.add(j.pid);
      j.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'job-app' } } }) + '\n');
      await waitFor(() => verb(sb, ['status']).json?.state === 'on', 20000, 'the service the bridge started');
      const [servicePid] = servicePids(sb);
      process.kill(j.pid);
      await sleep(1500);
      assert.equal(alive(servicePid), survives);
    } finally {
      await cleanup(sb);
    }
  });
}
