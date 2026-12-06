// S8. The bridge keeps its word about time and its own output (spec §2c).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox, startService, copyWorld, hold, Bridge, META, cleanup, text, alive, sleep, waitFor, verb } from '../lib/harness.mjs';

test('S8: while the service is held at its start, the bridge answers by itself inside a second; a call gets `starting` inside 45 s', async () => {
  const sb = sandbox('s8-start', { OW_SERVICE_PAUSE: 'service-start' });
  try {
    // the bridge finds no service and starts it, through `launch`: it is held at its start
    const b = new Bridge(sb);
    const timed = async (method, params) => {
      const t = Date.now();
      const r = await b.request(method, params);
      return { r, ms: Date.now() - t };
    };
    const i = await timed('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 's8', version: '1' } });
    assert.ok(i.ms < 1000, `initialize in ${i.ms} ms`);
    assert.equal(i.r.result.protocolVersion, '2025-11-25');
    const d = await timed('server/discover', { _meta: META('s8') });
    assert.ok(d.ms < 1000, `server/discover in ${d.ms} ms`);
    assert.deepEqual(d.r.result.supportedVersions, ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);
    assert.equal(d.r.result._meta['io.modelcontextprotocol/serverInfo'].name, 'onlyworlds-local');
    const l = await timed('tools/list', {});
    assert.ok(l.ms < 1000, `tools/list in ${l.ms} ms`);
    assert.equal(l.r.result.tools.length, 9);
    const lc = await timed('tools/list', { _meta: META('s8') });
    assert.ok(lc.ms < 1000);
    assert.equal(lc.r.result.resultType, 'complete');
    // the owner's answer on O-S3: the current form's list results carry the cache fields, the older none
    assert.deepEqual([lc.r.result.ttlMs, lc.r.result.cacheScope], [0, 'private']);
    assert.deepEqual([l.r.result.ttlMs, l.r.result.cacheScope], [undefined, undefined]);
    // server/discover keeps its own, as built
    assert.deepEqual([d.r.result.ttlMs, d.r.result.cacheScope], [3600000, 'public']);
    // the service was started, and is held at its start
    await waitFor(() => existsSync(join(sb.data, 'service.log')), 10000, 'the started service');
    const t = Date.now();
    const c = await b.tool('count_elements', {});
    const ms = Date.now() - t;
    // inside 45 s of reaching the bridge, counting everything (gate 1, P-S1: no allowance past it)
    assert.ok(ms < 45000, `answered in ${ms} ms`);
    assert.equal(text(c), 'OnlyWorlds is still starting on this computer. Nothing was read. Try again in a moment.');
    for (const line of b.lines) assert.equal(JSON.parse(line).jsonrpc, '2.0', 'standard output holds MCP messages only');
    // input closed: gone inside 300 ms, leaving no process of its own
    const gone = await b.close();
    assert.ok(gone < 300, `the bridge exited ${gone} ms after its input closed`);
    assert.equal(alive(b.pid), false);
    writeFileSync(join(sb.data, 'go-service-start'), '');
    await waitFor(() => verb(sb, ['status']).json?.state === 'on', 15000, 'the service to come up');
  } finally {
    await cleanup(sb);
  }
});

test('S8: older and current forms side by side; versions; a current request without clientCapabilities', async () => {
  const sb = sandbox('s8-forms', { OW_SERVICE_ASK: 'always' });
  try {
    await startService(sb);
    hold(sb, copyWorld(sb));
    const b = new Bridge(sb);
    const odd = await b.request('initialize', { protocolVersion: '1999-01-01', capabilities: {}, clientInfo: { name: 'x' } });
    assert.equal(odd.result.protocolVersion, '2025-11-25');
    const bad = await b.request('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2030-01-01', 'io.modelcontextprotocol/clientCapabilities': {} } });
    assert.equal(bad.error.code, -32022);
    assert.ok(bad.error.data.supported.includes('2026-07-28'));
    const nocap = await b.request('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } });
    assert.equal(nocap.error.code, -32602);
    const ping = await b.request('ping', {});
    assert.deepEqual(ping.result, {});
    const older = await b.tool('count_elements', {});
    assert.equal(older.result.isError, false);
    assert.equal(older.result.resultType, undefined, 'the older form gets the result unchanged');
    const cur = await b.request('tools/call', { name: 'count_elements', arguments: {}, _meta: META('x') });
    assert.equal(cur.result.resultType, 'complete');
    const miss = await b.request('resources/read', { uri: 'onlyworlds://nope', _meta: META('x') });
    assert.equal(miss.error.code, -32602, '-32602 where the tool layer threw -32002');
    const missOld = await b.request('resources/read', { uri: 'onlyworlds://nope' });
    assert.equal(missOld.error.code, -32002);
    await b.close();
  } finally {
    await cleanup(sb);
  }
});

test('S8: a lone surrogate in clientInfo.name and in a search query is refused with -32602 and its sentence', async () => {
  const sb = sandbox('s8-surrogate', { OW_SERVICE_ASK: 'always' });
  try {
    await startService(sb);
    hold(sb, copyWorld(sb));
    const b = new Bridge(sb);
    const bs = '\\';
    const p1 = new Promise((r) => b.pending.set(1, r));
    b.sendRaw(`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"half${bs}ud800","version":"1"}}}`);
    const r1 = await p1;
    assert.equal(r1.error.code, -32602);
    assert.equal(r1.error.message, 'Could not pass on `clientInfo.name`: it holds half of a character (an unpaired surrogate). Remove it and send again.');
    await b.init('whole');
    const p2 = new Promise((r) => b.pending.set(2, r));
    b.sendRaw(`{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search_elements","arguments":{"query":"Soggy${bs}udc00"}}}`);
    const r2 = await p2;
    assert.equal(r2.error.code, -32602);
    assert.equal(r2.error.message, 'Could not pass on `query`: it holds half of a character (an unpaired surrogate). Remove it and send again.');
    // a pair is a whole character, passed on as sent
    const p3 = new Promise((r) => b.pending.set(3, r));
    b.sendRaw(`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_elements","arguments":{"query":"Soggy ${bs}ud83d${bs}ude00"}}}`);
    const r3 = await p3;
    assert.ok(r3.result, JSON.stringify(r3));
    await b.close();
    await sleep(10);
  } finally {
    await cleanup(sb);
  }
});
