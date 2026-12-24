/**
 * The desktop app: a world on a drive that does not answer keeps no other world shut.
 *
 * The real open, the real folder store and the app's real folder adapter, over a shell
 * whose drives can go silent (`fixtures/fake-shell.ts`). A silent drive gives no error:
 * whatever asks it waits.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeShell, installFakeShell } from '../fixtures/fake-shell';
import { clearParkedStores, getActiveStore, setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import { HANDLE_VAULT_DB, HANDLE_VAULT_STORE } from '../../src/core/constants';
import { idbPut, openDb } from '../../src/store/idb';
import { ToastManager } from '../../src/ui/toast-manager';

type Sidebar = typeof import('../../src/sidebar/worlds-sidebar');
let activateWorld: Sidebar['activateWorld'];
let mountWorldsBody: Sidebar['mountWorldsBody'];

const WAITING = 'Waiting for the drive that holds "Marshland".';
const sleep = (ms: number) => new Promise<void>(r => { setTimeout(r, ms); });
/** What `p` came to, or `still waiting`: a silent drive never settles anything. */
const within = <T>(p: Promise<T>, ms = 1500): Promise<T | 'still waiting'> => Promise.race([p, sleep(ms).then(() => 'still waiting' as const)]);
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
  for (const f of ['Harrow', 'Marshland', 'Fen']) shell.answer(f);
  await activateWorld(ID.harrow, toasts);
  unmount();
  vi.unstubAllEnvs();
});

/** The app's start with a world restored in its address (`tryAutoActivateFromUrl`). */
const start = (id: string): Promise<boolean> => {
  window.location.hash = `#/w/${id}`;
  return activateWorld(id, toasts, { silent: true, preserveSelection: true, permissionMode: 'query', sayLockHeld: true });
};

describe('a world on a drive that does not answer', () => {
  it('leaves the world somebody is in open and whole, and another world opens', async () => {
    expect(await activateWorld(ID.harrow, toasts)).toBe(true);
    const was = window.location.hash;
    shell.silence('Marshland');
    press(ID.marsh);
    await sleep(300);
    expect(open()).toBe(ID.harrow);
    expect(names()).toEqual(['Someone of Harrow']);
    expect(window.location.hash).toBe(was);
    expect(getState().data.loading).toBeFalsy();
    // still editable: a save lands in its folder
    const e = getState().data.elements[0];
    await within(getActiveStore()!.updateElement(e.id, { name: 'Renamed meanwhile' }));
    expect((await getActiveStore()!.listElements()).map(x => x.name)).toEqual(['Renamed meanwhile']);

    press(ID.fen);
    await until(() => open() === ID.fen && names().length === 1, 'the other world open');
    expect(names()).toEqual(['Someone of Fen']);
    expect(window.location.hash).toContain(ID.fen);
  });

  it('changes nothing when it answers after another world was picked', async () => {
    shell.silence('Marshland');
    const silent = activateWorld(ID.marsh, toasts);
    await sleep(20);
    expect(await within(activateWorld(ID.fen, toasts))).toBe(true);
    // The pick that was left is over already, not when its drive answers.
    expect(await within(silent)).toBe(false);
    const [hash, elements, registry] = [window.location.hash, getState().data.elements, localStorage.getItem('atlas_worlds_registry')];
    shell.answer('Marshland');
    await sleep(100);
    expect(open()).toBe(ID.fen);
    expect(window.location.hash).toBe(hash);
    expect(getState().data.elements).toBe(elements);
    expect(getState().data.loading).toBeFalsy();
    expect(localStorage.getItem('atlas_worlds_registry')).toBe(registry);
    expect(said()).toEqual([]);
  });

  it('restored at the start: a press on another world opens it, and the late answer changes nothing', async () => {
    shell.silence('Marshland');
    const restored = start(ID.marsh);
    await sleep(50);
    expect(open()).toBeNull();
    press(ID.fen);
    await until(() => open() === ID.fen && names().length === 1, 'the pressed world open');
    expect(await within(restored)).toBe(false);
    shell.answer('Marshland');
    await sleep(100);
    expect(open()).toBe(ID.fen);
    expect(window.location.hash).toContain(ID.fen);
    expect(said()).toEqual([]);
  });

  it('restored at the start: opens on its address when the drive answers', async () => {
    shell.silence('Marshland');
    const restored = start(ID.marsh);
    await sleep(50);
    expect(getState().data.loading).toBeFalsy();
    shell.answer('Marshland');
    expect(await within(restored)).toBe(true);
    expect(open()).toBe(ID.marsh);
    expect(names()).toEqual(['Someone of Marshland']);
  });

  it('pressed ten times: a few questions wait at the drive, never one a press, and it opens once', async () => {
    await activateWorld(ID.harrow, toasts);
    shell.silence('Marshland');
    const picks = Array.from({ length: 10 }, () => activateWorld(ID.marsh, toasts));
    await sleep(100);
    expect(shell.waiting('Marshland')).toBeGreaterThan(0);
    expect(shell.waiting('Marshland')).toBeLessThanOrEqual(3);
    expect(open()).toBe(ID.harrow);
    shell.answer('Marshland');
    expect(await within(Promise.all(picks))).toEqual([...Array(9).fill(false), true]);
    expect(open()).toBe(ID.marsh);
    expect(names()).toEqual(['Someone of Marshland']);
  });

  it('pressed ten times one after the other, over many answers: the questions still waiting stay few', async () => {
    shell.silence('Marshland');
    for (let i = 0; i < 10; i++) {
      void activateWorld(ID.marsh, toasts);
      await sleep(5);
      void activateWorld(ID.fen, toasts);
      await sleep(5);
    }
    expect(shell.waiting('Marshland')).toBeLessThanOrEqual(3);
  });

  it('an error is an answer: said as today, with the world somebody was in given back', async () => {
    await activateWorld(ID.harrow, toasts);
    const was = window.location.hash;
    shell.silence('Marshland');
    const p = activateWorld(ID.marsh, toasts);
    await sleep(50);
    expect(open()).toBe(ID.harrow);
    shell.fail('Marshland', 'NotAllowedError');
    expect(await within(p)).toBe(false);
    expect(said()).toHaveLength(1);
    expect(said()[0]).toMatch(/opening this world/);
    expect(open()).toBe(ID.harrow);
    expect(names()).toEqual(['Someone of Harrow']);
    expect(window.location.hash).toBe(was);
    expect(getState().registry.worlds).toHaveLength(3);
  });
});

