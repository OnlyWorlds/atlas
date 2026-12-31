/**
 * A page is open in the builder while somebody else's change to it comes down (DESIGN_SHARING.md #74): what they wrote
 * is shown round the open editor, whose row is never touched; an open text or heading is written over no other text
 * than the one it was made from. The text editor is a stand-in here, whose text the test sets.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mountShareRoom, BOTH_TEXTS } from '../../src/middle/share-room';
import { setActiveStore } from '../../src/core/active-store';
import { patchSlice } from '../../src/core/state';
import { flushBeforeLeavingWorld } from '../../src/core/leave-flush';
import { defaultRegistry } from '../../src/core/types';
import { pageBlocksPatch, type PageBlock } from '../../src/core/sharing';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import type { WorldRegistryEntry, Element } from '../../src/core/types';
import type { ToastManager } from '../../src/ui/toast-manager';
import type { FsFolderStore } from '../../src/store/folder-store-fs';

const editor = { text: '', busy: false, type: (_: string): void => {} };
vi.mock('../../src/middle/share-editor', () => ({
  mountShareEditor: (opts: { host: HTMLElement; initialMarkdown: string; onSnapshot: (s: unknown) => void }) => {
    editor.text = opts.initialMarkdown;
    editor.type = text => { editor.text = text; opts.onSnapshot({ markdown: text, json: { type: 'doc' } }); };
    const node = document.createElement('div');
    node.className = 'fake-prose';
    opts.host.appendChild(node);
    return {
      refresh: () => {}, getMarkdown: () => editor.text, getJson: () => ({ type: 'doc' }),
      focus: () => {}, caret: () => null, busy: () => editor.busy, destroy: () => { node.remove(); },
    };
  },
}));

const WID = 'w-two';
const STRAHD = 'c1000000-0000-0000-0000-000000000001';
const LINE = '[ Strahd · element card ]';
const START = `# Barovia\n\nThe mists.\n\n${LINE}\n\nThe end.`;

let store: MockFolderStore;
let pageId: string;
let host: HTMLElement;
let unmount: () => void;
let toasts: { problem: ReturnType<typeof vi.fn>; success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn>; info: ReturnType<typeof vi.fn>; warning: ReturnType<typeof vi.fn>; show: ReturnType<typeof vi.fn> };

const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 2)); };
const file = async (): Promise<Record<string, unknown>> => (await store.getElement(pageId)) as unknown as Record<string, unknown>;
const story = async (): Promise<string> => String((await file()).story);
const list = async (): Promise<void> => patchSlice('data', { elements: await store.listElements() });
/** Somebody else's text of the page comes down: into the file, and into the list. */
const comesDown = async (text: string): Promise<void> => { await store.updateElement(pageId, { story: text } as Partial<Element>); await list(); await settle(); };
const rows = (): string[] => [...host.querySelectorAll<HTMLElement>('.atlas-share-blocks > .atlas-share-block, .atlas-share-blocks > .atlas-share-both-texts')]
  .map(n => (n.classList.contains('is-editing') ? 'open' : n.className === 'atlas-share-both-texts' ? 'line' : n.querySelector('.atlas-share-card') ? 'card' : n.querySelector('.atlas-share-block-content')!.textContent!.trim()));
const rowOf = (text: string): HTMLElement => [...host.querySelectorAll<HTMLElement>('.atlas-share-block')].find(n => n.textContent!.includes(text))!;
const openBlock = async (text: string): Promise<HTMLElement> => {
  rowOf(text).querySelector<HTMLElement>('.atlas-share-block-content')!.click();
  await settle();
  return host.querySelector<HTMLElement>('.is-editing')!;
};
const done = async (): Promise<void> => { host.querySelector<HTMLElement>('.is-editing .atlas-share-block-done')!.click(); await settle(); };

