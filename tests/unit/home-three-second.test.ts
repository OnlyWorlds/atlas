/**
 * Another Character from Home (`src/middle/home-three-second.ts`, 1.151.0): where the press stands and where it
 * doesn't, the card beside the strand's own, what is typed through everything that redraws it, a press that writes
 * once, one that stops half-way, and the lines the box has afterwards.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldMeta, type WorldRegistryEntry } from '../../src/core/types';
import { tieRelation } from '../../src/core/tie-line';
import { buildStrandPanel, openStrandTab, resetStrandTabForTests, settleStrandFocus } from '../../src/middle/home-strand';
import { strandContext } from '../../src/middle/home-strand-model';
import { toastManager } from '../../src/ui/toast-manager';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-second-ui';
const W2 = 'w-second-other';
const O = '0192a000-0000-7000-8000-000000000d01';
const S = '0192a000-0000-7000-8000-000000000a01';
const L = '0192a000-0000-7000-8000-000000000c01';
const id = (n: number) => `0192a000-0000-7000-8000-000000000e${String(n).padStart(2, '0')}`;

let store: MockFolderStore;
let host: HTMLElement;

async function put(type: string, eid: string, name: string, extra: Record<string, unknown> = {}): Promise<void> {
  await store.createElementVerbatim(type as never, { id: eid, type, name, ...extra } as unknown as Element);
}
async function refresh(): Promise<void> {
  patchSlice('active', { worldId: W, meta: await store.readWorldMeta() } as never);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
}
async function open(mark: unknown = { character: O }, entry: Partial<WorldRegistryEntry> = {}): Promise<void> {
  await store.writeWorldMeta({ x_strand: mark } as unknown as Partial<WorldMeta>);
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry, { id: W2, name: 'W2', state: 'local-only' } as WorldRegistryEntry] });
  await refresh();
  draw();
}
function draw(): void {
  host.innerHTML = '';
  host.appendChild(buildStrandPanel(W, { alone: false, redraw: draw }));
  settleStrandFocus(host, null);
}
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 0)); };
const q = <T extends HTMLElement = HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);
const card = () => q<HTMLFormElement>('[data-mode="second"]');
const asked = () => q('[data-mode="make"]')?.getAttribute('data-card-slot') ?? null;
const begin = () => q<HTMLButtonElement>('[data-strand-key="second:begin"]');
const lines = () => [...host.querySelectorAll('.atlas-home-strand-people li')].map(l => l.textContent);
const note = () => card()!.querySelector('[data-role="strand-card-note"]')!.textContent;
const title = () => card()!.querySelector('.atlas-home-strand-card-title > span:last-child')!.textContent;
const put_ = (key: string, value: string): void => {
  const el = q<HTMLInputElement | HTMLTextAreaElement>(`[data-strand-key="second:${key}"]`)!;
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
const valueOf = (key: string) => q<HTMLInputElement>(`[data-strand-key="second:${key}"]`)?.value;
const press = (key: string) => q<HTMLButtonElement>(`[data-strand-key="${key}"]`)!.click();
const key = (k: string, on: HTMLElement): void => { on.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); };
const focused = () => document.activeElement?.getAttribute('data-strand-key');
const all = async () => (await store.listElements()) as unknown as Array<Record<string, unknown>>;
const of = async (type: string) => (await all()).filter(e => e.type === type);

beforeEach(async () => {
  store = new MockFolderStore();
  let minute = 0;
  store.setClock(() => new Date(Date.UTC(2026, 11, 30, 10, minute++)).toISOString());
  setActiveStore(store as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  await put('character', O, 'Odile Marsh');
});
afterEach(async () => {
  await settle();
  vi.restoreAllMocks();
  resetStrandTabForTests();
  setActiveStore(null);
  document.body.innerHTML = '';
  window.location.hash = '';
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [] } as never);
});

describe('where the press stands', () => {
  it('in the Character\'s box: beside the card asked for, with a skipped one, and with all three there', async () => {
    await open();
    expect(begin()!.closest('[data-box]')!.getAttribute('data-box')).toBe('character');
    expect(begin()!.lastChild!.textContent).toBe('Add another Character');
    expect(asked()).toBe('opener');
    press('card:opener:skip');
    expect(begin()).not.toBeNull();
    await put('narrative', S, 'The salt winter');
    await put('location', L, 'Hallow Quay');
    await open({ narrative: S, character: O, location: L });
    expect(q('[data-role="strand-whole"]')).not.toBeNull();
    expect(begin()).not.toBeNull();
  });
  it('for somebody who may add and doesn\'t keep the strand', async () => {
    await open(undefined, { state: 'api-linked', api: { member_role: 'contributor', membership: 'me' } } as never);
    expect(asked()).toBeNull();
    expect(begin()).not.toBeNull();
  });
  it('and in no larger world, no view-only one and no strand of five: their boxes hold nothing new', async () => {
    for (let i = 0; i < 12; i++) await put('object', id(i), `Thing ${i}`);
    await open();
    expect(q('[data-role="strand-people"]')).toBeNull();
    expect([...q('[data-box="character"]')!.children].filter(x => !x.hasAttribute('data-line-key')).pop()!.className).toBe('atlas-home-strand-box-name');
    await store.deleteElement(id(0));
    await open();
    expect(begin()).not.toBeNull();
    await open(undefined, { state: 'api-linked', api: { read_only: true } } as never);
    expect(q('[data-box="character"]')).not.toBeNull();
    expect(q('[data-role="strand-people"]')).toBeNull();
    await put('narrative', S, 'The salt winter', { protagonist: O });
    await put('event', L, 'The wreck');
    await open({ narrative: S, event: L });
    expect(strandContext(W)!.form).toBe('five');
    expect(q('[data-box="character"]')).not.toBeNull();
    expect(q('[data-role="strand-people"]')).toBeNull();
  });
});

describe('the card', () => {
  it('stands under the box, the focus in its Name, and the one asked for comes back as it was', async () => {
    await open();
    q<HTMLInputElement>('[data-strand-key="card:opener:name"]')!.value = 'The salt';
    q('[data-strand-key="card:opener:name"]')!.dispatchEvent(new Event('input', { bubbles: true }));
    press('second:begin');
    expect(card()!.previousElementSibling!.getAttribute('data-box')).toBe('character');
    expect(title()).toBe('Create another Character.');
    expect(card()!.querySelector('.atlas-tie-line')!.textContent).toBe('is Odile Marsh\'s');
    expect(focused()).toBe('second:name');
    // Nobody else to list and the press put away: the box is as it was without either.
    expect([asked(), begin(), q('[data-role="strand-people"]')]).toEqual([null, null, null]);
    press('second:cancel');
    expect([asked(), card()]).toEqual(['opener', null]);
    expect(focused()).toBe('second:begin');
    expect(q<HTMLInputElement>('[data-strand-key="card:opener:name"]')!.value).toBe('The salt');
  });
  it('keeps what was typed through Cancel, Escape, a redraw and another world', async () => {
    await put('character', id(1), 'Ares');
    await open();
    press('second:begin');
    put_('name', 'Bram');
    put_('word', 'debtor');
    put_('text', 'Keeps the lamp.\nNever sleeps.');
    const list = q<HTMLSelectElement>('[data-strand-key="second:who"]')!;
    expect([...list.options].map(o => o.textContent)).toEqual(['Odile Marsh', 'Ares']);
    list.value = id(1);
    list.dispatchEvent(new Event('change', { bubbles: true }));
    const typed = () => [valueOf('name'), valueOf('word'), valueOf('text'), valueOf('who')];
    const was = ['Bram', 'debtor', 'Keeps the lamp.\nNever sleeps.', id(1)];
    for (const shut of [() => press('second:cancel'), () => key('Escape', q('[data-strand-key="second:word"]')!)]) {
      shut();
      expect(card()).toBeNull();
      press('second:begin');
      expect(typed()).toEqual(was);
    }
    draw();
    expect(typed()).toEqual(was);
    patchSlice('active', { worldId: W2, meta: {} } as never);
    await refresh();
    draw();
    expect(typed()).toEqual(was);
    expect(await of('character')).toHaveLength(2);
  });
  it('is put away by another card asked for', async () => {
    await put('narrative', S, 'The salt winter');
    await open({ narrative: S, character: O });
    for (const other of ['narrative:another', 'character:edit']) {
      press('second:begin');
      press(other);
      expect(card(), other).toBeNull();
      draw();
    }
    resetStrandTabForTests();
    await open();
    press('second:begin');
    openStrandTab(W, 'location');
    draw();
    expect([card(), asked()]).toEqual([null, 'location']);
  });
  it('stays while it holds something in a world that grew past a small one', async () => {
    await open();
    press('second:begin');
    put_('name', 'Bram');
    for (let i = 0; i < 12; i++) await put('object', id(i), `Thing ${i}`);
    await refresh();
    draw();
    expect(valueOf('name')).toBe('Bram');
    card()!.requestSubmit();
    await settle();
    expect(card()).toBeNull();
    expect(q('[data-role="strand-say"]')!.textContent).toBe('Bram is in your world now.');
    expect(focused()).toBe('character:open');
  });
  it('says whose the word is now when the one chosen is gone', async () => {
    await put('character', id(1), 'Ares');
    await open();
    press('second:begin');
    put_('word', 'debtor');
    const list = q<HTMLSelectElement>('[data-strand-key="second:who"]')!;
    list.value = id(1);
    list.dispatchEvent(new Event('change', { bubbles: true }));
    await store.deleteElement(id(1));
    await refresh();
    draw();
    expect(note()).toBe('That Character is not in this world any more, so the line now names Odile Marsh.');
    expect(valueOf('word')).toBe('debtor');
  });
});

describe('Create', () => {
  it('writes both once, however often it is pressed; then the box says it, the focus on the new name', async () => {
    await open();
    const mark = (await store.readWorldMeta() as unknown as Record<string, unknown>).x_strand;
    press('second:begin');
    put_('name', ' Bram Tolley ');
    put_('word', 'late husband\'s brother');
    const word = q('[data-strand-key="second:word"]')!;
    key('Enter', word);
    key('Enter', word);
    word.blur();
    card()!.requestSubmit();
    expect(q<HTMLInputElement>('[data-strand-key="second:name"]')!.readOnly).toBe(true);
    await settle();
    expect((await of('character')).map(e => e.name)).toEqual(['Odile Marsh', 'Bram Tolley']);
    expect(await of('relation')).toHaveLength(1);
    expect((await store.readWorldMeta() as unknown as Record<string, unknown>).x_strand).toEqual(mark);
    expect([card(), asked()]).toEqual([null, 'opener']);
    expect(lines()).toEqual(['Bram Tolley is Odile Marsh\'s late husband\'s brother']);
    const bram = (await of('character'))[1].id;
    expect(focused()).toBe(`second:open:${bram}`);
    press(`second:open:${bram}`);
    expect(window.location.hash).toContain(String(bram));
    draw();
    press('second:begin');
    expect([valueOf('name'), valueOf('word')]).toEqual(['', '']);
  });
  it('asks for a name, and goes without a word', async () => {
    await open();
    press('second:begin');
    card()!.requestSubmit();
    expect(note()).toBe('Type a name first');
    put_('name', 'Bram');
    expect(note()).toBe('');
    card()!.requestSubmit();
    await settle();
    expect(lines()).toEqual(['Bram']);
    expect(await of('relation')).toEqual([]);
  });
  it('makes nobody where the word can\'t be said, and says why with all of it kept', async () => {
    for (const [i, n] of [[1, 'Ines'], [2, 'Per']] as const) {
      await put('character', id(i), n);
      await put('relation', id(i + 10), '', tieRelation({ id: id(i), type: 'character', name: n } as unknown as Element, { id: O, type: 'character', name: 'Odile Marsh' } as unknown as Element, 'mother') as Record<string, unknown>);
    }
    await open();
    press('second:begin');
    put_('name', 'Bram');
    put_('word', 'father');
    card()!.requestSubmit();
    await settle();
    expect(note()).toBe('Nothing was created: Odile Marsh has two parents already.');
    expect([valueOf('name'), valueOf('word'), focused()]).toEqual(['Bram', 'father', 'second:word']);
    expect(await of('character')).toHaveLength(3);
  });
});

describe('the Character made and the word not', () => {
  async function half(): Promise<string> {
    const real = store.createElement.bind(store);
    let once = true;
    vi.spyOn(store, 'createElement').mockImplementation(async (type, fields) => {
      if (type === 'relation' && once) { once = false; throw new Error('disk on fire'); }
      return real(type, fields);
    });
    await open();
    press('second:begin');
    put_('name', 'Bram');
    put_('word', 'debtor');
    card()!.requestSubmit();
    await settle();
    return String((await of('character'))[1].id);
  }
  it('the card holds the word alone, and its press makes no twin', async () => {
    const bram = await half();
    expect(title()).toBe('Bram is in your world. Who they are to Odile Marsh is not saved yet.');
    expect([valueOf('name'), valueOf('word'), focused()]).toEqual([undefined, 'debtor', 'second:word']);
    card()!.requestSubmit();
    await settle();
    expect((await of('character')).map(e => e.id)).toEqual([O, bram]);
    expect(lines()).toEqual(['Bram is Odile Marsh\'s debtor']);
  });
  it('closed, the Character stays and the next one is a new one', async () => {
    await half();
    press('second:cancel');
    expect(lines()).toEqual(['Bram']);
    press('second:begin');
    expect([title(), valueOf('name'), valueOf('word')]).toEqual(['Create another Character.', '', '']);
  });
  it('gone meanwhile, the card gives the name back', async () => {
    const bram = await half();
    await store.deleteElement(bram);
    card()!.requestSubmit();
    await settle();
    expect([note(), valueOf('name'), valueOf('word')]).toEqual(['Bram is not in this world any more. Create makes a new one.', 'Bram', 'debtor']);
    expect(await of('character')).toHaveLength(1);
  });
});

it('with Home left meanwhile, what did not land is said where the person is, and waits on the card', async () => {
  const toast = vi.spyOn(toastManager, 'show');
  const real = store.createElement.bind(store);
  let go = (): void => {};
  vi.spyOn(store, 'createElement').mockImplementation(async (type, fields) => {
    if (type === 'relation') { await new Promise<void>(r => { go = r; }); throw new Error('disk on fire'); }
    return real(type, fields);
  });
  await open();
  press('second:begin');
  put_('name', 'Bram');
  put_('word', 'debtor');
  const panel = host;
  card()!.requestSubmit();
  await settle();
  panel.remove();
  go();
  await settle();
  expect(toast.mock.calls.map(c => c[0])).toContain('Bram is in the world. Not saved: Bram is Odile Marsh\'s debtor.');
  document.body.appendChild(panel);
  draw();
  expect(valueOf('word')).toBe('debtor');
});

/** The strand's Character is `who` from now on, as another tab or a pull has it. */
async function boxHolds(who: string | null): Promise<void> {
  await store.writeWorldMeta({ x_strand: who && { character: who } } as unknown as Partial<WorldMeta>);
  await refresh();
  draw();
}
const whose = () => q<HTMLSelectElement>('[data-strand-key="second:who"]')?.selectedOptions[0]?.textContent ?? card()!.querySelector('.atlas-tie-who strong')?.textContent;

