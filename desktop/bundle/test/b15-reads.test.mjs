// The adapter's reading (bridge/adapter.js), in Node with a shell of its own: files asked for together go in few
// calls, every one gets its own bytes or its own refusal, and one that never answers holds nobody up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../../bridge/adapter.js', import.meta.url), 'utf8').replace('__OW_APP_ORIGIN__', 'http://tauri.localhost');
const frame = (head, body = Buffer.alloc(0)) => {
  const h = Buffer.from(JSON.stringify(head)), n = Buffer.alloc(4);
  n.writeUInt32LE(h.length);
  const all = Buffer.concat([n, h, body]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length);
};
const stat = (name, size) => ({ kind: 'file', size, lastModified: 5, name });
const text = (token) => `words of ${token}`;

/** A page with the adapter in it, over `shell` (command to answer). `folder` lists one folder of `n` files. */
function page(n, shell, boot = {}) {
  const calls = [];
  const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
  const w = {
    __owBoot: boot, URL, DOMException, TextDecoder, TextEncoder, File, Blob, ReadableStream, WritableStream, DataView, Uint8Array, ArrayBuffer, Map, Set, WeakMap, JSON, Promise, Error, TypeError, Object, Array, String, Number, Date, Event, setTimeout, clearTimeout, queueMicrotask,
    location: new URL('http://tauri.localhost/'), sessionStorage: store(), localStorage: store(), history: { state: null, pushState() {}, replaceState() {} }, addEventListener() {}, dispatchEvent() {},
    __TAURI_INTERNALS__: { invoke: async (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === 'pick_folder') return { token: 'root', name: 'root' };
      if (cmd === 'fs_list') return Array.from({ length: n }, (_, i) => ({ token: `t${i}`, name: `f${i}.json`, kind: 'file' }));
      return shell(cmd, args);
    } },
  };
  w.window = w; w.top = w; w.Window = class {}; w.self = w;
  vm.runInNewContext(SOURCE, w);
  const files = async () => { const dir = await w.showDirectoryPicker(), out = []; for await (const f of dir.values()) out.push(f); calls.length = 0; return out; };
  return { files, calls, vault: w.__owShell.vault };
}
const one = async (cmd, { token }) => { const b = Buffer.from(text(token)); return frame(stat(token, b.length), b); };
const many = async ({ tokens }, row = () => null) => {
  const body = [];
  const head = tokens.map((t, i) => { const other = row(t, i); if (other) return other; const b = Buffer.from(text(t)); body.push(b); return stat(t, b.length); });
  return frame(head, Buffer.concat(body));
};
const read = async (f) => { try { return await (await f.getFile()).text(); } catch (e) { return `refused: ${e.name}`; } };
const all = (n) => Array.from({ length: n }, (_, i) => text(`t${i}`));

test('files asked for in one turn go together, each with its own bytes', async () => {
  const p = page(1000, (cmd, a) => (cmd === 'fs_read' ? one(cmd, a) : many(a)));
  const files = await p.files();
  assert.deepEqual(await Promise.all(files.map(read)), all(1000));
  assert.deepEqual(p.calls.map((c) => [c.cmd, c.args.tokens.length]), [['fs_read_many', 256], ['fs_read_many', 256], ['fs_read_many', 256], ['fs_read_many', 232]]);
});

test('a file asked for alone is read alone, and read again each time', async () => {
  let turn = 0;
  const p = page(1, (cmd, { token }) => { if (cmd !== 'fs_read') return null; const b = Buffer.from(`turn ${++turn}`); return frame(stat(token, b.length), b); });
  const [f] = await p.files();
  assert.deepEqual([await read(f), await read(f)], ['turn 1', 'turn 2']);
  assert.deepEqual(p.calls.map((c) => c.cmd), ['fs_read', 'fs_read']);
});

test('one refused, one left for later and one too slow: each is answered, and none is another\'s', async () => {
  const p = page(300, (cmd, a) => (cmd === 'fs_read' ? one(cmd, a) : many(a, (t, i) => (t === 't3' ? { error: { name: 'NotFoundError', message: 'gone' } } : t === 't5' ? { slow: true } : i >= 100 ? { later: true } : null))));
  const want = all(300);
  want[3] = 'refused: NotFoundError';
  const files = await p.files();
  assert.deepEqual(await Promise.all(files.map(read)), want);
  assert.deepEqual(p.calls.filter((c) => c.cmd === 'fs_read' && c.args.token === 't5').length, 1);
});

test('a call that fails refuses every file it asked for', async () => {
  const p = page(3, () => Promise.reject('the view is closing'));
  const files = await p.files();
  assert.deepEqual(await Promise.all(files.map(read)), ['refused: OperationError', 'refused: OperationError', 'refused: OperationError']);
});

