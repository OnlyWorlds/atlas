/**
 * Who else was in it, on Home's card for a story or an Event (`src/middle/home-three-card.ts`, 1.155.0): where the
 * question stands and where it doesn't, the ticks through everything that draws the card again, what Create and
 * Use write.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldMeta, type WorldRegistryEntry } from '../../src/core/types';
import { buildStrandPanel, resetStrandTabForTests, settleStrandFocus } from '../../src/middle/home-strand';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-who-ui';
const W2 = 'w-who-other';
const M = '0192a000-0000-7000-8000-000000000d01';
const B = '0192a000-0000-7000-8000-000000000d02';
const I = '0192a000-0000-7000-8000-000000000d03';
const S = '0192a000-0000-7000-8000-000000000a01';
const id = (n: number) => `0192a000-0000-7000-8000-000000000e${String(n).padStart(2, '0')}`;

let store: MockFolderStore;
let host: HTMLElement;

/** Each one put is the last touched. */
async function put(type: string, eid: string, name: string | undefined, extra: Record<string, unknown> = {}): Promise<void> {
  await store.createElementVerbatim(type as never, { id: eid, type, ...(name === undefined ? {} : { name }), ...extra } as unknown as Element);
}
async function refresh(world = W): Promise<void> {
  patchSlice('active', { worldId: world, meta: await store.readWorldMeta() } as never);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
}
async function open(mark: unknown = { character: M, location: null }, entry: Partial<WorldRegistryEntry> = {}): Promise<void> {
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
const card = () => q<HTMLFormElement>('[data-role="strand-card"]')!;
const group = () => q('[data-role="strand-who"]');
/** Each row of the question, `x` for a tick. */
const asked = () => group() && [...group()!.querySelectorAll('input')].map(i => `${i.checked ? 'x' : '-'} ${i.closest('label')!.textContent}`);
const tick = (eid: string) => q<HTMLInputElement>(`[data-who="${eid}"]`)!.click();
const press = (key: string) => q<HTMLButtonElement>(`[data-strand-key="${key}"]`)!.click();
const typeName = (v: string): void => { const n = q<HTMLInputElement>('[data-field="name"]')!; n.value = v; n.dispatchEvent(new Event('input', { bubbles: true })); };
const submit = async () => { card().requestSubmit(); await settle(); };
const pick = (name: string): void => {
  press('card:opener:pick');
  [...host.querySelectorAll<HTMLElement>('[role="option"]')].find(o => o.textContent === name)!.click();
};
const all = async () => (await store.listElements()) as unknown as Array<Record<string, unknown>>;
const named = async (name: string) => (await all()).find(e => e.name === name)!;
const said = () => q('[data-role="strand-say"]')!.textContent;

beforeEach(async () => {
  store = new MockFolderStore();
  let minute = 0;
  store.setClock(() => new Date(Date.UTC(2026, 11, 30, 10, minute++)).toISOString());
  setActiveStore(store as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  await put('character', M, 'Marit Oske');
  await put('character', B, 'Bram Tolley');
});
afterEach(async () => {
  await settle();
  vi.restoreAllMocks();
  resetStrandTabForTests();
  setActiveStore(null);
  document.body.innerHTML = '';
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [] } as never);
});