describe('a word stays with the person it was typed for', () => {
  it('when the box takes another Character, open or closed; and one not typed yet goes with the box', async () => {
    await put('character', id(1), 'Cass');
    await open();
    press('second:begin');
    put_('name', 'Bram');
    await boxHolds(id(1));
    expect(whose()).toBe('Cass');
    await boxHolds(O);
    put_('word', 'debtor');
    press('second:cancel');
    await boxHolds(id(1));
    press('second:begin');
    expect([whose(), valueOf('word'), note()]).toEqual(['Odile Marsh', 'debtor', '']);
    card()!.requestSubmit();
    await settle();
    expect((await of('relation')).map(r => r.name)).toEqual(['Bram, debtor of Odile Marsh']);
  });
  it('and with the word rubbed out again nobody is left behind: the line begins at the box\'s own', async () => {
    await put('character', id(1), 'Cass');
    await open();
    press('second:begin');
    put_('name', 'Bram');
    put_('word', 'd');
    put_('word', '');
    press('second:cancel');
    await boxHolds(id(1));
    press('second:begin');
    expect([whose(), valueOf('name')]).toEqual(['Cass', 'Bram']);
  });
  it('in a world too large to list anybody', async () => {
    await put('character', id(1), 'Cass');
    await open();
    press('second:begin');
    put_('word', 'debtor');
    for (let i = 2; i < 14; i++) await put('object', id(i), `Thing ${i}`);
    await boxHolds(id(1));
    expect([whose(), valueOf('word')]).toEqual(['Odile Marsh', 'debtor']);
  });
  it('when only the word is left to save, and even when the one made is the box\'s Character now', async () => {
    const real = store.createElement.bind(store);
    let fail = true;
    vi.spyOn(store, 'createElement').mockImplementation(async (type, fields) => { if (type === 'relation' && fail) throw new Error('disk'); return real(type, fields); });
    await put('character', id(1), 'Cass');
    await open();
    press('second:begin');
    put_('name', 'Bram');
    put_('word', 'debtor');
    card()!.requestSubmit();
    await settle();
    const bram = (await of('character')).find(e => e.name === 'Bram')!.id as string;
    for (const who of [id(1), bram]) {
      await boxHolds(who);
      expect([title(), whose()]).toEqual(['Bram is in your world. Who they are to Odile Marsh is not saved yet.', 'Odile Marsh']);
    }
    fail = false;
    card()!.requestSubmit();
    await settle();
    expect((await of('relation')).map(r => r.name)).toEqual(['Bram, debtor of Odile Marsh']);
  });
});

