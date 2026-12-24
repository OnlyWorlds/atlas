/**
 * The desktop app: a world that is open when its drive or its folder goes away stays as last read, and one
 * line says it (law 208). The real open, the real folder store and the app's real folder adapter, over a shell
 * whose drives answer as Windows does (`fixtures/fake-shell.ts`): a drive that is away is `UnreachableError`,
 * a folder that is not there `NotFoundError`.
 */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { setFakeFsJitter } from '../fixtures/fake-fs';
import { FakeShell, installFakeShell } from '../fixtures/fake-shell';
import { clearParkedStores, setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import { setDriveWaitsForTests } from '../../src/core/drive-first';
import { lookAtFolder } from '../../src/core/live-folder';
import { defaultRegistry } from '../../src/core/types';
import { HANDLE_VAULT_DB, HANDLE_VAULT_STORE } from '../../src/core/constants';
import { idbPut, openDb } from '../../src/store/idb';
import { ToastManager, toastManager } from '../../src/ui/toast-manager';

type Sidebar = typeof import('../../src/sidebar/worlds-sidebar');
let activateWorld: Sidebar['activateWorld'];
let mountWorldsBody: Sidebar['mountWorldsBody'];

const sleep = (ms: number) => new Promise<void>(r => { setTimeout(r, ms); });
const until = async (ok: () => boolean, what: string, ms = 1500): Promise<void> => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`not within ${ms} ms: ${what}`);
    await sleep(5);
  }
};

let shell: FakeShell;
let toasts: ToastManager;
let unmount: () => void = () => {};
const said = (): string[] => [...document.querySelectorAll('#toast-container .ow-toast-message')].map(e => e.textContent ?? '');
const row = (id: string): HTMLElement => document.querySelector<HTMLElement>(`#side [data-world-id="${id}"]`)!;
const press = (id: string): void => { row(id).querySelector<HTMLElement>('[data-role="open-world"]')!.click(); };
const open = (): string | null => getState().active?.worldId ?? null;
const names = (): string[] => getState().data.elements.map(e => e.name).sort();

const ID = { harrow: '0190aaaa-0000-7000-8000-000000000001', marsh: '0190aaaa-0000-7000-8000-000000000002', fen: '0190aaaa-0000-7000-8000-000000000003' };
async function world(key: keyof typeof ID, name: string) {
  const { dir, vaultToken } = shell.folder(name);
  dir.put('world.json', JSON.stringify({ id: ID[key], name }));
  const element = `0190bbbb-0000-7000-8000-00000000000${Object.keys(ID).indexOf(key)}`;
  dir.put(`elements/character/someone-of-${key}--${element.slice(-8)}.json`, JSON.stringify({ id: element, type: 'character', name: `Someone of ${name}` }));
  const conn = await openDb(HANDLE_VAULT_DB, 1, [{ name: HANDLE_VAULT_STORE }]);
  await idbPut(conn, HANDLE_VAULT_STORE, vaultToken, `world-${ID[key]}`);
  conn.close();
  return { id: ID[key], name, state: 'local-only', folder: { handle_key: `world-${ID[key]}`, folder_name: name } };
}

beforeAll(async () => {
  vi.stubEnv('VITE_ATLAS_SHELL', '1');
  installFakeShell(new FakeShell());
  ({ activateWorld, mountWorldsBody } = await import('../../src/sidebar/worlds-sidebar'));
}, 120_000);

beforeEach(async () => {
  vi.stubEnv('VITE_ATLAS_SHELL', '1');
  localStorage.clear();
  shell = new FakeShell();
  installFakeShell(shell);
  document.body.innerHTML = '<div id="side"></div><div id="toast-container"></div>';
  toasts = new ToastManager();
  toasts.init();
  setActiveStore(null);
  clearParkedStores();
  patchSlice('active', null);
  patchSlice('data', { elements: [] });
  patchSlice('registry', {
    ...defaultRegistry(),
    worlds: [await world('harrow', 'Harrow'), await world('marsh', 'Marshland'), await world('fen', 'Fen')],
  } as never);
  window.location.hash = '#/';
  unmount = mountWorldsBody({ content: document.getElementById('side')!, toasts });
});

afterEach(async () => {
  // Nothing a test left waiting outlives it on the one chain.
  vi.restoreAllMocks();
  setDriveWaitsForTests(null);
  setFakeFsJitter(null);
  shell.answerAll();
  await sleep(5);
  clearParkedStores(); // opened cold: a world taken back looks at its folder in the background, into the next test
  await activateWorld(ID.harrow, toasts);
  unmount();
  vi.unstubAllEnvs();
});

const LINE = 'Atlas cannot find the folder of "Harrow" just now.';
const lines = (): string[] => said().filter(t => t.startsWith(LINE));
const look = async (): Promise<void> => { await sleep(20); await lookAtFolder({ force: true }); };
const opened = async (id: string): Promise<void> => {
  toastManager.init();
  press(id);
  await until(() => open() === id && !getState().data.loading, `${id} open`);
  await sleep(50);
};

for (const answer of ['UnreachableError', 'NotFoundError']) {
  it(`${answer}: everything stays, the line comes once, and goes when the folder answers`, async () => {
    await opened(ID.harrow);
    shell.fail('Harrow', answer);
    await look();
    await look();
    expect([names(), lines().length]).toEqual([['Someone of Harrow'], 1]);
    shell.back('Harrow');
    shell.answer('Harrow');
    await look();
    expect([names(), lines()]).toEqual([['Someone of Harrow'], []]);
  });
}

it('the line goes with its world: another one opened does not stand under it', async () => {
  await opened(ID.harrow);
  shell.fail('Harrow', 'NotFoundError');
  await look();
  expect(lines()).toHaveLength(1);
  await opened(ID.fen);
  expect([open(), lines()]).toEqual([ID.fen, []]);
});

it('Reload from disk says the same of it, also after the line was closed by hand', async () => {
  const { reloadFromDisk } = await import('../../src/ui/command-palette');
  await opened(ID.harrow);
  shell.fail('Harrow', 'NotFoundError');
  await reloadFromDisk();
  expect([lines().length, said().length]).toEqual([1, 1]);
  document.querySelector<HTMLElement>('#toast-container .ow-toast-close')!.click();
  await until(() => lines().length === 0, 'the line closed');
  await reloadFromDisk();
  expect([lines().length, names()]).toEqual([1, ['Someone of Harrow']]);
});