describe('the question', () => {
  it('stands under what the strand\'s Character does in it, nobody ticked, the name as text', async () => {
    await put('character', I, '<b>Ilse</b> Marrow');
    await put('character', id(1), undefined);
    await put('location', id(2), 'Quay');
    await open({ character: M, location: id(2) });
    expect([...card().querySelectorAll('fieldset > legend')].map(l => l.textContent)).toEqual([
      'Is it more like...', 'What does Marit Oske do in it?', 'Who else was in it?', 'How does Quay belong? Tick all that fit.',
    ]);
    expect(asked()).toEqual(['- The unnamed character', '- <b>Ilse</b> Marrow', '- Bram Tolley']);
  });
  it('not on another card, not with no Character yet, not with nobody else, not in a larger world', async () => {
    await open({ narrative: null, character: null, location: null });
    press('start:opener');
    expect(card().getAttribute('data-card-slot')).toBe('opener');
    expect(group()).toBeNull();
    press('start:character');
    expect(group()).toBeNull();
    resetStrandTabForTests();
    await put('narrative', S, 'The long night');
    await open({ narrative: S, character: M, location: null });
    expect(card().getAttribute('data-card-slot')).toBe('location');
    expect(group()).toBeNull();
    await store.deleteElement(S);
    for (let i = 1; i <= 11; i++) await put('object', id(i), `Thing ${i}`);
    await open();
    expect(card().getAttribute('data-card-slot')).toBe('opener');
    expect(group()).toBeNull();
    for (let i = 1; i <= 11; i++) await store.deleteElement(id(i));
    await store.deleteElement(B);
    await open();
    expect(group()).toBeNull();
  });
  it('six, then the rest on a press, the focus on the first of them', async () => {
    for (let i = 1; i <= 7; i++) await put('character', id(i), `P${i}`);
    await open();
    expect(asked()).toHaveLength(6);
    expect(group()!.querySelector('[data-act="who-more"]')!.textContent).toBe('+2 more');
    press('card:opener:who-more');
    expect(asked()!.slice(6)).toEqual(['- P1', '- Bram Tolley']);
    expect(document.activeElement).toBe(q(`[data-who="${id(1)}"]`));
    expect(group()!.querySelector('[data-act="who-more"]')).toBeNull();
  });
});

describe('the ticks are kept', () => {
  beforeEach(async () => { await put('character', I, 'Ilse Marrow'); });

  it('by a redraw, a change of kind and another world and back', async () => {
    await open();
    tick(B);
    draw();
    expect(asked()).toEqual(['- Ilse Marrow', 'x Bram Tolley']);
    q<HTMLInputElement>('[data-kind-choice="event"]')!.click();
    expect(asked()).toEqual(['- Ilse Marrow', 'x Bram Tolley']);
    await refresh(W2);
    await refresh();
    draw();
    expect(asked()).toEqual(['- Ilse Marrow', 'x Bram Tolley']);
  });
  it('by a refusal', async () => {
    await open();
    tick(B);
    typeName('The long night');
    await store.writeWorldMeta({ x_strand: { character: M, location: null, x_more: 1 } } as unknown as Partial<WorldMeta>);
    await submit();
    expect(await named('The long night')).toBeUndefined();
    await refresh();
    draw();
    expect(asked()).toEqual(['- Ilse Marrow', 'x Bram Tolley']);
  });
  it('by a mark that moved after the make: the story comes back picked, with everybody in it', async () => {
    await open();
    const make = store.createElement.bind(store);
    store.createElement = async (type, data) => {
      const el = await make(type, data);
      await store.writeWorldMeta({ x_strand: { character: M, location: null, x_more: 1 } } as unknown as Partial<WorldMeta>);
      return el;
    };
    tick(B);
    typeName('The long night');
    await submit();
    await refresh();
    draw();
    expect(q('[data-role="strand-picked"]')!.textContent).toBe('The long night');
    expect(asked()).toEqual(['- Ilse Marrow', 'x Bram Tolley']);
    tick(I);
    await submit();
    expect((await named('The long night')).characters).toEqual([B, I]);
  });
  it('and somebody deleted meanwhile leaves the list and the write', async () => {
    await open();
    tick(B);
    tick(I);
    await store.deleteElement(B);
    typeName('The long night');
    await submit();
    expect((await named('The long night')).characters).toEqual([I]);
    await open();
    expect(asked()).toEqual(['- Ilse Marrow']);
  });
});

