/**
 * The desktop app: a world whose folder cannot be reached stays on the list, its stored folder and its
 * key with it. Only the person takes it off, and that deletes no file.
 *
 * The real open, folder store and folder adapter over `fixtures/fake-shell.ts`. The shell tells a drive
 * that is away (`UnreachableError`) from a folder that is not there (`NotFoundError`).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeShell, installFakeShell } from '../fixtures/fake-shell';
import { clearParkedStores, setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice, subscribe } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import { saveRegistry } from '../../src/registry/registry';
import { ATLAS_ROOT_HANDLE_KEY, HANDLE_VAULT_DB, HANDLE_VAULT_STORE } from '../../src/core/constants';
import { idbPut, openDb } from '../../src/store/idb';
import { loadHandle } from '../../src/store/handle-vault';
import { ToastManager } from '../../src/ui/toast-manager';

let activateWorld: typeof import('../../src/sidebar/worlds-sidebar')['activateWorld'];
let shell: FakeShell;
let toasts: ToastManager;

const AWAY = 'The drive that holds "Marshland" cannot be reached. The world stays on your list.';
const MISSING = 'Atlas cannot find the folder of "Marshland". It may have been moved, renamed or deleted, or be on a drive that is not connected. If it moved, open it from where it is now.';
const ID = { harrow: '0190aaaa-0000-7000-8000-000000000001', marsh: '0190aaaa-0000-7000-8000-000000000002' };
const sleep = (ms: number) => new Promise<void>(r => { setTimeout(r, ms); });
const said = (): string[] => [...document.querySelectorAll('#toast-container .ow-toast-message')].map(e => e.textContent ?? '');
const button = (label: string): HTMLElement => [...document.querySelectorAll<HTMLElement>('.ow-toast-action')].find(b => b.textContent === label)!;
const buttons = (): string[] => [...document.querySelectorAll('.ow-toast-action')].map(e => e.textContent ?? '');
const open = (): string | null => getState().active?.worldId ?? null;
const listed = (id: string) => getState().registry.worlds.find(w => w.id === id);

async function keep(key: string, vaultToken: string): Promise<void> {
  const conn = await openDb(HANDLE_VAULT_DB, 1, [{ name: HANDLE_VAULT_STORE }]);
  await idbPut(conn, HANDLE_VAULT_STORE, vaultToken, key);
  conn.close();
}
async function world(key: keyof typeof ID, name: string) {
  const { dir, vaultToken } = shell.folder(name);
  dir.put('world.json', JSON.stringify({ id: ID[key], name }));
  await keep(`world-${ID[key]}`, vaultToken);
  return { id: ID[key], name, state: 'local-only', folder: { handle_key: `world-${ID[key]}`, folder_name: name } };
}

beforeAll(async () => {
  vi.stubEnv('VITE_ATLAS_SHELL', '1');
  installFakeShell(new FakeShell());
  ({ activateWorld } = await import('../../src/sidebar/worlds-sidebar'));
}, 120_000);

beforeEach(async () => {
  vi.stubEnv('VITE_ATLAS_SHELL', '1');
  localStorage.clear();
  shell = new FakeShell();
  installFakeShell(shell);
  document.body.innerHTML = '<div id="toast-container"></div>';
  toasts = new ToastManager();
  toasts.init();
  setActiveStore(null);
  clearParkedStores();
  patchSlice('active', null);
  patchSlice('data', { elements: [] });
  patchSlice('registry', { ...defaultRegistry(), worlds: [await world('harrow', 'Harrow'), await world('marsh', 'Marshland')] } as never);
  saveRegistry(getState().registry);
  window.location.hash = '#/';
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of ['Harrow', 'Marshland']) shell.answer(f);
  await activateWorld(ID.harrow, toasts);
  vi.unstubAllEnvs();
});

/** On the list as it was, and its folder still known. */
const isKept = async (was: unknown): Promise<void> => {
  expect(was).toBeTruthy();
  expect(listed(ID.marsh)).toEqual(was);
  expect(await loadHandle(`world-${ID.marsh}`)).toBeTruthy();
};

