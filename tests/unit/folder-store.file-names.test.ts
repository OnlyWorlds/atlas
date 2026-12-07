/**
 * File names a world folder's writer may make (folder spec §3.2, folder format 0.3.26;
 * conv. 201), run on the real FsFolderStore: an id that cannot name a file keeps the
 * file it came in, and no name Atlas makes lands on another file in the folder by case
 * or normalisation. The case files are vendored from schema-dist
 * (`tests/fixtures/folder-writer/`, their bytes checked in `folder-writer-cases.test.ts`).
 * Two directories: `memory-dir` (case-sensitive, takes any name) and `folding-dir`
 * (keys entries by `foldName` as NTFS and APFS do, and refuses what the browser refuses).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { elementIdFault } from '@onlyworlds/sdk/folder';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { memoryDirectoryWith, type MemoryFileHandle } from '../../src/store/memory-dir';
import { startRekey } from '../../src/store/rekey';
import { codePointCompare } from '../../src/store/code-point-order';
import { keptInOwnFileLabel, keptInOwnFileTip, noticePinnedAtOpen, getDiskNotice, dismissDiskNotice } from '../../src/core/live-folder';
import { patchSlice, getState } from '../../src/core/state';
import { foldingDirectoryWith, listWithBodies } from '../fixtures/folding-dir';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const CASES = resolve(process.cwd(), 'tests', 'fixtures', 'folder-writer');
const enc = (s: string) => new TextEncoder().encode(s);
const json = (o: unknown) => enc(JSON.stringify(o));
const WORLD_ID = '0192b000-0000-7000-8000-000000000201';
const WORLD = { path: 'world.json', data: json({ id: WORLD_ID, name: 'Names' }) };
const names = async (dir: FileSystemDirectoryHandle, type = 'character') => (await listWithBodies(dir, ['elements', type])).map(f => f.name);
const bodyOf = async (dir: FileSystemDirectoryHandle, file: string, type = 'character') =>
  (await listWithBodies(dir, ['elements', type])).find(f => f.name === file)?.text ?? null;

async function openStore(dir: FileSystemDirectoryHandle): Promise<FsFolderStore> {
  const store = new FsFolderStore({ disableHeartbeat: true });
  await store.open(dir);
  await store.listElements();
  await store.awaitTidies();
  return store;
}

// Serial 154 keeps the two ids holding half of a surrogate pair in a file of their own (a reader that
// cannot hold such a string skips that file); Node holds them, so both files run here as one list.
const readCases = (name: string) => JSON.parse(readFileSync(join(CASES, name), 'utf8')) as {
  refused: Array<{ id: string; name: string; why: string }>;
  written?: Array<{ id: string; name: string; path: string }>;
};
const unsafeFile = readCases('unsafe-ids.cases.json');
const loneFile = readCases('lone-surrogate-ids.cases.json');
const unsafe = {
  refused: [...unsafeFile.refused, ...loneFile.refused],
  written: [...(unsafeFile.written ?? []), ...(loneFile.written ?? [])],
} as {
  refused: Array<{ id: string; name: string; why: string }>;
  written: Array<{ id: string; name: string; path: string }>;
};

describe('unsafe-ids.cases.json through FsFolderStore (rules 1 and 2)', () => {
  for (const c of unsafe.refused.filter(r => r.id !== '')) {
    it(`${JSON.stringify(c.id)} named ${JSON.stringify(c.name)}: shown, pinned, saved in its own file, never given a name`, async () => {
      expect(elementIdFault(c.id)).toBe(c.why);
      const dir = await memoryDirectoryWith([WORLD, { path: 'elements/character/e0.json', data: json({ id: c.id, type: 'character', name: c.name }) }]);
      const store = await openStore(dir);
      // Shown and pinned; the open's tidy left it (master renamed it here).
      expect((await store.listElements('character')).map(e => e.id)).toEqual([c.id]);
      expect(await names(dir)).toEqual(['e0.json']);
      expect(store.pinnedFiles()).toEqual([{ type: 'character', filename: 'e0.json', id: c.id }]);
      // An edit that changes its name writes the same file and no other.
      await store.updateElement(c.id, { name: 'Renamed Once' });
      expect(await names(dir)).toEqual(['e0.json']);
      expect(JSON.parse((await bodyOf(dir, 'e0.json'))!).name).toBe('Renamed Once');
      // The notice names the id.
      expect(keptInOwnFileTip(store.pinnedFiles().map(p => ({ file: `${p.type}/${p.filename}`, id: p.id }))))
        .toBe(`character/e0.json holds the id ${JSON.stringify(c.id)}, which cannot name a new file: Atlas saves it in this file and keeps that name.`);
      // No folder for its files is made from the id.
      const file = Object.assign(new Uint8Array([1, 2, 3]), { name: 'a.png', type: 'image/png' }) as unknown as File;
      await expect(store.addMedia(c.id, file, 'base-image')).rejects.toThrow(
        `Atlas cannot keep files for the element whose id is ${JSON.stringify(c.id)}: ${c.why}.`);
      // The re-key gives it a safe id and completes.
      const res = await startRekey(store, { worldId: WORLD_ID, ids: [c.id] });
      const newId = res.map.get(c.id)!;
      expect(elementIdFault(newId)).toBeNull();
      expect(await store.hasRekeyJournal()).toBe(false);
      const after = await names(dir);
      expect(after).toHaveLength(1);
      expect(after[0]).not.toBe('e0.json');
      expect(JSON.parse((await bodyOf(dir, after[0]))!).id).toBe(newId);
      expect(store.pinnedFiles()).toEqual([]);
      await store.close();
    });
  }

  for (const c of unsafe.refused.filter(r => r.id === '')) {
    it(`the empty id named ${JSON.stringify(c.name)}: left unreadable and untouched`, async () => {
      const bytes = json({ id: '', type: 'character', name: c.name });
      const dir = await memoryDirectoryWith([WORLD, { path: 'elements/character/e0.json', data: bytes }]);
      const store = await openStore(dir);
      expect(await store.listElements('character')).toEqual([]);
      expect(store.unreadableFiles()).toEqual(['character/e0.json']);
      expect(store.pinnedFiles()).toEqual([]);
      expect(await names(dir)).toEqual(['e0.json']);
      expect(await bodyOf(dir, 'e0.json')).toBe(new TextDecoder().decode(bytes));
      await store.close();
    });
  }

  for (const c of unsafe.written) {
    it(`${JSON.stringify(c.id)} named ${JSON.stringify(c.name)}: created as ${c.path}`, async () => {
      const dir = await memoryDirectoryWith([WORLD]);
      const store = new FsFolderStore({ disableHeartbeat: true });
      await store.open(dir);
      await store.createElement('character', { id: c.id, name: c.name });
      expect((await names(dir)).map(n => `elements/character/${n}`)).toEqual([c.path]);
      await store.close();
    });
  }

  it('a create, a verbatim create and a pull of a refused id throw the create sentence and write nothing', async () => {
    const dir = await memoryDirectoryWith([WORLD]);
    const store = new FsFolderStore({ disableHeartbeat: true });
    await store.open(dir);
    const sentence = `Atlas cannot make a file for the element whose id is "../x": it holds a path separator, / or \\.`;
    await expect(store.createElement('character', { id: '../x', name: 'Bob' })).rejects.toThrow(sentence);
    await expect(store.createElementVerbatim('character', { id: '../x', type: 'character', name: 'Bob', local_updated_at: '2026-11-30T18:00:00Z' })).rejects.toThrow(sentence);
    await expect(store.applyServerRecord('character', { id: '../x', type: 'character', name: 'Bob' }, '2026-11-30T18:00:00Z')).rejects.toThrow(sentence);
    expect(await names(dir)).toEqual([]);
    await store.close();
    // The in-memory store refuses the same way, so a test on it cannot pass what the disk refuses.
    const mock = new MockFolderStore();
    await mock.open(null);
    await expect(mock.createElement('character', { id: '../x', name: 'Bob' })).rejects.toThrow(sentence);
    await expect(mock.createElementVerbatim('character', { id: '../x', type: 'character', name: 'Bob', local_updated_at: '2026-11-30T18:00:00Z' })).rejects.toThrow(sentence);
  });
});

describe('a pinned element met by a rescan (rule 1)', () => {
  it('a file holding ../x that arrives while the world is open is shown, pinned, and saved in place', async () => {
    const dir = await memoryDirectoryWith([WORLD,
      { path: 'elements/character/kira--00000001.json', data: json({ id: '0192b000-0000-7000-8000-000000000001', type: 'character', name: 'Kira' }) }]);
    const store = await openStore(dir);
    const chars = await (await dir.getDirectoryHandle('elements')).getDirectoryHandle('character');
    const w = await (await chars.getFileHandle('x.json', { create: true })).createWritable();
    await w.write(JSON.stringify({ id: '../x', type: 'character', name: 'Bob' }));
    await w.close();
    const res = await store.rescanDisk();
    await store.updateElement('../x', { name: 'Robert' });
    expect(await names(dir)).toEqual(['kira--00000001.json', 'x.json']);
    expect(res.changes).toEqual([{ id: '../x', type: 'character', kind: 'created', pinned: true, filename: 'x.json' }]);
    expect(store.pinnedFiles()).toEqual([{ type: 'character', filename: 'x.json', id: '../x' }]);
    await store.close();
  });
});

describe('the notice (rule 6)', () => {
  beforeEach(() => {
    patchSlice('active', { ...(getState().active ?? {}), worldId: WORLD_ID } as never);
    dismissDiskNotice();
  });

  it('a part of its own, beside "cannot be read" and not counted in it', () => {
    noticePinnedAtOpen(WORLD_ID, [{ type: 'character', filename: 'x.json', id: '../x' }]);
    const n = getDiskNotice()!;
    expect(n.unreadable).toEqual([]);
    expect(n.pinned).toEqual([{ file: 'character/x.json', id: '../x' }]);
    expect(keptInOwnFileLabel(n.pinned.length)).toBe('1 kept in their own file');
    expect(keptInOwnFileTip(n.pinned)).toBe('character/x.json holds the id "../x", which cannot name a new file: Atlas saves it in this file and keeps that name.');
  });
});

describe('case-collide.cases.json on a folding directory, from neutral names (rules 3 and 5)', () => {
  const collide = JSON.parse(readFileSync(join(CASES, 'case-collide.cases.json'), 'utf8')) as {
    refused: Array<{ elements: Array<{ type: string; id: string; name: string }> }>;
    written: Array<{ elements: Array<{ type: string; id: string; name: string }>; paths: string[] }>;
  };
  const setup = (els: Array<{ type: string; id: string; name: string }>) =>
    foldingDirectoryWith([WORLD, ...els.map((e, i) => ({ path: `elements/${e.type}/e${i}.json`, data: json({ id: e.id, type: e.type, name: e.name }) }))]);
  const listing = async (dir: FileSystemDirectoryHandle, types: string[]) => {
    const out: Array<{ path: string; text: string }> = [];
    for (const t of [...new Set(types)]) for (const f of await listWithBodies(dir, ['elements', t])) out.push({ path: `elements/${t}/${f.name}`, text: f.text });
    return out.sort((a, b) => codePointCompare(a.path, b.path));
  };

  for (const c of collide.written) {
    it(`written: ${c.elements.map(e => JSON.stringify(e.id)).join(' and ')} end at the case's names`, async () => {
      const dir = await setup(c.elements);
      const before = await listing(dir, c.elements.map(e => e.type));
      expect(before).toHaveLength(c.elements.length);
      const store = await openStore(dir);
      const after = await listing(dir, c.elements.map(e => e.type));
      expect(after.map(f => f.path)).toEqual([...c.paths].sort(codePointCompare));
      expect(after.map(f => JSON.parse(f.text).id).sort(codePointCompare)).toEqual(c.elements.map(e => e.id).sort(codePointCompare));
      await store.close();
    });
  }

  for (const c of collide.refused) {
    it(`refused: ${c.elements.map(e => JSON.stringify(e.id)).join(' and ')} write over nothing`, async () => {
      const dir = await setup(c.elements);
      const store = await openStore(dir);
      const after = await listing(dir, c.elements.map(e => e.type));
      expect(after).toHaveLength(c.elements.length);
      expect(after.map(f => JSON.parse(f.text).id).sort(codePointCompare)).toEqual(c.elements.map(e => e.id).sort(codePointCompare));
      await store.close();
    });
  }
});

describe('the gate rounds\' cases (rules 3 and 4)', () => {
  it('TIDY-FOREIGN: a foreign file whose name folds (not lowercases) with a target is never written over', async () => {
    const dir = await foldingDirectoryWith([WORLD,
      { path: 'elements/character/bob--1234567ς.json', data: json({ id: 'zzzz', type: 'character', name: 'Q' }) },
      { path: 'elements/character/b.json', data: json({ id: 'b1234567σ', type: 'character', name: 'Bob' }) }]);
    const store = await openStore(dir);
    const files = await listWithBodies(dir, ['elements', 'character']);
    expect(files.map(f => f.name)).toEqual(['bob--b1234567σ.json', 'q--zzzz.json']);
    expect(files.map(f => JSON.parse(f.text).id)).toEqual(['b1234567σ', 'zzzz']);
    await store.close();
  });

  it('TIDY-SIGMA: the SDK\'s written sigma pair keeps its names, never a folded pair', async () => {
    const dir = await memoryDirectoryWith([WORLD,
      { path: 'elements/character/bob--1234567ς.json', data: json({ id: 'a1234567ς', type: 'character', name: 'Bob' }) },
      { path: 'elements/character/bob--b1234567σ.json', data: json({ id: 'b1234567σ', type: 'character', name: 'Bob' }) }]);
    const store = await openStore(dir);
    expect(await names(dir)).toEqual(['bob--1234567ς.json', 'bob--b1234567σ.json']);
    await store.close();
  });

  it('round 2: an edit of ab1 in ada-2.json, beside Ab1.json, saves into ada-2.json', async () => {
    const dir = await memoryDirectoryWith([WORLD,
      { path: 'elements/character/Ab1.json', data: json({ id: 'Ab1', type: 'character', name: '' }) },
      { path: 'elements/character/ada-2.json', data: json({ id: 'ab1', type: 'character', name: '' }) }]);
    const store = await openStore(dir);
    expect(await names(dir)).toEqual(['Ab1.json', 'ada-2.json']);
    await store.updateElement('ab1', { description: 'edited' });
    expect(await names(dir)).toEqual(['Ab1.json', 'ada-2.json']);
    expect(JSON.parse((await bodyOf(dir, 'ada-2.json'))!).description).toBe('edited');
    expect(JSON.parse((await bodyOf(dir, 'Ab1.json'))!).id).toBe('Ab1');
    await store.close();
  });

  it('round 2: a rename never lands on an unreadable file', async () => {
    const theirs = JSON.stringify({ type: 'character', name: 'Bob', description: 'Somebody else\'s work' });
    const dir = await memoryDirectoryWith([WORLD,
      { path: 'elements/character/bob--00000001.json', data: enc(theirs) },
      { path: 'elements/character/rob--00000001.json', data: json({ id: 'b-00000001', type: 'character', name: 'Rob' }) }]);
    const store = await openStore(dir);
    await store.updateElement('b-00000001', { name: 'Bob' });
    expect(await names(dir)).toEqual(['bob--00000001.json', 'bob--b-00000001.json']);
    expect(await bodyOf(dir, 'bob--00000001.json')).toBe(theirs);
    await store.close();
  });

  it('round 4: a pull of a record not yet here leaves a conflicted <uuid>.json as it is', async () => {
    const id = '0192b000-0000-7000-8000-00000000abcd';
    const conflicted = '<<<<<<< HEAD\n{"id":"' + id + '","name":"Bob","description":"mine"}\n=======\n{"id":"' + id + '","name":"Bob","description":"theirs"}\n>>>>>>> branch\n';
    const dir = await memoryDirectoryWith([WORLD, { path: `elements/character/${id}.json`, data: enc(conflicted) }]);
    const store = await openStore(dir);
    await store.applyServerRecord('character', { id, type: 'character', name: 'Bob', description: 'server' }, '2026-11-30T18:00:00Z');
    expect(await names(dir)).toEqual([`${id}.json`, 'bob--0000abcd.json'].sort(codePointCompare));
    expect(await bodyOf(dir, `${id}.json`)).toBe(conflicted);
    expect(JSON.parse((await bodyOf(dir, 'bob--0000abcd.json'))!).description).toBe('server');
    await store.close();
  });

  it('a create whose two forms are both held throws, naming the holder', async () => {
    const dir = await memoryDirectoryWith([WORLD,
      { path: 'elements/character/K1.json', data: enc('not json') },
      { path: 'elements/character/Ab1.json', data: json({ id: 'Ab1', type: 'character', name: '' }) }]);
    const store = await openStore(dir);
    await expect(store.createElement('character', { id: 'k1', name: '' })).rejects.toThrow('Atlas cannot give "k1" a file name of its own: "K1.json" holds it.');
    await expect(store.createElement('character', { id: 'ab1', name: '' })).rejects.toThrow('Atlas cannot give "ab1" a file name of its own: "Ab1" holds it.');
    expect(await names(dir)).toEqual(['Ab1.json', 'K1.json']);
    await store.close();
  });

  it('a file of 0 bytes holds no name: a create writes over it; a non-empty unreadable file it does not', async () => {
    const a = '0192b000-0000-7000-8000-00000000aaaa';
    const b = '0192b000-0000-7000-8000-00000000bbbb';
    const dir = await memoryDirectoryWith([WORLD,
      { path: 'elements/character/ann--0000aaaa.json', data: new Uint8Array(0) },
      { path: 'elements/character/ben--0000bbbb.json', data: enc('{"half":') }]);
    const store = await openStore(dir);
    await store.createElement('character', { id: a, name: 'Ann' });
    await store.createElement('character', { id: b, name: 'Ben' });
    expect(await names(dir)).toEqual(['ann--0000aaaa.json', `ben--${b}.json`, 'ben--0000bbbb.json'].sort(codePointCompare));
    expect(JSON.parse((await bodyOf(dir, 'ann--0000aaaa.json'))!).id).toBe(a);
    expect(await bodyOf(dir, 'ben--0000bbbb.json')).toBe('{"half":');
    expect(store.unreadableFiles()).toEqual(['character/ben--0000bbbb.json']);
    await store.close();
  });

  it('a file whose read threw at open holds its name, through a rescan whose stat throws again', async () => {
    const id = '0192b000-0000-7000-8000-00000000cccc';
    const dir = await memoryDirectoryWith([WORLD, { path: 'elements/character/bob--0000cccc.json', data: json({ id: 'someone-elses', type: 'character', name: 'Bob' }) }]);
    const chars = await (await dir.getDirectoryHandle('elements')).getDirectoryHandle('character');
    const held = (await chars.getFileHandle('bob--0000cccc.json')) as unknown as MemoryFileHandle & { getFile(): Promise<File> };
    held.getFile = async () => { throw Object.assign(new Error('held by another program'), { name: 'NotReadableError' }); };
    const store = await openStore(dir);
    expect(store.unreadableFiles()).toEqual(['character/bob--0000cccc.json']);
    await store.rescanDisk();
    expect(store.unreadableFiles()).toEqual(['character/bob--0000cccc.json']);
    await store.createElement('character', { id, name: 'Bob' });
    const listed: string[] = [];
    for await (const k of (chars as unknown as { keys(): AsyncIterable<string> }).keys()) listed.push(k);
    expect(listed.sort(codePointCompare)).toEqual([`bob--${id}.json`, 'bob--0000cccc.json'].sort(codePointCompare));
    const inner = (held as unknown as { file: { text(): Promise<string> } }).file;
    expect(JSON.parse(await inner.text()).id).toBe('someone-elses');
    expect(store.pinnedFiles()).toEqual([]);
    await store.close();
  });
});

describe('media by a refused id, on a directory that refuses names as the browser does (rule 2)', () => {
  it('list, copy and remove read the browser\'s refusal as no folder; a folder that exists is listed', async () => {
    const mid = '0192b000-0000-7000-8000-00000000dddd';
    const dir = await foldingDirectoryWith([WORLD,
      { path: 'elements/map/m.json', data: json({ id: '../x', type: 'map', name: 'Harbour' }) },
      { path: 'elements/map/c.json', data: json({ id: 'con', type: 'map', name: 'Cove' }) },
      { path: 'media/con/base-image/cove.png', data: new Uint8Array([1, 2, 3]) },
      { path: `media/con/base-image/${mid}.meta.json`, data: json({ id: mid, element_id: 'con', folder: 'base-image', filename: 'cove.png', mime: 'image/png', size_bytes: 3, added_at: '2026-11-30T18:00:00Z' }) }]);
    const store = await openStore(dir);
    expect(await store.listMedia('../x')).toEqual([]);
    expect(await store.copyMediaDir('../x', '0192b000-0000-7000-8000-00000000eeee')).toBe(0);
    await expect(store.removeMediaDir('../x')).resolves.toBeUndefined();
    expect((await store.listMedia('con')).map(m => m.id)).toEqual([mid]);
    await store.close();
  });
});
