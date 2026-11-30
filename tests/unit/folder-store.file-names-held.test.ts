/**
 * Conv. 201, the code gate's cases on the real FsFolderStore: an element is written into
 * the folder its file was found in (never its body's type), every `.json` name in the
 * listing is held whether it is read or not, an id that is not well formed is pinned, a
 * second copy the quarantine could not move holds its name, two media names are one name
 * by `foldName`, and the notice's "kept in their own file" part says only what holds.
 * The rest of the file-name rules: `tests/unit/folder-store.file-names.test.ts`.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { FsFolderStore, isPinnedId } from '../../src/store/folder-store-fs';
import { memoryDirectoryWith } from '../../src/store/memory-dir';
import { startRekey } from '../../src/store/rekey';
import { noticePinnedAtOpen, getDiskNotice, dismissDiskNotice, pinnedShown, remapDiskNoticeIds } from '../../src/core/live-folder';
import { patchSlice, getState } from '../../src/core/state';
import { foldingDirectoryWith, listWithBodies, UsvDirHandle } from '../fixtures/folding-dir';

const enc = (s: string) => new TextEncoder().encode(s);
const json = (o: unknown) => enc(JSON.stringify(o));
const WORLD_ID = '0192b000-0000-7000-8000-000000000202';
const WORLD = { path: 'world.json', data: json({ id: WORLD_ID, name: 'Held' }) };
const U1 = '0192b000-0000-7000-8000-00000000aaa1';
const U9 = '0192b000-0000-7000-8000-00000000zzz9';

async function openStore(dir: FileSystemDirectoryHandle): Promise<FsFolderStore> {
  const store = new FsFolderStore({ disableHeartbeat: true });
  await store.open(dir);
  await store.listElements();
  await store.awaitTidies();
  return store;
}
const files = (dir: FileSystemDirectoryHandle, type: string) => listWithBodies(dir, ['elements', type]);

describe('a body that declares another type is written where its file was found (M1)', () => {
  it('P1b: a pinned element whose body says location is saved into character/e0.json, never over location/e0.json', async () => {
    const harbour = JSON.stringify({ id: '../y', type: 'location', name: 'Harbour', description: 'the harbour, its own element' });
    const dir = await memoryDirectoryWith([WORLD,
      { path: 'elements/character/e0.json', data: json({ id: '../x', type: 'location', name: 'Bob' }) },
      { path: 'elements/location/e0.json', data: enc(harbour) }]);
    const store = await openStore(dir);
    await store.updateElement('../x', { name: 'Bobby' });
    expect((await files(dir, 'location')).map(f => f.text)).toEqual([harbour]);
    expect((await files(dir, 'character')).map(f => [f.name, JSON.parse(f.text).name])).toEqual([['e0.json', 'Bobby']]);
    await store.close();
    const again = await openStore(dir);
    expect((await again.listElements()).map(e => `${e.id}:${e.name}`).sort()).toEqual(['../x:Bobby', '../y:Harbour']);
    await again.close();
  });

  it('P1c: the same edit never writes over a conflicted location/e0.json', async () => {
    const theirs = '<<<<<<< HEAD\n{"id":"abc"}\n=======\n{"id":"abd"}\n>>>>>>> b\n';
    const dir = await memoryDirectoryWith([WORLD,
      { path: 'elements/character/e0.json', data: json({ id: '../x', type: 'location', name: 'Bob' }) },
      { path: 'elements/location/e0.json', data: enc(theirs) }]);
    const store = await openStore(dir);
    await store.updateElement('../x', { name: 'Bobby' });
    expect((await files(dir, 'location')).map(f => f.text)).toEqual([theirs]);
    await store.close();
  });

  it('P2: a uuid in character/ whose body says location is renamed inside character/, and location/ is untouched', async () => {
    const other = JSON.stringify({ id: U9, type: 'location', name: 'Other' });
    const dir = await memoryDirectoryWith([WORLD,
      { path: 'elements/character/bob--0000aaa1.json', data: json({ id: U1, type: 'location', name: 'Bob' }) },
      { path: 'elements/location/bob--0000aaa1.json', data: enc(other) }]);
    const store = await openStore(dir);
    await store.updateElement(U1, { name: 'Robert' });
    // Other was tidied to its own name at the open; the rename touched nothing in location/.
    expect((await files(dir, 'location')).map(f => [f.name, JSON.parse(f.text).name])).toEqual([['other--0000zzz9.json', 'Other']]);
    expect((await files(dir, 'character')).map(f => [f.name, JSON.parse(f.text).name])).toEqual([['robert--0000aaa1.json', 'Robert']]);
    await store.close();
  });
});

describe('every .json name in the listing is held, read or not (M2)', () => {
  it('P3: a BOB--0000AAA1.JSON on a case-folding disk is never written over, and Bob is served at the next open', async () => {
    const dir = await foldingDirectoryWith([WORLD,
      { path: 'elements/character/e0.json', data: json({ id: U1, type: 'character', name: 'Bob' }) },
      { path: 'elements/character/BOB--0000AAA1.JSON', data: enc('notes, not an element') }]);
    const s1 = await openStore(dir);
    const after = await files(dir, 'character');
    expect(after.find(f => f.name === 'BOB--0000AAA1.JSON')?.text).toBe('notes, not an element');
    expect(after.map(f => f.name)).toEqual(['BOB--0000AAA1.JSON', `bob--${U1}.json`]);
    expect(s1.unreadableFiles()).toEqual([]);
    await s1.close();
    const s2 = await openStore(dir);
    expect((await s2.listElements('character')).map(e => e.name)).toEqual(['Bob']);
    await s2.close();
  });

  it('a .JSON file that arrives while the world is open holds its name from the next rescan', async () => {
    const dir = await foldingDirectoryWith([WORLD]);
    const store = await openStore(dir);
    const chars = await (await dir.getDirectoryHandle('elements')).getDirectoryHandle('character', { create: true });
    const w = await (await chars.getFileHandle('ANN--0000AAA1.JSON', { create: true })).createWritable();
    await w.write('theirs');
    await w.close();
    await store.rescanDisk();
    await store.createElement('character', { id: U1, name: 'Ann' });
    const after = await files(dir, 'character');
    expect(after.find(f => f.name === 'ANN--0000AAA1.JSON')?.text).toBe('theirs');
    expect(after.map(f => f.name)).toContain(`ann--${U1}.json`);
    await store.close();
  });
});

describe('an id that is not well formed is pinned (M3)', () => {
  it('P5: a lone surrogate keeps its file on a directory that keys names as USVStrings; no element is lost', async () => {
    expect(isPinnedId('abc\uD800')).toBe(true);
    expect(isPinnedId('abc�')).toBe(false);
    const dir = await foldingDirectoryWith([WORLD,
      { path: 'elements/character/e0.json', data: enc('{"id":"abc\\ud800","type":"character","name":""}') },
      { path: 'elements/character/e1.json', data: enc('{"id":"abc\\ufffd","type":"character","name":""}') }], new UsvDirHandle(''));
    const store = await openStore(dir);
    expect(store.pinnedFiles()).toEqual([{ type: 'character', filename: 'e0.json', id: 'abc\uD800' }]);
    expect((await files(dir, 'character')).map(f => f.name)).toEqual(['abc�.json', 'e0.json']);
    await store.updateElement('abc\uD800', { name: 'Bob' });
    expect((await files(dir, 'character')).map(f => f.name)).toEqual(['abc�.json', 'e0.json']);
    await store.close();
    const again = await openStore(dir);
    expect((await again.listElements('character')).map(e => e.id).sort()).toEqual(['abc\uD800', 'abc�'].sort());
    await again.close();
  });
});

describe('a lone surrogate names no media folder either (round 2, M1)', () => {
  it('R2-1: listMedia, addMedia and a re-key of abc\\uD800 never reach the media of abc\\uFFFD', async () => {
    const mid = '0192b000-0000-7000-8000-00000000dddd';
    const dir = await foldingDirectoryWith([WORLD,
      { path: 'elements/character/e0.json', data: enc('{"id":"abc\\ud800","type":"character","name":"Lone"}') },
      { path: 'elements/character/e1.json', data: enc('{"id":"abc\\ufffd","type":"character","name":"Other"}') },
      { path: 'media/abc�/gallery/other.png', data: enc('OTHERS-IMAGE') },
      { path: `media/abc�/gallery/${mid}.meta.json`, data: json({ id: mid, element_id: 'abc�', folder: 'gallery', filename: 'other.png', mime: 'image/png', size_bytes: 12, added_at: '2026-11-30T18:00:00Z' }) }],
      new UsvDirHandle(''));
    const store = await openStore(dir);
    expect(await store.listMedia('abc\uD800')).toEqual([]);
    const file = Object.assign(new File([enc('LONE')], 'lone.png', { type: 'image/png' }), { arrayBuffer: async () => enc('LONE').buffer });
    await expect(store.addMedia('abc\uD800', file, 'gallery')).rejects.toThrow(
      'Atlas cannot keep files for the element whose id is "abc\\ud800": as "abc\\ud800.json" it is not well-formed Unicode: it holds half of a surrogate pair.');
    const res = await startRekey(store, { worldId: WORLD_ID, ids: ['abc\uD800'] });
    expect(await store.listMedia(res.map.get('abc\uD800')!)).toEqual([]);
    expect((await store.listMedia('abc�')).map(m => m.filename)).toEqual(['other.png']);
    await store.close();
  });
});

describe('an id is no longer shadowed once its second copy is gone (round 4, M1)', () => {
  it('R4-2: the copy the quarantine could not move, removed by hand: a rescan clears the shadow and the re-key runs', async () => {
    const dir = await memoryDirectoryWith([WORLD,
      { path: '.atlas/quarantine', data: enc('a file') },
      { path: 'elements/character/a.json', data: json({ id: U1, type: 'character', name: 'Bob', description: 'served copy' }) },
      { path: 'elements/character/bob--0000aaa1.json', data: json({ id: U1, type: 'character', name: 'Bob', description: 'SOMEONE ELSES EDIT' }) }]);
    const store = await openStore(dir);
    expect(store.hasShadowCopy(U1)).toBe(true);
    const chars = await (await dir.getDirectoryHandle('elements')).getDirectoryHandle('character');
    await chars.removeEntry('bob--0000aaa1.json');
    await store.rescanDisk();
    expect(store.hasShadowCopy(U1)).toBe(false);
    const res = await startRekey(store, { worldId: WORLD_ID, ids: [U1] });
    expect(res.map.has(U1)).toBe(true);
    expect(await store.hasRekeyJournal()).toBe(false);
    await store.close();
  });

  it('an id also in both layouts stays shadowed when only its same-folder copy goes, and the re-key still refuses', async () => {
    const M = '0192b000-0000-7000-8000-00000000aaa2';
    const dir = await memoryDirectoryWith([WORLD,
      { path: '.atlas/quarantine', data: enc('a file') },
      { path: 'elements/map/a.json', data: json({ id: M, type: 'map', name: 'Harbour', description: 'served copy' }) },
      { path: 'elements/map/b.json', data: json({ id: M, type: 'map', name: 'Harbour', description: 'SOMEONE ELSES EDIT' }) },
      { path: 'spatial/map/old.json', data: json({ id: M, type: 'map', name: 'Harbour', description: 'the legacy layout\'s copy' }) }]);
    const store = await openStore(dir);
    expect(store.hasShadowCopy(M)).toBe(true);
    const maps = await (await dir.getDirectoryHandle('elements')).getDirectoryHandle('map');
    await maps.removeEntry('b.json');
    await store.rescanDisk();
    expect(store.hasShadowCopy(M)).toBe(true);
    await expect(startRekey(store, { worldId: WORLD_ID, ids: [M] })).rejects.toThrow(
      'Harbour has two files in this world. Remove the one you do not want, then try again.');
    await store.close();
  });

  it('R4-3: a rescan\'s second copy, removed again: the next rescan clears the shadow and the re-key runs', async () => {
    const dir = await memoryDirectoryWith([WORLD, { path: 'elements/character/bob--0000aaa1.json', data: json({ id: U1, type: 'character', name: 'Bob' }) }]);
    const store = await openStore(dir);
    const chars = await (await dir.getDirectoryHandle('elements')).getDirectoryHandle('character');
    const w = await (await chars.getFileHandle('copy.json', { create: true })).createWritable();
    await w.write(JSON.stringify({ id: U1, type: 'character', name: 'Bob', description: 'agent' }));
    await w.close();
    await store.rescanDisk();
    expect(store.hasShadowCopy(U1)).toBe(true);
    await chars.removeEntry('copy.json');
    await store.rescanDisk();
    expect(store.hasShadowCopy(U1)).toBe(false);
    const res = await startRekey(store, { worldId: WORLD_ID, ids: [U1] });
    expect(res.map.has(U1)).toBe(true);
    await store.close();
  });
});

describe('a second copy the quarantine could not move holds its name (M4)', () => {
  it('R2-2: its id is marked shadowed, so a re-key refuses it and nothing becomes two elements', async () => {
    const dir = await memoryDirectoryWith([WORLD,
      { path: '.atlas/quarantine', data: enc('a file') },
      { path: 'elements/character/a.json', data: json({ id: U1, type: 'character', name: 'Bob', description: 'served copy' }) },
      { path: 'elements/character/bob--0000aaa1.json', data: json({ id: U1, type: 'character', name: 'Bob', description: 'SOMEONE ELSES EDIT' }) }]);
    const store = await openStore(dir);
    expect(store.hasShadowCopy(U1)).toBe(true);
    await expect(startRekey(store, { worldId: WORLD_ID, ids: [U1] })).rejects.toThrow(
      'Bob has two files in this world. Remove the one you do not want, then try again.');
    expect(await store.hasRekeyJournal()).toBe(false);
    // The tidy left the served copy where it sorts first, so an edit made now is still served at the reopen.
    expect((await files(dir, 'character')).map(f => f.name)).toEqual(['a.json', 'bob--0000aaa1.json']);
    await store.updateElement(U1, { description: 'the person\'s edit' });
    await store.close();
    const again = await openStore(dir);
    expect((await again.listElements()).map(e => `${e.id}:${(e as { description?: string }).description}`)).toEqual([`${U1}:the person's edit`]);
    await again.close();
  });

  it('P6b: with .atlas/quarantine a file, the copy left in place keeps its text through the tidy', async () => {
    const dir = await memoryDirectoryWith([WORLD,
      { path: '.atlas/quarantine', data: enc('a file where the folder would be') },
      { path: 'elements/character/a.json', data: json({ id: U1, type: 'character', name: 'Bob', description: 'served copy' }) },
      { path: 'elements/character/bob--0000aaa1.json', data: json({ id: U1, type: 'character', name: 'Bob', description: 'SOMEONE ELSES EDIT' }) }]);
    const store = await openStore(dir);
    const after = await files(dir, 'character');
    expect(JSON.parse(after.find(f => f.name === 'bob--0000aaa1.json')!.text).description).toBe('SOMEONE ELSES EDIT');
    expect(after.map(f => JSON.parse(f.text).description).sort()).toEqual(['SOMEONE ELSES EDIT', 'served copy']);
    await store.close();
  });
});

describe('a refused id\'s media copy reads only the browser\'s refusal as no folder (round 2, S2)', () => {
  it('R2-3: any other error asking for media/con/ throws, so the files are never removed uncopied', async () => {
    const mid = '0192b000-0000-7000-8000-00000000dddd';
    const dir = await foldingDirectoryWith([WORLD,
      { path: 'elements/character/c.json', data: json({ id: 'con', type: 'character', name: 'Cove' }) },
      { path: 'media/con/gallery/cove.png', data: enc('COVE') },
      { path: `media/con/gallery/${mid}.meta.json`, data: json({ id: mid, element_id: 'con', folder: 'gallery', filename: 'cove.png', mime: 'image/png', size_bytes: 4, added_at: '2026-11-30T18:00:00Z' }) }]);
    const store = await openStore(dir);
    const media = await (dir as unknown as { getDirectoryHandle(n: string): Promise<{ getDirectoryHandle: (n: string, o?: unknown) => Promise<unknown> }> }).getDirectoryHandle('media');
    const real = media.getDirectoryHandle.bind(media);
    let once = true;
    media.getDirectoryHandle = async (n: string, o?: unknown) => {
      if (n === 'con' && once) { once = false; throw Object.assign(new Error('busy'), { name: 'NotReadableError' }); }
      return real(n, o);
    };
    const n = '0192b000-0000-7000-8000-00000000eeee';
    await expect(store.copyMediaDir('con', n)).rejects.toThrow('busy');
    // The re-key's step stops there; its recovery copies again, and only then removes.
    expect(await store.copyMediaDir('con', n)).toBe(2);
    await store.removeMediaDir('con');
    expect((await listWithBodies(dir, ['media', n, 'gallery'])).map(f => f.name)).toEqual([`${mid}.meta.json`, 'cove.png']);
    await store.close();
  });
});

describe('two media names are one name by foldName (M5)', () => {
  it('P4b: photo.png then Photo.PNG under one element, on a case-folding disk, keep both images', async () => {
    const dir = await foldingDirectoryWith([WORLD, { path: 'elements/character/bob--0000aaa1.json', data: json({ id: U1, type: 'character', name: 'Bob' }) }]);
    const store = await openStore(dir);
    // jsdom's File has no arrayBuffer, which the memory files read a Blob through.
    const mk = (t: string, n: string) => Object.assign(new File([enc(t)], n, { type: 'image/png' }), { arrayBuffer: async () => enc(t).buffer });
    const a = await store.addMedia(U1, mk('FIRST-IMAGE', 'photo.png'), 'gallery');
    const b = await store.addMedia(U1, mk('SECOND-IMAGE', 'Photo.PNG'), 'gallery');
    expect(a.filename).toBe('photo.png');
    expect(b.filename).toBe(`Photo-${b.id.slice(0, 8)}.PNG`);
    const images = (await listWithBodies(dir, ['media', U1, 'gallery'])).filter(f => !f.name.endsWith('.meta.json')).map(f => f.text).sort();
    expect(images).toEqual(['FIRST-IMAGE', 'SECOND-IMAGE']);
    await store.close();
  });
});

describe('the "kept in their own file" part says only what holds (M6)', () => {
  beforeEach(() => {
    patchSlice('active', { ...(getState().active ?? {}), worldId: WORLD_ID } as never);
    dismissDiskNotice();
  });

  it('P7: each open replaces the part; an open that pins nothing clears it', () => {
    noticePinnedAtOpen(WORLD_ID, [{ type: 'character', filename: 'x.json', id: '../x' }]);
    noticePinnedAtOpen(WORLD_ID, []);
    expect(getDiskNotice()?.pinned ?? []).toEqual([]);
    noticePinnedAtOpen(WORLD_ID, [{ type: 'character', filename: 'x.json', id: '../x' }]);
    noticePinnedAtOpen(WORLD_ID, [{ type: 'character', filename: 'y.json', id: '../y' }]);
    expect(getDiskNotice()!.pinned).toEqual([{ file: 'character/y.json', id: '../y' }]);
  });

  it('an element Atlas deleted is no longer said', async () => {
    const dir = await memoryDirectoryWith([WORLD, { path: 'elements/character/x.json', data: json({ id: '../x', type: 'character', name: 'Bob' }) }]);
    const store = await openStore(dir);
    noticePinnedAtOpen(WORLD_ID, store.pinnedFiles());
    expect(pinnedShown(getDiskNotice()!, await store.listElements())).toEqual([{ file: 'character/x.json', id: '../x' }]);
    await store.deleteElement('../x');
    expect(pinnedShown(getDiskNotice()!, await store.listElements())).toEqual([]);
    await store.close();
  });

  it('a re-key drops the element from the part: its new id names its file', async () => {
    const dir = await memoryDirectoryWith([WORLD, { path: 'elements/character/x.json', data: json({ id: '../x', type: 'character', name: 'Bob' }) }]);
    const store = await openStore(dir);
    noticePinnedAtOpen(WORLD_ID, store.pinnedFiles());
    const res = await startRekey(store, { worldId: WORLD_ID, ids: ['../x'] });
    remapDiskNoticeIds(WORLD_ID, res.map);
    expect(getDiskNotice()?.pinned ?? []).toEqual([]);
    expect(store.pinnedFiles()).toEqual([]);
    await store.close();
  });
});
