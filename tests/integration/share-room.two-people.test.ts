/**
 * A page is open in the builder while somebody else's change to it comes down (DESIGN_SHARING.md #74): what they wrote
 * is shown round the open editor, whose row is never touched; in the open text it is put together with what is typed,
 * paragraph by paragraph, and an open heading is written over no other than the one it was made from. The text editor
 * is a stand-in here, whose text the test sets; `prose-take.test.ts` has the real one.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mountShareRoom, BOTH_TEXTS } from '../../src/middle/share-room';
import { setActiveStore } from '../../src/core/active-store';
import { getState, patchSlice } from '../../src/core/state';
import { flushBeforeLeavingWorld } from '../../src/core/leave-flush';
import { defaultRegistry } from '../../src/core/types';
import { pageBlocksPatch, type PageBlock } from '../../src/core/sharing';
import { unitsOf } from '../../src/core/page-units';
import type { MergeEdit } from '../../src/core/page-merge';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import type { WorldRegistryEntry, Element } from '../../src/core/types';
import type { ToastManager } from '../../src/ui/toast-manager';
import type { FsFolderStore } from '../../src/store/folder-store-fs';

const editor = { text: '', busy: false, took: 0, type: (_: string): void => {} };
vi.mock('../../src/middle/share-editor', () => ({
  mountShareEditor: (opts: { host: HTMLElement; initialMarkdown: string; onSnapshot: (s: unknown) => void }) => {
    editor.text = opts.initialMarkdown;
    editor.type = text => { editor.text = text; opts.onSnapshot({ markdown: text, json: { type: 'doc' } }); };
    const node = document.createElement('div');
    node.className = 'fake-prose';
    opts.host.appendChild(node);
    return {
      refresh: () => {}, getMarkdown: () => editor.text, getJson: () => ({ type: 'doc' }),
      take: (edits: MergeEdit[]) => {
        const units = unitsOf(editor.text).map(u => editor.text.slice(u.from, u.to));
        for (const e of edits.slice().reverse()) units.splice(e.at, e.drop ? 1 : 0, ...(e.put ? [e.put] : []));
        editor.text = units.map((u, i) => (i === 0 ? '' : u.startsWith('- ') && units[i - 1].startsWith('- ') ? '\n' : '\n\n') + u).join('');
        editor.took++;
        return true;
      },
      focus: () => {}, caret: () => null, busy: () => editor.busy, writes: (text: string) => text, destroy: () => { node.remove(); },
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

  it('the same paragraph: both in the open text, theirs first, at once, and a line says so', async () => {
    const row = await openBlock('The mists.');
    editor.type('The mists, mine.');
    await comesDown(START.replace('The mists.', 'The mists, theirs.'));
    expect(editor.text).toBe('The mists, theirs.\n\nThe mists, mine.');
    expect(rows()).toEqual(['Barovia', 'line', 'open', 'card', 'The end.']);
    expect(host.querySelector('.atlas-share-both-texts')!.textContent).toBe(BOTH_TEXTS);
    expect(host.querySelector('.is-editing')).toBe(row);
    // What is typed goes on, and theirs stays as it is.
    editor.type(`${editor.text} And more.`);
    await done();
    const both = START.replace('The mists.', 'The mists, theirs.\n\nThe mists, mine. And more.');
    expect(await story()).toBe(both);
    expect(rows()).toEqual(['Barovia', 'line', 'The mists, theirs.The mists, mine. And more.', 'card', 'The end.']);
    await openBlock('The end.');
    expect(host.querySelector('.atlas-share-both-texts')).toBeNull();
  });

  it('another paragraph of the same text: both changes, in one text, and no line', async () => {
    await openBlock('The mists.');
    editor.type('The mists.\n\nMine.');
    await flushBeforeLeavingWorld();
    editor.type('The mists.\n\nMine, longer.');
    await comesDown(START.replace('The mists.', 'The mists, theirs.\n\nMine.'));
    expect(editor.text).toBe('The mists, theirs.\n\nMine, longer.');
    await done();
    expect(await story()).toBe(START.replace('The mists.', 'The mists, theirs.\n\nMine, longer.'));
    expect(host.querySelector('.atlas-share-both-texts')).toBeNull();
  });

  it('what both of us still need is one list', async () => {
    await comesDown(START.replace('The mists.', 'We need\n\n- rope\n- salt'));
    await openBlock('We need');
    editor.type('We need\n\n- rope\n- salt\n- a lamp');
    await comesDown(START.replace('The mists.', 'We need\n\n- rope\n- salt, coarse\n- oil'));
    expect(editor.text).toBe('We need\n\n- rope\n- salt, coarse\n- oil\n- a lamp');
    await done();
    expect(await story()).toBe(START.replace('The mists.', 'We need\n\n- rope\n- salt, coarse\n- oil\n- a lamp'));
    expect(host.querySelector('.atlas-share-both-texts')).toBeNull();
  });

  it('a save of a text or a heading writes that block alone: the others are as another tab left them', async () => {
    const other = async (change: (blocks: PageBlock[]) => PageBlock[]): Promise<void> => {
      await store.updateElement(pageId, pageBlocksPatch(change((await file()).atlas_page_blocks as PageBlock[]), () => 'Strahd') as Partial<Element>);
    };
    const cardOf = async (): Promise<unknown> => ((await file()).atlas_page_blocks as PageBlock[]).find(b => b.kind === 'element-card');
    const compact = { variant: 'compact', fields: [], showImage: false };
    await openBlock('The mists.');
    editor.type('The mists, mine.');
    await other(blocks => [...blocks.map(b => (b.id === 'c' ? { ...b, ...compact } as PageBlock : b)), { id: 'e', kind: 'prose', markdown: '' }]);
    await flushBeforeLeavingWorld();
    expect(await cardOf()).toMatchObject(compact);
    expect(((await file()).atlas_page_blocks as PageBlock[]).map(b => b.id)).toEqual(['h', 'p', 'c', 'q', 'e']);
    // Told or not, and once more after a save of its own; an id that moved is the file's.
    await other(blocks => blocks.map(b => (b.id === 'c' ? { ...b, variant: 'full', fields: ['name'] } as PageBlock : b)));
    await store.updateElement(pageId, { atlas_page_refs: ['c2000000-0000-0000-0000-000000000002'] } as Partial<Element>);
    editor.type('The mists, mine, and more.');
    await list();
    await done();
    expect(await cardOf()).toMatchObject({ elementId: 'c2000000-0000-0000-0000-000000000002', variant: 'full', fields: ['name'], showImage: false });
    expect(await story()).toContain('The mists, mine, and more.');

    await openBlock('Barovia');
    host.querySelector<HTMLInputElement>('.atlas-share-heading-input')!.value = 'Mine';
    await other(blocks => blocks.map(b => (b.id === 'c' ? { ...b, ...compact } as PageBlock : b)));
    host.querySelector('.atlas-share-heading-input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect(await cardOf()).toMatchObject(compact);
  });

  it('another tab turned the card in the text that is open: it is as that tab left it once the text is closed', async () => {
    await openBlock('The mists.');
    editor.type('The mists.\n\nMine.');
    await flushBeforeLeavingWorld();
    const moved = `# Barovia\n\nThe mists.\n\n${LINE}\n\nMine.\n\nThe end.`;
    await store.updateElement(pageId, { story: moved, atlas_page_blocks: ((await file()).atlas_page_blocks as PageBlock[]).map(b => (b.id === 'c' ? { ...b, variant: 'compact' } : b)) } as Partial<Element>);
    await list();
    await settle();
    editor.type(`${editor.text} More.`);
    await done();
    expect(((await file()).atlas_page_blocks as PageBlock[]).find(b => b.kind === 'element-card')).toMatchObject({ id: 'c', variant: 'compact' });
    expect(rows()).toEqual(['Barovia', 'The mists.', 'card', 'Mine. More.', 'The end.']);
  });

  it('what came between the last letter and the save is met in the file', async () => {
    await openBlock('The mists.');
    editor.type('Mine.');
    await store.updateElement(pageId, { story: START.replace('The mists.', 'Theirs.').replace('The end.', 'The very end.') } as Partial<Element>);
    await done();
    expect(await story()).toBe(START.replace('The mists.', 'Theirs.\n\nMine.').replace('The end.', 'The very end.'));
  });

  it('where the page has no blocks the open text is all of it, and a word of theirs changes that word alone', async () => {
    await store.updateElement(pageId, { atlas_page_blocks: undefined, atlas_page_refs: undefined, story: '# Barovia\n\nOne.\n\n* Two.\n\nThree.' } as unknown as Partial<Element>);
    await list();
    await settle();
    await openBlock('One.');
    editor.type('# Barovia\n\nOne.\n\n* Two.\n\nThree, mine.');
    await comesDown('# Barovia\n\nOne, theirs.\n\n* Two.\n\nThree.\n\n[ Strahd · element card ]\n\nFour.');
    expect(editor.text).toBe('# Barovia\n\nOne, theirs.\n\n* Two.\n\nThree, mine.');
    expect(rows()).toEqual(['open', 'card', 'Four.']);
    await done();
    expect(await story()).toBe('# Barovia\n\nOne, theirs.\n\n* Two.\n\nThree, mine.\n\n[ Strahd · element card ]\n\nFour.');
    expect(host.querySelector('.atlas-share-both-texts')).toBeNull();
  });

  it('a card they put in the middle of the open text is its line there, and a card once it is closed', async () => {
    await openBlock('The mists.');
    editor.type('The mists.\n\nMine.');
    await flushBeforeLeavingWorld();
    await comesDown(START.replace('The mists.', `The mists.\n\n${LINE}\n\nMine.`).replace(`Mine.\n\n${LINE}\n\n`, 'Mine.\n\n'));
    expect(editor.text).toBe(`The mists.\n\n${LINE}\n\nMine.`);
    editor.type(`${editor.text} More.`);
    await flushBeforeLeavingWorld();
    await settle();
    expect(rows()).toEqual(['Barovia', 'open', 'The end.']);
    await done();
    expect(await story()).toBe(`# Barovia\n\nThe mists.\n\n${LINE}\n\nMine. More.\n\nThe end.`);
    expect(rows()).toEqual(['Barovia', 'The mists.', 'card', 'Mine. More.', 'The end.']);
    // It is the card it was, with the fields chosen for it.
    expect(rowOf('The count.')).toBeTruthy();
  });

  it('a text emptied and closed is gone, and a card they put in it stays', async () => {
    await store.updateElement(pageId, { atlas_page_blocks: undefined, atlas_page_refs: undefined, story: 'One.\n\nTwo.' } as unknown as Partial<Element>);
    await list();
    await settle();
    await openBlock('One.');
    await comesDown(`One.\n\n${LINE}\n\nTwo.`);
    editor.type('');
    await done();
    expect(await story()).toBe(LINE);
    expect(rows()).toEqual(['card']);
    // With nothing of theirs in it, it is gone like any other.
    await comesDown(`${LINE}\n\nThree.`);
    await openBlock('Three.');
    editor.type('');
    await done();
    expect(rows()).toEqual(['card']);
    expect(((await file()).atlas_page_blocks as PageBlock[]).map(b => b.kind)).toEqual(['element-card']);
  });

  it('its text is gone from the page: what I wrote stays where it stood, what I did not touch goes', async () => {
    await openBlock('The mists.');
    editor.type('The mists, mine.');
    await comesDown(START.replace('The mists.\n\n', ''));
    expect(rows()).toEqual(['Barovia', 'open', 'card', 'The end.']);
    await done();
    expect(await story()).toBe(START.replace('The mists.', 'The mists, mine.'));
    await openBlock('The mists, mine.');
    editor.type('The mists, mine.\n\nAnd more.');
    await comesDown(START.replace('The mists.\n\n', ''));
    editor.type('');
    await done();
    expect(rows()).toEqual(['Barovia', 'card', 'The end.']);
    expect(await story()).toBe(START.replace('The mists.\n\n', ''));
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

  it('a heading whose block is gone: mine is saved where it stood, with the line', async () => {
    await openBlock('Barovia');
    const input = host.querySelector<HTMLInputElement>('.atlas-share-heading-input')!;
    input.value = 'Mine';
    await comesDown(START.replace('# Barovia\n\n', ''));
    expect(rows()).toEqual(['open', 'The mists.', 'card', 'The end.']);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect(await story()).toBe(START.replace('Barovia', 'Mine'));
    expect(rows()).toEqual(['line', 'Mine', 'The mists.', 'card', 'The end.']);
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

  it('left with a menu open and theirs not met yet: it is written at once, theirs with it, and the open editor is left alone', async () => {
    await openBlock('The mists.');
    editor.type('The mists, mine.');
    editor.busy = true;
    await comesDown(START.replace('The mists.', 'The mists, theirs.').replace('The end.', 'The very end.'));
    expect(await story()).not.toContain('mine');
    await flushBeforeLeavingWorld();
    const both = START.replace('The mists.', 'The mists, theirs.\n\nThe mists, mine.').replace('The end.', 'The very end.');
    expect(await story()).toBe(both);
    expect(editor.text).toBe('The mists, mine.');
    // Nobody left after all: theirs stands beside it once the menu is closed, and nothing stands twice.
    editor.type('The mists, mine, still.');
    editor.busy = false;
    await new Promise(r => setTimeout(r, 450));
    await settle();
    expect(rows()).toEqual(['Barovia', 'The mists, theirs.', 'line', 'open', 'card', 'The very end.']);
    expect(editor.text).toBe('The mists, mine, still.');
    await done();
    expect(await story()).toBe(both.replace('mine.', 'mine, still.'));
  });

  it('left with a menu open and a save that fails: it is written by the next one, whole', async () => {
    await openBlock('The mists.');
    editor.type('The mists.\n\nMine.');
    editor.busy = true;
    await comesDown(START.replace('The end.', 'The very end.').replace('The mists.', 'The mists, theirs.'));
    const write = store.updateElementWith.bind(store);
    store.updateElementWith = async (_id, mutate) => { mutate((await store.getElement(pageId))!); throw new Error('disk full'); };
    await flushBeforeLeavingWorld();
    store.updateElementWith = write;
    window.location.hash = `#/w/${WID}/share`;
    await settle();
    expect(await story()).toBe(START.replace('The end.', 'The very end.').replace('The mists.', 'The mists, theirs.\n\nMine.'));
  });

  it('left while theirs came: both are in the page, and the line is said on the way out', async () => {
    await openBlock('The mists.');
    editor.type('Mine.');
    await store.updateElement(pageId, { story: START.replace('The mists.', 'Theirs.') } as Partial<Element>);
    window.location.hash = `#/w/${WID}/share`;
    await settle();
    expect(await story()).toBe(START.replace('The mists.', 'Theirs.\n\nMine.'));
    expect(toasts.info).toHaveBeenCalledWith(BOTH_TEXTS);
  });

  describe('a text that could not be written', () => {
    const refuse = (): (() => void) => {
      const write = store.updateElementWith.bind(store);
      store.updateElementWith = async () => { throw new Error('disk full'); };
      return () => { store.updateElementWith = write; };
    };
    /** The write fails after the file was read, as a full disk does. */
    const refuseLate = (): (() => void) => {
      const write = store.updateElementWith.bind(store);
      store.updateElementWith = async (id, mutate) => { mutate(structuredClone((await store.getElement(id))!)); throw new Error('disk full'); };
      return () => { store.updateElementWith = write; };
    };
    const goTo = async (hash: string): Promise<void> => { window.location.hash = hash; await settle(); };
    for (const how of ['a menu is open', 'the file is ahead of the list', 'it was met first']) it(`left when theirs had come and ${how}: theirs stays, and mine`, async () => {
      await openBlock('The mists.');
      editor.type('The mists.\n\nMine.');
      const theirs = START.replace('The mists.', 'The mists, theirs.\n\nTheirs.');
      const again = refuseLate();
      if (how === 'the file is ahead of the list') await store.updateElement(pageId, { story: theirs } as Partial<Element>);
      else { editor.busy = how === 'a menu is open'; await comesDown(theirs); }
      await goTo(`#/w/${WID}/share`);
      editor.busy = false;
      again();
      await list();
      await goTo(`#/w/${WID}/share/${pageId}`);
      await settle();
      expect(editor.text).toContain('Theirs.');
      await done();
      expect(await story()).toBe(START.replace('The mists.', 'The mists, theirs.\n\nTheirs.\n\nMine.'));
    });
    it('and left while Done writes it, more typed meanwhile: once, and theirs with it', async () => {
      await openBlock('The mists.');
      editor.type('The mists, mine.');
      await store.updateElement(pageId, { story: START.replace('The end.', 'The end.\n\nTheirs.').replace('The mists.', 'The mists.\n\nTheirs too.') } as Partial<Element>);
      // The file is slow to be read: the page is left before Done's save gets to it.
      const write = store.updateElementWith.bind(store);
      store.updateElementWith = async (id, mutate) => { await new Promise(r => setTimeout(r, 60)); return write(id, mutate); };
      host.querySelector<HTMLElement>('.is-editing .atlas-share-block-done')!.click();
      await new Promise(r => setTimeout(r, 2));
      editor.type('The mists, mine, late.');
      await goTo(`#/w/${WID}/share`);
      await new Promise(r => setTimeout(r, 150));
      await settle();
      expect(await story()).toBe(START.replace('The end.', 'The end.\n\nTheirs.').replace('The mists.', 'The mists, mine, late.\n\nTheirs too.'));
    });
    it('can be given up, asked once', async () => {
      await openBlock('The mists.');
      const again = refuse();
      editor.type('The mists, mine.');
      expect(host.querySelector('.atlas-share-block-discard')).toBeNull();
      await done();
      const asked = vi.spyOn(window, 'confirm').mockReturnValue(false);
      host.querySelector<HTMLElement>('.atlas-share-block-discard')!.click();
      expect(rows()[1]).toBe('open');
      asked.mockReturnValue(true);
      host.querySelector<HTMLElement>('.atlas-share-block-discard')!.click();
      await settle();
      again();
      expect([asked.mock.calls.length, rows()[1], await story()]).toEqual([2, 'The mists.', START]);
      asked.mockRestore();
      await goTo(`#/w/${WID}/share`);
      await goTo(`#/w/${WID}/share/${pageId}`);
      expect(rows()[1]).toBe('The mists.');
    });
    it('in a world that is view-only by the time one comes back, can be copied', async () => {
      await openBlock('The mists.');
      const again = refuse();
      editor.type('The mists, mine.');
      await goTo(`#/w/${WID}/share`);
      again();
      unmount();
      const { registry } = getState();
      patchSlice('registry', { ...registry, worlds: registry.worlds.map(w => ({ ...w, api: { read_only: true } })) } as never);
      window.location.hash = `#/w/${WID}/share/${pageId}`;
      unmount = mountShareRoom(host, toasts as unknown as ToastManager);
      await settle();
      const [sentence, , , more] = toasts.show.mock.calls.pop()!;
      expect(sentence).toBe('What you typed on this page was not saved, and this world is view-only now.');
      const copied = vi.fn(async () => {});
      vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: copied } });
      more.actions[0].run();
      vi.unstubAllGlobals();
      expect(copied).toHaveBeenCalledWith('The mists, mine.');
    });
    it('at Done stays open with what was typed in it, and the next Done writes it', async () => {
      await openBlock('The mists.');
      const again = refuse();
      editor.type('The mists, mine.');
      await done();
      expect([rows()[1], editor.text, toasts.problem.mock.calls.length]).toEqual(['open', 'The mists, mine.', 1]);
      // Nothing else is opened over it either.
      rowOf('The end.').querySelector<HTMLElement>('.atlas-share-block-content')!.click();
      await settle();
      expect(rows()[1]).toBe('open');
      again();
      await done();
      expect(await story()).toBe(START.replace('The mists.', 'The mists, mine.'));
      expect(rows()[1]).toBe('The mists, mine.');
    });
    it('on another page being chosen is there again when one comes back, with what somebody else wrote meanwhile', async () => {
      await openBlock('The mists.');
      const again = refuse();
      editor.type('The mists, mine.');
      window.location.hash = `#/w/${WID}/share`;
      await settle();
      again();
      expect(await story()).toBe(START);
      await comesDown(START.replace('The end.', 'The very end.'));
      window.location.hash = `#/w/${WID}/share/${pageId}`;
      await settle();
      expect([rows()[1], editor.text]).toEqual(['open', 'The mists, mine.']);
      await done();
      expect(await story()).toBe(START.replace('The mists.', 'The mists, mine.').replace('The end.', 'The very end.'));
    });
    it('and whose block is gone meanwhile is written when one comes back', async () => {
      await openBlock('The mists.');
      const again = refuse();
      editor.type('The mists, mine.');
      window.location.hash = `#/w/${WID}/share`;
      await settle();
      again();
      await store.updateElement(pageId, { ...pageBlocksPatch([{ id: 'h', kind: 'heading', text: 'Barovia', level: 1 }], () => 'Strahd') } as Partial<Element>);
      await list();
      window.location.hash = `#/w/${WID}/share/${pageId}`;
      await settle();
      expect(await story()).toBe('# Barovia\n\nThe mists, mine.');
    });
    it('a heading too', async () => {
      await openBlock('Barovia');
      const again = refuse();
      const input = host.querySelector<HTMLInputElement>('.atlas-share-heading-input')!;
      input.value = 'The Valley';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await settle();
      expect([rows()[0], host.querySelector<HTMLInputElement>('.atlas-share-heading-input')!.value]).toEqual(['open', 'The Valley']);
      again();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await settle();
      expect(await story()).toBe(START.replace('Barovia', 'The Valley'));
    });
  });

  it('letters typed while Done writes are written too', async () => {
    await openBlock('The mists.');
    const write = store.updateElementWith.bind(store);
    store.updateElementWith = async (id, mutate) => { const made = await write(id, mutate); await new Promise(r => setTimeout(r, 8)); return made; };
    editor.type('The mists, mine.');
    host.querySelector<HTMLElement>('.is-editing .atlas-share-block-done')!.click();
    await new Promise(r => setTimeout(r, 4));
    editor.type('The mists, mine, late.');
    await settle();
    await settle();
    expect(await story()).toBe(START.replace('The mists.', 'The mists, mine, late.'));
    expect(rows()[1]).toBe('The mists, mine, late.');
  });
});
