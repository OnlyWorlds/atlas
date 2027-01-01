/**
 * A scene somebody else has changed is never written over unasked (1.152.1): the writing room over the sync engine
 * itself. A pull brings a colleague's text while the scene stands open, and the next letter must not take it away.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type WorldRegistryEntry } from '../../src/core/types';
import { ATLAS_LOCAL_ONLY_FIELDS } from '../../src/core/constants';
import { writingHash } from '../../src/core/router';
import { forgetRecordsForTests, remapRecords } from '../../src/core/scene-record';
import { persistFieldPatch } from '../../src/middle/element-detail-fields';
import { bulkLinkNarratives } from '../../src/middle/writing-bulk-link';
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
  await client.createElement('narrative', { id: S, type: 'narrative', name: 'The crossing', story: 'The ferry left.' });
  await engine.syncNow();
  setActiveStore(folder as never);
  patchSlice('registry', { ...defaultRegistry(), pin: '1234', sync_debounce_ms: WAIT, worlds: [{ id: W, name: 'W', state: 'api-linked', api: { world_id: 's', api_key: 'k' } } as unknown as WorldRegistryEntry] });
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

/** My text as this browser keeps it. */
const keyOf = (w: string, id: string) => `atlas_scene_waits_${w}:${id}`;
const waitingFor = (w: string, id: string): { markdown: string; json: unknown } | null => {
  const kept = JSON.parse(localStorage.getItem(keyOf(w, id)) ?? 'null') as { markdown?: string; json: unknown } | null;
  return typeof kept?.markdown === 'string' ? { markdown: kept.markdown, json: kept.json } : null;
};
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
    patchSlice('registry', { ...defaultRegistry(), pin: '1234', sync_debounce_ms: WAIT, worlds: [{ id: W, name: 'W', state: 'api-linked', api: { world_id: 's', api_key: 'k', read_only: true } } as unknown as WorldRegistryEntry] });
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

const block = () => document.querySelector<HTMLElement>('[data-role="writing-theirs"]');
const act = (name: string) => document.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)!;
const mine = () => document.querySelector<HTMLElement>('[data-role="writing-mine"]');
const saved = () => document.querySelector('[data-role="writing-saved"]')?.textContent;
const T = '0192a000-0000-7000-8000-000000000f02';
const go = async (id: string): Promise<void> => { window.location.hash = writingHash(W, id); await pass(5); };
/** Typed and not saved, and a colleague's text brought to the folder meanwhile. */
async function both(theirs = 'The ferry never left.'): Promise<void> {
  client.__server_mutate('narrative', S, { story: theirs });
  await engine.pullNow();
  type(' Late.');
  await pause();
}

