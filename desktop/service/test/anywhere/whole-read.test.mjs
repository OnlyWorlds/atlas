// A whole read goes through no link, one swapped in while it reads included. The glue alone, spoken
// to as the service speaks to it; a practice world is copied, one folder of it is swapped for a
// junction (a symlink where there are none) between its listing and its reading.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, symlinkSync, unlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bundleGlue } from '../../scripts/bundle-glue.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const OUTSIDE = 'Text From Outside The World';
const ROUNDS = Number(process.env.OW_WHOLE_ROUNDS ?? 3);
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'ow-whole-')));
const glue = process.env.OW_WHOLE_GLUE ?? await bundleGlue(join(base, 'glue.mjs'));

// Before each Character's file is opened the glue waits a moment, so a swap falls between two files.
const slow = join(base, 'slow.mjs');
writeFileSync(slow, `import { createRequire, syncBuiltinESMExports } from 'node:module';
const fsp = createRequire(import.meta.url)('node:fs/promises');
const open = fsp.open;
fsp.open = async (...a) => {
  if (/[\\\\/]character[\\\\/]/.test(a[0])) await new Promise((r) => setTimeout(r, 60));
  return open(...a);
};
syncBuiltinESMExports();
`);
const running = new Set();
after(async () => {
  for (const c of running) c.kill();
  await Promise.all([...running].map((c) => c.exitCode === null && c.signalCode === null && new Promise((r) => c.once('exit', r))));
  rmSync(base, { recursive: true, force: true, maxRetries: 5 });
});

function child(init) {
  const c = spawn(process.execPath, ['--import', pathToFileURL(slow).href, glue], { stdio: ['pipe', 'pipe', 'inherit'] });
  running.add(c);
  const waits = new Map();
  let buf = '', id = 0;
  c.stdout.setEncoding('utf8').on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
      const m = JSON.parse(buf.slice(0, i));
      waits.get(m.id)(m);
      waits.delete(m.id);
    }
  });
  const ask = (op, m = {}) => new Promise((ok) => { waits.set(++id, ok); c.stdin.write(JSON.stringify({ id, op, ...m }) + '\n'); });
  return { ask, ready: ask('init', init), end: () => c.stdin.end() };
}

function world(name) {
  const dir = join(base, name), folder = join(dir, 'world');
  cpSync(join(here, '..', 'fixtures', 'practice-world'), folder, { recursive: true });
  const chars = join(folder, 'elements', 'character'), outside = join(dir, 'outside');
  // twelve Characters and two of every other type: a round takes a moment, not half a minute
  for (const type of readdirSync(join(folder, 'elements'))) {
    const at = join(folder, 'elements', type);
    for (const f of readdirSync(at).sort().slice(type === 'character' ? 12 : 2)) unlinkSync(join(at, f));
  }
  mkdirSync(outside, { recursive: true });
  for (const f of readdirSync(chars)) {
    const body = JSON.parse(readFileSync(join(chars, f), 'utf8'));
    writeFileSync(join(outside, f), JSON.stringify({ ...body, name: OUTSIDE }));
  }
  return { folder, chars, outside, moved: join(dir, 'moved'), log: join(dir, 'reads.log') };
}
const link = (to, at) => symlinkSync(to, at, 'junction');
const unlink = (at) => (process.platform === 'win32' ? rmdirSync(at) : unlinkSync(at));
/** The rename waits for the moment between two files: a folder with an open file in it is not moved. */
async function rename(from, to) {
  for (const by = Date.now() + 8000; ;) {
    try { return renameSync(from, to); } catch (e) { if (Date.now() > by) throw e; }
    await new Promise((r) => setImmediate(r));
  }
}
const opened = (log, part) => existsSync(log) && readFileSync(log, 'utf8').includes(part);
async function until(what) {
  for (const by = Date.now() + 8000; !what();) {
    assert.ok(Date.now() < by, 'waited too long');
    await new Promise((r) => setTimeout(r, 1));
  }
}
/** Everything the set holds, as its client would answer it. */
async function textOf(c, set) {
  await c.ask('client', { set, client: set });
  await c.ask('tools', { clients: [set] });
  return JSON.stringify(await c.ask('call', { tool: 'list_elements', arguments: { type: 'character', limit: 100 } }));
}

test('a world at rest reads whole, every file', async () => {
  const w = world('rest');
  const c = child({});
  await c.ready;
  const r = await c.ask('whole', { set: 1, folder: w.folder });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.r.paths.filter((p) => p.startsWith('elements/character/')).length, 12);
  // the bytes, not only the names: each Character answers by the name in its file
  const text = await textOf(c, 1);
  for (const f of readdirSync(w.chars)) assert.ok(text.includes(JSON.stringify(JSON.parse(readFileSync(join(w.chars, f), 'utf8')).name).slice(1, -1)), f);
  c.end();
});

for (const back of [false, true]) {
  test(`a folder swapped for a link while it is read${back ? ', and put back' : ''}: no text from outside`, async () => {
    for (let n = 0; n < ROUNDS; n++) {
      const w = world(`swap-${back}-${n}`);
      const c = child({ holdOpenMs: 1, readsLog: w.log });
      await c.ready;
      const reading = c.ask('whole', { set: 1, folder: w.folder });
      await until(() => opened(w.log, join('elements', 'character')));
      await rename(w.chars, w.moved);
      link(w.outside, w.chars);
      if (back) {
        const size = statSync(w.log).size;
        await until(() => statSync(w.log).size > size + 200);
        unlink(w.chars);
        await rename(w.moved, w.chars);
      }
      const r = await reading;
      assert.ok(r.ok, JSON.stringify(r));
      const text = await textOf(c, 1);
      assert.ok(!text.includes(OUTSIDE), 'read through the link');
      const chars = r.r.paths.filter((p) => p.startsWith('elements/character/')).length;
      assert.ok(chars === 0 || (back && chars === 12), `the folder whole or not at all: ${chars} of 12`);
      c.end();
    }
  });
}
