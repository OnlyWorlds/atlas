// B5 on the real pipe (the bundle job, §3, §2c): an AI app's bridge started from the installed
// program file; the upgrade done by hand as the hooks do it (the service's own quit, the held file
// renamed aside to onlyworlds-service.exe.old-1, the new version's files copied in, the new service
// started); then the old bridge, its file renamed aside, still reaches the new service through D3 and
// says it is old, in both forms of MCP, inside 10 s; never not_ours's sentence. Its hellos leave
// nothing in the new service: no attachment, no `connected` line, nothing in its log.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox, installFrom, testBuild, otherBuild, startService, startBridge, verb, cleanup, waitFor, versionOf, currentMeta, read, UPDATED, NOT_OURS, SERVICE_FILES } from '../lib.mjs';

const boxes = [];
after(async () => { for (const sb of boxes) await cleanup(sb); });

test('B5: an old bridge whose file was renamed aside says it is old, in both forms, and is never not_ours', async () => {
  const other = otherBuild();
  const sb = sandbox('b5-pipe');
  boxes.push(sb);
  installFrom(sb, testBuild());
  const mine = versionOf(sb.exe);
  const theirs = versionOf(join(other, 'onlyworlds-service.exe'));
  assert.notEqual(mine, theirs);
  await startService(sb);
  const br = startBridge(sb);
  await br.init('b5-old');
  const before = await br.request('tools/call', { name: 'list_worlds', arguments: {} });
  assert.notEqual(before.result?.content?.[0]?.text, UPDATED, 'a bridge of the same version is not refused');
  assert.equal(verb(sb, ['attachments']).json.attachments.length, 1, 'the bridge attached before the upgrade');

  // the upgrade, as the hooks do it
  verb(sb, ['quit']);
  await waitFor(() => verb(sb, ['status']).json?.state === 'not_running', 10000, 'the service to quit');
  renameSync(sb.exe, sb.exe + '.old-1');
  for (const f of SERVICE_FILES) cpSync(join(other, f), join(sb.install, f));
  await startService(sb);
  assert.equal(verb(sb, ['status']).json.version, theirs);

  for (const current of [false, true]) {
    const meta = current ? { _meta: currentMeta('b5-current') } : {};
    const t = Date.now();
    const r = await br.request('tools/call', { name: 'list_worlds', arguments: {}, ...meta });
    assert.ok(Date.now() - t < 10000, `inside 10 s (current=${current}): ${Date.now() - t} ms`);
    assert.notEqual(r.result?.content?.[0]?.text, NOT_OURS, 'not_ours after the rename: D3 fails for an old bridge');
    assert.deepEqual(r.result?.content, [{ type: 'text', text: UPDATED }], JSON.stringify(r));
    assert.equal(r.result?.isError, true);
    const rr = await br.request('resources/read', { uri: 'onlyworlds://worlds', ...meta });
    assert.equal(rr.error?.code, -32000, JSON.stringify(rr));
    assert.equal(rr.error?.message, UPDATED);
    assert.equal(rr.error?.data?.code, 'updated');
    const l = await br.request('tools/list', { ...meta });
    assert.ok(l.result?.tools?.length > 0, 'tools/list still answered');
  }
  // the new service holds nothing of it
  assert.deepEqual(verb(sb, ['attachments']).json.attachments, [], 'no attachment from the old bridge');
  const rec = verb(sb, ['record', '--limit', '500']).json.lines;
  assert.ok(!rec.some((l) => l.kind === 'connection' && l.what === 'connected'), 'no connected line: ' + JSON.stringify(rec));
  const log = read(join(sb.data, 'service.log'));
  const since = log.slice(log.lastIndexOf('service up'));
  assert.ok(!/ow\/call|b5-old|b5-current/.test(since), 'nothing of the old bridge in the new service\'s log');
  // the bridge said it once, on its own standard error
  assert.equal((br.stderr.match(/every call is answered `updated`/g) ?? []).length, 1, br.stderr);
  assert.ok(existsSync(sb.exe + '.old-1'), 'held: the sweep left it');

  // gate 1, B-S4: the same bridge, once a service of its own version is there again, attaches and is answered
  verb(sb, ['quit']);
  await waitFor(() => verb(sb, ['status']).json?.state === 'not_running', 10000, 'the other version to quit');
  for (const f of SERVICE_FILES) cpSync(join(testBuild(), f), join(sb.install, f));
  await startService(sb);
  assert.equal(verb(sb, ['status']).json.version, mine);
  const t = Date.now();
  const again = await br.request('tools/call', { name: 'list_worlds', arguments: {} });
  assert.ok(Date.now() - t < 10000, `inside 10 s: ${Date.now() - t} ms`);
  assert.notEqual(again.result?.content?.[0]?.text, UPDATED, 'answered again, not refused: ' + JSON.stringify(again));
  assert.notEqual(again.result?.isError, true, JSON.stringify(again));
  const atts = verb(sb, ['attachments']).json.attachments;
  assert.equal(atts.length, 1, 'the same bridge attached: ' + JSON.stringify(atts));
  assert.equal(atts[0].name, 'b5-old');
  br.close();
  await br.exited;
});