it('while it is written, the one being made is not offered as their own other', async () => {
  const real = store.createElement.bind(store);
  let go = (): void => {};
  vi.spyOn(store, 'createElement').mockImplementation(async (type, fields) => { if (type === 'relation') await new Promise<void>(r => { go = r; }); return real(type, fields); });
  await put('character', id(1), 'Cass');
  await open();
  press('second:begin');
  put_('name', 'Bram');
  put_('word', 'debtor');
  card()!.requestSubmit();
  await settle();
  draw();
  expect(lines()).toContain('Bram');
  expect([...q<HTMLSelectElement>('[data-strand-key="second:who"]')!.options].map(o => o.textContent)).toEqual(['Odile Marsh', 'Cass']);
  go();
  await settle();
  expect(lines()[0]).toBe('Bram is Odile Marsh\'s debtor');
});

it('Enter still held doesn\'t press what the focus has just come to', async () => {
  await open();
  press('second:begin');
  put_('name', 'Bram');
  const held = (on: HTMLElement) => { const e = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }); on.dispatchEvent(e); return e.defaultPrevented; };
  expect(held(q('[data-strand-key="second:name"]')!)).toBe(true);
  card()!.requestSubmit();
  await settle();
  expect(focused()).toContain('second:open:');
  expect(held(document.activeElement as HTMLElement)).toBe(true);
  // In a world past twelve it comes to the box's own name.
  expect(held(q('[data-strand-key="character:open"]')!)).toBe(true);
  press('second:begin');
  press('second:cancel');
  expect(focused()).toBe('second:begin');
  expect(held(document.activeElement as HTMLElement)).toBe(true);
});

