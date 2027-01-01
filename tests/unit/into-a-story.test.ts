/**
 * The way into a story (1.172.0): the words of a box on Home are a press, a story opened by one has the caret after its
 * last letter, the writing room with nothing picked shows the stories there are, and a world's only one opens by itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldMeta, type WorldRegistryEntry } from '../../src/core/types';
import { elementHash, homeHash, navigate, writingHash } from '../../src/core/router';
import { forgetRecordsForTests } from '../../src/core/scene-record';
import { buildStrandPanel, resetStrandTabForTests } from '../../src/middle/home-strand';
import { openStoryToWrite } from '../../src/middle/story-caret';
import { mountWriting } from '../../src/middle/writing';
import { resetWritingWorkspaceMemory } from '../../src/middle/writing-workspace';
import type { ToastManager } from '../../src/ui/toast-manager';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-into';
const S = '0192a000-0000-7000-8000-000000000a01';
const S2 = '0192a000-0000-7000-8000-000000000a02';
const C = '0192a000-0000-7000-8000-000000000d01';
const L = '0192a000-0000-7000-8000-000000000c01';
const id = (n: number) => `0192a000-0000-7000-8000-000000000e${String(n).padStart(2, '0')}`;
const toasts = { info() {}, error() {}, success() {}, warning() {}, show() {} } as unknown as ToastManager;

let store: MockFolderStore;
let host: HTMLElement;
let unmounts: Array<() => void> = [];

const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 0)); };
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise(r => setTimeout(r, 10));
  await settle();
}
async function put(type: string, eid: string, name: unknown, extra: Record<string, unknown> = {}): Promise<void> {
  await store.createElementVerbatim(type as never, { id: eid, type, name, ...extra } as unknown as Element);
}
const refresh = async () => patchSlice('data', { elements: await store.listElements(), loading: false } as never);
async function open(entry: Partial<WorldRegistryEntry> = {}, mark?: unknown): Promise<void> {
  await store.writeWorldMeta((mark ? { x_strand: mark } : {}) as unknown as Partial<WorldMeta>);
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: await store.readWorldMeta() } as never);
  await refresh();
}
function home(): void {
  host.innerHTML = '';
  host.appendChild(buildStrandPanel(W, { alone: false, redraw: home }));
}
function room(): HTMLElement {
  const t = document.body.appendChild(document.createElement('div'));
  unmounts.push(mountWriting(t, toasts));
  return t;
}
const words = (box: string) => host.querySelector<HTMLElement>(`[data-box="${box}"] .atlas-home-strand-box-text`);
const editor = () => (document.querySelector('.ProseMirror') as unknown as { editor: Editor } | null)?.editor ?? null;
const opened = () => until(() => !!editor());
/** What stands before the caret in its own block, and whether the text has the focus. */
const caret = () => {
  const ed = editor()!;
  const { $from, empty } = ed.state.selection;
  return { before: $from.parent.textBetween(0, $from.parentOffset), atEnd: $from.parentOffset === $from.parent.content.size, empty, focused: document.activeElement === ed.view.dom };
};
const rows = (t: HTMLElement) => [...t.querySelectorAll<HTMLElement>('[data-story-id]')].map(r => [...r.children].map(c => c.textContent));
const tour = (on: boolean) => { if (on) localStorage.setItem('atlas_tour_v1', JSON.stringify({ active: true })); else localStorage.removeItem('atlas_tour_v1'); };

beforeEach(async () => {
  localStorage.clear();
  forgetRecordsForTests();
  store = new MockFolderStore();
  setActiveStore(store as never);
  host = document.body.appendChild(document.createElement('div'));
  window.location.hash = homeHash(W);
  await settle();
});
afterEach(async () => {
  for (const u of unmounts) u();
  unmounts = [];
  await settle();
  vi.restoreAllMocks();
  resetStrandTabForTests();
  resetWritingWorkspaceMemory();
  setActiveStore(null);
  document.body.innerHTML = '';
  window.location.hash = '';
  await settle();
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false } as never);
});

