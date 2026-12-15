/**
 * The take door before the question: when the world reader's code does not
 * load (a tab older than a deploy), the door says the same sentence of its own
 * as after the answer, asks nothing and keeps nothing: the link is not used up
 * without a word.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import type { ToastManager } from '../../src/ui/toast-manager';

vi.mock('../../src/store/world-file', () => {
  throw new Error('Failed to fetch dynamically imported module');
});
const openWorldBytes = vi.fn(async () => {});
vi.mock('../../src/ui/open-world-file', () => ({ openWorldBytes: (...a: unknown[]) => openWorldBytes(...(a as [])), TAKE_WORDS: {} }));
vi.mock('../../src/core/capabilities', async (orig) => ({
  ...(await orig<typeof import('../../src/core/capabilities')>()),
  opfsStatus: async () => 'ok',
}));

const { runTake, TAKE_NOT_LOADED_LINE } = await import('../../src/setup/take-door');

beforeEach(() => {
  patchSlice('registry', defaultRegistry());
  localStorage.clear();
});
afterEach(() => { document.body.innerHTML = ''; });

describe('the read before the question', () => {
  it('a reader chunk that does not load is said in the door\'s own words; nothing asked, nothing kept', async () => {
    const toasts = { info: vi.fn(), error: vi.fn(), success: vi.fn(), show: vi.fn() };
    await runTake({ kind: 'world', payload: 'UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA' }, toasts as unknown as ToastManager);
    expect(toasts.error.mock.calls.map(c => c[0])).toEqual([TAKE_NOT_LOADED_LINE]);
    expect(toasts.info).not.toHaveBeenCalled();
    expect(document.querySelector('[data-modal="take-ask"], [data-modal="where-ask"]')).toBeNull();
    expect(openWorldBytes).not.toHaveBeenCalled();
  });
});