describe('a world whose drive is away', () => {
  it('stays on the list with its folder and its key, says so, and gives back the world somebody was in', async () => {
    await activateWorld(ID.harrow, toasts);
    const at = window.location.hash;
    const reg = getState().registry;
    patchSlice('registry', { ...reg, worlds: reg.worlds.map(w => (w.id === ID.marsh ? { ...w, api: { world_id: ID.marsh, api_key: 'a-key' } } : w)) } as never);
    const was = listed(ID.marsh);
    shell.fail('Marshland', 'UnreachableError');
    expect(await activateWorld(ID.marsh, toasts)).toBe(false);
    await isKept(was);
    expect(said()).toEqual([AWAY]);
    expect(buttons()).toEqual(['Try again', 'Take it off the list']);
    expect([open(), window.location.hash]).toEqual([ID.harrow, at]);
  });

  it('opens by Try again once the drive is back, and the line goes', async () => {
    shell.fail('Marshland', 'UnreachableError');
    await activateWorld(ID.marsh, toasts);
    button('Try again').click();
    await sleep(50);
    expect(said()).toEqual([AWAY]);
    shell.answer('Marshland');
    button('Try again').click();
    await vi.waitFor(() => { expect(open()).toBe(ID.marsh); });
    expect(said()).toEqual([]);
  });

  it('on Windows the line names the other letter a disk can have', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    shell.fail('Marshland', 'UnreachableError');
    await activateWorld(ID.marsh, toasts);
    expect(said()).toEqual([`${AWAY} If the drive has another letter now, open the world from there.`]);
  });

  it('opened by its row instead, the line that says it is away goes too', async () => {
    shell.fail('Marshland', 'UnreachableError');
    await activateWorld(ID.marsh, toasts);
    expect(said()).toEqual([AWAY]);
    shell.answer('Marshland');
    expect(await activateWorld(ID.marsh, toasts)).toBe(true);
    expect(said()).toEqual([]);
  });

  it('a folder just picked, whose drive goes away as it opens, stays on the list for Try again', async () => {
    const { openPickedWorld } = await import('../../src/setup/world-doors');
    const { dir, vaultToken } = shell.folder('Added');
    dir.put('world.json', JSON.stringify({ id: '0190aaaa-0000-7000-8000-000000000009', name: 'Added' }));
    const picked = await (window as unknown as { __owShell: { vault: { rebuild(t: string): Promise<FileSystemDirectoryHandle> } } }).__owShell.vault.rebuild(vaultToken);
    // the moment it is on the list, its drive is gone
    const stop = subscribe(() => { if (getState().registry.worlds.some(w => w.name === 'Added')) { stop(); shell.fail('Added', 'UnreachableError'); } });
    expect(await openPickedWorld(picked, toasts, { quiet: true })).toBe(false);
    expect(getState().registry.worlds.map(w => w.name)).toContain('Added');
    expect(said()).toEqual([AWAY.replace('Marshland', 'Added')]);
  });
});

describe('the open world, its drive gone away', () => {
  it('keeps its elements on the screen, and the look at the folder says why it found nothing', async () => {
    const { rescanNow } = await import('../../src/core/live-folder');
    const { __resetUnexpectedErrors, reportUnexpected } = await import('../../src/ui/unexpected-errors');
    const { toastManager } = await import('../../src/ui/toast-manager');
    await activateWorld(ID.marsh, toasts);
    const { getActiveStore, patchElementsFrom } = await import('../../src/core/active-store');
    await getActiveStore()!.createElement('character', { name: 'Someone' });
    patchElementsFrom(getActiveStore()!, await getActiveStore()!.listElements());
    shell.fail('Marshland', 'UnreachableError');
    const err = await rescanNow({ force: true }).then(() => null, e => e as unknown);
    expect(getState().data.elements.map(e => e.name)).toEqual(['Someone']);
    toastManager.init();
    __resetUnexpectedErrors();
    expect(reportUnexpected(err)).toBe(true); // what a pass nobody waits for comes to
    expect(said()).toEqual(["The drive that holds this world's folder cannot be reached, so Atlas could not finish working in the background. Connect it, then try again."]);
  });
});