describe('the choice, with something unsaved', () => {
  let said: string[];
  beforeEach(async () => {
    said = [];
    vi.spyOn(toastManager, 'show').mockImplementation(m => { said.push(m); });
    vi.spyOn(toastManager, 'info').mockImplementation(m => { said.push(m); });
    await folder.createElementVerbatim('narrative' as never, { id: T, type: 'narrative', name: 'The far shore', story: 'Fog.' } as never);
    await list();
  });

  it('stands over the prose with three presses, the caret where it was, and nothing is saved while one types on', async () => {
    const dom = document.querySelector('.ProseMirror');
    client.__server_mutate('narrative', S, { story: 'The <b>ferry</b> [never](ow://event/0192a000-0000-7000-8000-000000000f09) left.' });
    await engine.pullNow();
    type(' Late.');
    editor().commands.setTextSelection(6);
    editor().view.focus();
    await pause();
    expect(block()!.firstElementChild!.textContent).toBe('Somebody changed this scene meanwhile. Yours is not saved yet.');
    expect([...block()!.querySelectorAll('button')].map(b => b.textContent)).toEqual(['See theirs', 'Keep theirs', 'Save mine']);
    expect(block()!.parentElement!.nextElementSibling!.className).toBe('atlas-writing-workspace-body');
    expect([document.querySelector('.ProseMirror') === dom, editor().isFocused, editor().state.selection.from, saved()]).toEqual([true, true, 6, '']);
    const theirs = block()!.querySelector<HTMLElement>('.atlas-writing-notice-text')!;
    expect(theirs.hidden).toBe(true);
    act('theirs-see').click();
    expect([theirs.hidden, theirs.textContent, theirs.querySelector('b'), theirs.tabIndex, act('theirs-see').getAttribute('aria-expanded')]).toEqual([false, 'The <b>ferry</b> never left.', null, 0, 'true']);
    type(' On.');
    await pass(60_000);
    expect([await inFolder(), saved(), block() !== null, editor().getText()]).toEqual(['The <b>ferry</b> [never](ow://event/0192a000-0000-7000-8000-000000000f09) left.', '', true, 'The ferry left. Late. On.']);
    expect(waitingFor(W, S)!.markdown).toBe('The ferry left. Late. On.');
  });

  it('Save mine writes mine against the text that was shown; a newer one is offered in its turn', async () => {
    await both();
    await pulled('The ferry sank.');
    await pass(20);
    // What is shown stays what is read, until a press.
    expect(block()!.textContent).toContain('The ferry never left.');
    act('theirs-mine').click();
    await pass(20);
    expect([await inFolder(), block()!.textContent!.includes('The ferry sank.'), saved()]).toEqual(['The ferry sank.', true, '']);
    act('theirs-mine').click();
    await pass(20);
    expect([await inFolder(), block(), saved(), waitingFor(W, S)]).toEqual(['The ferry left. Late.', null, 'Saved', null]);
    await engine.syncNow();
    expect(online()).toBe('The ferry left. Late.');
    type(' On.');
    await pause();
    expect(await inFolder()).toBe('The ferry left. Late. On.');
  });

  it('Save mine that fails keeps the text, here and beside the folder, and Try again writes it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await both();
    const real = folder.updateElementWith.bind(folder);
    const write = vi.spyOn(folder, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    act('theirs-mine').click();
    await pass(20);
    expect([editor().getText(), waitingFor(W, S)!.markdown]).toEqual(['The ferry left. Late.', 'The ferry left. Late.']);
    write.mockImplementation(real);
    type('!');
    await pause();
    expect([await inFolder(), waitingFor(W, S)]).toEqual(['The ferry left. Late.!', null]);
  });

  it('Save mine that fails on a scene opened with its text waiting is written by Retry now', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await both();
    await go(T);
    await go(S);
    const write = vi.spyOn(folder, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    act('theirs-mine').click();
    await pass(20);
    write.mockRestore();
    const retry = vi.mocked(toastManager.show).mock.calls.flatMap(c => c[3]?.actions ?? []).find(a => /again|retry/i.test(a.label))!;
    void retry.run();
    await pass(20);
    expect([await inFolder(), waitingFor(W, S)]).toEqual(['The ferry left. Late.', null]);
  });

  it('what waits is the newest text: brought up at a save that fails, and an older one never outlives the text saved since', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await both();
    const write = vi.spyOn(folder, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    act('theirs-mine').click();
    await pass(20);
    type(' On.');
    await pause();
    expect(waitingFor(W, S)!.markdown).toBe('The ferry left. Late. On.');
    write.mockRestore();
    type(' And on.');
    await pause();
    expect([await inFolder(), waitingFor(W, S)]).toEqual(['The ferry left. Late. On. And on.', null]);
    // The storage fills after the first of a second choice was kept: that one is older than what is saved then.
    await folder.updateElement(S, { story: 'Theirs again.' } as never);
    type(' More.');
    await pause();
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) { if (k.startsWith('atlas_scene_waits')) throw new DOMException('full', 'QuotaExceededError'); real.call(this, k, v); });
    type(' Newest.');
    await pause();
    expect(waitingFor(W, S)!.markdown).toBe('The ferry left. Late. On. And on. More.');
    act('theirs-mine').click();
    await pass(20);
    expect([await inFolder(), waitingFor(W, S)]).toEqual(['The ferry left. Late. On. And on. More. Newest.', null]);
  });

  it('a save of mine that is answered after theirs came takes neither the choice nor my text with it', async () => {
    const real = folder.updateElementWith.bind(folder);
    let answer = (): void => {};
    vi.spyOn(folder, 'updateElementWith').mockImplementationOnce(async (id, m) => { const now = await real(id, m); await new Promise<void>(r => { answer = r; }); return now; });
    type(' Late.');
    await pause();
    await folder.updateElement(S, { story: 'Theirs.' } as never);
    await list();
    await pass(20);
    expect(block()).not.toBeNull();
    answer();
    await pass(20);
    expect([block() !== null, waitingFor(W, S)!.markdown, await inFolder(), saved()]).toEqual([true, 'The ferry left. Late.', 'Theirs.', '']);
  });

  it('Keep theirs draws theirs as the file has it, and mine stands over it to be copied until the scene is left', async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { copied.push(t); } }, configurable: true });
    await both();
    await pulled('The ferry sank.');
    act('theirs-keep').click();
    await pass(20);
    expect([editor().getText(), block(), await inFolder(), waitingFor(W, S)]).toEqual(['The ferry sank.', null, 'The ferry sank.', null]);
    expect(mine()!.firstElementChild!.textContent).toBe('Your text stands here to be copied, and goes when you leave the scene.');
    // Nothing goes on the clipboard unasked.
    expect(copied).toEqual([]);
    const text = mine()!.querySelector<HTMLElement>('.atlas-writing-notice-text')!;
    expect([text.textContent, text.hidden]).toEqual(['The ferry left. Late.', true]);
    act('yours-see').click();
    expect([text.hidden, act('yours-see').textContent]).toEqual([false, 'Hide yours']);
    act('mine-copy').click();
    await pass(5);
    expect([copied, act('mine-copy').textContent]).toEqual([['The ferry left. Late.'], 'Copied']);
    type(' Then.');
    await pause();
    expect([await inFolder(), mine() !== null, saved()]).toEqual(['The ferry sank. Then.', true, 'Saved']);
    await go(T);
    await pass(250);
    await go(S);
    expect(mine()).toBeNull();
  });

  it('a press by a key gives the focus back to the prose', async () => {
    for (const how of ['theirs-keep', 'theirs-mine']) {
      await both(`Theirs, ${how}.`);
      act(how).focus();
      act(how).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
      await pass(20);
      expect(editor().view.dom.contains(document.activeElement), how).toBe(true);
      await pause();
    }
  });

  for (const how of ['another scene', 'the room', 'the page put away', 'nothing: the tab was killed'] as const) {
    it(`left open, my text waits and the block stands there again: ${how}`, async () => {
      await both();
      type(' On.');
      if (how.startsWith('nothing')) {
        // As a kill leaves it: only what was kept at the last pause.
        await pause();
        const kept = localStorage.getItem(keyOf(W, S))!;
        unmount();
        await pass(250);
        localStorage.setItem(keyOf(W, S), kept);
        forgetRecordsForTests();
      } else if (how === 'the page put away') { window.dispatchEvent(new Event('pagehide')); expect(waitingFor(W, S)!.markdown).toBe('The ferry left. Late. On.'); unmount(); }
      else if (how === 'another scene') await go(T);
      else { window.location.hash = `#/w/${W}`; unmount(); }
      await pass(250);
      expect(said.filter(m => m.includes('waits there'))).toEqual(['Your text of The crossing waits there.']);
      expect(await inFolder()).toBe('The ferry never left.');
      if (how === 'another scene') { expect(editor().getText()).toBe('Fog.'); await go(S); } else {
        document.body.innerHTML = '';
        window.location.hash = writingHash(W, S);
        unmount = mountWritingWorkspace(document.body.appendChild(document.createElement('div')));
        await pass(5);
      }
      expect([editor().getText(), block() !== null, saved()]).toEqual(['The ferry left. Late. On.', true, '']);
      act('theirs-see').click();
      expect(block()!.textContent).toContain('The ferry never left.');
      act('theirs-mine').click();
      await pass(20);
      expect([await inFolder(), waitingFor(W, S)]).toEqual(['The ferry left. Late. On.', null]);
    });
  }

  it('a room only drawn again, the choice standing over the same scene, says nothing', async () => {
    await both();
    unmount();
    document.body.innerHTML = '';
    unmount = mountWritingWorkspace(document.body.appendChild(document.createElement('div')));
    await pass(400);
    expect([block() !== null, said]).toEqual([true, []]);
  });

  it('the scene left while the save that meets theirs is under way: mine waits, and nothing is written', async () => {
    client.__server_mutate('narrative', S, { story: 'The ferry never left.' });
    await engine.pullNow();
    const real = folder.updateElementWith.bind(folder);
    vi.spyOn(folder, 'updateElementWith').mockImplementation(async (id, m) => { await new Promise(r => setTimeout(r, 300)); return real(id, m); });
    type(' Late.');
    unmount();
    await pass(600);
    expect([await inFolder(), waitingFor(W, S)!.markdown, said]).toEqual(['The ferry never left.', 'The ferry left. Late.', ['Your text of The crossing waits there.']]);
  });

  it('with no room in the browser the text is offered as the scene is left; with room for the words alone they are kept', async () => {
    const real = Storage.prototype.setItem;
    let most = 0;
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) { if (k.startsWith('atlas_scene_waits') && v.length > most) throw new DOMException('full', 'QuotaExceededError'); real.call(this, k, v); });
    await both();
    expect([block() !== null, waitingFor(W, S), said]).toEqual([true, null, []]);
    most = 120;
    type(' On.');
    await pause();
    expect(waitingFor(W, S)).toMatchObject({ markdown: 'The ferry left. Late. On.', json: null });
    most = 0;
    localStorage.removeItem(`atlas_scene_waits_${W}:${S}`);
    await go(T);
    await pass(250);
    expect(said).toEqual(['Your text of The crossing is not saved, and this browser has no room to keep it.']);
    expect(vi.mocked(toastManager.show).mock.calls[0][3]!.actions!.map(a => a.label)).toEqual(['Copy the text']);
    set.mockRestore();
  });

  it('a scene out of the list keeps its text, and offers it to be copied: the list doesn\'t say why', async () => {
    await both();
    const scene = (await folder.getElement(S))!;
    await folder.deleteElement(S);
    await list();
    await pass(250);
    expect([said, waitingFor(W, S)!.markdown]).toEqual([['The crossing is not in this world just now. Your text of it is kept in this browser.'], 'The ferry left. Late.']);
    // Another scene opened meanwhile sweeps nothing, and the text stands there again with its scene.
    await go(T);
    await folder.createElementVerbatim('narrative' as never, scene as never);
    await list();
    await go(S);
    expect([editor().getText(), block() !== null]).toEqual(['The ferry left. Late.', true]);
  });

  it('a kept text that is damaged, foreign or the scene\'s own by now is no choice', async () => {
    const key = `atlas_scene_waits_${W}:${T}`;
    for (const raw of ['{', '[]', '"x"', '{"markdown":4}', JSON.stringify({ markdown: 'Fog.\n', json: null, at: '' })]) {
      localStorage.setItem(key, raw);
      forgetRecordsForTests();
      await go(T);
      expect([editor().getText(), block()], raw).toEqual(['Fog.', null]);
      await go(S);
    }
    // A rich copy that doesn't say the words: the words are shown.
    localStorage.setItem(key, JSON.stringify({ markdown: 'Rain <img src=x onerror=1>', json: { type: 'doc', content: [{ type: 'nonsense' }] }, at: '' }));
    forgetRecordsForTests();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await go(T);
    expect([editor().getText().startsWith('Rain'), block() !== null, document.querySelector('.ProseMirror img[onerror]')]).toEqual([true, true, null]);
  });
});

