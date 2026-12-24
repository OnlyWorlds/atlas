/**
 * On the web a deleted folder and an unplugged disk answer alike: `NotFoundError`. So no folder world is
 * taken off the list by itself; the person may, and that deletes no file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeDirHandle } from '../fixtures/fake-fs';

const vault = new Map<string, FakeDirHandle>();
vi.mock('../../src/store/handle-vault', async importActual => ({
  ...(await importActual<typeof import('../../src/store/handle-vault')>()),
  loadHandle: async (key: string) => vault.get(key),
  storeHandle: async (key: string, handle: FakeDirHandle) => { vault.set(key, handle); },
  deleteHandle: async (key: string) => { vault.delete(key); },
}));

import { activateWorld } from '../../src/sidebar/worlds-sidebar';
import { clearParkedStores, setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import { saveRegistry } from '../../src/registry/registry';
import { ToastManager } from '../../src/ui/toast-manager';

const ID = '0190aaaa-0000-7000-8000-000000000002';
const KEY = `world-${ID}`;
const LINE = 'Atlas cannot find the folder of "Marshland". It may have been moved or renamed, or be on a drive that is not connected. If it moved, open it from where it is now.';
let toasts: ToastManager;
let folder: FakeDirHandle;
const said = (): string[] => [...document.querySelectorAll('.ow-toast-message')].map(e => e.textContent ?? '');
const actions = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.ow-toast-action')];
const button = (label: string): HTMLElement => actions().find(b => b.textContent === label)!;

/** The folder, or the disk under it, is not there: every step answers so. */
function away(name: string): FakeDirHandle {
  const no = async (): Promise<never> => { throw Object.assign(new Error('A requested file or directory could not be found'), { name: 'NotFoundError' }); };
  return Object.assign(new FakeDirHandle(name), {
    getDirectoryHandle: no, getFileHandle: no, removeEntry: no,
    values: () => ({ next: no, [Symbol.asyncIterator]() { return this; } }),
  }) as never;
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '<div id="toast-container"></div>';
  toasts = new ToastManager();
  toasts.init();
  setActiveStore(null);
  clearParkedStores();
  patchSlice('active', null);
  patchSlice('data', { elements: [] });
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: ID, name: 'Marshland', state: 'local-only', folder: { handle_key: KEY, folder_name: 'Marshland' } }] } as never);
  saveRegistry(getState().registry);
  folder = new FakeDirHandle('Marshland');
  folder.put('world.json', JSON.stringify({ id: ID, name: 'Marshland' }));
  vault.clear();
  vault.set(KEY, away('Marshland'));
  window.location.hash = '#/';
});
afterEach(() => { vi.restoreAllMocks(); });

describe('a folder world the browser cannot find', () => {
  it('pressed, it stays on the list with its folder, and opens once its disk is back', async () => {
    expect(await activateWorld(ID, toasts)).toBe(false);
    expect(getState().registry.worlds).toHaveLength(1);
    expect(vault.has(KEY)).toBe(true);
    expect(said()).toEqual([LINE]);
    expect(actions().map(b => [b.textContent, b.classList.contains('ow-toast-action-quiet')])).toEqual([['Try again', false], ['Take it off the list', true]]);
    vault.set(KEY, folder);
    button('Try again').click();
    await vi.waitFor(() => { expect(getState().active?.worldId).toBe(ID); });
    expect(said()).toEqual([]);
  });

  it('opened silently at the start, nothing goes', async () => {
    window.location.hash = `#/w/${ID}`;
    expect(await activateWorld(ID, toasts, { silent: true, preserveSelection: true, permissionMode: 'query', sayLockHeld: true })).toBe(false);
    expect(getState().registry.worlds).toHaveLength(1);
    expect(vault.has(KEY)).toBe(true);
    expect(said()).toEqual([LINE]);
  });

  it('goes by the person\'s own press, asked once', async () => {
    await activateWorld(ID, toasts);
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    button('Take it off the list').click();
    await vi.waitFor(() => { expect(vault.has(KEY)).toBe(false); });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(getState().registry.worlds).toEqual([]);
    expect(folder.get('world.json')).toBeTruthy();
  });
});

describe('picked where it is now', () => {
  // A new session's browser asks for a stored folder's permission first: then nothing can be told of it.
  for (const prompt of [false, true]) {
    it(`the person is asked at the first pick${prompt ? ', though the old folder could not be asked for' : ''}, and it opens`, async () => {
      if (prompt) {
        const no = async (): Promise<never> => { throw Object.assign(new Error('no permission'), { name: 'NotAllowedError' }); };
        Object.assign(vault.get(KEY)!, { queryPermission: async () => 'prompt', values: () => ({ next: no }) });
      }
      const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
      const { openPickedWorld } = await import('../../src/setup/world-doors');
      expect(await openPickedWorld(folder as never, toasts)).toBe(true);
      expect(ask.mock.calls).toEqual([['Atlas cannot reach the folder it knows for "Marshland". Open the world from the folder you picked from now on? The other folder is not changed.']]);
      expect(getState().active?.worldId).toBe(ID);
      expect(vault.get(KEY)).toBe(folder);
      expect(said()).toEqual([]);
    });
  }

  it('the same folder picked again asks nothing, whatever its permission', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
    vault.set(KEY, Object.assign(folder, { queryPermission: async () => 'prompt', requestPermission: async () => 'granted', isSameEntry: async (o: unknown) => o === folder }) as never);
    const { openPickedWorld } = await import('../../src/setup/world-doors');
    expect(await openPickedWorld(folder as never, toasts)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
});
