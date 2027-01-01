/**
 * A file held for a moment after Atlas wrote it, by a sync service or a virus scanner: only the look at it is tried
 * again, never the write (`readBack`, `src/store/fs-utils.ts`), so a create is not called failed with its file there.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Element } from '../../src/core/types';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { setBusyRetryDelaysForTests } from '../../src/store/fs-utils';
import { memoryDirectory, MemoryFileHandle } from '../../src/store/memory-dir';

const write = MemoryFileHandle.prototype.createWritable;
const look = MemoryFileHandle.prototype.getFile;
let store: FsFolderStore;
let writes = 0;
/** Of Marit's file: reading it is refused this many times after a write, and `meanwhile` runs at the first. */
let held = 0;
let meanwhile: ((file: MemoryFileHandle) => Promise<void>) | null = null;

beforeEach(async () => {
  setBusyRetryDelaysForTests([1, 1, 1, 1]);
  store = new FsFolderStore();
  await store.open(memoryDirectory('held'));
  await store.writeWorldMeta({ id: 'w', name: 'W' });
  await store.listElements();
  writes = held = 0;
  meanwhile = null;
  MemoryFileHandle.prototype.createWritable = async function (this: MemoryFileHandle, ...a: []) { if (/marit/i.test(this.name)) writes++; return write.apply(this, a); } as never;
  MemoryFileHandle.prototype.getFile = async function (this: MemoryFileHandle) {
    if (/marit/i.test(this.name) && writes > 0) {
      const then = meanwhile;
      meanwhile = null;
      await then?.(this);
      if (held-- > 0) throw Object.assign(new Error('held'), { name: 'NotReadableError' });
    }
    return look.call(this);
  } as never;
});
afterEach(async () => {
  MemoryFileHandle.prototype.createWritable = write;
  MemoryFileHandle.prototype.getFile = look;
  setBusyRetryDelaysForTests(null);
  vi.restoreAllMocks();
  await store.close();
});
const marit = { name: 'Marit Vey' } as Partial<Element>;
const names = async () => (await store.listElements()).map(e => e.name);

it('a create waits for the file to be let go, and writes it once', async () => {
  held = 3;
  await store.createElement('character', marit);
  expect([writes, await names()]).toEqual([1, ['Marit Vey']]);
});

it('a file held for longer is a failure still, with no second write', async () => {
  held = 99;
  await expect(store.createElement('character', marit)).rejects.toMatchObject({ name: 'NotReadableError' });
  expect(writes).toBe(1);
  held = 0;
  // And the next look at the folder finds the file.
  expect((await store.rescanDisk()).changes).toMatchObject([{ kind: 'created' }]);
  expect(await names()).toEqual(['Marit Vey']);
});

it('what somebody else wrote while it was held stays, and the create says it failed', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  held = 2;
  const theirs = '{"id":"x","type":"character","name":"Theirs"}';
  meanwhile = async file => { const w = await write.call(file); await w.write(theirs); await w.close(); };
  await expect(store.createElement('character', marit)).rejects.toThrow(/does not match intent/);
  expect(writes).toBe(1);
});
