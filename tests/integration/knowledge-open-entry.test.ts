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

const go = async (id?: string): Promise<void> => { window.location.hash = knowledgeHash(W, id); await drawn(); };
const block = () => document.querySelector<HTMLElement>('[data-role="writing-theirs"]');
const mine = () => document.querySelector<HTMLElement>('[data-role="writing-mine"]');
const notice = () => document.querySelector('[data-role="writing-notice"]')?.textContent ?? null;
const act = (name: string) => document.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)!;
const kept = (): { markdown?: string; given?: string[] } | null => JSON.parse(localStorage.getItem(`atlas_scene_waits_${W}:${S}`) ?? 'null');
const LINE = 'This entry was changed elsewhere. You see the new text.';
const M = '0192a000-0000-7000-8000-000000000d02';
const L = '0192a000-0000-7000-8000-000000000d03';
const G = '0192a000-0000-7000-8000-000000000d04';
/** An element that is in the folder alone. */
const put = async (type: string, id: string, name: string): Promise<void> => {
  await folder.createElementVerbatim(type as never, { id, type, name } as never);
  await list();
};
const chip = (id: string, type: string, label: string): void => {
  editor().commands.insertContentAt(editor().state.doc.content.size - 1, [{ type: 'elementChip', attrs: { id, type, label } }]);
};
/** Typed and not saved, and a colleague's text brought to the folder meanwhile. */
async function both(theirs = 'He owes her nothing.'): Promise<void> {
  client.__server_mutate('narrative', S, { story: theirs });
  await engine.pullNow();
  type(' Late.');
  await pause();
}

let said: string[];
beforeEach(() => {
  said = [];
  vi.spyOn(toastManager, 'show').mockImplementation(m => { said.push(m); });
  vi.spyOn(toastManager, 'info').mockImplementation(m => { said.push(m); });
  vi.spyOn(toastManager, 'success').mockImplementation(m => { said.push(m); });
  vi.spyOn(toastManager, 'error').mockImplementation(m => { said.push(m); });
});

