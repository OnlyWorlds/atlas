/**
 * A pick that fails leaves the world the person was on as it was (1.125.9). A pick empties the element
 * list, the selection, the lenses and the world's styles at once, so the switch feels instant; every way
 * the pick can fail then puts the prior world back: its list and styles read again from its own store, its
 * selection and lenses, a store parked for the switch taken back. Found on master: pick w2, refuse its
 * folder's permission, and w1 showed 0 elements until the page was reloaded. Once the picked world's store
 * has taken the prior one's place, a later throw leaves the person in the picked world.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { patchActiveMeta, patchSlice, getState, subscribe } from '../../src/core/state';
import { installWorldPrefsSync, __resetWorldPrefsForTests } from '../../src/core/world-prefs';
import { deleteWorldEntry } from '../../src/registry/registry';
import { defaultRegistry } from '../../src/core/types';
import { EMPTY_STYLES } from '../../src/core/world-styles';
import { setActiveStore, clearParkedStores, evictParkedStore, getActiveStore, takeParkedStore } from '../../src/core/active-store';

const refuse = new Set<string>();
const failOpen = new Set<string>();
const lockHeld = new Set<string>();
const slow = new Set<string>();
const failMeta = new Set<string>();
const failRead = new Set<string>();
const slowRead = new Set<string>();
const readError = { name: 'InvalidStateError' };
/** Run once, as the named store begins to close. */
const atClose = new Map<string, () => void>();
const flags = { throwAttach: false, unparkRefused: false, unparkFails: null as unknown };
const opened: Array<{ handleName: string; closed: boolean }> = [];
/** A folder whose leave is being asked for until the test says so: `asked` once the open has come to it. */
const gates = new Map<string, { asked: Promise<void>; come: () => void; open: () => void; opened: Promise<void> }>();
function gate(name: string) {
  let come!: () => void, open!: () => void;
  const g = { asked: new Promise<void>(r => { come = r; }), opened: new Promise<void>(r => { open = r; }), come: () => come(), open: () => open() };
  gates.set(name, g);
  return g;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

vi.mock('../../src/store/handle-vault', () => ({
  storeHandle: async () => {},
  loadHandle: async (key: string) => ({ kind: 'directory', name: key }),
  ensureWritable: async (h: { name: string }) => { if (slow.has(h.name)) await sleep(15); const g = gates.get(h.name); if (g) { g.come(); await g.opened; } return !refuse.has(h.name); },
  queryWritable: async (h: { name: string }) => !refuse.has(h.name),
  deleteHandle: async () => {},
}));

vi.mock('../../src/store/folder-store-fs', async (importActual) => {
  const actual = await importActual<typeof import('../../src/store/folder-store-fs')>();
  const { MockFolderStore } = await import('../fixtures/mock-folder-store');
  class ParkingStore extends MockFolderStore {
    parked = false;
    closed = false;
    handleName = '';
    constructor(private readonly o: { forceTakeLock?: boolean } = {}) { super(); }
    async open(handle: unknown): Promise<void> {
      const name = (handle as { name?: string } | null)?.name ?? '';
      if (failOpen.has(name)) throw new Error('the open failed');
      if (lockHeld.has(name) && !this.o.forceTakeLock) {
        throw new actual.ELockHeld({ tab_id: 'other', last_heartbeat: new Date().toISOString() } as never);
      }
      this.handleName = name;
      opened.push(this);
      await super.open(handle as never);
    }
    async close(): Promise<void> {
      const then = atClose.get(this.handleName);
      atClose.delete(this.handleName);
      if (then) { then(); await sleep(5); }
      this.closed = true;
      await super.close();
    }
    async readWorldMeta(opts?: { strict?: boolean }) {
      if (failMeta.has(this.handleName)) throw new Error('a read nothing expected to fail');
      return super.readWorldMeta(opts);
    }
    async listElements(...a: Parameters<InstanceType<typeof MockFolderStore>['listElements']>) {
      if (slowRead.has(this.handleName)) await sleep(20);
      if (failRead.has(this.handleName)) throw new DOMException('a directory would not list', readError.name);
      return super.listElements(...a);
    }
    park(): void { this.parked = true; }
    async unpark(lost?: (err?: unknown) => void): Promise<boolean> {
      if (flags.unparkFails) { lost?.(flags.unparkFails === 'no lock' ? undefined : flags.unparkFails); return false; }
      if (flags.unparkRefused) return false;
      this.parked = false;
      return true;
    }
  }
  return { ...actual, FsFolderStore: ParkingStore };
});

vi.mock('../../src/sync/sync-attach', async (importActual) => {
  const actual = await importActual<typeof import('../../src/sync/sync-attach')>();
  return {
    ...actual,
    attachSyncEngine: (...args: Parameters<typeof actual.attachSyncEngine>) => {
      if (flags.throwAttach) throw new Error('a step after the picked world took its place');
      return actual.attachSyncEngine(...args);
    },
  };
});

import { activateWorld } from '../../src/sidebar/worlds-sidebar';

const toastStub = { error() {}, info() {}, success() {}, show() {}, problem() {} } as never;

function worldEntry(id: string, name: string) {
  return { id, name, state: 'local-only', folder: { handle_key: `k-${id}`, folder_name: `f-${id}` } } as never;
}

type Parking = {
  parked: boolean;
  closed: boolean;
  createElement: (t: string, d: object) => Promise<{ id: string }>;
  listElements: () => Promise<unknown[]>;
  writeStyles: (s: object) => Promise<void>;
};

const W1_STYLES = { ...EMPTY_STYLES, rules: [{ type: 'location', color: '#3b82f6' }] };

/** w1 open with one Character selected, a style rule and lenses of its own, on its writing room. */
async function openW1(): Promise<{ store: Parking; adaId: string }> {
  expect(await activateWorld('w1', toastStub)).toBe(true);
  const store = getActiveStore() as unknown as Parking;
  const ada = await store.createElement('character', { name: 'Ada' });
  await store.writeStyles(W1_STYLES);
  patchSlice('styles', W1_STYLES as never);
  patchSlice('data', { ...getState().data, elements: await store.listElements() as never });
  patchSlice('ui', { ...getState().ui, selectedElementId: ada.id, mutedTypes: ['location'] as never, hideRoom: false });
  window.location.hash = '#/w/w1/writing';
  return { store, adaId: ada.id };
}

function expectW1AsItWas(store: Parking, adaId: string): void {
  expect(getState().active?.worldId).toBe('w1');
  expect(getState().data.elements.map((e) => e.name)).toEqual(['Ada']);
  expect(getState().ui.selectedElementId).toBe(adaId);
  expect(getState().ui.mutedTypes).toEqual(['location']);
  expect(getState().ui.hideRoom).toBe(false);
  expect(getState().styles).toEqual(W1_STYLES);
  expect(window.location.hash).toBe('#/w/w1/writing');
  expect(getActiveStore()).toBe(store);
  expect(store.parked).toBe(false);
  expect(takeParkedStore('w1')).toBeNull();
}

beforeEach(() => {
  for (const s of [refuse, failOpen, lockHeld, slow, failMeta, failRead, slowRead]) s.clear();
  readError.name = 'InvalidStateError';
  atClose.clear();
  flags.throwAttach = false;
  flags.unparkRefused = false;
  flags.unparkFails = null;
  opened.length = 0;
  localStorage.clear();
  setActiveStore(null);
  clearParkedStores();
  patchSlice('active', null);
  patchSlice('data', { elements: [] });
  patchSlice('registry', {
    ...defaultRegistry(),
    worlds: [worldEntry('w1', 'World One'), worldEntry('w2', 'World Two')],
  });
  window.location.hash = '#/';
});

afterEach(() => { vi.restoreAllMocks(); });

describe('a failed pick leaves the prior world as it was', () => {
  it('the picked folder\'s permission refused (before the prior store is parked)', async () => {
    const { store, adaId } = await openW1();
    refuse.add('k-w2');
    expect(await activateWorld('w2', toastStub)).toBe(false);
    expectW1AsItWas(store, adaId);
  });

  it('the picked world\'s open fails (after the prior store is parked)', async () => {
    const { store, adaId } = await openW1();
    failOpen.add('k-w2');
    expect(await activateWorld('w2', toastStub)).toBe(false);
    expectW1AsItWas(store, adaId);
  });

  it('the picked world is open in another tab and the take-over is declined', async () => {
    const { store, adaId } = await openW1();
    lockHeld.add('k-w2');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(await activateWorld('w2', toastStub)).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    expectW1AsItWas(store, adaId);
  });

  it('a throw nothing catches, before the picked world takes its place: its store is closed too', async () => {
    const { store, adaId } = await openW1();
    failMeta.add('k-w2');
    expect(await activateWorld('w2', toastStub)).toBe(false);
    expectW1AsItWas(store, adaId);
    const w2 = opened.find((s) => s.handleName === 'k-w2');
    expect(w2?.closed).toBe(true);
  });

  it('a throw after the picked world took its place leaves the person there', async () => {
    const { store } = await openW1();
    flags.throwAttach = true;
    expect(await activateWorld('w2', toastStub)).toBe(false);
    expect(getState().active?.worldId).toBe('w2');
    expect(getActiveStore()).not.toBe(store);
    expect(window.location.hash).toBe('#/w/w2/writing');
    // The picked world's store is the active one now: it stays open.
    expect(opened.find((s) => s.handleName === 'k-w2')?.closed).toBe(false);
  });

  it('a pick from the first screen with nothing open: a failure goes back there, a later throw stays', async () => {
    failOpen.add('k-w2');
    expect(await activateWorld('w2', toastStub)).toBe(false);
    expect(window.location.hash).toBe('#/');
    expect(getActiveStore()).toBeNull();
    failOpen.clear();
    failMeta.add('k-w2');
    expect(await activateWorld('w2', toastStub)).toBe(false);
    expect(window.location.hash).toBe('#/');
    expect(opened.find((s) => s.handleName === 'k-w2')?.closed).toBe(true);
    failMeta.clear();
    flags.throwAttach = true;
    expect(await activateWorld('w2', toastStub)).toBe(false);
    expect(getState().active?.worldId).toBe('w2');
    expect(window.location.hash).toMatch(/^#\/w\/w2/);
  });

  it('a take-over accepted, then a throw before its store takes the place: that store is closed', async () => {
    const { store, adaId } = await openW1();
    lockHeld.add('k-w2');
    failMeta.add('k-w2');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    expect(await activateWorld('w2', toastStub)).toBe(false);
    expectW1AsItWas(store, adaId);
    expect(opened.filter((s) => s.handleName === 'k-w2').map((s) => s.closed)).toEqual([true]);
  });

  it('the prior world\'s own folder fails on the way back: said as that, never as another tab that has it', async () => {
    const { store } = await openW1();
    failOpen.add('k-w2');
    flags.unparkFails = new DOMException('gone', 'NotFoundError');
    const said: string[] = [];
    const toasts = { ...(toastStub as object), show: (line: string) => { said.push(line); }, problem: (p: { sentence: string }) => { said.push(p.sentence); } } as never;
    expect(await activateWorld('w2', toasts)).toBe(false);
    expect(getActiveStore()).toBeNull();
    expect(store.closed).toBe(true);
    expect(said.join(' | ')).not.toContain('may have it open now');
    expect(said.join(' | ')).toContain('going back to the world you were in');
  });

  it('its lock is gone and nobody is known to have it: closed here, and no other tab is named', async () => {
    await openW1();
    failOpen.add('k-w2');
    flags.unparkFails = 'no lock';
    const said: string[] = [];
    expect(await activateWorld('w2', { ...(toastStub as object), show: (line: string) => { said.push(line); } } as never)).toBe(false);
    expect(said).toContain('"World One" was closed here. Open it again to go on.');
    expect(getActiveStore()).toBeNull();
  });

  it('the prior world taken by another tab meanwhile is closed here and says so; a click opens it the ordinary way', async () => {
    const { store } = await openW1();
    failOpen.add('k-w2');
    flags.unparkRefused = true;
    const said: string[] = [];
    const toasts = { ...(toastStub as object), show: (line: string) => { said.push(line); } } as never;
    expect(await activateWorld('w2', toasts)).toBe(false);
    // Nothing here holds it open: no store an edit could write through into the other tab's files.
    expect(getActiveStore()).toBeNull();
    expect(getState().active).toBeNull();
    expect(window.location.hash).toBe('#/');
    expect(getState().data.elements).toEqual([]);
    expect(said).toContain('"World One" was closed here: another Atlas tab may have it open now. Open it again to take it back.');
    // Closed here, not parked: nothing keeps a handle into the other tab's folder.
    expect(store.closed).toBe(true);
    expect(takeParkedStore('w1')).toBeNull();
    // A click on it takes the ordinary path, not the already-open shortcut: a cold open meets the other tab's
    // lock, so the take-over is asked.
    lockHeld.add('k-w1');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(await activateWorld('w1', toastStub)).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(store.closed).toBe(true);
    expect(takeParkedStore('w1')).toBeNull();
    expect(getActiveStore()).toBeNull();
    // Taken back: a fresh store, this tab's.
    confirm.mockReturnValue(true);
    expect(await activateWorld('w1', toastStub)).toBe(true);
    expect(getState().active?.worldId).toBe('w1');
    expect(getActiveStore()).not.toBe(store);
  });

  it('a change of mind: the prior world picked again while the failing pick runs', async () => {
    const { store } = await openW1();
    refuse.add('k-w2');
    slow.add('k-w2');
    const p2 = activateWorld('w2', toastStub);
    await sleep(5); // inside w2's permission ask
    const p1 = activateWorld('w1', toastStub);
    expect(await p2).toBe(false);
    expect(await p1).toBe(true);
    expect(getState().data.elements.map((e) => e.name)).toEqual(['Ada']);
    expect(getState().active?.worldId).toBe('w1');
    expect(getActiveStore()).toBe(store);
    expect(store.parked).toBe(false);
  });

  it('a pick that succeeds still opens the new world empty of the old one', async () => {
    await openW1();
    expect(await activateWorld('w2', toastStub)).toBe(true);
    expect(getState().active?.worldId).toBe('w2');
    expect(getState().data.elements).toEqual([]);
    expect(getState().ui.selectedElementId).toBeNull();
  });
});

/**
 * A world whose files fail to be read is not open (conv. 205). It used to stay open with an empty list and no
 * word: its element's address said "This element is not in this world.", its Home that it held nothing.
 */
describe('a world whose files could not be read is not open', () => {
  type Said = { sentence: string; fixes: Array<{ label: string; run: () => unknown }> };
  function listening(): { toasts: never; said: Said[] } {
    const said: Said[] = [];
    const problem = (p: { sentence: string }, o: { fixes: Said['fixes'] }) => { said.push({ sentence: p.sentence, fixes: o.fixes }); };
    return { toasts: { ...(toastStub as object), problem } as never, said };
  }

  it('a pick: the prior world comes back, the person is told, and the retry opens the picked one', async () => {
    const { store, adaId } = await openW1();
    failRead.add('k-w2');
    const { toasts, said } = listening();
    expect(await activateWorld('w2', toasts)).toBe(false);
    expectW1AsItWas(store, adaId);
    expect(getState().registry.active_world_id).toBe('w1');
    expect(getState().data.loading).toBeFalsy();
    expect(opened.find((s) => s.handleName === 'k-w2')?.closed).toBe(true);
    expect(said).toHaveLength(1);
    expect(said[0].sentence).toContain('opening this world');
    failRead.clear();
    expect(said[0].fixes[0].label).toBe('Retry now');
    said[0].fixes[0].run();
    await vi.waitFor(() => expect(getState().active?.worldId).toBe('w2'));
  });

  it('at startup: no world stands open, the address stays, and the person is told though the open is silent', async () => {
    window.location.hash = '#/w/w2/element/e-1';
    failRead.add('k-w2');
    const { toasts, said } = listening();
    const boot = { silent: true, preserveSelection: true, permissionMode: 'query', sayLockHeld: true } as const;
    expect(await activateWorld('w2', toasts, boot)).toBe(false);
    expect(getState().active).toBeNull();
    expect(getActiveStore()).toBeNull();
    expect(getState().data.loading).toBeFalsy();
    expect(window.location.hash).toBe('#/w/w2/element/e-1');
    expect(said).toHaveLength(1);
    failRead.clear();
    said[0].fixes[0].run();
    await vi.waitFor(() => expect(getState().active?.worldId).toBe('w2'));
    expect(window.location.hash).toBe('#/w/w2/element/e-1');
  });

  it('the prior world fails its read too: it is closed, never left open on an empty list', async () => {
    const { store } = await openW1();
    failRead.add('k-w1');
    failRead.add('k-w2');
    const { toasts, said } = listening();
    expect(await activateWorld('w2', toasts)).toBe(false);
    expect(getState().active).toBeNull();
    expect(getActiveStore()).toBeNull();
    expect(store.closed).toBe(true);
    expect(window.location.hash).toBe('#/');
    expect(said.map((s) => s.sentence).join(' ')).toContain('going back to the world you were in');
    expect(said).toHaveLength(2);
  });

  it('while the prior world is read back it is said to be opening, never shown as a world that holds nothing', async () => {
    const { store, adaId } = await openW1();
    failRead.add('k-w2');
    slowRead.add('k-w1');
    const empty: string[] = [];
    const off = subscribe(() => {
      const s = getState();
      if (s.active && s.data.elements.length === 0 && !s.data.loading) empty.push(s.active.worldId);
    });
    expect(await activateWorld('w2', listening().toasts)).toBe(false);
    off();
    expect(empty).toEqual([]);
    expectW1AsItWas(store, adaId);
  });

  it('a read the browser broke off (AbortError) is said too, never taken for the person\'s own cancel', async () => {
    readError.name = 'AbortError';
    failRead.add('k-w2');
    const { toasts, said } = listening();
    expect(await activateWorld('w2', toasts)).toBe(false);
    expect(said).toHaveLength(1);
    expect(said[0].sentence).toContain('opening this world');
  });

  it('a prior world taken off the list meanwhile is not put back', async () => {
    const { store } = await openW1();
    failRead.add('k-w2');
    const pick = gate('k-w2');
    const { toasts, said } = listening();
    const p = activateWorld('w2', toasts);
    await pick.asked;
    patchSlice('registry', deleteWorldEntry(getState().registry, 'w1'));
    pick.open();
    expect(await p).toBe(false);
    evictParkedStore('w1');
    expect(getState().active).toBeNull();
    expect(getActiveStore()).toBeNull();
    expect(window.location.hash).toBe('#/');
    expect(said).toHaveLength(1);
    // Nor left running behind the screen: its store closed, its lock with it.
    expect(store.closed).toBe(true);
    expect(takeParkedStore('w1')).toBeNull();
  });

  /** A world made in this browser while a pick runs: that door is not on the activation chain. */
  async function madeMeanwhile(): Promise<string> {
    const { FakeDirHandle } = await import('../fixtures/fake-fs');
    const { setOpfsRootForTests } = await import('../../src/core/browser-worlds');
    const { createWorldInRoot } = await import('../../src/setup/atlas-root-flow');
    const root = new FakeDirHandle('opfs');
    setOpfsRootForTests(async () => root as unknown as FileSystemDirectoryHandle);
    const { entry } = await createWorldInRoot('Made Meanwhile', { where: 'browser' });
    expect(getState().active?.worldId).toBe(entry.id);
    return entry.id;
  }
  afterEach(async () => { (await import('../../src/core/browser-worlds')).setOpfsRootForTests(null); });

  it('a world made while the pick opened is never shown over the closed store of the one before', async () => {
    const { store } = await openW1();
    failRead.add('k-w2');
    const pick = gate('k-w2');
    const p = activateWorld('w2', listening().toasts);
    await pick.asked;
    const made = await madeMeanwhile();
    pick.open();
    expect(await p).toBe(false);
    expect(getState().active).toBeNull();
    expect(getActiveStore()).toBeNull();
    expect(window.location.hash).toBe('#/');
    expect(store.closed).toBe(true);
    // Whole, and opens from its row.
    expect(getState().registry.worlds.some((w) => w.id === made)).toBe(true);
  });

  for (const fails of [true, false]) {
    it(`a world made while the prior one is read back keeps the screen (that read ${fails ? 'failing' : 'succeeding'})`, async () => {
      await openW1();
      failRead.add('k-w2');
      slowRead.add('k-w1');
      const { toasts, said } = listening();
      const p = activateWorld('w2', toasts);
      await vi.waitFor(() => expect(opened.find((s) => s.handleName === 'k-w2')?.closed).toBe(true), { interval: 1 });
      await sleep(5);
      if (fails) failRead.add('k-w1');
      const made = await madeMeanwhile();
      const there = `#/w/${made}`;
      window.location.hash = there;
      expect(await p).toBe(false);
      expect(getState().active?.worldId).toBe(made);
      expect(getActiveStore()).not.toBeNull();
      expect(window.location.hash).toBe(there);
      expect(said.map((s) => s.sentence).join(' ')).not.toContain('going back');
    });
  }

  it('what was saved to the prior world during the pick stands when it comes back', async () => {
    await openW1();
    failRead.add('k-w2');
    slow.add('k-w2');
    const p = activateWorld('w2', toastStub);
    await sleep(5);
    patchActiveMeta('w1', { description: 'written meanwhile' } as never);
    expect(await p).toBe(false);
    expect((getState().active?.meta as { description?: string }).description).toBe('written meanwhile');
  });

  it('Open a world folder keeps the row, so the retry it offers opens it', async () => {
    const { openPickedWorld } = await import('../../src/setup/world-doors');
    const { FakeDirHandle } = await import('../fixtures/fake-fs');
    const id = '0192a000-aaaa-7bbb-8ccc-00000000000f';
    const picked = new FakeDirHandle('picked-folder');
    picked.put('world.json', JSON.stringify({ id, name: 'Picked World' }));
    failRead.add(`world-${id}`);
    const { toasts, said } = listening();
    expect(await openPickedWorld(picked as never, toasts)).toBe(false);
    const row = getState().registry.worlds.find((w) => w.name === 'Picked World');
    expect(row).toBeDefined();
    failRead.clear();
    said[0].fixes[0].run();
    await vi.waitFor(() => expect(getState().active?.worldId).toBe(row!.id));
  });

  it('a kind with no retry of its own offers one all the same', async () => {
    const { showProblem } = await import('../../src/ui/problem-fixes');
    const { toasts, said } = listening();
    const gone = () => new DOMException('gone', 'NotFoundError');
    showProblem(gone(), { doing: 'opening this world', toasts, retry: () => {} });
    showProblem(gone(), { doing: 'opening this world', toasts, retry: () => {}, alwaysRetry: true });
    expect(said.map((s) => s.fixes.map((f) => f.label))).toEqual([[], ['Retry now']]);
  });
});

describe('one world\'s notes are never saved into another world\'s folder', () => {
  type Notes = { readWorldPrefs: () => Promise<{ notes?: unknown } | null> };
  const note = (id: string, notes: string) => {
    const reg = getState().registry;
    patchSlice('registry', { ...reg, worlds: reg.worlds.map((w) => (w.id === id ? { ...w, notes } : w)) } as never);
  };
  const notesIn = async (name: string) => JSON.stringify(await (opened.find((s) => s.handleName === name) as unknown as Notes).readWorldPrefs());
  let off = () => {};
  beforeEach(() => { __resetWorldPrefsForTests(); off = installWorldPrefsSync(); });
  afterEach(() => off());

  it('a note of the unread world, changed as its store closes', async () => {
    await openW1();
    failRead.add('k-w2');
    atClose.set('k-w2', () => note('w2', 'NOTES OF W2'));
    expect(await activateWorld('w2', toastStub)).toBe(false);
    await sleep(400);
    expect(await notesIn('k-w1')).not.toContain('NOTES OF W2');
  });

  it('a note of the prior world, changed while the picked one opens', async () => {
    await openW1();
    slow.add('k-w2');
    const p = activateWorld('w2', toastStub);
    await sleep(5);
    note('w1', 'NOTES OF W1');
    expect(await p).toBe(true);
    await sleep(400);
    expect(await notesIn('k-w2')).not.toContain('NOTES OF W1');
    expect(await notesIn('k-w1')).toContain('NOTES OF W1');
  });
});