describe('the card is put away with its strand, what is typed kept', () => {
  it('by Put nothing first, and by one cleared elsewhere', async () => {
    await put('character', id(1), 'Cass');
    await open();
    press('second:begin');
    put_('name', 'Bram');
    put_('word', 'debtor');
    press('character:clear');
    expect(card()).toBeNull();
    press('character:confirm');
    await settle();
    await boxHolds(id(1));
    expect(card()).toBeNull();
    press('second:begin');
    expect([valueOf('name'), valueOf('word'), whose()]).toEqual(['Bram', 'debtor', 'Odile Marsh']);
    await boxHolds(null);
    await boxHolds(id(1));
    expect(card()).toBeNull();
  });
});

it('with the box\'s Character deleted under it, it says that what was typed is kept, and the focus stays on Home', async () => {
  const toast = vi.spyOn(toastManager, 'show');
  await open();
  press('second:begin');
  put_('name', 'Bram');
  put_('word', 'debtor');
  await store.deleteElement(O);
  card()!.requestSubmit();
  await settle();
  expect(toast.mock.calls.map(c => c[0])).toEqual(['Bram was not created: the other Character is not in this world any more. What you typed is kept.']);
  expect(host.contains(document.activeElement)).toBe(true);
  expect(focused()).toBe('start:character');
  await put('character', id(1), 'Cass');
  await boxHolds(id(1));
  if (!card()) press('second:begin');
  expect([valueOf('name'), valueOf('word')]).toEqual(['Bram', 'debtor']);
});

