/**
 * The writing room says that a text was saved, and where, beside its word count (`src/middle/writing-workspace.ts`,
 * 1.152.0): once a save has landed, until the next letter, and for nothing else.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { writingHash } from '../../src/core/router';
import { mountWritingWorkspace, resetWritingWorkspaceMemory } from '../../src/middle/writing-workspace';
import { toastManager } from '../../src/ui/toast-manager';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-words';
const S = '0192a000-0000-7000-8000-000000000d01';
const T = '0192a000-0000-7000-8000-000000000d02';
const B = '0192a000-0000-7000-8000-000000000d03';
const WAIT = 200;

let store: MockFolderStore;
let slot: HTMLElement;
let said: string[];
let unmount: () => void = () => {};
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const pause = () => pass(WAIT + 20);
const editor = (): Editor => (document.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor;
const word = () => document.querySelector('[data-role="writing-saved"]')?.textContent ?? null;
const story = async (id = S) => (await store.getElement(id))!.story;
const type = (text: string): void => { editor().commands.insertContentAt(editor().state.doc.content.size - 1, text); };
const refresh = async () => patchSlice('data', { elements: await store.listElements(), loading: false } as never);
const world = (entry: Partial<WorldRegistryEntry> = {}): void =>
  patchSlice('registry', { ...defaultRegistry(), sync_debounce_ms: WAIT, worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry] });
const go = async (id: string): Promise<void> => { window.location.hash = writingHash(W, id); await pass(5); };
/** The disk slow to write, for what happens while a save is under way. */
const slow = (ms: number): void => {
  const real = store.updateElementWith.bind(store);
  vi.spyOn(store, 'updateElementWith').mockImplementation(async (id, m) => { await new Promise(r => setTimeout(r, ms)); return real(id, m); });
};

beforeEach(async () => {
  vi.useFakeTimers();
  store = new MockFolderStore();
  setActiveStore(store as never);
  slot = document.body.appendChild(document.createElement('div'));
  slot.className = 'atlas-guide-slot';
  said = [];
  vi.spyOn(slot, 'appendChild').mockImplementation(n => { said.push(n.textContent!); return n; });
  for (const [id, name, extra] of [[S, 'The crossing', {}], [T, 'The far shore', { story: 'Fog.' }], [B, 'The book', {}]] as const) {
    await store.createElementVerbatim('narrative' as never, { id, type: 'narrative', name, ...extra } as unknown as Element);
  }
  world();
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  await refresh();
  window.location.hash = writingHash(W, S);
  unmount = mountWritingWorkspace(document.body.appendChild(document.createElement('div')));
  await pass(5);
});
afterEach(async () => {
  unmount();
  await pass(WAIT * 3);
  resetWritingWorkspaceMemory();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  setActiveStore(null);
  document.body.innerHTML = '';
  window.location.hash = '';
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false } as never);
  vi.useRealTimers();
});

