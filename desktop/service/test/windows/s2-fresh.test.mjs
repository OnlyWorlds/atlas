// S2. Fresh, and never torn (spec §2f, §2g). On the practice world (464 elements); the run on
// about 20,000 elements is the owner's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox, startService, copyWorld, hold, verb, cleanup, Bridge, sleep, waitFor, WORLD_ID } from '../lib/harness.mjs';

function events(world) {
  const dir = join(world, 'elements', 'event');
  return readdirSync(dir).sort().map((f) => join(dir, f));
}
function counts(sb) {
  const t = verb(sb, ['status']).json.test;
  return { file: t.file_reads, whole: t.whole_reads };
}
async function nameOf(b, id) {
  const r = await b.tool('get_element', { type: 'event', id });
  return r.result.isError ? null : r.result.structuredContent.name;
}
function rename(file, name) {
  const body = JSON.parse(readFileSync(file, 'utf8'));
  body.name = name;
  writeFileSync(file, JSON.stringify(body, null, 2));
  return body.id;
}

async function setup(name, extra = {}) {
  const sb = sandbox(name, { OW_SERVICE_ASK: 'always', ...extra });
  await startService(sb);
  const world = copyWorld(sb);
  // a .git folder and a records/ folder, each written to while the check runs
  mkdirSync(join(world, '.git', 'objects'), { recursive: true });
  mkdirSync(join(world, 'records', 'producer'), { recursive: true });
  hold(sb, world);
  const b = new Bridge(sb);
  await b.init('s2');
  await b.tool('count_elements', {});
  return { sb, world, b };
}

test('S2: one file replaced in place shows within 3 s, by one file read and no whole read, with .git and records/ written to', async () => {
  const { sb, world, b } = await setup('s2-fresh');
  let noise = true;
  const noisy = (async () => {
    let i = 0;
    while (noise) {
      writeFileSync(join(world, '.git', 'objects', `o${i % 5}`), `object ${i}`);
      writeFileSync(join(world, '.git', 'index'), `index ${i}`);
      writeFileSync(join(world, 'records', 'producer', `r${i % 3}.json`), JSON.stringify({ i }));
      i++;
      await sleep(80);
    }
  })();
  try {
    await sleep(1000);
    const before = counts(sb);
    const f = events(world)[3];
    const t = Date.now();
    const id = rename(f, 'Freshly Renamed');
    await waitFor(async () => (await nameOf(b, id)) === 'Freshly Renamed', 3000, 'the new value', 50);
    const ms = Date.now() - t;
    await sleep(800);
    const after = counts(sb);
    assert.equal(after.file - before.file, 1, 'one file read for it');
    assert.equal(after.whole - before.whole, 0, 'no whole read');
    console.log(`# fresh in ${ms} ms`);
    const lines = verb(sb, ['record', WORLD_ID, '--limit', '500']).json.lines.filter((l) => l.kind === 'change');
    assert.equal(lines.length, 1);
    assert.equal(lines[0].what, 'changed');
  } finally {
    noise = false;
    await noisy;
    await b.close();
    await cleanup(sb);
  }
});

test('S2: calls while a new snapshot is held back from its swap are answered from the old one, at once', async () => {
  const { sb, world, b } = await setup('s2-slow', { OW_SERVICE_SLOW_SNAPSHOT_MS: '3000' });
  try {
    const f = events(world)[5];
    const old = JSON.parse(readFileSync(f, 'utf8')).name;
    const id = rename(f, 'Held Back');
    await sleep(500);
    const seen = [];
    const end = Date.now() + 2500;
    while (Date.now() < end) {
      const t = Date.now();
      const r = await b.tool('get_element', { type: 'event', id });
      const ms = Date.now() - t;
      assert.equal(r.result.isError, false);
      assert.ok(ms < 500, `answered in ${ms} ms`);
      seen.push(r.result.structuredContent.name);
      await sleep(100);
    }
    assert.ok(seen.includes(old), 'answered from the old snapshot while the new one is held back');
    await waitFor(async () => (await nameOf(b, id)) === 'Held Back', 8000, 'the swap');
  } finally {
    await b.close();
    await cleanup(sb);
  }
});

