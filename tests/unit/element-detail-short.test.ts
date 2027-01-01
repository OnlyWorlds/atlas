/**
 * An element's page that has just begun, drawn and pressed (`src/middle/element-detail-short.ts`, 1.149.0):
 * what stands on it, the box that saves when it is left, the ticks, Show all fields, and what a redraw, a
 * second element and a refused write leave as it was.
 */
import { openWholeOnce } from '../../src/core/short-page';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { mountElementDetail } from '../../src/middle/element-detail';
import { resetShortPagesForTests } from '../../src/middle/element-detail-short';
import { flushBeforeLeavingWorld } from '../../src/core/leave-flush';
import { toastManager } from '../../src/ui/toast-manager';
import { watchPresses } from '../../src/ui/press';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-short';
const J = '0192a000-0000-7000-8000-000000000a01';
const M = '0192a000-0000-7000-8000-000000000a02';
const Q = '0192a000-0000-7000-8000-000000000b01';
const P = '0192a000-0000-7000-8000-000000000b02';
const N = '0192a000-0000-7000-8000-000000000c01';

let store: MockFolderStore;
let host: HTMLElement;
let unmount: () => void = () => {};

const settle = async () => { for (let i = 0; i < 15; i++) await new Promise(r => setTimeout(r, 0)); };
const q = <T extends HTMLElement = HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);
const box = () => q<HTMLTextAreaElement>('.atlas-short-text');
const ways = () => [...host.querySelectorAll<HTMLInputElement>('[data-role="belong"] [data-tie]')].map(i => `${i.checked ? 'x' : '-'} ${i.closest('label')!.textContent}`);
const tick = (tie: string, to: string) => q<HTMLInputElement>(`[data-tie="${tie}"][data-tie-to="${to}"]`)!;
const fields = () => [...host.querySelectorAll<HTMLElement>('.atlas-detail-section [data-field]')].map(f => f.dataset.field);
const disk = async (id: string) => (await store.listElements()).find(e => e.id === id) as unknown as Record<string, unknown>;
const act = (name: string) => q<HTMLButtonElement>(`[data-act="${name}"]`)!;
const press = (action: string) => q<HTMLButtonElement>(`[data-action="${action}"]`)!;
const theirs = () => q('[data-role="short-theirs"]')?.textContent ?? '';
const lost = () => q('[data-role="short-lost"]');
const savedWord = () => q('[data-role="short-saved"]')?.textContent ?? null;
const later = (ms: number) => new Promise(done => setTimeout(done, ms));
const seen = (state: 'hidden' | 'visible'): void => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};
/** The disk slow to write, for what is pressed while a save is under way. */
const slow = (ms: number): void => {
  const real = store.updateElementWith.bind(store);
  vi.spyOn(store, 'updateElementWith').mockImplementation(async (id, m) => { await later(ms); return real(id, m); });
};
const escape = (): void => { box()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); };
const other = async (patch: Record<string, unknown>, id = J): Promise<void> => { await store.updateElement(id, patch as Partial<Element>); };
const showAll = () => q<HTMLButtonElement>('[data-action="show-all-fields"]');

