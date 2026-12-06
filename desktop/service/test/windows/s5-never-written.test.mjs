// S5. The folder is never written, and never held shut (spec §0, §2g).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { sandbox, startService, copyWorld, hold, verb, cleanup, Bridge, sleep, waitFor, WORLD_ID } from '../lib/harness.mjs';
import { bigWorld, fingerprint } from '../lib/world.mjs';

/** The test's own watch on a folder: the system's FileSystemWatcher, in a PowerShell of its own. */
function ownWatch(folder) {
  const ps = `
    $w = New-Object System.IO.FileSystemWatcher '${folder.replace(/'/g, "''")}'
    $w.IncludeSubdirectories = $true
    $w.InternalBufferSize = 65536
    $w.NotifyFilter = [IO.NotifyFilters]'FileName, DirectoryName, LastWrite, Size, CreationTime, Attributes, Security'
    $a = { [Console]::Out.WriteLine(($Event.SourceEventArgs.ChangeType.ToString() + ' ' + $Event.SourceEventArgs.FullPath)); [Console]::Out.Flush() }
    $null = Register-ObjectEvent $w Changed -Action $a
    $null = Register-ObjectEvent $w Created -Action $a
    $null = Register-ObjectEvent $w Deleted -Action $a
    $null = Register-ObjectEvent $w Renamed -Action $a
    $null = Register-ObjectEvent $w Error -Action { [Console]::Out.WriteLine('overflow'); [Console]::Out.Flush() }
    $w.EnableRaisingEvents = $true
    [Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
    while ($true) { Start-Sleep -Milliseconds 200 }
  `;
  const enc = Buffer.from(ps, 'utf16le').toString('base64');
  const p = spawn('powershell', ['-NoProfile', '-EncodedCommand', enc], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const events = [];
  let ready;
  const isReady = new Promise((r) => { ready = r; });
  createInterface({ input: p.stdout }).on('line', (l) => { if (l.trim() === 'ready') ready(); else if (l.trim()) events.push(l.trim()); });
  return { p, events, ready: isReady };
}

test('S5: a session that calls every tool, holds and drops, stops and starts: nothing in the folder is made, changed, renamed or removed', async () => {
  const sb = sandbox('s5-session', { OW_SERVICE_ASK: 'always' });
  const world = copyWorld(sb);
  const before = fingerprint(world);
  const watch = ownWatch(world);
  await watch.ready;
  try {
    await startService(sb);
    hold(sb, world);
    const b = new Bridge(sb);
    await b.init('s5');
    const ev = JSON.parse(readFileSync(join(world, 'elements', 'event', readdirSync(join(world, 'elements', 'event'))[0]), 'utf8'));
    for (const [tool, args] of [
      ['list_element_types', {}], ['get_element_schema', { type: 'character' }], ['search_schema', { query: 'loc' }],
      ['list_worlds', {}], ['get_me', {}], ['list_elements', { type: 'event' }], ['count_elements', {}],
      ['get_element', { type: 'event', id: ev.id }], ['search_elements', { query: 'Splashworth' }],
    ]) {
      const r = await b.tool(tool, args);
      assert.ok(r.result, tool);
    }
    for (const uri of ['onlyworlds://schema', 'onlyworlds://world', `onlyworlds://element/event/${ev.id}`]) await b.request('resources/read', { uri });
    verb(sb, ['drop', WORLD_ID]);
    hold(sb, world);
    verb(sb, ['reread', WORLD_ID]);
    await sleep(1000);
    verb(sb, ['stop']);
    verb(sb, ['start']);
    await waitFor(() => verb(sb, ['worlds']).json.worlds[0].state === 'ready', 15000, 'ready');
    await b.tool('count_elements', {});
    await b.close();
    await sleep(1500);
    assert.deepEqual(watch.events, [], 'the test\'s own watch saw nothing');
    assert.deepEqual(fingerprint(world), before, 'every file\'s bytes and modified time are the same');
  } finally {
    watch.p.kill();
    await cleanup(sb);
  }
});

/** Follows reads.log: calls `onOpen(path)` for each `open` line as soon as it is written. */
function followReads(file, onOpen) {
  // from the log's end: the lines of reads already done are not windows to act in
  let pos = existsSync(file) ? readFileSync(file).length : 0;
  let buf = '';
  const closedAt = new Map();
  let stop = false;
  const loop = (async () => {
    while (!stop) {
      if (existsSync(file)) {
        const all = readFileSync(file);
        if (all.length > pos) {
          buf += all.subarray(pos).toString('utf8');
          pos = all.length;
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            const m = /^(open|closed) (.*) (\S+Z)$/.exec(line);
            if (!m) continue;
            if (m[1] === 'open') onOpen(m[2]);
            else closedAt.set(m[2] + '#' + closedAt.size, Date.parse(m[3]));
          }
        }
      }
      await sleep(2);
    }
  })();
  return { closedAt, stop: async () => { stop = true; await loop; } };
}

