/**
 * The browser's own question about a folder ("Allow this site to edit files?") is said before the picker
 * opens: on the row that opens a world folder, and in the dialog that asks for the home folder. Somebody who
 * says no there is stuck, and until now Atlas named "Allow" only afterwards.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/core/capabilities', async (orig) => ({
  ...(await orig<typeof import('../../src/core/capabilities')>()),
  hasFolderMode: () => true,
  browserStorageDoorOpen: () => true,
}));

// jsdom draws no map: when Leaflet has loaded before the example page is left again, its circles find nothing to
// draw on and throw after the test has passed. Nothing here is about the map, so it gets one that does nothing.
vi.mock('leaflet', () => {
  const nothing: unknown = new Proxy(function () { /* any call, any name */ }, { get: (_, name) => (name === 'then' ? undefined : nothing), apply: () => nothing });
  return { default: nothing };
});

import { ensureAtlasRoot, openAddWorldChooser } from '../../src/setup/world-doors';
import { BROWSER_WILL_ASK, PICKER_CANCELLED_HINT } from '../../src/ui/directory-picker';
import { bringInWays } from '../../src/middle/home-guide';
import { isDemoMounted, mountDemo, unmountDemo } from '../../src/demo/demo-view';
import { toastManager } from '../../src/ui/toast-manager';
import { renderStorageTab } from '../../src/middle/settings-storage';
import { getState, patchSlice } from '../../src/core/state';

const toasts = { info: vi.fn(), error: vi.fn(), success: vi.fn() } as never;
afterEach(() => { document.body.innerHTML = ''; });

describe('before the browser asks about a folder', () => {
  it('names the button to choose, and why', () => {
    expect(BROWSER_WILL_ASK).toMatch(/Choose Allow/);
    expect(BROWSER_WILL_ASK).toMatch(/saves your world/);
  });

  it('the row that opens a world folder says it, and no other row', () => {
    openAddWorldChooser(toasts);
    const said = [...document.querySelectorAll('[data-choice]')].filter(r => r.textContent!.includes(BROWSER_WILL_ASK)).map(r => r.getAttribute('data-choice'));
    expect(said).toEqual(['open-folder']);
  });

  it('the dialog that asks for the home folder says it above its buttons', async () => {
    const answered = ensureAtlasRoot(toasts, 'To make a world.');
    const line = document.querySelector('[data-modal="home-folder"] [data-role="browser-asks"]')!;
    expect(line.textContent).toBe(BROWSER_WILL_ASK);
    expect(line.compareDocumentPosition(document.querySelector('[data-action="choose"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    document.querySelector<HTMLButtonElement>('[data-modal="home-folder"] [data-action="cancel"]')!.click();
    expect(await answered).toBe(false);
  });

  it('Home says it under Open a folder, and Ctrl+K goes by the row that does', async () => {
    expect(bringInWays('w', toasts).querySelector('[data-bring-action="folder"]')!.nextElementSibling!.textContent).toContain(BROWSER_WILL_ASK);
    openAddWorldChooser(toasts, 'open-folder');
    await Promise.resolve();
    expect(document.activeElement!.getAttribute('data-choice')).toBe('open-folder');
  });

  it('the example page says it above its button, and says so when no folder was picked', async () => {
    const pick = vi.fn(async () => null);
    (window as unknown as { __atlasTestApi?: unknown }).__atlasTestApi = { pickDirectory: pick };
    mountDemo();
    const button = document.querySelector<HTMLButtonElement>('[data-action="demo-exit-setup"]')!;
    expect(button.previousElementSibling!.textContent).toBe(BROWSER_WILL_ASK);
    const said = vi.spyOn(toastManager, 'info');
    button.click();
    await vi.waitFor(() => expect(said).toHaveBeenCalledWith(PICKER_CANCELLED_HINT));
    expect([pick.mock.calls.length, isDemoMounted()]).toEqual([1, true]);
    unmountDemo();
    delete (window as unknown as { __atlasTestApi?: unknown }).__atlasTestApi;
  });

  it('Settings says it beside every button that leads to a folder, set up or not', () => {
    const was = getState().atlasRoot;
    for (const root of [null, { folderName: 'OnlyWorlds' }]) {
      patchSlice('atlasRoot', root as never);
      const html = renderStorageTab(getState().registry);
      expect(html).toContain('data-action="change-atlas-root"');
      expect(html.split(BROWSER_WILL_ASK).length - 1, root ? 'a folder is set up' : 'none yet').toBe(1);
    }
    patchSlice('atlasRoot', was);
  });
});