describe('what is written', () => {
  it('everybody ticked, in the one create, and the next card starts with nobody ticked', async () => {
    await open();
    tick(B);
    typeName('The long night');
    const patched = vi.spyOn(store, 'updateElementWith');
    await submit();
    expect(await named('The long night')).toMatchObject({ protagonist: M, characters: [B] });
    expect(patched).not.toHaveBeenCalled();
    await open();
    expect(asked()).toEqual(['- Bram Tolley']);
  });
  it('a picked story: its own people ticked, whoever it has a word for said, an untick takes one out; Cancel gives the card\'s own ticks back', async () => {
    await put('character', I, 'Ilse Marrow');
    await put('character', id(1), 'Joren');
    await put('narrative', S, 'The ferry', { characters: [B], narrator: id(1) });
    await open();
    tick(I);
    pick('The ferry');
    expect(asked()).toEqual(['- Ilse Marrow', 'x Bram Tolley']);
    expect(group()!.querySelector('p')!.textContent).toBe('Joren is the narrator.');
    tick(B);
    press('card:opener:unpick');
    expect(asked()).toEqual(['- Joren', 'x Ilse Marrow', '- Bram Tolley']);
    pick('The ferry');
    expect(asked()).toEqual(['- Ilse Marrow', 'x Bram Tolley']);
    tick(I);
    tick(B);
    await submit();
    expect(await named('The ferry')).toMatchObject({ protagonist: M, characters: [I], narrator: id(1) });
  });
  it('one that did not land is named, whoever it is', async () => {
    await put('narrative', S, 'The ferry');
    await open();
    pick('The ferry');
    tick(B);
    store.updateElementWith = async () => { throw new Error('locked'); };
    await submit();
    expect(said()).toBe('Not saved: Marit Oske takes the lead. Bram Tolley plays a part.');
  });
});

describe('the box', () => {
  const line = () => q('[data-role="strand-box-who"]');
  it('says who was in it once it is made, beside what the strand\'s Character does, each name the way to their page', async () => {
    await put('character', I, 'Ilse Marrow');
    await open();
    tick(B);
    tick(I);
    typeName('The long night');
    await submit();
    expect(q('[data-box="narrative"] [data-act="ties"] > span')!.textContent).toBe('Marit Oske takes the lead');
    expect(line()!.textContent).toBe('With Ilse Marrow and Bram Tolley');
    expect(line()!.querySelectorAll('a')[1].getAttribute('href')).toBe(`#/w/${W}/element/${B}`);
  });
  it('says as much of a story made elsewhere, and whoever it has a word for in that word', async () => {
    await put('character', I, '<i>Ilse</i>');
    await put('character', id(1), undefined);
    await put('narrative', S, 'The ferry', { characters: [B, id(1)], narrator: I });
    await open({ narrative: S, character: M, location: null });
    expect(line()!.textContent).toBe('With Bram Tolley and the unnamed character \u00b7 <i>Ilse</i> is the narrator');
    await store.updateElement(S, { characters: [] } as Partial<Element>);
    await open({ narrative: S, character: M, location: null });
    expect(line()!.textContent).toBe('<i>Ilse</i> is the narrator');
    await store.updateElement(S, { narrator: null } as unknown as Partial<Element>);
    await open({ narrative: S, character: M, location: null });
    expect(line()).toBeNull();
  });
  it('four names, then the rest on a press, the focus on the first of them', async () => {
    const six = [1, 2, 3, 4, 5, 6];
    for (const i of six) await put('character', id(i), `P${i}`);
    await put('event', S, 'The flood', { characters: six.map(id) });
    await open({ event: S, character: M, location: null });
    expect(line()!.textContent).toBe('With P1, P2, P3, P4 +2 more');
    press('who:more');
    expect(line()!.textContent).toBe('With P1, P2, P3, P4, P5 and P6');
    expect(document.activeElement!.textContent).toBe('P5');
  });
  it('is as it was in a larger world and in one nothing may be written to', async () => {
    await put('narrative', S, 'The ferry', { characters: [B] });
    const mark = { narrative: S, character: M, location: null };
    await open(mark, { api: { read_only: true }, state: 'api-linked' } as never);
    expect(q('[data-box="narrative"]')).not.toBeNull();
    expect(line()).toBeNull();
    for (let i = 1; i <= 10; i++) await put('object', id(i), `Thing ${i}`);
    await open(mark);
    expect(line()).toBeNull();
  });
});