describe('two texts, and what else can happen to the scene', () => {
  const N = '0192a000-0000-7000-8000-000000000f03';
  let said: string[];
  const again = async (): Promise<void> => { document.body.innerHTML = ''; unmount = mountWritingWorkspace(document.body.appendChild(document.createElement('div'))); await pass(20); };
  /** The scene becomes a Chapter with a part, whose page opens compiled. */
  const asChapter = async (): Promise<void> => {
    await folder.createElementVerbatim('narrative' as never, { id: T, type: 'narrative', name: 'The far shore', supertype: 'Scene', story: 'Fog.', parent_narrative: S } as never);
    await of('Chapter');
  };
  const of = async (supertype: string): Promise<void> => {
    client.__server_mutate('narrative', S, { supertype });
    await engine.pullNow();
    await list();
    await pass(20);
  };
  const view = (mode: string) => document.querySelector<HTMLButtonElement>(`[data-mode="${mode}"]`)!;
  const compiled = () => document.querySelector('.atlas-writing-compiled');
  const quoteOfMine = () => mine()?.querySelector('.atlas-writing-notice-text')?.textContent ?? null;
  beforeEach(() => {
    said = [];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(toastManager, 'show').mockImplementation(m => { said.push(m); });
    vi.spyOn(toastManager, 'info').mockImplementation(m => { said.push(m); });
  });

  it('a newer version after Keep theirs is shown, and my text still stands to be copied', async () => {
    await both();
    act('theirs-keep').click();
    await pass(20);
    await pulled('The ferry sank.');
    await pass(20);
    expect([editor().getText(), quoteOfMine()]).toEqual(['The ferry sank.', 'The ferry left. Late.']);
    // Written on since: the choice comes, and what was given up stands under it. Given up once more, both stand.
    await pulled('The ferry rose.', false);
    type(' Then.');
    await pause();
    expect([block() !== null, block()!.nextElementSibling === mine(), quoteOfMine()]).toEqual([true, true, 'The ferry left. Late.']);
    act('theirs-keep').click();
    await pass(20);
    expect([editor().getText(), quoteOfMine()]).toEqual(['The ferry rose.', 'The ferry sank. Then.\n\n* * *\n\nThe ferry left. Late.']);
  });

  it('a Chapter in the editor for its waiting text stays there after Keep theirs, and is compiled again once left', async () => {
    await asChapter();
    unmount();
    await again();
    view('this-level').click();
    await pass(20);
    await both();
    unmount();
    await pass(300);
    resetWritingWorkspaceMemory();
    await again();
    expect([editor().getText(), block() !== null]).toEqual(['The ferry left. Late.', true]);
    act('theirs-keep').click();
    await pass(20);
    expect([compiled(), editor().getText(), quoteOfMine()]).toEqual([null, 'The ferry never left.', 'The ferry left. Late.']);
    said = [];
    view('compiled').click();
    await pass(20);
    expect([compiled(), quoteOfMine(), said.length]).toEqual([null, 'The ferry left. Late.', 1]);
    unmount();
    await pass(300);
    await again();
    expect(compiled()).not.toBeNull();
  });

  it('and after Save mine too, a newer text from elsewhere included', async () => {
    await asChapter();
    await both();
    unmount();
    await pass(300);
    resetWritingWorkspaceMemory();
    await again();
    act('theirs-mine').click();
    await pass(20);
    await folder.updateElement(S, { story: 'The ferry sank.' } as never);
    await list();
    await pass(20);
    expect([compiled(), editor().getText()]).toEqual([null, 'The ferry sank.']);
  });

  it('a text given up is there to be copied once more after the tab was killed, in the editor', async () => {
    await asChapter();
    await both();
    act('theirs-keep').click();
    await pass(20);
    const kept = localStorage.getItem(keyOf(W, S))!;
    unmount();
    await pass(300);
    expect(localStorage.getItem(keyOf(W, S))).toBeNull();
    localStorage.setItem(keyOf(W, S), kept);
    forgetRecordsForTests();
    resetWritingWorkspaceMemory();
    await again();
    expect([compiled(), editor().getText(), quoteOfMine()]).toEqual([null, 'The ferry never left.', 'The ferry left. Late.']);
  });

  for (const how of ['the choice stands', 'it comes while the dialog stands open'] as const) {
    it(`a split of a text somebody else has changed makes nothing and keeps its dialog: ${how}`, async () => {
      await of('Scene');
      if (how === 'the choice stands') await both();
      editor().commands.setTextSelection(5);
      document.dispatchEvent(new CustomEvent('atlas:writing-split'));
      await pass(5);
      const name = document.querySelector<HTMLInputElement>('.atlas-modal-overlay input[name="new-name"]')!;
      name.value = 'The second half';
      if (how !== 'the choice stands') await pulled('The ferry never left.');
      const before = (await folder.listElements()).length;
      document.querySelector<HTMLButtonElement>('.atlas-modal-overlay [data-role="confirm"]')!.click();
      await pass(50);
      expect([await inFolder(), (await folder.listElements()).length, name.isConnected, name.value]).toEqual(['The ferry never left.', before, true, 'The second half']);
      expect(document.querySelector('.atlas-modal-overlay [data-role="error"]')!.textContent).toBe('This scene changed meanwhile, so nothing was split. Close this and look at the other text first.');
    });
  }

  it('a split of a text nobody else has touched cuts it, letters typed just before included', async () => {
    await of('Scene');
    type(' Late.');
    editor().commands.setTextSelection(10);
    document.dispatchEvent(new CustomEvent('atlas:writing-split'));
    await pass(5);
    document.querySelector<HTMLButtonElement>('.atlas-modal-overlay [data-role="confirm"]')!.click();
    await pass(1000);
    expect((await folder.listElements()).map(e => String(e.story).trim()).sort()).toEqual(['The ferry', 'left. Late.']);
    expect(block()).toBeNull();
  });

  it('a text come in while the split is being written is left whole, and the split says what is left to do', async () => {
    await of('Scene');
    editor().commands.setTextSelection(10);
    document.dispatchEvent(new CustomEvent('atlas:writing-split'));
    await pass(5);
    const create = folder.createElement.bind(folder);
    vi.spyOn(folder, 'createElement').mockImplementation(async (t, e) => { const made = await create(t, e); await folder.updateElement(S, { story: 'The ferry never left.' } as never); return made; });
    document.querySelector<HTMLButtonElement>('.atlas-modal-overlay [data-role="confirm"]')!.click();
    await pass(1000);
    expect([await inFolder(), said]).toEqual(['The ferry never left.', ['The new narrative was created, but the moved text is still in the original too. Delete it there by hand.']]);
  });

  it('a view changed right after a letter opens the text that was saved then, and asks nothing about it', async () => {
    await asChapter();
    unmount();
    await again();
    view('this-level').click();
    await pass(20);
    const real = folder.updateElementWith.bind(folder);
    vi.spyOn(folder, 'updateElementWith').mockImplementation(async (id, m) => { await new Promise(r => setTimeout(r, 100)); return real(id, m); });
    type(' Late.');
    view('compiled').click();
    await pass(1000);
    expect(compiled()!.textContent).toContain('The ferry left. Late.');
    view('this-level').click();
    await pass(1000);
    expect([editor().getText(), notice()]).toEqual(['The ferry left. Late.', null]);
    type(' On.');
    await pass(1000);
    expect([await inFolder(), block()]).toEqual(['The ferry left. Late. On.', null]);
  });

  it('a scene left and opened again while its own slow save is under way is no other text', async () => {
    const real = folder.updateElementWith.bind(folder);
    let q: Promise<unknown> = Promise.resolve();
    vi.spyOn(folder, 'updateElementWith').mockImplementation((id, m) => { const r = q.then(() => new Promise(x => setTimeout(x, 500))).then(() => real(id, m)); q = r.catch(() => {}); return r; });
    type(' Late.');
    unmount();
    await pass(60);
    document.body.innerHTML = '';
    unmount = mountWritingWorkspace(document.body.appendChild(document.createElement('div')));
    await pass(3000);
    expect([editor().getText(), block(), notice()]).toEqual(['The ferry left. Late.', null, null]);
    type(' On.');
    await pass(3000);
    expect([await inFolder(), block(), notice()]).toEqual(['The ferry left. Late. On.', null, null]);
  });

  it('new ids take the waiting text with them, and nothing is said', async () => {
    await both();
    const scene = (await folder.getElement(S))!;
    await folder.createElementVerbatim('narrative' as never, { ...scene, id: N } as never);
    remapRecords(W, new Map([[S, N]]));
    await folder.deleteElement(S);
    window.location.hash = writingHash(W, N);
    await list();
    await pass(400);
    expect([editor().getText(), block() !== null, said, waitingFor(W, S), waitingFor(W, N)!.markdown]).toEqual(['The ferry left. Late.', true, [], null, 'The ferry left. Late.']);
  });

  it('a world that is view-only now shows the waiting text with one thing to do: copy it', async () => {
    await both();
    unmount();
    await pass(300);
    patchSlice('registry', { ...defaultRegistry(), pin: '1234', sync_debounce_ms: WAIT, worlds: [{ id: W, name: 'W', state: 'api-linked', api: { world_id: 's', api_key: 'k', read_only: true } } as unknown as WorldRegistryEntry] });
    await again();
    expect([editor().getText(), editor().isEditable, block(), quoteOfMine()]).toEqual(['The ferry never left.', false, null, 'The ferry left. Late.']);
    expect([...mine()!.querySelectorAll('button')].map(b => b.dataset.action)).toEqual(['yours-see', 'mine-copy']);
    // Left, it stays: the world may be written again.
    unmount();
    await pass(300);
    expect(waitingFor(W, S)!.markdown).toBe('The ferry left. Late.');
  });

  it('Save mine refused, and the letters taken back: what is typed next is saved', async () => {
    await both();
    const refuse = vi.spyOn(folder, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    act('theirs-mine').click();
    await pass(20);
    refuse.mockRestore();
    editor().commands.setContent('The ferry left.', { emitUpdate: true });
    await pause();
    await list();
    type(' New words.');
    await pause();
    expect([await inFolder(), saved()]).toEqual(['The ferry left. New words.', 'Saved']);
  });

  it('a text of theirs linked from beside while mine waits is still theirs: opened again, I choose', async () => {
    const M = '0192a000-0000-7000-8000-000000000f0b';
    await folder.createElementVerbatim('character' as never, { id: M, type: 'character', name: 'Marit' } as never);
    await both('Marit never left.');
    // Opened with the choice once already: what is shown then is theirs, and mine is no nearer to being saved.
    for (const round of ['left once', 'left twice']) {
      unmount();
      await pass(300);
      if (round === 'left twice') {
        expect((await bulkLinkNarratives([S], 'link')).count).toBe(1);
        await persistFieldPatch((await folder.getElement(S))!, 'story', `${await inFolder()} Touched.`);
      }
      await again();
      await pause();
      expect([editor().getText(), block() !== null], round).toEqual(['The ferry left. Late.', true]);
    }
    expect(await inFolder()).toBe(`[Marit](ow://character/${M}) never left. Touched.`);
  });

  it('letters typed while the next scene waits for a slow save are saved with the scene they were typed in', async () => {
    await folder.createElementVerbatim('narrative' as never, { id: T, type: 'narrative', name: 'The far shore', story: 'Fog.' } as never);
    await list();
    const real = folder.updateElementWith.bind(folder);
    vi.spyOn(folder, 'updateElementWith').mockImplementation(async (id, m) => { await new Promise(r => setTimeout(r, 300)); return real(id, m); });
    type(' Late.');
    window.location.hash = writingHash(W, T);
    await pass(100);
    type(' On.');
    await pass(100);
    type(' And on.');
    // The first letter there comes as soon as the scene does.
    for (let i = 0; i < 400 && editor().getText() !== 'Fog.'; i++) await pass(5);
    expect(editor().getText()).toBe('Fog.');
    type(' Rain.');
    await pass(2000);
    expect([await inFolder(), (await folder.getElement(T))!.story]).toEqual(['The ferry left. Late. On. And on.', 'Fog. Rain.']);
  });

  it('a save that reached the file and then failed is my own text: the next letter is saved, and one taken back too', async () => {
    const real = folder.updateElementWith.bind(folder);
    const late = (): void => { vi.spyOn(folder, 'updateElementWith').mockImplementationOnce(async (id, m) => { await real(id, m); throw new Error('the disk went away'); }); };
    late();
    type(' Late.');
    await pause();
    // The file says that it landed: so it did.
    expect([await inFolder(), saved(), said]).toEqual(['The ferry left. Late.', 'Saved', []]);
    type(' On.');
    await pause();
    expect([await inFolder(), block()]).toEqual(['The ferry left. Late. On.', null]);
    late();
    type(' Then.');
    await pause();
    editor().commands.setContent('The ferry left. Late. On.', { emitUpdate: true });
    await pause();
    await list();
    await pass(20);
    expect([await inFolder(), editor().getText(), block()]).toEqual(['The ferry left. Late. On.', 'The ferry left. Late. On.', null]);
  });

  it('a text that waits but was in the file after all is gone on with on the Narrative\'s own page: nothing is asked', async () => {
    const real = folder.updateElementWith.bind(folder);
    const lies = vi.spyOn(folder, 'updateElementWith').mockImplementation(async (id, m) => { await real(id, m); throw new Error('the disk went away'); });
    type(' Late.');
    unmount();
    await pass(300);
    lies.mockRestore();
    expect([await inFolder(), waitingFor(W, S)!.markdown]).toEqual(['The ferry left. Late.', 'The ferry left. Late.']);
    await persistFieldPatch((await folder.getElement(S))!, 'story', 'The ferry left. Late, as ever.');
    await again();
    await pause();
    expect([await inFolder(), editor().getText(), block(), waitingFor(W, S)]).toEqual(['The ferry left. Late, as ever.', 'The ferry left. Late, as ever.', null, null]);
  });

  it('my own link, then the scene opened: it is drawn from it, and nothing is said', async () => {
    const M = '0192a000-0000-7000-8000-000000000f0b';
    await folder.createElementVerbatim('character' as never, { id: M, type: 'character', name: 'Marit' } as never);
    await pulled('Marit left.');
    await pass(20);
    unmount();
    await pass(300);
    const real = folder.updateElementWith.bind(folder);
    vi.spyOn(folder, 'updateElementWith').mockImplementation(async (id, m) => { await new Promise(r => setTimeout(r, 300)); return real(id, m); });
    const linked = bulkLinkNarratives([S], 'link');
    await pass(400);
    // Opened between the reading and the write.
    await again();
    await pass(1500);
    expect([(await linked).count, editor().getHTML().includes(M), notice(), block()]).toEqual([1, true, null, null]);
  });

  it('a link under way never lands on what I have written since', async () => {
    const M = '0192a000-0000-7000-8000-000000000f0b';
    await folder.createElementVerbatim('character' as never, { id: M, type: 'character', name: 'Marit' } as never);
    await pulled('Marit left.');
    await pass(20);
    unmount();
    await pass(300);
    const real = folder.updateElementWith.bind(folder);
    let calls = 0;
    vi.spyOn(folder, 'updateElementWith').mockImplementation(async (id, m) => { if (++calls === 2) await new Promise(r => setTimeout(r, 600)); return real(id, m); });
    const linked = bulkLinkNarratives([S], 'link');
    await pass(20);
    await again();
    type(' A new sentence.');
    await pause();
    await pass(1500);
    expect([await linked, await inFolder(), editor().getText()]).toEqual([{ changed: 0, count: 0, left: 1 }, 'Marit left. A new sentence.', 'Marit left. A new sentence.']);
  });

  it('an old Retry now of the element\'s page never lands on what the room has written since', async () => {
    unmount();
    await pass(300);
    const refuse = vi.spyOn(folder, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    await persistFieldPatch((await folder.getElement(S))!, 'story', 'From its page.').catch(() => {});
    refuse.mockRestore();
    const retry = vi.mocked(toastManager.show).mock.calls.flatMap(c => c[3]?.actions ?? []).filter(a => /again|retry/i.test(a.label)).pop()!;
    await again();
    type(' An hour of text.');
    await pause();
    void retry.run();
    await pass(300);
    expect([await inFolder(), said[said.length - 1]]).toEqual(['The ferry left. An hour of text.', 'This story changed meanwhile, so what you typed was not saved. You see the text that stands there now.']);
  });

  it('an earlier text of mine put back while I write on theirs is asked about, and called mine', async () => {
    type(' Mine.');
    await pause();
    await list();
    await folder.updateElement(S, { story: 'Theirs.' } as never);
    await list();
    await pass(20);
    type(' On.');
    await folder.updateElement(S, { story: 'The ferry left. Mine.' } as never);
    await pause();
    expect([await inFolder(), editor().getText()]).toEqual(['The ferry left. Mine.', 'Theirs. On.']);
    expect(block()!.firstElementChild!.textContent).toBe('Another text of yours stands in this scene. This one is not saved yet.');
    expect([...block()!.querySelectorAll('button')].map(b => b.textContent)).toEqual(['See the other', 'Keep the other', 'Save this one']);
  });

  it('a save that failed, the file unread since, is my own text still: the next letter is saved', async () => {
    const real = folder.updateElementWith.bind(folder);
    const away = vi.spyOn(folder, 'updateElementWith').mockImplementation(async (id, m) => { await real(id, m); throw new Error('the disk went away'); });
    type(' Late.');
    await pause();
    away.mockRestore();
    type(' On.');
    await pause();
    expect([await inFolder(), block(), saved()]).toEqual(['The ferry left. Late. On.', null, 'Saved']);
  });

  it('Compiled says why it does not open while saves fail, pressed before the save or after it', async () => {
    await asChapter();
    unmount();
    await again();
    view('this-level').click();
    await pass(20);
    vi.spyOn(folder, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    for (const how of ['before', 'after']) {
      type(' Late.');
      if (how === 'after') await pause();
      said = [];
      view('compiled').click();
      await pass(20);
      expect([compiled(), said.filter(m => m.startsWith('This scene could not'))], how).toEqual([null, ['This scene could not be saved just now, so it stays open here. Compiled opens once it is saved.']]);
    }
  });

  it('Retry now pressed once the scene is left with the choice open writes nothing over theirs: mine still waits', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let retry: (() => void) | undefined;
    vi.spyOn(toastManager, 'show').mockImplementation((_m, _k, _ms, o) => { retry = (o?.actions?.find(a => /again|retry/i.test(a.label))?.run as () => void) ?? retry; });
    const write = vi.spyOn(folder, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    type(' Late.');
    await pause();
    // Refused again as the room closes; drawn again, it is met with theirs under it.
    unmount();
    document.body.innerHTML = '';
    await pass(5);
    write.mockRestore();
    await folder.updateElement(S, { story: 'The ferry never left.' } as never);
    await list();
    unmount = mountWritingWorkspace(document.body.appendChild(document.createElement('div')));
    await pass(5);
    expect(block()).not.toBeNull();
    await go(T);
    await pass(400);
    retry!();
    await pause();
    expect([await inFolder(), waitingFor(W, S)!.markdown]).toEqual(['The ferry never left.', 'The ferry left. Late.']);
    await go(S);
    expect([block()!.textContent!.includes('The ferry never left.'), editor().getText()]).toEqual([true, 'The ferry left. Late.']);
  });

  it('a text given up still stands to be copied where the scene is drawn again after a save that failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await both();
    act('theirs-keep').click();
    await pass(20);
    const write = vi.spyOn(folder, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    type(' On.');
    await pause();
    unmount();
    document.body.innerHTML = '';
    unmount = mountWritingWorkspace(document.body.appendChild(document.createElement('div')));
    await pass(5);
    expect(mine()!.textContent).toContain('The ferry left. Late.');
    write.mockRestore();
  });

  it('a scene only known of till now can be written as soon as it comes whole, with no text in it yet', async () => {
    const K = '0192a000-0000-7000-8000-000000000f0a';
    const scene = { id: K, type: 'narrative', name: 'A rumour', supertype: 'Scene' };
    await folder.createElementVerbatim('narrative' as never, { ...scene, known_of: true } as never);
    await list();
    await go(K);
    expect(editor().isEditable).toBe(false);
    await folder.deleteElement(K, { silent: true } as never);
    await folder.createElementVerbatim('narrative' as never, { ...scene, story: '' } as never);
    await list();
    await pass(5);
    expect(editor().isEditable).toBe(true);
  });

  it('a scene whose text names more than its fields do is brought up to date on what the file holds, not the list', async () => {
    const [K, X, Y] = ['0192a000-0000-7000-8000-000000000f0d', '0192a000-0000-7000-8000-000000000f0e', '0192a000-0000-7000-8000-000000000f0f'];
    for (const id of [X, Y]) await folder.createElementVerbatim('location' as never, { id, type: 'location', name: `At ${id.slice(-1)}` } as never);
    await folder.createElementVerbatim('narrative' as never, { id: K, type: 'narrative', name: 'The lake', supertype: 'Scene', story: `By [At e](ow://location/${X}).` } as never);
    await list();
    await folder.updateElement(K, { locations: [Y] } as never);
    await go(K);
    await pass(20);
    expect((await folder.getElement(K))!.locations).toEqual([Y, X]);
  });

  it('a link a colleague added beside the text, not in the list yet, is kept by the save that adds mine', async () => {
    const [X, Y] = ['0192a000-0000-7000-8000-000000000f0b', '0192a000-0000-7000-8000-000000000f0c'];
    for (const id of [X, Y]) await folder.createElementVerbatim('location' as never, { id, type: 'location', name: `At ${id.slice(-1)}` } as never);
    await list();
    await folder.updateElement(S, { locations: [X] } as never);
    editor().commands.insertContentAt(editor().state.doc.content.size - 1, [{ type: 'elementChip', attrs: { id: Y, type: 'location', label: 'At c' } }]);
    await pause();
    expect((await folder.getElement(S))!.locations).toEqual([X, Y]);
  });

  it('Retry now pressed after Keep theirs writes nothing over them', async () => {
    const refuse = vi.spyOn(folder, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    type(' Late.');
    await pause();
    refuse.mockRestore();
    const retry = vi.mocked(toastManager.show).mock.calls.flatMap(c => c[3]?.actions ?? []).filter(a => /again|retry/i.test(a.label)).pop()!;
    await folder.updateElement(S, { story: 'Theirs.' } as never);
    await list();
    await pass(20);
    act('theirs-keep').click();
    await pass(20);
    void retry.run();
    await pass(300);
    expect([await inFolder(), editor().getText()]).toEqual(['Theirs.', 'Theirs.']);
  });

  it('a text given up is not taken from a world that is view-only by the time it is left', async () => {
    await both();
    act('theirs-keep').click();
    await pass(20);
    const kept = localStorage.getItem(keyOf(W, S))!;
    unmount();
    await pass(300);
    localStorage.setItem(keyOf(W, S), kept);
    forgetRecordsForTests();
    patchSlice('registry', { ...defaultRegistry(), pin: '1234', sync_debounce_ms: WAIT, worlds: [{ id: W, name: 'W', state: 'api-linked', api: { world_id: 's', api_key: 'k', read_only: true } } as unknown as WorldRegistryEntry] });
    for (let i = 0; i < 2; i++) {
      await again();
      expect(quoteOfMine()).toBe('The ferry left. Late.');
      unmount();
      await pass(300);
    }
  });

  it('Retry now pressed when another world with the same scene is open writes nothing there', async () => {
    const refuse = vi.spyOn(folder, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    type(' Late.');
    await pause();
    unmount();
    await pass(300);
    refuse.mockRestore();
    const retry = vi.mocked(toastManager.show).mock.calls.flatMap(c => c[3]?.actions ?? []).filter(a => /again|retry/i.test(a.label)).pop()!;
    patchSlice('active', { worldId: 'w-copy', meta: { id: 'w-copy', name: 'A copy' } } as never);
    void retry.run();
    await pass(300);
    expect([await inFolder(), waitingFor(W, S)!.markdown]).toEqual(['The ferry left.', 'The ferry left. Late.']);
  });

  it('while a name is typed one question waits for the hand, whatever the world does meanwhile', async () => {
    const field = document.querySelector('.atlas-writing-workspace')!.appendChild(document.createElement('input'));
    field.focus();
    await pulled('The ferry never left.');
    const read = vi.spyOn(folder, 'updateElementWith');
    for (let i = 0; i < 20; i++) { patchSlice('ui', { ...getState().ui }); await pass(5); }
    await pass(3000);
    expect(read.mock.calls.length).toBeLessThanOrEqual(12);
    field.remove();
    await pass(400);
    expect(editor().getText()).toBe('The ferry never left.');
  });
});

describe('the other roads that write a story', () => {
  /** Somebody else's text reaches the file between the reading of it and the write. */
  const between = (story: string): void => {
    const real = folder.updateElementWith.bind(folder);
    let n = 0;
    vi.spyOn(folder, 'updateElementWith').mockImplementation(async (id, m) => { if (++n === 2) await folder.updateElement(id, { story } as never); return real(id, m); });
  };

  for (const mode of ['link', 'unlink'] as const) {
    it(`${mode} over many scenes leaves the one that changed under it, and counts it`, async () => {
      const M = '0192a000-0000-7000-8000-000000000f0b';
      await folder.createElementVerbatim('character' as never, { id: M, type: 'character', name: 'Marit' } as never);
      await folder.createElementVerbatim('narrative' as never, { id: T, type: 'narrative', name: 'The far shore', story: mode === 'link' ? 'Marit came.' : `[Marit](ow://character/${M}) came.` } as never);
      await list();
      between('Marit went.');
      expect(await bulkLinkNarratives([T], mode)).toEqual({ changed: 0, count: 0, left: 1 });
      expect((await folder.getElement(T))!.story).toBe('Marit went.');
    });
  }

  it('the story on a Narrative\'s own page is not written over another\'s, and what was typed can be copied', async () => {
    const told = vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    const opened = (await folder.getElement(S))!;
    await persistFieldPatch(opened, 'story', 'From its page.');
    await persistFieldPatch((await folder.getElement(S))!, 'story', 'From its page, twice.');
    expect([await inFolder(), told.mock.calls.length]).toEqual(['From its page, twice.', 0]);
    // The scene that stands open beside it shows it, and calls it nobody else's.
    await pass(20);
    expect([editor().getText(), notice()]).toEqual(['From its page, twice.', null]);
    await folder.updateElement(S, { story: 'Theirs.' } as never);
    await persistFieldPatch(opened, 'story', 'Mine.');
    expect(await inFolder()).toBe('Theirs.');
    expect([told.mock.calls[0][0], told.mock.calls[0][3]!.actions!.map(a => a.label)]).toEqual(['This story changed meanwhile, so what you typed was not saved. You see the text that stands there now.', ['Copy my text']]);
  });
});
