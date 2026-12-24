/**
 * The forget's own reload road (`ui/forget-browser-modal.ts`): a forget that
 * failed after the open world was left offers Reload in place of Cancel. In
 * the app, while a world still moves into its folder, that Reload asks first
 * (`core/move-hold.ts`): Wait reloads nothing, Reload anyway reloads.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/core/activation-chain', () => ({ nextActivationGen: () => 1, enqueueActivationTask: <T>(fn: () => Promise<T>) => fn() }));
vi.mock('../../src/setup/atlas-root-flow', () => ({ releasePriorWorld: async () => {} }));
vi.mock('../../src/sync/sync-attach', () => ({ detachSyncEngine: () => {} }));
vi.mock('../../src/core/active-store', () => ({ evictParkedStore: () => {}, awaitEviction: async () => {} }));
vi.mock('../../src/setup/forget-browser', () => ({
  forgetInventory: () => ({ browserOnly: [], browserOnline: [], folderWorlds: 0, seatWorlds: 0, heldSeats: [] }),
  otherAtlasTabs: async () => 0,
  forgetEverything: async () => { throw new Error('busy'); },
}));

import { ForgetBrowserModal } from '../../src/ui/forget-browser-modal';
import { holdLeaveWhileMoving, setAskReloadForTests } from '../../src/core/move-hold';

const tick = () => new Promise(r => setTimeout(r, 0));

describe('the app: the forget\'s Reload while a world moves into its folder', () => {
  const reloads = { n: 0 };
  beforeEach(() => {
    vi.stubEnv('VITE_ATLAS_SHELL', '1');
    reloads.n = 0;
    vi.stubGlobal('location', { ...window.location, reload: () => { reloads.n++; } });
  });
  afterEach(() => { setAskReloadForTests(null); vi.unstubAllEnvs(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('asks first: Wait reloads nothing, Reload anyway reloads', async () => {
    const answers: Array<(go: boolean) => void> = [];
    setAskReloadForTests(() => {
      let settle!: (go: boolean) => void;
      const answer = new Promise<boolean>(r => { settle = r; });
      answers.push(settle);
      return { answer, dismiss: () => settle(false) };
    });
    new ForgetBrowserModal().open();
    const word = document.querySelector<HTMLInputElement>('input[name="confirm-word"]')!;
    word.value = 'forget';
    word.dispatchEvent(new Event('input'));
    document.querySelector<HTMLFormElement>('form[data-form="forget-browser"]')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(document.querySelector('[data-action="cancel"]')?.textContent).toBe('Reload'));
    const reload = document.querySelector<HTMLButtonElement>('[data-action="cancel"]')!;

    const letGo = holdLeaveWhileMoving();
    reload.click();
    await tick();
    expect(answers).toHaveLength(1);
    answers[0](false);
    await tick();
    expect(reloads.n).toBe(0);
    reload.click();
    await tick();
    answers[1](true);
    await tick();
    expect(reloads.n).toBe(1);
    letGo();
    // no move: it reloads at once, asking nothing
    reload.click();
    await tick();
    expect(answers).toHaveLength(2);
    expect(reloads.n).toBe(2);
  });
});