describe('the others in the box', () => {
  it('a tie\'s words open the page of what is between the two, each its own', async () => {
    const me = { id: O, type: 'character', name: 'Odile Marsh' } as unknown as Element;
    const bram = { id: id(1), type: 'character', name: 'Bram' } as unknown as Element;
    await put('character', id(1), 'Bram');
    await put('character', id(2), 'Cass');
    await put('relation', id(11), '', tieRelation(bram, me, 'oldest friend') as Record<string, unknown>);
    await put('relation', id(12), '', tieRelation(me, bram, 'debtor') as Record<string, unknown>);
    await open();
    const links = () => [...host.querySelectorAll<HTMLAnchorElement>('.atlas-home-strand-people a')];
    expect(links().map(a => [a.textContent, a.title])).toEqual([['is Odile Marsh\'s oldest friend', 'Open what is between them'], ['Odile Marsh is Bram\'s debtor', 'Open what is between them']]);
    for (const [i, rel] of [[0, id(11)], [1, id(12)]] as const) {
      links()[i].click();
      await settle();
      expect(window.location.hash).toBe(`#/w/${W}/element/${rel}`);
    }
  });

  it('four, the last touched first, then the rest on a press', async () => {
    for (let i = 1; i <= 6; i++) await put('character', id(i), `Person ${i}`);
    await open();
    expect(lines()).toEqual(['Person 6', 'Person 5', 'Person 4', 'Person 3']);
    expect(q('[data-strand-key="second:more"]')!.textContent).toBe('+2 more');
    press('second:more');
    expect(lines()).toHaveLength(6);
    expect(q('[data-strand-key="second:more"]')).toBeNull();
    expect(focused()).toBe(`second:open:${id(2)}`);
  });
  it('a name is text, and a line has the whole of it in its title', async () => {
    const name = `<img src=x onerror=alert(1)> ${'of the long house '.repeat(20)}`.trim();
    await put('character', id(1), name);
    await open();
    expect(q('.atlas-home-strand-people img')).toBeNull();
    expect(q('.atlas-home-strand-people li')!.title).toBe(name);
    expect(getState().data.elements).toHaveLength(2);
  });
});