describe('a pull while the entry is open', () => {
  it('a letter typed over a colleague\'s text writes nothing over it, in the folder or online', async () => {
    await pulled('He owes her nothing.');
    await pass(5);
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

  it('with nothing unsaved the new text stands in the editor, a line says so, and the rest of the room stays', async () => {
    const [who, title] = [document.querySelector('.atlas-knowledge-zone-who'), document.querySelector('.atlas-knowledge-entry-header')];
    editor().commands.setTextSelection(6);
    editor().view.focus();
    await pulled('He owes her nothing. She knows.');
    await pass(5);
    expect([editor().getText(), notice()]).toEqual(['He owes her nothing. She knows.', LINE]);
    expect([editor().state.selection.from, editor().isFocused]).toEqual([6, true]);
    expect([document.querySelector('.atlas-knowledge-zone-who') === who, document.querySelector('.atlas-knowledge-entry-header') === title, document.querySelectorAll('.ProseMirror').length]).toEqual([true, true, 1]);
    // It stands between the heading and what scrolls.
    expect(document.querySelector('.atlas-writing-notices')!.nextElementSibling!.className).toBe('atlas-knowledge-detail');
    type(' Late.');
    expect(notice()).toBeNull();
    editor().commands.undo();
    editor().commands.undo();
    expect(editor().getText()).toBe('He owes her nothing. She knows.');
  });

  it('after a text of this room\'s own, whose rich copy is not the new text\'s, and one that is empty', async () => {
    type(' Late.');
    await pause();
    await engine.syncNow();
    await list();
    await pulled('Somebody else wrote this.');
    await pass(5);
    expect(editor().getText()).toBe('Somebody else wrote this.');
    await pulled('');
    await pass(5);
    expect(editor().getText()).toBe('');
  });

  it('another program\'s change has the same road', async () => {
    await folder.updateElement(S, { story: 'Written by a tool.' } as never);
    await list();
    await pass(5);
    expect([editor().getText(), notice()]).toEqual(['Written by a tool.', LINE]);
    type(' Mine.');
    await folder.updateElement(S, { story: 'And again.' } as never);
    await list();
    await pause();
    expect([await inFolder(), editor().getText(), block() !== null]).toEqual(['And again.', 'Written by a tool. Mine.', true]);
    expect(said).toEqual([]);
  });

  it('waits while a menu stands open or the entry\'s name is typed, and comes after it', async () => {
    const menu = document.body.appendChild(document.createElement('div'));
    menu.className = 'atlas-prose-context-menu';
    await pulled('One.');
    await pass(900);
    expect(editor().getText()).toBe('He owes her.');
    menu.remove();
    await pass(700);
    expect(editor().getText()).toBe('One.');
    const name = document.querySelector('.atlas-knowledge-entry-header')!.appendChild(document.createElement('input'));
    name.focus();
    await pulled('Two.');
    await pass(900);
    expect([editor().getText(), document.activeElement === name]).toEqual(['One.', true]);
    name.remove();
    await pass(700);
    expect(editor().getText()).toBe('Two.');
  });

  it('nothing is drawn or said for my own saves served back, a chip\'s new label, other line ends, or a field beside the text', async () => {
    await put('location', L, 'Tarn');
    const dom = document.querySelector('.ProseMirror');
    type(' At ');
    chip(L, 'location', 'Tarn');
    await pause();
    await engine.syncNow();
    await engine.syncNow();
    await list();
    await folder.updateElement(L, { name: 'Tarn Hows' } as never);
    await list();
    await pause();
    await folder.updateElement(S, { story: `${await inFolder()}\r\n`, name: 'The old debt', narrator: M } as never);
    await list();
    await pass(20);
    expect([document.querySelector('.ProseMirror') === dom, notice(), block(), editor().getText()]).toEqual([true, null, null, 'He owes her. At Tarn Hows']);
    expect(String(await inFolder())).toContain('[Tarn Hows]');
    expect((await folder.getElement(S))!.locations).toEqual([L]);
  });

  it('an entry that is only looked at writes nothing, though a name in it is another one by now', async () => {
    await put('location', L, 'Tarn');
    type(' At ');
    chip(L, 'location', 'Tarn');
    await go();
    await folder.updateElement(L, { name: 'Tarn Hows' } as never);
    await list();
    const was = await folder.getElement(S);
    await go(S);
    await pause();
    await go();
    await pause();
    expect(await folder.getElement(S)).toEqual(was);
  });
});

describe('the choice, with something unsaved', () => {
  it('stands over the entry in its own words, and nothing is saved while one types on', async () => {
    const dom = document.querySelector('.ProseMirror');
    await both('He owes <b>her</b> [nothing](ow://event/0192a000-0000-7000-8000-000000000f09).');
    expect(block()!.firstElementChild!.textContent).toBe('Somebody changed this entry meanwhile. Yours is not saved yet.');
    expect([...block()!.querySelectorAll('button')].map(b => b.textContent)).toEqual(['See theirs', 'Keep theirs', 'Save mine']);
    act('theirs-see').click();
    const theirs = block()!.querySelector<HTMLElement>('.atlas-writing-notice-text')!;
    expect([theirs.hidden, theirs.textContent, theirs.querySelector('b')]).toEqual([false, 'He owes <b>her</b> nothing.', null]);
    type(' On.');
    await pass(60_000);
    expect([await inFolder(), document.querySelector('.ProseMirror') === dom, kept()!.markdown]).toEqual(['He owes <b>her</b> [nothing](ow://event/0192a000-0000-7000-8000-000000000f09).', true, 'He owes her. Late. On.']);
  });

  it('Save mine writes mine against the text that was shown, and a newer one is offered in its turn', async () => {
    await both();
    await pulled('Nobody owes anybody.');
    await pass(20);
    act('theirs-mine').click();
    await pass(20);
    expect([await inFolder(), block()!.textContent!.includes('Nobody owes anybody.')]).toEqual(['Nobody owes anybody.', true]);
    act('theirs-mine').click();
    await pass(20);
    await engine.syncNow();
    expect([await inFolder(), online(), block(), kept()]).toEqual(['He owes her. Late.', 'He owes her. Late.', null, null]);
  });

  it('Keep theirs draws theirs, and mine stands to be copied until the entry is left', async () => {
    await both();
    act('theirs-keep').click();
    await pass(20);
    expect([editor().getText(), await inFolder(), block()]).toEqual(['He owes her nothing.', 'He owes her nothing.', null]);
    expect([mine()!.firstElementChild!.textContent, mine()!.querySelector('.atlas-writing-notice-text')!.textContent]).toEqual(['Your text stands here to be copied, and goes when you leave the entry.', 'He owes her. Late.']);
    await go();
    await pass(300);
    await go(S);
    expect([mine(), kept(), said]).toEqual([null, null, []]);
  });

  it('left with the choice open, mine is found again when the entry is next opened, also after a reload', async () => {
    await both();
    type(' On.');
    await go();
    await pass(300);
    expect([said, await inFolder(), kept()!.markdown]).toEqual([['Your text of The debt waits there.'], 'He owes her nothing.', 'He owes her. Late. On.']);
    unmount();
    document.body.innerHTML = '';
    forgetRecordsForTests();
    window.location.hash = knowledgeHash(W, S);
    await mount();
    expect([editor().getText(), block() !== null]).toEqual(['He owes her. Late. On.', true]);
    act('theirs-mine').click();
    await pass(20);
    expect([await inFolder(), kept()]).toEqual(['He owes her. Late. On.', null]);
  });

  it('the room or the page closed with it open loses nothing either', async () => {
    await both();
    type(' On.');
    window.dispatchEvent(new Event('pagehide'));
    expect(kept()!.markdown).toBe('He owes her. Late. On.');
    type(' And on.');
    unmount();
    expect([kept()!.markdown, document.querySelector('.atlas-writing-notices')]).toEqual(['He owes her. Late. On. And on.', null]);
  });
});

describe('the fields made from a text go with it', () => {
  beforeEach(async () => {
    await put('location', L, 'Tarn');
    await put('collective', G, 'The guild');
  });

  it('a save refused for its text writes none of them; the press writes both, and a circle never', async () => {
    client.__server_mutate('narrative', S, { story: 'He owes her nothing.' });
    await engine.pullNow();
    chip(L, 'location', 'Tarn');
    chip(G, 'collective', 'The guild');
    await pause();
    const now = (await folder.getElement(S))!;
    expect([now.story, now.locations ?? [], now.collectives ?? []]).toEqual(['He owes her nothing.', [], []]);
    act('theirs-mine').click();
    await pass(20);
    const then = (await folder.getElement(S))!;
    expect([String(then.story).includes('[Tarn]'), then.locations, then.collectives ?? []]).toEqual([true, [L], []]);
  });

  it('a subject unlinked for the last time goes with the text it was unlinked in, and not from under theirs', async () => {
    // A name too short to be read as a mention without its link.
    await folder.updateElement(L, { name: 'Ox' } as never);
    await list();
    chip(L, 'location', 'Ox');
    await pause();
    expect((await folder.getElement(S))!.locations).toEqual([L]);
    const unlink = async (): Promise<void> => {
      let at = -1;
      editor().state.doc.descendants((n, pos) => { if (n.type.name === 'elementChip') at = pos; });
      vi.spyOn(editor().view, 'posAtCoords').mockReturnValue({ pos: at, inside: -1, affinity: 1 });
      document.querySelector('.atlas-element-chip')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      document.querySelector<HTMLElement>('[data-role="unlink-chip"]')!.click();
      await pause();
    };
    await folder.updateElement(S, { story: `${await inFolder()} Theirs.` } as never);
    await unlink();
    expect([String(await inFolder()).endsWith('Theirs.'), (await folder.getElement(S))!.locations, block() !== null]).toEqual([true, [L], true]);
    act('theirs-mine').click();
    await pass(20);
    expect([await inFolder(), (await folder.getElement(S))!.locations]).toEqual(['He owes her.Ox', []]);
    // Put back by hand, it stays whatever is typed after.
    await list();
    await folder.updateElement(S, { locations: [L] } as never);
    await list();
    type(' More.');
    await pause();
    expect((await folder.getElement(S))!.locations).toEqual([L]);
  });
});

describe('a save that fails, and an entry that goes', () => {
  it('keeps the text here and beside the folder, and the next opening saves it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(folder, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    type(' Late.');
    await pause();
    expect([said.length, said[0].includes('disk full'), kept()!.markdown]).toEqual([1, false, 'He owes her. Late.']);
    await go();
    write.mockRestore();
    await pass(300);
    await go(S);
    expect(editor().getText()).toBe('He owes her. Late.');
    await pause();
    expect([await inFolder(), kept(), block()]).toEqual(['He owes her. Late.', null, null]);
  });

  it('left inside the pause, the text is saved, and the entry opened again shows it', async () => {
    type(' Late.');
    window.location.hash = knowledgeHash(W);
    await pass(5);
    window.location.hash = knowledgeHash(W, S);
    await drawn();
    expect([await inFolder(), editor().getText(), kept()]).toEqual(['He owes her. Late.', 'He owes her. Late.', null]);
  });

  it('deleted here with the choice open, its texts go with it, and no timer brings it back', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await both();
    type(' On.');
    document.querySelector<HTMLButtonElement>('.atlas-knowledge-delete')!.click();
    await pass(2000);
    expect([await folder.getElement(S), kept(), said]).toEqual([null, null, ['Deleted The debt']]);
  });

  it('where the delete fails, what was typed is still there', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(folder, 'deleteElement').mockRejectedValue(new Error('locked'));
    type(' Late.');
    document.querySelector<HTMLButtonElement>('.atlas-knowledge-delete')!.click();
    await pass(2000);
    expect(await inFolder()).toBe('He owes her.');
    await go(S);
    await pause();
    expect([editor().getText(), await inFolder()]).toEqual(['He owes her. Late.', 'He owes her. Late.']);
  });

  it('gone from the world under somebody typing, the text is kept and that is said', async () => {
    type(' Late.');
    patchSlice('data', { elements: [], loading: false } as never);
    await pass(2000);
    expect([kept()!.markdown, said]).toEqual(['He owes her. Late.', ['The debt is not in this world just now. Your text of it is kept in this browser.']]);
  });
});