function closedAfter(closedAt, path, t) {
  for (const [k, v] of closedAt) if (k.startsWith(path + '#') && v >= t) return true;
  return false;
}

for (const op of ['write in place', 'delete']) {
  test(`S5: 1,000 ${op === 'delete' ? 'deletes' : 'writes in place'}, each between a file's open and closed lines, all succeed`, async () => {
    const sb = sandbox(`s5-${op === 'delete' ? 'del' : 'write'}`, { OW_SERVICE_HOLD_OPEN_MS: '60' });
    const world = bigWorld(join(sb.worlds, 'big'), 700);
    try {
      await startService(sb);
      hold(sb, world);
      const log = join(sb.data, 'reads.log');
      const results = [];
      const f = followReads(log, (path) => {
        if (!path.includes('\\elements\\')) return;
        const t = Date.now();
        try {
          if (op === 'delete') unlinkSync(path);
          else writeFileSync(path, readFileSync(path));
          results.push({ path, t, ok: true });
        } catch (e) {
          results.push({ path, t, ok: false, e: e.code });
        }
      });
      // a whole read opens every file in turn, holding each open a moment
      verb(sb, ['reread', WORLD_ID]);
      await waitFor(() => results.length >= 1100, 240000, 'reads', 200);
      await f.stop();
      const inWindow = results.filter((r) => closedAfter(f.closedAt, r.path, r.t - 2));
      const failed = results.filter((r) => !r.ok);
      assert.deepEqual(failed, [], `every ${op} succeeded`);
      const sample = results[0] && [...f.closedAt].find(([k]) => k.startsWith(results[0].path + '#'));
      assert.ok(inWindow.length >= 1000, `${inWindow.length} made between an open and its closed line (${f.closedAt.size} closed lines; first: ${JSON.stringify(results[0])} closed ${JSON.stringify(sample)})`);
      console.log(`# ${op}: ${results.length} made, ${inWindow.length} inside a window, ${failed.length} failed`);
    } finally {
      await cleanup(sb);
    }
  });
}

test('S5: 1,000 replacements by rename while the world is held and read, each succeeding (or on a retry 100 ms later); the folder itself renamed', async () => {
  const sb = sandbox('s5-rename', { OW_SERVICE_ASK: 'always' });
  const world = copyWorld(sb);
  try {
    await startService(sb);
    hold(sb, world);
    const b = new Bridge(sb);
    await b.init('s5r');
    const dir = join(world, 'elements', 'event');
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => join(dir, f));
    let retried = 0;
    let failed = 0;
    let reading = true;
    const reader = (async () => { while (reading) { await b.tool('list_elements', { type: 'event', limit: 5 }); } })();
    for (let i = 0; i < 1000; i++) {
      const target = files[i % files.length];
      const tmp = join(dir, `.replace-${i}.tmp`);
      writeFileSync(tmp, readFileSync(target));
      try {
        renameSync(tmp, target);
      } catch {
        retried += 1;
        await sleep(100);
        try { renameSync(tmp, target); } catch { failed += 1; try { unlinkSync(tmp); } catch { /* gone */ } }
      }
      if (i % 50 === 0) await sleep(20);
    }
    reading = false;
    await reader;
    assert.equal(failed, 0, `${retried} needed a retry; none failed after it`);
    console.log(`# renames: 1000, retried ${retried}, failed ${failed}`);
    await sleep(1500);
    // the held folder itself can be renamed while it is held, with no read under way
    const moved = world + '-moved';
    renameSync(world, moved);
    assert.ok(existsSync(moved));
    await waitFor(() => verb(sb, ['worlds']).json.worlds[0].state === 'missing', 8000, 'missing within 5 s');
    renameSync(moved, world);
    await waitFor(() => verb(sb, ['worlds']).json.worlds[0].state === 'ready', 15000, 'back by itself');
    await b.close();
    void statSync;
  } finally {
    await cleanup(sb);
  }
});