describe('the words on a box', () => {
  const three = async (entry: Partial<WorldRegistryEntry> = {}) => {
    await put('narrative', S, 'The crossing', { supertype: 'Book', story: 'The ferry left. Anders stayed.' });
    await put('character', C, 'Tove', { description: 'She rows.' });
    await put('location', L, 'The quay', { description: 'Old stones.' });
    await open(entry, { narrative: S, character: C, location: L });
    home();
  };
  it('open what the name opens, in every box of a three, and are no link or Tab stop of their own', async () => {
    await three();
    for (const [box, to] of [['narrative', writingHash(W, S)], ['character', elementHash(W, C)], ['location', elementHash(W, L)]] as const) {
      window.location.hash = homeHash(W);
      const p = words(box)!;
      expect([p.tagName, p.hasAttribute('role'), p.hasAttribute('tabindex'), p.hasAttribute('title')]).toEqual(['P', false, false, false]);
      p.click();
      expect(window.location.hash).toBe(to);
      await settle();
    }
  });
  it('in a five too', async () => {
    await put('narrative', S, 'The crossing', { supertype: 'Book', story: 'The ferry left.', protagonist: C });
    await put('character', C, 'Tove', { description: 'She rows.' });
    await open({}, { narrative: S, event: null, location: null });
    home();
    expect(host.querySelector('[data-box="narrative"]')).not.toBeNull();
    words('character')!.click();
    expect(window.location.hash).toBe(elementHash(W, C));
    await settle();
    words('narrative')!.click();
    expect(window.location.hash).toBe(writingHash(W, S));
  });
  it('open nothing where the press ended a selection of them', async () => {
    await three();
    const p = words('narrative')!;
    window.getSelection()!.selectAllChildren(p);
    p.click();
    expect(window.location.hash).toBe(homeHash(W));
    window.getSelection()!.removeAllRanges();
    p.click();
    expect(window.location.hash).toBe(writingHash(W, S));
  });
  it('are words alone under the guided tour', async () => {
    tour(true);
    await three();
    words('narrative')!.click();
    expect(window.location.hash).toBe(homeHash(W));
  });

  it('bring the caret after the last letter, and so does the name; once, and only for that press', async () => {
    await three();
    for (const press of [() => words('narrative')!.click(), () => host.querySelector<HTMLElement>('[data-strand-key="narrative:open"]')!.click()]) {
      press();
      room();
      await opened();
      expect(caret()).toEqual({ before: 'The ferry left. Anders stayed.', atEnd: true, empty: true, focused: true });
      unmounts.pop()!();
      // Once: opened again by its address, nothing has the caret.
      room();
      await opened();
      expect(caret().focused).toBe(false);
      unmounts.pop()!();
      window.location.hash = homeHash(W);
      await settle();
    }
  });
  it('bring none to whoever has begun to type in a field beside it meanwhile', async () => {
    await put('narrative', S, 'The ferry', { supertype: 'Book', story: 'The ferry left.' }); await open();
    const field = document.body.appendChild(document.createElement('input'));
    openStoryToWrite(W, S); await settle();
    room(); field.focus();
    await opened();
    expect(document.activeElement).toBe(field);
  });
  it('bring none once the address went elsewhere meanwhile', async () => {
    await three();
    words('narrative')!.click();
    await settle();
    window.location.hash = homeHash(W);
    await settle();
    window.location.hash = writingHash(W, S);
    room();
    await opened();
    expect(caret().focused).toBe(false);
  });
  it('bring none in a view-only world, nor on a story somebody else wrote', async () => {
    for (const entry of [
      { state: 'api-linked', api: { read_only: true } },
      { state: 'api-linked', api: { member_role: 'contributor', membership: 'me' } },
    ] as unknown as Array<Partial<WorldRegistryEntry>>) {
      store = new MockFolderStore();
      setActiveStore(store as never);
      await put('narrative', S, 'The crossing', { supertype: 'Book', story: 'The ferry left.', created_by: 'another' });
      await open(entry);
      openStoryToWrite(W, S);
      room();
      await opened();
      expect(caret().focused).toBe(false);
      unmounts.pop()!();
      window.location.hash = homeHash(W);
      await settle();
    }
  });
  it('bring none to the compiled view', async () => {
    await put('narrative', S, 'The crossing', { supertype: 'Book', story: 'The ferry left.' });
    await put('narrative', S2, 'One', { supertype: 'Chapter', story: 'Fog.', parent_narrative: S });
    await open();
    openStoryToWrite(W, S);
    room();
    await until(() => !!document.querySelector('.atlas-writing-compiled'));
    expect(editor()).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
  it('after the last letter: of a list, before an empty line, after a table kept as typed, in an empty story', async () => {
    const cases: Array<[string, string]> = [
      ['Fog.\n\n- one\n- two', 'two'],
      ['Fog.\n\n## Night', 'Night'],
      ['Fog.\n\n| a | b |\n|---|---|\n| 1 | 2 |', ''],
      ['', ''],
    ];
    for (const [story, before] of cases) {
      store = new MockFolderStore();
      setActiveStore(store as never);
      forgetRecordsForTests();
      await put('narrative', S, 'The crossing', { supertype: 'Book', story });
      await open();
      openStoryToWrite(W, S);
      room();
      await opened();
      expect(caret(), story).toEqual({ before, atEnd: true, empty: true, focused: true });
      unmounts.pop()!();
      window.location.hash = homeHash(W);
      await settle();
    }
  });
});

describe('the writing room with nothing picked', () => {
  it('shows the tree\'s roots by name, in its order, each with its first words, the tiers at the foot', async () => {
    await put('narrative', S, 'The crossing', { supertype: 'Book', order: 1, story: 'The [ferry](ow://object/x) left.\n\nIt rained.' });
    await put('narrative', S2, 'Night', { supertype: 'Chapter', parent_narrative: S, story: 'Dark.' });
    await put('narrative', id(1), '  ', { supertype: 'Draft', order: 0 });
    await put('narrative', id(2), 42, { supertype: 'Book', order: 2, description: 'A ghost story.' });
    await put('narrative', id(3), 'Not in the tree', {});
    await open();
    window.location.hash = writingHash(W);
    const t = room();
    await settle();
    expect(rows(t)).toEqual([['The unnamed draft'], ['The crossing', 'The ferry left. It rained.'], ['The unnamed book', 'A ghost story.']]);
    expect(t.querySelector<HTMLAnchorElement>(`[data-story-id="${S}"]`)!.getAttribute('href')).toBe(writingHash(W, S));
    expect(t.querySelector('.atlas-writing-stories')!.lastElementChild!.className).toBe('atlas-writing-landing-labels');
    expect(t.textContent).not.toContain('from the sidebar');
    expect(window.location.hash).toBe(writingHash(W));
  });
  it('twelve, then how many more, and the press shows them with the focus on the first of them', async () => {
    for (let i = 0; i < 15; i++) await put('narrative', id(i), `Story ${i}`, { supertype: 'Book', order: i });
    await open();
    window.location.hash = writingHash(W);
    const t = room();
    await settle();
    const more = () => t.querySelector<HTMLButtonElement>('[data-role="writing-stories-more"]');
    expect([rows(t).length, more()!.textContent]).toEqual([12, '+3 more']);
    more()!.click();
    expect([rows(t).length, more()]).toEqual([15, null]);
    expect((document.activeElement as HTMLElement).dataset.storyId).toBe(id(12));
  });
  it('under the list the two presses of the empty room, in the world\'s own words; what is made there opens to write, last in the tree', async () => {
    await put('narrative', S, 'The crossing', { supertype: 'Saga', order: 3, story: 'Fog.' });
    await put('narrative', S2, 'Night', { supertype: 'Saga', order: 4 });
    await open({ writing_labels: { l1: 'Saga', l2: 'Act', l3: 'Scene', l4: 'Sketch' } } as never);
    window.location.hash = writingHash(W);
    const t = room();
    await settle();
    const acts = [...t.querySelectorAll<HTMLButtonElement>('.atlas-writing-stories-acts button')];
    expect(acts.map(b => b.lastElementChild!.textContent)).toEqual(['New saga', 'New sketch']);
    acts[1].click();
    const name = document.querySelector<HTMLInputElement>('input[name="narrative-name"]')!;
    name.value = 'Dawn';
    document.querySelector<HTMLButtonElement>('[data-action="create"]')!.click();
    await opened();
    const made = getState().data.elements.find(e => e.name === 'Dawn') as unknown as Record<string, unknown>;
    expect([made.supertype, made.order]).toEqual(['Sketch', 5]);
    expect(window.location.hash).toBe(writingHash(W, made.id as string));
    expect(caret()).toEqual({ before: '', atEnd: true, empty: true, focused: true });
  });
  it('a world\'s markup in a name or a text stays words; a view-only world has the list and no Edit', async () => {
    await put('narrative', S, '<img src=x>', { supertype: 'Book', story: '<b>Bold</b>' });
    await put('narrative', S2, 'Two', { supertype: 'Book' });
    await open({ state: 'api-linked', api: { read_only: true } } as never);
    window.location.hash = writingHash(W);
    const t = room();
    await settle();
    expect(rows(t)[0][0]).toBe('<img src=x>');
    expect(t.querySelector('.atlas-writing-stories img, .atlas-writing-stories b')).toBeNull();
    expect(t.querySelector('.atlas-writing-landing-labels-edit, .atlas-writing-stories button')).toBeNull();
  });
  it('a tick that changes nothing of it leaves the row under the finger, one that does keeps the focus', async () => {
    await put('narrative', S, 'One', { supertype: 'Book', order: 0 });
    await put('narrative', S2, 'Two', { supertype: 'Book', order: 1 });
    await open();
    window.location.hash = writingHash(W);
    const t = room();
    await settle();
    const row = t.querySelector<HTMLElement>(`[data-story-id="${S2}"]`)!;
    row.focus();
    await refresh();
    expect(t.querySelector(`[data-story-id="${S2}"]`)).toBe(row);
    await store.updateElement(S, { name: 'Uno' } as never);
    await refresh();
    expect(rows(t)[0]).toEqual(['Uno']);
    expect((document.activeElement as HTMLElement).dataset.storyId).toBe(S2);
  });
  it('under the guided tour it says what it said, and opens nothing by itself', async () => {
    tour(true);
    await put('narrative', S, 'The crossing', { supertype: 'Book' });
    await open();
    window.location.hash = writingHash(W);
    const t = room();
    await settle();
    expect(t.textContent!.replace(/\s+/g, ' ')).toContain('Pick a book, chapter, scene, or draft from the sidebar to begin.');
    expect([rows(t), window.location.hash]).toEqual([[], writingHash(W)]);
  });
});

describe('a world\'s only story', () => {
  const one = async () => { await put('narrative', S, 'The crossing', { supertype: 'Book', story: 'Fog.' }); await open(); };
  it('opens by itself, in the address\'s place, with no caret', async () => {
    await one();
    const steps = history.length;
    const went = vi.fn();
    window.addEventListener('hashchange', went);
    navigate(writingHash(W));
    expect(history.length).toBe(steps + 1);
    room();
    await opened();
    window.removeEventListener('hashchange', went);
    expect(window.location.hash).toBe(writingHash(W, S));
    // No step of its own: Back leads to where one was.
    expect(history.length).toBe(steps + 1);
    expect(caret().focused).toBe(false);
  });
  it('is not led into again by Back, nor once the other of two has been deleted', async () => {
    await put('character', C, 'Tove'); await open(); const t = room();
    navigate(writingHash(W)); await settle();
    await put('narrative', S, 'The ferry', { supertype: 'Book' }); await refresh();
    navigate(writingHash(W, S)); await opened();
    navigate(writingHash(W)); await settle();
    expect([window.location.hash, rows(t).length]).toEqual([writingHash(W), 1]);
    await put('narrative', S2, 'The quay', { supertype: 'Book' }); await refresh();
    navigate(writingHash(W, S)); await opened();
    await store.deleteElement(S2); await refresh(); await settle();
    navigate(writingHash(W)); await settle();
    expect([window.location.hash, rows(t).length]).toEqual([writingHash(W), 1]);
    // Come to from elsewhere it opens again.
    navigate(homeHash(W)); await settle();
    navigate(writingHash(W)); await opened();
    expect(window.location.hash).toBe(writingHash(W, S));
  });
  it('waits for the world to be read, and then opens', async () => {
    await one();
    patchSlice('data', { elements: [], loading: true } as never);
    window.location.hash = writingHash(W);
    room();
    await settle();
    expect(window.location.hash).toBe(writingHash(W));
    await refresh();
    await settle();
    expect(window.location.hash).toBe(writingHash(W, S));
  });
  // The page's own trash writes first and then goes to the room; the tree's goes first.
  for (const first of ['the page\'s trash', 'the tree beside it']) {
    it(`a delete that leaves one shows the list: ${first}`, async () => {
      await one();
      await put('narrative', S2, 'Two', { supertype: 'Book' });
      await refresh();
      window.location.hash = writingHash(W, S2);
      const t = room();
      await opened();
      if (first === 'the tree beside it') navigate(writingHash(W));
      await store.deleteElement(S2);
      await refresh();
      if (first === 'the page\'s trash') navigate(writingHash(W));
      await settle();
      expect([window.location.hash, rows(t)]).toEqual([writingHash(W), [['The crossing', 'Fog.']]]);
    });
  }
  it('one of a tree of two does not, nor where an address names a story that is not there', async () => {
    await one();
    window.location.hash = writingHash(W, S2);
    const t = room();
    await settle();
    expect([window.location.hash, rows(t).length]).toEqual([writingHash(W, S2), 1]);
    unmounts.pop()!();
    await put('narrative', S2, 'Two', { supertype: 'Chapter', parent_narrative: S });
    await refresh();
    window.location.hash = writingHash(W);
    room();
    await settle();
    expect(window.location.hash).toBe(writingHash(W));
    expect(getState().active!.worldId).toBe(W);
  });
});
