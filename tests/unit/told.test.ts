/**
 * Write on from what you've told (1.173.0): which Events count, what the story is made of, the writing room's list, the
 * press twice, and where the note beside the story never goes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveStore } from '../../src/core/active-store';
import { keptBeside } from '../../src/core/changed-here';
import { ATLAS_LOCAL_ONLY_FIELDS } from '../../src/core/constants';
import { homeHash, writingHash } from '../../src/core/router';
import { isCardSkipField } from '../../src/core/share-payload';
import { getState, patchSlice } from '../../src/core/state';
import { isTold, storyOfTold, takenOver, toldEvents } from '../../src/core/told';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { buildWorldExport } from '../../src/import/export-world';
import { normalizeRecord } from '../../src/import/normalize';
import { buildToldOffer, goOnWith, resetToldForTests } from '../../src/middle/told-go-on';
import { mountWriting } from '../../src/middle/writing';
import { rekeyBody } from '../../src/store/rekey-body';
import * as attach from '../../src/sync/sync-attach';
import { toastManager } from '../../src/ui/toast-manager';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-told';
const id = (n: number) => `0192a000-0000-7000-8000-0000000000${String(n).padStart(2, '0')}`;
const [E, E2, S, GERDA, BAS, WOOD] = [1, 2, 3, 4, 5, 6].map(id);
const WORDS = 'The bell rang twice.\n\nNobody had touched it.';
const mk = (type: string, eid: string, name: unknown, extra: Record<string, unknown> = {}): Element => ({ id: eid, type, name, ...extra }) as unknown as Element;
const none = () => false;

let store: MockFolderStore;
let unmount: (() => void) | null = null;
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 0)); };
const put = (...els: Element[]) => Promise.all(els.map(e => store.createElementVerbatim(e.type, e)));
const refresh = async () => patchSlice('data', { elements: await store.listElements(), loading: false } as never);
async function open(entry: Partial<WorldRegistryEntry> = {}, meta: Record<string, unknown> = {}): Promise<void> {
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: { ...(await store.readWorldMeta()), ...meta } } as never);
  await refresh();
}
function room(): HTMLElement {
  window.location.hash = writingHash(W);
  const t = document.body.appendChild(document.createElement('div'));
  unmount = mountWriting(t, toastManager);
  return t;
}
const told = (t: HTMLElement) => [...t.querySelectorAll('.atlas-writing-told li > div')].map(d => [...d.children].map(c => c.textContent));
const stories = async () => (await store.listElements()).filter(e => e.type === 'narrative') as unknown as Array<Record<string, unknown>>;
const offer = () => buildToldOffer(getState().data.elements.find(e => e.id === E)!, W);

beforeEach(async () => {
  localStorage.clear();
  store = new MockFolderStore();
  setActiveStore(store as never);
  window.location.hash = homeHash(W);
  await settle();
});
afterEach(async () => {
  unmount?.();
  unmount = null;
  resetToldForTests();
  await settle();
  setActiveStore(null);
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [] } as never);
  document.body.innerHTML = '';
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('what counts as told', () => {
  const ev = (x: Record<string, unknown> = {}) => mk('event', E, 'The bell', { description: WORDS, ...x });
  it('an Event with a description, and nothing without one or of another type', () => {
    expect(isTold(ev(), [ev()], none)).toBe(true);
    for (const description of ['', ' \n ', undefined, null, 7]) expect(isTold(ev({ description }), [], none), String(description)).toBe(false);
    expect(isTold(mk('character', GERDA, 'Gerda', { description: WORDS }), [], none)).toBe(false);
  });
  it('not one this person sees less than the whole of, nor a hidden or a proposed one', () => {
    for (const x of [{ known_of: true }, { hidden: true }, { x_review_proposed: { by: 'm' } }]) expect(isTold(ev(x), [], none), JSON.stringify(x)).toBe(false);
    expect(isTold(ev(), [], i => i === E)).toBe(false);
  });
  it('not one a story names, in any shape a tool writes a link; a page or a knowledge entry is no story', () => {
    for (const events of [[E], [{ id: E }], E]) expect(isTold(ev(), [mk('narrative', S, 'Dawn', { events })], none), JSON.stringify(events)).toBe(false);
    for (const subtype of ['page', 'knowledge']) expect(isTold(ev(), [mk('narrative', S, 'Dawn', { events: [E], subtype })], none), subtype).toBe(true);
    expect(isTold(ev(), [mk('narrative', S, 'Dawn', { events: [E2] })], none)).toBe(true);
  });
  it('not what a game recorded', () => {
    expect(isTold(ev({ x_record: { tool: 'tangle', played_at: '2026-12-01T00:00:00Z' } }), [], none)).toBe(false);
  });
  it('the one edited last first', () => {
    const at = (eid: string, t: string) => mk('event', eid, eid, { description: 'x', local_updated_at: t });
    expect(toldEvents([at(E, '2026-12-01T10:00:00Z'), at(E2, '2026-12-01T12:30:00+01:00'), at(S, 'never')], none).map(e => e.id)).toEqual([E2, E, S]);
  });
});

describe('the story made of it', () => {
  it('has the name, the text, the Event, its own Characters and Locations, and what was taken over beside it', () => {
    expect(storyOfTold(mk('event', E, 'The bell', { description: WORDS, characters: [GERDA, { id: BAS }, GERDA], locations: WOOD, objects: ['x'] }), 'Book', 3)).toEqual({
      name: 'The bell', supertype: 'Book', order: 3, story: WORDS, events: [E], characters: [GERDA, BAS], locations: [WOOD], atlas_told: { event: E, ...takenOver(WORDS) },
    });
    expect(storyOfTold(mk('event', E, 7, { description: 'x' }), 'Book', 0)).toEqual({ name: '', supertype: 'Book', order: 0, story: 'x', events: [E], atlas_told: { event: E, ...takenOver('x') } });
    expect(JSON.stringify(takenOver(WORDS))).not.toContain(WORDS.slice(0, 12));
    // What stood there can be told from what came after it, and a link's new address is no change.
    expect(takenOver('Gerda rang.')).not.toEqual(takenOver('Gerda sang.'));
    expect(takenOver(`[Gerda](ow://character/${GERDA}) rang.`)).toEqual(takenOver(`[Gerda](ow://character/${BAS}) rang.`));
  });
  it('the note stays in the folder: no push, no export, no published page, no import, and nothing is said to be kept only here for it', async () => {
    expect(ATLAS_LOCAL_ONLY_FIELDS).toContain('atlas_told');
    expect(isCardSkipField('atlas_told')).toBe(true);
    const story = mk('narrative', S, 'The bell', { story: WORDS, atlas_told: { event: E, ...takenOver(WORDS) } });
    await put(story);
    expect(JSON.stringify(await buildWorldExport(store as never))).not.toContain('atlas_told');
    expect('atlas_told' in normalizeRecord(story as never, 'narrative').record).toBe(false);
    expect(keptBeside({ id: W } as WorldRegistryEntry, [story])).toBe(false);
  });
  it('a re-key moves the Event\'s id', () => {
    const map = new Map([[E, E2]]), at = (e: string) => ({ event: e, ...takenOver('Gerda rang.') });
    expect((rekeyBody(mk('narrative', S, 'The bell', { atlas_told: at(E) }), map).body as Record<string, unknown>).atlas_told).toEqual(at(E2));
    expect(rekeyBody(mk('narrative', S, 'The bell', { atlas_told: at(S) }), map).changed).toBe(false);
    for (const odd of [null, 'x', [E], { event: 3 }]) expect(rekeyBody(mk('narrative', S, 'x', { atlas_told: odd }), map).changed, JSON.stringify(odd)).toBe(false);
  });
});

describe('the writing room', () => {
  const bell = () => mk('event', E, '<b>The bell</b>', { description: WORDS, characters: [GERDA], locations: [WOOD] });

  it('with no story shows what was told in place of "No books yet"; one press makes the story and opens it', async () => {
    await put(bell(), mk('character', GERDA, 'Gerda'), mk('location', WOOD, 'Wet Wood'));
    await open({ writing_labels: { l1: 'Saga', l2: 'Act', l3: 'Scene', l4: 'Sketch' } } as never);
    const t = room();
    await settle();
    expect(t.querySelector('.atlas-writing-told h2')!.textContent).toBe('Told already');
    expect(told(t)).toEqual([['<b>The bell</b>', 'The bell rang twice. Nobody had touched it.']]);
    expect(t.textContent).not.toContain('No sagas yet');
    expect([...t.querySelectorAll('.atlas-writing-stories-acts button')].map(b => b.lastElementChild!.textContent)).toEqual(['New saga', 'New sketch']);
    const before = await store.getElement(E);
    const b = t.querySelector<HTMLButtonElement>('[data-action="told-go-on"]')!;
    expect(b.textContent).toBe('Go on with this');
    b.click();
    b.click();
    void goOnWith(E, W);
    await settle();
    const made = await stories();
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ name: '<b>The bell</b>', supertype: 'Saga', order: 0, story: WORDS, events: [E], characters: [GERDA], locations: [WOOD] });
    expect(await store.getElement(E)).toEqual(before);
    expect(window.location.hash).toBe(writingHash(W, made[0].id as string));
    // Pressed again on a picture that stood: the story there is opens, and no second one is made.
    window.location.hash = homeHash(W);
    await goOnWith(E, W);
    expect(await stories()).toHaveLength(1);
    expect(window.location.hash).toBe(writingHash(W, made[0].id as string));
  });
  it('pressed again while the first is being written, in the list or on the Event\'s page, it makes one story', async () => {
    await put(bell());
    await open();
    const create = store.createElement.bind(store);
    let write = (): void => {};
    const slow = new Promise<void>(done => { write = done; });
    vi.spyOn(store, 'createElement').mockImplementation(async (type, data) => { await slow; return create(type, data); });
    const first = goOnWith(E, W);
    await settle();
    expect(offer()!.querySelector('button')!.disabled).toBe(true);
    const second = goOnWith(E, W);
    await settle();
    write();
    await Promise.all([first, second]);
    expect(await stories()).toHaveLength(1);
  });
  it('under the stories there are, six and then how many more', async () => {
    await put(mk('narrative', id(50), 'Dawn', { supertype: 'Book' }), mk('narrative', id(51), 'Dusk', { supertype: 'Book' }),
      ...Array.from({ length: 8 }, (_, i) => mk('event', id(20 + i), `Event ${i}`, { description: `Told ${i}` })));
    await open();
    const t = room();
    await settle();
    expect(t.querySelectorAll('[data-story-id]')).toHaveLength(2);
    const list = t.querySelector('[data-role="writing-stories"]')!, under = t.querySelector('.atlas-writing-told')!;
    expect(list.compareDocumentPosition(under) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const more = t.querySelector<HTMLButtonElement>('[data-role="writing-told-more"]')!;
    expect([told(t).length, more.textContent]).toEqual([6, '+2 more']);
    more.click();
    expect(told(t)).toHaveLength(8);
    expect(document.activeElement).toBe(t.querySelectorAll('[data-told]')[6]);
  });
  it('a tick that changes nothing of it leaves the press under the finger', async () => {
    await put(bell());
    await open();
    const t = room();
    await settle();
    const b = t.querySelector('[data-action="told-go-on"]');
    await refresh();
    expect(t.querySelector('[data-action="told-go-on"]')).toBe(b);
  });
  it('a story that could not be made says so, and the room stays as it was', async () => {
    await put(bell());
    await open();
    const t = room();
    await settle();
    const said = vi.spyOn(toastManager, 'problem').mockImplementation(() => {});
    vi.spyOn(store, 'createElement').mockRejectedValue(new Error('disk full'));
    const b = t.querySelector<HTMLButtonElement>('[data-action="told-go-on"]')!;
    b.click();
    expect(b.disabled).toBe(true);
    await settle();
    expect(said).toHaveBeenCalledTimes(1);
    expect([b.isConnected, b.disabled, window.location.hash, (await stories()).length]).toEqual([true, false, writingHash(W), 0]);
  });
  it('neither in a world one may only read, nor in the tour, the demo and Moppetopia', async () => {
    await put(bell());
    await open();
    expect(offer()!.querySelector('button')!.textContent).toBe('Go on with this');
    await open({ state: 'api-linked', api: { read_only: true } } as never);
    expect(offer()).toBeNull();
    const t = room();
    await settle();
    expect(t.querySelector('.atlas-writing-told')).toBeNull();
    expect(t.textContent).toContain('No books in this world.');
    await open({ demo: true });
    expect(offer()).toBeNull();
    const { DEMO_WORLD_ID } = await import('../../src/core/moppetopia');
    await open({}, { id: DEMO_WORLD_ID });
    expect(offer()).toBeNull();
    await open();
    localStorage.setItem('atlas_tour_v1', JSON.stringify({ active: true }));
    expect(offer()).toBeNull();
    await goOnWith(E, W);
    expect(await stories()).toHaveLength(0);
  });
  it('the Event\'s page has it until a story names the Event, and a text saved as its box is left goes along', async () => {
    await put(bell());
    await open();
    expect(offer()!.textContent).toBe('Go on with thisOpens as a story in Writing. The Event stays as it is.');
    void store.updateElement(E, { description: `${WORDS} Then again.` } as never);
    await goOnWith(E, W);
    expect((await stories())[0].story).toBe(`${WORDS} Then again.`);
    expect(offer()).toBeNull();
  });
  it('one kept here outside the key\'s view has no press', async () => {
    await put(bell());
    await open();
    vi.spyOn(attach, 'isKeptHere').mockReturnValue(true);
    expect(offer()).toBeNull();
  });
});
