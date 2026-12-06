// S14. It is small and quiet: measured and reported, not judged (spec §3). Also §2f's waits: the
// longest and the median wait of a call while a new client takes its first read, on the largest
// world here. Results go to measurements/s14.json. The memory and processor figures are of the test
// build (its `status` names the Node child); the bytes are of out/shipped/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SERVICE, sandbox, startService, copyWorld, verb, cleanup, Bridge, sleep, waitFor, nodeChild } from '../lib/harness.mjs';
import { bigWorld, sizeOf } from '../lib/world.mjs';

const OUT = join(SERVICE, 'measurements', 's14.json');
const LARGE = Number(process.env.OW_S14_ELEMENTS || 20000);

function procs(pids) {
  const ids = pids.filter(Boolean);
  if (!ids.length) return {};
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `Get-Process -Id ${ids.join(',')} | ForEach-Object { "$($_.Id) $($_.WorkingSet64) $($_.PrivateMemorySize64) $($_.TotalProcessorTime.TotalMilliseconds)" }`], { encoding: 'utf8', windowsHide: true });
  const out = {};
  for (const l of r.stdout.trim().split(/\r?\n/)) {
    const [id, ws, priv, cpu] = l.trim().split(/\s+/).map(Number);
    if (id) out[id] = { working_set_mb: +(ws / 1048576).toFixed(1), private_mb: +(priv / 1048576).toFixed(1), cpu_ms: cpu };
  }
  return out;
}

function memory(svcPid, sb) {
  const node = nodeChild(sb);
  const p = procs([svcPid, node]);
  return { service: p[svcPid] ?? null, node: node ? p[node] ?? null : null };
}

async function holdTimed(sb, b, folder) {
  const t = Date.now();
  const r = verb(sb, ['hold', folder], { timeout: 900000 });
  assert.equal(r.code, 0, r.stdout);
  const held = Date.now() - t;
  await b.tool('count_elements', { world: r.json.world.id });
  return { hold_ms: held, first_answer_ms: Date.now() - t, elements: r.json.world.elements };
}

test('S14: the measures', { timeout: 3600000 }, async () => {
  const m = { at: new Date().toISOString(), build: 'test (memory, processor); shipped (bytes)' };
  const shipped = join(SERVICE, 'out', 'shipped');
  if (existsSync(shipped)) {
    m.shipped_bytes = Object.fromEntries(readdirSync(shipped).map((f) => [f, statSync(join(shipped, f)).size]));
    m.shipped_total = Object.values(m.shipped_bytes).reduce((a, b) => a + b, 0);
  }
  const sb = sandbox('s14', { OW_SERVICE_ASK: 'always' });
  try {
    const svc = await startService(sb);
    const b = new Bridge(sb);
    await b.init('s14');
    await sleep(2000);
    m.no_world = memory(svc.pid, sb);
    // a minute with nothing happening, no world held (no Node child yet)
    const idle0 = procs([svc.pid]);
    await sleep(60000);
    const idle1 = procs([svc.pid]);
    m.idle_minute_no_world_cpu_ms = { service: +(idle1[svc.pid].cpu_ms - idle0[svc.pid].cpu_ms).toFixed(1) };

    m.practice = await holdTimed(sb, b, copyWorld(sb));
    await sleep(3000);
    m.practice.memory = memory(svc.pid, sb);
    const node0 = nodeChild(sb);
    const a0 = procs([svc.pid, node0]);
    await sleep(60000);
    const a1 = procs([svc.pid, node0]);
    m.idle_minute_practice_cpu_ms = {
      service: +(a1[svc.pid].cpu_ms - a0[svc.pid].cpu_ms).toFixed(1),
      node: +(a1[node0].cpu_ms - a0[node0].cpu_ms).toFixed(1),
      node_child_same: nodeChild(sb) === node0,
    };

    const large = bigWorld(join(sb.worlds, 'large'), LARGE - 464, { id: 'e3eae04c-a454-45e0-8243-905466cde464' });
    m.large_world = { ...sizeOf(large), elements_made: LARGE };
    m.large = await holdTimed(sb, b, large);
    await sleep(3000);
    m.large.memory = memory(svc.pid, sb);

    // §2f: calls that need the child, while the large world's client is replaced again and again
    const ids = verb(sb, ['worlds']).json.worlds.map((w) => w.id);
    const largeId = ids[1];
    const dir = join(large, 'elements', 'event');
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    const lat = [];
    for (let round = 0; round < 15; round++) {
      const f = join(dir, files[round]);
      const body = JSON.parse(readFileSync(f, 'utf8'));
      body.name = `Measured ${round}`;
      writeFileSync(f, JSON.stringify(body, null, 2));
      const end = Date.now() + 1500;
      while (Date.now() < end) {
        const t = process.hrtime.bigint();
        await b.tool('list_element_types', {});
        lat.push(Number(process.hrtime.bigint() - t) / 1e6);
      }
    }
    lat.sort((x, y) => x - y);
    m.waits_during_snapshots_ms = { calls: lat.length, median: +lat[lat.length >> 1].toFixed(1), longest: +lat[lat.length - 1].toFixed(1), world_id: largeId };
    await b.close();
  } finally {
    await cleanup(sb);
  }
  mkdirSync(join(SERVICE, 'measurements'), { recursive: true });
  writeFileSync(OUT, JSON.stringify(m, null, 2) + '\n');
  console.log(JSON.stringify(m, null, 2).split('\n').map((l) => '# ' + l).join('\n'));
});
