// S4. Nothing listens, nothing is sent (spec §0). For a whole session with a world held and an AI
// app attached and reading, the service, the bridge and the Node child hold no TCP or UDP socket
// and make no connection: watched at the machine for the session's length, not read once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { SERVICE, sandbox, startService, copyWorld, hold, verb, cleanup, Bridge, sleep, nodeChild } from '../lib/harness.mjs';

/** Watches every TCP connection and UDP endpoint owned by the pids in `pidFile`, for the session's
 * length, from a process of its own (test/lib/netwatch.mjs): a verb run synchronously by the test
 * cannot pause it. */
function netWatch(pidFile) {
  const p = spawn(process.execPath, [join(SERVICE, 'test', 'lib', 'netwatch.mjs'), pidFile], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const seen = [];
  let ticks = 0;
  let ready;
  const isReady = new Promise((r) => { ready = r; });
  createInterface({ input: p.stdout }).on('line', (l) => {
    l = l.trim();
    if (l === 'ready') ready();
    else if (l === 'tick') ticks += 1;
    else if (l) seen.push(l);
  });
  return { p, seen, ready: isReady, get ticks() { return ticks; } };
}

test('S4: a session with a world held and an AI app reading holds no socket and makes no connection', async () => {
  const sb = sandbox('s4-net', { OW_SERVICE_ASK: 'always' });
  const pidFile = join(sb.dir, 'pids.txt');
  const watch = netWatch(pidFile);
  await watch.ready;
  try {
    const svc = await startService(sb);
    const b = new Bridge(sb);
    const write = () => writeFileSync(pidFile, [svc.pid, b.pid, nodeChild(sb)].filter(Boolean).join(','));
    write();
    hold(sb, copyWorld(sb));
    write();
    await b.init('s4');
    const end = Date.now() + 20000;
    let calls = 0;
    while (Date.now() < end) {
      await b.tool('search_elements', { query: 'Splashworth' });
      await b.tool('list_elements', { type: 'character', limit: 50 });
      calls += 2;
      write();
      await sleep(50);
    }
    verb(sb, ['stop']);
    verb(sb, ['start']);
    write();
    await sleep(3000);
    write();
    await sleep(2000);
    assert.ok(watch.ticks >= 50, `watched all along (${watch.ticks} looks)`);
    console.log(`# ${calls} calls, ${watch.ticks} looks at the machine`);
    assert.deepEqual(watch.seen, [], 'no TCP or UDP socket, no connection');
    await b.close();
  } finally {
    watch.p.kill();
    await cleanup(sb);
  }
});
