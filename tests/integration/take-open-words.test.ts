/**
 * After a take's answer, the bytes door speaks the take's words: the success
 * line and the move's dialog show the shown name (cut, quote marks plain,
 * bidi-isolated), never the world's whole name; a lost registry save speaks of
 * the link, never a world file. The world keeps its own name.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import { FakeDirHandle } from '../fixtures/fake-fs';
import { BROWSER_HOME, setOpfsRootForTests } from '../../src/core/browser-worlds';
import { allLandings } from '../../src/store/land-behind';
import { takeName } from '../../src/core/take-capture';
import type { ToastManager } from '../../src/ui/toast-manager';

vi.mock('../../src/sidebar/worlds-sidebar', () => ({ activateWorld: async () => true }));
const moves: Array<{ name: string; lines: unknown }> = [];
vi.mock('../../src/ui/move-browser-world-modal', () => ({
  MoveBrowserWorldModal: class {
    constructor(private readonly w: { name: string }) {}
    async start(_home: unknown, lines: unknown): Promise<boolean> { moves.push({ name: this.w.name, lines }); return true; }
  },
}));
vi.mock('../../src/core/capabilities', async (orig) => ({
  ...(await orig<typeof import('../../src/core/capabilities')>()),
  opfsStatus: async () => 'ok',
}));
let saveFails = false;
vi.mock('../../src/registry/registry', async (orig) => {
  const real = await orig<typeof import('../../src/registry/registry')>();
  return { ...real, saveRegistry: (...a: Parameters<typeof real.saveRegistry>) => (saveFails ? false : real.saveRegistry(...a)) };
});

const { openWorldBytes, TAKE_WORDS } = await import('../../src/ui/open-world-file');
const { TAKE_LIMITS } = await import('../../src/setup/take-door');

const LONG = 'The "Reach" of ' + 'x'.repeat(200);
const zip = (name: string) => zipSync({
  'w/world.json': strToU8(JSON.stringify({ id: '0192a000-aaaa-7bbb-8ccc-000000000001', name })),
  'w/elements/character/ana--000000a1.json': strToU8(JSON.stringify({ id: '0192a000-aaaa-7bbb-8ccc-0000000000a1', name: 'Ana' })),
});
const fakeToasts = () => ({ info: vi.fn(), error: vi.fn(), success: vi.fn(), show: vi.fn(), problem: vi.fn(), dismiss: vi.fn() });
const all = (t: ReturnType<typeof fakeToasts>) => [...t.info.mock.calls, ...t.error.mock.calls, ...t.success.mock.calls, ...t.show.mock.calls]
  .map(c => c[0] as string).concat(t.problem.mock.calls.map(c => (c[0] as { sentence: string }).sentence));

beforeEach(async () => {
  const opfs = new FakeDirHandle('opfs');
  await opfs.getDirectoryHandle(BROWSER_HOME, { create: true });
  setOpfsRootForTests(async () => opfs as unknown as FileSystemDirectoryHandle);
  patchSlice('registry', defaultRegistry());
  saveFails = false;
  moves.length = 0;
});
afterEach(async () => {
  await Promise.all(allLandings().map(l => l.landed.catch(() => {})));
  setOpfsRootForTests(null);
});

describe('the bytes door in the take\'s words', () => {
  it('the success line shows the shown name, as the file door words it; the world keeps its name', async () => {
    const t = fakeToasts();
    await openWorldBytes(async () => zip(LONG), t as unknown as ToastManager, TAKE_WORDS, undefined, { readLimits: TAKE_LIMITS, fresh: true, where: 'browser' });
    expect(t.success.mock.calls.map(c => c[0])).toEqual([`Opened "${takeName(LONG)}" from the link. It lives in this browser, as a new world of your own.`]);
    expect(takeName(LONG)).not.toContain('"');
    expect(getState().registry.worlds[0].name).toBe(LONG);
  });

  it('a folder answer: the move\'s dialog is given the shown name', async () => {
    const t = fakeToasts();
    const home = { kind: 'directory', name: 'onlyworlds-atlas' } as unknown as FileSystemDirectoryHandle;
    await openWorldBytes(async () => zip(LONG), t as unknown as ToastManager, TAKE_WORDS, undefined, { readLimits: TAKE_LIMITS, fresh: true, where: { home, hint: 'Docs/onlyworlds-atlas' } });
    expect(moves).toHaveLength(1);
    expect(moves[0].lines).toEqual({ shownName: takeName(LONG) });
    expect(moves[0].name).toBe(LONG);
  });

  it('a lost registry save speaks of the link, never a world file, and keeps nothing', async () => {
    saveFails = true;
    const t = fakeToasts();
    await openWorldBytes(async () => zip('Alpha'), t as unknown as ToastManager, TAKE_WORDS, undefined, { readLimits: TAKE_LIMITS, fresh: true, where: 'browser' });
    const said = all(t);
    expect(said.some(l => /the world from the link was not opened/.test(l))).toBe(true);
    expect(said.some(l => /world file|the file/.test(l))).toBe(false);
    expect(getState().registry.worlds).toHaveLength(0);
  });

  it('words with no shown rule (the file door, the demo) say the world\'s name as it is', async () => {
    const t = fakeToasts();
    const plain = { ...TAKE_WORDS, shown: undefined, opened: (n: string) => n };
    await openWorldBytes(async () => zip(LONG), t as unknown as ToastManager, plain, undefined, { fresh: true, where: 'browser' });
    expect(t.success.mock.calls.map(c => c[0])).toEqual([LONG]);
  });

  it('the opening line is taken down once the open has its outcome, never left under it', async () => {
    const t = fakeToasts();
    await openWorldBytes(async () => zip(LONG), t as unknown as ToastManager, TAKE_WORDS, undefined, { readLimits: TAKE_LIMITS, fresh: true, where: 'browser' });
    const opening = t.show.mock.calls.find(c => c[0] === TAKE_WORDS.opening);
    expect(opening?.[3]).toEqual({ dedupeKey: expect.any(String) });
    const key = (opening![3] as { dedupeKey: string }).dedupeKey;
    expect(t.dismiss.mock.calls).toEqual([[key]]);
    expect(t.dismiss.mock.invocationCallOrder[0]).toBeGreaterThan(t.success.mock.invocationCallOrder[0]);
  });
});