beforeEach(async () => {
  editor.busy = false;
  store = new MockFolderStore();
  await store.open(null as never);
  setActiveStore(store as unknown as FsFolderStore);
  await store.createElement('character', { id: STRAHD, name: 'Strahd', description: 'The count.' } as Partial<Element>);
  const blocks: PageBlock[] = [
    { id: 'h', kind: 'heading', text: 'Barovia', level: 1 }, { id: 'p', kind: 'prose', markdown: 'The mists.' },
    { id: 'c', kind: 'element-card', elementId: STRAHD, variant: 'full', fields: ['description'] }, { id: 'q', kind: 'prose', markdown: 'The end.' },
  ];
  pageId = (await store.createElement('narrative', { name: 'Page', subtype: 'page', atlas_page_intent: 'show', ...pageBlocksPatch(blocks, () => 'Strahd') } as Partial<Element>)).id;
  const entry = { id: WID, name: 'W', state: 'local', folder: { handle_key: 'k', folder_name: 'p' }, created_at: '2026-01-01T00:00:00Z' } as unknown as WorldRegistryEntry;
  patchSlice('registry', { ...defaultRegistry(), worlds: [entry] });
  patchSlice('active', { worldId: WID, meta: await store.readWorldMeta(), opened: true } as never);
  await list();
  window.location.hash = `#/w/${WID}/share/${pageId}`;
  toasts = { problem: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), show: vi.fn() };
  host = document.createElement('div');
  document.body.appendChild(host);
  unmount = mountShareRoom(host, toasts as unknown as ToastManager);
  await settle();
  expect(await story()).toBe(START);
});

afterEach(() => {
  unmount();
  host.remove();
  setActiveStore(null);
  patchSlice('active', null);
  patchSlice('data', { elements: [] });
  window.location.hash = '';
});