describe('a world whose folder is not there', () => {
  it('stays on the list, and only the person takes it off, asked once; no file is touched', async () => {
    const was = listed(ID.marsh);
    shell.fail('Marshland', 'NotFoundError');
    expect(await activateWorld(ID.marsh, toasts)).toBe(false);
    await isKept(was);
    expect(said()).toEqual([MISSING]);
    expect(buttons()).toEqual(['Try again', 'Take it off the list']);

    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    button('Take it off the list').click();
    await sleep(30);
    await isKept(was);

    await activateWorld(ID.marsh, toasts);
    ask.mockClear().mockReturnValue(true);
    button('Take it off the list').click();
    await vi.waitFor(async () => { expect(await loadHandle(`world-${ID.marsh}`)).toBeUndefined(); });
    expect(ask.mock.calls).toEqual([['Take "Marshland" off your list? No file is deleted. To bring it back, open its folder again.']]);
    expect(getState().registry.worlds.map(w => w.name)).toEqual(['Harrow']);
    expect((JSON.parse(localStorage.getItem('atlas_worlds_registry')!) as { worlds: Array<{ name: string }> }).worlds.map(w => w.name)).toEqual(['Harrow']);
    expect(shell.asked('Marshland')).not.toContain('fs_remove');
  });

  it('is not taken off by a line left standing once the world is open again', async () => {
    shell.fail('Marshland', 'NotFoundError');
    await activateWorld(ID.marsh, toasts);
    const stale = button('Take it off the list');
    shell.answer('Marshland');
    await activateWorld(ID.marsh, toasts);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    stale.click();
    await sleep(30);
    await isKept(listed(ID.marsh));
  });
});

describe('a silent open', () => {
  for (const [name, line] of [['UnreachableError', AWAY], ['NotFoundError', MISSING]] as const) {
    it(`takes nothing off the list (${name}); at the start it says why the world is not open`, async () => {
      const was = listed(ID.marsh);
      shell.fail('Marshland', name);
      expect(await activateWorld(ID.marsh, toasts, { silent: true, permissionMode: 'query' })).toBe(false);
      await isKept(was);
      expect(said()).toEqual([]);
      window.location.hash = `#/w/${ID.marsh}`;
      expect(await activateWorld(ID.marsh, toasts, { silent: true, preserveSelection: true, permissionMode: 'query', sayLockHeld: true })).toBe(false);
      await isKept(was);
      expect(said()).toEqual([line]);
    });
  }
});

describe('the OnlyWorlds folder, stored but no longer named by the list', () => {
  const MARK = '.atlas-root';
  let dir: ReturnType<FakeShell['folder']>['dir'];
  let recoverAtlasRoot: typeof import('../../src/setup/atlas-root-flow')['recoverAtlasRoot'];
  beforeEach(async () => {
    ({ recoverAtlasRoot } = await import('../../src/setup/atlas-root-flow'));
    const root = shell.folder('OnlyWorlds');
    dir = root.dir;
    await keep(ATLAS_ROOT_HANDLE_KEY, root.vaultToken);
  });
  const isStored = async (): Promise<boolean> => (await loadHandle(ATLAS_ROOT_HANDLE_KEY)) !== undefined;
  /** The shell refuses these commands, and answers the others. */
  const refuse = (commands: string[], name: string): void => {
    const answers = shell.invoke;
    shell.invoke = async (cmd, args, opts) => { if (commands.includes(cmd)) throw { name, message: 'no' }; return answers(cmd, args, opts); };
  };

  it('is forgotten when it was read and has no mark, never when it cannot be found', async () => {
    for (const name of ['UnreachableError', 'NotFoundError']) {
      shell.fail('OnlyWorlds', name);
      await expect(recoverAtlasRoot()).rejects.toThrow('Atlas cannot find your OnlyWorlds folder. It may be on a drive that is not connected.');
      expect(await isStored()).toBe(true);
    }
    shell.answer('OnlyWorlds');
    await expect(recoverAtlasRoot()).rejects.toThrow('no longer looks like an OnlyWorlds folder');
    expect(await isStored()).toBe(false);
  });

  it('keeps its place when it is refused, or fails in any other way', async () => {
    for (const name of ['NotAllowedError', 'NotReadableError', 'UnknownError']) {
      shell.fail('OnlyWorlds', name);
      await expect(recoverAtlasRoot()).rejects.toMatchObject({ name });
      expect(await isStored(), name).toBe(true);
    }
    shell.answer('OnlyWorlds');
    // the mark is not found, and the folder cannot be listed to be sure of it
    refuse(['fs_list'], 'NotAllowedError');
    await expect(recoverAtlasRoot()).rejects.toMatchObject({ name: 'NotAllowedError' });
    expect(await isStored()).toBe(true);
  });

  it('is taken back by a mark that is there, though it is held, empty or damaged', async () => {
    dir.put(MARK, '{"version":1}');
    refuse(['fs_read', 'fs_stat'], 'NotReadableError');
    expect(await recoverAtlasRoot()).toBeTruthy();
    expect(await isStored()).toBe(true);
    for (const text of ['', '{"vers']) {
      installFakeShell(shell);
      dir.put(MARK, text);
      expect(await recoverAtlasRoot(), text).toBeTruthy();
      expect(await isStored()).toBe(true);
    }
  });
});