describe('a drive that answers', () => {
  const ANSWERED = 'The drive that holds "Marshland" answered.';
  const openIt = (): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>('.ow-toast-action')].find(b => b.textContent === 'Open it');
  /** Marshland pressed from Harrow, its drive answering once the line has stood; what the press came to. */
  const answeredLate = async (): Promise<{ came: boolean | 'still waiting'; passed: boolean }> => {
    await activateWorld(ID.harrow, toasts);
    shell.silence('Marshland');
    let passed = false;
    const p = activateWorld(ID.marsh, toasts, { onPassed: () => { passed = true; } });
    await until(() => said().includes(WAITING), 'the line', 2500);
    shell.answer('Marshland');
    return { came: await within(p), passed };
  };

  it('within two seconds: the world opens by itself', async () => {
    await activateWorld(ID.harrow, toasts);
    shell.silence('Marshland');
    const p = activateWorld(ID.marsh, toasts);
    await sleep(1200);
    shell.answer('Marshland');
    expect(await within(p)).toBe(true);
    expect(open()).toBe(ID.marsh);
    expect(said()).toEqual([]);
  });

  it('later, with a world open: nothing moves, and the line offers the world', async () => {
    const was = await answeredLate();
    expect(was).toEqual({ came: false, passed: true });
    await sleep(100);
    expect(open()).toBe(ID.harrow);
    expect(names()).toEqual(['Someone of Harrow']);
    expect(window.location.hash).toContain(ID.harrow);
    expect(said()).toEqual([ANSWERED]);
    expect(row(ID.marsh).textContent).not.toContain('opening…');
    openIt()!.click();
    await until(() => open() === ID.marsh && names().length === 1, 'opened by the press');
    expect(said()).toEqual([]);
  });

  it('the offer goes with its close button, and when another world is picked', async () => {
    await answeredLate();
    document.querySelector<HTMLElement>('.ow-toast-close')!.click();
    expect(said()).toEqual([]);
    expect(open()).toBe(ID.harrow);
    // the row is still the way there
    press(ID.marsh);
    await until(() => open() === ID.marsh, 'opened by its row');

    await answeredLate();
    expect(said()).toEqual([ANSWERED]);
    press(ID.fen);
    await until(() => open() === ID.fen, 'the other world open');
    expect(said()).toEqual([]);
  });

  it('later, with no world open: the world opens by itself, at its address', async () => {
    shell.silence('Marshland');
    const restored = start(ID.marsh);
    await until(() => said().includes(WAITING), 'the line at the start', 2500);
    shell.answer('Marshland');
    expect(await within(restored)).toBe(true);
    expect(open()).toBe(ID.marsh);
    expect(said()).toEqual([]);
  });

  it('later, while the world pressed before it still opens: that one stays, and the line offers this one', async () => {
    const { enqueueActivationTask } = await import('../../src/core/activation-chain');
    let land = (): void => {};
    const older = enqueueActivationTask(async () => {
      await new Promise<void>(r => { land = r; });
      patchSlice('active', { worldId: ID.fen, meta: { id: ID.fen, name: 'Fen' }, opened: true } as never);
    });
    shell.silence('Marshland');
    const p = activateWorld(ID.marsh, toasts);
    await until(() => said().includes(WAITING), 'the line', 2500);
    shell.answer('Marshland');
    await sleep(30);
    land();
    await older;
    expect(await within(p)).toBe(false);
    expect(open()).toBe(ID.fen);
    expect(said()).toEqual([ANSWERED]);
  });
});

