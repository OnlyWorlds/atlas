/**
 * "Forget world (keep folder)" where a text of the writing room waits (1.152.1): it is in this browser alone, so the
 * question names its scene and offers it to be copied, and once the world is removed it goes with it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetRecordsForTests, keepMine, sceneRecord, waitingIn } from '../../src/core/scene-record';
import { getState, patchSlice } from '../../src/core/state';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { wireWorldTab } from '../../src/middle/settings-world';
import type { ToastManager } from '../../src/ui/toast-manager';

vi.mock('../../src/store/handle-vault', async (orig) => ({ ...(await orig<typeof import('../../src/store/handle-vault')>()), deleteHandle: vi.fn(async () => {}) }));

const world = { id: 'w-1', name: 'Harbour', state: 'local-only', created_at: '2026-01-01T00:00:00.000Z', folder: { handle_key: 'world-w-1', folder_name: 'harbour' } } as WorldRegistryEntry;
const toasts = { info() {}, error() {}, success() {}, warning() {} } as unknown as ToastManager;
const wait = (id: string, markdown: string) => keepMine(sceneRecord('w-1', id), { markdown, json: null });
const modal = () => document.querySelector<HTMLElement>('[data-modal="remove-waiting"]');
const press = (act: string) => modal()!.querySelector<HTMLButtonElement>(`[data-action="${act}"]`)!;
const ask = () => { document.querySelector<HTMLButtonElement>('.atlas-settings button')!.click(); };
const worlds = () => getState().registry.worlds.length;
let copied: string[];

beforeEach(() => {
  localStorage.clear();
  forgetRecordsForTests();
  copied = [];
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { copied.push(t); } }, configurable: true });
  patchSlice('registry', { ...defaultRegistry(), worlds: [world] });
  patchSlice('data', { elements: [{ id: 'a', type: 'narrative', name: 'The <b>crossing</b>' }, { id: 'b', type: 'narrative', name: 'The far shore' }], loading: false } as never);
  document.body.innerHTML = '<div class="atlas-settings"><button data-action="delete-world"></button></div>';
  wireWorldTab(world, toasts);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false } as never);
});

describe('a world removed while a text waits in it', () => {
  it('is asked about with the scene\'s name and the text to copy, and Cancel or Escape keeps both', async () => {
    const plain = vi.spyOn(window, 'confirm');
    wait('a', 'My text.');
    ask();
    expect([...modal()!.querySelectorAll('p')].map(p => p.textContent)).toEqual([
      'A text of yours waits in The <b>crossing</b>. It is not in the world\'s folder, and it goes with the world.',
      'The folder on disk is not deleted. You can open it again any time.',
    ]);
    expect(document.activeElement).toBe(press('cancel'));
    press('copy').click();
    await vi.waitFor(() => expect(press('copy').textContent).toBe('Copied'));
    expect(copied).toEqual(['My text.']);
    press('cancel').click();
    await Promise.resolve();
    ask();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise(r => setTimeout(r, 20));
    expect([modal(), worlds(), waitingIn('w-1').length, plain.mock.calls.length]).toEqual([null, 1, 1, 0]);
  });

  it('names each of several, one out of the list too, and Remove takes them with the world', async () => {
    wait('a', 'One.');
    wait('b', 'Two.');
    wait('gone', 'Three.');
    ask();
    expect(modal()!.querySelector('p')!.textContent).toBe('Texts of yours wait in The <b>crossing</b>, The far shore and a narrative that is not in the list. They are not in the world\'s folder, and they go with the world.');
    press('copy').click();
    await vi.waitFor(() => expect(copied[0]).toContain('# The far shore\n\nTwo.'));
    press('remove').click();
    await vi.waitFor(() => expect(worlds()).toBe(0));
    expect([waitingIn('w-1'), Object.keys(localStorage).filter(k => k.startsWith('atlas_scene'))]).toEqual([[], []]);
  });

  it('asks as it always did where nothing waits', async () => {
    const plain = vi.spyOn(window, 'confirm').mockReturnValue(false);
    ask();
    expect([plain.mock.calls.length, modal(), worlds()]).toEqual([1, null, 1]);
  });
});
