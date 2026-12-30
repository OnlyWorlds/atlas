/**
 * The Description box saves at a pause (`src/middle/element-detail-short.ts`, 1.152.0): a second and a half after
 * the last letter, with nothing moved under the hand. An emptied box, another hand's text, a failure, a world left
 * within the pause, and the push that waits until the box is left.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const push = vi.hoisted(() => vi.fn());
vi.mock('../../src/sync/sync-attach', async orig => ({ ...(await orig<typeof import('../../src/sync/sync-attach')>()), requestPushIfLinked: push }));

import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { mountElementDetail } from '../../src/middle/element-detail';
import { PAUSE_MS, resetShortPagesForTests } from '../../src/middle/element-detail-short';
import { flushBeforeLeavingWorld } from '../../src/core/leave-flush';
import { toastManager } from '../../src/ui/toast-manager';
import { watchPresses } from '../../src/ui/press';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-pause';
const J = '0192a000-0000-7000-8000-000000000a01';
const M = '0192a000-0000-7000-8000-000000000a02';

let store: MockFolderStore;
let host: HTMLElement;
let unmount: () => void = () => {};

const q = <T extends HTMLElement = HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);
const box = () => q<HTMLTextAreaElement>('.atlas-short-text')!;
const theirs = () => q('[data-role="short-theirs"]')!.textContent;
const savedWord = () => q('[data-role="short-saved"]')!.textContent;
const disk = async (id = J) => (await store.getElement(id) as unknown as Record<string, unknown>).description;
const inList = (id = J) => (getState().data.elements.find(e => e.id === id) as unknown as Record<string, unknown>).description;
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const settle = () => pass(20);
const pause = () => pass(PAUSE_MS + 20);
const typeIn = (text: string): void => {
  box().focus();
  box().value = text;
  box().dispatchEvent(new Event('input', { bubbles: true }));
};
const escape = (): void => { box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); };
const seen = (state: 'hidden' | 'visible'): void => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};
const world = (id: string, entry: Record<string, unknown> = {}): void => {
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id, name: id, state: 'local-only', ...entry } as unknown as WorldRegistryEntry] });
  patchSlice('active', { worldId: id, meta: { id, name: id } } as never);
};

beforeEach(async () => {
  vi.useFakeTimers();
  push.mockClear();
  store = new MockFolderStore();
  let minute = 0;
  store.setClock(() => new Date(Date.UTC(2026, 11, 30, 10, minute++)).toISOString());
  setActiveStore(store as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  await store.createElementVerbatim('character' as never, { id: M, type: 'character', name: 'Marit Oske' } as unknown as Element);
  await store.createElementVerbatim('character' as never, { id: J, type: 'character', name: 'Joren Oske' } as unknown as Element);
  world(W);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
  window.location.hash = `#/w/${W}/element/${J}`;
  unmount = mountElementDetail(host);
  push.mockClear();
});
afterEach(async () => {
  unmount();
  seen('visible');
  await settle();
  resetShortPagesForTests();
  setActiveStore(null);
  document.body.innerHTML = '';
  window.location.hash = '';
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [], loading: false } as never);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a save at a pause', () => {
  it('writes a second and a half after the last letter, each letter beginning the wait again, and leaves the box as it is', async () => {
    const write = vi.spyOn(store, 'updateElementWith');
    typeIn('Her bro');
    await pass(PAUSE_MS - 100);
    typeIn('Her brother');
    await pass(PAUSE_MS - 100);
    expect(write).not.toHaveBeenCalled();
    const el = box();
    el.setSelectionRange(3, 5);
    const set = vi.spyOn(HTMLTextAreaElement.prototype, 'value', 'set');
    await pass(200);
    expect([await disk(), savedWord()]).toEqual(['Her brother', 'Saved in its folder']);
    expect(box()).toBe(el);
    expect(document.activeElement).toBe(el);
    expect([el.selectionStart, el.selectionEnd]).toEqual([3, 5]);
    // Not even the same text over again: that would take Ctrl+Z with it.
    expect(set).not.toHaveBeenCalled();
    await pass(PAUSE_MS * 3);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('typed on while it is under way: what came after stays, is not called saved, and goes with the next', async () => {
    const real = store.updateElementWith.bind(store);
    vi.spyOn(store, 'updateElementWith').mockImplementation(async (id, m) => { await new Promise(r => setTimeout(r, 300)); return real(id, m); });
    typeIn('One');
    await pass(PAUSE_MS + 100);
    typeIn('One, two');
    await pass(400);
    expect([await disk(), box().value, savedWord()]).toEqual(['One', 'One, two', '']);
    await pass(PAUSE_MS + 400);
    expect([await disk(), box().value, savedWord(), theirs()]).toEqual(['One, two', 'One, two', 'Saved in its folder', '']);
  });

  it('an emptied box is written only when it is left', async () => {
    typeIn('Old words');
    await pause();
    typeIn('');
    await pause();
    typeIn('  ');
    await pause();
    expect([await disk(), savedWord()]).toEqual(['Old words', '']);
    box().blur();
    await settle();
    expect(await disk()).toBeNull();
  });

  it('Escape takes back only what was typed since, never what was called saved', async () => {
    typeIn('Kept');
    await pause();
    escape();
    expect(box().value).toBe('Kept');
    typeIn('Kept, and more');
    escape();
    expect(box().value).toBe('Kept');
    typeIn('');
    await pause();
    escape();
    await pause();
    box().blur();
    await settle();
    expect([box().value, await disk()]).toEqual(['Kept', 'Kept']);
  });

  it('says Saved again once the box holds what the world holds, never before a save of this opening', async () => {
    // Typed and taken back with nothing saved yet, by hand and by Escape: nothing to call saved.
    typeIn('x');
    typeIn('');
    await pause();
    expect(savedWord()).toBe('');
    typeIn('x');
    escape();
    expect(savedWord()).toBe('');
    typeIn('Kept');
    await pause();
    typeIn('Kept!');
    typeIn('Kept');
    expect(savedWord()).toBe('');
    await pause();
    expect(savedWord()).toBe('Saved in its folder');
    typeIn('Kept, and more');
    escape();
    // The text at once, the word when the store has said it holds it.
    expect([box().value, savedWord()]).toEqual(['Kept', '']);
    await settle();
    expect([box().value, savedWord()]).toEqual(['Kept', 'Saved in its folder']);
    // Another opening of the page begins without the word.
    window.location.hash = `#/w/${W}/element/${M}`;
    await settle();
    expect(savedWord()).toBe('');
  });

  const back = async (how: string): Promise<void> => {
    typeIn('Mine, x');
    if (how === 'Escape') { escape(); expect(box().value).toBe('Mine'); } else typeIn('Mine');
  };
  for (const how of ['Escape', 'a letter taken back']) {
    for (const known of [false, true]) {
      for (const left of [false, true]) {
        it(`theirs met by ${how} is offered, not called saved (in the list: ${known}, the box left at once: ${left})`, async () => {
          typeIn('Mine');
          await pause();
          await store.updateElement(J, { description: 'Theirs' } as Partial<Element>);
          // What Atlas last read still says the old text: only the file itself knows.
          const real = store.getElement.bind(store);
          let asked = false;
          vi.spyOn(store, 'updateElementWith').mockImplementation(async (_id, m) => { asked = true; const now = (await real(J))!; expect(m(now)).toBeNull(); return now; });
          vi.spyOn(store, 'getElement').mockImplementation(async id => { const e = await real(id); return asked || !e ? e : { ...e, description: 'Mine' } as unknown as Element; });
          if (known) patchSlice('data', { elements: await store.listElements() } as never);
          await back(how);
          if (left) box().blur();
          await pause();
          expect([box().value, savedWord(), theirs()]).toEqual(['Mine', '', 'Somebody changed this meanwhile:TheirsKeep theirsSave mine']);
          box().focus();
          box().blur();
          await settle();
          expect([box().value, theirs(), inList()]).toEqual(['Mine', 'Somebody changed this meanwhile:TheirsKeep theirsSave mine', 'Theirs']);
        });
      }
    }

    it(`the element gone, met by ${how}: said as a text that can't be saved`, async () => {
      const said = vi.spyOn(toastManager, 'show').mockImplementation(() => undefined as never);
      typeIn('Mine');
      await pause();
      await store.deleteElement(J);
      await back(how);
      await pause();
      expect(savedWord()).toBe('');
      expect(said.mock.calls.map(c => c[0])).toEqual(["What you typed for Joren Oske can't be saved: it is not in this world any more."]);
      box().blur();
      await settle();
      expect(q('[data-role="short-lost"]')!.textContent).toContain('Mine');
      expect(await store.getElement(J)).toBeNull();
    });

    it(`the store not to be read after ${how}: no word, and nothing else`, async () => {
      const said = vi.spyOn(toastManager, 'show').mockImplementation(() => undefined as never);
      typeIn('Mine');
      await pause();
      vi.spyOn(store, 'updateElementWith').mockRejectedValueOnce(new Error('disk gone'));
      await back(how);
      await pause();
      expect([box().value, savedWord(), theirs(), said.mock.calls.length]).toEqual(['Mine', '', '', 0]);
      typeIn('Mine, on');
      await pause();
      expect([await disk(), savedWord()]).toEqual(['Mine, on', 'Saved in its folder']);
    });

    it(`a letter typed while the store is asked after ${how} wins: no word, and it is saved in its turn`, async () => {
      typeIn('Mine');
      await pause();
      const real = store.updateElementWith.bind(store);
      vi.spyOn(store, 'updateElementWith').mockImplementationOnce(async (id, m) => { await new Promise(r => setTimeout(r, 300)); return real(id, m); });
      await back(how);
      await pass(how === 'Escape' ? 100 : PAUSE_MS + 100);
      typeIn('Mine, on');
      await pass(400);
      expect([box().value, savedWord()]).toEqual(['Mine, on', '']);
      await pause();
      expect([await disk(), savedWord()]).toEqual(['Mine, on', 'Saved in its folder']);
    });
  }

  it('Escape while a save is under way says nothing before the save does', async () => {
    typeIn('Kept');
    await pause();
    const real = store.updateElementWith.bind(store);
    vi.spyOn(store, 'updateElementWith').mockImplementation(async (id, m) => { await new Promise(r => setTimeout(r, 300)); return real(id, m); });
    typeIn('Kept, and more');
    await pass(PAUSE_MS + 100);
    escape();
    expect([box().value, savedWord()]).toEqual(['Kept', '']);
    await pass(400);
    expect([box().value, savedWord(), await disk()]).toEqual(['Kept, and more', 'Saved in its folder', 'Kept, and more']);
  });

  it('Escape while a save is under way that meets theirs: they are offered under the text given back', async () => {
    typeIn('Mine');
    await pause();
    await store.updateElement(J, { description: 'Theirs' } as Partial<Element>);
    const real = store.updateElementWith.bind(store);
    vi.spyOn(store, 'updateElementWith').mockImplementationOnce(async (id, m) => { await new Promise(r => setTimeout(r, 300)); return real(id, m); });
    typeIn('Mine, and more');
    await pass(PAUSE_MS + 100);
    escape();
    await pass(400);
    expect([box().value, savedWord(), theirs(), await disk()]).toEqual(['Mine', '', 'Somebody changed this meanwhile:TheirsKeep theirsSave mine', 'Theirs']);
  });

  it('an Escape that belongs to an input method leaves the box alone', async () => {
    typeIn('Her bro');
    box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: true }));
    expect(box().value).toBe('Her bro');
    escape();
    expect(box().value).toBe('');
  });

  it('nothing is written over a choice that waits, though the world says the old text again', async () => {
    typeIn('Mine');
    await store.updateElement(J, { description: 'Theirs' } as Partial<Element>);
    await pause();
    // The other hand takes its text back: what was typed is still for a press alone.
    await store.updateElement(J, { description: null } as unknown as Partial<Element>);
    typeIn('Mine, longer');
    await pause();
    box().blur();
    await settle();
    expect(await disk()).toBeNull();
  });

  for (const how of ['Escape', 'Keep theirs']) {
    it(`theirs stays in the box after ${how}, though a pause had written there; the push stays due`, async () => {
      typeIn('One');
      await pause();
      // An older copy, without a Description, comes back from another program.
      await store.updateElement(J, { description: undefined } as Partial<Element>);
      typeIn('One, two');
      await pause();
      expect(theirs()).toContain('Somebody emptied this meanwhile.');
      if (how === 'Escape') escape(); else q('[data-action="short-keep-theirs"]')!.click();
      expect(box().value).toBe('');
      patchSlice('registry', { ...getState().registry });
      box().blur();
      await settle();
      expect([box().value, push.mock.calls.length]).toEqual(['', 1]);
      await pause();
      expect(await disk()).toBeFalsy();
    });
  }

  it('nor does it come back where the list could not be read when theirs was met', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(toastManager, 'show').mockImplementation(() => undefined as never);
    typeIn('One');
    await pause();
    await store.updateElement(J, { description: undefined } as Partial<Element>);
    const list = vi.spyOn(store, 'listElements').mockRejectedValue(new Error('disk gone'));
    typeIn('One, two');
    await pause();
    escape();
    patchSlice('registry', { ...getState().registry });
    box().blur();
    await settle();
    expect([box().value, push.mock.calls.length]).toEqual(['', 0]);
    list.mockRestore();
    box().focus();
    box().blur();
    await settle();
    expect([box().value, push.mock.calls.length]).toEqual(['', 1]);
  });

  it('an older copy read into the list by another save is what a page drawn then shows', async () => {
    typeIn('One');
    await pause();
    await store.updateElement(J, { description: undefined } as Partial<Element>);
    patchSlice('data', { elements: await store.listElements() } as never);
    box().blur();
    await Promise.resolve();
    await Promise.resolve();
    expect(box().value).toBe('');
  });

  it('another hand\'s text is shown under the box, nothing more is written until a press, and typing goes on in the same box', async () => {
    typeIn('Mine');
    await store.updateElement(J, { description: 'Theirs' } as Partial<Element>);
    const el = box();
    await pause();
    expect(theirs()).toBe('Somebody changed this meanwhile:TheirsKeep theirsSave mine');
    expect([box() === el, document.activeElement === el, savedWord()]).toEqual([true, true, '']);
    typeIn('Mine, longer');
    await pause();
    expect([await disk(), box().value]).toEqual(['Theirs', 'Mine, longer']);
    q('[data-action="short-save-mine"]')!.click();
    await settle();
    expect([await disk(), theirs()]).toEqual(['Mine, longer', '']);
  });

  it('a failure is said once, not at every pause; the text stays, and leaving the box tries again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const said = vi.spyOn(toastManager, 'show').mockImplementation(() => undefined as never);
    const write = vi.spyOn(store, 'updateElementWith').mockRejectedValue(new Error('disk full'));
    typeIn('Her brother');
    await pause();
    const once = said.mock.calls.length;
    expect(once).toBeGreaterThan(0);
    typeIn('Her brother, who');
    await pause();
    typeIn('Her brother, who left');
    await pause();
    expect([said.mock.calls.length, write.mock.calls.length, savedWord(), box().value]).toEqual([once, 1, '', 'Her brother, who left']);
    write.mockRestore();
    box().blur();
    await settle();
    expect([await disk(), savedWord()]).toEqual(['Her brother, who left', 'Saved in its folder']);
    // And from then on a pause writes again.
    typeIn('Her brother.');
    await pause();
    expect(await disk()).toBe('Her brother.');
  });

  it('the world switched, made view-only or the element gone within the pause: nothing is written, anywhere', async () => {
    const said = vi.spyOn(toastManager, 'show').mockImplementation(() => undefined as never);
    const write = vi.spyOn(store, 'updateElementWith');
    typeIn('Typed');
    // Another world with an element of the same id: a copy of this one.
    const second = new MockFolderStore();
    await second.createElementVerbatim('character' as never, { id: J, type: 'character', name: 'Joren Oske' } as unknown as Element);
    setActiveStore(second as never);
    world('w-other');
    await pause();
    expect((await second.getElement(J) as unknown as Record<string, unknown>).description).toBeUndefined();
    setActiveStore(store as never);
    world(W, { state: 'api-linked', api: { read_only: true } });
    typeIn('Typed on');
    await pause();
    typeIn('Typed on and on');
    await pause();
    expect(said.mock.calls.map(c => c[0])).toEqual(["What you typed for Joren Oske can't be saved: this world is view-only now."]);
    world(W);
    await store.deleteElement(J);
    typeIn('Typed again');
    await pause();
    expect(await store.getElement(J)).toBeNull();
    expect(write.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('asks for no push, and for one when the box is left, though nothing is left to write', async () => {
    const list = vi.spyOn(store, 'listElements');
    typeIn('One');
    await pause();
    typeIn('One, two');
    await pause();
    expect([await disk(), push.mock.calls.length, list.mock.calls.length]).toEqual(['One, two', 0, 0]);
    box().blur();
    await settle();
    expect([inList(), push.mock.calls.length, list.mock.calls.length]).toEqual(['One, two', 1, 1]);
    // Left again with nothing written since: nothing to send.
    box().focus();
    box().blur();
    await settle();
    expect(push).toHaveBeenCalledTimes(1);
    // Typed on after a pause and then left: one, by the write itself.
    typeIn('One, two, three');
    await pause();
    typeIn('One, two, three, four');
    box().blur();
    await settle();
    expect([await disk(), push.mock.calls.length]).toEqual(['One, two, three, four', 2]);
  });

  it('a page drawn again as the box is left shows what the pause wrote, before the list is read back and when it can\'t be', async () => {
    typeIn('One');
    await pause();
    // The page waits to be drawn again: something it reads has moved.
    patchSlice('registry', { ...getState().registry });
    const list = vi.spyOn(store, 'listElements').mockRejectedValueOnce(new Error('disk gone'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(toastManager, 'show').mockImplementation(() => undefined as never);
    const was = box();
    was.blur();
    await Promise.resolve();
    await Promise.resolve();
    expect([box() === was, box().value, inList()]).toEqual([false, 'One', undefined]);
    list.mockRestore();
    await settle();
    expect(push).not.toHaveBeenCalled();
    // Left again, the list comes, and the push with it.
    patchSlice('registry', { ...getState().registry });
    await settle();
    expect(box().value).toBe('One');
    box().focus();
    box().blur();
    await settle();
    expect([box().value, inList(), push.mock.calls.length]).toEqual(['One', 'One', 1]);
    typeIn('One, two');
    await pause();
    expect([await disk(), theirs()]).toEqual(['One, two', '']);
    // Another hand's text read into the list meanwhile is what a page drawn then shows, never the older one.
    await store.updateElement(J, { description: 'Theirs' } as Partial<Element>);
    patchSlice('data', { elements: await store.listElements() } as never);
    box().blur();
    await Promise.resolve();
    await Promise.resolve();
    expect(box().value).toBe('Theirs');
    await settle();
    expect(box().value).toBe('Theirs');
  });

  for (const [how, leave] of [['the page put away', async () => { seen('hidden'); }], ['the world left', flushBeforeLeavingWorld], ['another element opened', async () => { window.location.hash = `#/w/${W}/element/${M}`; }]] as const) {
    it(`and one with the focus still in the box: ${how}`, async () => {
      typeIn('One');
      await pause();
      expect(push).not.toHaveBeenCalled();
      await leave();
      await settle();
      expect([push.mock.calls.length, await disk()]).toEqual([1, 'One']);
    });
  }

  it('says where: in this browser, in its folder, or Saved alone for a world on OnlyWorlds; in the app, inside it', async () => {
    const words: string[] = [];
    for (const entry of [{ where: 'browser' }, {}, { state: 'api-linked' }, { state: 'api-linked', where: 'browser' }]) {
      world(W, entry);
      typeIn(`Text ${words.length}`);
      expect(savedWord()).toBe('');
      await pause();
      words.push(savedWord()!);
    }
    vi.stubEnv('VITE_ATLAS_SHELL', '1');
    world(W, { where: 'browser' });
    typeIn('Text in the app');
    await pause();
    vi.unstubAllEnvs();
    expect([...words, savedWord()]).toEqual(['Saved in this browser', 'Saved in its folder', 'Saved', 'Saved', 'Saved inside the app']);
  });

  it('is said aloud at the first pause of an opening and as the box is left, not at the pauses between', async () => {
    const slot = document.createElement('div');
    slot.className = 'atlas-guide-slot';
    document.body.append(slot);
    const said: string[] = [];
    vi.spyOn(slot, 'appendChild').mockImplementation(n => { said.push(n.textContent!); return n; });
    expect(q('[data-role="short-saved"]')!.closest('[role="status"], [aria-live]')).toBeNull();
    for (const text of ['One', 'One, two', 'One, two, three']) { typeIn(text); await pause(); }
    expect(said).toEqual(['Saved in its folder']);
    box().blur();
    await settle();
    expect(said).toHaveLength(2);
    box().focus();
    box().blur();
    await settle();
    expect(said).toHaveLength(2);
    typeIn('Four');
    box().blur();
    await settle();
    expect(said).toHaveLength(3);
    // Left with a text that was not saved: nothing is said to be.
    typeIn('Five');
    await pause();
    await store.updateElement(J, { description: 'Theirs' } as Partial<Element>);
    typeIn('Six');
    box().blur();
    await settle();
    expect([said.length, savedWord()]).toEqual([3, '']);
  });

  it('the press that leaves the box still lands, with letters typed since the last pause', async () => {
    watchPresses();
    typeIn('One');
    await pause();
    // A sync round, or another element's save, reads the list back meanwhile.
    patchSlice('data', { elements: await store.listElements() } as never);
    typeIn('One, two');
    const name = q('[data-role="element-name"]')!;
    name.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    box().blur();
    await settle();
    expect(await disk()).toBe('One, two');
    expect(name.isConnected).toBe(true);
    name.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await pass(350);
    expect(name.isConnected).toBe(false);
  });
});
