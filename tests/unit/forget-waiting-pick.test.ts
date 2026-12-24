/**
 * Forget everything while a pressed world still waits for its drive (the app): the pick ends before anything
 * is forgotten. A late answer would open the world and write the list of worlds back.
 */
import { afterEach, expect, it, vi } from 'vitest';

const order: string[] = [];
vi.mock('../../src/setup/atlas-root-flow', () => ({ releasePriorWorld: async () => {} }));
vi.mock('../../src/sync/sync-attach', () => ({ detachSyncEngine: () => {} }));
vi.mock('../../src/core/active-store', () => ({ evictParkedStore: () => {}, awaitEviction: async () => {} }));
vi.mock('../../src/setup/forget-browser', () => ({
  forgetInventory: () => ({ browserOnly: [], browserOnline: [], folderWorlds: 0, seatWorlds: 0, heldSeats: [] }),
  otherAtlasTabs: async () => 0,
  forgetEverything: async () => { order.push('forgotten'); },
}));

import { enqueueActivation, onNextPick } from '../../src/core/activation-chain';
import { ForgetBrowserModal } from '../../src/ui/forget-browser-modal';

afterEach(() => { document.body.innerHTML = ''; });

it('a pick that waits ends before the forget', async () => {
  const opened = vi.fn(async () => true);
  void enqueueActivation(opened, () => new Promise<boolean>(end => { onNextPick(() => { order.push('the pick ended'); end(false); }); }));
  new ForgetBrowserModal().open();
  const word = document.querySelector<HTMLInputElement>('input[name="confirm-word"]')!;
  word.value = 'forget';
  word.dispatchEvent(new Event('input'));
  document.querySelector<HTMLFormElement>('form[data-form="forget-browser"]')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await vi.waitFor(() => { expect(order).toContain('forgotten'); });
  expect(order).toEqual(['the pick ended', 'forgotten']);
  expect(opened).not.toHaveBeenCalled();
});
