/**
 * The app: a public world's copy that is already here, and was moved to a folder since, opens like any
 * folder world, so its drive may keep it waiting. The page's cover is off by then.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import { saveRegistry } from '../../src/registry/registry';
import type { ToastManager } from '../../src/ui/toast-manager';

const covered: boolean[] = [];
/** Shown: a cover that closes loses `visible` at once and leaves the page a moment later. */
const cover = () => document.querySelector('.atlas-loading-overlay.visible') !== null;
vi.mock('../../src/core/capabilities', async orig => ({ ...(await orig<typeof import('../../src/core/capabilities')>()), opfsStatus: async () => 'ok' }));
vi.mock('../../src/setup/demo-copy', async orig => ({
  ...(await orig<typeof import('../../src/setup/demo-copy')>()),
  buildWorldFiles: async () => { covered.push(cover()); return { kind: 'files', world: {} }; },
}));
vi.mock('../../src/setup/world-file-open', () => ({ openWorldFiles: async () => ({ kind: 'already', worldId: 'moved' }) }));
vi.mock('../../src/sidebar/worlds-sidebar', () => ({ activateWorld: async () => { covered.push(cover()); return false; } }));

afterEach(() => { vi.unstubAllEnvs(); });

it('the cover is taken off before the drive is asked', async () => {
  vi.stubEnv('VITE_ATLAS_SHELL', '1');
  const { openPublicCopy } = await import('../../src/setup/public-door');
  patchSlice('registry', { ...getState().registry, worlds: [{ id: 'moved', name: 'Marshland', state: 'local-only', folder: { handle_key: 'k', folder_name: 'Marshland' } }] } as never);
  saveRegistry(getState().registry);
  await openPublicCopy('721d154b-43f3-4cc1-b7b4-7ea2b83c401e', 'Marshland', { info: vi.fn(), error: vi.fn(), success: vi.fn(), show: vi.fn() } as unknown as ToastManager, { token: null } as never);
  expect(covered).toEqual([true, false]);
});
