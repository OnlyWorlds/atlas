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
const settle = async () => { for (let i = 0; i < 16; i++) await new Promise(r => setTimeout(r, 0)); };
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
  sessionStorage.clear();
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
      'What does Marit Oske do in it?', 'Who else was in it?', 'How does Quay belong? Tick all that fit.',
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

  it('by a redraw, a text written and another world and back', async () => {
    await open();
    tick(B);
    draw();
    expect(asked()).toEqual(['- Ilse Marrow', 'x Bram Tolley']);
    const text = q<HTMLTextAreaElement>('[data-field="text"]')!;
    text.value = 'The bell rang twice.';
    text.dispatchEvent(new Event('input', { bubbles: true }));
    draw();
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

describe('one written already, over the text', () => {
  const have = () => q('[data-role="strand-have"]');
  const names = () => have() && [...have()!.querySelectorAll('button')].map(b => b.textContent);
  it('stands between the question and the text with the caret left in it, and a press is the foot\'s pick, writing nothing', async () => {
    await put('narrative', S, '<b>The</b> ticket window', { characters: [B] });
    await open();
    expect(have()!.querySelector('p')!.textContent).toBe('Use one you have?');
    expect(names()).toEqual(['<b>The</b> ticket window']);
    expect(have()!.previousElementSibling!.className).toBe('atlas-home-strand-card-title');
    expect(have()!.nextElementSibling!.querySelector('[data-field="text"]')).not.toBeNull();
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

describe('a tick, and what changes around it', () => {
  const things = async (n: number, from = 1) => { for (let i = from; i < from + n; i++) await put('object', id(i), `Thing ${i}`); };
  const lines = () => [...card().querySelectorAll<HTMLInputElement>('[data-ties="do"] input')].map(i => `${i.checked ? 'x' : '-'} ${i.closest('label')!.querySelector('.atlas-home-strand-way-words')!.textContent}`);
  const tie = (key: string) => q<HTMLInputElement>(`[data-role="strand-card"] [data-tie="${key}"]`)!.click();
  const redrawn = async () => { await refresh(); draw(); };

  it('a world grown past twelve goes on asking, and the box of the story made there says who was in it', async () => {
    await things(10);
    await open();
    tick(B);
    typeName('The long night');
    await things(5, 11);
    await redrawn();
    expect(asked()).toEqual(['x Bram Tolley']);
    await submit();
    expect((await named('The long night')).characters).toEqual([B]);
    expect(q('[data-role="strand-box-who"]')!.textContent).toBe('With Bram Tolley');
  });
  it('at exactly twelve the story is the thirteenth, and its box says it; one whose card never asked does not', async () => {
    await things(10);
    await open();
    tick(B);
    typeName('The long night');
    await submit();
    expect(q('[data-role="strand-box-who"]')!.textContent).toBe('With Bram Tolley');
    resetStrandTabForTests();
    await redrawn();
    expect(q('[data-role="strand-box-who"]')).toBeNull();
  });
  it('a larger world whose card was put away asks nothing on the next one', async () => {
    await things(10);
    await open();
    tick(B);
    await things(5, 11);
    await redrawn();
    q('[data-field="name"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(group()).toBeNull();
  });
  it('ticked and unticked, a colleague who puts them in since has it their way; and the other way round', async () => {
    await put('character', I, 'Ilse Marrow');
    await put('narrative', S, 'The ferry', { characters: [B] });
    await open();
    pick('The ferry');
    tick(I); tick(I); tick(B); tick(B);
    await store.updateElement(S, { characters: [I] } as Partial<Element>);
    await redrawn();
    expect(asked()).toEqual(['x Ilse Marrow', '- Bram Tolley']);
    await submit();
    expect((await named('The ferry')).characters).toEqual([I]);
  });
  it('a lead who gives up their place is asked about, and stays in it unless that is taken away', async () => {
    await put('narrative', S, 'The ferry', { protagonist: B });
    await open();
    pick('The ferry');
    expect(group()!.querySelector('p')!.textContent).toBe('Bram Tolley takes the lead.');
    tie('lead');
    expect(asked()).toEqual(['x Bram Tolley was in it.']);
    expect(document.activeElement!.getAttribute('data-strand-key')).toBe('card:opener:tie-lead');
    tie('lead');
    expect(asked()).toEqual([]);
    tie('lead');
    await submit();
    press('opener:confirm');
    await settle();
    expect(await named('The ferry')).toMatchObject({ protagonist: M, characters: [M, B] });
    expect(q('[data-role="strand-box-who"]')!.textContent).toBe('With Bram Tolley');
  });
  it('another strand\'s Character: whoever was ticked keeps the tick, and nobody has another\'s', async () => {
    await put('character', I, 'Ilse Marrow');
    await open();
    tie('lead');
    tie('part');
    tick(B);
    expect(lines()).toEqual(['- Marit Oske takes the lead.', 'x Marit Oske plays a part.']);
    await open({ character: B, location: null });
    expect(lines()).toEqual(['- Bram Tolley takes the lead.', 'x Bram Tolley plays a part.']);
    expect(asked()).toEqual(['- Ilse Marrow', 'x Marit Oske']);
    typeName('The long night');
    await submit();
    const night = await named('The long night');
    expect(night.protagonist).toBeUndefined();
    expect([...night.characters as string[]].sort()).toEqual([M, B].sort());
  });
  it('an Enter still held presses nothing the focus has just come to', async () => {
    await put('narrative', S, 'The ferry');
    await open();
    const held = (on: globalThis.Element): boolean => !on.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }));
    expect(held(q(`[data-who="${B}"]`)!)).toBe(true);
    q<HTMLButtonElement>('[data-role="strand-have"] button')!.click();
    expect(document.activeElement!.getAttribute('data-strand-key')).toBe('card:opener:use');
    expect(held(document.activeElement!)).toBe(true);
    press('card:opener:unpick');
    expect(held(q('[data-field="text"]')!)).toBe(false);
    await store.updateElement(S, { characters: [B] } as Partial<Element>);
    await open({ narrative: S, character: M, location: null });
    expect(held(q('[data-role="strand-box-who"] a')!)).toBe(true);
  });
  it('one unticked past the sixth stays in sight; every one again only on this visit to the world', async () => {
    for (let i = 1; i <= 6; i++) await put('character', id(i), `P${i}`);
    await put('narrative', S, 'The ferry', { characters: [B] });
    await open();
    pick('The ferry');
    expect(asked()).toHaveLength(7);
    tick(B);
    draw();
    expect(asked()![6]).toBe('- Bram Tolley');
    press('card:opener:unpick');
    expect(asked()).toHaveLength(6);
    press('card:opener:who-more');
    expect(asked()).toHaveLength(7);
    await refresh(W2);
    await redrawn();
    expect(asked()).toHaveLength(6);
  });
  it('a story made and not named by the strand leaves no tick behind on the card under it', async () => {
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
    await redrawn();
    press('card:opener:unpick');
    expect(asked()).toEqual(['- Bram Tolley']);
  });
  it('somebody hidden is named in the box with the word for it, as in the other boxes', async () => {
    await store.updateElement(B, { hidden: true } as unknown as Partial<Element>);
    await put('narrative', S, 'The ferry', { characters: [B] });
    await open({ narrative: S, character: M, location: null });
    expect(q('[data-role="strand-box-who"]')!.textContent).toBe('With Bram Tolley Hidden');
  });
  it('the offered ones are a group with a name; the strand\'s own Event is not among them', async () => {
    await put('narrative', S, 'The ferry');
    await put('event', id(1), 'The flood');
    await open({ event: id(1), character: M, location: null });
    press('event:another');
    const offer = q('[data-role="strand-have"]')!;
    expect([...offer.querySelectorAll('button')].map(b => b.textContent)).toEqual(['The ferry']);
    expect(offer.getAttribute('role')).toBe('group');
    expect(document.getElementById(offer.getAttribute('aria-labelledby')!)!.textContent).toBe('Use one you have?');
  });
});