async function put(type: string, id: string, name: string, extra: Record<string, unknown> = {}): Promise<void> {
  await store.createElementVerbatim(type as never, { id, type, name, ...extra } as unknown as Element);
}
const refresh = async (): Promise<void> => patchSlice('data', { elements: await store.listElements(), loading: false } as never);
async function open(id = J, settings: Record<string, unknown> = {}, entry: Partial<WorldRegistryEntry> = {}): Promise<void> {
  patchSlice('registry', { ...defaultRegistry(), editor_settings: settings, worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  await refresh();
  window.location.hash = `#/w/${W}/element/${id}`;
  unmount = mountElementDetail(host);
}
async function go(id: string): Promise<void> {
  window.location.hash = `#/w/${W}/element/${id}`;
  await settle();
}
const typeIn = (text: string): void => {
  box()!.focus();
  box()!.value = text;
  box()!.dispatchEvent(new Event('input', { bubbles: true }));
};

beforeEach(async () => {
  store = new MockFolderStore();
  // Each write a minute after the one before it, so touched last is never a tie.
  let minute = 0;
  store.setClock(() => new Date(Date.UTC(2026, 11, 29, 10, minute++)).toISOString());
  setActiveStore(store as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  await put('character', M, 'Marit Oske', { description: 'Mends nets.' });
  await put('location', Q, 'Hallow Quay');
  await put('event', N, 'The night Joren left');
  await put('character', J, 'Joren Oske');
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
});

describe('what a short page holds', () => {
  it('Description as an open box, the lines under it, Show all fields at the foot; no number, no focus taken, nothing ticked', async () => {
    await open();
    expect(fields()).toEqual(['description']);
    expect(box()!.value).toBe('');
    expect(document.activeElement).toBe(document.body);
    expect(q('[data-role="belong"] legend')!.textContent).toBe('How does Joren Oske belong? Tick all that fit.');
    expect(ways()).toEqual(['- was involved in The night Joren left', '- is in Hallow Quay now']);
    expect(showAll()!.textContent).toBe('Show all fields');
    expect(q('[data-action="show-empty-fields"], [data-action="hide-empty-fields"]')).toBeNull();
    const order = [box()!, tick('here', Q), showAll()!];
    for (let i = 1; i < order.length; i++) expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a written Description is a row like any other, with the other fields that hold something', async () => {
    await store.updateElement(J, { description: 'Left.', physicality: 'Wiry' } as Partial<Element>);
    await open();
    expect(box()).toBeNull();
    expect(fields()).toEqual(['description', 'physicality']);
    expect(ways()).toHaveLength(2);
  });

  it('five filled fields: a whole page, its empty fields away until they are asked for, and no setting written', async () => {
    await store.updateElement(J, { description: 'a', supertype: 'b', physicality: 'c', mentality: 'd', background: 'e' } as Partial<Element>);
    await open();
    expect(fields()).toHaveLength(5);
    expect(q('[data-role="belong"]')).toBeNull();
    expect(showAll()).toBeNull();
    expect(q('.atlas-empty-fields-toggle')!.textContent).toMatch(/^\d+ empty fields hidden · Show them$/);
    q('[data-action="show-empty-fields"]')!.click();
    expect(fields().length).toBeGreaterThan(30);
    expect(q('[data-action="hide-empty-fields"]')!.textContent).toMatch(/^Hide the \d+ empty fields$/);
    // It is left as it was: the same page opens with them, another without.
    await go(M);
    await go(J);
    expect(fields().length).toBeGreaterThan(30);
    q('[data-action="hide-empty-fields"]')!.click();
    expect(fields()).toHaveLength(5);
    expect(getState().registry.editor_settings?.hide_empty_fields).toBeUndefined();
  });

  it('the second of a double press, and a key held down, never write the setting for every page', async () => {
    await store.updateElement(J, { description: 'a', supertype: 'b', physicality: 'c', mentality: 'd', background: 'e' } as Partial<Element>);
    await open();
    q('[data-action="show-empty-fields"]')!.click();
    for (const act of ['show-empty-everywhere', 'hide-empty-fields']) q(`[data-action="${act}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));
    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    q('[data-action="show-empty-everywhere"]')!.dispatchEvent(held);
    expect([held.defaultPrevented, getState().registry.editor_settings?.hide_empty_fields, fields().length > 30]).toEqual([true, undefined, true]);
  });

  it('a full Event with no date keeps its date in sight, and an empty Description stays', async () => {
    await store.updateElement(N, { description: null, start_date: null, supertype: 'b', subtype: 'c', history: 'd', challenges: 'e', consequences: 'f' } as unknown as Partial<Element>);
    await open(N);
    expect(showAll()).toBeNull();
    expect(fields()).toEqual(expect.arrayContaining(['description', 'start_date', 'history']));
    expect(fields().length).toBeLessThan(10);
  });

  it('on a full page what an import noted for itself waits with the empty fields; what somebody wrote stands', async () => {
    await store.updateElement(J, { description: 'a', supertype: 'b', physicality: 'c', mentality: 'd', background: 'e', x_kanka_id: 9902, x_kanka_age: '34' } as unknown as Partial<Element>);
    await open();
    const rows = () => [...host.querySelectorAll<HTMLElement>('[data-section="Custom fields"] [data-field]')].map(x => x.dataset.field);
    expect(rows()).toEqual(['x_kanka_age']);
    q('[data-action="show-empty-fields"]')!.click();
    expect(rows().sort()).toEqual(['x_kanka_age', 'x_kanka_id']);
  });

  it('an attribute somebody named as a converter names its notes is theirs, and a choice made keeps every row it had', async () => {
    await store.updateElement(J, { description: 'a', supertype: 'b', physicality: 'c', mentality: 'd', background: 'e', x_kanka_id: 9902, x_kanka_source: 'The old mill', x_kanka_image: 'Ada', x_kanka_parent: 'Nobody knows' } as unknown as Partial<Element>);
    await open();
    const rows = () => [...host.querySelectorAll<HTMLElement>('[data-section="Custom fields"] [data-field]')].map(x => x.dataset.field).sort();
    expect(rows()).toEqual(['x_kanka_image', 'x_kanka_parent', 'x_kanka_source']);
    unmount();
    await open(J, { hide_empty_fields: true });
    expect(rows()).toContain('x_kanka_id');
  });

  it('sent there for an empty date, one sees every field, in that opening alone', async () => {
    openWholeOnce(J);
    await open();
    expect([showAll(), fields().length > 30]).toEqual([null, true]);
    await go(M);
    await go(J);
    expect(showAll()).not.toBeNull();
  });

  it('every page names the world at its top left, the way home', async () => {
    await open();
    const way = q<HTMLAnchorElement>('[data-role="way-home"]')!;
    expect([way.parentElement!.firstElementChild === way, way.getAttribute('href'), way.getAttribute('aria-label')!.startsWith('Back to Home, ')]).toEqual([true, `#/w/${W}`, true]);
  });

  it('the count is the same number before the press and after it', async () => {
    await store.updateElement(N, { description: null, start_date: null, supertype: 'b', subtype: 'c', history: 'd', challenges: 'e', consequences: 'f' } as unknown as Partial<Element>);
    await open(N);
    const count = () => q('.atlas-empty-fields-toggle')!.textContent!.match(/\d+/)![0];
    const before = count();
    q('[data-action="show-empty-fields"]')!.click();
    expect(count()).toBe(before);
  });

  it('"Show them on every page" is the setting, and then the line is the setting\'s own', async () => {
    await store.updateElement(J, { description: 'a', supertype: 'b', physicality: 'c', mentality: 'd', background: 'e' } as Partial<Element>);
    await open();
    expect(q('[data-action="show-empty-everywhere"]')).toBeNull();
    q('[data-action="show-empty-fields"]')!.click();
    q('[data-action="show-empty-everywhere"]')!.click();
    expect(getState().registry.editor_settings?.hide_empty_fields).toBe(false);
    await go(M);
    expect(fields().length).toBeGreaterThan(30);
    expect(q('[data-action="show-empty-everywhere"]')).toBeNull();
  });

  it('a choice made, either way, is kept: true hides as before, false shows everything', async () => {
    await open(J, { hide_empty_fields: true });
    expect(q('[data-action="show-empty-fields"]')!.textContent).toBe('Show them');
    expect(box()).toBeNull();
    expect(q('[data-role="belong"]')).toBeNull();
    unmount();
    await open(J, { hide_empty_fields: false });
    expect(fields().length).toBeGreaterThan(30);
    expect(q('[data-action="hide-empty-fields"]')).not.toBeNull();
    expect(q('[data-role="belong"]')).toBeNull();
  });

  it('an empty section of one\'s own fields waits behind Show all fields; one that holds anything stands, whoever wrote it', async () => {
    const own = () => q('[data-section="Custom fields"]');
    await open();
    expect(own()).toBeNull();
    showAll()!.click();
    expect(own()).not.toBeNull();
    for (const extra of [{ x_mood: 'low' }, { x_sheet: { hp: 3 } }, { x_identity_key: 'k1' }]) {
      resetShortPagesForTests();
      await go(M);
      await other({ x_mood: null, x_sheet: null, x_identity_key: null, ...extra });
      await refresh();
      await go(J);
      expect(showAll(), JSON.stringify(extra)).not.toBeNull();
      expect(own(), JSON.stringify(extra)).not.toBeNull();
    }
  });

  it('a world name with markup in it is text', async () => {
    await store.updateElement(Q, { name: '<img src=x onerror=1>' } as Partial<Element>);
    await open();
    expect(ways()[0] + ways()[1]).toContain('<img src=x onerror=1>');
    expect(host.querySelector('[data-role="belong"] img')).toBeNull();
  });
});

describe('the box', () => {
  it('saves once when it is left, one field, and stands as it is', async () => {
    await open();
    const write = vi.spyOn(store, 'updateElementWith');
    typeIn('Her brother.');
    expect((await disk(J)).description).toBeUndefined();
    box()!.blur();
    await settle();
    expect((await disk(J)).description).toBe('Her brother.');
    expect(write).toHaveBeenCalledTimes(1);
    expect(box()!.value).toBe('Her brother.');
    box()!.focus();
    box()!.blur();
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('keeps what is typed through a redraw, with the focus', async () => {
    await open();
    typeIn('Her bro');
    const el = box();
    await store.updateElement(M, { name: 'Marit' } as Partial<Element>);
    await refresh();
    await settle();
    expect(box()).toBe(el);
    expect(document.activeElement).toBe(el);
    expect(el!.value).toBe('Her bro');
  });

  it('left with the focus still in it, by another element or by the room, the text is saved', async () => {
    await open();
    typeIn('Her brother.');
    await go(M);
    expect((await disk(J)).description).toBe('Her brother.');
    await go(Q);
    typeIn('A quay.');
    unmount();
    await settle();
    expect((await disk(Q)).description).toBe('A quay.');
  });

  it('Escape gives back what the world holds, and writes nothing', async () => {
    await open();
    typeIn('One');
    box()!.blur();
    await settle();
    typeIn('One and two');
    box()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(box()!.value).toBe('One');
    box()!.blur();
    await settle();
    expect((await disk(J)).description).toBe('One');
  });

  it('a text another hand wrote meanwhile is never written over by itself: their text stands under the box, with two presses', async () => {
    const toast = vi.spyOn(toastManager, 'show');
    await open();
    typeIn('Mine');
    await other({ description: '<b>Theirs</b>' });
    // One switch of the tab sends both; then another, the box left, the world left, and more typed.
    box()!.blur();
    seen('hidden');
    await settle();
    seen('visible');
    seen('hidden');
    box()!.focus();
    typeIn('Mine, and more');
    box()!.blur();
    await flushBeforeLeavingWorld();
    await settle();
    expect((await disk(J)).description).toBe('<b>Theirs</b>');
    expect(box()!.value).toBe('Mine, and more');
    expect(q('[data-role="short-theirs"]')!.getAttribute('role')).toBe('status');
    expect(theirs()).toBe('Somebody changed this meanwhile:<b>Theirs</b>Keep theirsSave mine');
    expect(q('[data-role="short-theirs"] b')).toBeNull();
    expect(toast).not.toHaveBeenCalled();
    expect(savedWord()).toBe('');
  });

  it('Save mine writes against the text it showed: a newer one comes up in its turn', async () => {
    await open();
    typeIn('Mine');
    await other({ description: 'Theirs' });
    box()!.blur();
    await settle();
    await other({ description: 'Theirs, again' });
    press('short-save-mine').click();
    await settle();
    expect((await disk(J)).description).toBe('Theirs, again');
    expect(theirs()).toContain('Theirs, again');
    press('short-save-mine').click();
    await settle();
    expect((await disk(J)).description).toBe('Mine');
    expect([theirs(), savedWord()]).toEqual(['', 'Saved in its folder']);
  });

  it('a save refused once its page is left is said, with the way back to both texts', async () => {
    const told = vi.spyOn(toastManager, 'show').mockImplementation(() => undefined as never);
    await open();
    box()!.focus();
    box()!.value = 'Mine';
    box()!.dispatchEvent(new Event('input', { bubbles: true }));
    await other({ description: 'Theirs' });
    slow(20);
    box()!.blur();
    unmount();
    await open(M);
    await later(60);
    await settle();
    expect((await disk(J)).description).toBe('Theirs');
    expect(told.mock.calls.map(c => c[0])).toEqual(['Somebody changed the Description of Joren Oske meanwhile, so yours is not saved yet.']);
    unmount();
    await open(J);
    expect([box()!.value, theirs()]).toEqual(['Mine', 'Somebody changed this meanwhile:TheirsKeep theirsSave mine']);
  });
  it('Keep theirs, or Escape, shows their text and writes nothing; a text they emptied is said as that', async () => {
    await open();
    typeIn('Mine');
    await other({ description: 'Theirs' });
    box()!.blur();
    await settle();
    press('short-keep-theirs').click();
    expect([box()!.value, theirs(), document.activeElement === box()]).toEqual(['Theirs', '', true]);
    typeIn('Mine again');
    await other({ description: null });
    box()!.blur();
    await settle();
    expect(theirs()).toBe('Somebody emptied this meanwhile.Keep theirsSave mine');
    escape();
    box()!.blur();
    seen('hidden');
    await settle();
    expect([box()!.value, theirs()]).toEqual(['', '']);
    expect((await disk(J)).description).toBeNull();
  });

  for (const how of ['every field shown', 'empty fields hidden', 'five fields filled', 'Base folded']) {
    it(`a draft that waits is always shown, on a whole page too: ${how}`, async () => {
      if (how === 'Base folded') {
        await open(J, { hide_empty_fields: false });
        q('[data-section="Base"] .atlas-detail-section-header')!.click();
        unmount();
      }
      await open();
      typeIn('Mine');
      await other({ description: 'Theirs', ...(how === 'five fields filled' ? { supertype: 'a', subtype: 'b', physicality: 'c', mentality: 'd' } : {}) });
      await go(M);
      if (how === 'empty fields hidden') { await other({ description: null }); await refresh(); }
      if (how !== 'five fields filled') patchSlice('registry', { ...getState().registry, editor_settings: { hide_empty_fields: how === 'empty fields hidden' } });
      await go(J);
      expect(showAll()).toBeNull();
      expect(box()!.value).toBe('Mine');
      expect(host.querySelectorAll('[data-field="description"]')).toHaveLength(1);
      expect(theirs()).toContain('Theirs');
      press('short-keep-theirs').click();
      await settle();
      if (how === 'Base folded') q('[data-section="Base"] .atlas-detail-section-header')!.click();
    });
  }

  it('the very same text written by both is saved, and nothing is asked', async () => {
    await open();
    typeIn('Same');
    await other({ description: 'Same' });
    box()!.blur();
    await settle();
    expect([theirs(), savedWord()]).toEqual(['', 'Saved in its folder']);
  });

  it('leaving the world, or a reload, writes what is typed, and waits for a save under way', async () => {
    await open();
    typeIn('Typed');
    await flushBeforeLeavingWorld();
    expect((await disk(J)).description).toBe('Typed');
    slow(60);
    typeIn('Typed on');
    box()!.blur();
    unmount();
    await flushBeforeLeavingWorld();
    expect((await disk(J)).description).toBe('Typed on');
  });

  it('put away with the tab, the text is written with the focus still in the box', async () => {
    await open();
    typeIn('Typed');
    seen('hidden');
    await settle();
    expect((await disk(J)).description).toBe('Typed');
    expect(document.activeElement).toBe(box());
  });

  it('Escape while a save is under way, then more typed: the later text is kept and written', async () => {
    await open();
    slow(40);
    typeIn('A');
    box()!.blur();
    await later(5);
    box()!.focus();
    escape();
    typeIn('B, typed after');
    await later(120);
    expect(box()!.value).toBe('B, typed after');
    box()!.blur();
    await later(120);
    expect((await disk(J)).description).toBe('B, typed after');
    expect(theirs()).toBe('');
  });

  it('Escape alone while a save is under way: the box says what stands in the world then', async () => {
    await open();
    slow(40);
    typeIn('A');
    box()!.blur();
    await later(5);
    box()!.focus();
    escape();
    await later(120);
    expect([box()!.value, (await disk(J)).description]).toEqual(['A', 'A']);
  });

  it('a text that can\'t be saved any more is said where it was typed, and can be copied: view-only, gone, no longer theirs', async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { copied.push(t); } }, configurable: true });
    const now = (entry: Record<string, unknown>) => patchSlice('registry', { ...getState().registry, worlds: [{ id: W, name: 'W', state: 'api-linked', ...entry } as never] });
    await open();
    typeIn('Typed <i>long</i>');
    now({ api: { read_only: true } });
    box()!.blur();
    await settle();
    expect(lost()!.textContent).toBe("What you typed for Joren Oske can't be saved: this world is view-only now.Typed <i>long</i>Copy the text");
    expect(lost()!.querySelector('i')).toBeNull();
    press('short-copy').click();
    await settle();
    expect(copied).toEqual(['Typed <i>long</i>']);
    expect(press('short-copy').textContent).toBe('Copied');
    await other({ created_by: 'other' });
    await refresh();
    now({ api: { member_role: 'contributor', membership: 'me' } });
    await settle();
    expect(lost()!.textContent).toContain('you may not change it any more.');
    now({ api: { member_role: 'owner' } });
    await settle();
    expect(box()!.value).toBe('Typed <i>long</i>');
    await store.deleteElement(J);
    await refresh();
    await settle();
    expect(host.textContent).toContain('This element is not in this world.');
    expect(lost()!.textContent).toContain('it is not in this world any more.');
    expect((await store.listElements()).some(e => e.id === J)).toBe(false);
  });

  it('the same is said beside the page the person has gone on to', async () => {
    const toast = vi.spyOn(toastManager, 'show').mockImplementation(() => undefined as never);
    await open();
    typeIn('Typed');
    await store.deleteElement(J);
    await refresh();
    await go(M);
    seen('hidden');
    await settle();
    expect(toast.mock.calls.map(c => c[0])).toEqual(["What you typed for Joren Oske can't be saved: it is not in this world any more."]);
    expect(toast.mock.calls[0][3]!.actions!.map(a => a.label)).toEqual(['Copy the text']);
  });

  it('says Saved once a save landed, by the label and not in the box\'s name, until more is typed', async () => {
    await open();
    expect(savedWord()).toBe('');
    typeIn('Her brother.');
    expect(savedWord()).toBe('');
    box()!.blur();
    await settle();
    expect(savedWord()).toBe('Saved in its folder');
    expect([...box()!.labels].map(l => l.textContent)).toEqual(['Description']);
    tick('here', Q).click();
    await settle();
    expect(savedWord()).toBe('Saved in its folder');
    typeIn('Her brother. He');
    expect(savedWord()).toBe('');
    // Typed back to what the world holds: saved, as it was.
    box()!.value = 'Her brother.';
    box()!.dispatchEvent(new Event('input', { bubbles: true }));
    expect(savedWord()).toBe('');
    box()!.blur();
    await settle();
    expect(savedWord()).toBe('Saved in its folder');
  });

  it('the press that leaves the box lands, on the name, a field or a tick, though the save redraws the page', async () => {
    watchPresses();
    await other({ supertype: 'Exile' });
    await open();
    for (const sel of ['[data-role="element-name"]', '[data-field="supertype"]', `[data-tie-to="${Q}"]`]) {
      typeIn(`Typed for ${sel}`);
      const at = q(sel)!;
      at.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      box()!.blur();
      await settle();
      // A tick reads the world at the press: a registry written meanwhile doesn't take it either.
      if (sel.includes('data-tie')) { patchSlice('registry', { ...getState().registry }); await settle(); }
      expect(at.isConnected, sel).toBe(true);
      at.dispatchEvent(new Event('pointerup', { bubbles: true }));
      await later(350);
      expect(at.isConnected, sel).toBe(false);
    }
    // Another hand's change to the element is no save of the box: the page is drawn again at once.
    const name = q('[data-role="element-name"]')!;
    name.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await other({ name: 'Joren' });
    await refresh();
    await settle();
    expect(name.isConnected).toBe(false);
    host.dispatchEvent(new Event('pointerup', { bubbles: true }));
    await later(350);
  });

  it('a write that fails keeps what was typed, on this page and after another', async () => {
    await open();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const write = vi.spyOn(store, 'updateElementWith').mockRejectedValueOnce(new Error('disk full'));
    typeIn('Her brother.');
    await go(M);
    await go(J);
    expect(box()!.value).toBe('Her brother.');
    write.mockRestore();
    box()!.focus();
    box()!.blur();
    await settle();
    expect((await disk(J)).description).toBe('Her brother.');
  });
});

describe('the ticks', () => {
  it('each writes its one field at once, stays ticked where it stood, and brings no row; an untick takes it away', async () => {
    await open();
    tick('here', Q).focus();
    tick('here', Q).click();
    await settle();
    tick('involved', N).click();
    await settle();
    expect((await disk(J)).location).toBe(Q);
    expect((await disk(N)).characters).toEqual([J]);
    expect(ways()).toEqual(['x was involved in The night Joren left', 'x is in Hallow Quay now']);
    expect(fields()).toEqual(['description']);
    expect(document.activeElement).toBe(tick('here', Q));
    tick('here', Q).click();
    await settle();
    expect((await disk(J)).location ?? null).toBeNull();
    // Opened again, what is true is among the fields and no longer asked.
    await go(M);
    await go(J);
    expect(ways()).toEqual(['- is in Hallow Quay now']);
  });

  it('two pressed one after the other, the second before the first landed, both land', async () => {
    await open(N);
    tick('involved', J).click();
    tick('involved', M).click();
    await settle();
    expect((await disk(N)).characters).toEqual([J, M]);
  });

  it('several Locations are one choice: where they are now, by name, the last one pressed, or somewhere else', async () => {
    await put('location', P, 'Greyfall');
    await open();
    const where = q('[data-role="belong-where"]')!;
    expect([...where.querySelectorAll('legend, label')].map(e => e.textContent)).toEqual(['Where is Joren Oske now?', 'Greyfall', 'Hallow Quay', 'Somewhere else']);
    expect([...where.querySelectorAll('input')].map(i => i.type)).toEqual(['radio', 'radio', 'radio']);
    expect([...where.querySelectorAll('input')].some(i => i.checked)).toBe(false);
    expect(host.querySelector('.atlas-belong')!.textContent).not.toContain('is in');
    tick('here', Q).click();
    await settle();
    expect((await disk(J)).location).toBe(Q);
    tick('here', P).focus();
    tick('here', P).click();
    await settle();
    expect(q('[data-role="strand-promise"]')).toBeNull(); // choosing another is no correction
    expect((await disk(J)).location).toBe(P);
    expect([tick('here', Q).checked, tick('here', P).checked]).toEqual([false, true]);
    expect(document.activeElement).toBe(tick('here', P));
    const elsewhere = q<HTMLInputElement>('[data-strand-key="belong:elsewhere"]')!;
    elsewhere.click();
    await settle();
    expect((await disk(J)).location ?? null).toBeNull();
    expect(q<HTMLInputElement>('[data-strand-key="belong:elsewhere"]')!.checked).toBe(true);
  });

  it('somewhere else, pressed while a Location is still being written, is where it ends; and a Location after that holds', async () => {
    await put('location', P, 'Greyfall');
    await open();
    const elsewhere = () => q<HTMLInputElement>('[data-strand-key="belong:elsewhere"]')!;
    tick('here', Q).click();
    tick('here', P).click();
    elsewhere().click();
    expect(elsewhere().checked).toBe(true);
    await settle();
    expect((await disk(J)).location ?? null).toBeNull();
    expect([elsewhere().checked, tick('here', P).checked]).toEqual([true, false]);
    tick('here', Q).click();
    elsewhere().click();
    tick('here', P).click();
    await settle();
    expect((await disk(J)).location).toBe(P);
    expect([elsewhere().checked, tick('here', P).checked]).toEqual([false, true]);
    // There, back and there again, as the arrow keys go.
    elsewhere().click();
    tick('here', Q).click();
    elsewhere().click();
    await settle();
    expect((await disk(J)).location ?? null).toBeNull();
    expect(elsewhere().checked).toBe(true);
  });

  it('two Locations pressed quickly: the second one holds', async () => {
    await put('location', P, 'Greyfall');
    await open();
    tick('here', Q).click();
    tick('here', P).click();
    await settle();
    expect((await disk(J)).location).toBe(P);
    expect([tick('here', Q).checked, tick('here', P).checked]).toEqual([false, true]);
  });

  it('a Location somebody else gave them meanwhile, not among the choice, is said before a second press; Cancel writes nothing, Change does', async () => {
    await put('location', P, 'Greyfall');
    await open();
    const far = '0192a000-0000-7000-8000-0000000000fa';
    await put('location', far, 'The far isle');
    await other({ location: far });
    await refresh();
    await settle();
    tick('here', P).click();
    await settle();
    const said = () => q('[data-role="strand-promise"] p')?.textContent;
    expect(said()).toBe('Joren Oske is in The far isle now. Greyfall takes its place.');
    expect((await disk(J)).location).toBe(far);
    expect(document.activeElement).toBe(act('confirm'));
    act('cancel').click();
    await settle();
    expect(said()).toBeUndefined();
    expect(tick('here', P).checked).toBe(false);
    expect(document.activeElement).toBe(tick('here', P));
    tick('here', P).click();
    await settle();
    act('confirm').click();
    await settle();
    expect((await disk(J)).location).toBe(P);
  });

  it('a Location\'s page: a tick for somebody takes them into the row at its top, with a Creature\'s Located here under the ticks', async () => {
    await put('creature', P, 'Gull', { location: Q });
    await open(Q);
    // The focus on a tick holds no redraw back: nothing is typed there.
    tick('here', J).focus();
    tick('here', J).click();
    await settle();
    expect((await disk(J)).location).toBe(Q);
    expect(q('.atlas-who-row')!.textContent).toContain('Joren Oske');
    expect(tick('here', J).checked).toBe(true);
    const here = [...host.querySelectorAll('.atlas-detail-section, .atlas-detail-refs')].find(s => s.textContent!.includes('Located here'))!;
    expect(tick('here', J).compareDocumentPosition(here) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('one that did not land is said, and stands as the world has it', async () => {
    await open();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(store, 'updateElementWith').mockRejectedValueOnce(new Error('disk full'));
    tick('involved', N).click();
    await settle();
    expect(q('[data-role="belong"] [role="status"]')!.textContent).toBe('Not saved: Joren Oske was involved in The night Joren left.');
    expect(tick('involved', N).checked).toBe(false);
  });

  it('a role taken away while the page stands: nothing is written on what they may not change, and the line says so', async () => {
    const role = (member_role: string) => ({ state: 'api-linked', api: { member_role, membership: 'me' } }) as never;
    await other({ created_by: 'me' });
    await other({ created_by: 'other' }, N);
    await open(J, {}, role('co_builder'));
    patchSlice('registry', { ...getState().registry, worlds: [{ id: W, name: 'W', ...(role('contributor') as object) } as never] });
    await settle();
    tick('involved', N).click();
    await settle();
    expect((await disk(N)).characters).toBeUndefined();
    expect(q('[data-role="belong"] [role="status"]')!.textContent).toBe('Not saved: you may not change The night Joren left any more.');
    expect(tick('involved', N).checked).toBe(false);
  });

  it('refused because the world had moved on: the list is read again and shows where they are, and the next press holds', async () => {
    await put('location', P, 'Greyfall');
    await open();
    await other({ location: P });
    tick('here', Q).click();
    await settle();
    expect(q('[data-role="belong"] [role="status"]')!.textContent).toBe('Not saved: Joren Oske is in Hallow Quay now.');
    expect(tick('here', P).checked).toBe(true);
    tick('here', Q).click(); // now that it's seen where they are
    await settle();
    expect((await disk(J)).location).toBe(Q);
  });

  it('the focused line gone with its element: the focus is on the next line, and on the box after the last', async () => {
    await open();
    tick('involved', N).focus();
    await store.deleteElement(N);
    await refresh();
    await settle();
    expect(document.activeElement).toBe(tick('here', Q));
    await store.deleteElement(Q);
    await refresh();
    await settle();
    expect(ways()).toEqual([]);
    expect(document.activeElement).toBe(box());
  });

  it('a Character already at a Location is asked nothing about one, and with no line left there is no question', async () => {
    await put('location', P, 'Greyfall');
    await store.deleteElement(N);
    await other({ location: Q });
    await open();
    expect(ways()).toEqual([]);
    expect(q('[data-role="belong"] legend')!.textContent).toBe('How does Joren Oske belong?');
    await go(P);
    expect(ways()).toEqual(['- Marit Oske is here now']);
  });

  it('a world of Characters alone has nothing to tick, only a word to give; alone in the world, not that either', async () => {
    await store.deleteElement(Q);
    await store.deleteElement(N);
    await open();
    expect(box()).not.toBeNull();
    expect(ways()).toEqual([]);
    expect(q('[data-role="belong"] [data-role="tie"]')).not.toBeNull();
    await store.deleteElement(M);
    await refresh();
    unmount();
    await go(Q);
    await open();
    expect(q('[data-role="belong"]')).toBeNull();
    expect(showAll()).not.toBeNull();
  });
});

describe('Show all fields', () => {
  it('opens the rest under itself, writes no setting, and puts the page\'s own press where it stood', async () => {
    await open();
    typeIn('Her brother.');
    box()!.blur();
    await settle();
    tick('here', Q).click();
    await settle();
    showAll()!.focus();
    showAll()!.click();
    expect(getState().registry.editor_settings?.hide_empty_fields).toBeUndefined();
    const hide = q<HTMLButtonElement>('[data-action="hide-empty-fields"]')!;
    expect(hide.textContent).toBe('Hide empty fields');
    expect(document.activeElement).toBe(hide);
    expect(box()!.value).toBe('Her brother.');
    expect(ways()).toEqual(['- was involved in The night Joren left', 'x is in Hallow Quay now']);
    expect(fields()[0]).toBe('description');
    expect(fields()).toContain('location');
    expect(new Set(fields()).size).toBe(fields().length);
    for (const f of ['supertype', 'location']) expect(hide.compareDocumentPosition(q(`[data-field="${f}"]`)!) & Node.DOCUMENT_POSITION_FOLLOWING, f).toBeTruthy();
    // The second press of a double press lands on it, and is not meant.
    hide.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(getState().registry.editor_settings?.hide_empty_fields).toBeUndefined();
    // A field filled now stays where it is.
    await store.updateElement(J, { supertype: 'Exile' } as Partial<Element>);
    await refresh();
    expect(hide.isConnected || q('[data-action="hide-empty-fields"]')!.compareDocumentPosition(q('[data-field="supertype"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Opened again in this session it is today's page.
    await go(M);
    await go(J);
    expect(showAll()).toBeNull();
    expect(q('[data-role="belong"]')).toBeNull();
    expect(fields().length).toBeGreaterThan(30);
  });

  it('is for this one element: another opens short', async () => {
    await open();
    showAll()!.click();
    await go(Q);
    expect(showAll()).not.toBeNull();
  });
});
