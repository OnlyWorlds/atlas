// S6. Stop stops (spec §2h). (`connect status` starting no process is in test/anywhere/s11.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox, startService, copyWorld, hold, verb, cleanup, Bridge, text, alive, sleep, waitFor, WORLD_ID, nodeChild } from '../lib/harness.mjs';

function firstEvent(world) {
  const dir = join(world, 'elements', 'event');
  return join(dir, readdirSync(dir).sort()[0]);
}

test('S6: after Stop, calls get the stopped sentence, nothing is watched, read or run; a change shows after Start', async () => {
  const sb = sandbox('s6-stop', { OW_SERVICE_ASK: 'always' });
  try {
    const svc = await startService(sb);
    const world = copyWorld(sb);
    hold(sb, world);
    const b = new Bridge(sb);
    await b.init('s6');
    const id = JSON.parse(readFileSync(firstEvent(world), 'utf8')).id;
    assert.equal((await b.tool('get_element', { type: 'event', id })).result.isError, false);
    const node = nodeChild(sb);
    assert.ok(node && alive(node));
    const st = verb(sb, ['stop']);
    assert.equal(st.code, 0);
    const s = verb(sb, ['status']).json;
    assert.equal(s.state, 'stopped');
    assert.deepEqual({ w: s.test.watches, o: s.test.open_files, n: s.test.node_child }, { w: 0, o: 0, n: null });
    await waitFor(() => !alive(node), 5000, 'the Node child to end');
    assert.ok(alive(svc.pid), 'the program is still there');
    const c = await b.tool('get_element', { type: 'event', id });
    assert.equal(text(c), 'OnlyWorlds is stopped on this computer, so nothing was read. The person can start it again from the OnlyWorlds icon near the clock.');
    // a changed file makes no record line
    const before = verb(sb, ['record', '--limit', '500']).json.lines.length;
    const f = firstEvent(world);
    const body = JSON.parse(readFileSync(f, 'utf8'));
    body.name = 'Changed While Stopped';
    writeFileSync(f, JSON.stringify(body, null, 2));
    await sleep(1500);
    assert.equal(verb(sb, ['record', WORLD_ID, '--limit', '500']).json.lines.filter((l) => l.kind === 'change').length, 0);
    assert.ok(verb(sb, ['record', '--limit', '500']).json.lines.length >= before);
    assert.equal(verb(sb, ['worlds']).json.worlds[0].state, 'stopped');
    assert.equal(verb(sb, ['hold', world]).json.error.code, 'stopped');
    // Start: read again; the change is in the answers
    assert.equal(verb(sb, ['start']).code, 0);
    await waitFor(() => verb(sb, ['worlds']).json.worlds[0].state === 'ready', 15000, 'ready again');
    const after = await b.tool('get_element', { type: 'event', id });
    assert.equal(after.result.structuredContent.name, 'Changed While Stopped');
    await b.close();
  } finally {
    await cleanup(sb);
  }
});

test('S6: stopped holds across a restart; a stopped state that cannot be read starts the service stopped', async () => {
  const sb = sandbox('s6-kept');
  try {
    await startService(sb);
    verb(sb, ['stop']);
    verb(sb, ['quit']);
    await sleep(500);
    await startService(sb);
    assert.equal(verb(sb, ['status']).json.state, 'stopped');
    verb(sb, ['quit']);
    await sleep(500);
    writeFileSync(join(sb.data, 'state.json'), '{ broken');
    await startService(sb);
    const s = verb(sb, ['status']).json;
    assert.equal(s.state, 'stopped');
    assert.equal(s.set_aside.length, 1);
    assert.match(s.set_aside[0], /^state\.json\.unreadable-/);
    assert.match(readFileSync(join(sb.data, 'service.log'), 'utf8'), /kept file set aside: state\.json\.unreadable-/);
    // and it wrote `stopped` at once
    assert.equal(JSON.parse(readFileSync(join(sb.data, 'state.json'), 'utf8')).stopped, true);
    // with no service, status answers from the kept state
    verb(sb, ['quit']);
    await sleep(500);
    assert.deepEqual(verb(sb, ['status']).json, { state: 'not_running', stopped: true });
  } finally {
    await cleanup(sb);
  }
});

test('S6: Quit ends the service and everything it started inside 5 s, with a question open', async () => {
  const sb = sandbox('s6-quit', { OW_SERVICE_ASK: 'wait' });
  try {
    const svc = await startService(sb);
    hold(sb, copyWorld(sb));
    const node = nodeChild(sb);
    const b = new Bridge(sb);
    await b.init('waiting');
    const pending = b.tool('count_elements', {});
    await waitFor(() => (verb(sb, ['attachments']).json.attachments[0]?.worlds ?? []).some((w) => w.allowed === 'asking'), 10000, 'the question');
    const t = Date.now();
    const q = verb(sb, ['quit']);
    assert.equal(q.code, 0);
    await waitFor(() => !alive(svc.pid) && !alive(node), 5000, 'the service and its Node child to be gone');
    assert.ok(Date.now() - t < 5000);
    const r = await pending;
    assert.equal(text(r), 'OnlyWorlds stopped answering during this read. Nothing was returned. Try again.', 'a call in flight at Quit is answered lost');
    await b.close();
  } finally {
    await cleanup(sb);
  }
});
