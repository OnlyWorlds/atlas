/**
 * A knowledge entry somebody else has changed is never written over unasked (1.154.0): the knowledge room over the
 * sync engine itself. A pull brings a colleague's text while the entry stands open, and the next letter must not take
 * it away. The same record and the same block as a scene's (`writing-open-scene.test.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { ATLAS_LOCAL_ONLY_FIELDS } from '../../src/core/constants';
import { knowledgeHash } from '../../src/core/router';
import { forgetRecordsForTests } from '../../src/core/scene-record';
import { mountKnowledgeRoom } from '../../src/middle/knowledge-room';
import { toastManager } from '../../src/ui/toast-manager';
import { SyncEngine } from '../../src/sync/sync-engine';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MonotonicClock } from '../fixtures/monotonic-clock';

const W = 'w-open-entry';
const S = '0192a000-0000-7000-8000-000000000d01';
const WAIT = 200;

let folder: MockFolderStore;
let client: FakeOwApiClient;
let engine: SyncEngine;
let unmount: () => void = () => {};
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const pause = () => pass(WAIT + 30);
const editor = (): Editor => (document.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor;
const type = (text: string): void => { editor().commands.insertContentAt(editor().state.doc.content.size - 1, text); };
const inFolder = async () => (await folder.getElement(S))!.story;
const online = () => client.__server_get('narrative', S)!.story;
const list = async () => patchSlice('data', { elements: await folder.listElements(), loading: false } as never);
/** The editor's own code is brought in when it is first needed. */
async function drawn(): Promise<void> {
  await vi.dynamicImportSettled();
  await pass(5);
}
async function mount(): Promise<void> {
  unmount = mountKnowledgeRoom(document.body.appendChild(document.createElement('div')), toastManager);
  // The shell mounts a room and state ticks reach it; here one tick does both.
  await list();
  await drawn();
}
/** A colleague's text, brought by a round of the engine; `listed`: the world's list has been read back since. */
async function pulled(story: string, listed = true): Promise<void> {
  client.__server_mutate('narrative', S, { story });
  await engine.pullNow();
  expect(await inFolder()).toBe(story);
  if (listed) await list();
}

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  forgetRecordsForTests();
  const clock = new MonotonicClock('2026-01-01T00:00:00.000Z');
  folder = new MockFolderStore();
  folder.setClock(clock.next);
  await folder.open(null);
  client = new FakeOwApiClient();
  client.setClock(clock.next);
  // The adapter leaves Atlas's own fields off the wire; the fake refuses them.
  const update = client.updateElement.bind(client);
  client.updateElement = (type, id, body, opts) => update(type, id, Object.fromEntries(Object.entries(body).filter(([k]) => !ATLAS_LOCAL_ONLY_FIELDS.includes(k as never))), opts);
  engine = new SyncEngine({ folder, client });
  await client.createElement('narrative', { id: S, type: 'narrative', subtype: 'knowledge', name: 'The debt', story: 'He owes her.' });
  await engine.syncNow();
  setActiveStore(folder as never);
  patchSlice('registry', { ...defaultRegistry(), sync_debounce_ms: WAIT, worlds: [{ id: W, name: 'W', state: 'api-linked', api: { world_id: 's', api_key: 'k' } } as unknown as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  await list();
  window.location.hash = knowledgeHash(W, S);
  await mount();
});
afterEach(async () => {
  unmount();
  await pass(WAIT * 3);
  vi.restoreAllMocks();
  setActiveStore(null);
  document.body.innerHTML = '';
  window.location.hash = '';
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false } as never);
  vi.useRealTimers();
});

describe('a pull while the entry is open', () => {
  it('a letter typed over a colleague\'s text writes nothing over it, in the folder or online', async () => {
    await pulled('He owes her nothing.');
    type(' Late.');
    await pause();
    await engine.syncNow();
    expect([await inFolder(), online()]).toEqual(['He owes her nothing. Late.', 'He owes her nothing. Late.']);
  });

  it('nor where the list has not been read back yet', async () => {
    await pulled('He owes her nothing.', false);
    type(' Late.');
    await pause();
    expect([await inFolder(), editor().getText()]).toEqual(['He owes her nothing.', 'He owes her. Late.']);
    await engine.syncNow();
    expect(online()).toBe('He owes her nothing.');
  });
});
