/** Whose a file in a world's folder is, told by where it lies; and a delete that takes the world's and leaves the person's. */
import { describe, expect, it } from 'vitest';
import { cameSince, OWN_COUNT_STOP, ownEntries, ownEntryWords, ownFilesCount, removeWorldFiles, whoseEntry } from '../../src/store/own-files';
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
    for (const p of ['Thumbs.db', '.DS_Store', 'desktop.ini', '__MACOSX/x', 'elements/.DS_Store', 'world.json.crswap', 'elements/character/a--1.json.crswap']) d.put(p, 'x');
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

  it('a file named like one of the world\'s folders is the person\'s', () => {
    for (const p of ['elements', 'media', 'records', '.atlas']) expect(whoseEntry(p, 'file')).toBe('own');
    expect(whoseEntry('world.json', 'directory')).toBe('own');
  });

  it('a large folder is counted only so far, and says so', async () => {
    const d = world();
    for (let i = 0; i < OWN_COUNT_STOP + 5; i++) d.put(`.git/objects/${i}`, 'x');
    d.put('zebra.md', 'x');
    const own = await ownEntries(as(d));
    expect(own).toEqual([{ path: '.git', files: OWN_COUNT_STOP, folder: true, more: true }, { path: 'zebra.md', files: 1, folder: false }]);
    expect(ownEntryWords(own[0])).toBe('.git (more than 1,000 files)');
    expect(ownFilesCount([own[1]])).toBe('1 file');
  });

  it('what came in since the list was read is told apart from what was on it', () => {
    const a = { path: 'drafts', files: 2, folder: true }; const b = { path: 'notes.md', files: 1, folder: false };
    expect(cameSince([a, b], [a, b])).toEqual([]);
    expect(cameSince([a, b], [a])).toEqual([]);
    expect(cameSince([a], [{ ...a, files: 3 }, b])).toEqual([{ ...a, files: 3 }, b]);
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
    const real = d.removeEntry.bind(d);
    d.removeEntry = async (name, o) => { if (name === 'media') throw Object.assign(new Error('busy'), { name: 'NoModificationAllowedError' }); gone.push(name); return real(name, o); };
    await expect(removeWorldFiles(as(d), noWait)).rejects.toThrow('busy');
    expect(gone).toEqual(['.atlas', 'elements', 'spatial']);
    expect(d.get('world.json')).toBe('{}');
    d.removeEntry = async (name, o) => { gone.push(name); return real(name, o); };
    await removeWorldFiles(as(d), noWait);
    expect(gone[gone.length - 1]).toBe('world.json');
    expect(d.list()).toEqual(['notes.md']);
  });

  it('tries again while another program holds a file', async () => {
    const d = world();
    const real = d.removeEntry.bind(d);
    let busy = 2;
    d.removeEntry = async (name, o) => { if (name === 'elements' && busy-- > 0) throw Object.assign(new Error('busy'), { name: 'NoModificationAllowedError' }); return real(name, o); };
    await removeWorldFiles(as(d), noWait);
    expect(d.list()).toEqual([]);
  });
});
