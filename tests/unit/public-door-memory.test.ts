/**
 * The public path where the browser keeps nothing (conv. 188): the ask says
 * that the world is gone with the tab, offers no sign-in that could not be
 * kept, and its Open neither asks the browser to keep storage nor takes a
 * lock; storage that filled up after an ordinary ask reads from memory too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openPublicCopy, publicAskLine, publicNotKeptLine, publicReadLine, runPublicDoor, type PublicDoorCtx } from '../../src/setup/public-door';
import { STORAGE_ANSWER_WAIT_MS } from '../../src/core/capabilities';
import { getState } from '../../src/core/state';
import { beginBootReconciliation } from '../../src/core/browser-home';
import { REGISTRY_STORAGE_KEY } from '../../src/core/constants';

const W = '721d154b-43f3-4cc1-b7b4-7ea2b83c401e';
const PERSON = '01a1b17c-0000-7000-8000-000000000001';
let status = 'refused';
let slow: Promise<void> | null = null;
vi.mock('../../src/core/capabilities', async orig => ({ ...(await orig<typeof import('../../src/core/capabilities')>()), opfsStatus: async () => { await slow; return status; } }));
let fails: unknown = null;
let keeps = false;
const kept = vi.fn(async () => ({ kind: 'copied', worldId: 'copy' }) as const);
vi.mock('../../src/setup/world-file-open', async orig => {
  const real = await orig<typeof import('../../src/setup/world-file-open')>();
  return { ...real, openWorldFiles: async (...a: Parameters<typeof real.openWorldFiles>) => { if (fails) throw fails; if (keeps) return kept(); return real.openWorldFiles(...a); } };
});
const activate = vi.fn(async (_id: string) => true);
vi.mock('../../src/sidebar/worlds-sidebar', () => ({ activateWorld: (id: string) => activate(id) }));

const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'Content-Type': 'application/json' } });
const fetch = vi.fn(async (input: RequestInfo | URL) => {
  const path = new URL(String(input)).pathname;
  if (path.replace(/\/$/, '').endsWith('/world')) return json({ id: W, name: 'Monte Cristo', updated_at: '2026-11-06T10:00:00Z', counts: { total: 1, types: { character: 1 } } });
  return json({ data: path.includes('/character') ? [{ id: PERSON, type: 'character', name: 'Edmond', created_at: '2026-11-06T10:00:00Z', updated_at: '2026-11-06T10:00:00Z' }] : [], has_more: false, next_cursor: null });
});
const toasts = () => ({ show: vi.fn(), info: vi.fn(), error: vi.fn(), success: vi.fn(), dismiss: vi.fn() });
const ctx = (token: string | null = null): PublicDoorCtx => ({
  token, saySignIn: vi.fn(), sayNotAmong: vi.fn(), openHere: vi.fn(async () => false),
  readerOpts: { fetch: fetch as unknown as typeof globalThis.fetch, sleep: async () => {} },
});
const card = () => document.querySelector<HTMLElement>('[data-modal="public-ask"]');
const memoryRow = () => getState().registry.worlds.find(w => w.id === `read-${W}`);
const persist = vi.fn(async () => true);
const request = vi.fn((_n: string, cb: () => Promise<unknown>) => cb());

beforeEach(() => {
  localStorage.clear();
  slow = null;
  fails = null;
  keeps = false;
  vi.clearAllMocks();
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { persist, getDirectory: () => Promise.reject(new DOMException('no', 'SecurityError')) } });
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
});
afterEach(async () => {
  card()?.querySelector<HTMLButtonElement>('[data-action="not-now"]')?.click();
  (await import('../../src/core/memory-world')).letMemoryWorldGo(`read-${W}`);
  for (const k of ['storage', 'locks']) delete (navigator as unknown as Record<string, unknown>)[k];
});

describe('the ask', () => {
  it.each([['refused', false], ['absent', false], ['full', true]])('storage %s: what Open does here, and no Sign in where no folder can keep a world', async (s, full) => {
    status = s;
    await runPublicDoor(W, toasts() as never, ctx());
    expect(card()?.querySelector('[data-role="line"]')?.textContent).toBe(publicReadLine('Monte Cristo', full));
    expect([...card()!.querySelectorAll('.atlas-modal-actions button')].map(b => b.textContent?.trim())).toEqual(['Not now', 'Open']);
  });
});

describe('storage that does not answer', () => {
  it('holds the ask up for a second and a half at most; it asks as in an ordinary window, and Open decides', async () => {
    status = 'refused';
    let answer = (): void => {};
    slow = new Promise<void>(r => { answer = r; });
    const began = performance.now();
    await runPublicDoor(W, toasts() as never, ctx());
    expect(performance.now() - began).toBeLessThan(STORAGE_ANSWER_WAIT_MS + 1_000);
    expect(card()?.querySelector('[data-role="line"]')?.textContent).toBe(publicAskLine('Monte Cristo'));
    // Still silent at Open: that counts as a no.
    const t = toasts();
    await openPublicCopy(W, 'Monte Cristo', t as never, ctx());
    expect(memoryRow()?.where).toBe('memory');
    expect(t.info.mock.calls.map(c => c[0])).toContain(publicNotKeptLine('Monte Cristo'));
    answer();
  }, 40_000);

  it('slow and not silent: Open waits for it, and the copy is kept as before', async () => {
    status = 'ok';
    slow = new Promise<void>(r => { setTimeout(r, 4_000); });
    keeps = true;
    const t = toasts();
    await openPublicCopy(W, 'Monte Cristo', t as never, ctx());
    expect(kept).toHaveBeenCalledTimes(1);
    expect(memoryRow()).toBeUndefined();
    expect(t.info.mock.calls.map(c => c[0])).not.toContain(publicNotKeptLine('Monte Cristo'));
  }, 40_000);

  it('a world the boot finds only after the ask opens as it is: no copy, none read from memory', async () => {
    for (const s of ['ok', 'refused']) {
      status = s;
      keeps = true;
      const settle = beginBootReconciliation();
      let found = false;
      const own = vi.fn(async () => found);
      const done = openPublicCopy(W, 'Monte Cristo', toasts() as never, { ...ctx(), openOwn: own });
      setTimeout(() => { found = true; settle(); }, 1_000);
      await done;
      expect(found).toBe(true);
      expect(kept).not.toHaveBeenCalled();
      expect(memoryRow()).toBeUndefined();
    }
  }, 40_000);
});

describe('Open', () => {
  it('holds the world in memory: no storage asked for, no lock, no saved row, no toast', async () => {
    status = 'refused';
    const t = toasts();
    await openPublicCopy(W, 'Monte Cristo', t as never, ctx(), undefined, true);
    expect(activate).toHaveBeenCalledWith(`read-${W}`);
    expect(memoryRow()).toMatchObject({ name: 'Monte Cristo', where: 'memory', state: 'local-only', copy_of: { world_id: W } });
    expect(persist).not.toHaveBeenCalled();
    expect(request.mock.calls.map(c => c[0]).filter(n => n.startsWith('atlas-public-copy'))).toEqual([]);
    expect(localStorage.getItem(REGISTRY_STORAGE_KEY)).toBeNull();
    for (const said of Object.values(t)) expect(said).not.toHaveBeenCalled();
  });

  it('storage that filled up after an ordinary ask: read from memory, never refused, and said', async () => {
    status = 'full';
    const t = toasts();
    await openPublicCopy(W, 'Monte Cristo', t as never, ctx());
    expect(memoryRow()?.where).toBe('memory');
    expect(t.info.mock.calls.map(c => c[0])).toContain(publicNotKeptLine('Monte Cristo'));
    expect(t.error).not.toHaveBeenCalled();
  });

  it('storage that says yes and fails under the write: the same', async () => {
    status = 'ok';
    fails = new DOMException('q', 'QuotaExceededError');
    const t = toasts();
    await openPublicCopy(W, 'Monte Cristo', t as never, ctx());
    expect(memoryRow()?.where).toBe('memory');
    expect(t.info.mock.calls.map(c => c[0])).toContain(publicNotKeptLine('Monte Cristo'));
    expect(t.error).not.toHaveBeenCalled();
  });

  it('what the ask said holds though storage works again: still memory', async () => {
    status = 'ok';
    await openPublicCopy(W, 'Monte Cristo', toasts() as never, ctx(), undefined, true);
    expect(memoryRow()?.where).toBe('memory');
  });

  it('one that does not open leaves nothing behind', async () => {
    status = 'refused';
    activate.mockResolvedValueOnce(false);
    await openPublicCopy(W, 'Monte Cristo', toasts() as never, ctx(), undefined, true);
    expect(memoryRow()).toBeUndefined();
  });
});
