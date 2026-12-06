// S1 on Windows: every call of s1-calls.json through the bridge (the program started with `mcp`)
// to a service holding the practice world over the real pipe, OW_SERVICE_ASK=always, both forms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox, startService, copyWorld, hold, Bridge, META, cleanup, FIXTURES } from '../lib/harness.mjs';
import { jsonEqual } from '../lib/compare.mjs';

const CACHEABLE = ['tools/list', 'resources/list', 'resources/templates/list', 'resources/read'];
const { calls } = JSON.parse(readFileSync(join(FIXTURES, 's1-calls.json'), 'utf8'));

async function runAll(b, current) {
  const bad = [];
  for (const c of calls) {
    const params = structuredClone(c.params);
    if (current) params._meta = META('s1');
    const got = await b.request(c.method, params);
    let want;
    if (c.error) {
      let code = c.error.code === 0 ? -32603 : c.error.code;
      if (current && code === -32002) code = -32602;
      want = { error: { code, message: c.error.message } };
    } else {
      // the owner's answer on O-S3: the revision's cacheable results carry ttlMs 0 and cacheScope private
      const cache = CACHEABLE.includes(c.method) ? { ttlMs: 0, cacheScope: 'private' } : {};
      want = { result: current ? { ...c.answer, resultType: 'complete', ...cache } : c.answer };
    }
    const g = got.error ? { error: { code: got.error.code, message: got.error.message } } : { result: got.result };
    const d = jsonEqual(g, want);
    if (d) bad.push(`${c.label}: ${d}`);
  }
  return bad;
}

test('S1: the 87 calls through the bridge, over the real pipe, in both forms', async () => {
  const sb = sandbox('s1-pipe', { OW_SERVICE_ASK: 'always' });
  try {
    await startService(sb);
    const w = hold(sb, copyWorld(sb));
    assert.equal(w.state, 'ready');
    const older = new Bridge(sb);
    const init = await older.init('s1');
    assert.equal(init.result.serverInfo.name, 'onlyworlds-local');
    const bad1 = await runAll(older, false);
    assert.deepEqual(bad1, [], 'older form');
    const current = new Bridge(sb);
    const bad2 = await runAll(current, true);
    assert.deepEqual(bad2, [], 'current form');
    for (const b of [older, current]) {
      for (const l of b.lines) assert.equal(JSON.parse(l).jsonrpc, '2.0', 'standard output holds MCP messages and nothing else');
      await b.close();
    }
  } finally {
    await cleanup(sb);
  }
});
