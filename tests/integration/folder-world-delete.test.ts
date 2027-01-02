/** Permanently delete a world in the home folder: what the dialog names, what goes, what stays, and a world that would not go. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDirHandle } from '../fixtures/fake-fs';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { getState, patchSlice } from '../../src/core/state';
import { DeleteFolderWorldModal } from '../../src/ui/delete-folder-world-modal';
import type { ToastManager } from '../../src/ui/toast-manager';
import { onLeaveWorld } from '../../src/core/leave-flush';
import { awaitEviction, evictParkedStore, getActiveStore, setActiveStore } from '../../src/core/active-store';
import { detachSyncEngine, getCurrentSyncWorldId } from '../../src/sync/sync-attach';

const handles = new Map<string, unknown>();
const reopened: string[] = [];
let silent = false;
vi.mock('../../src/store/handle-vault', async (orig) => ({
  ...(await orig<typeof import('../../src/store/handle-vault')>()),
  loadHandle: async (k: string) => handles.get(k) ?? null,
  ensureWritable: async () => true,
  deleteHandle: async (k: string) => { handles.delete(k); },
}));
vi.mock('../../src/core/active-store', async (orig) => ({
  ...(await orig<typeof import('../../src/core/active-store')>()),
  evictParkedStore: vi.fn(), awaitEviction: vi.fn(async () => {}),
}));
vi.mock('../../src/sync/sync-attach', async (orig) => ({
  ...(await orig<typeof import('../../src/sync/sync-attach')>()),
  detachSyncEngine: vi.fn(), getCurrentSyncWorldId: vi.fn(() => null),
}));
vi.mock('../../src/registry/registry-copy', async (orig) => ({
  ...(await orig<typeof import('../../src/registry/registry-copy')>()),
  registryCopyLanded: async () => {},
}));
vi.mock('../../src/sidebar/worlds-sidebar', () => ({ activateWorld: async (id: string) => { reopened.push(id); if (silent) await new Promise(() => {}); return true; } }));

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
  said = []; silent = false; reopened.length = 0; handles.clear();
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
let unleave: (() => void) | null = null;
afterEach(() => { unleave?.(); unleave = null; vi.mocked(getCurrentSyncWorldId).mockReturnValue(null); document.body.innerHTML = ''; patchSlice('active', null); patchSlice('registry', defaultRegistry()); });

async function open(): Promise<void> {
  new DeleteFolderWorldModal(world, toasts).open();
  await vi.waitFor(() => expect(q<HTMLButtonElement>('[data-action="delete"]')!.disabled).toBe(false));
}
const press = () => q<HTMLButtonElement>('[data-action="delete"]')!.click();
const gone = () => vi.waitFor(() => expect(getState().registry.worlds).toEqual([]), { timeout: 4000 });

describe('a world with nothing of the person\'s in its folder', () => {
  it('goes with its folder, and the dialog says so', async () => {
    await open();
    expect(text('[data-role="own-line"]')).toBe('Its folder goes too: Atlas sees nothing of your own in it.');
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

describe('a picture the world names in its media folder', () => {
  it('is counted as the world\'s and goes with it; the one beside it stays', async () => {
    dir.put('elements/character/ada--1.json', '{"id":"ada","type":"character","name":"Ada","image_url":"media/ada.png"}');
    dir.put('media/ada.png', 'PNG');
    dir.put('media/holiday.jpg', 'JPG');
    await open();
    expect([...document.querySelectorAll('[data-role="own-list"] li')].map(l => l.textContent)).toEqual(['media/holiday.jpg']);
    press();
    await gone();
    expect(dir.list()).toEqual(['media/holiday.jpg']);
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

  it('many are named, and past forty the rest are counted', async () => {
    for (let i = 0; i < 60; i++) dir.put(`page-${String(i).padStart(2, '0')}.md`, 'mine');
    await open();
    const lines = [...document.querySelectorAll('[data-role="own-list"] li')].map(l => l.textContent);
    expect(lines).toHaveLength(41);
    expect(lines[40]).toBe('and 22 files more');
  });

  it('ticked: one file swapped for another in a named folder is noticed', async () => {
    await open();
    q<HTMLInputElement>('input[name="take-own"]')!.click();
    await (dir.children.get('drafts') as FakeDirHandle).removeEntry('b.md');
    dir.put('drafts/chapter-9.md', 'mine');
    press();
    await vi.waitFor(() => expect(text('[data-role="error"]')).toContain('drafts/chapter-9.md. Nothing was deleted.'));
    expect(dir.get('elements/character/ada--1.json')).toBe('{}');
  });

  it('ticked: a file that comes in while the world is being taken stays, and is told', async () => {
    await open();
    q<HTMLInputElement>('input[name="take-own"]')!.click();
    const real = dir.removeEntry.bind(dir);
    dir.removeEntry = async (name, o) => { if (name === 'world.json') dir.put('late.md', 'mine'); return real(name, o); };
    press();
    await gone();
    expect(dir.list()).toEqual(['late.md']);
    await vi.waitFor(() => expect(said[0]).toContain('1 file of your own is still in the folder "harbour"'));
  });
});

describe('once world.json is gone the world is deleted', () => {
  it('a folder that cannot be read again is told, not called a failure', async () => {
    dir.put('notes.md', 'mine');
    await open();
    const real = dir.removeEntry.bind(dir);
    dir.removeEntry = async (name, o) => {
      await real(name, o);
      if (name === 'world.json') dir.entries = async function* () { throw Object.assign(new Error('off'), { name: 'NotReadableError' }); } as never;
    };
    press();
    await gone();
    expect(reopened).toEqual([]);
    await vi.waitFor(() => expect(said[0]).toContain('something may still be in it'));
  });

  it('an element file a late write put back is taken by the second pass', async () => {
    dir.put('notes.md', 'mine');
    await open();
    const real = dir.removeEntry.bind(dir);
    dir.removeEntry = async (name, o) => { await real(name, o); if (name === 'world.json') dir.put('elements/character/ada--1.json', '{}'); };
    press();
    await gone();
    await vi.waitFor(() => expect(dir.list()).toEqual(['notes.md']));
  });

  it('a folder that holds something the browser does not show is said to be still there', async () => {
    dir.put('research.url', 'mine');
    const real = dir.entries.bind(dir);
    dir.entries = async function* () { for await (const e of real()) if (!e[0].endsWith('.url')) yield e; };
    await open();
    press();
    await gone();
    expect(dir.list()).toEqual(['research.url']);
    await vi.waitFor(() => expect(said[0]).toContain('something is in it that Atlas cannot see'));
  });
});

describe('everything that could write the world back ends before its files go', () => {
  it('the rooms save, the sync engine lets go, the store closes and the parked one is gone, in that order', async () => {
    const order: string[] = [];
    unleave = onLeaveWorld(async () => { order.push('flush'); });
    vi.mocked(getCurrentSyncWorldId).mockReturnValue('w-1');
    vi.mocked(detachSyncEngine).mockImplementation(() => { order.push('detach'); });
    setActiveStore({ close: async () => { order.push('close'); } } as never);
    vi.mocked(evictParkedStore).mockImplementation(() => { order.push('evict'); });
    vi.mocked(awaitEviction).mockImplementation(async () => { order.push('evicted'); });
    const real = dir.removeEntry.bind(dir);
    dir.removeEntry = async (name, o) => { if (order[order.length - 1] !== 'remove') order.push('remove'); return real(name, o); };
    await open();
    press();
    await gone();
    expect(order).toEqual(['flush', 'detach', 'close', 'evict', 'evicted', 'remove']);
    expect(getActiveStore()).toBeNull();
    expect(getState().active).toBeNull();
  });

  it('a refusal comes before any of it', async () => {
    let closed = false;
    setActiveStore({ close: async () => { closed = true; } } as never);
    await open();
    handles.set('world-w-1', new FakeDirHandle('elsewhere'));
    press();
    await vi.waitFor(() => expect(text('[data-role="error"]')).toContain('not inside your OnlyWorlds folder'));
    expect(closed).toBe(false);
    expect(reopened).toEqual([]);
    setActiveStore(null);
  });

  it('the dialog cannot be put away while the delete runs, and the focus stays in it', async () => {
    await open();
    let go = (): void => {};
    const real = dir.removeEntry.bind(dir);
    dir.removeEntry = async (name, o) => { await new Promise<void>(r => { go = r; }); return real(name, o); };
    q<HTMLButtonElement>('[data-action="delete"]')!.focus();
    press();
    await vi.waitFor(() => expect(text('[data-action="delete"]')).toBe('Deleting…'));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(q('[data-action="delete"]')).not.toBeNull();
    expect(document.activeElement?.closest('.atlas-modal-overlay')).not.toBeNull();
    const done = vi.waitFor(() => { go(); expect(getState().registry.worlds).toEqual([]); }, { timeout: 4000 });
    await done;
  });
});

describe('a delete that does not happen', () => {
  it('leaves the world in the list and opens it again', async () => {
    await open();
    const type = (dir.children.get('elements') as FakeDirHandle).children.get('character') as FakeDirHandle;
    const real = type.removeEntry.bind(type);
    let shut = true;
    type.removeEntry = async (name, o) => { if (shut) throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); return real(name, o); };
    press();
    await vi.waitFor(() => expect(text('[data-role="error"]')).toContain('it stays in your list'));
    expect(dir.get('world.json')).toBe('{}');
    expect(getState().registry.worlds).toHaveLength(1);
    expect(reopened).toEqual(['w-1']);
    expect(said).toEqual([]);
    // The second press ends it.
    dir.put('notes.md', 'mine');
    shut = false;
    press();
    await gone();
    expect(dir.list()).toEqual(['notes.md']);
  });

  it('after a half-done one, what is said counts from the first press, and the focus is back on Delete', async () => {
    dir.put('notes.md', 'mine');
    await open();
    q<HTMLInputElement>('input[name="take-own"]')!.click();
    const type = (dir.children.get('elements') as FakeDirHandle).children.get('character') as FakeDirHandle;
    type.removeEntry = async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); };
    const button = q<HTMLButtonElement>('[data-action="delete"]')!;
    button.focus();
    press();
    await vi.waitFor(() => expect(text('[data-role="error"]')).toContain('it stays in your list'));
    expect(document.activeElement).toBe(button);
    dir.put('b.md', 'mine');
    press();
    await vi.waitFor(() => expect(text('[data-role="error"]')).toContain('b.md. Nothing more was deleted.'));
  });

  it('a world that never opens again does not keep the dialog shut', async () => {
    silent = true;
    await open();
    const type = (dir.children.get('elements') as FakeDirHandle).children.get('character') as FakeDirHandle;
    type.removeEntry = async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }); };
    press();
    await vi.waitFor(() => expect(text('[data-role="error"]')).toContain('it stays in your list'), { timeout: 6000 });
    expect(q<HTMLButtonElement>('[data-action="cancel"]')!.hidden).toBe(false);
  }, 10_000);

  it('a folder the drive lets go of a moment later still goes', async () => {
    await open();
    const real = home.removeEntry.bind(home);
    let refusals = 1;
    home.removeEntry = async (name, o) => { if (refusals-- > 0) throw Object.assign(new Error('still there'), { name: 'InvalidModificationError' }); return real(name, o); };
    press();
    await gone();
    expect([...home.children.keys()]).toEqual([]);
    await vi.waitFor(() => expect(said).toEqual(['Deleted Harbour permanently']));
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
