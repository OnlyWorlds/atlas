// A whole read goes through no link, one swapped in while it reads included. The glue alone, spoken
// to as the service speaks to it; a practice world is copied, one folder of it is swapped for a
// junction (a symlink where there are none) between its listing and its reading.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, statSync, symlinkSync, unlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bundleGlue } from '../../scripts/bundle-glue.mjs';
import { removeFolder } from '../lib/links.mjs';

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
/** What a disk may do under the glue, loaded before it: `OW_DISK` names which, `OW_WHEN` a file that says
 *  it is time. */
const disk = join(base, 'disk.mjs');
writeFileSync(disk, `import { createRequire, syncBuiltinESMExports } from 'node:module';
const require = createRequire(import.meta.url);
const fsp = require('node:fs/promises'), fs = require('node:fs');
const { OW_DISK, OW_WHEN, OW_CHARS, OW_MOVED, OW_OUTSIDE, OW_GONE, OW_FOLDER } = process.env;
const open = fsp.open, final = fs.realpath.native;
const isChar = (p) => /[\\\\/]character[\\\\/]/.test(String(p));
const now = () => !OW_WHEN || fs.existsSync(OW_WHEN);
const rename = (from, to) => {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); } catch (e) { if (i > 400) throw e; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
};
let first = true, away = 0;
fsp.open = async (p, ...a) => {
  // the world's folder is renamed at a Character's turn, and back when four files were not there
  if (OW_DISK === 'folder-away' && isChar(p) && now()) {
    if (first) { first = false; rename(OW_FOLDER, OW_MOVED); }
    try { return await open(p, ...a); } finally { if (fs.existsSync(OW_MOVED) && (++away === 4 || OW_GONE)) rename(OW_MOVED, OW_FOLDER); }
  }
  if (OW_CHARS && isChar(p) && now()) {
    // a link is there when the first Character is opened, and gone again right after
    const swap = first;
    first = false;
    if (!swap) { await new Promise((r) => setTimeout(r, 300)); return open(p, ...a); }
    rename(OW_CHARS, OW_MOVED);
    fs.symlinkSync(OW_OUTSIDE, OW_CHARS, 'junction');
    try { return await open(p, ...a); } finally {
      if (process.platform === 'win32') fs.rmdirSync(OW_CHARS); else fs.unlinkSync(OW_CHARS);
      rename(OW_MOVED, OW_CHARS);
    }
  }
  // as one Character's turn comes, one that was read by then and that one itself get new names
  if (OW_DISK === 'rename' && first && String(p) === OW_GONE.split('|')[0].split('>')[0]) {
    first = false;
    await new Promise((r) => setTimeout(r, 300));
    for (const two of OW_GONE.split('|')) rename(...two.split('>'));
  }
  const fh = await open(p, ...a);
  // a program saves by removing the file and writing it anew, each time right after it was opened
  if (OW_DISK === 'saves' && !now() && String(p).endsWith('world.json')) { const b = fs.readFileSync(p); fs.unlinkSync(p); fs.writeFileSync(p, b); }
  if (OW_DISK === 'delete' && first) { first = false; for (const f of OW_GONE.split('|')) fs.unlinkSync(f); }
  if (OW_DISK === 'other-ids') {
    const stat = fh.stat.bind(fh);
    fh.stat = async (...o) => { const st = await stat(...o); st.ino += typeof st.ino === 'bigint' ? 1n : 1; return st; };
  }
  return fh;
};
if (OW_DISK === 'no-final-path') {
  fs.realpath.native = (p, ...a) => (now() ? setImmediate(() => a.at(-1)(Object.assign(new Error('this drive gives no final path'), { code: 'UNKNOWN' }))) : final(p, ...a));
}
syncBuiltinESMExports();
`);
/** What may happen between the first list of a world and the second: `OW_SECOND` names it. The last Character is
 *  gone as its turn comes, the others read by then, and `OW_LOG` counts the lists of the world's folder. */
