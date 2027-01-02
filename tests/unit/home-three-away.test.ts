/**
 * Home left and opened again under a strand of three (Atlas 1.144.0), on the real Home: a promise said before
 * leaving is kept from the Home open now, and a write still running when Home is left never leaves the panel
 * drawn after it held.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldMeta, type WorldRegistryEntry } from '../../src/core/types';
import { resetStrandTabForTests } from '../../src/middle/home-strand';
import { mountWorldHome } from '../../src/middle/world-home';
import * as attach from '../../src/sync/sync-attach';
import { toastManager } from '../../src/ui/toast-manager';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-away';
const S = '0192a000-0000-7000-8000-000000000a01';
const L = '0192a000-0000-7000-8000-000000000c01';
const O = '0192a000-0000-7000-8000-000000000c02';
const C = '0192a000-0000-7000-8000-000000000d01';

let store: MockFolderStore;
let target: HTMLElement;
let leave: () => void = () => {};

async function put(type: string, id: string, name: string, extra: Record<string, unknown> = {}): Promise<void> {
  await store.createElementVerbatim(type as never, { id, type, name, ...extra } as unknown as Element);
}
/** Home opened, as the shell mounts it. */
function openHome(): void {
  target.innerHTML = '';
  leave = mountWorldHome(target, toastManager);
}
function leaveHome(): void {
  leave();
  target.innerHTML = '<div class="another-room"></div>';
}
async function open(mark?: unknown, entry: Partial<WorldRegistryEntry> = {}): Promise<void> {
  if (mark !== undefined) await store.writeWorldMeta({ x_strand: mark } as unknown as Partial<WorldMeta>);
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry] });
  patchSlice('active', { worldId: W, meta: await store.readWorldMeta(), opened: true } as never);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
  openHome();
  target.querySelector<HTMLElement>('[data-tab="strand"]')?.click();
}
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise(r => setTimeout(r, 0)); };
const q = <T extends HTMLElement = HTMLElement>(sel: string): T => target.querySelector<T>(sel)!;
const held = () => [...target.querySelectorAll<HTMLButtonElement | HTMLInputElement>('[data-role="home-strand"] [data-act], [data-role="home-strand"] input')].filter(b => b.disabled).length;
const mark = async () => (await store.readWorldMeta() as unknown as Record<string, unknown>).x_strand;
const disk = async (id: string) => (await store.listElements()).find(e => e.id === id) as unknown as Record<string, unknown>;

beforeEach(() => {
  store = new MockFolderStore();
  setActiveStore(store as never);
  target = document.createElement('div');
  document.body.appendChild(target);
});
afterEach(() => {
  vi.restoreAllMocks();
  leave();
  leave = () => {};
  resetStrandTabForTests();
  setActiveStore(null);
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [] } as never);
  document.body.innerHTML = '';
});

describe('a promise said, Home left and opened again, then the second press', () => {
  it('on a card: written, and nothing stays held', async () => {
    await put('character', C, 'Mara', { location: O });
    await put('location', O, 'Old Quay');
    await put('location', L, 'Grey Harbour');
    await open({ character: C, location: null });
    q<HTMLButtonElement>('[data-strand-key="card:opener:skip"]').click();
    const name = q<HTMLInputElement>('[data-field="name"]');
    name.value = 'The Shoal';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    q<HTMLInputElement>('[data-tie="here"]').click();
    q<HTMLFormElement>('[data-role="strand-card"]').requestSubmit();
    expect(q('[data-role="strand-promise"]').textContent).toContain('Mara is in Old Quay now.');
    leaveHome();
    openHome();
    q<HTMLButtonElement>('[data-act="confirm"]').click();
    await settle();
    const made = (await store.listElements()).find(e => e.name === 'The Shoal')!;
    expect((await disk(C)).location).toBe(made.id);
    expect(q('[data-box="location"] .atlas-home-strand-name').textContent).toBe('The Shoal');
    expect(held()).toBe(0);
  });

  it('on a box\'s tick: a refusal is said on the Home open now, and nothing stays held', async () => {
    await put('character', C, 'Mara', { location: O });
    await put('location', O, 'Old Quay');
    await put('location', L, 'Grey Harbour');
    await open({ character: C, location: L });
    q<HTMLButtonElement>('[data-strand-key="ties:location"]').click();
    q<HTMLInputElement>('[data-role="strand-ties-list"] [data-tie="here"]').click();
    expect(q('[data-role="strand-promise"]').textContent).toContain('Mara is in Old Quay now.');
    leaveHome();
    openHome();
    // Another tab moves them meanwhile: the write is refused, and the person hears it.
    await store.updateElement(C, { location: S } as Partial<Element>);
    q<HTMLButtonElement>('[data-act="confirm"]').click();
    await settle();
    expect((await disk(C)).location).toBe(S);
    expect(q('[data-role="strand-say"]').textContent).toBe('How it began was changed meanwhile, so nothing was saved.');
    expect(held()).toBe(0);
  });

  it('on Put nothing first', async () => {
    await put('character', C, 'Mara');
    await open({ character: C, location: null });
    q<HTMLButtonElement>('[data-strand-key="character:clear"]').click();
    leaveHome();
    openHome();
    q<HTMLButtonElement>('[data-act="confirm"]').click();
    await settle();
    expect(await mark()).toBeUndefined();
    expect(held()).toBe(0);
  });
});

