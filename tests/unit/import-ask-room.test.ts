/**
 * The two questions for a chat, pressed in the mounted room over a real folder store: what leaves with each
 * press, what is asked first, whose world it is, and which press wins. Then the notes' prompt beside them.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeDirHandle } from '../fixtures/fake-fs';
import { FsFolderStore } from '../../src/store/folder-store-fs';
import { mountImportRoom } from '../../src/middle/import-room';
import { copyWhenReady } from '../../src/ui/copy-text';
import { markBringInAsWorld } from '../../src/core/bring-in-intent';
import { getState, patchSlice } from '../../src/core/state';
import { getActiveStore, setActiveStore } from '../../src/core/active-store';
import { ToastManager } from '../../src/ui/toast-manager';

const el = (n: number, type: string, name: string, rest: object = {}) => ({ id: `abcdef00-0000-4000-8000-${String(n).padStart(12, '0')}`, type, name, ...rest });
let clip: string[] = [];
let refuse = false;
const writeText = async (t: string): Promise<void> => { if (refuse) throw new DOMException('no', 'NotAllowedError'); clip.push(t); };
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

async function open(wid: string, name: string, held: ReturnType<typeof el>[]): Promise<FsFolderStore> {
  const root = new FakeDirHandle(wid);
  root.put('world.json', JSON.stringify({ id: wid, name }));
  held.forEach((h, k) => root.put(`elements/${h.type}/e${k}.json`, JSON.stringify(h)));
  const store = new FsFolderStore({ clock: () => new Date().toISOString(), tabId: 'test', disableHeartbeat: true, forceTakeLock: true });
  await store.open(root as never);
  setActiveStore(store);
  patchSlice('registry', { ...getState().registry, worlds: [...getState().registry.worlds.filter(w => w.id !== wid), { id: wid, name }] } as never);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
  patchSlice('active', { worldId: wid, meta: await store.readWorldMeta(), opened: true } as never);
  return store;
}
let unmount = (): void => {};
function mount() {
  const toasts = new ToastManager();
  const told: string[] = [];
  for (const k of ['success', 'error'] as const) (toasts as unknown as Record<string, unknown>)[k] = (m: string) => { told.push(m); };
  const room = document.createElement('div');
  document.body.replaceChildren(room);
  unmount = mountImportRoom(room, toasts);
  return {
    told,
    press: (a: string) => room.querySelector<HTMLElement>(`[data-action="${a}"]`)!.click(),
    ask: room.querySelector<HTMLElement>('[data-role="ask"]')!,
    notes: () => { const p = room.querySelector('[data-action="convert-prompt"]')!.parentElement!.cloneNode(true) as HTMLElement; p.querySelectorAll('[hidden]').forEach(x => x.remove()); return p.textContent!; },
  };
}
const goOn = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-modal="hidden-copy"] [data-action="go-on"]');
afterEach(async () => {
  unmount(); clip = []; refuse = false; document.body.innerHTML = '';
  await getActiveStore()?.close().catch(() => {});
  setActiveStore(null); patchSlice('active', null as never); patchSlice('registry', { ...getState().registry, worlds: [] } as never);
});

const NOT_THE_STORY = [
  el(2, 'character', 'Prop', { x_review_proposed: { by: 'x' }, description: 'PROPTEXT' }), el(3, 'character', 'PropOdd', { x_review_proposed: true, description: 'ODDTEXT' }),
  el(4, 'character', 'Stub', { known_of: true, description: 'STUBTEXT' }), el(5, 'narrative', 'RoomLine', { supertype: 'Message', x_room_of: 'w', story: 'ROOMTEXT' }),
  el(6, 'narrative', 'A private letter', { supertype: 'Message', story: 'MAILTEXT' }),
];

describe('what leaves', () => {
  it('the world as it stands, and nothing that is no part of its story, by any of the three presses', async () => {
    await open('w', 'Oste', [el(1, 'character', 'Thea', { description: 'THEATEXT' }), ...NOT_THE_STORY]);
    const r = mount();
    r.press('ask-names-alone'); await vi.waitFor(() => expect(clip).toHaveLength(1));
    r.press('ask-whats-new'); await vi.waitFor(() => expect(clip).toHaveLength(2));
    r.press('convert-prompt'); await vi.waitFor(() => expect(clip).toHaveLength(3));
    for (const text of clip) {
      expect(text).toContain('"Thea"');
      expect(text).not.toMatch(/Prop|Stub|RoomLine|A private letter|PROPTEXT|ODDTEXT|STUBTEXT|ROOMTEXT|MAILTEXT/);
    }
    expect(clip[1]).toContain('THEATEXT');
  });
  it('something hidden: the whole copy asks first, in words about a chat, and no is no', async () => {
    await open('w', 'Oste', [el(1, 'character', 'Thea'), el(2, 'character', 'Sec', { hidden: true })]);
    const r = mount();
    r.press('ask-whats-new'); await vi.waitFor(() => expect(goOn()).not.toBeNull());
    expect(document.body.textContent).toContain('the chat you paste it into reads it like the rest');
    expect(document.body.textContent).not.toContain('Keep this copy for yourself');
    document.querySelector<HTMLElement>('[data-modal="hidden-copy"] [data-action="cancel"]')!.click();
    r.press('ask-names-alone'); await vi.waitFor(() => expect(clip).toHaveLength(1));
    expect(clip[0]).not.toContain('Sec');
    r.press('ask-whats-new'); await vi.waitFor(() => expect(goOn()).not.toBeNull());
    goOn()!.click(); await vi.waitFor(() => expect(clip).toHaveLength(2));
    expect(clip[1]).toContain('"Sec"');
  });
  it('another world opened while it is asked: nothing is copied', async () => {
    const first = await open('w', 'Oste', [el(1, 'character', 'Thea'), el(2, 'character', 'Sec', { hidden: true })]);
    const r = mount();
    r.press('ask-whats-new'); await vi.waitFor(() => expect(goOn()).not.toBeNull());
    await open('v', 'Other', [el(9, 'character', 'Vera')]);
    goOn()!.click(); await new Promise(ok => setTimeout(ok, 100));
    expect([clip, r.told]).toEqual([[], []]);
    await first.close();
  });
});

describe('which press wins, and what is said', () => {
  it('the last one, also when the longer one is ready later', async () => {
    const store = await open('w', 'Oste', [el(1, 'character', 'Thea', { description: 'THEATEXT' })]);
    const was = store.readWorldMeta.bind(store);
    (store as unknown as Record<string, unknown>).readWorldMeta = async () => { await new Promise(ok => setTimeout(ok, 80)); return was(); };
    const r = mount();
    r.press('ask-whats-new');
    await Promise.resolve();
    r.press('ask-names-alone');
    await new Promise(ok => setTimeout(ok, 200));
    expect(clip).toHaveLength(1);
    expect(clip[0]).not.toContain('THEATEXT');
    expect(r.told).toEqual(['Question copied. Paste it into the chat that went on with your world.']);
    expect(r.ask.textContent).toContain('Copy the question for it');
  });
  it('a clipboard that refuses is said; more names than fit are counted', async () => {
    await open('w', '', [el(1, 'character', 'Thea')]);
    let r = mount();
    expect(r.ask.textContent).toContain('gone on with this world since');
    refuse = true;
    r.press('ask-whats-new'); await vi.waitFor(() => expect(r.told).toHaveLength(1));
    expect(r.told[0]).toMatch(/did not let Atlas use the clipboard/);
    unmount(); refuse = false;
    patchSlice('data', { elements: Array.from({ length: 5000 }, (_, i) => el(i, 'character', `Somebody by the lake ${i}`)), loading: false } as never);
    r = mount();
    r.press('ask-names-alone'); await vi.waitFor(() => expect(r.told).toHaveLength(1));
    expect(r.told[0]).toMatch(/It holds 1,\d{3} of 5,000 names/);
    expect(r.notes()).toMatch(/It names 1,\d{3} of the 5,000 elements already in this world\./);
  });
  it('the text is promised to the clipboard within the press, where the browser takes a promise', async () => {
    const items: Array<Promise<Blob>> = [];
    vi.stubGlobal('ClipboardItem', class { constructor(d: Record<string, Promise<Blob>>) { items.push(d['text/plain']); } });
    (navigator.clipboard as unknown as Record<string, unknown>).write = async () => { await items[items.length - 1]; };
    let ready = (_: string): void => {};
    const done = copyWhenReady(new Promise<string>(ok => { ready = ok; }));
    expect(items).toHaveLength(1); // before the text is there
    ready('the world'); await done;
    expect([(await items[0]).size, clip]).toEqual([9, []]);
    await expect(copyWhenReady(Promise.reject(new Error('no folder')))).rejects.toThrow('no folder');
    expect(clip).toEqual([]);
    delete (navigator.clipboard as unknown as Record<string, unknown>).write; vi.unstubAllGlobals();
  });
});

describe('the other copies of the room', () => {
  it('a later press wins over the slow question, and over a slow Copy JSON', async () => {
    const store = await open('w', 'Oste', [el(1, 'character', 'Thea', { description: 'THEATEXT' })]);
    const was = store.readWorldMeta.bind(store);
    (store as unknown as Record<string, unknown>).readWorldMeta = async () => { await new Promise(ok => setTimeout(ok, 60)); return was(); };
    const r = mount();
    for (const slow of ['ask-whats-new', 'copy-json']) {
      clip = []; r.told.length = 0;
      r.press(slow);
      await Promise.resolve();
      r.press('convert-prompt');
      await new Promise(ok => setTimeout(ok, 160));
      expect([slow, clip.length, clip[0].includes('THEATEXT'), r.told]).toEqual([slow, 1, false, ['Convert-notes prompt copied']]);
    }
    r.press('copy-json'); await vi.waitFor(() => expect(clip).toHaveLength(2));
    expect(clip[1]).toContain('THEATEXT');
  });
  it('a refusal before the text is there tries the plain way; one after it leaves the clipboard alone', async () => {
    vi.stubGlobal('ClipboardItem', class { constructor(readonly d: Record<string, Promise<Blob>>) {} });
    const nav = navigator.clipboard as unknown as Record<string, unknown>;
    nav.write = async () => { throw new Error('no promises here'); };
    await copyWhenReady(new Promise(ok => setTimeout(() => ok('late'), 20)));
    expect(clip).toEqual(['late']);
    nav.write = async (items: Array<{ d: Record<string, Promise<Blob>> }>) => { await items[0].d['text/plain']; await Promise.resolve(); throw new Error('changed meanwhile'); };
    await expect(copyWhenReady(Promise.resolve('over it'))).rejects.toThrow('changed meanwhile');
    expect(clip).toEqual(['late']);
    delete nav.write; vi.unstubAllGlobals();
  });
});

describe('the prompt for notes', () => {
  it('names who is in the open world, and the page says so', async () => {
    await open('w', 'Oste', [el(1, 'character', 'Thea')]);
    const r = mount();
    expect(r.notes()).toContain('It names who is already in Oste.');
    r.press('convert-prompt'); await vi.waitFor(() => expect(clip).toHaveLength(1));
    expect(clip[0]).toContain('Character: "Thea"');
  });
  it('for somebody bringing in a world of its own, it names nobody of the open one', async () => {
    await open('w', 'Oste', [el(1, 'character', 'Thea')]);
    markBringInAsWorld();
    const r = mount();
    expect(r.notes()).not.toContain('It names who');
    r.press('convert-prompt'); await vi.waitFor(() => expect(clip).toHaveLength(1));
    expect(clip[0]).not.toContain('Thea');
    expect(clip[0]).toContain('Optionally add a "World" block');
    // A question asked of the open world: its answer goes there, so from now on the notes' prompt names it too.
    r.press('ask-names-alone'); await vi.waitFor(() => expect(clip).toHaveLength(2));
    r.press('convert-prompt'); await vi.waitFor(() => expect(clip).toHaveLength(3));
    expect(clip[2]).toContain('"Thea"');
    expect(r.notes()).toContain('It names who is already in Oste.');
  });
  it('a world that turned view-only since the page was drawn is asked about no more', async () => {
    await open('w', 'Oste', [el(1, 'character', 'Thea')]);
    const r = mount();
    expect(r.ask.hidden).toBe(false);
    patchSlice('registry', { ...getState().registry, worlds: [{ id: 'w', name: 'Oste', copy_of: 'x' }] } as never);
    r.press('ask-names-alone'); await new Promise(ok => setTimeout(ok, 20));
    expect([clip, r.told, r.ask.hidden]).toEqual([[], [], true]);
  });
});

it('a file saved in UTF-16 is read for what it says: a world is reviewed, notes are notes', async () => {
  await open('w', 'Oste', []);
  mount();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const wide = (text: string): Uint8Array => new Uint8Array(new Uint16Array([0xfeff, ...[...text].map(c => c.charCodeAt(0))]).buffer);
  const bring = (name: string, text: string): void => {
    const bytes = wide(text);
    const file = Object.assign(new File([], name), { arrayBuffer: async () => bytes.slice().buffer });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change'));
  };
  bring('world.json', JSON.stringify({ World: { name: 'Quay' }, Character: [{ name: 'Marit' }] }));
  await vi.waitFor(() => expect(document.body.textContent).toContain('Quay'));
  expect(document.body.textContent).not.toContain("isn't valid JSON");
  bring('notes.txt', 'Marit keeps the light.');
  await vi.waitFor(() => expect(document.body.textContent).toContain('These are notes, not a world yet.'));
});