const second = join(base, 'second.mjs');
writeFileSync(second, `import { createRequire, syncBuiltinESMExports } from 'node:module';
const require = createRequire(import.meta.url);
const fsp = require('node:fs/promises'), fs = require('node:fs'), path = require('node:path');
const { OW_SECOND: what, OW_FOLDER: world, OW_MOVED, OW_LAST, OW_FIRST, OW_LOG } = process.env;
const chars = path.join(world, 'elements', 'character'), at = (n) => path.join(chars, n);
const rename = (from, to) => {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); } catch (e) { if (i > 400) throw e; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
};
let lists = 0, first = true, again = true, away = true;
const open = fsp.open, readdir = fsp.readdir;
fsp.readdir = async (p, ...a) => {
  if (String(p) === world) fs.appendFileSync(OW_LOG, 'list ' + ++lists + '\\n');
  if (away && lists === 2 && ((what === 'away' && String(p) === world) || (what === 'vanish' && String(p) === chars))) { away = false; rename(chars, OW_MOVED); }
  return readdir(p, ...a);
};
fsp.open = async (p, ...a) => {
  if (first && String(p) === at(OW_LAST)) {
    first = false;
    await new Promise((r) => setTimeout(r, 200));
    if (what === 'twice') rename(at(OW_LAST), at('new-' + OW_LAST)); else fs.unlinkSync(at(OW_LAST));
    const places = path.join(world, 'elements', 'location');
    if (what === 'emptied') for (const f of fs.readdirSync(places)) fs.unlinkSync(path.join(places, f));
    if (what === 'moved') for (const f of fs.readdirSync(places)) rename(path.join(places, f), path.join(world, 'elements', 'object', f));
    if (what === 'case') rename(at(OW_FIRST), at(OW_FIRST.toUpperCase().replace('.JSON', '.json')));
  }
  if (what === 'twice' && again && String(p) === at('new-' + OW_LAST)) { again = false; rename(p, at('newer-' + OW_LAST)); }
  return open(p, ...a);
};
syncBuiltinESMExports();
`);
const running = new Set();
after(async () => {
  for (const c of running) c.kill();
  await Promise.all([...running].map((c) => c.exitCode === null && c.signalCode === null && new Promise((r) => c.once('exit', r))));
  removeFolder(base);
});

function child(init, env) {
  const c = spawn(process.execPath, ['--import', pathToFileURL(env?.OW_SECOND ? second : env ? disk : slow).href, glue], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, ...env } });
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

const charsOf = (r) => r.r.paths.filter((p) => p.startsWith('elements/character/'));

test('a world at rest reads whole, every file', async () => {
  const w = world('rest');
  const c = child({});
  await c.ready;
  const r = await c.ask('whole', { set: 1, folder: w.folder });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(charsOf(r).length, 12);
  // the bytes, not only the names: each Character answers by the name in its file
  const text = await textOf(c, 1);
  for (const f of readdirSync(w.chars)) assert.ok(text.includes(JSON.stringify(JSON.parse(readFileSync(join(w.chars, f), 'utf8')).name).slice(1, -1)), f);
  c.end();
});

test("the files the glue lists are the ones the SDK's own reader collects, odd names with them", async () => {
  const { entriesFromDirectory } = await import('@onlyworlds/sdk/folder');
  const w = world('list'), put = (rel) => { mkdirSync(dirname(join(w.folder, rel)), { recursive: true }); writeFileSync(join(w.folder, rel), '{}'); };
  for (const rel of ['Spatial/zone/a.json', 'notes/character/a.json', 'elements/loose.json', 'elements/nonsense/a.json', 'elements/character/deep/a.json', 'elements/character/.dot.json', 'elements/.dot/a.json',
    '.git/character/a.json', 'elements/character/half.json.crswap', 'elements/character/half.json~', 'elements/character/words.txt', 'elements/character/\u00e9 \u{1f33f}.json', 'elements/character/UPPER.JSON', 'readme.json']) put(rel);
  link(w.outside, join(w.folder, 'elements', 'linked'));
  const c = child({});
  await c.ready;
  const r = await c.ask('whole', { set: 1, folder: w.folder });
  c.end();
  assert.ok(r.ok, JSON.stringify(r));
  const sdk = (await entriesFromDirectory(w.folder)).map((e) => e.path);
  assert.deepEqual(r.r.paths, sdk);
  for (const rel of ['Spatial/zone/a.json', 'elements/nonsense/a.json']) assert.ok(sdk.includes(rel), rel);
  unlink(join(w.folder, 'elements', 'linked'));
});