describe('a page open while somebody else changes it', () => {
  it('a change to any other block shows round the open text, whose row is not touched', async () => {
    const row = await openBlock('The mists.');
    const node = row.querySelector('.fake-prose');
    editor.type('The mists, mine.');
    await comesDown(`Before.\n\n${START.replace('The end.', 'The very end.')}`);
    expect(rows()).toEqual(['Before.', 'Barovia', 'open', 'card', 'The very end.']);
    expect(host.querySelector('.is-editing')).toBe(row);
    expect(row.querySelector('.fake-prose')).toBe(node);
    await done();
    expect(await story()).toBe(`Before.\n\n${START.replace('The end.', 'The very end.').replace('The mists.', 'The mists, mine.')}`);
    expect(host.querySelector('.atlas-share-both-texts')).toBeNull();
  });

  it('the same text: theirs stays, mine is a block of its own right after it, the editor goes on in it, and a line says so', async () => {
    const row = await openBlock('The mists.');
    editor.type('The mists, mine.');
    await comesDown(START.replace('The mists.', 'The mists, theirs.'));
    await flushBeforeLeavingWorld();
    await settle();
    const both = START.replace('The mists.', 'The mists, theirs.\n\nThe mists, mine.');
    expect(await story()).toBe(both);
    expect(rows()).toEqual(['Barovia', 'The mists, theirs.', 'line', 'open', 'card', 'The end.']);
    expect(host.querySelector('.atlas-share-both-texts')!.textContent).toBe(BOTH_TEXTS);
    expect(host.querySelector('.is-editing')).toBe(row);
    // Typing goes on in mine, and theirs stays as it is.
    editor.type('The mists, mine, and more.');
    await done();
    expect(await story()).toBe(both.replace('mine.', 'mine, and more.'));
    expect(rows()).toEqual(['Barovia', 'The mists, theirs.', 'line', 'The mists, mine, and more.', 'card', 'The end.']);
    await openBlock('The end.');
    expect(host.querySelector('.atlas-share-both-texts')).toBeNull();
  });

  it('what I wrote last may be written over, and nothing I wrote before that', async () => {
    await openBlock('The mists.');
    editor.type('One.');
    await flushBeforeLeavingWorld();
    editor.type('Two.');
    await flushBeforeLeavingWorld();
    expect(await story()).toBe(START.replace('The mists.', 'Two.'));
    editor.type('Three.');
    await comesDown(START.replace('The mists.', 'One.'));
    await done();
    expect(await story()).toBe(START.replace('The mists.', 'One.\n\nThree.'));
  });

  it('the same heading: both, one after the other, with the line', async () => {
    await openBlock('Barovia');
    const input = host.querySelector<HTMLInputElement>('.atlas-share-heading-input')!;
    input.value = 'Mine';
    await comesDown(START.replace('# Barovia', '## Theirs'));
    expect(host.querySelector('.atlas-share-heading-input')).toBe(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect(await story()).toBe(START.replace('# Barovia', '## Theirs\n\n# Mine'));
    expect(rows().slice(0, 3)).toEqual(['Theirs', 'line', 'Mine']);
  });

  it('its block is gone: mine is saved where it stood, with the line', async () => {
    await openBlock('The mists.');
    editor.type('The mists, mine.');
    await comesDown(START.replace('The mists.\n\n', ''));
    expect(rows()).toEqual(['Barovia', 'open', 'card', 'The end.']);
    await done();
    expect(await story()).toBe(START.replace('The mists.', 'The mists, mine.'));
    expect(rows()).toEqual(['Barovia', 'line', 'The mists, mine.', 'card', 'The end.']);
  });

  it('with nothing typed theirs is shown, and closing it writes nothing', async () => {
    await openBlock('The mists.');
    editor.busy = true;
    await comesDown(START.replace('The mists.', 'The mists, theirs.'));
    expect(editor.text).toBe('The mists.');
    editor.busy = false;
    await comesDown(START.replace('The mists.', 'The mists, theirs, again.'));
    expect(editor.text).toBe('The mists, theirs, again.');
    const stamp = (await file()).local_updated_at;
    await done();
    expect((await file()).local_updated_at).toBe(stamp);
    expect(rows()[1]).toBe('The mists, theirs, again.');

    await openBlock('Barovia');
    await comesDown(START.replace('# Barovia', '## Theirs'));
    expect(host.querySelector<HTMLInputElement>('.atlas-share-heading-input')!.value).toBe('Theirs');
    const again = (await file()).local_updated_at;
    host.querySelector('.atlas-share-heading-input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect((await file()).local_updated_at).toBe(again);
  });

  it('a save reads the page in the file: what stands there before the list has it is kept', async () => {
    await store.updateElement(pageId, { story: `${START}\n\nTheirs.` } as Partial<Element>);
    [...host.querySelectorAll<HTMLElement>('.atlas-share-block-add-btn')].find(b => b.textContent!.includes('Heading'))!.click();
    await settle();
    expect(await story()).toBe(`${START}\n\nTheirs.\n\n# Heading`);
  });

  it('a save that failed is tried again, and is no second text', async () => {
    await openBlock('The mists.');
    editor.type('Mine.');
    const write = store.updateElementWith.bind(store);
    // One that landed and was answered with an error, and one that never landed.
    store.updateElementWith = async (id, mutate) => { await write(id, mutate); throw new Error('no answer'); };
    await flushBeforeLeavingWorld();
    store.updateElementWith = async (_id, mutate) => { mutate((await store.getElement(pageId))!); throw new Error('disk full'); };
    editor.type('Mine, again.');
    await flushBeforeLeavingWorld();
    store.updateElementWith = write;
    await done();
    expect(await story()).toBe(START.replace('The mists.', 'Mine, again.'));
  });

  it('left while theirs came: both are in the page, and the line is said on the way out', async () => {
    await openBlock('The mists.');
    editor.type('Mine.');
    await comesDown(START.replace('The mists.', 'Theirs.'));
    window.location.hash = `#/w/${WID}/share`;
    await settle();
    expect(await story()).toBe(START.replace('The mists.', 'Theirs.\n\nMine.'));
    expect(toasts.info).toHaveBeenCalledWith(BOTH_TEXTS);
  });
});
