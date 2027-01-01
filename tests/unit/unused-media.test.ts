/** Pictures no element names any more: which are offered, and that deleting one takes that one alone. */
import { describe, it, expect, vi } from 'vitest';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { memoryDirectoryWith } from '../../src/store/memory-dir';
import { FoldingDirHandle, listWithBodies } from '../fixtures/folding-dir';
import { writeMapPicture, type PictureTarget } from '../../src/ui/map-picture';
import type { WorldMap } from '../../src/core/types';

const json = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
const bytes = (s: string) => new TextEncoder().encode(s);
const id = (n: number) => `0192b000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const WORLD = { path: 'world.json', data: json({ id: id(900), name: 'W' }) };
const map = (n: number, image: string | null, extra: Record<string, unknown> = {}) =>
  ({ path: `elements/map/m${n}.json`, data: json({ id: id(n), type: 'map', name: `Map ${n}`, ...(image ? { image_media_id: image } : {}), ...extra }) });
const map2 = (path: string) => ({ path, data: map(2, 'a').data });
const note = (owner: number, media: string, filename: unknown, extra: Record<string, unknown> = {}) =>
  ({ path: `media/${id(owner)}/base-image/${media}.meta.json`, data: json({ id: media, element_id: id(owner), folder: 'base-image', filename, mime: 'image/png', size_bytes: 3, added_at: '2026-12-01T00:00:00Z', ...extra }) });
const pic = (owner: number, name: string) => ({ path: `media/${id(owner)}/base-image/${name}`, data: bytes(name) });
const file = (name: string) => Object.assign(bytes(name), { name, type: 'image/png', size: name.length, lastModified: 1 }) as unknown as File;

async function put(dir: FileSystemDirectoryHandle, path: string, data: Uint8Array) {
  const seg = path.split('/'), name = seg.pop()!;
  let d = dir;
  for (const s of seg) d = await d.getDirectoryHandle(s, { create: true });
  const w = await (await d.getFileHandle(name, { create: true })).createWritable();
  await w.write(data as unknown as BufferSource);
  await w.close();
}

async function open(files: Array<{ path: string; data: Uint8Array }>, folding = false) {
  const dir = folding ? new FoldingDirHandle() as unknown as FileSystemDirectoryHandle : await memoryDirectoryWith([WORLD, ...files]);
  if (folding) for (const f of [WORLD, ...files]) await put(dir, f.path, f.data);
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

  const old = [map(1, null), note(1, 'a', 'old.png'), pic(1, 'old.png')];
  const kept = async ({ store, left, disk }: Awaited<ReturnType<typeof open>>) => {
    expect(await left()).toEqual([]);
    expect(await store.removeUnusedMedia(id(1), 'a')).toBe(false);
    expect(await disk(1)).toEqual(['a.meta.json', 'old.png']);
    await store.close();
  };
  const fileOf = async (dir: FileSystemDirectoryHandle, n: number) => (await listWithBodies(dir, ['elements', 'map'])).find(f => f.text.includes(id(n)))!.name;

  it('a file of an element that is not served may name it: a .JSON, a Map turned to conflict markers, an id two types have', async () => {
    await kept(await open([...old, map2('elements/map/M2.JSON')]));
    const w = await open([...old, map(2, null)]);
    await put(w.dir, `elements/map/${await fileOf(w.dir, 2)}`, bytes('<<<<<<< "image_media_id":"a"'));
    await w.store.rescanDisk();
    expect(w.store.unreadableFiles()).toEqual([]);
    await kept(w);
    await kept(await open([map(1, 'a'), { path: 'elements/zone/z.json', data: json({ id: id(1), type: 'zone', name: 'Z' }) }, note(1, 'a', 'old.png'), pic(1, 'old.png')]));
    const v = await open([{ path: 'elements/location/l.json', data: json({ id: id(1), type: 'location', name: 'L' }) }, note(1, 'a', 'old.png'), pic(1, 'old.png')]);
    await put(v.dir, 'elements/map/x.json', map(1, 'a').data);
    await v.store.rescanDisk();
    await kept(v);
  });

  it('a second copy of a Map, in the older layout, may name it', async () => {
    await kept(await open([...old, { path: 'spatial/map/m1.json', data: map(1, 'a').data }]));
  });

  it('a copy set aside in the quarantine names it still', async () => {
    const media = '0192b000-0000-7000-8000-00000000aaaa', other = '0192b000-0000-7000-8000-00000000bbbb';
    const { dir, store, left } = await open([map(1, other), { path: 'elements/map/z-copy.json', data: map(1, media, { name: 'Edited copy' }).data },
      note(1, media, 'old.png'), pic(1, 'old.png'), note(1, other, 'new.png'), pic(1, 'new.png')]);
    expect((await listWithBodies(dir, ['.atlas', 'quarantine', 'map'])).length).toBe(1);
    expect(await left()).toEqual([]);
    await store.close();
  });

  it('a Map another tool made since counts once the folder was looked at again', async () => {
    const w = await open(old);
    expect(await w.left()).toEqual(['old.png']);
    await put(w.dir, 'elements/map/new.json', map(3, 'a').data);
    await w.store.rescanDisk();
    await kept(w);
  });

  it('a write that names it, queued before the press, keeps it; a world that may not be written keeps everything', async () => {
    const w = await open(old);
    const [, gone] = await Promise.all([w.store.updateMap(id(1), { image_media_id: 'a' }), w.store.removeUnusedMedia(id(1), 'a')]);
    expect(gone).toBe(false);
    await kept(w);
    const v = await open(old);
    vi.spyOn(v.store as unknown as { assertWritable(): void }, 'assertWritable').mockImplementation(() => { throw new Error('read only'); });
    await expect(v.store.removeUnusedMedia(id(1), 'a')).rejects.toThrow('read only');
    expect(await v.disk(1)).toEqual(['a.meta.json', 'old.png']);
  });

  it('the picture goes before its note: stopped between the two, no picture is left without a name', async () => {
    const { dir, store, disk } = await open(old);
    const d = await (await (await dir.getDirectoryHandle('media')).getDirectoryHandle(id(1))).getDirectoryHandle('base-image');
    const real = d.removeEntry.bind(d);
    d.removeEntry = async (n: string) => { if (n.endsWith('.meta.json')) throw Object.assign(new Error(n), { name: 'InvalidStateError' }); return real(n); };
    await expect(store.removeUnusedMedia(id(1), 'a')).rejects.toThrow();
    expect(await disk(1)).toEqual(['a.meta.json']);
    await store.close();
  });

  it('a note left without its picture takes no name from the next one', async () => {
    const { store, left } = await open([map(1, null), note(1, 'a', 'old.png')]);
    const real = (store as unknown as { writeJson: (...a: unknown[]) => Promise<unknown> }).writeJson.bind(store);
    let during: string[] | null = null;
    (store as unknown as { writeJson: unknown }).writeJson = async (...a: unknown[]) => { if (String(a[1]).endsWith('.meta.json')) during = await left(); return real(...a); };
    const item = await store.addMedia(id(1), file('old.png'), 'base-image');
    expect(during, 'not offered while it is being put there').toEqual([]);
    expect(item.filename).not.toBe('old.png');
    await store.updateMap(id(1), { image_media_id: item.id });
    await store.updateMap(id(1), { image_media_id: null } as unknown as Partial<WorldMap>);
    expect(await left()).toEqual([item.filename]);
    await store.close();
  });

  it('a disk that folds case: an id in other capitals is the same picture', async () => {
    const { store, left } = await open([map(1, 'AB-CD'), note(1, 'ab-cd', 'cur.png'), pic(1, 'cur.png')], true);
    expect(await left()).toEqual([]);
    await store.close();
  });

  it('a Map that could not be made takes its picture anew if it was deleted before the next try', async () => {
    const w = await open([]);
    const to: PictureTarget = { mapId: id(5), exists: false };
    vi.spyOn(w.store, 'createMap').mockRejectedValueOnce(new Error('disk busy'));
    await expect(writeMapPicture(w.store, to, file('harbour.png'), { w: 1, h: 1 }, { name: 'M' })).rejects.toThrow();
    await w.store.close();
    const again = new FsFolderStore({ disableHeartbeat: true });
    await again.open(w.dir);
    const [item] = await again.listUnusedMedia();
    expect(await again.removeUnusedMedia(id(5), item.id)).toBe(true);
    const made = await writeMapPicture(again, to, file('harbour.png'), { w: 1, h: 1 }, { name: 'M' });
    expect(await again.getMediaBlob(made!.image_media_id!)).not.toBeNull();
    await again.close();
  });
});
