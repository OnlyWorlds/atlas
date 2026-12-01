/**
 * Two element ids that fold together (`Ab1`, `ab1`) share one `media/<id>/`
 * folder on a case-folding disk (NTFS, APFS), since a folder's name is the id
 * (conv. 201). A re-key copies `media/<old>/` to the new id and then removes
 * the old folder: on a folding disk that folder is also the other id's, and its
 * files went with it. A re-key now moves only the files its own element's
 * sidecars name, and the other's stay where they are.
 */
import { describe, it, expect } from 'vitest';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { startRekey } from '../../src/store/rekey';
import { foldingDirectoryWith, listWithBodies } from '../fixtures/folding-dir';

const enc = (s: string) => new TextEncoder().encode(s);
const json = (o: unknown) => enc(JSON.stringify(o));
// jsdom's File has no arrayBuffer, which the memory files read a Blob through.
const mk = (t: string, n: string) => Object.assign(new File([enc(t)], n, { type: 'image/png' }), { arrayBuffer: async () => enc(t).buffer });
const WORLD_ID = '0192b000-0000-7000-8000-000000000518';
const WORLD = { path: 'world.json', data: json({ id: WORLD_ID, name: 'Folding media' }) };

async function openStore(dir: FileSystemDirectoryHandle): Promise<FsFolderStore> {
  const store = new FsFolderStore({ disableHeartbeat: true });
  await store.open(dir);
  await store.listElements();
  await store.awaitTidies();
  return store;
}

async function world(): Promise<{ store: FsFolderStore; dir: FileSystemDirectoryHandle }> {
  const dir = await foldingDirectoryWith([WORLD,
    { path: 'elements/character/ada.json', data: json({ id: 'Ab1', type: 'character', name: 'Ada' }) },
    { path: 'elements/character/bea.json', data: json({ id: 'ab1', type: 'character', name: 'Bea' }) }]);
  const store = await openStore(dir);
  await store.addMedia('Ab1', mk('ada picture', 'ada.png'));
  await store.addMedia('ab1', mk('bea picture', 'bea.png'));
  return { store, dir };
}

/** The pictures whose sidecar names `id`, each with the bytes on disk beside it. */
async function own(store: FsFolderStore, dir: FileSystemDirectoryHandle, id: string): Promise<string[]> {
  const items = (await store.listMedia(id)).filter(m => m.element_id === id);
  const out: string[] = [];
  for (const m of items) {
    const files = await listWithBodies(dir, ['media', id, m.folder]);
    out.push(`${m.filename}=${files.find(f => f.name === m.filename)?.text ?? 'MISSING'}`);
  }
  return out.sort();
}

describe('a re-key of one of two folding ids (1.125.55)', () => {
  it('the setup: both ids keep their pictures in the one folder the disk gives them', async () => {
    const { store, dir } = await world();
    expect(await own(store, dir, 'Ab1')).toEqual(['ada.png=ada picture']);
    expect(await own(store, dir, 'ab1')).toEqual(['bea.png=bea picture']);
    await store.close();
  });

  it('leaves the other id its pictures, and takes only its own', async () => {
    const { store, dir } = await world();
    const res = await startRekey(store, { worldId: WORLD_ID, ids: ['Ab1'] });
    const n = res.map.get('Ab1')!;
    expect(n).toBeTruthy();
    expect(await own(store, dir, 'ab1')).toEqual(['bea.png=bea picture']);
    expect(await own(store, dir, n)).toEqual(['ada.png=ada picture']);
    expect((await store.listMedia(n)).map(m => m.filename)).toEqual(['ada.png']);
    expect((await store.listMedia('ab1')).map(m => m.filename)).toEqual(['bea.png']);
    await store.close();
  });

  it('a file both ids\' sidecars name (a hand-made folder) is copied with the new id\'s sidecar and stays for the other', async () => {
    const side = (id: string, owner: string, filename: string) => ({
      path: `media/Ab1/default/${id}.meta.json`,
      data: json({ id, element_id: owner, folder: 'default', filename, mime: 'image/png', size_bytes: 6, added_at: '2026-12-01T00:00:00Z' }),
    });
    const dir = await foldingDirectoryWith([WORLD,
      { path: 'elements/character/ada.json', data: json({ id: 'Ab1', type: 'character', name: 'Ada' }) },
      { path: 'elements/character/bea.json', data: json({ id: 'ab1', type: 'character', name: 'Bea' }) },
      { path: 'media/Ab1/default/pic.png', data: enc('shared') },
      side('m1', 'Ab1', 'pic.png'),
      side('m2', 'ab1', 'PIC.png')]);
    const store = await openStore(dir);
    const res = await startRekey(store, { worldId: WORLD_ID, ids: ['Ab1'] });
    const n = res.map.get('Ab1')!;
    expect(await own(store, dir, n)).toEqual(['pic.png=shared']);
    expect((await store.listMedia('ab1')).map(m => m.id)).toEqual(['m2']);
    expect((await listWithBodies(dir, ['media', 'ab1', 'default'])).map(f => f.name).sort()).toEqual(['m2.meta.json', 'pic.png']);
    await store.close();
  });

  it('both re-keyed in one run: each new id has its own picture and nothing else', async () => {
    const { store } = await world();
    const res = await startRekey(store, { worldId: WORLD_ID, ids: ['Ab1', 'ab1'] });
    const na = res.map.get('Ab1')!, nb = res.map.get('ab1')!;
    expect((await store.listMedia(na)).map(m => `${m.element_id === na}:${m.filename}`)).toEqual(['true:ada.png']);
    expect((await store.listMedia(nb)).map(m => `${m.element_id === nb}:${m.filename}`)).toEqual(['true:bea.png']);
    expect(await store.listMedia('ab1')).toEqual([]);
    await store.close();
  });
});
