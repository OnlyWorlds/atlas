/**
 * A folder that refuses new entries says read-only (#2989). Measured in Chrome
 * 158 on Windows (desktop/measurements/chrome-readonly-folder.json): in a folder
 * read-only by its access list, a new file or folder answers
 * NoModificationAllowedError at its create, and nothing else does (an entry
 * already there, a held file). So on the disk that name at a create is typed
 * FileReadOnlyError (fs-utils.ts, `createdOnDisk`): no busy retries, sync's
 * read-only words. Browser storage keeps the name and the busy retries.
 *
 * A remove keeps its name: Chrome answers InvalidStateError for the refusing
 * folder and for a held file alike, so it stays busy (the last case here).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mswServer } from '../setup';
import { statefulV2Handlers } from '../msw-handlers';
import { FakeDirHandle } from '../fixtures/fake-fs';
import {
  createdOnDisk, FileReadOnlyError, getDir, isFileBusyError, removeFile, setBusyRetryDelaysForTests, writeJsonAtomic,
} from '../../src/store/fs-utils';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { OwV2ClientAdapter } from '../../src/sync/ow-v2-client-adapter';
import { SyncEngine } from '../../src/sync/sync-engine';
import { classifyFailure, __resetFailureToasts } from '../../src/sync/sync-failure-copy';

const V2 = 'https://test-ow.local/api/v2';
const j = (v: unknown) => JSON.stringify(v, null, 2) + '\n';
let t = 0;
const clock = () => new Date(Date.UTC(2026, 11, 15, 0, 0, t++)).toISOString();
const refusal = () => new DOMException('An attempt was made to write to a file or directory which could not be modified due to the state of the underlying filesystem.', 'NoModificationAllowedError');

// Folders that refuse a new entry, as Chrome's do; an entry already there opens as before.
const refusing = new Set<FakeDirHandle>();
const creates = { n: 0 };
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
  FakeDirHandle.prototype.getFileHandle = async function (this: FakeDirHandle, name: string, o: { create?: boolean } = {}) {
    if (o.create && refusing.has(this) && !this.children.has(name)) { creates.n++; throw refusal(); }
    return getFileHandle.call(this, name, o);
  } as typeof getFileHandle;
  FakeDirHandle.prototype.getDirectoryHandle = async function (this: FakeDirHandle, name: string, o: { create?: boolean } = {}) {
    if (o.create && refusing.has(this) && !this.children.has(name)) { creates.n++; throw refusal(); }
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
  it('writeJsonAtomic on the disk: one create, FileReadOnlyError', async () => {
    const d = new FakeDirHandle('w');
    refusing.add(d);
    const err = await writeJsonAtomic(asDir(d), 'new.json', { a: 1 }, { onDisk: true }).catch(e => e);
    expect(err.name).toBe('FileReadOnlyError');
    expect(creates.n).toBe(1);
  });

  it('writeJsonAtomic in browser storage: the busy name after every retry, as before', async () => {
    const d = new FakeDirHandle('w');
    refusing.add(d);
    const err = await writeJsonAtomic(asDir(d), 'new.json', { a: 1 }).catch(e => e);
    expect(err.name).toBe('NoModificationAllowedError');
    expect(creates.n).toBe(5);
  });

  it('a file already there is written as before in the same folder', async () => {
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
  it('a new element: FileReadOnlyError at once', async () => {
    const { root, store } = await world(true);
    refusing.add(dirAt(root, 'elements/character'));
    expect((await store.createElement('character', { name: 'Mira' }).catch(e => e)).name).toBe('FileReadOnlyError');
    expect(creates.n).toBe(1);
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

describe('a remove keeps its name', () => {
  it("Chrome's InvalidStateError at a remove passes as it was: refused and held read alike", async () => {
    const raw = new DOMException('An operation that depends on state cached in an interface object was made but the state had changed since it was read from disk.', 'InvalidStateError');
    const d = { removeEntry: async () => { throw raw; } } as unknown as FileSystemDirectoryHandle;
    const err = await removeFile(d, 'a.json').catch(e => e);
    expect(err).toBe(raw);
    expect(isFileBusyError(err)).toBe(true);
  });
});
