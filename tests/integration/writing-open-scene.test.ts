/**
 * A scene somebody else has changed is never written over unasked (1.152.1): the writing room over the sync engine
 * itself. A pull brings a colleague's text while the scene stands open, and the next letter must not take it away.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { ATLAS_LOCAL_ONLY_FIELDS } from '../../src/core/constants';
import { writingHash } from '../../src/core/router';
import { mountWritingWorkspace, resetWritingWorkspaceMemory } from '../../src/middle/writing-workspace';
import { SyncEngine } from '../../src/sync/sync-engine';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MonotonicClock } from '../fixtures/monotonic-clock';

const W = 'w-open-scene';
const S = '0192a000-0000-7000-8000-000000000f01';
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
  await client.createElement('narrative', { id: S, type: 'narrative', name: 'The crossing', story: 'The ferry left.' });
  await engine.syncNow();
  setActiveStore(folder as never);
  patchSlice('registry', { ...defaultRegistry(), sync_debounce_ms: WAIT, worlds: [{ id: W, name: 'W', state: 'api-linked', api: { world_id: 's', api_key: 'k' } } as unknown as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  await list();
  window.location.hash = writingHash(W, S);
  unmount = mountWritingWorkspace(document.body.appendChild(document.createElement('div')));
  await pass(5);
});
afterEach(async () => {
  unmount();
  await pass(WAIT * 3);
  resetWritingWorkspaceMemory();
  vi.restoreAllMocks();
  setActiveStore(null);
  document.body.innerHTML = '';
  window.location.hash = '';
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false } as never);
  vi.useRealTimers();
});

describe('a pull while the scene is open', () => {
  it('a letter typed over a colleague\'s text writes nothing over it, in the folder or online', async () => {
    await pulled('The ferry never left.', false);
    type(' Late.');
    await pause();
    expect(await inFolder()).toBe('The ferry never left.');
    expect(editor().getText()).toBe('The ferry left. Late.');
    await engine.syncNow();
    expect([await inFolder(), online()]).toEqual(['The ferry never left.', 'The ferry never left.']);
  });

  it('a text this room saved itself, pushed and served back, is nobody else\'s', async () => {
    type(' Late.');
    await pause();
    await engine.syncNow();
    await engine.syncNow();
    await list();
    type(' Alone.');
    await pause();
    await engine.syncNow();
    expect([await inFolder(), online()]).toEqual(['The ferry left. Late. Alone.', 'The ferry left. Late. Alone.']);
  });

  it('two saves of my own, the second begun before the first has landed, are both mine', async () => {
    const real = folder.updateElementWith.bind(folder);
    const answers: Array<() => void> = [];
    // Each is in the folder at once and answered late, as a slow disk answers.
    vi.spyOn(folder, 'updateElementWith').mockImplementation(async (id, m) => { const now = await real(id, m); await new Promise<void>(r => answers.push(r)); return now; });
    type(' Late.');
    await pause();
    type(' Alone.');
    await pause();
    expect(await inFolder()).toBe('The ferry left. Late. Alone.');
    answers.forEach(a => a());
    await pass(20);
    type(' Twice.');
    await pause();
    expect(await inFolder()).toBe('The ferry left. Late. Alone. Twice.');
    answers.forEach(a => a());
  });

  it('the very same text as mine, but for its line ends, is no other text', async () => {
    client.__server_mutate('narrative', S, { story: 'The ferry left. Late.\r\n' });
    await engine.pullNow();
    type(' Late.');
    await pause();
    expect(await inFolder()).toBe('The ferry left. Late.');
  });
});
