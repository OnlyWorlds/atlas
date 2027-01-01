/**
 * The line over a story whose Event has gained something since (1.174.0), in the writing room over the sync engine
 * itself: added at the end as one's own edit, or left, and then only what came after that is offered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { ATLAS_LOCAL_ONLY_FIELDS } from '../../src/core/constants';
import { elementHash, writingHash } from '../../src/core/router';
import { forgetRecordsForTests } from '../../src/core/scene-record';
import { takenOver } from '../../src/core/told';
import { mountWritingWorkspace, resetWritingWorkspaceMemory } from '../../src/middle/writing-workspace';
import { SyncEngine } from '../../src/sync/sync-engine';
import { MockFolderStore } from '../fixtures/mock-folder-store';
import { FakeOwApiClient } from '../fixtures/fake-ow-client';
import { MonotonicClock } from '../fixtures/monotonic-clock';

const W = 'w-told-line';
const id = (n: number) => `0192a000-0000-7000-8000-000000000e${String(n).padStart(2, '0')}`;
const [S, E, JOREN, MARIT, WOOD] = [1, 2, 3, 4, 5].map(id);
const WAIT = 200;
const TOLD = 'Joren left in the night.';
const CAME = `[Joren](ow://character/${JOREN}) came back in the morning.`;
const LAMP = 'He had the lamp with him.';

let folder: MockFolderStore;
let client: FakeOwApiClient;
let engine: SyncEngine;
let unmount: () => void = () => {};
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const pause = () => pass(WAIT + 30);
const editor = (): Editor => (document.querySelector('.ProseMirror') as unknown as { editor: Editor }).editor;
const type = (text: string): void => { editor().commands.insertContentAt(editor().state.doc.content.size - 1, text); };
const story = async () => (await folder.getElement(S)) as unknown as Record<string, unknown>;
const list = async () => patchSlice('data', { elements: await folder.listElements(), loading: false } as never);
const line = () => document.querySelector<HTMLElement>('[data-role="told-since"]');
const words = () => line()?.querySelector('.atlas-writing-told-since-words')?.textContent ?? null;
const press = (act: 'told-add' | 'told-leave' | 'theirs-keep' | 'theirs-mine') => document.querySelector<HTMLButtonElement>(`[data-action="${act}"]`)!.click();
const note = (text: string) => ({ event: E, ...takenOver(text) });
/** The Event tells this now, by another hand. */
async function tells(description: string, more: Record<string, unknown> = {}): Promise<void> {
  await folder.updateElement(E, { description, ...more } as never);
  await list();
  await pass(5);
}
async function open(entry: Record<string, unknown> = {}): Promise<void> {
  patchSlice('registry', { ...defaultRegistry(), pin: '1234', sync_debounce_ms: WAIT, worlds: [{ id: W, name: 'W', state: 'api-linked', api: { world_id: 's', api_key: 'k' }, ...entry } as unknown as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  await list();
  window.location.hash = writingHash(W, S);
  unmount = mountWritingWorkspace(document.body.appendChild(document.createElement('div')));
  await pass(5);
}
async function close(): Promise<void> {
  unmount();
  unmount = () => {};
  await pass(WAIT * 3);
  document.body.innerHTML = '';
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
  client.updateElement = (t, eid, body, opts) => update(t, eid, Object.fromEntries(Object.entries(body).filter(([k]) => !ATLAS_LOCAL_ONLY_FIELDS.includes(k as never))), opts);
  engine = new SyncEngine({ folder, client });
  for (const [t, eid, more] of [['character', JOREN, { name: 'Joren' }], ['character', MARIT, { name: 'Marit' }], ['location', WOOD, { name: 'Wet Wood' }], ['event', E, { name: 'The night Joren left', description: TOLD }], ['narrative', S, { name: 'The night Joren left', story: TOLD, events: [E] }]] as const) await client.createElement(t, { id: eid, type: t, ...more } as never);
  await engine.syncNow();
  setActiveStore(folder as never);
  await folder.updateElement(S, { atlas_told: note(TOLD) } as never);
  await engine.syncNow();
});
afterEach(async () => {
  await close();
  resetWritingWorkspaceMemory();
  vi.restoreAllMocks();
  setActiveStore(null);
  window.location.hash = '';
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false } as never);
  vi.useRealTimers();
});

