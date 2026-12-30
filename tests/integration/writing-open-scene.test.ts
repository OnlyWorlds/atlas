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
import { toastManager } from '../../src/ui/toast-manager';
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

const notice = () => document.querySelector('[data-role="writing-notice"]')?.textContent ?? null;
const LINE = 'This scene was changed elsewhere. You see the new text.';

describe('a pull while the scene is open and nothing in it is unsaved', () => {
  it('the new text stands in the editor, one line says so, and the caret stays where it was', async () => {
    editor().commands.setTextSelection(6);
    editor().view.focus();
    await pulled('The ferry never left. Nobody rang the bell.');
    await pass(5);
    expect([editor().getText(), notice()]).toEqual(['The ferry never left. Nobody rang the bell.', LINE]);
    expect([editor().state.selection.from, editor().isFocused]).toEqual([6, true]);
    // The next letter goes into the new text, and takes the line with it. Undo doesn't bring the old text back.
    type(' Late.');
    expect(notice()).toBeNull();
    editor().commands.undo();
    editor().commands.undo();
    expect(editor().getText()).toBe('The ferry never left. Nobody rang the bell.');
    type(' Late.');
    await pause();
    await engine.syncNow();
    expect([await inFolder(), online()]).toEqual(['The ferry never left. Nobody rang the bell. Late.', 'The ferry never left. Nobody rang the bell. Late.']);
  });

  it('a shorter text has the caret at its end, and nobody who was elsewhere is given the focus', async () => {
    editor().commands.setTextSelection(15);
    await pulled('Gone.');
    await pass(5);
    expect([editor().getText(), editor().state.selection.from, document.activeElement]).toEqual(['Gone.', 6, document.body]);
  });

  it('after a text of this room\'s own, whose rich copy is not the new text\'s', async () => {
    type(' Late.');
    await pause();
    await engine.syncNow();
    await list();
    await pulled('Somebody else wrote this.');
    await pass(5);
    expect(editor().getText()).toBe('Somebody else wrote this.');
    // Emptied by a colleague is a text too.
    await pulled('');
    await pass(5);
    expect(editor().getText()).toBe('');
  });

  it('a letter typed as the text arrives keeps the editor: that is no text to draw over', async () => {
    type(' Late.');
    await pulled('The ferry never left.').catch(() => undefined);
    await pass(5);
    expect([editor().getText(), notice()]).toEqual(['The ferry left. Late.', null]);
  });

  it('waits while a word is composed, a menu stands open, a name is typed or a finger is down, and comes after it', async () => {
    let n = 0;
    const after = async (hold: () => () => void): Promise<void> => {
      const free = hold();
      const text = `Text ${++n}.`;
      await pulled(text);
      await pass(900);
      expect(editor().getText(), String(n)).not.toBe(text);
      free();
      await pass(700);
      expect(editor().getText(), String(n)).toBe(text);
    };
    await after(() => { const v = editor().view; const was = Object.getOwnPropertyDescriptor(v, 'composing'); Object.defineProperty(v, 'composing', { value: true, configurable: true }); return () => { if (was) Object.defineProperty(v, 'composing', was); else delete (v as unknown as Record<string, unknown>).composing; }; });
    for (const cls of ['atlas-mention-popover', 'atlas-prose-context-menu', 'atlas-modal-overlay']) {
      await after(() => { const d = document.body.appendChild(document.createElement('div')); d.className = cls; return () => d.remove(); });
    }
    await after(() => { const i = document.querySelector('.atlas-writing-workspace')!.appendChild(document.createElement('input')); i.focus(); return () => i.remove(); });
    await after(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); return () => { document.body.dispatchEvent(new Event('pointerup', { bubbles: true })); }; });
  });

  it('nothing is drawn for a text of my own served back, other line ends, other JSON beside it, or another element', async () => {
    const dom = document.querySelector('.ProseMirror');
    type(' Late.');
    await pause();
    await engine.syncNow();
    await engine.syncNow();
    await list();
    client.__server_mutate('narrative', S, { story: 'The ferry left. Late.\r\n', name: 'The late crossing' });
    await engine.pullNow();
    await list();
    await folder.updateElement(S, { atlas_richtext_json: { type: 'doc', content: [] } } as never);
    await list();
    await pass(20);
    expect([document.querySelector('.ProseMirror') === dom, notice(), editor().getText()]).toEqual([true, null, 'The ferry left. Late.']);
    expect(document.querySelector('.atlas-middle-header')!.textContent).toContain('The late crossing');
  });

  it('a list older than my save draws nothing: the file is asked', async () => {
    const old = await folder.listElements();
    type(' Late.');
    await pause();
    const dom = document.querySelector('.ProseMirror');
    patchSlice('data', { elements: old } as never);
    await pass(20);
    expect([document.querySelector('.ProseMirror') === dom, editor().getText()]).toEqual([true, 'The ferry left. Late.']);
  });

  it('a view-only world shows the new text as well', async () => {
    unmount();
    patchSlice('registry', { ...defaultRegistry(), sync_debounce_ms: WAIT, worlds: [{ id: W, name: 'W', state: 'api-linked', api: { world_id: 's', api_key: 'k', read_only: true } } as unknown as WorldRegistryEntry] });
    unmount = mountWritingWorkspace(document.body.appendChild(document.createElement('div')));
    await pass(5);
    vi.spyOn(folder, 'updateElementWith').mockRejectedValue(new Error('view-only'));
    await pulled('The ferry never left.');
    await pass(5);
    expect([editor().getText(), editor().isEditable]).toEqual(['The ferry never left.', false]);
  });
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

  it('the same text written here and there is nobody\'s to choose between', async () => {
    const told = vi.spyOn(toastManager, 'show');
    type(' Late.');
    client.__server_mutate('narrative', S, { story: 'The ferry left. Late.' });
    await engine.pullNow();
    await list();
    await pause();
    expect(document.querySelector('[data-role="writing-saved"]')!.textContent).toBe('Saved');
    expect([told.mock.calls.length, editor().getText()]).toEqual([0, 'The ferry left. Late.']);
  });

  it('the very same text as mine, but for its line ends, is no other text', async () => {
    client.__server_mutate('narrative', S, { story: 'The ferry left. Late.\r\n' });
    await engine.pullNow();
    type(' Late.');
    await pause();
    expect(await inFolder()).toBe('The ferry left. Late.');
  });
});
