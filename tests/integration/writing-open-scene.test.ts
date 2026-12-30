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
import { keepWaiting, waitingFor } from '../../src/core/waiting-text';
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
    expect(block()!.nextElementSibling!.className).toBe('atlas-writing-workspace-body');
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
    expect(mine()!.firstElementChild!.textContent).toBe('You see their text. Yours stands here to be copied, and goes when you leave the scene.');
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
        const kept = JSON.stringify(waitingFor(W, S));
        unmount();
        localStorage.setItem(`atlas_scene_waits_${W}:${S}`, kept);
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

  it('it goes with the scene, and is offered to be copied then', async () => {
    await both();
    await folder.deleteElement(S);
    await list();
    await pass(250);
    expect([said, waitingFor(W, S)]).toEqual([['What you typed for The crossing can\'t be saved: it is not in this world any more.'], null]);
    // One of a scene deleted while the room was closed goes as the room opens.
    keepWaiting(W, S, { markdown: 'x', json: { type: 'doc' } });
    keepWaiting('w-elsewhere', S, { markdown: 'x', json: { type: 'doc' } });
    unmount();
    window.location.hash = writingHash(W, T);
    unmount = mountWritingWorkspace(document.body.appendChild(document.createElement('div')));
    expect([waitingFor(W, S), waitingFor('w-elsewhere', S)!.markdown]).toEqual([null, 'x']);
  });

  it('a kept text that is damaged, foreign or the scene\'s own by now is no choice', async () => {
    const key = `atlas_scene_waits_${W}:${T}`;
    for (const raw of ['{', '[]', '"x"', '{"markdown":4}', JSON.stringify({ markdown: 'Fog.\n', json: null, at: '' })]) {
      localStorage.setItem(key, raw);
      await go(T);
      expect([editor().getText(), block()], raw).toEqual(['Fog.', null]);
      await go(S);
    }
    // A rich copy that doesn't say the words: the words are shown.
    localStorage.setItem(key, JSON.stringify({ markdown: 'Rain <img src=x onerror=1>', json: { type: 'doc', content: [{ type: 'nonsense' }] }, at: '' }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await go(T);
    expect([editor().getText().startsWith('Rain'), block() !== null, document.querySelector('.ProseMirror img[onerror]')]).toEqual([true, true, null]);
  });
});