test('S2: a file written in two halves half a second apart gives no answer from the half and no problem line', async () => {
  const { sb, world, b } = await setup('s2-halves');
  try {
    const f = events(world)[7];
    const body = JSON.parse(readFileSync(f, 'utf8'));
    const id = body.id;
    body.name = 'Written In Halves';
    const text = JSON.stringify(body, null, 2);
    const half = Math.floor(text.length / 2);
    writeFileSync(f, text.slice(0, half));
    const names = new Set();
    const t = Date.now();
    let wrote = false;
    while (Date.now() - t < 3000) {
      if (!wrote && Date.now() - t >= 500) {
        writeFileSync(f, text);
        wrote = true;
      }
      const n = await nameOf(b, id);
      names.add(n);
      await sleep(40);
    }
    assert.ok(!names.has(null), 'the element never went missing from the answers');
    assert.ok(names.has('Written In Halves'));
    assert.deepEqual(verb(sb, ['problems', WORLD_ID]).json.problems, [], 'no problem line');
    const recorded = verb(sb, ['record', WORLD_ID, '--limit', '500']).json.lines.filter((l) => l.kind === 'problem');
    assert.equal(recorded.length, 0);
  } finally {
    await b.close();
    await cleanup(sb);
  }
});

test('S2: a file left broken: one problem line, its element gone, the others answer; mending it clears the line', async () => {
  const { sb, world, b } = await setup('s2-broken');
  try {
    const all = events(world);
    const f = all[9];
    const good = readFileSync(f, 'utf8');
    const id = JSON.parse(good).id;
    const other = JSON.parse(readFileSync(all[10], 'utf8')).id;
    writeFileSync(f, good.slice(0, 40));
    await waitFor(() => verb(sb, ['problems', WORLD_ID]).json.problems.length === 1, 6000, 'the problem line');
    const [p] = verb(sb, ['problems', WORLD_ID]).json.problems;
    assert.equal(p.reason, 'not_json');
    assert.equal(p.path, f.slice(world.length + 1).replace(/\\/g, '/'));
    await waitFor(async () => (await nameOf(b, id)) === null, 3000, 'the element gone');
    assert.notEqual(await nameOf(b, other), null, 'every other element answers');
    const removed = verb(sb, ['record', WORLD_ID, '--limit', '500']).json.lines.filter((l) => l.kind === 'change' && l.what === 'removed');
    assert.equal(removed.length, 1);
    await sleep(2000);
    assert.equal(verb(sb, ['record', WORLD_ID, '--limit', '500']).json.lines.filter((l) => l.kind === 'problem').length, 1, 'one line, not one per look');
    writeFileSync(f, good);
    await waitFor(() => verb(sb, ['problems', WORLD_ID]).json.problems.length === 0, 5000, 'the problem cleared');
    const line = verb(sb, ['record', WORLD_ID, '--limit', '500']).json.lines.find((l) => l.kind === 'problem');
    assert.ok(line.cleared_at, 'cleared, with its instant');
    assert.notEqual(await nameOf(b, id), null, 'mended');
  } finally {
    await b.close();
    await cleanup(sb);
  }
});

test('S2: two files changed one after the other while the first one\'s snapshot is still being made: both changes are in the answers', async () => {
  const { sb, world, b } = await setup('s2-two', { OW_SERVICE_SLOW_SNAPSHOT_MS: '1500' });
  try {
    const all = events(world);
    const a = rename(all[11], 'First Of Two');
    await sleep(700);
    const c = rename(all[12], 'Second Of Two');
    await waitFor(async () => (await nameOf(b, a)) === 'First Of Two' && (await nameOf(b, c)) === 'Second Of Two', 10000, 'both changes');
    await sleep(2500);
    assert.equal(await nameOf(b, a), 'First Of Two', 'an older snapshot never replaces a newer');
    assert.equal(await nameOf(b, c), 'Second Of Two');
  } finally {
    await b.close();
    await cleanup(sb);
  }
});

test('S2: a new element file is taken in; a new path the reader would not count causes nothing', async () => {
  const { sb, world, b } = await setup('s2-new');
  try {
    const before = counts(sb);
    writeFileSync(join(world, 'elements', 'event', 'notes.txt'), 'not an element');
    writeFileSync(join(world, 'elements', 'nonsense.json'), '{}');
    mkdirSync(join(world, 'drafts'));
    writeFileSync(join(world, 'drafts', 'x.json'), '{}');
    await sleep(1500);
    assert.deepEqual(counts(sb), before, 'nothing read for paths that do not count');
    const body = JSON.parse(readFileSync(events(world)[0], 'utf8'));
    body.id = '0193aaaa-0000-7000-8000-00000000abcd';
    body.name = 'Brand New Event';
    writeFileSync(join(world, 'elements', 'event', 'brand-new.json'), JSON.stringify(body));
    await waitFor(async () => (await nameOf(b, body.id)) === 'Brand New Event', 5000, 'the new element');
    const newLine = verb(sb, ['record', WORLD_ID, '--limit', '500']).json.lines.find((l) => l.kind === 'change' && l.what === 'new');
    assert.equal(newLine.element.name, 'Brand New Event');
  } finally {
    await b.close();
    await cleanup(sb);
  }
});