test('files that never answer hold up nobody else', { timeout: 10000 }, async () => {
  const p = page(40, (cmd, a) => (cmd === 'fs_read' && Number(a.token.slice(1)) < 8 ? new Promise(() => {}) : cmd === 'fs_read' ? one(cmd, a) : many(a)));
  const files = await p.files();
  for (const f of files.slice(0, 8)) { void read(f); await new Promise((r) => setTimeout(r, 5)); }
  assert.deepEqual(await Promise.all(files.slice(8).map(read)), all(40).slice(8));
});

test('an answer that leaves one out is no answer: every file of it is refused, and the reading goes on', { timeout: 10000 }, async () => {
  const p = page(300, (cmd, a) => (cmd === 'fs_read' ? one(cmd, a) : many({ tokens: a.tokens.filter((t) => t !== 't100') })));
  const files = await p.files();
  const got = await Promise.all(files.map(read));
  assert.deepEqual(got.slice(0, 256), Array(256).fill('refused: Error'));
  assert.deepEqual(got.slice(256), all(300).slice(256));
  assert.equal(await read(files[7]), text('t7'));
});

test('a folder that never answers: so many of its files at a time, and another folder\'s slow file still comes', { timeout: 10000 }, async () => {
  let out = 0, most = 0;
  const dead = (t) => Number(t.slice(1)) < 200;
  const p = page(204, (cmd, a) => {
    if (cmd !== 'fs_read') return many(a, (t) => (dead(t) ? { slow: 'one' } : { slow: 'other' }));
    if (!dead(a.token)) return one(cmd, a);
    most = Math.max(most, ++out);
    return new Promise(() => {});
  });
  const files = await p.files();
  for (const f of files.slice(0, 200)) void read(f);
  assert.deepEqual(await Promise.all(files.slice(200).map(read)), all(204).slice(200));
  assert.equal(most, 32);
});

test('files of a slow folder that do answer all come, each once', { timeout: 10000 }, async () => {
  const p = page(200, (cmd, a) => (cmd === 'fs_read' ? new Promise((r) => setTimeout(() => r(one(cmd, a)), 3)) : many(a, () => ({ slow: 'one' }))));
  const files = await p.files();
  assert.deepEqual(await Promise.all(files.map(read)), all(200));
  assert.equal(p.calls.filter((c) => c.cmd === 'fs_read').length, 200);
});

test('those left for later go behind the ones not asked for yet', async () => {
  const p = page(1500, (cmd, a) => (cmd === 'fs_read' ? one(cmd, a) : many(a, (t, i) => (i >= 200 ? { later: true } : null))));
  const files = await p.files();
  assert.deepEqual(await Promise.all(files.map(read)), all(1500));
  const asked = p.calls.flatMap((c) => c.args.tokens ?? [c.args.token]);
  assert.ok(asked.indexOf('t1499') < asked.lastIndexOf('t200'), 'the last file waited for those put off');
});

test('a stored folder on a drive that never answers comes back, and so does every other world\'s', { timeout: 10000 }, async () => {
  const never = new Promise(() => {});
  const live = { 'v.live': { token: 'live', name: 'live', kind: 'directory' } };
  const p = page(0, async (cmd, a) => {
    // the shell knows what `v.dead` is; `v.old` it has to ask its drive about
    if (cmd === 'vault_load') return a.token === 'v.dead' ? { token: 'dead', name: 'dead', kind: 'directory' } : a.token === 'v.old' ? never : live[a.token] ?? Promise.reject({ name: 'NotFoundError', message: '' });
    if (cmd === 'fs_child') return a.token === 'live' ? { token: 't1', name: a.name, kind: 'file' } : never;
    return cmd === 'fs_read' && a.token === 't1' ? one(cmd, a) : never;
  });
  p.calls.length = 0;
  const old = p.vault.rebuild('v.old');
  const [dead, other, unknown] = await Promise.all(['v.dead', 'v.live', 'v.gone'].map((t) => p.vault.rebuild(t)));
  assert.deepEqual([dead.name, dead.kind, other.name, unknown], ['dead', 'directory', 'live', undefined]);
  assert.deepEqual(p.calls.map((c) => c.cmd), Array(4).fill('vault_load'), 'a handle comes back with nothing asked of its folder');
  // an open that waits in the silent folder, and the other world read meanwhile
  const waits = dead.getFileHandle('world.json');
  assert.equal(await read(await other.getFileHandle('world.json')), text('t1'));
  assert.equal(await Promise.race([old, waits, new Promise((r) => setTimeout(() => r('waiting'), 50))]), 'waiting');
});
