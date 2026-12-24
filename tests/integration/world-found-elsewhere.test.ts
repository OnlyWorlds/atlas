/**
 * The desktop app: a world of the list whose own folder is not to be reached, picked where it is now (the
 * folder was renamed or moved, its disk has another letter) or as a backup. The person is asked, once; on yes
 * the picked folder takes the place under the same row, on no nothing changes (law 208).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeShell, installFakeShell } from '../fixtures/fake-shell';
import { installFakeLocks } from '../fixtures/fake-locks';
import { clearParkedStores, getActiveStore, setActiveStore } from '../../src/core/active-store';
import { onLeaveWorld } from '../../src/core/leave-flush';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { HANDLE_VAULT_DB, HANDLE_VAULT_STORE } from '../../src/core/constants';
import { saveRegistry } from '../../src/registry/registry';
import { idbPut, openDb } from '../../src/store/idb';
import { deleteHandle, loadHandle } from '../../src/store/handle-vault';
import { ToastManager } from '../../src/ui/toast-manager';

let activateWorld: typeof import('../../src/sidebar/worlds-sidebar')['activateWorld'];
let openPickedWorld: typeof import('../../src/setup/world-doors')['openPickedWorld'];
let shell: FakeShell;
let toasts: ToastManager;
let ask: ReturnType<typeof vi.spyOn>;

const MARSH = '0190aaaa-0000-7000-8000-000000000002', HARROW = '0190aaaa-0000-7000-8000-000000000001';
const ELEMENT = '0190bbbb-0000-7000-8000-000000000002', FILE = 'elements/character/someone--00000002.json';
const QUESTION = 'Atlas cannot reach the folder it knows for "Marshland". Open the world from the folder you picked from now on? The other folder is not changed.';
const sleep = (ms: number) => new Promise<void>(r => { setTimeout(r, ms); });
const within = <T>(p: Promise<T>, ms: number): Promise<T | 'still waiting'> => Promise.race([p, sleep(ms).then(() => 'still waiting' as const)]);
const said = (): string[] => [...document.querySelectorAll('#toast-container .ow-toast-message')].map(e => e.textContent ?? '');
const button = (label: string): HTMLElement => [...document.querySelectorAll<HTMLElement>('.ow-toast-action')].find(b => b.textContent === label)!;
const open = (): string | null => getState().active?.worldId ?? null;
const row = (): WorldRegistryEntry => getState().registry.worlds.find(w => w.id === MARSH)!;
const setRow = (patch: Partial<WorldRegistryEntry>): void => {
  const reg = getState().registry;
  patchSlice('registry', { ...reg, worlds: reg.worlds.map(w => (w.id === MARSH ? { ...w, ...patch } : w)) });
  saveRegistry(getState().registry);
};
const handleOf = (vaultToken: string) => (window as unknown as { __owShell: { vault: { rebuild(t: string): Promise<FileSystemDirectoryHandle> } } }).__owShell.vault.rebuild(vaultToken);

/** A folder that holds a world, and the token kept for it. */
function worldFolder(folder: string, id: string, name: string, extra: object = {}) {
  const f = shell.folder(folder);
  f.dir.put('world.json', JSON.stringify({ id, name, ...extra }));
  f.dir.put(FILE, JSON.stringify({ id: ELEMENT, type: 'character', name: `Someone of ${folder}` }));
  return f;
}
async function listed(id: string, name: string): Promise<WorldRegistryEntry> {
  const conn = await openDb(HANDLE_VAULT_DB, 1, [{ name: HANDLE_VAULT_STORE }]);
  await idbPut(conn, HANDLE_VAULT_STORE, worldFolder(name, id, name).vaultToken, `world-${id}`);
  conn.close();
  return { id, name, state: 'local-only', folder: { handle_key: `world-${id}`, folder_name: name } } as WorldRegistryEntry;
}
const elsewhere = (folder = 'Marshland now', extra: object = {}) => handleOf(worldFolder(folder, MARSH, 'Marshland', extra).vaultToken);

