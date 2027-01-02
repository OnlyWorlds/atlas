/** Whose a file in a world's folder is, told by where it lies; and a delete that takes the world's and leaves the person's. */
import { describe, expect, it } from 'vitest';
import { cameSince, clearLeftFolder, namedPictures, OWN_COUNT_STOP, ownEntries, ownEntryWords, ownFilesCount, removeOwn, removeWorldFiles, whoseEntry } from '../../src/store/own-files';
import { ALL_ELEMENT_TYPES } from '../../src/core/types';
import { FakeDirHandle } from '../fixtures/fake-fs';

const as = (d: FakeDirHandle) => d as unknown as FileSystemDirectoryHandle;
const M = '0192a000-aaaa-7bbb-8ccc-000000000001';
const noWait = async () => {};

/** Everything Atlas and other tools write into a world, and nothing else. */
function world(): FakeDirHandle {
  const d = new FakeDirHandle('harbour');
  d.put('world.json', '{}');
  d.put('.atlas/sync-state.json', '{}');
  d.put('.atlas/quarantine/x.json', '{}');
  for (const t of ALL_ELEMENT_TYPES) d.put(`elements/${t}/a--1.json`, '{}');
  d.put('spatial/map/m--2.json', '{}');
  d.put(`media/${M}/default/map.png`, 'PNG');
  d.put(`media/${M}/default/1.meta.json`, '{}');
  d.put('records/tangle/won.json', '{}');
  d.put('records/RECORDS.json', '{}');
  return d;
}

/** What people keep beside a world, and inside its folders. */
const THEIRS: Record<string, string> = {
  'notes.md': 'mine',
  'draft.tmp': 'mine',
  'world.json.bak': 'mine',
  'drafts/one.md': 'mine',
  'drafts/old/two.md': 'mine',
  '.git/HEAD': 'ref',
  '.obsidian/app.json': '{}',
  'elements/README.md': 'mine',
  'elements/character/portrait.png': 'PNG',
  'elements/ideas/later.json': '{}',
  'elements/character/old/ada.json': '{}',
  'media/holiday.jpg': 'JPG',
  'media/sketches/ada.png': 'PNG',
  'records/session-3.mp3': 'MP3',
  'other-world/world.json': '{}',
};