test('a hidden element says so in a search and in the world index, not only when it is opened', async () => {
  const w = world('hidden'), at = join(w.chars, readdirSync(w.chars).sort()[0]), body = JSON.parse(readFileSync(at, 'utf8'));
  writeFileSync(at, JSON.stringify({ ...body, name: 'The Quiet Heir', hidden: true }));
  const c = child({});
  await c.ready;
  await c.ask('whole', { set: 1, folder: w.folder });
  await c.ask('client', { set: 1, client: 1 });
  await c.ask('tools', { clients: [1] });
  const said = (r) => JSON.parse((r.r.content ?? r.r.result?.content ?? r.r.contents ?? r.r.result?.contents)[0].text);
  const found = said(await c.ask('call', { tool: 'search_elements', arguments: { query: 'Quiet Heir' } })).results;
  assert.equal(found.length, 1);
  assert.equal(found[0].hidden, true);
  const other = said(await c.ask('call', { tool: 'search_elements', arguments: { query: JSON.parse(readFileSync(join(w.chars, readdirSync(w.chars).sort()[1]), 'utf8')).name } })).results.filter((h) => h.name !== 'The Quiet Heir'); // its text names others
  assert.ok(other.length > 0 && other.every((h) => h.hidden === undefined), JSON.stringify(other));
  const index = await c.ask('read', { uri: 'onlyworlds://world' });
  c.end();
  const line = JSON.stringify(said(index).types.character).match(/\{[^{}]*The Quiet Heir[^{}]*\}/);
  assert.ok(line, JSON.stringify(index).slice(0, 600));
  assert.equal(JSON.parse(line[0]).hidden, true);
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
      // none of a folder that is a link; of one put back, those that were there when they were read
      if (!back) assert.equal(charsOf(r).length, 0);
      c.end();
    }
  });
}

test('files deleted while the world is read are left out of it, and the read stands', async () => {
  const w = world('deleted');
  const gone = readdirSync(w.chars).sort().slice(-2);
  const c = child({}, { OW_DISK: 'delete', OW_GONE: gone.map((f) => join(w.chars, f)).join('|') });
  await c.ready;
  const r = await c.ask('whole', { set: 1, folder: w.folder });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(charsOf(r).length, 10);
  for (const f of gone) assert.ok(!r.r.paths.includes(`elements/character/${f}`), f);
  assert.ok(r.r.paths.some((p) => p.startsWith('elements/location/')), 'the folders after it are read');
  c.end();
});

test('files renamed while the world is read are in it once, under their new names', async () => {
  const w = world('renamed');
  const all = readdirSync(w.chars).sort(), two = [all.at(-1), all[0]];
  const c = child({}, { OW_DISK: 'rename', OW_GONE: two.map((f) => `${join(w.chars, f)}>${join(w.chars, `new-${f}`)}`).join('|') });
  await c.ready;
  const r = await c.ask('whole', { set: 1, folder: w.folder });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(charsOf(r).sort(), readdirSync(w.chars).map((f) => `elements/character/${f}`).sort());
  assert.equal(charsOf(r).filter((p) => p.includes('/new-')).length, 2);
  // the bytes too
  const text = await textOf(c, 1);
  for (const f of readdirSync(w.chars)) assert.ok(text.includes(JSON.stringify(JSON.parse(readFileSync(join(w.chars, f), 'utf8')).name).slice(1, -1)), f);
  c.end();
});

