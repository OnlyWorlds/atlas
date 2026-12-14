/**
 * A read-only file on the disk says so (#2951): a NoModificationAllowedError at
 * a write's open is the file or its folder refusing, never another program's
 * hold (measured in the desktop shell on Linux and Windows, and in Chrome:
 * fs-utils.ts, `openWritable`). Typed as FileReadOnlyError only where the
 * caller knows the file is on the disk; browser storage keeps the busy name
 * and the busy retries, byte for byte.
 *
 * The sites, by side:
 * - on the disk: a folder world's store (`FsFolderStore({ onDisk: true })`:
 *   every JSON write, `addMedia`, `copyMediaDir`), the file picked in the save
 *   dialog (`pickSaveTarget`)
 * - browser storage, untouched: the store's default, `beginBrowserMake`,
 *   `capabilities`' probe
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FileReadOnlyError, isFileBusyError, isFileHeldOrReadOnly, openWritable, setBusyRetryDelaysForTests, writeJsonAtomic,
} from '../../src/store/fs-utils';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { memoryDirectoryWith } from '../../src/store/memory-dir';
import { isBusyFailure } from '../../src/sync/sync-failure-copy';

const enc = (s: string) => new TextEncoder().encode(s);
const WORLD = { path: 'world.json', data: enc(JSON.stringify({ id: '0192b000-0000-7000-8000-000000002951', name: 'Read-only' })) };
const ID = '0192b000-0000-7000-8000-00000000ab01';
const readOnly = () => new DOMException('Cannot write to a read-only file.', 'NoModificationAllowedError');

/**
 * A directory whose files refuse a write at the open while `refusing(name)`
 * says so, as the shell and Chrome refuse a read-only file; every other call is
 * the memory directory's own. `opens` counts the refused opens.
 */
