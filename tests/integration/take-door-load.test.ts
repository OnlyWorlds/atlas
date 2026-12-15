/**
 * The take door after the answer: when the open's own code does not load (a
 * tab older than a deploy), the door says one sentence of its own and keeps
 * nothing, instead of dropping the world in silence after the person said Open.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import type { ToastManager } from '../../src/ui/toast-manager';

vi.mock('../../src/ui/open-world-file', () => {
  throw new Error('Failed to fetch dynamically imported module');
});
vi.mock('../../src/core/capabilities', async (orig) => ({
  ...(await orig<typeof import('../../src/core/capabilities')>()),
  opfsStatus: async () => 'ok',
}));

const { runTake, TAKE_NOT_LOADED_LINE } = await import('../../src/setup/take-door');

function b64u(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const zip = () => zipSync({ 'w/world.json': strToU8(JSON.stringify({ id: '0192a000-aaaa-7bbb-8ccc-000000000001', name: 'Alpha' })) });

beforeEach(() => {
  (navigator as unknown as { storage: unknown }).storage = { persist: () => new Promise(() => {}) };
  patchSlice('registry', defaultRegistry());
  localStorage.clear();
});
afterEach(() => {
  delete (navigator as unknown as { storage?: unknown }).storage;
  document.body.innerHTML = '';
});

describe('the open after the answer', () => {
  it('a chunk that does not load is said in the door\'s own words, and nothing is kept', async () => {
    const toasts = { info: vi.fn(), error: vi.fn(), success: vi.fn(), show: vi.fn() };
    const run = runTake({ kind: 'world', payload: b64u(zip()) }, toasts as unknown as ToastManager);
    await vi.waitFor(() => expect(document.querySelector('[data-modal="take-ask"]')).not.toBeNull());
    document.querySelector<HTMLButtonElement>('[data-modal="take-ask"] [data-action="open"]')!.click();
    await expect(run).resolves.toBeUndefined();
    expect(toasts.error.mock.calls.map(c => c[0])).toEqual([TAKE_NOT_LOADED_LINE]);
    expect(TAKE_NOT_LOADED_LINE).toBe('Atlas could not finish opening the world from the link. Reload Atlas, then open the link again from the page that made it.');
    expect(toasts.success).not.toHaveBeenCalled();
  });
});