/** A whole read with `what` happening before its second list: its Characters, and how often the world was listed. */
async function readWhile(what) {
  const w = world(`second-${what}`), all = readdirSync(w.chars).sort();
  const c = child({}, { OW_SECOND: what, OW_FOLDER: w.folder, OW_MOVED: w.moved, OW_LAST: all.at(-1), OW_FIRST: all[0], OW_LOG: w.log });
  await c.ready;
  const r = await c.ask('whole', { set: 1, folder: w.folder });
  assert.ok(r.ok, JSON.stringify(r));
  c.end();
  const inFolder = () => readdirSync(w.chars).map((f) => `elements/character/${f}`).sort();
  const files = (type) => readdirSync(join(w.folder, 'elements', type)).map((f) => `elements/${type}/${f}`).sort();
  const read = (type) => r.r.paths.filter((p) => p.startsWith(`elements/${type}/`)).sort();
  return { files, read, chars: charsOf(r).sort(), all, inFolder, lists: readFileSync(w.log, 'utf8').trim().split('\n').length };
}
test('a file renamed twice while the world is read costs one more list, not a new start', async () => {
  const r = await readWhile('twice');
  assert.deepEqual(r.chars, r.inFolder());
  assert.ok(r.chars.some((p) => p.includes('/newer-')));
  assert.equal(r.lists, 3);
});
test('a folder of the world gone as it is listed again takes nothing with it that was read', async () => {
  const r = await readWhile('away');
  assert.deepEqual(r.chars, r.all.slice(0, -1).map((f) => `elements/character/${f}`));
});
test('a type whose every element was deleted after it was read, its folder still there, is read as empty', async () => {
  const r = await readWhile('emptied');
  assert.deepEqual(r.files('location'), []);
  assert.deepEqual(r.read('location'), []);
});
test('files moved to another folder after they were read are in it once, where they are now', async () => {
  const r = await readWhile('moved');
  assert.deepEqual(r.read('location'), []);
  assert.deepEqual(r.read('object'), r.files('object'));
});
test('a folder gone in the middle of the second list starts the read again, and does not fail it', async () => {
  const r = await readWhile('vanish');
  assert.equal(r.chars.length, 0); // it is away still
});
test("a file whose name changed in its letters' case alone is in it once", async () => {
  const r = await readWhile('case');
  assert.deepEqual(r.chars, r.inFolder());
});

test("the world's own folder is renamed away and back while it is read: every file is in it", async () => {
  const w = world('away'), when = join(w.folder, '..', 'when');
  const c = child({ holdOpenMs: 1, readsLog: w.log }, { OW_DISK: 'folder-away', OW_FOLDER: w.folder, OW_MOVED: w.moved });
  await c.ready;
  const r = await c.ask('whole', { set: 1, folder: w.folder });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(charsOf(r).length, 12);
  c.end();
  // so with one file read again
  const d = child({}, { OW_DISK: 'folder-away', OW_FOLDER: w.folder, OW_MOVED: w.moved, OW_WHEN: when, OW_GONE: 'back at once' });
  await d.ready;
  const one = charsOf(await d.ask('whole', { set: 1, folder: w.folder }))[0];
  writeFileSync(when, '');
  const again = await d.ask('files', { base: 1, set: 2, folder: w.folder, paths: [one] });
  assert.equal(again.r.results[one], 'read');
  assert.ok(again.r.paths.includes(one));
  // and with the folder away for good, nothing of the world is taken out: both reads fail
  await rename(w.folder, w.moved);
  assert.ok(!(await d.ask('files', { base: 1, set: 3, folder: w.folder, paths: [one] })).ok);
  assert.ok(!(await d.ask('whole', { set: 4, folder: w.folder })).ok);
  d.end();
});

test("the world's own folder is a link by now: nothing behind it is read", async () => {
  const w = world('root');
  const c = child({});
  await c.ready;
  assert.ok((await c.ask('whole', { set: 1, folder: w.folder })).ok);
  // the same world, every Character renamed, stands where the link leads
  const other = join(w.folder, '..', 'other');
  cpSync(w.folder, other, { recursive: true });
  for (const f of readdirSync(w.outside)) cpSync(join(w.outside, f), join(other, 'elements', 'character', f));
  renameSync(w.folder, w.moved);
  link(other, w.folder);
  const r = await c.ask('whole', { set: 2, folder: w.folder });
  assert.ok(!r.ok, 'read through the link');
  assert.match(r.error.message, /a link/);
  const one = `elements/character/${readdirSync(w.outside)[0]}`;
  const again = await c.ask('files', { base: 1, set: 3, folder: w.folder, paths: [one] });
  assert.equal(again.r.results[one], 'gone');
  unlink(w.folder);
  c.end();
});

