/**
 * Writing first (1.172.0): "a story" from the plain + goes on into its empty text, "Write it as a book" on a story with
 * nothing in it too, and the line on stories in stories never moves the text under a caret.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { homeHash, writingHash } from '../../src/core/router';
import { forgetRecordsForTests } from '../../src/core/scene-record';
import { takeStoryCaret } from '../../src/middle/story-caret';
import { resetGridActsForTests } from '../../src/middle/home-grid-acts';
import { buildHomeGrid } from '../../src/middle/home-grow';
import { mountWritingWorkspace, resetWritingWorkspaceMemory } from '../../src/middle/writing-workspace';
import { reportGesture } from '../../src/ui/guide-note';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-first';
const S = '0192a000-0000-7000-8000-000000000a01';
const S2 = '0192a000-0000-7000-8000-000000000a02';
const PEOPLE = [1, 2].map(i => `0192a000-0000-7000-8000-000000000d0${i}`);

let store: MockFolderStore;
let undo: Array<() => void> = [];
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 0)); };
const put = (type: string, id: string, extra: Record<string, unknown> = {}) =>
  store.createElementVerbatim(type as never, { id, type, name: `${type} ${id.slice(-2)}`, ...extra } as unknown as Element);
const refresh = async () => patchSlice('data', { elements: await store.listElements(), loading: false } as never);
const note = () => document.querySelector<HTMLElement>('.atlas-guide-slot')!.textContent;

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 600 });
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { observe(): void {} disconnect(): void {} };
});
beforeEach(async () => {
  localStorage.clear();
  forgetRecordsForTests();
  store = new MockFolderStore();
  setActiveStore(store as never);
  document.body.appendChild(document.createElement('div')).className = 'atlas-guide-slot';
  patchSlice('registry', { ...defaultRegistry(), sync_debounce_ms: 50, worlds: [{ id: W, name: 'W', state: 'local-only', guide_step: 'done' } as unknown as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  for (const p of PEOPLE) await put('character', p);
  await refresh();
  window.location.hash = homeHash(W);
  await settle();
});
afterEach(async () => {
  for (const u of undo) u();
  undo = [];
  await settle();
  vi.restoreAllMocks();
  resetGridActsForTests();
  resetWritingWorkspaceMemory();
  setActiveStore(null);
  document.body.innerHTML = '';
  window.location.hash = '';
  await settle();
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false } as never);
});

describe('"a story" from the plain +', () => {
  async function make(kind: string, name: string): Promise<void> {
    const grid = buildHomeGrid(W, () => {})!;
    undo.push(() => grid.destroy());
    document.body.appendChild(grid.section);
    grid.mount();
    grid.section.querySelector<HTMLElement>('[data-grid-plus]')!.click();
    grid.section.querySelector<HTMLElement>(`[data-kind="${kind}"]`)!.click();
    const box = grid.section.querySelector<HTMLInputElement>('.atlas-home-grid-make input')!;
    box.value = name;
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  }
  const made = () => getState().data.elements.find(e => e.name === 'The ferry')!;

  it('is made in the first tier and opened to write, and no note is spent on it', async () => {
    await make('narrative', 'The ferry');
    await settle();
    expect(made().supertype).toBe('Book');
    expect(window.location.hash).toBe(writingHash(W, made().id));
    expect(takeStoryCaret(W, made().id)).toBe(true);
    expect([note(), localStorage.getItem('atlas_guide_v1') ?? '']).toEqual(['', expect.not.stringContaining('story')]);
  });
  it('another kind stays on Home', async () => {
    await make('character', 'The ferry');
    await settle();
    expect([made().type, window.location.hash]).toEqual(['character', homeHash(W)]);
  });
  it('whoever went elsewhere while it was made is left there', async () => {
    const real = store.updateElementWith.bind(store);
    let on = (): void => {};
    const gate = new Promise<void>(r => { on = r; });
    vi.spyOn(store, 'updateElementWith').mockImplementation(async (id, m) => { await gate; return real(id, m); });
    await make('narrative', 'The ferry');
    await settle();
    window.location.hash = `#/w/${W}/timeline`;
    on();
    await settle();
    expect([made().supertype, window.location.hash]).toEqual(['Book', `#/w/${W}/timeline`]);
  });
  it('whoever types the next name while it was made keeps that, and stays', async () => {
    const real = store.updateElementWith.bind(store);
    let on = (): void => {};
    const gate = new Promise<void>(r => { on = r; });
    vi.spyOn(store, 'updateElementWith').mockImplementation(async (id, m) => { await gate; return real(id, m); });
    await make('narrative', 'The ferry');
    await settle();
    // Home draws itself again as the story lands.
    document.querySelector('[data-role="home-grow-picture"]')!.remove();
    const again = buildHomeGrid(W, () => {})!;
    undo.push(() => again.destroy());
    document.body.appendChild(again.section);
    again.mount();
    again.section.querySelector<HTMLElement>('[data-grid-plus]')!.click();
    again.section.querySelector<HTMLElement>('[data-kind="character"]')!.click();
    const box = document.querySelector<HTMLInputElement>('.atlas-home-grid-make input')!;
    box.value = 'Ann';
    on();
    await settle();
    expect([made().supertype, window.location.hash, box.isConnected, box.value]).toEqual(['Book', homeHash(W), true, 'Ann']);
  });
});

describe('"Write it as a book"', () => {
  const press = async (story?: string) => {
    await put('narrative', S, story === undefined ? {} : { story });
    await refresh();
    reportGesture({ kind: 'created', id: S });
    const b = [...document.querySelectorAll<HTMLButtonElement>('.atlas-guide-slot button')].find(x => x.textContent === 'Write it as a book')!;
    b.click();
    await settle();
  };
  it('on a story with nothing in it: to its text, and nothing said of a chapter', async () => {
    await press();
    expect(window.location.hash).toBe(writingHash(W, S));
    expect(takeStoryCaret(W, S)).toBe(true);
    expect(note()).not.toContain('chapter');
  });
  it('control, on one that has a text: the chapter is offered as before, and no caret asked', async () => {
    await press('The ferry left.');
    expect(window.location.hash).toBe(writingHash(W, S));
    expect(takeStoryCaret(W, S)).toBe(false);
    expect(note()).toContain('a chapter goes inside it');
  });
});

describe('the line on stories in stories', () => {
  const line = () => document.querySelector('[data-role="writing-empty-book"]')?.textContent ?? null;
  it('comes as the text is left, not over the line being written, and stands at once on the next opening', async () => {
    await put('narrative', S, { supertype: 'Book' });
    await put('narrative', S2, { supertype: 'Book' });
    await refresh();
    window.location.hash = writingHash(W, S);
    const mount = () => { const u = mountWritingWorkspace(document.body.appendChild(document.createElement('div'))); undo.push(u); return u; };
    mount();
    await settle();
    const ed = (document.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor;
    ed.view.focus();
    ed.commands.insertContent('Fog.');
    await vi.waitFor(async () => expect((await store.getElement(S))!.story).toBe('Fog.'), 4000);
    await settle();
    expect(getState().data.elements.find(e => e.id === S)!.story).toBe('Fog.');
    expect(line()).toBeNull();
    (ed.view.dom as HTMLElement).blur();
    await settle();
    expect(line()).toBe('Stories can stand inside one another, like chapters in a book.');
    undo.pop()!();
    mount();
    await settle();
    expect(line()).not.toBeNull();
  });
});