describe('whose a file is', () => {
  it('a world as Atlas writes it holds nothing of anybody else', async () => {
    expect(await ownEntries(as(world()))).toEqual([]);
  });

  it('names everything a person keeps there, a folder of theirs as one', async () => {
    const d = world();
    for (const [p, v] of Object.entries(THEIRS)) d.put(p, v);
    const own = await ownEntries(as(d));
    expect(own.map(e => e.path)).toEqual([
      '.git', '.obsidian', 'draft.tmp', 'drafts', 'elements/README.md', 'elements/character/old', 'elements/character/portrait.png',
      'elements/ideas', 'media/holiday.jpg', 'media/sketches', 'notes.md', 'other-world', 'records/session-3.mp3', 'world.json.bak',
    ]);
    expect(own.reduce((n, e) => n + e.files, 0)).toBe(Object.keys(THEIRS).length);
    expect(ownEntryWords(own.find(e => e.path === 'drafts')!)).toBe('drafts (2 files)');
  });

  it('what the system or a cut-off write leaves is no one\'s, and an empty folder is nothing to lose', async () => {
    const d = world();
    for (const p of ['Thumbs.db', '.DS_Store', 'desktop.ini', '._world.json', 'elements/.DS_Store', 'elements/character/._a--1.json', 'world.json.crswap', 'elements/character/a--1.json.crswap']) d.put(p, 'x');
    await d.getDirectoryHandle('empty', { create: true });
    expect(await ownEntries(as(d))).toEqual([]);
  });

  it('a tool\'s records are the world\'s whatever their form, once the list of records says there are any', async () => {
    const d = world();
    d.put('records/lab/ledger.bin', 'x');
    expect(await ownEntries(as(d))).toEqual([]);
    await (d.children.get('records') as FakeDirHandle).removeEntry('RECORDS.json');
    expect((await ownEntries(as(d))).map(e => e.path)).toEqual(['records/lab/ledger.bin']);
  });

  it('a name that only looks like the system\'s is the person\'s', async () => {
    const d = world();
    for (const p of ['._plan.md', '._drafts/novel.md', '__MACOSX/novel.md', 'Thumbs.db.d/x.md']) d.put(p, 'mine');
    expect((await ownEntries(as(d))).map(e => e.path)).toEqual(['._drafts', '._plan.md', 'Thumbs.db.d', '__MACOSX']);
  });

  it('an element\'s media is the world\'s where its id is no uuid, told by Atlas\'s own note beside each file', async () => {
    const d = world();
    d.put('media/ada/default/ada.png', 'PNG');
    d.put(`media/ada/default/${M}.meta.json`, '{"element_id":"ada"}');
    d.put(`media/sketches/old/${M}.meta.json`, '{"element_id":"ada"}'); // copied into a folder of the person's
    d.put(`media/scans/old/${M}.meta.json`, 'not json');
    d.put('media/holiday/2020/quay.jpg', 'JPG');
    expect((await ownEntries(as(d))).map(e => e.path)).toEqual(['media/holiday', 'media/scans', 'media/sketches']);
  });

  it('a file named like one of the world\'s folders is the person\'s', () => {
    for (const p of ['elements', 'media', 'records', '.atlas']) expect(whoseEntry(p, 'file')).toBe('own');
    expect(whoseEntry('world.json', 'directory')).toBe('own');
  });

  it('a large folder is counted only so far, and says so', async () => {
    const d = world();
    for (let i = 0; i < OWN_COUNT_STOP + 5; i++) d.put(`.git/objects/${i}`, 'x');
    d.put('zebra.md', 'x');
    const own = await ownEntries(as(d));
    expect(own).toEqual([{ path: '.git', files: OWN_COUNT_STOP, folder: true, more: true, inside: expect.any(Array) }, { path: 'zebra.md', files: 1, folder: false }]);
    expect(ownEntryWords(own[0])).toBe('.git (more than 1,000 files)');
    expect(ownFilesCount([own[1]])).toBe('1 file');
  });

  it('what came in since the list was read is told by path, one swapped for another too', () => {
    const a = { path: 'drafts', files: 2, folder: true, inside: ['one.md', 'two.md'] }; const b = { path: 'notes.md', files: 1, folder: false };
    expect(cameSince([a, b], [a, b])).toEqual([]);
    expect(cameSince([a, b], [a])).toEqual([]);
    expect(cameSince([a], [{ ...a, inside: ['one.md', 'nine.md'] }, b])).toEqual(['drafts/nine.md', 'notes.md']);
    expect(cameSince([b], [{ ...a, path: 'notes.md' }])).toEqual(['notes.md']);
  });
});