describe('one written already, over the Name', () => {
  const have = () => q('[data-role="strand-have"]');
  const names = () => have() && [...have()!.querySelectorAll('button')].map(b => b.textContent);
  it('stands between the question and the Name with the caret left in it, and a press is the foot\'s pick, writing nothing', async () => {
    await put('narrative', S, '<b>The</b> ticket window', { characters: [B] });
    await open();
    expect(have()!.querySelector('p')!.textContent).toBe('Use one you have?');
    expect(names()).toEqual(['<b>The</b> ticket window']);
    expect(have()!.previousElementSibling!.className).toBe('atlas-home-strand-card-title');
    expect(have()!.nextElementSibling!.querySelector('[data-field="name"]')).not.toBeNull();
    expect(q('[data-strand-key="card:opener:pick"]')).not.toBeNull();
    const before = JSON.stringify([await all(), await store.readWorldMeta()]);
    have()!.querySelector('button')!.click();
    expect(q('[data-role="strand-picked"]')!.textContent).toBe('<b>The</b> ticket window');
    expect(asked()).toEqual(['x Bram Tolley']);
    expect(have()).toBeNull();
    expect(document.activeElement!.getAttribute('data-strand-key')).toBe('card:opener:use');
    expect(JSON.stringify([await all(), await store.readWorldMeta()])).toBe(before);
    await submit();
    expect((await store.readWorldMeta() as unknown as Record<string, unknown>).x_strand).toMatchObject({ narrative: S, character: M });
  });
  it('stays while a name is typed; pressed then, what was typed and ticked is there again after Cancel', async () => {
    await put('narrative', S, 'The ticket window');
    await open();
    tick(B);
    typeName('The long night');
    expect(names()).toEqual(['The ticket window']);
    have()!.querySelector('button')!.click();
    expect(q('[data-role="strand-picked"]')!.textContent).toBe('The ticket window');
    expect(asked()).toEqual(['- Bram Tolley']);
    press('card:opener:unpick');
    expect(q<HTMLInputElement>('[data-field="name"]')!.value).toBe('The long night');
    expect(asked()).toEqual(['x Bram Tolley']);
    expect(names()).toEqual(['The ticket window']);
  });
  it('is offered on a first card too, never on another card, and never the one the box holds', async () => {
    await put('narrative', S, 'The ticket window');
    await open({ narrative: null, character: null, location: null });
    press('start:opener');
    expect(names()).toEqual(['The ticket window']);
    expect(group()).toBeNull();
    press('start:location');
    expect(have()).toBeNull();
    resetStrandTabForTests();
    await put('event', id(1), 'The ferry');
    await open({ narrative: S, character: M, location: null });
    expect(have()).toBeNull();
    press('narrative:another');
    expect(names()).toEqual(['The ferry']);
  });
  it('three are a list\'s business: the foot has them alone', async () => {
    for (let i = 1; i <= 3; i++) await put('narrative', id(i), `Scene ${i}`);
    await open();
    expect(have()).toBeNull();
    expect(q('[data-strand-key="card:opener:pick"]')).not.toBeNull();
  });
});

it('a name written right to left stands apart in a tick, in the offer and in the box, so the words beside it keep their places', async () => {
  const apart = (n: string) => `\u2068${n}\u2069`;
  await put('character', I, 'משה (הזקן)');
  await put('narrative', S, 'לילה ארוך!');
  await open();
  expect(asked()).toEqual([`- ${apart('משה (הזקן)')}`, '- Bram Tolley']);
  expect(q('[data-role="strand-have"] button')!.textContent).toBe(apart('לילה ארוך!'));
  await store.updateElement(S, { characters: [I, B], narrator: null } as unknown as Partial<Element>);
  await open({ narrative: S, character: M, location: null });
  expect(q('[data-role="strand-box-who"]')!.textContent).toBe(`With ${apart('משה (הזקן)')} and Bram Tolley`);
});