describe('a small world on OnlyWorlds', () => {
  it('is offered what it holds once a first round has finished, with Home open', async () => {
    const answered = vi.spyOn(attach, 'worldWasRead').mockReturnValue(false);
    await put('narrative', S, 'The salt winter');
    await put('character', C, 'Mara');
    await open();
    expect(q('[data-role="home-strand"]')).not.toBeNull();
    expect(q('[data-role="strand-first"]')).toBeNull();
    answered.mockReturnValue(true);
    patchSlice('sync', { ...getState().sync });
    expect(q('[data-role="strand-first"]').textContent).toContain('Your world already has The salt winter and Mara.');
  });

  it('with no round to wait for, Home opens on the strand, where the offer stands', async () => {
    await put('narrative', S, 'The salt winter');
    await put('character', C, 'Mara');
    await open();
    resetStrandTabForTests();
    leaveHome();
    openHome();
    expect(q('[data-tab="strand"]').getAttribute('aria-selected')).toBe('true');
    expect(q('[data-role="strand-first"]')).not.toBeNull();
  });
});

describe('Home left while a write runs', () => {
  it('Make them your first: the Home opened meanwhile is drawn again once it landed', async () => {
    await put('narrative', S, 'The salt winter');
    await put('character', C, 'Mara');
    await open();
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const write = store.writeWorldMetaWith.bind(store);
    store.writeWorldMetaWith = async m => { await gate; return write(m); };
    q<HTMLButtonElement>('[data-strand-key="first:make"]').click();
    leaveHome();
    openHome();
    expect(held()).toBeGreaterThan(0);
    release();
    await settle();
    expect(await mark()).toEqual({ narrative: S, character: C, location: null });
    expect(q('[data-role="strand-card"]').getAttribute('data-card-slot')).toBe('location');
    expect(held()).toBe(0);
  });

  it('a strand of five: a press on its card, Home left and opened again, and the panel is not left held', async () => {
    await put('narrative', S, 'The salt winter', { supertype: 'Book' });
    await open({ narrative: S, event: null, location: null });
    const name = q<HTMLInputElement>('[data-field="name"]');
    name.value = 'Mara';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const update = store.updateElementWith.bind(store);
    store.updateElementWith = async (id, m) => { await gate; return update(id, m); };
    q<HTMLFormElement>('[data-role="strand-card"]').requestSubmit();
    await settle();
    leaveHome();
    openHome();
    expect(held()).toBeGreaterThan(0);
    release();
    await settle();
    expect(q('[data-box="character"] .atlas-home-strand-name').textContent).toBe('Mara');
    expect(held()).toBe(0);
  });

  it('Write it in the writing room, refused meanwhile: said on the Home open now, and the panel is not left held', async () => {
    await put('narrative', S, 'The salt winter');
    await put('character', C, 'Mara');
    await open({ narrative: S, character: C, location: null }, { writing_initialized: true } as never);
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const update = store.updateElementWith.bind(store);
    store.updateElementWith = async (id, m) => { await gate; return update(id, m); };
    q<HTMLButtonElement>('[data-line-link="write"]').click();
    await store.updateElement(S, { supertype: 'Song' } as Partial<Element>);
    leaveHome();
    openHome();
    expect(held()).toBeGreaterThan(0);
    release();
    await settle();
    expect(q('[data-role="strand-say"]').textContent).toBe('The salt winter changed meanwhile. It was not put in the writing room.');
    expect(held()).toBe(0);
  });
});