describe('removeWorldFiles', () => {
  it('takes every file of the world and not one of the person\'s', async () => {
    const d = world();
    for (const [p, v] of Object.entries(THEIRS)) d.put(p, v);
    await removeWorldFiles(as(d), noWait);
    expect(d.list()).toEqual(Object.keys(THEIRS).sort());
    for (const [p, v] of Object.entries(THEIRS)) expect(d.get(p)).toBe(v);
  });

  it('takes the sync record first and world.json last, and stops at the first that will not go', async () => {
    const d = world();
    d.put('notes.md', 'mine');
    const gone: string[] = [];
    const watch = (dir: FakeDirHandle, at: string): void => {
      const real = dir.removeEntry.bind(dir);
      dir.removeEntry = async (name, o) => { if (name === M && busy) throw Object.assign(new Error('busy'), { name: 'NoModificationAllowedError' }); gone.push(at); return real(name, o); };
      for (const [n, c] of dir.children) if (c.kind === 'directory' && n !== '.atlas') watch(c as FakeDirHandle, at === '.' ? n : at);
    };
    let busy = true;
    watch(d, '.');
    await expect(removeWorldFiles(as(d), noWait)).rejects.toThrow('busy');
    // The sync record (at the root), then every element; the media would not go, so the records and world.json stand.
    expect([...new Set(gone)]).toEqual(['.', 'elements', 'spatial']);
    expect(d.children.has('.atlas')).toBe(false);
    expect(d.get('world.json')).toBe('{}');
    busy = false; gone.length = 0;
    await removeWorldFiles(as(d), noWait);
    expect([...new Set(gone)]).toEqual(['media', 'records', '.']);
    expect(d.list()).toEqual(['notes.md']);
  });

  it('the list of records goes after the records it speaks for', async () => {
    const d = world();
    d.put('records/lab/ledger.bin', 'x');
    const records = d.children.get('records') as FakeDirHandle;
    const gone: string[] = [];
    const real = records.removeEntry.bind(records);
    records.removeEntry = async (name, o) => { gone.push(name); return real(name, o); };
    await removeWorldFiles(as(d), noWait);
    expect(gone[gone.length - 1]).toBe('RECORDS.json');
    expect(gone).toHaveLength(3);
  });

  it('of many files at a time, all have answered before the one that would not go is thrown', async () => {
    const d = world();
    for (let i = 0; i < 40; i++) d.put(`elements/pin/p--${i}.json`, '{}');
    const pins = (d.children.get('elements') as FakeDirHandle).children.get('pin') as FakeDirHandle;
    const real = pins.removeEntry.bind(pins);
    let running = 0;
    pins.removeEntry = async (name, o) => {
      if (name === 'p--1.json') throw Object.assign(new Error('no'), { name: 'NotAllowedError' });
      running++;
      await new Promise(r => setTimeout(r, 5));
      await real(name, o);
      running--;
    };
    await expect(removeWorldFiles(as(d), noWait)).rejects.toThrow('no');
    expect(running).toBe(0);
  });

  it('a file somebody else took away meanwhile is gone, not a failure', async () => {
    const d = world();
    const real = d.removeEntry.bind(d);
    d.removeEntry = async (name, o) => { await real(name, o); if (name === '.atlas' || name === 'world.json') throw Object.assign(new Error('gone'), { name: 'NotFoundError' }); };
    await removeWorldFiles(as(d), noWait);
    expect(d.list()).toEqual([]);
  });

  it('tries again while another program holds a file', async () => {
    const d = world();
    const real = d.removeEntry.bind(d);
    let busy = 2;
    d.removeEntry = async (name, o) => { if (name === 'world.json' && busy-- > 0) throw Object.assign(new Error('busy'), { name: 'NoModificationAllowedError' }); return real(name, o); };
    await removeWorldFiles(as(d), noWait);
    expect(d.list()).toEqual([]);
  });
});

describe('a picture in media/ that an element or the world names', () => {
  const MARA = '{"id":"m","type":"character","name":"Mara","image_url":"media/mara%20old.png"}';
  function shore(): FakeDirHandle {
    const d = world();
    d.put('world.json', '{"image_url":"media/shore/at-dusk.png"}');
    d.put('elements/character/mara--1.json', MARA);
    d.put('elements/character/torn--1.json', '<<<<<<< {"image_url":"media/torn.png"}');
    for (const p of ['media/mara old.png', 'media/shore/at-dusk.png', 'media/shore/at-dawn.png', 'media/torn.png', 'media/holiday.jpg', 'media/quay/boat.png']) d.put(p, 'PNG');
    return d;
  }

  it('is the world\'s for a delete; the others stay the person\'s, and so does one a file that can\'t be read may name', async () => {
    const d = shore();
    const named = await namedPictures(as(d));
    expect([...named].sort()).toEqual(['media/mara old.png', 'media/shore/at-dusk.png']);
    expect((await ownEntries(as(d), '', named)).map(e => e.path)).toEqual(['media/holiday.jpg', 'media/quay', 'media/shore/at-dawn.png', 'media/torn.png']);
    // Without a delete in hand nothing is read, and a file the world names is named like any other.
    expect((await ownEntries(as(d))).map(e => e.path)).toEqual(['media/holiday.jpg', 'media/mara old.png', 'media/quay', 'media/shore', 'media/torn.png']);
  });

  it('goes with the world, and nothing of the person\'s with it', async () => {
    const d = shore();
    await removeWorldFiles(as(d), noWait, '', await namedPictures(as(d)));
    expect(d.list().sort()).toEqual(['media/holiday.jpg', 'media/quay/boat.png', 'media/shore/at-dawn.png', 'media/torn.png']);
  });

  it('no element is read where media/ holds nothing but the world\'s', async () => {
    const d = world();
    const characters = (d.children.get('elements') as FakeDirHandle);
    characters.entries = () => { throw new Error('read'); };
    expect([...await namedPictures(as(d))]).toEqual([]);
  });
});

