/** Permanently delete a world in the home folder: what the dialog names, what goes, what stays, and a world that would not go. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDirHandle } from '../fixtures/fake-fs';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { getState, patchSlice } from '../../src/core/state';
import { DeleteFolderWorldModal } from '../../src/ui/delete-folder-world-modal';
import type { ToastManager } from '../../src/ui/toast-manager';

const handles = new Map<string, unknown>();
const reopened: string[] = [];
vi.mock('../../src/store/handle-vault', async (orig) => ({
  ...(await orig<typeof import('../../src/store/handle-vault')>()),
  loadHandle: async (k: string) => handles.get(k) ?? null,
  ensureWritable: async () => true,
  deleteHandle: async (k: string) => { handles.delete(k); },
}));
vi.mock('../../src/registry/registry-copy', async (orig) => ({
  ...(await orig<typeof import('../../src/registry/registry-copy')>()),
  registryCopyLanded: async () => {},
}));
vi.mock('../../src/sidebar/worlds-sidebar', () => ({ activateWorld: async (id: string) => { reopened.push(id); return true; } }));

const world: WorldRegistryEntry = {
  id: 'w-1', name: 'Harbour', state: 'local-only', created_at: '2026-01-01T00:00:00.000Z',
  folder: { handle_key: 'world-w-1', folder_name: 'harbour' },
} as WorldRegistryEntry;
let home: FakeDirHandle;
let dir: FakeDirHandle;
let said: string[];
const toasts = { info: (m: string) => said.push(m), success: (m: string) => said.push(m), error: (m: string) => said.push(m), warning() {}, show() {} } as unknown as ToastManager;
const q = <T extends HTMLElement>(s: string) => document.querySelector<T>(`[data-modal="delete-folder-world"] ${s}`);
const text = (s: string) => q(s)?.textContent ?? null;

beforeEach(async () => {
  said = []; reopened.length = 0; handles.clear();
  home = new FakeDirHandle('home');
  dir = await home.getDirectoryHandle('harbour', { create: true });
  dir.put('world.json', '{}');
  dir.put('.atlas/sync-state.json', '{}');
  dir.put('elements/character/ada--1.json', '{}');
  handles.set('root', home); handles.set('world-w-1', dir);
  const reg = { ...defaultRegistry(), worlds: [world], atlas_root: { handle_key: 'root', folder_name: 'home', set_at: '' } } as never;
  patchSlice('registry', reg);
  patchSlice('active', { worldId: 'w-1', meta: { id: 'w-1', name: 'Harbour' }, opened: true } as never);
});
afterEach(() => { document.body.innerHTML = ''; patchSlice('active', null); patchSlice('registry', defaultRegistry()); });

async function open(): Promise<void> {
  new DeleteFolderWorldModal(world, toasts).open();
  await vi.waitFor(() => expect(q<HTMLButtonElement>('[data-action="delete"]')!.disabled).toBe(false));
}
const press = () => q<HTMLButtonElement>('[data-action="delete"]')!.click();
const gone = () => vi.waitFor(() => expect(getState().registry.worlds).toEqual([]));

describe('a world with nothing of the person\'s in its folder', () => {
  it('goes with its folder, and the dialog says so', async () => {
    await open();
    expect(text('[data-role="own-line"]')).toBe('Its folder goes too: nothing else is in it.');
    expect(q('input[name="take-own"]')).toBeNull();
    press();
    await gone();
    expect([...home.children.keys()]).toEqual([]);
    await vi.waitFor(() => expect(said).toEqual(['Deleted Harbour permanently']));
  });

  it('a file that comes in while the dialog stands is kept, not swept along', async () => {
    await open();
    dir.put('late.md', 'mine');
    press();
    await gone();
    expect(dir.list()).toEqual(['late.md']);
    await vi.waitFor(() => expect(said).toEqual(['Deleted Harbour. 1 file of your own stays in the folder "harbour".']));
  });
});

describe('a world whose folder holds the person\'s own files', () => {
  beforeEach(() => { dir.put('notes.md', 'mine'); dir.put('drafts/a.md', 'mine'); dir.put('drafts/b.md', 'mine'); });

  it('names them before the press, and they stay', async () => {
    await open();
    expect(text('[data-role="own-line"]')).toBe('3 files in its folder are your own, not part of the world. They stay where they are:');
    expect([...document.querySelectorAll('[data-role="own-list"] li')].map(l => l.textContent)).toEqual(['drafts (2 files)', 'notes.md']);
    press();
    await gone();
    expect(dir.list()).toEqual(['drafts/a.md', 'drafts/b.md', 'notes.md']);
    await vi.waitFor(() => expect(said).toEqual(['Deleted Harbour. 3 files of your own stay in the folder "harbour".']));
  });

  it('go too when the person ticks it, and the words follow the tick', async () => {
    await open();
    q<HTMLInputElement>('input[name="take-own"]')!.click();
    expect(text('[data-role="own-line"]')).toContain('They are deleted too:');
    expect(text('[data-action="delete"]')).toBe('Delete everything');
    press();
    await gone();
    expect([...home.children.keys()]).toEqual([]);
  });

  it('ticked, but a file came in since: nothing goes, and the list is read again', async () => {
    await open();
    q<HTMLInputElement>('input[name="take-own"]')!.click();
    dir.put('new.md', 'mine');
    press();
    await vi.waitFor(() => expect(text('[data-role="error"]')).toContain('new.md'));
    expect(dir.get('world.json')).toBe('{}');
    expect(getState().registry.worlds).toHaveLength(1);
    expect(getState().active).not.toBeNull();
    expect(q<HTMLInputElement>('input[name="take-own"]')!.checked).toBe(false);
    expect(text('[data-role="own-line"]')).toContain('4 files');
  });

  it('a name from the drive is drawn as text', async () => {
    dir.put('<img src=x onerror=alert(1)>.md', 'mine');
    await open();
    expect(q('[data-role="own-list"] img')).toBeNull();
    expect(text('[data-role="own-list"]')).toContain('<img src=x');
  });

  it('many are counted after the first six', async () => {
    for (let i = 0; i < 9; i++) dir.put(`page-${i}.md`, 'mine');
    await open();
    const lines = [...document.querySelectorAll('[data-role="own-list"] li')].map(l => l.textContent);
    expect(lines).toHaveLength(7);
    expect(lines[6]).toBe('and 5 files more');
  });
});

describe('a delete that does not happen', () => {
  it('leaves the world in the list and opens it again', async () => {
    await open();
    const real = dir.removeEntry.bind(dir);
    dir.removeEntry = async (name, o) => { if (name === 'elements') throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); return real(name, o); };
    press();
    await vi.waitFor(() => expect(text('[data-role="error"]')).toContain('it stays in your list'));
    expect(dir.get('world.json')).toBe('{}');
    expect(getState().registry.worlds).toHaveLength(1);
    expect(reopened).toEqual(['w-1']);
    expect(said).toEqual([]);
  });

  it('a home folder that no longer answers is no delete, though the world\'s folder reads as gone', async () => {
    await open();
    const lost = async () => { throw Object.assign(new Error('gone'), { name: 'NotFoundError' }); };
    home.getDirectoryHandle = lost as never;
    home.keys = async function* () { await lost(); } as never;
    press();
    await vi.waitFor(() => expect(text('[data-role="error"]')).toBeTruthy());
    expect(getState().registry.worlds).toHaveLength(1);
  });

  it('a folder Atlas may not delete says why, and the button stays shut', async () => {
    handles.set('world-w-1', new FakeDirHandle('elsewhere'));
    new DeleteFolderWorldModal(world, toasts).open();
    await vi.waitFor(() => expect(text('[data-role="error"]')).toContain('not inside your OnlyWorlds folder'));
    expect(q<HTMLButtonElement>('[data-action="delete"]')!.disabled).toBe(true);
  });
});