describe('what a waiting pick gives way to, and what it does not', () => {
  it('a world made or downloaded meanwhile keeps the screen when the drive answers', async () => {
    shell.silence('Marshland');
    const silent = activateWorld(ID.marsh, toasts);
    await sleep(20);
    // A download runs on the chain, and is not held up by the pick that waits.
    const { enqueueActivationTask } = await import('../../src/core/activation-chain');
    expect(await within(enqueueActivationTask(async () => {
      patchSlice('active', { worldId: ID.fen, meta: { id: ID.fen, name: 'Fen' }, opened: true } as never);
      return 'landed';
    }))).toBe('landed');
    expect(await within(silent)).toBe(false);
    shell.answer('Marshland');
    await sleep(50);
    expect(open()).toBe(ID.fen);
    expect(said()).toEqual([]);
  });

  it('a download that ends while the answered pick stands behind it keeps the screen too', async () => {
    const { enqueueActivationTask } = await import('../../src/core/activation-chain');
    shell.silence('Marshland');
    const silent = activateWorld(ID.marsh, toasts);
    await sleep(20);
    let land = (): void => {};
    const download = enqueueActivationTask(async () => {
      await new Promise<void>(r => { land = r; });
      patchSlice('active', { worldId: ID.fen, meta: { id: ID.fen, name: 'Fen' }, opened: true } as never);
    });
    await sleep(5);
    shell.answer('Marshland');
    await sleep(30);
    land();
    await download;
    expect(await within(silent)).toBe(false);
    expect(open()).toBe(ID.fen);
  });

  it('the older download it was pressed after does not end it', async () => {
    const { enqueueActivationTask } = await import('../../src/core/activation-chain');
    let land = (): void => {};
    const download = enqueueActivationTask(async () => {
      await new Promise<void>(r => { land = r; });
      patchSlice('active', { worldId: ID.fen, meta: { id: ID.fen, name: 'Fen' }, opened: true } as never);
    });
    shell.silence('Marshland');
    const silent = activateWorld(ID.marsh, toasts);
    await sleep(20);
    land();
    await download;
    await sleep(20);
    shell.answer('Marshland');
    expect(await within(silent)).toBe(true);
    expect(open()).toBe(ID.marsh);
  });

  it('taken off the list while its drive is silent, it ends with no word', async () => {
    shell.silence('Marshland');
    const silent = activateWorld(ID.marsh, toasts);
    await sleep(20);
    const reg = getState().registry;
    patchSlice('registry', { ...reg, worlds: reg.worlds.filter(w => w.id !== ID.marsh) });
    expect(await within(silent)).toBe(false);
    patchSlice('registry', reg);
    expect(said()).toEqual([]);
  });

  it('the world somebody is in, pressed again, ends the wait and stays', async () => {
    await activateWorld(ID.harrow, toasts);
    shell.silence('Marshland');
    const silent = activateWorld(ID.marsh, toasts);
    await sleep(20);
    expect(await within(activateWorld(ID.harrow, toasts))).toBe(true);
    expect(await within(silent)).toBe(false);
    shell.answer('Marshland');
    await sleep(50);
    expect(open()).toBe(ID.harrow);
    expect(names()).toEqual(['Someone of Harrow']);
  });

  it('says it was passed, never that it failed', async () => {
    shell.silence('Marshland');
    const passed = vi.fn(), unread = vi.fn();
    const silent = activateWorld(ID.marsh, toasts, { onPassed: passed, onUnread: unread });
    await sleep(20);
    await activateWorld(ID.fen, toasts);
    await silent;
    expect(passed).toHaveBeenCalledTimes(1);
    expect(unread).not.toHaveBeenCalled();
  });
});

