/**
 * A folder that refuses new entries says read-only (#2989). Measured in Chrome
 * 158 on Windows (desktop/measurements/chrome-readonly-folder.json): in a folder
 * read-only by its access list, a new file or folder answers
 * NoModificationAllowedError at its create, and nothing else does (an entry
 * already there, a held file). So on the disk that name at a create is typed
 * FileReadOnlyError (fs-utils.ts, `createdOnDisk`): no busy retries, sync's
 * read-only words. Browser storage keeps the name and the busy retries.
 *
 * A refused create is asked once more after a short wait first: a name whose
 * delete is still pending answers the same refusal on Windows, and clears.
 *
 * A remove keeps its name (`removeFile` is unchanged): Chrome answers
 * InvalidStateError for the refusing folder and for a held file alike, so it
 * stays busy.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mswServer } from '../setup';
import { statefulV2Handlers } from '../msw-handlers';
import { FakeDirHandle, FakeFileHandle } from '../fixtures/fake-fs';
import {
  createdOnDisk, FileReadOnlyError, getDir, isFileBusyError, setBusyRetryDelaysForTests, writeJsonAtomic,
} from '../../src/store/fs-utils';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { OwV2ClientAdapter } from '../../src/sync/ow-v2-client-adapter';
import { SyncEngine } from '../../src/sync/sync-engine';
import { classifyFailure, describeFailures, __resetFailureToasts } from '../../src/sync/sync-failure-copy';
import { copyWorldTree } from '../../src/store/world-tree';
import { noteRoundIssues, issuesFor, __resetSyncIssues } from '../../src/sync/sync-issues';
import { syncIssueLine } from '../../src/middle/settings-world';
import { scaffoldWorldInRoot, setupAtlasRootFrom } from '../../src/setup/atlas-root-flow';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { resolve } from 'node:path';

const V2 = 'https://test-ow.local/api/v2';
const j = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
let t = 0;
const clock = () => new Date(Date.UTC(2026, 11, 15, 0, 0, t++)).toISOString();
const refusal = () => new DOMException('An attempt was made to write to a file or directory which could not be modified due to the state of the underlying filesystem.', 'NoModificationAllowedError');

// Folders that refuse a new entry, as Chrome's do; an entry already there opens as before.
// `clearsAfter`: a refusal that ends by itself after that many refused creates (a pending delete).
const refusing = new Set<FakeDirHandle>();
const creates = { n: 0 };
let clearsAfter = Infinity;
const refuses = (d: FakeDirHandle, name: string, o: { create?: boolean }) =>
  !!o.create && refusing.has(d) && !d.children.has(name) && creates.n < clearsAfter;
const getFileHandle = FakeDirHandle.prototype.getFileHandle;
const getDirectoryHandle = FakeDirHandle.prototype.getDirectoryHandle;
let adapter: OwV2ClientAdapter;
const engines: SyncEngine[] = [];

beforeEach(() => {
  mswServer.use(...statefulV2Handlers({ baseUrl: V2, clock }).handlers);
  adapter = new OwV2ClientAdapter({ apiKey: 'k', apiPin: '1234', baseUrl: V2 });
  __resetFailureToasts();
  setBusyRetryDelaysForTests([0, 0, 0, 0]);
  creates.n = 0;
  clearsAfter = Infinity;
  FakeDirHandle.prototype.getFileHandle = async function (this: FakeDirHandle, name: string, o: { create?: boolean } = {}) {
    if (refuses(this, name, o)) { creates.n++; throw refusal(); }
    return getFileHandle.call(this, name, o);
  } as typeof getFileHandle;
  FakeDirHandle.prototype.getDirectoryHandle = async function (this: FakeDirHandle, name: string, o: { create?: boolean } = {}) {
    if (refuses(this, name, o)) { creates.n++; throw refusal(); }
    return getDirectoryHandle.call(this, name, o);
  } as typeof getDirectoryHandle;
});
afterEach(() => {
  FakeDirHandle.prototype.getFileHandle = getFileHandle;
  FakeDirHandle.prototype.getDirectoryHandle = getDirectoryHandle;
  setBusyRetryDelaysForTests(null);
  for (const e of engines.splice(0)) e.stop?.();
  refusing.clear();
});

const asDir = (d: FakeDirHandle) => d as unknown as FileSystemDirectoryHandle;
function dirAt(root: FakeDirHandle, path: string): FakeDirHandle {
  let cur = root;
  for (const s of path.split('/')) cur = cur.children.get(s) as FakeDirHandle;
  return cur;
}

describe('createdOnDisk: the create of a new entry', () => {
  it('on the disk, the refusal is a read-only folder, the refusal its cause', async () => {
    const raw = refusal();
    const err = await createdOnDisk(async () => { throw raw; }, true).catch(e => e);
    expect(err).toBeInstanceOf(FileReadOnlyError);
    expect(err.cause).toBe(raw);
    expect(isFileBusyError(err)).toBe(false);
  });

  it('in browser storage the same refusal passes as it was', async () => {
    const raw = refusal();
    expect(await createdOnDisk(async () => { throw raw; }, false).catch(e => e)).toBe(raw);
  });

  it('every other name passes as it was, on the disk too', async () => {
    for (const name of ['InvalidStateError', 'NotAllowedError', 'NotFoundError', 'TypeMismatchError']) {
      const raw = new DOMException('x', name);
      expect(await createdOnDisk(async () => { throw raw; }, true).catch(e => e)).toBe(raw);
    }
  });
});

describe('a new file and a new folder in a refusing folder', () => {
  it('writeJsonAtomic on the disk: asked twice, then FileReadOnlyError, no busy retries', async () => {
    const d = new FakeDirHandle('w');
    refusing.add(d);
    const err = await writeJsonAtomic(asDir(d), 'new.json', { a: 1 }, { onDisk: true }).catch(e => e);
    expect(err.name).toBe('FileReadOnlyError');
    expect(creates.n).toBe(2);
  });

  it('on the disk, a refusal that clears by the second ask writes the file (a pending delete)', async () => {
    const d = new FakeDirHandle('w');
    refusing.add(d);
    clearsAfter = 1;
    await writeJsonAtomic(asDir(d), 'new.json', { a: 1 }, { onDisk: true });
    expect(d.children.has('new.json')).toBe(true);
    expect(creates.n).toBe(1);
  });

  it('writeJsonAtomic in browser storage: the busy name after every retry, as before', async () => {
    const d = new FakeDirHandle('w');
    refusing.add(d);
    const err = await writeJsonAtomic(asDir(d), 'new.json', { a: 1 }).catch(e => e);
    expect(err.name).toBe('NoModificationAllowedError');
    expect(creates.n).toBe(5);
  });

  // The fake lets the write's open through; Chrome refuses it there (its swap file is a new entry),
  // which `openWritable` already says as read-only. What this holds: no create is refused.
  it('a file already there meets no refused create in the same folder', async () => {
    const d = new FakeDirHandle('w');
    d.put('kept.json', '{}\n');
    refusing.add(d);
    await writeJsonAtomic(asDir(d), 'kept.json', { a: 1 }, { onDisk: true });
    expect(creates.n).toBe(0);
  });

  it('getDir on the disk: a new folder refused is FileReadOnlyError; one already there opens', async () => {
    const d = new FakeDirHandle('w');
    d.put('elements/character/.keep', '');
    refusing.add(d);
    refusing.add(dirAt(d, 'elements'));
    expect((await getDir(asDir(d), ['elements', 'location'], { onDisk: true }).catch(e => e)).name).toBe('FileReadOnlyError');
    expect((await getDir(asDir(d), ['elements', 'location']).catch(e => e)).name).toBe('NoModificationAllowedError');
    expect((await getDir(asDir(d), ['elements', 'character'], { onDisk: true })).name).toBe('character');
    expect((await getDir(asDir(d), ['elements', 'location'], { create: false, onDisk: true }).catch(e => e)).name).toBe('NotFoundError');
  });
});

async function world(onDisk: boolean, root = new FakeDirHandle('w')) {
  if (!root.children.has('world.json')) root.put('world.json', j({ id: 'w1', name: 'W' }));
  if (!root.children.has('elements')) root.put('elements/character/.keep', '');
  const store = new FsFolderStore({ clock, tabId: 't', disableHeartbeat: true, forceTakeLock: true, onDisk });
  await store.open(asDir(root));
  await store.listElements();
  await store.awaitTidies();
  const engine = new SyncEngine({ folder: store, client: adapter });
  engines.push(engine);
  return { root, store, engine };
}

describe('the store in a folder world that refuses new files', () => {
  it('a new element: FileReadOnlyError, after one more ask', async () => {
    const { root, store } = await world(true);
    refusing.add(dirAt(root, 'elements/character'));
    expect((await store.createElement('character', { name: 'Mira' }).catch(e => e)).name).toBe('FileReadOnlyError');
    expect(creates.n).toBe(2);
  });

  it('opening a world from a read-only folder that lacks a folder Atlas makes: FileReadOnlyError', async () => {
    const root = new FakeDirHandle('w');
    root.put('world.json', j({ id: 'w1', name: 'W' }));
    root.put('elements/character/.keep', '');
    root.put('.atlas/.keep', '');
    root.put('media/.keep', '');
    // only the element folders are missing: the 21 other types' folders are the open's first new entries
    refusing.add(dirAt(root, 'elements'));
    const store = new FsFolderStore({ clock, tabId: 't', disableHeartbeat: true, forceTakeLock: true, onDisk: true });
    expect((await store.open(asDir(root)).catch(e => e))?.name).toBe('FileReadOnlyError');
  });

  it('browser storage: the busy name after the busy retries, as before', async () => {
    const { root, store } = await world(false);
    refusing.add(dirAt(root, 'elements/character'));
    expect((await store.createElement('character', { name: 'Mira' }).catch(e => e)).name).toBe('NoModificationAllowedError');
    expect(creates.n).toBe(5);
  });
});

describe('a sync round that brings a new element into a refusing folder', () => {
  async function keelHoldsOne(): Promise<string> {
    const { store, engine } = await world(false);
    const el = await store.createElement('character', { name: 'Mira' });
    await engine.pushOnce();
    expect((await store.getElement(el.id))?.server_updated_at).toBeTruthy();
    engine.stop?.();
    return el.id;
  }
  // A pull-side failure never arms the busy timer (it waits for the next refresh): the words are what differ.
  it('on the disk: read-only in its words, written once the folder takes it', async () => {
    const id = await keelHoldsOne();
    const { root, store, engine } = await world(true);
    refusing.add(dirAt(root, 'elements/character'));
    const r = await engine.syncNow();
    const f = r.failures.find(x => x.element_id === id);
    expect(f?.error_name).toBe('FileReadOnlyError');
    expect(classifyFailure(f!)).toBe('file_read_only');
    refusing.clear();
    await engine.syncNow();
    expect((await store.getElement(id))?.name).toBe('Mira');
  });

  it('in browser storage: the same refusal stays busy', async () => {
    const id = await keelHoldsOne();
    const { root, engine } = await world(false, new FakeDirHandle('w2'));
    refusing.add(dirAt(root, 'elements/character'));
    const r = await engine.syncNow();
    const f = r.failures.find(x => x.element_id === id);
    expect(f?.error_name).toBe('NoModificationAllowedError');
    expect(classifyFailure(f!)).toBe('file_busy');
  });
});

// #3034: the creates on the disk outside the store's element writes.
describe('a new folder Atlas makes on the disk outside a world store', () => {
  it('the OnlyWorlds folder made in a picked folder that refuses it: FileReadOnlyError', async () => {
    const picked = new FakeDirHandle('Documents');
    refusing.add(picked);
    expect((await setupAtlasRootFrom(asDir(picked)).catch(e => e))?.name).toBe('FileReadOnlyError');
  });

  it('a new world in a parent that refuses it: FileReadOnlyError, nothing made', async () => {
    const parent = new FakeDirHandle('OnlyWorlds');
    refusing.add(parent);
    const err = await scaffoldWorldInRoot('Hollow Reach', { handle: asDir(parent), label: 'OnlyWorlds' }).catch(e => e);
    expect(err?.name).toBe('FileReadOnlyError');
    expect(parent.children.size).toBe(0);
  });

  it('a world copied into a folder on the disk that refuses its folders: FileReadOnlyError; in browser storage the name as it was', async () => {
    const src = new FakeDirHandle('src');
    src.put('world.json', j({ id: 'w1', name: 'W' }));
    src.put('elements/character/ana.json', j({ id: 'a', name: 'Ana' }));
    const onDisk = new FakeDirHandle('dst');
    refusing.add(onDisk);
    expect((await copyWorldTree(asDir(src), asDir(onDisk), { moveId: 'm', onDisk: true }).catch(e => e))?.name).toBe('FileReadOnlyError');
    const inBrowser = new FakeDirHandle('dst2');
    refusing.add(inBrowser);
    expect((await copyWorldTree(asDir(src), asDir(inBrowser), { moveId: 'm' }).catch(e => e))?.name).toBe('NoModificationAllowedError');
  });

  // An access list can allow new folders and refuse new files (two rights on Windows), and a file's open
  // can be refused where its create was not: each is the copy's own first refusal.
  it('a copy refused only at a new file, or only at a file\'s open, says read-only on the disk', async () => {
    const src = new FakeDirHandle('src');
    src.put('world.json', j({ id: 'w1', name: 'W' }));
    src.put('elements/character/ana.json', j({ id: 'a', name: 'Ana' }));
    const fh = FakeDirHandle.prototype.getFileHandle;
    const open = FakeFileHandle.prototype.createWritable;
    let filesRefused = false;
    let opensRefused = false;
    FakeDirHandle.prototype.getFileHandle = async function (this: FakeDirHandle, name: string, o: { create?: boolean } = {}) {
      if (filesRefused && o.create && !this.children.has(name)) throw refusal();
      return fh.call(this, name, o);
    } as typeof fh;
    FakeFileHandle.prototype.createWritable = async function (this: FakeFileHandle, o?: { keepExistingData?: boolean }) {
      if (opensRefused) throw refusal();
      return open.call(this, o);
    } as typeof open;
    try {
      filesRefused = true;
      expect((await copyWorldTree(asDir(src), asDir(new FakeDirHandle('d1')), { moveId: 'm', onDisk: true }).catch(e => e))?.name).toBe('FileReadOnlyError');
      filesRefused = false;
      opensRefused = true;
      expect((await copyWorldTree(asDir(src), asDir(new FakeDirHandle('d2')), { moveId: 'm', onDisk: true }).catch(e => e))?.name).toBe('FileReadOnlyError');
    } finally {
      FakeDirHandle.prototype.getFileHandle = fh;
      FakeFileHandle.prototype.createWritable = open;
    }
  });

  // The store's own folders: every getDir there that may create is told the store is on the disk,
  // so no folder it makes later (.atlas after a removal, .atlas/quarantine/<type>) says busy for read-only.
  it('every getDir in the folder store that may create passes onDisk', () => {
    // Read by TypeScript's own parser: comments, strings and chained calls are never a call's options.
    const src = readFileSync(resolve(__dirname, '../../src/store/folder-store-fs.ts'), 'utf8');
    const file = ts.createSourceFile('folder-store-fs.ts', src, ts.ScriptTarget.Latest, true);
    const calls: ts.CallExpression[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'getDir') calls.push(node);
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(calls.length).toBeGreaterThan(20);
    // Every occurrence of the name in the code is one of these calls (none read past or missed).
    expect(calls.length).toBe(src.split(/\bgetDir\(/).length - 1 - (src.match(/\/\/[^\n]*\bgetDir\(|\*[^\n]*\bgetDir\(/g) ?? []).length);
    const unsaid = calls.filter(c => {
      const o = c.arguments[2];
      if (!o || !ts.isObjectLiteralExpression(o)) return true;
      const prop = (name: string) => o.properties.find(p => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === name) as ts.PropertyAssignment | undefined;
      const create = prop('create');
      if (create && create.initializer.kind === ts.SyntaxKind.FalseKeyword) return false;
      return prop('onDisk')?.initializer.getText(file) !== 'this.onDisk';
    });
    expect(unsaid.map(c => `line ${file.getLineAndCharacterOfPosition(c.getStart(file)).line + 1}`)).toEqual([]);
  });
});

// #3035: the desktop app answers every refusal of the disk with its own NotAllowedError
// (desktop/src-tauri/src/errors.rs), at a create and at a write's open alike.
describe('in the desktop app, a sync round that meets a folder refusing writes', () => {
  const shellRefusing = new Set<FakeDirHandle>();
  const refusedFiles = new WeakSet<object>();
  const notAllowed = () => new DOMException('The file or folder refused this operation (its attributes or access list).', 'NotAllowedError');
  const createWritable = FakeFileHandle.prototype.createWritable;
  beforeEach(() => {
    const fh = FakeDirHandle.prototype.getFileHandle;
    const dh = FakeDirHandle.prototype.getDirectoryHandle;
    FakeDirHandle.prototype.getFileHandle = async function (this: FakeDirHandle, name: string, o: { create?: boolean } = {}) {
      if (shellRefusing.has(this) && o.create && !this.children.has(name)) throw notAllowed();
      const h = await fh.call(this, name, o);
      if (shellRefusing.has(this)) refusedFiles.add(h);
      return h;
    } as typeof fh;
    FakeDirHandle.prototype.getDirectoryHandle = async function (this: FakeDirHandle, name: string, o: { create?: boolean } = {}) {
      if (shellRefusing.has(this) && o.create && !this.children.has(name)) throw notAllowed();
      return dh.call(this, name, o);
    } as typeof dh;
    FakeFileHandle.prototype.createWritable = async function (this: FakeFileHandle, o?: { keepExistingData?: boolean }) {
      if (refusedFiles.has(this)) throw notAllowed();
      return createWritable.call(this, o);
    } as typeof createWritable;
  });
  afterEach(() => {
    FakeFileHandle.prototype.createWritable = createWritable;
    shellRefusing.clear();
    vi.unstubAllEnvs();
    __resetSyncIssues();
  });

  async function keelHoldsOne(): Promise<string> {
    const { store, engine } = await world(false, new FakeDirHandle('w0'));
    const el = await store.createElement('character', { name: 'Mira' });
    await engine.pushOnce();
    engine.stop?.();
    return el.id;
  }

  // The words stay the general ones (a newer copy not written, Refresh to try again): the app answers the
  // same name for a path outside its folders and a file beside its program, where "read-only" would be false.
  it('a pull keeps the refused element as a failure, finishes the round, and writes it once the folder takes it', async () => {
    vi.stubEnv('VITE_ATLAS_SHELL', '1');
    const id = await keelHoldsOne();
    const { root, store, engine } = await world(true);
    shellRefusing.add(dirAt(root, 'elements/character'));
    const r = await engine.syncNow();
    const f = r.failures.find(x => x.element_id === id);
    expect(f?.error_name).toBe('NotAllowedError');
    expect(classifyFailure(f!)).toBe('other');
    // Tried again by a pull, never by a save: the words send the person to Refresh.
    const said = describeFailures([f!], 'folder');
    expect(said).toContain('newer copy from OnlyWorlds could not be written');
    expect(said).toContain('Refresh to try again');
    expect(said).not.toContain('next save');
    noteRoundIssues('w1', 'sync', r);
    expect(syncIssueLine(issuesFor('w1').find(i => i.element_id === id)!, 'folder'))
      .toBe('A newer copy from OnlyWorlds could not be written in the folder. Refresh to try again.');
    shellRefusing.clear();
    await engine.syncNow();
    expect((await store.getElement(id))?.name).toBe('Mira');
  });

  it("the world's own record refused at a pull is said as its own files, not a newer copy", () => {
    vi.stubEnv('VITE_ATLAS_SHELL', '1');
    const f = { element_id: 'world', type: 'world', operation: 'read', source: 'disk', error_name: 'NotAllowedError', message: 'refused' } as unknown as Parameters<typeof describeFailures>[0][number];
    const said = describeFailures([f], 'folder');
    expect(said).toContain("Atlas could not write this world's own files on your disk. Refresh to try again.");
    expect(said).not.toContain('newer copy');
  });

  it('in a browser the same name is a permission not given, and still ends the round', async () => {
    vi.stubEnv('VITE_ATLAS_SHELL', '');
    await keelHoldsOne();
    const { root, engine } = await world(true);
    shellRefusing.add(dirAt(root, 'elements/character'));
    expect((await engine.syncNow().then(() => null, e => e))?.name).toBe('NotAllowedError');
  });
});
