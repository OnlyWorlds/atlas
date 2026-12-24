/**
 * The world's own text in the import's review, changed under it by a sync round or another tab: the block shows
 * the text as it is now, and a tick is only ever for a text that stood there (1.130.0).
 */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { FakeDirHandle } from '../fixtures/fake-fs';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { mountImportRoom } from '../../src/middle/import-room';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { ToastManager } from '../../src/ui/toast-manager';

const OLD = 'Old world text.', NEW = 'New world text.', HIS = 'His own fresh page.';
let store: FsFolderStore, room: HTMLElement, unmount: () => void, told: string[], tell: () => void;
const q = <T extends HTMLElement>(s: string): T => room.querySelector<T>(s)!;
const flat = (e: Element): string => e.textContent!.replace(/\s+/g, ' ').trim();
const tick = (): HTMLInputElement => q<HTMLInputElement>('[data-take]');
const description = async (): Promise<unknown> => (await store.readWorldMeta() as unknown as { description?: string }).description;

/** What a sync round leaves: the file and the page's own copy of it. */
async function changedElsewhere(): Promise<void> {
  await store.writeWorldMeta({ ...(await store.readWorldMeta()), description: HIS } as never);
  patchSlice('active', { ...getState().active!, meta: await store.readWorldMeta() } as never);
}
async function merge(): Promise<string> {
  const done = new Promise<void>(r => { tell = r; });
  q('[data-action="import"]').click();
  await done;
  return told.join(' ');
}

beforeEach(async () => {
  window.location.hash = '#/import';
  const root = new FakeDirHandle('w');
  root.put('world.json', JSON.stringify({ id: 'w', name: 'Oste', description: OLD }));
  root.put('elements/character/ann.json', JSON.stringify({ id: 'abcdef00-0000-4000-8000-000000000001', type: 'character', name: 'Ann' }));
  store = new FsFolderStore({ tabId: 't', disableHeartbeat: true, forceTakeLock: true });
  await store.open(root as never);
  setActiveStore(store);
  patchSlice('registry', { ...getState().registry, worlds: [{ id: 'w', name: 'Oste' }] } as never);
  patchSlice('active', { worldId: 'w', meta: await store.readWorldMeta(), opened: true } as never);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
  told = [];
  const toasts = new ToastManager();
  for (const k of ['success', 'info', 'show', 'error'] as const) (toasts as unknown as Record<string, unknown>)[k] = (m: string) => { told.push(m); tell?.(); };
  room = document.createElement('div');
  document.body.appendChild(room);
  unmount = mountImportRoom(room, toasts);
  q<HTMLTextAreaElement>('[data-role="paste"]').value = JSON.stringify({ World: { name: 'Oste', description: NEW }, Character: [{ name: 'Ann' }] });
  q('[data-action="load"]').click();
  q('[data-action="left"]').click();
});
afterEach(async () => { unmount(); document.body.innerHTML = ''; setActiveStore(null); await store.close(); });

it('the block shows the text as it is now, and one press takes the new one over it', async () => {
  expect(flat(q('[data-pair]'))).toContain(OLD);
  await changedElsewhere();
  expect(flat(q('[data-pair]'))).toContain(HIS);
  expect(flat(q('[data-pair]'))).not.toContain(OLD);
  tick().click();
  expect(tick().checked).toBe(true);
  await merge();
  expect(await description()).toBe(NEW);
});

it('ticked before the change: the tick falls where it can be seen, his text stays', async () => {
  tick().click();
  expect(flat(q('[data-action="import"]'))).toContain('take 1 new');
  await changedElsewhere();
  expect(tick().checked).toBe(false);
  expect(flat(q('[data-action="import"]'))).not.toContain('take 1 new');
  await merge();
  expect(await description()).toBe(HIS);
});
