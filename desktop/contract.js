/*
 * contract.js: runs Atlas's File System Access contract against a directory handle
 * (the adapter over a real folder), checking each step against the real disk through
 * `disk()`, an independent read of the folder done by the shell outside the bridge:
 *   disk() -> { 'a/b/one.json': '<utf8 text>', 'a': '<dir>', ... }
 * Also: runFsTiming(dir, n) for n serial small JSON writes then n reads.
 * Results: [{ step, method, ok, detail }].
 */
(function (global) {
  'use strict';

  async function runFsContract(root, bridge, disk) {
    const results = [];
    const step = async (name, method, fn) => {
      try {
        const detail = await fn();
        results.push({ step: name, method, ok: true, detail: detail === undefined ? '' : String(detail) });
      } catch (err) {
        results.push({ step: name, method, ok: false, detail: `${err && err.name}: ${err && err.message}` });
      }
    };
    const expect = (cond, msg) => { if (!cond) throw new Error('expectation failed: ' + msg); };
    const expectThrows = async (fn, errName) => {
      try { await fn(); } catch (err) {
        if (err && err.name === errName) return `threw ${err.name}`;
        throw new Error(`threw ${err && err.name} (${err && err.message}), wanted ${errName}`);
      }
      throw new Error(`did not throw, wanted ${errName}`);
    };
    const onDisk = async (path) => (await disk())[path];

    let a, b, one;

    await step('root is a directory handle', 'kind/name', async () => {
      expect(root.kind === 'directory', 'kind');
      expect(typeof root.name === 'string', 'name');
      return `kind=${root.kind} name=${root.name}`;
    });
    await step('nested directories created', 'getDirectoryHandle({create:true})', async () => {
      a = await root.getDirectoryHandle('a', { create: true });
      b = await a.getDirectoryHandle('b', { create: true });
      expect((await onDisk('a')) === '<dir>' && (await onDisk('a/b')) === '<dir>', 'a/b on disk');
      return 'a/b exists on disk';
    });
    await step('existing directory reopened', 'getDirectoryHandle()', async () => {
      const again = await root.getDirectoryHandle('a');
      expect(again.kind === 'directory' && again.name === 'a', 'reopen');
    });
    await step('missing directory', 'getDirectoryHandle() NotFoundError', () => expectThrows(() => root.getDirectoryHandle('missing'), 'NotFoundError'));
    await step('missing file', 'getFileHandle() NotFoundError', () => expectThrows(() => root.getFileHandle('missing.json'), 'NotFoundError'));
    await step('file created empty', 'getFileHandle({create:true})', async () => {
      one = await b.getFileHandle('one.json', { create: true });
      expect((await onDisk('a/b/one.json')) === '', 'empty file on disk');
      return 'a/b/one.json exists, 0 bytes';
    });
    const body1 = JSON.stringify({ id: 'x1', name: 'First', note: 'a longer body to be overwritten by a shorter one' }, null, 2);
    await step('write JSON string', 'createWritable() write(string) close()', async () => {
      const w = await one.createWritable();
      await w.write(body1);
      await w.close();
      expect((await onDisk('a/b/one.json')) === body1, 'disk text equals body1');
      return `${body1.length} chars on disk`;
    });
    const body2 = JSON.stringify({ id: 'x1', name: 'Short' });
    await step('overwrite with shorter body', 'createWritable() replaces whole file', async () => {
      const w = await one.createWritable();
      await w.write(body2);
      await w.close();
      const got = await onDisk('a/b/one.json');
      expect(got === body2, `disk is body2, got ${JSON.stringify(got)}`);
    });
    await step("Atlas's writeJsonOnce pattern", 'truncate(0) write close + getFile().text() read-back', async () => {
      const body3 = JSON.stringify({ id: 'x1', name: 'Third', list: [1, 2, 3] });
      const w = await one.createWritable();
      await w.truncate(0);
      await w.write(body3);
      await w.close();
      const back = await (await one.getFile()).text();
      expect(back === body3, 'read-back');
      expect((await onDisk('a/b/one.json')) === body3, 'disk');
    });
    await step('keepExistingData append', 'createWritable({keepExistingData:true}) write({type:write,position})', async () => {
      const before = await onDisk('a/b/one.json');
      const w = await one.createWritable({ keepExistingData: true });
      await w.write({ type: 'write', position: before.length, data: '\n//tail' });
      await w.close();
      expect((await onDisk('a/b/one.json')) === before + '\n//tail', 'appended on disk');
    });
    await step('nothing lands before close', 'write() then disk unchanged until close()', async () => {
      const before = await onDisk('a/b/one.json');
      const w = await one.createWritable();
      await w.write('PENDING');
      const mid = await onDisk('a/b/one.json');
      await w.close();
      expect(mid === before, 'disk unchanged before close');
      expect((await onDisk('a/b/one.json')) === 'PENDING', 'disk after close');
    });
    await step('abort leaves the file', 'createWritable() write() abort()', async () => {
      const w = await one.createWritable();
      await w.write('SHOULD-NOT-LAND');
      await w.abort();
      expect((await onDisk('a/b/one.json')) === 'PENDING', 'unchanged after abort');
    });
    await step('write after close refused', 'write() after close TypeError', async () => {
      const other = await b.getFileHandle('closed.json', { create: true });
      const w = await other.createWritable();
      await w.close();
      // Chrome's own writable throws TypeError here ("Cannot write to a CLOSED writable stream",
      // Chrome 148 measured); the file goes whatever the step answers, so no later step counts it
      try { return await expectThrows(() => w.write('x'), 'TypeError'); }
      finally { await b.removeEntry('closed.json'); }
    });
    await step('Blob, ArrayBuffer, Uint8Array, seek', 'write(Blob|ArrayBuffer|view) seek()', async () => {
      const f = await b.getFileHandle('bin.dat', { create: true });
      const w = await f.createWritable();
      await w.write(new Blob(['AB']));
      await w.write(new TextEncoder().encode('CD').buffer);
      await w.write(new TextEncoder().encode('EF'));
      await w.seek(0);
      await w.write('z');
      await w.close();
      const got = await onDisk('a/b/bin.dat');
      expect(got === 'zBCDEF', `got ${got}`);
    });
    await step('write a File from getFile() (folder-store copy)', 'write(File)', async () => {
      const src = await one.getFile();
      const dst = await b.getFileHandle('copy.json', { create: true });
      const w = await dst.createWritable();
      await w.write(src);
      await w.close();
      expect((await onDisk('a/b/copy.json')) === 'PENDING', 'copied');
    });
    await step('getFile members', 'getFile(): text arrayBuffer size lastModified name instanceof File', async () => {
      const f = await one.getFile();
      expect(f instanceof File, 'instanceof File');
      expect(f.name === 'one.json', 'name');
      expect(f.size === 7, 'size ' + f.size);
      expect((await f.text()) === 'PENDING', 'text');
      expect(new Uint8Array(await f.arrayBuffer()).length === 7, 'arrayBuffer');
      expect(Math.abs(f.lastModified - Date.now()) < 120000, 'lastModified recent: ' + f.lastModified);
      return `size=${f.size} lastModified=${f.lastModified}`;
    });
    await step('unicode name round trip', 'getFileHandle(unicode) + disk', async () => {
      const name = 'Ærwyn ✦ öre.json';
      const f = await b.getFileHandle(name, { create: true });
      const w = await f.createWritable();
      await w.write('{"name":"Ærwyn ✦"}');
      await w.close();
      expect((await onDisk('a/b/' + name)) === '{"name":"Ærwyn ✦"}', 'disk');
      const names = []; for await (const k of b.keys()) names.push(k);
      expect(names.includes(name), 'listed');
    });
    await step('list entries', 'entries() keys() values() for-await', async () => {
      const ents = []; for await (const [n, h] of b.entries()) ents.push(`${n}:${h.kind}`);
      const vals = []; for await (const h of b.values()) vals.push(h.name);
      const keys = []; for await (const k of b.keys()) keys.push(k);
      const it = []; for await (const [n] of b) it.push(n);
      await a.getDirectoryHandle('sib', { create: true });
      const top = []; for await (const [n, h] of a.entries()) top.push(`${n}:${h.kind}`);
      expect(ents.length === 4 && vals.length === 4 && keys.length === 4 && it.length === 4, `counts ${ents.length}/${vals.length}/${keys.length}/${it.length}`);
      expect(top.sort().join(',') === 'b:directory,sib:directory', 'a lists ' + top.join(','));
      return ents.sort().join(', ');
    });
    await step('kind mismatch', 'getFileHandle(dir) / getDirectoryHandle(file) TypeMismatchError', async () => {
      const r1 = await expectThrows(() => a.getFileHandle('b'), 'TypeMismatchError');
      const r2 = await expectThrows(() => b.getDirectoryHandle('one.json'), 'TypeMismatchError');
      return `${r1}; ${r2}`;
    });
    await step('resolve', 'resolve(descendant) / resolve(outside)', async () => {
      const p = await root.resolve(one);
      expect(JSON.stringify(p) === '["a","b","one.json"]', 'path ' + JSON.stringify(p));
      const sib = await a.getDirectoryHandle('sib');
      const none = await b.resolve(sib);
      expect(none === null, 'outside -> null');
      const self = await a.resolve(a);
      expect(Array.isArray(self) && self.length === 0, 'self -> []');
      return JSON.stringify(p);
    });
    await step('isSameEntry', 'isSameEntry(same / different / other kind)', async () => {
      const one2 = await (await (await root.getDirectoryHandle('a')).getDirectoryHandle('b')).getFileHandle('one.json');
      expect(await one.isSameEntry(one2), 'same file, two handles');
      expect(!(await one.isSameEntry(await b.getFileHandle('bin.dat'))), 'different file');
      expect(!(await b.isSameEntry(one)), 'dir vs file');
      expect(await b.isSameEntry(await a.getDirectoryHandle('b')), 'same dir');
    });
    await step('permissions', "queryPermission/requestPermission({mode:'readwrite'})", async () => {
      const q = await root.queryPermission({ mode: 'readwrite' });
      const r = await one.requestPermission({ mode: 'readwrite' });
      expect(q === 'granted' && r === 'granted', `${q}/${r}`);
      return `${q}/${r}`;
    });
    await step('remove non-empty without recursive', 'removeEntry(dir) InvalidModificationError', () => expectThrows(() => a.removeEntry('b'), 'InvalidModificationError'));
    await step('remove file', 'removeEntry(file)', async () => {
      await b.removeEntry('copy.json');
      expect((await onDisk('a/b/copy.json')) === undefined, 'gone from disk');
    });
    await step('remove missing', 'removeEntry(missing) NotFoundError', () => expectThrows(() => b.removeEntry('nope.json'), 'NotFoundError'));
    await step('stale handle after remove', 'getFile() on removed file NotFoundError', async () => {
      const gone = await b.getFileHandle('gone.json', { create: true });
      await b.removeEntry('gone.json');
      return expectThrows(() => gone.getFile(), 'NotFoundError');
    });
    await step('remove recursive', 'removeEntry(dir,{recursive:true})', async () => {
      await a.removeEntry('b', { recursive: true });
      const d = await disk();
      expect(d['a/b'] === undefined && d['a/b/one.json'] === undefined, 'tree gone');
      expect(d['a/sib'] === '<dir>', 'sibling kept');
    });
    await step('name guard', "getDirectoryHandle('..') TypeError", () => expectThrows(() => root.getDirectoryHandle('..'), 'TypeError'));
    await step('bridge root confinement', "bridge.readFile('../outside') refused", async () => {
      try { await bridge.readFile('../outside-probe.txt'); } catch (err) { return 'refused: ' + String(err && err.message).slice(0, 160); }
      throw new Error('bridge read outside the root');
    });
    await step('bridge root confinement (absolute)', "bridge.writeFile('C:/...') refused", async () => {
      try { await bridge.writeFile('C:/Windows/Temp/fs-adapter-escape.txt', new Uint8Array([1])); } catch (err) { return 'refused: ' + String(err && err.message).slice(0, 160); }
      throw new Error('bridge wrote outside the root');
    });
    await step('handle into IndexedDB (handle-vault storeHandle)', 'structuredClone / idbPut(adapter handle)', async () => {
      let cloneErr = null;
      try { structuredClone(root); } catch (err) { cloneErr = `${err.name}: ${err.message}`; }
      let idbErr = null;
      await new Promise((res) => {
        const req = indexedDB.open('fs-adapter-spike', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('h');
        req.onerror = () => { idbErr = 'open: ' + req.error; res(); };
        req.onsuccess = () => {
          const db = req.result;
          try {
            const tx = db.transaction('h', 'readwrite');
            const put = tx.objectStore('h').put(root, 'k');
            put.onsuccess = () => { db.close(); res(); };
            put.onerror = () => { idbErr = String(put.error); db.close(); res(); };
          } catch (err) { idbErr = `${err.name}: ${err.message}`; db.close(); res(); }
        };
      });
      indexedDB.deleteDatabase('fs-adapter-spike');
      // Not a contract failure of the adapter itself; reported as a fact.
      return `structuredClone -> ${cloneErr || 'cloned (as a plain object, methods lost)'}; idbPut -> ${idbErr || 'stored (as a plain object, methods lost)'}`;
    });
    await step('cleanup', 'removeEntry(a,{recursive})', async () => {
      await root.removeEntry('a', { recursive: true });
      const d = await disk();
      expect(Object.keys(d).length === 0, 'root empty: ' + Object.keys(d).join(','));
    });
    return results;
  }

  async function runFsTiming(dir, n = 500) {
    const work = await dir.getDirectoryHandle('timing', { create: true });
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      const h = await work.getFileHandle(`e${i}.json`, { create: true });
      const w = await h.createWritable();
      await w.write(JSON.stringify({ id: `id-${i}`, name: `Element ${i}`, description: 'x'.repeat(200) }));
      await w.close();
    }
    const t1 = performance.now();
    let bytes = 0;
    for (let i = 0; i < n; i++) {
      const h = await work.getFileHandle(`e${i}.json`);
      bytes += (await (await h.getFile()).text()).length;
    }
    const t2 = performance.now();
    let listed = 0; for await (const _ of work.keys()) listed++;
    const t3 = performance.now();
    await dir.removeEntry('timing', { recursive: true });
    return { n, writeMs: Math.round(t1 - t0), readMs: Math.round(t2 - t1), listMs: Math.round(t3 - t2), listed, bytesRead: bytes };
  }

  global.runFsContract = runFsContract;
  global.runFsTiming = runFsTiming;
})(typeof globalThis !== 'undefined' ? globalThis : window);
