/**
 * An element's page that has just begun, drawn and pressed (`src/middle/element-detail-short.ts`, 1.149.0):
 * what stands on it, the box that saves when it is left, the ticks, Show all fields, and what a redraw, a
 * second element and a refused write leave as it was.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldRegistryEntry } from '../../src/core/types';
import { mountElementDetail } from '../../src/middle/element-detail';
import { resetShortPagesForTests } from '../../src/middle/element-detail-short';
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

  it('five filled fields: the page of today, whole, with its own press', async () => {
    await store.updateElement(J, { description: 'a', supertype: 'b', physicality: 'c', mentality: 'd', background: 'e' } as Partial<Element>);
    await open();
    expect(fields().length).toBeGreaterThan(30);
    expect(q('[data-role="belong"]')).toBeNull();
    expect(showAll()).toBeNull();
    expect(q('[data-action="hide-empty-fields"]')!.textContent).toMatch(/^Hide the \d+ empty fields$/);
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

  it('a text another hand wrote meanwhile is not written over: said, and what was typed stays', async () => {
    await open();
    typeIn('Mine');
    await store.updateElement(J, { description: 'Theirs' } as Partial<Element>);
    box()!.blur();
    await settle();
    expect((await disk(J)).description).toBe('Theirs');
    expect(box()!.value).toBe('Mine');
    box()!.focus();
    box()!.blur();
    await settle();
    expect((await disk(J)).description).toBe('Mine');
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

  it('a Location already named is said before a second press; Cancel writes nothing, Change does', async () => {
    await put('location', P, 'Greyfall');
    await open();
    tick('here', Q).click();
    await settle();
    tick('here', P).click();
    await settle();
    const said = () => q('[data-role="strand-promise"] p')?.textContent;
    expect(said()).toBe('Joren Oske is in Hallow Quay now. Greyfall takes its place.');
    expect((await disk(J)).location).toBe(Q);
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
    expect([tick('here', Q).checked, tick('here', P).checked]).toEqual([false, true]);
  });

  it('a Location\'s page: who is here comes under the ticks, not over them', async () => {
    await open(Q);
    // The focus on a tick holds no redraw back: nothing is typed there.
    tick('here', J).focus();
    tick('here', J).click();
    await settle();
    expect((await disk(J)).location).toBe(Q);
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

  it('a world of Characters alone has no line, and a page of a kind without lines neither', async () => {
    await store.deleteElement(Q);
    await store.deleteElement(N);
    await open();
    expect(box()).not.toBeNull();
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
