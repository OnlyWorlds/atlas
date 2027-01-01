/**
 * A new file held by a sync service or a virus scanner as soon as Atlas has written it: only the look at it is tried
 * again, never the write, and a create is not called failed with its file there (`held`, `src/store/fs-utils.ts`).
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
const MADE = { heldIsMade: true };
const names = async () => (await store.listElements()).map(e => e.name);

it('a create waits for the file to be let go, and writes it once', async () => {
  held = 2;
  await store.createElement('character', marit, MADE);
  expect([writes, await names()]).toEqual([1, ['Marit Vey']]);
  expect((await store.rescanDisk()).changes).toEqual([]);
});

it('a file held for longer is made all the same, once; the next look at the folder reads it and has nothing to say', async () => {
  held = 99;
  const made = await store.createElement('character', marit, MADE);
  expect([writes, await names()]).toEqual([1, ['Marit Vey']]);
  held = 0;
  const read = vi.spyOn(MemoryFileHandle.prototype, 'getFile');
  expect((await store.rescanDisk()).changes).toEqual([]);
  expect(read.mock.contexts.some(f => /marit/i.test((f as MemoryFileHandle).name))).toBe(true);
  // It is an element as any other: changed, and read from the disk again.
  await store.updateElement(made.id, { description: 'By the quay' } as never);
  expect((await store.rescanDisk({ full: true })).changes).toEqual([]);
  expect(await store.getElement(made.id)).toMatchObject({ name: 'Marit Vey', description: 'By the quay' });
});

it('what somebody else wrote while it was held is found by the next look, and stays', async () => {
  held = 99;
  let theirs = '';
  meanwhile = async file => {
    theirs = (await (await look.call(file)).text()).replace('Marit Vey', 'Marit Vey the Elder');
    const w = await write.call(file);
    await w.write(theirs);
    await w.close();
  };
  await store.createElement('character', marit, MADE);
  held = 0;
  expect((await store.rescanDisk()).changes).toMatchObject([{ kind: 'changed' }]);
  expect(await names()).toEqual(['Marit Vey the Elder']);
});

it('other bytes that can be read are a failure, as ever', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  meanwhile = async file => { const w = await write.call(file); await w.write('{}'); await w.close(); };
  await expect(store.createElement('character', marit, MADE)).rejects.toThrow(/does not match intent/);
});

it('a create that did not ask for it needs the look, as whoever takes something away next does', async () => {
  held = 99;
  await expect(store.createElement('character', marit)).rejects.toMatchObject({ name: 'NotReadableError' });
});

it('a change to somebody who is there already still needs the look', async () => {
  const made = await store.createElement('character', marit);
  held = 99;
  await expect(store.updateElement(made.id, { description: 'x' } as never)).rejects.toMatchObject({ name: 'NotReadableError' });
});