beforeAll(async () => {
  vi.stubEnv('VITE_ATLAS_SHELL', '1');
  installFakeShell(new FakeShell());
  ({ activateWorld } = await import('../../src/sidebar/worlds-sidebar'));
  ({ openPickedWorld } = await import('../../src/setup/world-doors'));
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
  patchSlice('registry', { ...defaultRegistry(), worlds: [await listed(HARROW, 'Harrow'), await listed(MARSH, 'Marshland')] });
  saveRegistry(getState().registry);
  window.location.hash = '#/';
  ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(async () => {
  shell.answerAll();
  await sleep(5);
  clearParkedStores();
  await activateWorld(HARROW, toasts);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('its folder is renamed or moved, or its disk has another letter: picked where it is now', () => {
  for (const error of ['NotFoundError', 'UnreachableError']) for (const pressed of [true, false]) {
    it(`asks once and opens from there, under the same row (${error}${pressed ? ', its row pressed first' : ''})`, async () => {
      const kept = { favorite: true, sync_paused: true, state: 'api-linked' as const, api: { world_id: MARSH, api_key: 'a-key', seat: { role: 'contributor' }, seat_secret: 'ow_s_x' } } as unknown as Partial<WorldRegistryEntry>;
      setRow(kept);
      shell.fail('Marshland', error);
      if (pressed) await activateWorld(MARSH, toasts);
      const now = worldFolder('Marshland now', MARSH, 'Marshland', { source: 'a slice' });
      const picked = await handleOf(now.vaultToken);
      expect(await openPickedWorld(picked, toasts)).toBe(true);
      expect(ask.mock.calls).toEqual([[QUESTION]]);
      expect(open()).toBe(MARSH);
      expect(getState().data.elements.map(e => e.name)).toEqual(['Someone of Marshland now']);
      expect(row()).toMatchObject({ ...kept, folder: { handle_key: `world-${MARSH}`, folder_name: 'Marshland now' }, review_first_sync: true });
      expect(getState().registry.worlds).toHaveLength(2);
      expect(said()).toEqual([]);
      // the link that goes on is the list's own, not the slice this folder came from
      expect(JSON.parse(now.dir.get('world.json')!)).not.toHaveProperty('source');
      // from now on: its row, and the same folder picked again, ask nothing
      await activateWorld(HARROW, toasts);
      expect(await activateWorld(MARSH, toasts)).toBe(true);
      await openPickedWorld(picked, toasts);
      expect(ask).toHaveBeenCalledTimes(1);
    });
  }

  it('answered no: nothing changes, nothing opens, nothing is said', async () => {
    await activateWorld(HARROW, toasts);
    shell.fail('Marshland', 'UnreachableError');
    ask.mockReturnValue(false);
    const [was, before] = [row(), await loadHandle(`world-${MARSH}`)];
    expect(await openPickedWorld(await elsewhere(), toasts)).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(row()).toEqual(was);
    expect(await (await loadHandle(`world-${MARSH}`))!.isSameEntry(before!)).toBe(true);
    expect([open(), said()]).toEqual([HARROW, []]);
  });

  it('its drive says nothing at all: asked after two seconds, however often its row was pressed', async () => {
    shell.silence('Marshland');
    for (let i = 0; i < 3; i++) { void activateWorld(MARSH, toasts); await sleep(10); }
    expect(await within(openPickedWorld(await elsewhere(), toasts), 4000)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(open()).toBe(MARSH);
  });

  it('left a moment ago, its drive silent since: the old folder is not waited for', async () => {
    await activateWorld(MARSH, toasts);
    await activateWorld(HARROW, toasts);
    await sleep(20);
    shell.silence('Marshland');
    expect(await within(openPickedWorld(await elsewhere(), toasts), 4000)).toBe(true);
    expect(getState().data.elements.map(e => e.name)).toEqual(['Someone of Marshland now']);
  });

  it('its folder refuses to be read: it cannot be told, so it asks', async () => {
    shell.fail('Marshland', 'NotAllowedError');
    expect(await openPickedWorld(await elsewhere(), toasts)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe('what asks nothing', () => {
  it('its own folder is there: the world opens from that, and the line says so', async () => {
    expect(await openPickedWorld(await elsewhere('A backup'), toasts)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(getState().data.elements.map(e => e.name)).toEqual(['Someone of Marshland']);
    expect(row().folder.folder_name).toBe('Marshland');
    expect(said()).toEqual(['"Marshland" opens from the folder Atlas already knows.']);
  });

  it('no folder is kept for it: the picked one is taken', async () => {
    await deleteHandle(`world-${MARSH}`);
    expect(await openPickedWorld(await elsewhere(), toasts)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(getState().data.elements.map(e => e.name)).toEqual(['Someone of Marshland now']);
  });
});

describe('a backup that is older than the list', () => {
  it("the list's own settings stay, and two different notes are both kept", async () => {
    setRow({ notes: 'what I know now', writing_labels: { part: 'Book' } } as never);
    const old = worldFolder('A backup', MARSH, 'Marshland');
    old.dir.put('.atlas/world-prefs.json', JSON.stringify({ format: 'atlas-world-prefs', version: 1, notes: 'what I knew then', writing_labels: { part: 'Part' }, favorites: ['x'] }));
    shell.fail('Marshland', 'UnreachableError');
    await openPickedWorld(await handleOf(old.vaultToken), toasts);
    expect(row()).toMatchObject({ writing_labels: { part: 'Book' }, favorites: ['x'] });
    expect(row().notes).toContain('what I know now');
    expect(row().notes).toContain('what I knew then');
    expect(Object.keys(row())).not.toContain('format');
  });
});

describe('the world that is open, its disk back under another letter', () => {
  for (const gone of ['UnreachableError', 'silent'] as const) {
    it(`opens anew from there, where the person was, and what was typed lands there (${gone})`, async () => {
      vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {}));
      installFakeLocks();
      await activateWorld(MARSH, toasts);
      // the same files under the other letter, this page's own lock among them
      const files = shell.folder('Marshland now');
      const was = (shell as unknown as { folders: Map<string, typeof files.dir> }).folders.get('Marshland')!;
      for (const path of was.list()) files.dir.put(path, was.get(path)!);
      expect(files.dir.get('.atlas/lock')).toBeTruthy();
      window.location.hash = `#/w/${MARSH}/element/${ELEMENT}`;
      if (gone === 'silent') shell.silence('Marshland'); else shell.fail('Marshland', gone);
      // a room with text its last save could not write
      const unFlush = onLeaveWorld(async () => { await getActiveStore()!.updateElement(ELEMENT, { description: 'typed while it was away' }); });
      try {
        expect(await within(openPickedWorld(await handleOf(files.vaultToken), toasts), 6000)).toBe(true);
      } finally { unFlush(); }
      expect(ask.mock.calls).toEqual([[QUESTION]]); // and no take-over
      expect(open()).toBe(MARSH);
      expect(JSON.parse(files.dir.get(files.dir.list().find(p => p.startsWith('elements/'))!)!)).toMatchObject({ description: 'typed while it was away' });
      expect(getState().data.elements[0]).toMatchObject({ description: 'typed while it was away' });
      expect(window.location.hash).toBe(`#/w/${MARSH}/element/${ELEMENT}`);
      expect(said()).toEqual([]);
    }, 15_000);
  }

  it('a folder that will not open leaves it on the screen, to be picked again', async () => {
    await activateWorld(MARSH, toasts);
    const now = worldFolder('Marshland now', MARSH, 'Marshland');
    const picked = await handleOf(now.vaultToken);
    shell.fail('Marshland', 'UnreachableError');
    const answers = shell.invoke;
    shell.invoke = async (cmd, args, opts) => { if (cmd === 'fs_write_open') throw { name: 'NotAllowedError', message: 'no' }; return answers(cmd, args, opts); };
    await expect(openPickedWorld(picked, toasts)).rejects.toBeTruthy();
    expect([open(), row().folder.folder_name]).toEqual([MARSH, 'Marshland']);
    expect(getState().data.elements).toHaveLength(1);
    installFakeShell(shell);
    shell.invoke = answers;
    expect(await openPickedWorld(picked, toasts)).toBe(true);
    expect(row().folder.folder_name).toBe('Marshland now');
  });
});

describe('the whole OnlyWorlds folder, picked where it is now', () => {
  /** Six worlds of the list, all on one drive, and the same six in a folder that is there. */
  async function six() {
    const names = ['Ash', 'Birch', 'Cedar', 'Dogwood', 'Elm', 'Fir'];
    const ids = names.map((_, i) => `0190cccc-0000-7000-8000-00000000000${i}`);
    const rows = [];
    for (const [i, name] of names.entries()) rows.push(await listed(ids[i], name));
    patchSlice('registry', { ...getState().registry, worlds: [...getState().registry.worlds, ...rows] });
    const root = shell.folder('OnlyWorlds');
    root.dir.put('.atlas-root', '{"version":1}');
    for (const [i, name] of names.entries()) root.dir.put(`${name}/world.json`, JSON.stringify({ id: ids[i], name }));
    const { discoverWorldsInRoot } = await import('../../src/setup/atlas-root-flow');
    const handle = await handleOf(root.vaultToken);
    return { names, find: () => discoverWorldsInRoot(handle, 'OnlyWorlds') };
  }
  const hints = () => getState().registry.worlds.slice(2).map(w => w.folder.last_path_hint);

  it('one question for all of them, by name; the two seconds run for all at once', async () => {
    const { names, find } = await six();
    names.forEach((n, i) => { if (i % 2) shell.silence(n); else shell.fail(n, 'UnreachableError'); });
    const from = Date.now();
    expect(await within(find(), 5000)).toEqual({ imported: 6 });
    expect(Date.now() - from).toBeLessThan(4000);
    expect(ask.mock.calls).toEqual([['Atlas cannot reach the folders it knows for "Ash", "Birch", "Cedar" and 3 more. Open these worlds from the folder you picked from now on? The other folders are not changed.']]);
    expect(hints()).toEqual(names.map(n => `OnlyWorlds/${n}`));
    expect(await activateWorld(getState().registry.worlds[2].id, toasts)).toBe(true);
  }, 15_000);

  it('answered no: none of them changes; the ones whose folder is there are not asked about', async () => {
    const { names, find } = await six();
    for (const n of names.slice(0, 2)) shell.fail(n, 'NotFoundError');
    ask.mockReturnValue(false);
    expect(await find()).toEqual({ imported: 0 });
    expect(ask.mock.calls).toEqual([['Atlas cannot reach the folders it knows for "Ash" and "Birch". Open these worlds from the folder you picked from now on? The other folders are not changed.']]);
    expect(hints()).toEqual(names.map(() => undefined));
  });

  it('the open world is among them: it opens anew from there', async () => {
    const { names, find } = await six();
    const id = getState().registry.worlds[2].id;
    await activateWorld(id, toasts);
    shell.fail(names[0], 'UnreachableError');
    expect(await find()).toEqual({ imported: 1 });
    expect(open()).toBe(id);
    expect(getActiveStore()).toBeTruthy();
    expect(getState().registry.worlds[2].folder.last_path_hint).toBe('OnlyWorlds/Ash');
  });
});

describe('Take it off the list', () => {
  it('stands beside Try again when the drive is away too, and says what a seat loses', async () => {
    setRow({ state: 'api-linked', api: { world_id: MARSH, api_key: 'a-key', seat: { role: 'contributor' }, seat_secret: 'ow_s_x' } } as never);
    shell.fail('Marshland', 'UnreachableError');
    await activateWorld(MARSH, toasts);
    button('Take it off the list').click();
    await vi.waitFor(() => { expect(getState().registry.worlds).toHaveLength(1); });
    expect(ask.mock.calls).toEqual([['Take "Marshland" off your list? No file is deleted. To bring it back, open its folder again. To save to OnlyWorlds again, you will need to open it from onlyworlds.com.']]);
  });

  it('takes nothing when the folder is back by the time of the yes: the world opens', async () => {
    shell.fail('Marshland', 'NotFoundError');
    await activateWorld(MARSH, toasts);
    shell.answer('Marshland');
    button('Take it off the list').click();
    await vi.waitFor(() => { expect(open()).toBe(MARSH); });
    expect(row()).toBeTruthy();
    expect(await loadHandle(`world-${MARSH}`)).toBeTruthy();
  });

  it('a drive that says nothing holds the yes for two seconds at most', async () => {
    shell.fail('Marshland', 'UnreachableError');
    await activateWorld(MARSH, toasts);
    shell.silence('Marshland');
    button('Take it off the list').click();
    await vi.waitFor(() => { expect(getState().registry.worlds).toHaveLength(1); }, 3000);
  });
});