/** A browser that leaves some names out of a listing, as Chromium does; the disk holds them all the same. */
function hides(d: FakeDirHandle, hidden: RegExp): void {
  const real = d.entries.bind(d);
  d.entries = async function* () { for await (const e of real()) if (!hidden.test(e[0])) yield e; };
  for (const c of d.children.values()) if (c.kind === 'directory') hides(c as FakeDirHandle, hidden);
}

describe('the folder, once the world is out', () => {
  async function run(d: FakeDirHandle, take = false): Promise<{ home: FakeDirHandle; gone: boolean }> {
    const home = new FakeDirHandle('home');
    home.children.set('harbour', d);
    const own = await ownEntries(as(d));
    await removeWorldFiles(as(d), noWait);
    if (take) await removeOwn(as(d), own, noWait);
    return { home, gone: await clearLeftFolder(as(home), 'harbour', as(d), noWait) };
  }

  it('goes, with the system\'s files and the person\'s empty folders', async () => {
    const d = world();
    d.put('Thumbs.db', 'x'); d.put('elements/character/.DS_Store', 'x'); d.put('drafts/.DS_Store', 'x');
    await (await d.getDirectoryHandle('empty', { create: true })).getDirectoryHandle('deeper', { create: true });
    const { home, gone } = await run(d);
    expect(gone).toBe(true);
    expect([...home.children.keys()]).toEqual([]);
  });

  it('a file the browser does not show is never taken: the disk refuses the folder it lies in', async () => {
    const d = world();
    for (const p of ['research.url', 'refs/one.url', 'elements/character/ada.url', 'media/sketch.lnk']) d.put(p, 'mine');
    hides(d, /\.(url|lnk)$/);
    for (const take of [false, true]) {
      const { gone } = await run(d, take);
      expect(gone).toBe(false);
      expect(d.list()).toEqual(['elements/character/ada.url', 'media/sketch.lnk', 'refs/one.url', 'research.url']);
    }
  });

  it('beside a file that stays, the emptied folders of the world go and nothing of the person\'s moves', async () => {
    const d = world();
    d.put('notes.md', 'mine'); d.put('elements/character/portrait.png', 'PNG');
    await d.getDirectoryHandle('empty', { create: true });
    expect((await run(d)).gone).toBe(false);
    expect(d.list()).toEqual(['elements/character/portrait.png', 'notes.md']);
    expect([...d.children.keys()].sort()).toEqual(['elements', 'empty', 'notes.md']);
    expect([...(d.children.get('elements') as FakeDirHandle).children.keys()]).toEqual(['character']);
  });

  it('what the person said goes too goes by name; one that came in after stays', async () => {
    const d = world();
    d.put('notes.md', 'mine'); d.put('drafts/a.md', 'mine');
    const own = await ownEntries(as(d));
    await removeWorldFiles(as(d), noWait);
    d.put('late.md', 'mine'); d.put('drafts/late.md', 'mine'); d.put('drafts/source.url', 'mine');
    hides(d, /\.url$/);
    await removeOwn(as(d), own, noWait);
    expect(d.list()).toEqual(['drafts/late.md', 'drafts/source.url', 'late.md']);
  });

  it('macOS\'s own beside a file goes with the file, the world\'s and the person\'s', async () => {
    const d = world();
    d.put('._world.json', 'x'); d.put('elements/character/._a--1.json', 'x'); d.put('notes.md', 'mine'); d.put('._notes.md', 'x');
    expect((await run(d, true)).gone).toBe(true);
  });

  it('one of the person\'s files that will not go stays, and the others go', async () => {
    const d = world();
    d.put('a.md', 'mine'); d.put('b.md', 'mine');
    const real = d.removeEntry.bind(d);
    d.removeEntry = async (name, o) => { if (name === 'a.md') throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); return real(name, o); };
    expect((await run(d, true)).gone).toBe(false);
    expect(d.list()).toEqual(['a.md']);
  });
});