describe('whether they were in the strand\'s story too', () => {
  const inIt = () => q('[data-role="strand-in-it"]');
  const box = () => q<HTMLInputElement>('[data-strand-key="second:in-it"]');
  const cast = async () => (await all()).find(e => e.id === S)!.characters;
  const night = async (type = 'narrative') => { await put(type, S, 'The night the hives were moved'); await open({ [type]: S, character: O, location: null }); press('second:begin'); };

  for (const type of ['narrative', 'event']) it(`one tick under the word, not ticked; Create joins them to ${type === 'event' ? 'the Event' : 'the story'}, and its box says so`, async () => {
    await night(type);
    expect(inIt()!.querySelector('legend')!.textContent).toBe('Were they in it too?');
    put_('name', 'Piet');
    expect(inIt()!.querySelector('legend')!.textContent).toBe('Was Piet in it too?');
    expect([inIt()!.querySelector('label')!.textContent, box()!.checked]).toEqual(['in The night the hives were moved', false]);
    expect(inIt()!.previousElementSibling!.previousElementSibling!.className).toBe('atlas-tie-line');
    box()!.click();
    draw();
    expect(box()!.checked).toBe(true);
    put_('word', 'debtor');
    card()!.requestSubmit();
    await settle();
    expect(await cast()).toEqual([(await of('character'))[1].id]);
    expect(q('[data-role="strand-box-who"]')!.textContent).toBe('With Piet');
    expect(lines()).toEqual(['Piet is Odile Marsh\'s debtor']);
    // The next one starts with nobody's tick.
    press('second:begin');
    expect(box()!.checked).toBe(false);
  });
  it('left alone it writes nothing in the story; not asked where the strand has none', async () => {
    await night();
    put_('name', 'Piet');
    card()!.requestSubmit();
    await settle();
    expect(await cast()).toBeUndefined();
    await open();
    press('second:begin');
    expect(inIt()).toBeNull();
  });
  it('a tick is for the one it was made on: another story in the strand has none', async () => {
    await night();
    box()!.click();
    await put('narrative', id(1), 'Another night');
    await open({ narrative: id(1), character: O, location: null });
    expect([inIt()!.querySelector('label')!.textContent, box()!.checked]).toEqual(['in Another night', false]);
  });
  it('one the story did not take: the card holds that alone, and its press makes no twin', async () => {
    await night();
    put_('name', 'Piet');
    put_('word', 'debtor');
    box()!.click();
    const update = store.updateElementWith.bind(store);
    vi.spyOn(store, 'updateElementWith').mockRejectedValueOnce(new Error('disk on fire')).mockImplementation(update);
    card()!.requestSubmit();
    await settle();
    expect(title()).toBe('Piet is in your world. That they were in The night the hives were moved is not saved yet.');
    expect([valueOf('name'), valueOf('word'), box()!.checked, focused()]).toEqual([undefined, undefined, true, 'second:in-it']);
    card()!.requestSubmit();
    await settle();
    expect(card()).toBeNull();
    expect(await cast()).toEqual([(await of('character'))[1].id]);
    expect([(await of('character')).length, (await of('relation')).length]).toEqual([2, 1]);
  });
  it('its box says it though they are the thirteenth', async () => {
    for (let i = 1; i <= 10; i++) await put('object', id(i), `Thing ${i}`);
    await night();
    put_('name', 'Piet');
    box()!.click();
    card()!.requestSubmit();
    await settle();
    expect(q('[data-role="strand-box-who"]')!.textContent).toBe('With Piet');
  });
});