describe('the flows round an open', () => {
  it('a folder just added stays on the list when another world is picked while its drive is silent', async () => {
    const { openPickedWorld } = await import('../../src/setup/world-doors');
    const { dir, vaultToken } = shell.folder('Added');
    dir.put('world.json', JSON.stringify({ id: '0190aaaa-0000-7000-8000-000000000009', name: 'Added' }));
    const picked = await (window as unknown as { __owShell: { vault: { rebuild(t: string): Promise<FileSystemDirectoryHandle> } } }).__owShell.vault.rebuild(vaultToken);
    const reg = getState().registry;
    const p = openPickedWorld(picked, toasts, { quiet: true });
    await until(() => getState().registry.worlds.length === reg.worlds.length + 1, 'on the list');
    shell.silence('Added');
    await sleep(0);
    await activateWorld(ID.fen, toasts);
    await within(p);
    shell.answer('Added');
    expect(getState().registry.worlds.map(w => w.name)).toContain('Added');
    expect(said()).toEqual([]);
  });

  it('the sidebar shows the list at the start while the restored drive is silent, whatever it showed last', async () => {
    const { mountSidebar } = await import('../../src/sidebar/sidebar');
    unmount();
    document.getElementById('side')!.innerHTML = '<div id="t"></div><div id="c"></div><div id="f"></div>';
    const el = (id: string) => document.getElementById(id)!;
    patchSlice('ui', { ...getState().ui, sidebarMode: 'elements' });
    shell.silence('Marshland');
    const restored = start(ID.marsh);
    unmount = mountSidebar({ toggle: el('t'), content: el('c'), footer: el('f'), toasts, onResetLayout: () => {} });
    await until(() => !!row(ID.fen), 'the list', 1000);
    expect(el('t').querySelector('.active')!.textContent).toBe('Worlds');
    shell.answer('Marshland');
    expect(await within(restored)).toBe(true);
    // the person's own choice again, once the world is open
    expect(row(ID.fen)).toBeNull();
    expect(getState().ui.sidebarMode).toBe('elements');
    patchSlice('ui', { ...getState().ui, sidebarMode: 'worlds' });
  });
});

describe('what asks nothing first', () => {
  // What is queued right after the press runs behind the open: by then no pick is pending.
  const queuedBehind = async (id: string): Promise<boolean> => {
    const { enqueueActivationTask, pickPending } = await import('../../src/core/activation-chain');
    const p = activateWorld(id, toasts);
    const behind = await enqueueActivationTask(async () => !pickPending());
    await p;
    return behind;
  };

  it('the web, and a world kept inside the app: the open takes its turn at the press', async () => {
    const reg = getState().registry;
    patchSlice('registry', { ...reg, worlds: reg.worlds.map(w => (w.id === ID.marsh ? { ...w, where: 'browser' } : w)) } as never);
    expect(await queuedBehind(ID.marsh)).toBe(true);
    expect(await queuedBehind(ID.fen)).toBe(false); // a folder in the app asks its drive first
    vi.stubEnv('VITE_ATLAS_SHELL', '');
    expect(await queuedBehind(ID.harrow)).toBe(true);
  });

  it('the question is one look-up at the disk, and nothing is read or written', async () => {
    shell.silence('Marshland');
    void activateWorld(ID.marsh, toasts);
    await sleep(30);
    expect(shell.asked('Marshland')).toEqual(['fs_child']);
  });
});

describe('what a person sees while a drive is waited for', () => {
  it('a slow drive: its row says it is opening, then one line names the drive; both go when it opens', async () => {
    await activateWorld(ID.harrow, toasts);
    shell.silence('Marshland');
    press(ID.marsh);
    await until(() => row(ID.marsh).textContent!.includes('opening…'), 'the row says so', 1000);
    expect(row(ID.fen).textContent).not.toContain('opening…');
    expect(said()).toEqual([]);
    await until(() => said().length > 0, 'the line', 2500);
    expect(said()).toEqual([WAITING]);
    // Pressed again by somebody who lost patience: the one line stays.
    press(ID.marsh);
    await sleep(30);
    expect(said()).toEqual([WAITING]);
    expect(row(ID.marsh).textContent).toContain('opening…');
    shell.answer('Marshland');
    await until(() => open() === ID.marsh && names().length === 1, 'it opens');
    expect(said()).toEqual([]);
    expect(row(ID.marsh).textContent).not.toContain('opening…');
  });

  it('both go at once when another world is picked', async () => {
    shell.silence('Marshland');
    void start(ID.marsh);
    await until(() => said().includes(WAITING), 'the line at the start', 2500);
    press(ID.fen);
    await until(() => said().length === 0, 'the line gone', 200);
    expect(row(ID.marsh).textContent).not.toContain('opening…');
    await until(() => open() === ID.fen, 'the other world open');
  });

  it('a healthy folder shows neither', async () => {
    const seen: string[] = [];
    const watch = new MutationObserver(() => { if (document.body.textContent!.includes('opening…')) seen.push('row'); if (said().length) seen.push(...said()); });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    try {
      for (const id of [ID.harrow, ID.marsh, ID.fen, ID.harrow]) expect(await activateWorld(id, toasts)).toBe(true);
    } finally { watch.disconnect(); }
    expect(seen).toEqual([]);
  });
});
