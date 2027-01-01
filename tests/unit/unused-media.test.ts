/** Pictures no element names any more: which are offered, and that deleting one takes that one alone. */
import { describe, it, expect } from 'vitest';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { memoryDirectoryWith } from '../../src/store/memory-dir';
import { listWithBodies } from '../fixtures/folding-dir';
import type { WorldMap } from '../../src/core/types';

const json = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
const bytes = (s: string) => new TextEncoder().encode(s);
const id = (n: number) => `0192b000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const WORLD = { path: 'world.json', data: json({ id: id(900), name: 'W' }) };
const map = (n: number, image: string | null, extra: Record<string, unknown> = {}) =>
  ({ path: `elements/map/m${n}.json`, data: json({ id: id(n), type: 'map', name: `Map ${n}`, ...(image ? { image_media_id: image } : {}), ...extra }) });
const note = (owner: number, media: string, filename: unknown, extra: Record<string, unknown> = {}) =>
  ({ path: `media/${id(owner)}/base-image/${media}.meta.json`, data: json({ id: media, element_id: id(owner), folder: 'base-image', filename, mime: 'image/png', size_bytes: 3, added_at: '2026-12-01T00:00:00Z', ...extra }) });
const pic = (owner: number, name: string) => ({ path: `media/${id(owner)}/base-image/${name}`, data: bytes(name) });
const file = (name: string) => Object.assign(bytes(name), { name, type: 'image/png' }) as unknown as File;

async function open(files: Array<{ path: string; data: Uint8Array }>) {
  const dir = await memoryDirectoryWith([WORLD, ...files]);
  const store = new FsFolderStore({ disableHeartbeat: true });
  await store.open(dir);
  await store.listElements();
  await store.awaitTidies();
  const left = async (owner?: number) => (await store.listUnusedMedia(owner === undefined ? undefined : id(owner))).map(i => i.filename);
  const disk = async (owner: number) => (await listWithBodies(dir, ['media', id(owner), 'base-image'])).map(f => f.name).sort();
  return { dir, store, left, disk };
}

describe('pictures nothing uses any more', () => {
  it('one replaced and one of a deleted Map are found, the one in use never', async () => {
    const { store, left } = await open([map(1, 'b'), note(1, 'a', 'old.png'), pic(1, 'old.png'), note(1, 'b', 'new.png'), pic(1, 'new.png'), note(2, 'c', 'gone.png'), pic(2, 'gone.png')]);
    expect(await left()).toEqual(['gone.png', 'old.png']);
    expect(await left(1)).toEqual(['old.png']);
    await store.close();
  });

  it('one another element names is in use, whoever it was for', async () => {
    const { store, left } = await open([map(1, null), map(2, 'a'), note(1, 'a', 'shared.png'), pic(1, 'shared.png')]);
    expect(await left()).toEqual([]);
    expect(await store.removeUnusedMedia(id(1), 'a')).toBe(false);
    await store.close();
  });

  it('deletes the picture and its note, and nothing beside them', async () => {
    const { store, left, disk } = await open([map(1, 'b'), note(1, 'a', 'old.png'), pic(1, 'old.png'), note(1, 'b', 'new.png'), pic(1, 'new.png'), pic(1, 'mine.txt')]);
    expect(await store.removeUnusedMedia(id(1), 'a')).toBe(true);
    expect(await disk(1)).toEqual(['b.meta.json', 'mine.txt', 'new.png']);
    expect(await left()).toEqual([]);
    expect(await store.removeUnusedMedia(id(1), 'a')).toBe(false);
    await store.close();
  });

  it('a file two notes name, a loose file, and a note that names another element or no picture of its own are left alone', async () => {
    const { store, left, disk } = await open([
      map(1, null), note(1, 'a', 'twice.png'), note(1, 'b', 'Twice.png'), pic(1, 'twice.png'), pic(1, 'mine.txt'),
      map(2, null), note(2, 'c', 'other.png', { element_id: id(1) }), pic(2, 'other.png'),
      map(3, null), note(3, 'd', 'x.meta.json'), note(3, 'e', 'not-there.png'), note(3, 'f', 'renamed.png', { id: 'z' }), pic(3, 'renamed.png'),
    ]);
    expect(await left()).toEqual([]);
    for (const [owner, media] of [[1, 'a'], [1, 'b'], [2, 'c'], [3, 'd'], [3, 'e'], [3, 'f']] as const) expect(await store.removeUnusedMedia(id(owner), media)).toBe(false);
    expect(await disk(1)).toEqual(['a.meta.json', 'b.meta.json', 'mine.txt', 'twice.png']);
    await store.close();
  });

  it('a note that cannot be read keeps its whole folder out', async () => {
    const { store, left } = await open([map(1, null), note(1, 'a', 'old.png'), pic(1, 'old.png'), { path: `media/${id(1)}/base-image/b.meta.json`, data: bytes('{"id":') }]);
    expect(await left()).toEqual([]);
    await store.close();
  });

  it('while a file of the world cannot be read, nothing is offered or deleted: it may be the one that names it', async () => {
    const { store, left } = await open([map(1, null), note(1, 'a', 'old.png'), pic(1, 'old.png'), { path: 'elements/map/broken.json', data: bytes('{"id": ') }]);
    expect(store.unreadableFiles()).toEqual(['map/broken.json']);
    expect(await left()).toEqual([]);
    expect(await store.removeUnusedMedia(id(1), 'a')).toBe(false);
    await store.close();
  });

  it('a picture just put there is not offered before its Map names it, and is once the Map lets go of it', async () => {
    const { store, left } = await open([map(1, null)]);
    const item = await store.addMedia(id(1), file('harbour.png'), 'base-image');
    expect(await left()).toEqual([]);
    expect(await store.removeUnusedMedia(id(1), item.id)).toBe(false);
    await store.updateMap(id(1), { image_media_id: item.id });
    expect(await left()).toEqual([]);
    await store.updateMap(id(1), { image_media_id: null } as unknown as Partial<WorldMap>);
    expect(await left()).toEqual(['harbour.png']);
    await store.close();
  });

  it('a Map set back to it by another tool since the list was drawn keeps it', async () => {
    const { dir, store, left, disk } = await open([map(1, null), note(1, 'a', 'old.png'), pic(1, 'old.png')]);
    expect(await left()).toEqual(['old.png']);
    const d = await (await dir.getDirectoryHandle('elements')).getDirectoryHandle('map');
    const [name] = (await listWithBodies(dir, ['elements', 'map'])).map(f => f.name);
    const w = await (await d.getFileHandle(name)).createWritable();
    await w.write(map(1, 'a').data as unknown as BufferSource);
    await w.close();
    expect(await store.removeUnusedMedia(id(1), 'a')).toBe(false);
    expect(await disk(1)).toEqual(['a.meta.json', 'old.png']);
    await store.close();
  });
});
