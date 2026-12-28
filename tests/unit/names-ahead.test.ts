/**
 * A world file's element files, named before the world lands as the store's tidy would name them after it
 * (`src/store/names-ahead.ts`). Held to the store itself: whatever is renamed here is what a store opened on the
 * files as they came ends with, and a store opened on the result renames nothing more. What isn't plain is left alone.
 */
import { describe, expect, it } from 'vitest';
import { namesAhead } from '../../src/store/names-ahead';
import { memoryDirectory, memoryDirectoryWith } from '../../src/store/memory-dir';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { startLanding } from '../../src/store/land-behind';
import type { WorldFileEntry } from '../../src/store/world-file';

const file = (path: string, body: unknown): WorldFileEntry => ({ path, data: new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body)) });
const uuid = (n: number, tail = n): string => `01a2ba41-6457-7ca0-${n.toString(16).padStart(4, '0')}-0000${tail.toString(16).padStart(8, '0')}`;
const WORLD = file('world.json', { id: '0192a000-aaaa-7bbb-8ccc-000000000001', name: 'Kesh', owner: 'local' });

const files: WorldFileEntry[] = [
  ...Array.from({ length: 12 }, (_, i) => file(`elements/character/${uuid(i + 1)}.json`, { id: uuid(i + 1), name: `Somebody ${i}` })),
  file(`elements/location/${uuid(20)}.json`, { id: uuid(20), name: 'Château d’If' }),
  file(`elements/location/${uuid(21)}.json`, { id: uuid(21), name: 'Глава о соли' }),
  file(`elements/location/${uuid(22)}.json`, { id: uuid(22) }),
  file(`spatial/map/${uuid(23)}.json`, { id: uuid(23), name: 'The bay' }),
  // Two of one name with one tail: the store gives one the long form.
  file(`elements/object/${uuid(30, 7)}.json`, { id: uuid(30, 7), name: 'Lamp' }),
  file(`elements/object/${uuid(31, 7)}.json`, { id: uuid(31, 7), name: 'Lamp' }),
  // One element in two files, a file that will not parse, an id no name is made of.
  file(`elements/event/${uuid(40)}.json`, { id: uuid(40), name: 'The feast' }),
  file('elements/event/copy.json', { id: uuid(40), name: 'The feast' }),
  file('elements/event/broken.json', '{ "id": "x", '),
  file('elements/trait/odd.json', { id: '../out', name: 'Odd' }),
  file('elements/ability/named.json', { id: uuid(50), name: { not: 'a name' } }),
  file('media/map.png', 'PNG'),
  WORLD,
];

async function names(dir: FileSystemDirectoryHandle): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: FileSystemDirectoryHandle, p: string): Promise<void> => {
    for await (const [n, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
      if (h.kind === 'directory') await walk(h as FileSystemDirectoryHandle, `${p}${n}/`); else out.push(p + n);
    }
  };
  await walk(dir, ''); return out.filter(n => /^(elements|spatial)\//.test(n)).sort();
}
async function tidied(from: WorldFileEntry[]): Promise<string[]> {
  const dir = await memoryDirectoryWith(from), store = new FsFolderStore();
  await store.open(dir); await store.listElements(); await store.awaitTidies(); await store.close();
  return names(dir);
}

describe('namesAhead', () => {
  it('ends where the store ends, and leaves it nothing plain to rename', async () => {
    const ahead = namesAhead(files), want = await tidied(files);
    expect(await tidied(ahead)).toEqual(want);
    const moved = ahead.filter((f, i) => f.path !== files[i].path);
    expect(moved).toHaveLength(14); // twelve, the castle, the map; with no name, or none a file name is made of, its id is its file's name
    for (const f of moved) expect(want).toContain(f.path);
  });
  it('changes no byte, no order and nothing that is not plain', () => {
    const ahead = namesAhead(files);
    ahead.forEach((f, i) => expect(f.data).toBe(files[i].data));
    for (const p of ['elements/event/copy.json', `elements/event/${uuid(40)}.json`, 'elements/event/broken.json', 'elements/trait/odd.json', 'elements/ability/named.json', `elements/object/${uuid(30, 7)}.json`, `elements/object/${uuid(31, 7)}.json`, 'media/map.png', 'world.json'])
      expect(ahead.map(f => f.path)).toContain(p);
  });
  it('gives no name that another file in the folder holds, whatever that one is', () => {
    const short = namesAhead([files[0]])[0].path;
    const taken = [files[0], file(short.toUpperCase().replace('ELEMENTS/CHARACTER', 'elements/character').replace('.JSON', '.json'), 'not json')];
    expect(namesAhead(taken).map(f => f.path)).toEqual(taken.map(f => f.path));
  });
});

describe('the line a landing world shows', () => {
  it('never stands at a full count while there is more to write', async () => {
    const seen: string[] = [], landing = await startLanding('w', await memoryDirectoryWith(files), memoryDirectory('disk'));
    landing.onProgress(p => seen.push(`${p.done}/${p.total}`));
    const dir = await landing.root.getDirectoryHandle('media'), w = await (await dir.getFileHandle('late.txt', { create: true })).createWritable();
    await w.write('x'); await w.close();
    await landing.landed;
    expect(seen).toContain(`${files.length}/${files.length}`);
    expect(seen[seen.length - 1]).toBe('0/0');
  });
});