test('a drive that gives no final path: a folder swapped for a link and back while a file is opened', async () => {
  const w = world('no-final');
  const c = child({}, { OW_DISK: 'no-final-path', OW_CHARS: w.chars, OW_MOVED: w.moved, OW_OUTSIDE: w.outside });
  await c.ready;
  const r = await c.ask('whole', { set: 1, folder: w.folder });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(charsOf(r).length, 12, 'the world reads on such a drive');
  assert.ok(!(await textOf(c, 1)).includes(OUTSIDE), 'read through the link');
  c.end();
});

test("a drive that gives no final path: the world's own folder is a link, from the start or meanwhile", async () => {
  for (const meanwhile of [false, true]) {
    const w = world(`no-final-root-${meanwhile}`), other = join(w.folder, '..', 'other');
    cpSync(w.folder, other, { recursive: true });
    for (const f of readdirSync(w.outside)) cpSync(join(w.outside, f), join(other, 'elements', 'character', f));
    const swap = async () => { await rename(w.folder, w.moved); link(other, w.folder); };
    const c = child({ holdOpenMs: 1, readsLog: w.log }, { OW_DISK: 'no-final-path' });
    await c.ready;
    if (!meanwhile) await swap();
    const reading = c.ask('whole', { set: 1, folder: w.folder });
    if (meanwhile) { await until(() => opened(w.log, join('elements', 'character'))); await swap(); }
    const r = await reading;
    assert.ok(!r.ok, 'read through the link');
    assert.match(r.error.message, /a link/);
    unlink(w.folder);
    c.end();
  }
});

test('a folder that had a final path has none now: the read fails, and is not made with less', async () => {
  const w = world('final-once'), when = join(w.folder, '..', 'when');
  const c = child({}, { OW_DISK: 'no-final-path', OW_WHEN: when });
  await c.ready;
  assert.ok((await c.ask('whole', { set: 1, folder: w.folder })).ok);
  writeFileSync(when, '');
  const r = await c.ask('whole', { set: 2, folder: w.folder });
  assert.ok(!r.ok, 'it went on without one');
  assert.match(r.error.message, /no final path/);
  assert.ok(!(await c.ask('files', { base: 1, set: 3, folder: w.folder, paths: ['world.json'] })).ok);
  c.end();
});

test('saves that remove a file and write it anew are not taken for a drive that numbers files otherwise', async () => {
  const w = world('saves'), when = join(w.folder, '..', 'when');
  const c = child({}, { OW_DISK: 'saves', OW_WHEN: when, OW_CHARS: w.chars, OW_MOVED: w.moved, OW_OUTSIDE: w.outside });
  await c.ready;
  // one at every try: the read is tried again later
  assert.ok(!(await c.ask('whole', { set: 1, folder: w.folder })).ok, 'each try met a save');
  // they are over, and one folder is swapped for a link and back while a file is opened
  writeFileSync(when, '');
  const r = await c.ask('whole', { set: 2, folder: w.folder });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(charsOf(r).length, 12);
  assert.ok(!(await textOf(c, 2)).includes(OUTSIDE), 'read through the link');
  c.end();
});

test('a drive that numbers an open file otherwise: the world reads, whole and file by file', async () => {
  const w = world('other-ids');
  const c = child({}, { OW_DISK: 'other-ids' });
  await c.ready;
  const r = await c.ask('whole', { set: 1, folder: w.folder });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(charsOf(r).length, 12);
  const one = charsOf(r)[0];
  assert.equal((await c.ask('files', { base: 1, set: 2, folder: w.folder, paths: [one] })).r.results[one], 'read');
  c.end();
});
