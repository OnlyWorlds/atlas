/**
 * P1 and §8's failure contract: the adapter answers as Chrome does, on a real
 * folder, the disk read by this (separate) process after each write.
 * - the 32 checks of desktop/contract.js (the packet's list, copied unchanged)
 * - a file held open by another process, per operation (§9.5, measured in
 *   Chrome 158: desktop/measurements/chrome-busy.json)
 * - names with %, +, a space and non-ASCII letters; names refused natively
 * - staged writes: nothing lands before close, abort and a failed write leave
 *   the old file whole, binary as well as JSON; paths past 260 characters
 */
import { test, expect } from 'playwright/test';
import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { launchApp, readDisk, type App } from '../lib/app';
import { holdFile } from '../lib/hold';
import { DESKTOP } from '../lib/launch-md';

test.describe.configure({ mode: 'serial' });
let app: App;
test.beforeAll(async () => {
  app = await launchApp();
  await app.page.exposeFunction('owDiskRead', () => readDisk(app.grant!));
});
test.afterAll(async () => { await app?.close().catch(() => app.kill()); });

const freshRoot = () => app.page.evaluate(async () => { await (window as any).__atlasTestApi.grantRoot({ clear: true }); });

test('the 32 adapter checks of contract.js, the disk read from outside', async () => {
  await freshRoot();
  await app.page.evaluate(readFileSync(join(DESKTOP, 'contract.js'), 'utf8'));
  const results = await app.page.evaluate(async () => {
    const root = await (window as any).__atlasTestApi.grantRoot();
    // The bridge of contract.js: a path spelled by the page, walked name by name.
    const walk = async (p: string, create: boolean) => {
      const parts = p.split(/[\\/]/).filter(s => s !== '');
      const file = parts.pop()!;
      let dir = root;
      for (const s of parts) dir = await dir.getDirectoryHandle(s, { create });
      return dir.getFileHandle(file, { create });
    };
    const bridge = {
      readFile: async (p: string) => new Uint8Array(await (await (await walk(p, false)).getFile()).arrayBuffer()),
      writeFile: async (p: string, bytes: Uint8Array) => { const w = await (await walk(p, true)).createWritable(); await w.write(bytes); await w.close(); },
    };
    return (globalThis as any).runFsContract(root, bridge, () => (window as any).owDiskRead());
  });
  for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.step} :: ${r.method} :: ${r.detail}`);
  expect(results).toHaveLength(32);
  expect(results.filter((r: any) => !r.ok).map((r: any) => `${r.step}: ${r.detail}`)).toEqual([]);
});

test('a file held by another process answers per operation as Chrome does, and stays whole', async () => {
  await freshRoot();
  const file = join(app.grant!, 'held.json');
  writeFileSync(file, '{"before":true}\n');
  const op = async (setup: string, act: string) => {
    await app.page.evaluate(setup);
    const release = await holdFile(file, 'ReadWrite', 'None');
    try {
      return await app.page.evaluate(`(async () => { try { ${act}; return 'ok'; } catch (e) { return e.name; } })()`);
    } finally { await release(); }
  };
  const fh = `window.__h = await (await window.__atlasTestApi.grantRoot()).getFileHandle('held.json');`;
  const got = {
    read: await op(`(async()=>{${fh}})()`, `await (await window.__h.getFile()).text()`),
    stagingKeep: await op(`(async()=>{${fh}})()`, `const w = await window.__h.createWritable({ keepExistingData: true }); await w.abort()`),
    stagingFresh: await op(`(async()=>{${fh}})()`, `const w = await window.__h.createWritable(); await w.write('x'); await w.abort()`),
    commit: await op(`(async()=>{${fh} window.__w = await window.__h.createWritable(); await window.__w.write('{"after":true}\\n');})()`, `await window.__w.close()`),
  };
  expect(got).toEqual({ read: 'NotReadableError', stagingKeep: 'NoModificationAllowedError', stagingFresh: 'ok', commit: 'InvalidStateError' });
  expect(readFileSync(file, 'utf8')).toBe('{"before":true}\n');
  // the hold gone, the same write lands
  const after = await app.page.evaluate(`(async () => { ${fh} const w = await window.__h.createWritable(); await w.write('{"after":true}\\n'); await w.close(); return (await window.__h.getFile()).text(); })()`);
  expect(after).toBe('{"after":true}\n');
  expect(readFileSync(file, 'utf8')).toBe('{"after":true}\n');
});

test('a held file under a share that lets others read still refuses only the commit', async () => {
  await freshRoot();
  const file = join(app.grant!, 'shared.json');
  writeFileSync(file, 'old');
  await app.page.evaluate(`(async()=>{ window.__h = await (await window.__atlasTestApi.grantRoot()).getFileHandle('shared.json'); window.__w = await window.__h.createWritable(); await window.__w.write('new'); })()`);
  const release = await holdFile(file, 'Read', 'Read');
  const r = await app.page.evaluate(`(async () => { const t = await (await window.__h.getFile()).text(); try { await window.__w.close(); return t + '|ok'; } catch (e) { return t + '|' + e.name; } })()`);
  await release();
  expect(r).toBe('old|InvalidStateError');
  expect(readFileSync(file, 'utf8')).toBe('old');
});

test('a read-only file answers as Chrome 158 measured: NoModificationAllowedError at createWritable', async () => {
  await freshRoot();
  const file = join(app.grant!, 'readonly.json');
  writeFileSync(file, 'old');
  chmodSync(file, 0o444);
  const name = await app.page.evaluate(`(async () => { const h = await (await window.__atlasTestApi.grantRoot()).getFileHandle('readonly.json'); try { const w = await h.createWritable(); return 'opened'; } catch (e) { return e.name; } })()`);
  chmodSync(file, 0o666);
  expect(name).toBe('NoModificationAllowedError');
  expect(readFileSync(file, 'utf8')).toBe('old');
});

test('a refusal by the file\'s access list is not a hold, and is never answered as busy', async () => {
  await freshRoot();
  const file = join(app.grant!, 'denied.json');
  writeFileSync(file, 'old');
  const user = process.env.USERNAME!;
  spawnSync('icacls', [file, '/deny', `${user}:(W,D)`]);
  const name = await app.page.evaluate(`(async () => { const h = await (await window.__atlasTestApi.grantRoot()).getFileHandle('denied.json'); try { const w = await h.createWritable(); await w.write('new'); await w.close(); return 'ok'; } catch (e) { return e.name; } })()`);
  spawnSync('icacls', [file, '/remove:d', user]);
  expect(['InvalidStateError', 'NoModificationAllowedError', 'NotReadableError', 'ok']).not.toContain(name);
  expect(readFileSync(file, 'utf8')).toBe('old');
});

test('names with %, +, a space and non-ASCII letters reach the disk as spelled', async () => {
  await freshRoot();
  const names = ['100% done.json', 'a+b.json', 'two words.json', 'Ærwyn öre ✦ 東京.json', 'x%2F..%5C.json'];
  await app.page.evaluate(async (names) => {
    const root = await (window as any).__atlasTestApi.grantRoot();
    const dir = await root.getDirectoryHandle('Sæl dir +%', { create: true });
    for (const n of names) { const w = await (await dir.getFileHandle(n, { create: true })).createWritable(); await w.write(n); await w.close(); }
  }, names);
  const disk = readDisk(app.grant!);
  for (const n of names) expect(disk['Sæl dir +%/' + n]).toBe(n);
  const listed = await app.page.evaluate(async () => {
    const dir = await (await (window as any).__atlasTestApi.grantRoot()).getDirectoryHandle('Sæl dir +%');
    const out: string[] = []; for await (const k of dir.keys()) out.push(k); return out.sort();
  });
  expect(listed).toEqual([...names].sort());
});

test('names a folder must not hold are refused at the native side, and nothing lands', async () => {
  await freshRoot();
  const bad = ['a/b', 'a\\b', '.', '..', 'x:stream', 'C:', 'trailing.', 'trailing ', 'CON', 'nul.txt', 'COM1', 'LPT9.json', '', 'a\u0000b'];
  const res = await app.page.evaluate(async (bad) => {
    const inv = (window as any).__TAURI_INTERNALS__.invoke;
    const root = await (window as any).__owShell.test.rootToken();
    const out: Record<string, string> = {};
    for (const n of bad) {
      try { await inv('fs_child', { token: root, name: n, kind: 'file', create: true }); out[n] = 'accepted'; } catch (e: any) { out[n] = 'refused'; }
    }
    return out;
  }, bad);
  for (const n of bad) expect(res[n], JSON.stringify(n)).toBe('refused');
  expect(Object.keys(readDisk(app.grant!))).toEqual([]);
});

test('staged writes: binary and JSON, nothing before close, abort and a failed write leave the old file', async () => {
  await freshRoot();
  const out = await app.page.evaluate(async () => {
    const root = await (window as any).__atlasTestApi.grantRoot();
    const disk = () => (window as any).owDiskRead();
    const bin = new Uint8Array(4096).map((_, i) => (i * 7 + 3) & 255);
    const fh = await root.getFileHandle('pic.webp', { create: true });
    let w = await fh.createWritable(); await w.write(bin); await w.close();
    const r: Record<string, unknown> = {};
    r.binary = Array.from(new Uint8Array(await (await fh.getFile()).arrayBuffer())).every((b, i) => b === bin[i]);
    w = await fh.createWritable(); await w.write(new Uint8Array([1, 2, 3]));
    await w.seek(1); await w.write(new Uint8Array([9])); await w.truncate(2);
    r.midSize = (await fh.getFile()).size;
    await w.abort();
    r.afterAbort = (await fh.getFile()).size;
    w = await fh.createWritable({ keepExistingData: true }); await w.truncate(10); await w.close();
    r.truncated = (await fh.getFile()).size;
    const j = await root.getFileHandle('one.json', { create: true });
    w = await j.createWritable(); await w.write('{"a":1}\r\n'); await w.close();
    r.crlfKept = await (await j.getFile()).text();
    w = await j.createWritable(); await w.write('{"a":2}');
    let failed = 'no';
    try { await w.write({ type: 'write', position: -5, data: 'x' } as any); } catch (e: any) { failed = e.name; }
    try { await w.close(); } catch { /* errored stream */ }
    r.failedWrite = failed;
    r.afterFailed = await (await j.getFile()).text();
    r.disk = Object.keys(await disk()).sort();
    return r;
  });
  expect(out.binary).toBe(true);
  expect(out.midSize).toBe(4096);
  expect(out.afterAbort).toBe(4096);
  expect(out.truncated).toBe(10);
  expect(out.crlfKept).toBe('{"a":1}\r\n');
  expect(out.failedWrite).not.toBe('no');
  expect(out.afterFailed).toBe('{"a":1}\r\n');
  // no staging file is ever listed or left behind once a write settled
  expect(out.disk).toEqual(['one.json', 'pic.webp']);
});

test('files asked for together come in a few calls, each with its own bytes or its own refusal', async () => {
  await freshRoot();
  const N = 600;
  for (let i = 0; i < N; i++) writeFileSync(join(app.grant!, `f${i}.json`), `{"n":${i},"word":"${'é'.repeat(i % 50)}"}\n`);
  writeFileSync(join(app.grant!, 'empty.json'), '');
  writeFileSync(join(app.grant!, 'large.bin'), Buffer.alloc(9 << 20, 7)); // more than one answer holds
  writeFileSync(join(app.grant!, 'kept.json'), '{"kept":true}\n');
  const release = await holdFile(join(app.grant!, 'kept.json'), 'ReadWrite', 'None');
  const r = await app.page.evaluate(async (N) => {
    const calls: Record<string, number> = {};
    const real = window.fetch;
    window.fetch = function (this: unknown, u: any, o: any) { const c = /ipc\.localhost\/([a-z_]+)/.exec(String(u?.url ?? u))?.[1]; if (c) calls[c] = (calls[c] ?? 0) + 1; return real.call(window, u, o); } as typeof fetch;
    try {
      const root = await (window as any).__atlasTestApi.grantRoot();
      const names: string[] = [...Array.from({ length: N }, (_, i) => `f${i}.json`), 'empty.json', 'large.bin', 'kept.json'];
      const handles = await Promise.all(names.map((n: string) => root.getFileHandle(n)));
      const gone = await root.getFileHandle('f0.json');
      await root.removeEntry('f0.json');
      const got = await Promise.all([...handles.slice(1), gone].map(async (h: any) => {
        try { const f = await h.getFile(); return { name: h.name, as: f.name, size: f.size, modified: f.lastModified > 0, text: h.name === 'large.bin' ? '' : await f.text().catch((e: any) => 'text: ' + e.name) }; } catch (e: any) { return { name: h.name, refused: e.name }; }
      }));
      return { got, calls };
    } finally { window.fetch = real; }
  }, N).finally(release);
  const of = (n: string) => r.got.find((g: any) => g.name === n) as any;
  for (let i = 1; i < N; i++) expect(of(`f${i}.json`)).toEqual({ name: `f${i}.json`, as: `f${i}.json`, size: Buffer.byteLength(`{"n":${i},"word":"${'é'.repeat(i % 50)}"}\n`), modified: true, text: `{"n":${i},"word":"${'é'.repeat(i % 50)}"}\n` });
  expect(of('empty.json')).toMatchObject({ size: 0, text: '' });
  expect(of('large.bin')).toMatchObject({ size: 9 << 20 });
  // held by another program: its size is known, its words refuse, and nobody beside it is kept waiting
  expect(of('kept.json')).toMatchObject({ size: 14, text: 'text: NotReadableError' });
  expect(of('f0.json')).toEqual({ name: 'f0.json', refused: 'NotFoundError' });
  const reads = (r.calls.fs_read ?? 0) + (r.calls.fs_read_many ?? 0);
  console.log(`${N + 2} files in ${reads} calls: ${JSON.stringify(r.calls)}`);
  expect(r.calls.fs_read_many).toBeGreaterThan(0);
  expect(reads).toBeLessThan(40);
});

test('a world whose element paths pass 260 characters: write, reopen, replace and remove', async () => {
  await freshRoot();
  const seg = 'a-rather-long-folder-name-for-a-region-of-the-world';
  const res = await app.page.evaluate(async (seg) => {
    let dir = await (window as any).__atlasTestApi.grantRoot();
    const chain = [];
    for (let i = 0; i < 6; i++) { dir = await dir.getDirectoryHandle(`${i}-${seg}`, { create: true }); chain.push(dir); }
    const fh = await dir.getFileHandle('an-element-with-a-long-name-0123456789abcdef.json', { create: true });
    let w = await fh.createWritable(); await w.write('{"v":1}'); await w.close();
    const reopened = await (await dir.getFileHandle('an-element-with-a-long-name-0123456789abcdef.json')).getFile();
    const first = await reopened.text();
    w = await fh.createWritable(); await w.write('{"v":2}'); await w.close();
    const second = await (await fh.getFile()).text();
    await dir.removeEntry('an-element-with-a-long-name-0123456789abcdef.json');
    let gone = false; try { await dir.getFileHandle('an-element-with-a-long-name-0123456789abcdef.json'); } catch (e: any) { gone = e.name === 'NotFoundError'; }
    return { first, second, gone };
  }, seg);
  expect(res).toEqual({ first: '{"v":1}', second: '{"v":2}', gone: true });
  expect(join(app.grant!, ...Array.from({ length: 6 }, (_, i) => `${i}-${seg}`)).length).toBeGreaterThan(260);
});