describe('where nothing is written', () => {
  it('a view-only world shows the new text and asks nothing', async () => {
    unmount();
    document.body.innerHTML = '';
    patchSlice('registry', { ...defaultRegistry(), sync_debounce_ms: WAIT, worlds: [{ id: W, name: 'W', state: 'api-linked', api: { world_id: 's', api_key: 'k', read_only: true } } as unknown as WorldRegistryEntry] });
    await mount();
    vi.spyOn(folder, 'updateElementWith').mockRejectedValue(new Error('view-only'));
    await pulled('He owes her nothing.');
    await pass(5);
    expect([editor().getText(), editor().isEditable, said]).toEqual(['He owes her nothing.', false, []]);
  });

  it('nor in an entry the world only knows of', async () => {
    await folder.createElementVerbatim('narrative' as never, { id: M, type: 'narrative', subtype: 'knowledge', name: 'A rumour', known_of: true } as never);
    await list();
    await go(M);
    expect(editor().isEditable).toBe(false);
  });

  it('a draft keeps its own stash, with nobody else\'s text under it', async () => {
    await go('new');
    type('New.');
    await pause();
    expect([block(), Object.keys(localStorage).filter(k => k.startsWith('atlas_scene_waits_'))]).toEqual([null, []]);
    expect(Object.values(localStorage).some(v => String(v).includes('New.'))).toBe(true);
  });
});