describe('what is written about the others (1.172.0)', () => {
  const says = () => [...host.querySelectorAll('.atlas-home-strand-people li')].map(l => l.querySelector('.atlas-home-strand-says')?.textContent ?? null);
  it('stands under their line, as it reads; nothing where nothing is written', async () => {
    await put('character', id(1), 'Bram', { description: 'He **mends** [nets](ow://object/x).\n\nNobody asks him why.' });
    await put('character', id(2), 'Ilse');
    await put('character', id(3), 'Piet', { description: '<b>Tall</b>' });
    await open();
    expect(lines().map((l, i) => l!.replace(says()[i] ?? '', ''))).toEqual(['Piet', 'Ilse', 'Bram']);
    expect(says()[2]).toBe('He mends nets. Nobody asks him why.');
    expect(says()[1]).toBeNull();
    expect(host.querySelector('.atlas-home-strand-says b')).toBeNull();
  });
  it('a press on it opens their page, and it is no second link', async () => {
    await put('character', id(1), 'Bram', { description: 'He mends nets.' });
    await open();
    const s = q('.atlas-home-strand-says')!;
    expect([s.tagName, s.hasAttribute('role'), s.hasAttribute('tabindex')]).toEqual(['SPAN', false, false]);
    s.click();
    expect(window.location.hash).toContain(`/element/${id(1)}`);
  });
});

describe('the lower two (1.177.0)', () => {
  const cells = () => [...host.querySelectorAll<HTMLElement>('.atlas-home-strand-cell')].map(c => `${c.dataset.slot}${c.classList.contains('is-alone') ? '*' : ''}`);
  const shut = (slot: string) => q<HTMLButtonElement>(`[data-strand-key="card:${slot}:skip"]`)!.click();
  it('a card with nothing beside it takes the whole width; what was skipped stands under it, and two skipped side by side', async () => {
    await open();
    expect(cells()).toEqual(['character', 'opener*', 'location*']);
    shut('opener');
    expect(cells()).toEqual(['character', 'location*', 'opener*']);
    shut('location');
    expect(cells()).toEqual(['character', 'opener', 'location']);
  });
  it('a box and the card beside it stand side by side', async () => {
    await put('narrative', S, 'The ferry');
    await open({ character: O, narrative: S });
    expect(cells().join(' ')).not.toContain('*');
  });
});