describe('the word beside the count', () => {
  it('comes once the text is in the folder, before the count, and goes with the next letter', async () => {
    expect(word()).toBe('');
    slow(300);
    type('The ferry left');
    await pass(WAIT + 50);
    // The save has begun: nothing to say yet.
    expect(word()).toBe('');
    await pass(400);
    expect([word(), await story()]).toEqual(['Saved in its folder', 'The ferry left']);
    const corner = document.querySelector('.atlas-writing-workspace-wc-corner')!;
    expect([...corner.children].map(c => c.className)).toEqual(['atlas-writing-workspace-saved', 'atlas-writing-workspace-wc-btn']);
    type(' late');
    expect(word()).toBe('');
    await pass(700);
    expect([word(), await story()]).toEqual(['Saved in its folder', 'The ferry left late']);
  });

  it('typed on while a save is under way: nothing is said until the later text is there', async () => {
    slow(500);
    type('One');
    await pass(WAIT + 20);
    type(' two');
    // The second save has begun as the first lands.
    await pass(520);
    expect([await story(), word()]).toEqual(['One', '']);
    await pass(600);
    expect([await story(), word()]).toEqual(['One two', 'Saved in its folder']);
  });

  it('says where, as the Description box does', async () => {
    const words: Array<string | null> = [];
    for (const entry of [{ where: 'browser' }, { state: 'api-linked' }] as Array<Partial<WorldRegistryEntry>>) {
      world(entry);
      type(' more');
      await pause();
      words.push(word());
    }
    vi.stubEnv('VITE_ATLAS_SHELL', '1');
    world({ where: 'browser' });
    type(' more');
    await pause();
    expect([...words, word()]).toEqual(['Saved in this browser', 'Saved', 'Saved inside the app']);
  });

  it('a save that fails says nothing, and takes no word for its own; the next one that lands does', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const told = vi.spyOn(toastManager, 'show').mockImplementation(() => undefined as never);
    const write = vi.spyOn(store, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    type('One');
    await pause();
    expect(word()).toBe('');
    expect(told).toHaveBeenCalled();
    write.mockRestore();
    type(' two');
    await pause();
    expect([word(), await story()]).toEqual(['Saved in its folder', 'One two']);
  });

  it('nor one of a scene that is gone, nor one that met another program\'s text; the save after it does', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(toastManager, 'show').mockImplementation(() => undefined as never);
    type('Mine');
    await store.updateElement(S, { story: 'Theirs' } as Partial<Element>);
    await pause();
    expect(word()).toBe('');
    type(' on');
    await pause();
    expect([word(), await story()]).toEqual(['Saved in its folder', 'Mine on']);
    // Known to Atlas already, and still another program's.
    await store.updateElement(S, { story: 'Theirs again' } as Partial<Element>);
    await refresh();
    type(' and on');
    await pause();
    expect(word()).toBe('');
    await store.deleteElement(S);
    type(' gone');
    await pause();
    expect(word()).toBe('');
  });

  it('nothing is said of a scene opened and not written in, a chip\'s new label included', async () => {
    const P = '0192a000-0000-7000-8000-000000000e01';
    await store.createElementVerbatim('character' as never, { id: P, type: 'character', name: 'Marit' } as unknown as Element);
    await store.updateElement(T, { story: `[Old name](ow://character/${P}) came.`, characters: [P] } as unknown as Partial<Element>);
    await refresh();
    await go(T);
    await pause();
    expect(await story(T)).toContain('[Marit]');
    expect([word(), said]).toEqual(['', []]);
  });

  it('the word goes when a save fails with nobody writing: a chip\'s new label that could not be written', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(toastManager, 'show').mockImplementation(() => undefined as never);
    const P = '0192a000-0000-7000-8000-000000000e01';
    await store.createElementVerbatim('character' as never, { id: P, type: 'character', name: 'Marit' } as unknown as Element);
    await store.updateElement(T, { story: `[Marit](ow://character/${P}) came.`, characters: [P] } as unknown as Partial<Element>);
    await refresh();
    await go(T);
    type(' Late.');
    await pause();
    expect(word()).toBe('Saved in its folder');
    await store.updateElement(P, { name: 'Marit Oske' } as Partial<Element>);
    vi.spyOn(store, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    await refresh();
    expect(word()).toBe('Saved in its folder');
    await pause();
    expect(word()).toBe('');
  });

  it('a scene left while its save is under way says nothing on the next one\'s page, nor on its own opened again', async () => {
    slow(300);
    type('One');
    await pass(WAIT + 50);
    await go(T);
    await pass(500);
    expect([await story(), document.querySelector<HTMLElement>('.atlas-writing-workspace-body')!.dataset.elementId, word()]).toEqual(['One', T, '']);
    await go(S);
    await pass(400);
    expect(word()).toBe('');
    expect(said).toEqual([]);
  });

  it('typed and taken back: said again when the file still holds it, and not when it holds another text', async () => {
    type('One');
    await pause();
    const back = async (): Promise<void> => { type('x'); editor().commands.setContent('One', { emitUpdate: true, contentType: 'markdown' }); await pause(); };
    await back();
    expect(word()).toBe('Saved in its folder');
    await store.updateElement(S, { story: 'Theirs' } as Partial<Element>);
    await back();
    expect(word()).toBe('');
  });

  it('there is none in the compiled view, and it comes back with nothing said when the editor does', async () => {
    await store.updateElement(B, { supertype: 'Book' } as Partial<Element>);
    await store.createElementVerbatim('narrative' as never, { id: '0192a000-0000-7000-8000-000000000d09', type: 'narrative', name: 'Part', supertype: 'Chapter', parent_narrative: B, story: 'In it.' } as unknown as Element);
    await refresh();
    await go(B);
    const show = async (mode: string): Promise<void> => { document.querySelector<HTMLElement>(`[data-mode="${mode}"]`)!.click(); await pass(5); };
    await show('this-level');
    type('One');
    await pause();
    expect(word()).toBe('Saved in its folder');
    await show('compiled');
    expect(document.querySelector('.atlas-writing-compiled')).not.toBeNull();
    expect(word()).toBe('');
    await show('this-level');
    expect([document.querySelector('.atlas-writing-compiled'), word(), said.length]).toEqual([null, '', 1]);
  });

  it('is said aloud at the first save of an opening and when the text is left, not at the pauses between', async () => {
    editor().view.dom.focus();
    for (const w of ['One', ' two', ' three']) { type(w); await pause(); }
    expect(said).toEqual(['Saved in its folder']);
    editor().view.dom.blur();
    await pass(20);
    expect(said).toHaveLength(2);
    editor().view.dom.focus();
    await pass(20);
    editor().view.dom.blur();
    await pass(20);
    expect(said).toHaveLength(2);
    // Left before the save landed: said when it does.
    editor().view.dom.focus();
    type(' four');
    editor().view.dom.blur();
    await pause();
    expect(said).toHaveLength(3);
    expect(document.querySelector('[data-role="writing-saved"]')!.closest('[role="status"], [aria-live]')).toBeNull();
  });
});