describe('what stands over the story', () => {
  it('the Event by name, which leads to its page, and the new words; nothing where nothing came', async () => {
    await open();
    expect(line()).toBeNull();
    await close();
    await tells(`${TOLD}\n\n${CAME}\n\n${LAMP}`);
    await open();
    expect(line()!.querySelector('.atlas-writing-notice-line')!.textContent).toBe('The Event has more in it now than when this story was made from it.');
    expect(line()!.querySelector('a')!.getAttribute('href')).toBe(elementHash(W, E));
    expect(words()).toBe('Joren came back in the morning. He had the lamp with him.');
    expect([...line()!.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Add it at the end', 'Leave it']);
    expect(line()!.nextElementSibling!.className).toContain('atlas-writing-workspace-body');
  });

  it('names and words are text, whatever they hold, and a name is never endless or empty', async () => {
    await tells(`${TOLD}\n\n<img src=x onerror=alert(1)>`, { name: `<b>${'n'.repeat(4000)}` });
    await open();
    expect(line()!.querySelector('img, b')).toBeNull();
    expect(words()).toBe('<img src=x onerror=alert(1)>');
    expect(line()!.querySelector('a')!.title.length).toBeLessThanOrEqual(120);
    await tells(`${TOLD}\n\n${LAMP}`, { name: ' ' });
    expect(line()!.querySelector('a')!.title).toBe('the unnamed event');
    await tells(`${TOLD}\n\n${LAMP}`, { name: 'ליל' });
    expect(line()!.querySelector('a')!.title).toBe('\u2068ליל\u2069');
  });

  it('not for who may not change the story, in a world only viewed, and in a demo', async () => {
    await tells(`${TOLD}\n\n${LAMP}`);
    await folder.updateElement(S, { created_by: 'm-other' } as never);
    const api = { world_id: 's', api_key: 'k' };
    for (const entry of [{ api: { ...api, member_role: 'contributor', membership: 'm-me' } }, { api: { ...api, read_only: true } }, { demo: true }]) {
      await open(entry);
      expect([editor().getText(), line()], JSON.stringify(entry)).toEqual([TOLD, null]);
      await close();
    }
    await open({ api: { ...api, member_role: 'contributor', membership: 'm-other' } });
    expect(words()).toBe(LAMP);
  });

  it('comes while the story is open, but never while somebody writes in it or under a press', async () => {
    await open();
    editor().view.focus();
    await tells(`${TOLD}\n\n${LAMP}`);
    expect(line()).toBeNull();
    (document.activeElement as HTMLElement).blur();
    await pass(5);
    expect(words()).toBe(LAMP);
    const held = line()!.querySelector('button')!;
    window.dispatchEvent(new Event('pointerdown'));
    await tells(`${TOLD}\n\n${LAMP}\n\nAnd the dog.`);
    expect(held.isConnected).toBe(true);
    window.dispatchEvent(new Event('pointerup'));
    await pass(400);
    expect(words()).toBe(`${LAMP} And the dog.`);
  });
});

describe('Add it at the end', () => {
  it('is one edit, saved as typed letters are, with the note and whom the Event names in the same write', async () => {
    const LIT = 'Marit had lit the lamp in Wet Wood.';
    await tells(`${TOLD}\n\n${CAME}\n\n${LIT}`, { characters: [MARIT], locations: [WOOD] });
    await open();
    const seen: unknown[][] = [];
    const write = folder.updateElementWith.bind(folder);
    vi.spyOn(folder, 'updateElementWith').mockImplementation(async (eid, mutate) => {
      const now = await write(eid, mutate);
      const s = await story();
      seen.push([s.story, s.atlas_told]);
      return now;
    });
    press('told-add');
    expect([editor().getText({ blockSeparator: '|' }), line()]).toEqual([`${TOLD}|Joren came back in the morning.|${LIT}`, null]);
    expect(editor().isFocused).toBe(true);
    expect((await story()).story).toBe(TOLD);
    await pause();
    const after = `${TOLD}\n\n${CAME}\n\n${LIT}`;
    expect(await story()).toMatchObject({ story: after, atlas_told: note(after), characters: [JOREN, MARIT], locations: [WOOD], events: [E] });
    // Never the text without the note, nor the note without the text.
    for (const [text, told] of seen) expect(told).toEqual(note(text as string));
    expect(document.querySelector('.atlas-writing-workspace-wc-corner')!.textContent).toContain('Saved');
    expect(((await folder.getElement(E)) as unknown as Record<string, unknown>).description).toBe(after);
    await engine.syncNow();
    expect(client.__server_get('narrative', S)).toMatchObject({ story: after });
    expect(client.__server_get('narrative', S)).not.toHaveProperty('atlas_told');
    editor().commands.undo();
    expect(editor().getText()).toBe(TOLD);
    await pause();
    expect(await story()).toMatchObject({ story: TOLD, atlas_told: note(after) });
    await close();
    await open();
    expect(line()).toBeNull();
  });

  it('brings nobody along whom the new lines do not name: they may have been taken out of the story', async () => {
    await tells(`${TOLD}\n\n${LAMP}`, { characters: [JOREN, MARIT], locations: [WOOD] });
    await open();
    press('told-add');
    await pause();
    const now = await story();
    expect([now.story, now.characters ?? [], now.locations ?? []]).toEqual([`${TOLD}\n\n${LAMP}`, [], []]);
  });

  it('undo takes it back alone: what was typed before and right after it are steps of their own', async () => {
    await tells(`${TOLD}\n\n${LAMP}`);
    await open();
    type(' Late.');
    press('told-add');
    type(' And his hat.');
    const steps = [];
    for (let i = 0; i < 3; i++) { editor().commands.undo(); steps.push(editor().getText({ blockSeparator: '|' })); }
    expect(steps).toEqual([`${TOLD} Late.|${LAMP}`, `${TOLD} Late.`, TOLD]);
  });

  it('an empty line at the end is filled, and a paragraph changed before the save is added all the same', async () => {
    await tells(`${TOLD}\n\n${LAMP}`);
    await open();
    editor().commands.insertContentAt(editor().state.doc.content.size, { type: 'paragraph' });
    press('told-add');
    expect(editor().getText({ blockSeparator: '|' })).toBe(`${TOLD}|${LAMP}`);
    // The line that was made just before is there again.
    editor().commands.undo();
    expect(editor().getText({ blockSeparator: '|' })).toBe(`${TOLD}|`);
    editor().commands.redo();
    type(' Cold, it was.');
    await pause();
    expect(await story()).toMatchObject({ story: `${TOLD}\n\n${LAMP} Cold, it was.`, atlas_told: note(`${TOLD}\n\n${LAMP}`) });
    (document.activeElement as HTMLElement).blur();
    await pass(5);
    expect(line()).toBeNull();
  });

  it('undone before it was saved nothing is written, and it is offered again as the text is left; redone it is added', async () => {
    await tells(`${TOLD}\n\n${LAMP}`);
    await open();
    press('told-add');
    editor().commands.undo();
    await pause();
    expect(await story()).toMatchObject({ story: TOLD, atlas_told: note(TOLD) });
    (document.activeElement as HTMLElement).blur();
    await pass(5);
    expect(words()).toBe(LAMP);
    editor().commands.redo();
    await pause();
    expect((await story()).atlas_told).toEqual(note(`${TOLD}\n\n${LAMP}`));
  });

  it('what came after the line was drawn is offered next', async () => {
    await tells(`${TOLD}\n\n${LAMP}`);
    await open();
    await folder.updateElement(E, { description: `${TOLD}\n\n${LAMP}\n\nAnd the dog.` } as never);
    press('told-add');
    await pause();
    expect((await story()).atlas_told).toEqual(note(`${TOLD}\n\n${LAMP}`));
    (document.activeElement as HTMLElement).blur();
    await pass(5);
    expect(words()).toBe('And the dog.');
  });

  it('a save that fails keeps the text, and the one that lands takes the note along', async () => {
    await tells(`${TOLD}\n\n${LAMP}`);
    await open();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = folder.updateElementWith.bind(folder);
    const broken = vi.spyOn(folder, 'updateElementWith').mockImplementation((eid, mutate) => (eid === S ? Promise.reject(new Error('full')) : write(eid, mutate)));
    press('told-add');
    await pause();
    expect(await story()).toMatchObject({ story: TOLD, atlas_told: note(TOLD) });
    broken.mockRestore();
    type(' Late.');
    await pause();
    expect(await story()).toMatchObject({ story: `${TOLD}\n\n${LAMP} Late.`, atlas_told: note(`${TOLD}\n\n${LAMP}`) });
  });

  it('a save of older letters that is under way does not take the note', async () => {
    await tells(`${TOLD}\n\n${LAMP}`);
    await open();
    const write = folder.updateElementWith.bind(folder);
    let go = (): void => {};
    vi.spyOn(folder, 'updateElementWith').mockImplementationOnce(async (eid, mutate) => { await new Promise<void>(r => { go = r; }); return write(eid, mutate); });
    type(' Late.');
    await pause();
    press('told-add');
    go();
    await pass(20);
    expect(await story()).toMatchObject({ story: `${TOLD} Late.`, atlas_told: note(TOLD) });
    await pause();
    expect((await story()).atlas_told).toEqual(note(`${TOLD}\n\n${LAMP}`));
  });
});

describe('Leave it', () => {
  it('writes the note of the text as it was shown and nothing else, and only what came after is offered', async () => {
    await tells(`${TOLD}\n\n${CAME}`, { characters: [MARIT] });
    await open();
    const before = await story();
    await folder.updateElement(E, { description: `${TOLD}\n\n${CAME}\n\n${LAMP}` } as never);
    press('told-leave');
    expect(line()).toBeNull();
    await pass(5);
    const { local_updated_at: _was, atlas_told: _told, ...rest } = before;
    const { local_updated_at: _is, atlas_told, ...now } = await story();
    expect([atlas_told, now]).toEqual([note(`${TOLD}\n\n${CAME}`), rest]);
    expect([editor().getText(), words()]).toEqual([TOLD, LAMP]);
    press('told-leave');
    await pass(5);
    expect(line()).toBeNull();
    await close();
    await open();
    expect(line()).toBeNull();
  });

  it('a write that fails brings it back', async () => {
    await tells(`${TOLD}\n\n${LAMP}`);
    await open();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(folder, 'updateElementWith').mockRejectedValueOnce(new Error('full'));
    press('told-leave');
    await pass(5);
    expect(words()).toBe(LAMP);
  });
});

describe('one thing at a time', () => {
  it('waits while somebody\'s text and mine are to be chosen between, and while mine is to be copied', async () => {
    await tells(`${TOLD}\n\n${LAMP}`);
    await open();
    expect(words()).toBe(LAMP);
    const clash = async (theirs: string): Promise<void> => {
      type(' Late.');
      client.__server_mutate('narrative', S, { story: theirs });
      await engine.pullNow();
      await list();
      await pass(5);
      expect([document.querySelector('[data-role="writing-theirs"]') !== null, line()]).toEqual([true, null]);
    };
    await clash('Somebody else wrote this.');
    press('theirs-mine');
    await pause();
    await engine.syncNow();
    (document.activeElement as HTMLElement).blur();
    await pass(5);
    expect(words()).toBe(LAMP);
    await clash('Somebody else wrote that.');
    press('theirs-keep');
    await pause();
    expect([document.querySelector('[data-role="writing-mine"]') !== null, line()]).toEqual([true, null]);
    await close();
    await open();
    expect([editor().getText(), words()]).toEqual(['Somebody else wrote that.', LAMP]);
    expect(getState().data.elements.find((e: Element) => e.id === S)).toMatchObject({ atlas_told: note(TOLD) });
  });
});

describe('the press asks again what it offers', () => {
  const FULL = `${TOLD}\n\n${LAMP}`;
  const blur = async () => { (document.activeElement as HTMLElement | null)?.blur?.(); await pass(5); };
  /** What `run` does while the text has the caret, then a press on the line as it stands. */
  const then = async (run: () => unknown) => {
    await tells(FULL);
    await open();
    editor().view.focus();
    window.dispatchEvent(new Event('pointerdown'));
    await run();
    await pass(5);
    await blur();
    if (line()) press('told-add');
    window.dispatchEvent(new Event('pointerup'));
    await pause();
    return (await story()).story;
  };
  const byHand = () => editor().commands.insertContentAt(editor().state.doc.content.size, { type: 'paragraph', content: [{ type: 'text', text: LAMP }] });

  it('an Event hidden or changed meanwhile adds nothing', async () => {
    expect(await then(async () => { await folder.updateElement(E, { hidden: true } as never); await list(); })).toBe(TOLD);
    await close();
    await folder.updateElement(E, { hidden: null } as never);
    expect(await then(async () => { await folder.updateElement(E, { description: 'Nobody left.' } as never); await list(); })).toBe(TOLD);
  });
  it('the same words typed by hand stand once', async () => {
    expect(await then(byHand)).toBe(FULL);
  });
});

describe('what goes along with the added text', () => {
  const FULL = `${TOLD}\n\n${LAMP}`;
  it('a save that failed, the story left and opened again: the note comes with the next one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await tells(FULL);
    await open();
    const write = folder.updateElementWith.bind(folder);
    const broken = vi.spyOn(folder, 'updateElementWith').mockImplementation((eid, m) => (eid === S ? Promise.reject(new Error('full')) : write(eid, m)));
    press('told-add');
    type(' Lit.');
    await pause();
    await close();
    broken.mockRestore();
    await open();
    await pause();
    expect((await story()).story).toBe(`${FULL} Lit.`);
    expect((await story()).atlas_told).toEqual(note(FULL));
    expect(words()).toBeNull();
  });
  it('left since with more in it: the larger note stands', async () => {
    const more = `${FULL}\n\nAnd the dog.`;
    await tells(FULL);
    await open();
    press('told-add');
    const write = folder.updateElementWith.bind(folder);
    await write(S, () => ({ atlas_told: note(more) } as never));
    await pause();
    expect((await story()).story).toBe(FULL);
    expect((await story()).atlas_told).toEqual(note(more));
  });
  it('somebody taken out of the added text before its save is not joined', async () => {
    await tells(`${TOLD}\n\nMarit lit it.\n\nHe ran.`, { characters: [MARIT] });
    await open();
    press('told-add');
    let at = { from: 0, to: 0 };
    editor().state.doc.descendants((n, p) => { if (n.isTextblock && n.textContent.startsWith('Marit')) at = { from: p, to: p + n.nodeSize }; });
    editor().commands.deleteRange(at);
    await pause();
    expect((await story()).story).toBe(`${TOLD}\n\nHe ran.`);
    expect((await story()).characters ?? []).toEqual([]);
  });
});