function refusingDir(dir: FileSystemDirectoryHandle, refusing: (name: string) => boolean, opens: { n: number }): FileSystemDirectoryHandle {
  return new Proxy(dir, {
    get(t, p) {
      if (p === 'getDirectoryHandle') {
        return async (name: string, o?: FileSystemGetDirectoryOptions) => refusingDir(await t.getDirectoryHandle(name, o), refusing, opens);
      }
      if (p === 'getFileHandle') {
        return async (name: string, o?: FileSystemGetFileOptions) => {
          const fh = await t.getFileHandle(name, o);
          return new Proxy(fh, {
            get(f, q) {
              if (q === 'createWritable' && refusing(name)) return async () => { opens.n++; throw readOnly(); };
              const v = (f as unknown as Record<PropertyKey, unknown>)[q];
              return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(f) : v;
            },
          });
        };
      }
      const v = (t as unknown as Record<PropertyKey, unknown>)[p];
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  });
}

const fileHandle = (err: unknown) => ({ name: 'a.json', kind: 'file', createWritable: async () => { throw err; } }) as unknown as FileSystemFileHandle;

beforeEach(() => setBusyRetryDelaysForTests([0, 0, 0, 0]));
afterEach(() => setBusyRetryDelaysForTests(null));

describe('openWritable: the open of a write', () => {
  it('on the disk, a refusal at the open is a read-only file, the refusal its cause', async () => {
    const raw = readOnly();
    const err = await openWritable(fileHandle(raw), { onDisk: true }).catch(e => e);
    expect(err).toBeInstanceOf(FileReadOnlyError);
    expect(err.name).toBe('FileReadOnlyError');
    expect(err.cause).toBe(raw);
    expect(isFileBusyError(err)).toBe(false);
  });

  it('in browser storage the same refusal passes as it was (another tab, a stale writer)', async () => {
    const raw = readOnly();
    expect(await openWritable(fileHandle(raw), { onDisk: false }).catch(e => e)).toBe(raw);
  });

  it('any other refusal at the open passes as it was, on the disk too', async () => {
    for (const name of ['InvalidStateError', 'NotAllowedError', 'NotFoundError']) {
      const raw = new DOMException('x', name);
      expect(await openWritable(fileHandle(raw), { onDisk: true }).catch(e => e)).toBe(raw);
    }
  });
});

describe('writeJsonAtomic: no busy retries for a read-only file on the disk', () => {
  it('on the disk: one open, FileReadOnlyError', async () => {
    const opens = { n: 0 };
    const dir = refusingDir(await memoryDirectoryWith([{ path: 'a.json', data: enc('{}') }]), () => true, opens);
    const err = await writeJsonAtomic(dir, 'a.json', { a: 1 }, { onDisk: true }).catch(e => e);
    expect(err.name).toBe('FileReadOnlyError');
    expect(opens.n).toBe(1);
  });

  it('in browser storage (the default): the busy name after every retry, as before', async () => {
    const opens = { n: 0 };
    const dir = refusingDir(await memoryDirectoryWith([{ path: 'a.json', data: enc('{}') }]), () => true, opens);
    const err = await writeJsonAtomic(dir, 'a.json', { a: 1 }).catch(e => e);
    expect(err.name).toBe('NoModificationAllowedError');
    expect(opens.n).toBe(5);
  });
});

describe('the store, by where its folder is', () => {
  async function storeWith(onDisk: boolean | undefined, refusing: (name: string) => boolean, opens: { n: number }, more: { path: string; data: Uint8Array }[] = []) {
    const mem = await memoryDirectoryWith([WORLD,
      { path: `elements/narrative/scene--0000ab01.json`, data: enc(JSON.stringify({ id: ID, type: 'narrative', name: 'Scene' })) }, ...more]);
    const store = new FsFolderStore({ disableHeartbeat: true, ...(onDisk === undefined ? {} : { onDisk }) });
    await store.open(refusingDir(mem, refusing, opens));
    await store.listElements();
    return store;
  }
  const scene = (name: string) => name.startsWith('scene--');

  it('a folder world: an element whose file is read-only refuses once, as FileReadOnlyError', async () => {
    const opens = { n: 0 };
    const store = await storeWith(true, scene, opens);
    const err = await store.updateElement(ID, { story: 'typed' }).catch(e => e);
    expect(err.name).toBe('FileReadOnlyError');
    expect(opens.n).toBe(1);
    await store.close();
  });

  it('a folder world: a media file and a media copy into a read-only file, as FileReadOnlyError', async () => {
    const opens = { n: 0 };
    const store = await storeWith(true, n => n.endsWith('.png'), opens, [{ path: `media/${ID}/default/pic.png`, data: enc('png') }]);
    expect((await store.addMedia(ID, new File([enc('png')], 'more.png')).catch(e => e))?.name).toBe('FileReadOnlyError');
    const other = '0192b000-0000-7000-8000-00000000ab02';
    await store.createElement('narrative', { id: other, name: 'Other' });
    expect((await store.copyMediaDir(ID, other).catch(e => e))?.name).toBe('FileReadOnlyError');
    await store.close();
  });

  it('browser storage (the default): the busy name after the busy retries, as before', async () => {
    const opens = { n: 0 };
    const store = await storeWith(undefined, scene, opens);
    const err = await store.updateElement(ID, { story: 'typed' }).catch(e => e);
    expect(err.name).toBe('NoModificationAllowedError');
    expect(opens.n).toBe(5);
    await store.close();
  });
});

describe('the file picked in the save dialog is on the disk', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  it('a read-only file chosen there refuses as FileReadOnlyError', async () => {
    vi.stubGlobal('showSaveFilePicker', async () => fileHandle(readOnly()));
    const { pickSaveTarget } = await import('../../src/setup/world-download');
    const target = await pickSaveTarget('w.zip');
    expect(target?.kind).toBe('picker');
    expect((await target!.write('w.zip', new Uint8Array([1])).catch(e => e)).name).toBe('FileReadOnlyError');
  });
});

describe('sync goes on past a read-only file as past a held one', () => {
  it('the engine\'s step test counts it; its words and the busy timer do not (read-only-sync.test.ts)', () => {
    expect(isFileHeldOrReadOnly(new FileReadOnlyError(readOnly()))).toBe(true);
    expect(isFileHeldOrReadOnly(readOnly())).toBe(true);
    expect(isFileHeldOrReadOnly(new DOMException('x', 'NotAllowedError'))).toBe(false);
    expect(isBusyFailure({ error_name: 'FileReadOnlyError', message: 'A file in this folder is read-only.' })).toBe(false);
  });
});
