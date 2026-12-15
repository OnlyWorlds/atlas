/**
 * `askWhereWithHome` as a take link asks it: a line above the choice, set as
 * text; put down by a real move of the address, the tour's start or the
 * caller's signal, and said apart from a Cancel; and the folder answer with no
 * home folder set, which asks for one and hands the home folder back writable.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { patchSlice } from '../../src/core/state';
import { defaultRegistry } from '../../src/core/types';
import { askWhereWithHome, WHERE_PUT_DOWN } from '../../src/ui/where-choice';
import { TOUR_STARTED_EVENT } from '../../src/tour/tour-flag';
import type { ToastManager } from '../../src/ui/toast-manager';

const ensureAtlasRoot = vi.fn(async () => {
  patchSlice('atlasRoot', { folderName: 'onlyworlds-atlas', pathHint: 'Docs/onlyworlds-atlas' });
  return true;
});
vi.mock('../../src/setup/world-doors', () => ({ ensureAtlasRoot: (...a: unknown[]) => ensureAtlasRoot(...(a as [])) }));
const HOME = { kind: 'directory', name: 'onlyworlds-atlas' } as unknown as FileSystemDirectoryHandle;
const ensureWritable = vi.fn(async () => true);
vi.mock('../../src/store/handle-vault', () => ({
  loadHandle: async () => HOME,
  ensureWritable: (...a: unknown[]) => ensureWritable(...(a as [])),
}));

const toasts = { info: () => {}, error: () => {}, success: () => {} } as unknown as ToastManager;
const up = () => document.querySelector<HTMLElement>('[data-modal="where-ask"]');
const HOSTILE = 'Reach <img src=x onerror="alert(1)">';

beforeEach(() => {
  (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker = () => undefined;
  (navigator as unknown as { storage: unknown }).storage = { persist: () => new Promise(() => {}) };
  patchSlice('atlasRoot', null);
  patchSlice('registry', defaultRegistry());
  localStorage.clear();
  window.location.hash = '#/';
  ensureAtlasRoot.mockClear();
  ensureWritable.mockClear();
});
afterEach(() => {
  delete (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker;
  delete (navigator as unknown as { storage?: unknown }).storage;
  document.body.innerHTML = '';
});

describe('askWhereWithHome from a take link', () => {
  it('says its line above the choice as text, and the title as text', async () => {
    const answer = askWhereWithHome({ title: HOSTILE, action: 'Open it', purpose: 'p', toasts, line: `A link carries a world named "${HOSTILE}".`, putDownOnMove: true });
    await Promise.resolve();
    const line = up()!.querySelector('[data-role="where-line"]')!;
    expect(line.textContent).toBe(`A link carries a world named "${HOSTILE}".`);
    expect(up()!.querySelector('.atlas-modal-title')!.textContent).toBe(HOSTILE);
    expect(up()!.querySelector('img')).toBeNull();
    up()!.querySelector<HTMLButtonElement>('[data-action="cancel"]')!.click();
    expect(await answer).toBeNull();
  });

  it('without a line, no line is drawn', async () => {
    void askWhereWithHome({ title: 'Open a world file', action: 'Open it', purpose: 'p', toasts });
    await Promise.resolve();
    expect(up()!.querySelector('[data-role="where-line"]')).toBeNull();
  });

  it('a Cancel is null; a real move of the address is a put-down', async () => {
    const cancelled = askWhereWithHome({ title: 'W', action: 'Open it', purpose: 'p', toasts, putDownOnMove: true });
    await Promise.resolve();
    up()!.querySelector<HTMLButtonElement>('[data-action="cancel"]')!.click();
    expect(await cancelled).toBeNull();

    const moved = askWhereWithHome({ title: 'W', action: 'Open it', purpose: 'p', toasts, putDownOnMove: true });
    await Promise.resolve();
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(up()).not.toBeNull();
    window.location.hash = '#/settings/general';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(await moved).toBe(WHERE_PUT_DOWN);
    expect(up()).toBeNull();
  });

  it('Escape is a Cancel, not a put-down', async () => {
    const answer = askWhereWithHome({ title: 'W', action: 'Open it', purpose: 'p', toasts, putDownOnMove: true });
    await Promise.resolve();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await answer).toBeNull();
  });

  it('the tour\'s start and the caller\'s signal each put it down', async () => {
    const toured = askWhereWithHome({ title: 'W', action: 'Open it', purpose: 'p', toasts, putDownOnMove: true });
    await Promise.resolve();
    document.dispatchEvent(new CustomEvent(TOUR_STARTED_EVENT));
    expect(await toured).toBe(WHERE_PUT_DOWN);

    const stop = new AbortController();
    const signalled = askWhereWithHome({ title: 'W', action: 'Open it', purpose: 'p', toasts, putDownOnMove: true, signal: stop.signal });
    await Promise.resolve();
    expect(up()).not.toBeNull();
    stop.abort();
    expect(await signalled).toBe(WHERE_PUT_DOWN);
    expect(up()).toBeNull();
  });

  it('the folder answer with no home folder set asks for one, then hands it back writable', async () => {
    const answer = askWhereWithHome({ title: 'W', action: 'Open it', purpose: 'Opening a world from a link puts it in a new folder.', toasts, putDownOnMove: true });
    await Promise.resolve();
    const folder = up()!.querySelector<HTMLInputElement>('input[name="where"][value="folder"]')!;
    expect(folder.checked).toBe(false);
    folder.checked = true;
    up()!.querySelector<HTMLButtonElement>('[data-action="go"]')!.click();
    expect(await answer).toEqual({ where: 'folder', home: HOME, hint: 'Docs/onlyworlds-atlas' });
    expect(ensureAtlasRoot).toHaveBeenCalledTimes(1);
    expect(ensureAtlasRoot.mock.calls[0]).toEqual([toasts, 'Opening a world from a link puts it in a new folder.']);
    expect(ensureWritable).toHaveBeenCalledWith(HOME);
    expect(up()).toBeNull();
  });

  it('the folder answer whose home-folder step is cancelled stays on the question', async () => {
    ensureAtlasRoot.mockImplementationOnce(async () => false);
    const answer = askWhereWithHome({ title: 'W', action: 'Open it', purpose: 'p', toasts, putDownOnMove: true });
    await Promise.resolve();
    up()!.querySelector<HTMLInputElement>('input[name="where"][value="folder"]')!.checked = true;
    up()!.querySelector<HTMLButtonElement>('[data-action="go"]')!.click();
    await vi.waitFor(() => expect(ensureAtlasRoot).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(up()).not.toBeNull();
    expect(ensureWritable).not.toHaveBeenCalled();
    up()!.querySelector<HTMLButtonElement>('[data-action="cancel"]')!.click();
    expect(await answer).toBeNull();
  });
});
