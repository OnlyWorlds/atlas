/**
 * Home's Strand tab for a strand of three, drawn and pressed (`src/middle/home-three*.ts`, Atlas 1.144.0):
 * the three doors and their cards, the lines and their ticks, a pick, the promises, a box's own press, what a
 * redraw, a refusal and a world switch leave as it was, and the offer to a small world with no mark.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { defaultRegistry, type Element, type WorldMeta, type WorldRegistryEntry } from '../../src/core/types';
import {
  buildStrandPanel, chosenTab, openHeadLatch, openStrandTab, resetStrandTabForTests, settleStrandFocus, strandTabShows, READ_ONLY_LINE,
} from '../../src/middle/home-strand';
import { buildBarStrandOffer, buildPageStrandOffer, resetStrandOfferForTests, strandOfferFor } from '../../src/middle/strand-offer';
import { strandContext } from '../../src/middle/home-strand-model';
import * as acts from '../../src/middle/home-three-acts';
import { runThree } from '../../src/middle/home-three-acts';
import * as attach from '../../src/sync/sync-attach';
import { nextFor } from '../../src/ui/strand-three-write';
import { keepSafeStrand } from '../../src/middle/keepsafe-strand';
import { buildStrandFrame } from '../../src/tabs/right/context-strand-frame';
import { toastManager } from '../../src/ui/toast-manager';
import { MockFolderStore } from '../fixtures/mock-folder-store';

const W = 'w-three-ui';
const W2 = 'w-three-other';
const S = '0192a000-0000-7000-8000-000000000a01';
const S2 = '0192a000-0000-7000-8000-000000000a02';
const E = '0192a000-0000-7000-8000-000000000b01';
const L = '0192a000-0000-7000-8000-000000000c01';
const O = '0192a000-0000-7000-8000-000000000c02';
const C = '0192a000-0000-7000-8000-000000000d01';
const D = '0192a000-0000-7000-8000-000000000d02';

let store: MockFolderStore;
let host: HTMLElement;

async function put(type: string, id: string, extra: Record<string, unknown> = {}): Promise<void> {
  await store.createElementVerbatim(type as never, { id, type, name: `${type} ${id.slice(-2)}`, ...extra } as unknown as Element);
}
async function refresh(): Promise<void> {
  patchSlice('active', { worldId: W, meta: await store.readWorldMeta() } as never);
  patchSlice('data', { elements: await store.listElements(), loading: false } as never);
}
async function open(mark?: unknown, entry: Partial<WorldRegistryEntry> = {}, meta: Record<string, unknown> = {}): Promise<void> {
  await store.writeWorldMeta({ ...(mark === undefined ? {} : { x_strand: mark }), ...meta } as unknown as Partial<WorldMeta>);
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only', ...entry } as WorldRegistryEntry, { id: W2, name: 'W2', state: 'local-only' } as WorldRegistryEntry] });
  await refresh();
  draw();
}
/** Home's draw as a press asks it: the panel built again, then the focus settled. */
function draw(): void {
  host.innerHTML = '';
  host.appendChild(buildStrandPanel(W, { alone: false, redraw: draw }));
  settleStrandFocus(host, null);
}
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise(r => setTimeout(r, 0)); };
const q = <T extends HTMLElement = HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);
const card = () => q<HTMLFormElement>('[data-role="strand-card"]')!;
const asked = () => card()?.getAttribute('data-card-slot') ?? null;
const title = () => card().querySelector('.atlas-home-strand-card-title > span:last-child')!.textContent;
const said = () => q('[data-role="strand-say"]')!.textContent;
const promise = () => [...host.querySelectorAll('[data-role="strand-promise"] p')].map(p => p.textContent);
const doors = () => [...host.querySelectorAll('[data-role="strand-doors"] button')];
const doorsShut = () => doors().map(b => b.getAttribute('aria-expanded')).join() === 'false,false,false' && card() === null;
const value = (field: string) => card().querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-field="${field}"]`)!.value;
const escape = () => card().querySelector('[data-field="name"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
const press = (key: string) => q<HTMLButtonElement>(`[data-strand-key="${key}"]`)!.click();
const ways = () => [...card().querySelectorAll<HTMLInputElement>('[data-tie]')].map(i => `${i.checked ? 'x' : '-'} ${i.closest('label')!.querySelector('.atlas-home-strand-way-words')!.textContent}`);
const tick = (key: string, root: HTMLElement = card()): void => root.querySelector<HTMLInputElement>(`[data-tie="${key}"]`)!.click();
const cells = () => [...host.querySelectorAll('[data-slot]')].map(c => c.getAttribute('data-slot'));
const box = (type: string) => q(`[data-box="${type}"]`)!;
const belongs = (type: string) => box(type).querySelector('[data-act="ties"] > span:first-child')?.textContent ?? null;
const typeIn = (field: string, value: string): void => {
  const input = card().querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-field="${field}"]`)!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
const create = async (name: string): Promise<void> => { typeIn('name', name); card().requestSubmit(); await settle(); };
const pick = (name: string): void => {
  card().querySelector<HTMLButtonElement>('[data-act="pick"]')!.click();
  [...host.querySelectorAll<HTMLElement>('[role="option"]')].find(o => o.textContent === name)!.click();
};
const disk = async (id: string) => (await store.listElements()).find(e => e.id === id) as unknown as Record<string, unknown>;
const mark = async () => (await store.readWorldMeta() as unknown as Record<string, unknown>).x_strand;
const named = async (name: string) => (await store.listElements()).find(e => e.name === name)!;

beforeEach(() => {
  store = new MockFolderStore();
  setActiveStore(store as never);
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  resetStrandTabForTests();
  resetStrandOfferForTests();
  setActiveStore(null);
  patchSlice('active', null);
  patchSlice('registry', defaultRegistry());
  patchSlice('data', { elements: [] } as never);
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('the start', () => {
  it('an empty world: three doors of a kind, none chosen, no card, nothing holding the focus', async () => {
    await open();
    expect(doorsShut()).toBe(true);
    expect(host.querySelector('[data-role="strand-doors"]')!.getAttribute('role')).toBe('group');
    const named = q('[data-role="strand-doors"]')!.getAttribute('aria-labelledby')!;
    expect(document.getElementById(named)!.textContent).toBe('What do you want to start with?');
    expect(doors().map(b => b.textContent!.replace(b.querySelector('.material-symbols-outlined')!.textContent!, ''))).toEqual([
      'Character somebody in this world', 'A story, or something that happened a chapter, a legend, a battle', 'Location a city, an island, a house',
    ]);
    expect(document.activeElement).toBe(document.body);
    expect(cells()).toEqual([]);
    expect(q('[data-role="strand-first"]')).toBeNull();
    // Home drawn again, for whatever reason, chooses nothing either.
    draw();
    expect(doorsShut()).toBe(true);
  });

  it('something else is under + New: a quiet line beneath the doors opens New with no type chosen, and goes and comes with them', async () => {
    await open();
    const line = () => q('[data-role="strand-else"]');
    expect(line()!.textContent).toBe('Something else? An Object, a Creature, a Language and more are under + New. Or bring a world from another app.');
    const bring = line()!.querySelector('a')!;
    expect([bring.href, bring.target, bring.rel]).toEqual(['https://bring.onlyworlds.com/', '_blank', 'noopener']);
    expect(line()!.previousElementSibling).toBe(q('[data-role="strand-doors"]'));
    line()!.querySelector('button')!.click();
    const dialog = document.querySelector('[data-modal="create-element"]')!;
    expect(dialog.querySelector('.atlas-create-type-btn.active')).toBeNull();
    dialog.querySelector<HTMLButtonElement>('[data-action="cancel"]')!.click();
    press('start:location');
    expect(line()).toBeNull();
    escape();
    expect(line()).not.toBeNull();
    press('start:character');
    await create('Mara');
    expect(line()).toBeNull();
  });

  it('a press opens that card with the caret in its Name, and the doors are a row over it, the open one lit', async () => {
    await open();
    for (const [slot, words] of [
      ['opener', 'Start with a story, or something that happened.'], ['character', 'Name someone in your world: a Character.'],
      ['location', 'Define a physical space in your world: a Location.'],
    ]) {
      press(`start:${slot}`);
      expect([asked(), title()]).toEqual([slot, words]);
      expect(document.activeElement).toBe(card().querySelector('[data-field="name"]'));
      expect(doors().map(b => b.querySelector('.atlas-home-door-title')!.textContent)).toEqual(['Character', 'Story', 'Location']);
      const lit = doors().filter(b => b.getAttribute('aria-expanded') === 'true');
      expect(lit.map(b => b.getAttribute('data-strand-key'))).toEqual([`start:${slot}`]);
      expect(document.getElementById(lit[0].getAttribute('aria-controls')!)).toBe(card());
      expect(q('[data-role="strand-doors"]')!.nextElementSibling!.contains(card())).toBe(true);
    }
    press('start:opener');
    // In order: Name, the kind, the text, Create; nothing to skip and nothing to pick.
    expect([...card().querySelectorAll('input, textarea, button')].map(x => x.getAttribute('data-strand-key'))).toEqual([
      'card:opener:name', 'card:opener:kind-narrative', 'card:opener:kind-event', 'card:opener:text', 'card:opener:make',
    ]);
    // Its own button again: the caret goes back into the Name.
    (doors()[1] as HTMLElement).focus();
    press('start:opener');
    expect([asked(), document.activeElement === card().querySelector('[data-field="name"]')]).toEqual(['opener', true]);
  });

  it('no first card asks for a date; one typed before the strand was cleared is shown there, and written', async () => {
    await put('narrative', S);
    await open({ narrative: S, character: null, location: null });
    expect(card().querySelector('[data-field="when"]')).not.toBeNull();
    typeIn('when', '12');
    await store.writeWorldMeta({ x_strand: undefined } as unknown as Partial<WorldMeta>);
    await store.deleteElement(S);
    await refresh();
    draw();
    for (const slot of ['opener', 'location']) {
      press(`start:${slot}`);
      if (slot === 'opener') q<HTMLInputElement>('[data-kind-choice="event"]')!.click();
      expect(card().querySelector('[data-field="when"], [data-role="strand-when-hint"]'), slot).toBeNull();
    }
    press('start:character');
    expect(value('when')).toBe('12');
    await create('Mara');
    expect((await named('Mara') as unknown as Record<string, unknown>).birth_date).toBe(12);
    q<HTMLInputElement>('[data-kind-choice="event"]')!.click();
    expect(card().querySelector('[data-field="when"]')).not.toBeNull();
  });

  it('a date alone is something held: the first Escape empties the card, the next one closes it', async () => {
    await put('narrative', S);
    await open({ narrative: S, character: null, location: null });
    typeIn('when', '12');
    await store.writeWorldMeta({ x_strand: undefined } as unknown as Partial<WorldMeta>);
    await refresh();
    draw();
    press('start:character');
    escape();
    expect(asked()).toBe('character');
    expect(card().querySelector('[data-field="when"]')).toBeNull();
    escape();
    expect(doorsShut()).toBe(true);
  });

  for (const read of ['before the press', 'after it']) it(`a Create refused because the strand was cleared elsewhere, the world read again ${read}: the card that was pressed stands open, all of it still there`, async () => {
    await put('narrative', S);
    await open({ narrative: S, character: null, location: null });
    typeIn('name', 'Mara');
    typeIn('text', 'Keeps the light.');
    typeIn('when', '12');
    await store.writeWorldMeta({ x_strand: undefined } as unknown as Partial<WorldMeta>);
    if (read === 'before the press') await refresh();
    card().requestSubmit();
    await settle();
    if (read === 'after it') { await refresh(); draw(); }
    expect(said()).toContain('What you typed is still here.');
    expect([asked(), value('name'), value('text'), value('when')]).toEqual(['character', 'Mara', 'Keeps the light.', '12']);
  });

  it('the strand cleared by hand asks afresh, though a Create was refused before and its card still holds what was typed', async () => {
    await put('narrative', S);
    await open({ narrative: S, character: null, location: null });
    typeIn('name', 'Mara');
    await store.writeWorldMeta({ x_strand: { narrative: S, character: null, location: null, by: 'x' } } as unknown as Partial<WorldMeta>);
    card().requestSubmit();
    await settle();
    expect(said()).toContain('What you typed is still here.');
    await refresh();
    draw();
    press('narrative:clear');
    press('opener:confirm');
    await settle();
    expect(await mark()).toBeUndefined();
    expect(doorsShut()).toBe(true);
    press('start:character');
    expect(value('name')).toBe('Mara');
  });

  it('a part asked of a strand of five is no start: cleared, that world asks afresh', async () => {
    await put('narrative', S);
    await open({ narrative: S, event: null, location: null });
    openStrandTab(W, 'character');
    draw();
    expect(asked()).toBe('character');
    await store.writeWorldMeta({ x_strand: undefined } as unknown as Partial<WorldMeta>);
    await refresh();
    draw();
    expect(doorsShut()).toBe(true);
  });

  it('the second press of a double click, wherever it lands in the panel, takes no caret from the Name', async () => {
    let now = 5000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    await open();
    press('start:character');
    const down = () => { const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true }); card().dispatchEvent(e); return e.defaultPrevented; };
    now += 200;
    expect(down()).toBe(true);
    now += 300;
    expect(down()).toBe(false);
  });

  it('change your mind as often as you like: each card keeps what was typed on it, and lends it to no other', async () => {
    await open();
    press('start:opener');
    typeIn('name', 'The thaw');
    typeIn('text', 'It came late.');
    press('start:character');
    expect([value('name'), value('text')]).toEqual(['', '']);
    typeIn('name', 'Mara');
    press('start:location');
    expect(value('name')).toBe('');
    press('start:opener');
    expect([value('name'), value('text')]).toEqual(['The thaw', 'It came late.']);
    press('start:character');
    expect(value('name')).toBe('Mara');
  });

  it('the second click of a double one, landing on the row, chooses nothing', async () => {
    let now = 5000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const click = (slot: string, detail: number) => q(`[data-strand-key="start:${slot}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
    await open();
    click('character', 1);
    now += 200;
    q('[data-strand-key="start:opener"]')!.focus();
    click('opener', 2);
    expect(asked()).toBe('character');
    expect(document.activeElement).toBe(card().querySelector('[data-field="name"]'));
    // Another button at once, and the same spot a moment later, are choices.
    click('opener', 1);
    expect(asked()).toBe('opener');
    now += 300;
    click('location', 2);
    expect(asked()).toBe('location');
  });

  it('Escape in a card that holds nothing closes it, its door with the focus; one that holds something is emptied first', async () => {
    await open();
    press('start:location');
    escape();
    expect(doorsShut()).toBe(true);
    expect(document.activeElement).toBe(q('[data-strand-key="start:location"]'));
    press('start:character');
    typeIn('text', 'Keeps the light.');
    escape();
    expect([asked(), value('text')]).toEqual(['character', '']);
    escape();
    expect(doorsShut()).toBe(true);
    // Never on a strand that has begun: there it empties the card and stays.
    press('start:character');
    await create('Mara');
    escape();
    expect(asked()).toBe('opener');
    expect(q('[data-role="strand-doors"]')).toBeNull();
  });

  it('a card asked for from elsewhere stands open; the strand cleared asks afresh, whatever was once asked', async () => {
    await open();
    openStrandTab(W, 'location');
    draw();
    expect(asked()).toBe('location');
    expect(document.activeElement).toBe(card().querySelector('[data-field="name"]'));
    await create('Grey Harbour');
    // Under a Location: who is there, then what happened, in the cells too.
    expect([asked(), title(), cells()]).toEqual(['character', 'Create a Character at Grey Harbour.', ['location', 'character', 'opener']]);
    press('card:character:skip');
    expect(asked()).toBe('opener');
    press('card:opener:skip');
    press('opener:add');
    typeIn('name', 'The thaw');
    press('location:clear');
    press('location:confirm');
    await settle();
    expect(doorsShut()).toBe(true);
    expect(document.activeElement).toBe(doors()[0]);
    press('start:opener');
    expect(value('name')).toBe('The thaw');
  });

  it('something that happened: the choice sets the icon, the date and what is made; a date typed for it is never a story\'s', async () => {
    await put('character', C, { name: 'Mara' });
    await open({ character: C, location: null });
    expect(card().querySelector('[data-field="when"]')).toBeNull();
    q<HTMLInputElement>('[data-kind-choice="event"]')!.click();
    expect(card().getAttribute('data-kind')).toBe('event');
    expect(document.activeElement).toBe(q('[data-kind-choice="event"]'));
    typeIn('when', '12');
    q<HTMLInputElement>('[data-kind-choice="narrative"]')!.click();
    expect(card().querySelector('[data-field="when"]')).toBeNull();
    await create('The salt winter');
    const s = await named('The salt winter');
    expect(s.type).toBe('narrative');
    expect((s as unknown as Record<string, unknown>).start_date).toBeUndefined();
    expect(await mark()).toEqual({ narrative: s.id, character: C, location: null });
  });

  it('a Character first, to the end: it stays on top, and each box says how it belongs', async () => {
    await open();
    press('start:character');
    await create('Mara');
    expect(cells()).toEqual(['character', 'opener', 'location']);
    expect(title()).toBe('Create a story, or something that happened with Mara.');
    expect(document.activeElement).toBe(card().querySelector('[data-field="name"]'));
    await create('The salt winter');
    // No press moves a filled box: Mara keeps the wide cell for this visit.
    expect(cells()).toEqual(['character', 'opener', 'location']);
    expect(belongs('narrative')).toBe('Mara takes the lead');
    expect(title()).toBe('Create a Location for Mara.');
    expect(ways()).toEqual(['x Mara is here now.', '- Mara was born here.', 'x The salt winter takes place here.']);
    expect(card().querySelector('[data-field="when"]')).toBeNull();
    await create('Grey Harbour');
    expect(belongs('location')).toBe('Mara is here now, The salt winter takes place here');
    expect(q('[data-role="strand-whole"]')!.textContent).toContain('Your world has its first three. Everything else grows from here.');
    expect(q('[data-role="strand-whole"]')!.textContent).toContain('Add another element');
    expect(document.activeElement).toBe(q('[data-strand-key="location:open"]'));
    // Home opened again: the story stands on top.
    openHeadLatch(() => {});
    draw();
    expect(cells()).toEqual(['opener', 'character', 'location']);
    expect(belongs('character')).toBe('takes the lead');
  });
});

describe('how it belongs', () => {
  it('the name goes into the lines as it is typed, the focus unmoved', async () => {
    await put('narrative', S, { name: 'The salt winter' });
    await open({ narrative: S, character: null, location: null });
    expect(ways()).toEqual(['x They take the lead.', '- They play a part.']);
    const name = card().querySelector<HTMLInputElement>('[data-field="name"]')!;
    name.focus();
    typeIn('name', 'Mara');
    expect(document.activeElement).toBe(name);
    expect(ways()).toEqual(['x Mara takes the lead.', '- Mara plays a part.']);
    expect(card().querySelector('legend')!.textContent).toBe('What does Mara do in it?');
    typeIn('name', '<b>x</b>');
    expect(card().querySelector('[data-ties] b')).toBeNull();
  });

  it('a touched tick outlives a redraw and a change of the world under it; an untouched one follows the world', async () => {
    await put('narrative', S);
    await put('character', C, { name: 'Mara' });
    await open({ narrative: S, character: C, location: null });
    // here, born, placed: the first and the last ticked by themselves.
    const row = () => ways().map(w => w[0]).join('');
    expect(row()).toBe('x-x');
    tick('born');
    draw();
    expect(row()).toBe('xxx');
    // She is somewhere now: nobody touched "is here now", so it is ticked no more; the touched one stays.
    await store.updateElement(C, { location: O } as Partial<Element>);
    await refresh();
    draw();
    expect(row()).toBe('-xx');
  });

  it('exactly what is ticked is written', async () => {
    await put('narrative', S);
    await put('character', C, { name: 'Mara' });
    await open({ narrative: S, character: C, location: null });
    tick('here');
    tick('placed');
    tick('born');
    await create('Grey Harbour');
    const l = await named('Grey Harbour');
    expect((await disk(C)).birthplace).toBe(l.id);
    expect((await disk(C)).location).toBeUndefined();
    expect((await disk(S)).locations).toBeUndefined();
    expect(belongs('location')).toBe('Mara was born here');
  });

  it('who founded a Location is never asked on its card: a press on how it belongs does, and a picked one says it', async () => {
    await put('character', C, { name: 'Mara' });
    await put('location', O, { name: 'Grey Harbour', founders: [C] });
    await open({ character: C, location: null });
    press('card:opener:skip');
    expect(ways().join()).not.toContain('founded');
    press('card:location:pick');
    q<HTMLElement>('[role="option"]')!.click();
    expect(ways()).toContain('x Mara founded Grey Harbour.');
    card().requestSubmit();
    await settle();
    press('ties:location');
    expect([...host.querySelectorAll('[data-role="strand-ties-list"] [data-tie="founded"]')]).toHaveLength(1);
  });
});

describe('nothing typed, chosen or ticked is lost', () => {
  it('by a refusal', async () => {
    await put('narrative', S);
    await open({ narrative: S, character: null, location: null });
    typeIn('name', 'Mara');
    typeIn('text', 'Kept.');
    tick('lead');
    tick('part');
    await store.updateElement(S, { characters: [D] } as Partial<Element>);
    await store.writeWorldMeta({ x_strand: { narrative: S, character: null, location: L } } as unknown as Partial<WorldMeta>);
    card().requestSubmit();
    await settle();
    expect(said()).toBe('The strand changed meanwhile, so nothing was saved. What you typed is still here.');
    expect(card().querySelector<HTMLInputElement>('[data-field="name"]')!.value).toBe('Mara');
    expect(card().querySelector<HTMLTextAreaElement>('[data-field="text"]')!.value).toBe('Kept.');
    expect(ways().map(w => w[0]).join('')).toBe('-x');
  });

  it('by a world switch, the start chosen too', async () => {
    await open();
    press('start:opener');
    q<HTMLInputElement>('[data-kind-choice="event"]')!.click();
    press('start:character');
    typeIn('name', 'Mara');
    patchSlice('active', { worldId: W2, meta: { id: W2, name: 'W2' } } as never);
    await refresh();
    draw();
    expect(asked()).toBe('character');
    expect(card().querySelector<HTMLInputElement>('[data-field="name"]')!.value).toBe('Mara');
    press('start:opener');
    expect(q<HTMLInputElement>('[data-kind-choice="event"]')!.checked).toBe(true);
  });

  it('by the way back into a card: Use another after a world switch, and after a pull changed whom the box holds', async () => {
    await put('narrative', S);
    await put('character', C, { name: 'Mara' });
    await put('character', D, { name: 'Odile' });
    await open({ narrative: S, character: C, location: null });
    const another = () => q<HTMLButtonElement>('[data-strand-key="character:another"]')!.click();
    another();
    typeIn('name', 'Ilse');
    tick('part');
    patchSlice('active', { worldId: W2, meta: { id: W2, name: 'W2' } } as never);
    await refresh();
    draw();
    expect(box('character')).not.toBeNull();
    another();
    expect(card().querySelector<HTMLInputElement>('[data-field="name"]')!.value).toBe('Ilse');
    expect(card().querySelector<HTMLInputElement>('[data-tie="part"]')!.checked).toBe(true);
    await store.writeWorldMeta({ x_strand: { narrative: S, character: D, location: null } } as unknown as Partial<WorldMeta>);
    await refresh();
    draw();
    another();
    expect(title()).toBe('Use another Character in place of Odile.');
    expect(card().querySelector<HTMLInputElement>('[data-field="name"]')!.value).toBe('Ilse');
  });

  it('by Use another on the opener: the kind chosen there before stays, and an untouched card starts on the box\'s own', async () => {
    await put('event', E);
    await open({ event: E, character: null, location: null });
    const another = () => q<HTMLButtonElement>('[data-strand-key="event:another"]')!.click();
    another();
    expect(q<HTMLInputElement>('[data-kind-choice="event"]')!.checked).toBe(true);
    q<HTMLInputElement>('[data-kind-choice="narrative"]')!.click();
    patchSlice('active', { worldId: W2, meta: { id: W2, name: 'W2' } } as never);
    await refresh();
    draw();
    another();
    expect(q<HTMLInputElement>('[data-kind-choice="narrative"]')!.checked).toBe(true);
  });

  it('by Use another on an Event, though the opener\'s card was once open before another start', async () => {
    await open();
    press('start:opener');
    press('start:character');
    typeIn('name', 'Mara');
    card().requestSubmit();
    await settle();
    const c = await named('Mara');
    // The opener comes from elsewhere, so its own card was never answered here.
    await put('event', E, { name: 'The Founding' });
    await store.writeWorldMeta({ x_strand: { event: E, character: c.id, location: null } } as unknown as Partial<WorldMeta>);
    await refresh();
    draw();
    q<HTMLButtonElement>('[data-strand-key="event:another"]')!.click();
    expect(q<HTMLInputElement>('[data-kind-choice="event"]')!.checked).toBe(true);
    expect(card().getAttribute('data-kind')).toBe('event');
  });

  it('by a strand that was cleared elsewhere: the doors stand, and each card still holds what was typed on it', async () => {
    await put('narrative', S);
    await open({ narrative: S, character: null, location: null });
    typeIn('name', 'Mara');
    // Another tab clears the strand, and the first question is asked again.
    await store.writeWorldMeta({ x_strand: undefined } as unknown as Partial<WorldMeta>);
    await refresh();
    draw();
    expect(doorsShut()).toBe(true);
    press('start:opener');
    typeIn('name', 'The thaw');
    press('start:character');
    expect(card().querySelector<HTMLInputElement>('[data-field="name"]')!.value).toBe('Mara');
    press('start:opener');
    expect(card().querySelector<HTMLInputElement>('[data-field="name"]')!.value).toBe('The thaw');
  });

  it('by a mark that moved after the make: the card comes back with the element picked and the ticks as they were', async () => {
    await put('narrative', S);
    await open({ narrative: S, character: null, location: null });
    const make = store.createElement.bind(store);
    store.createElement = async (type, data) => {
      const el = await make(type, data);
      await store.writeWorldMeta({ x_strand: { narrative: S, character: null, location: L } } as unknown as Partial<WorldMeta>);
      return el;
    };
    tick('lead');
    tick('part');
    await create('Mara');
    expect(said()).toBe('The strand changed meanwhile. Mara was made and stays in the world.');
    await refresh();
    draw();
    expect(q('[data-role="strand-picked"]')!.textContent).toBe('Mara');
    expect(ways().map(w => w[0]).join('')).toBe('-x');
    card().requestSubmit();
    await settle();
    const c = await named('Mara');
    expect((await store.listElements()).filter(e => e.type === 'character')).toHaveLength(1);
    expect(await mark()).toEqual({ narrative: S, character: c.id, location: L });
    expect((await disk(S)).characters).toEqual([c.id]);
  });

  it('a write holds the whole panel: every button, tick and choice', async () => {
    await put('narrative', S);
    await open({ narrative: S, character: null, location: null });
    typeIn('name', 'Mara');
    card().requestSubmit();
    expect([...host.querySelectorAll<HTMLButtonElement | HTMLInputElement>('[data-act], input[type="checkbox"]')].every(b => b.disabled)).toBe(true);
    card().requestSubmit();
    await settle();
    expect((await store.listElements()).filter(e => e.type === 'character')).toHaveLength(1);
  });

  it('a second press while one runs is dropped, whatever drew it', async () => {
    await open();
    const c = strandContext(W)!;
    const go = () => runThree(
      { make: { type: 'character', values: { name: 'Mara', text: '', when: '' } }, next: nextFor('character', 'character') },
      { slot: 'character', card: true, names: {}, then: 'next:character', back: 'card:character:name' }, c, { alone: false, redraw: draw },
    );
    await Promise.all([go(), go()]);
    expect((await store.listElements()).filter(e => e.type === 'character')).toHaveLength(1);
    expect(said()).toBe('');
  });

  it('a tie that did not land is named, the three standing', async () => {
    vi.spyOn(toastManager, 'problem').mockImplementation(() => {});
    await put('narrative', S);
    await put('character', C, { name: 'Mara' });
    await open({ narrative: S, character: C, location: null });
    const update = store.updateElementWith.bind(store);
    store.updateElementWith = async (id, m) => { if (id === C) throw new Error('locked'); return update(id, m); };
    await create('Grey Harbour');
    expect(said()).toBe('Not saved: Mara is here now.');
    expect(q('[data-role="strand-whole"]')).not.toBeNull();
  });
});

describe('a pick', () => {
  it('writes nothing: the picked name, its own lines, Use; Cancel gives back what was typed', async () => {
    await put('narrative', S);
    await put('character', C, { name: 'Mara' });
    await open({ narrative: S, character: null, location: null });
    typeIn('name', 'Somebody');
    tick('part');
    pick('Mara');
    expect(await mark()).toEqual({ narrative: S, character: null, location: null });
    expect(q('[data-role="strand-picked"]')!.textContent).toBe('Mara');
    expect(ways()).toEqual(['x Mara takes the lead.', '- Mara plays a part.']);
    expect(q('[data-act="use"]')!.textContent).toBe('Use Mara');
    // Nothing is created here, so the title does not ask to.
    expect(title()).toBe('A Character from your world');
    press('card:character:unpick');
    expect(title()).toBe('Create a Character who was involved.');
    expect(card().querySelector<HTMLInputElement>('[data-field="name"]')!.value).toBe('Somebody');
    expect(ways().map(w => w[0]).join('')).toBe('xx');
    pick('Mara');
    card().requestSubmit();
    await settle();
    expect(await mark()).toEqual({ narrative: S, character: C, location: null });
    expect((await disk(S)).protagonist).toBe(C);
  });

  it('the opener\'s list holds Narratives and Events; a picked Event brings its own line', async () => {
    await put('character', C, { name: 'Mara' });
    await put('narrative', S, { name: 'The salt winter' });
    await put('event', E, { name: 'The Founding' });
    await open({ character: C, location: null });
    card().querySelector<HTMLButtonElement>('[data-act="pick"]')!.click();
    expect([...host.querySelectorAll('.atlas-home-strand-group, [role="option"]')].map(x => x.textContent)).toEqual(['Narratives', 'The salt winter', 'Events', 'The Founding']);
    [...host.querySelectorAll<HTMLElement>('[role="option"]')][1].click();
    expect(ways()).toEqual(['x Mara was involved.']);
    expect(title()).toBe('An Event from your world');
    card().requestSubmit();
    await settle();
    expect(await mark()).toEqual({ event: E, character: C, location: null });
    expect((await disk(E)).characters).toEqual([C]);
  });

  it('a Location somebody left for another: said once, for every link it takes, before anything is made', async () => {
    await put('character', C, { name: 'Mara', location: O, birthplace: O });
    await put('location', O, { name: 'Old Quay' });
    await open({ character: C, location: null });
    press('card:opener:skip');
    expect(asked()).toBe('location');
    // They are somewhere already, so nothing is ticked for them.
    expect(ways()).toEqual(['- Mara is here now.', '- Mara was born here.']);
    tick('here');
    tick('born');
    typeIn('name', 'Grey Harbour');
    card().requestSubmit();
    expect(promise()).toEqual(['Mara is in Old Quay now. Grey Harbour takes its place.', 'Mara was born in Old Quay. Grey Harbour takes its place.']);
    expect(document.activeElement).toBe(q('[data-act="confirm"]'));
    expect((await store.listElements())).toHaveLength(2);
    expect(card().querySelector<HTMLInputElement>('[data-tie="here"]')!.disabled).toBe(true);
    press('location:cancel');
    expect(promise()).toEqual([]);
    expect(card().querySelector<HTMLInputElement>('[data-field="name"]')!.value).toBe('Grey Harbour');
    card().requestSubmit();
    press('location:confirm');
    await settle();
    const l = await named('Grey Harbour');
    expect(await disk(C)).toMatchObject({ location: l.id, birthplace: l.id });
  });
});

describe('the pick list costs nothing until it opens', () => {
  it('a draw asks only whether there is one; the list is made at the press, by name', async () => {
    await put('narrative', S);
    await put('character', C, { name: 'Zeb' });
    await put('character', D, { name: 'ada' });
    const listed = vi.spyOn(acts, 'threePicks');
    await open({ narrative: S, character: null, location: null });
    draw();
    expect(card().querySelector('[data-act="pick"]')).not.toBeNull();
    expect(listed).not.toHaveBeenCalled();
    card().querySelector<HTMLButtonElement>('[data-act="pick"]')!.click();
    expect(listed).toHaveBeenCalledTimes(1);
    expect([...host.querySelectorAll('[role="option"]')].map(o => o.textContent)).toEqual(['ada', 'Zeb']);
  });
});

describe('what a pick list may offer', () => {
  it('no element kept here outside the key\'s view and no proposed one, in either list; with only those, no list', async () => {
    const isKept = (_w: string, id: string) => id === L || id === S2;
    vi.spyOn(attach, 'isKeptHere').mockImplementation(isKept);
    const proposed = { x_review_proposed: { by: 'm', evidence: 'seat' } };
    await put('character', C, { name: 'Mara' });
    await put('location', L, { name: 'Kept Harbour' });
    await put('location', O, { name: 'Proposed Quay', ...proposed });
    await put('narrative', S2, { name: 'A kept story' });
    await put('event', E, { name: 'A proposed Event', ...proposed });
    await open({ character: C, location: null });
    // Every other element of either kind is one or the other: nothing to pick from.
    expect(asked()).toBe('opener');
    expect(card().querySelector('[data-act="pick"]')).toBeNull();
    await put('narrative', S, { name: 'The salt winter' });
    await put('location', '0192a000-0000-7000-8000-000000000c03', { name: 'Grey Harbour' });
    await refresh();
    draw();
    const options = () => {
      card().querySelector<HTMLButtonElement>('[data-act="pick"]')!.click();
      return [...host.querySelectorAll('[role="option"]')].map(o => o.textContent);
    };
    expect(options()).toEqual(['The salt winter']);
    draw();
    press('card:opener:skip');
    expect(options()).toEqual(['Grey Harbour']);
  });
});

describe('a panel left and mounted again', () => {
  it('the second press on a promise redraws the panel on screen, not the one it was said on', async () => {
    await put('character', C, { name: 'Mara', location: O });
    await put('location', O, { name: 'Old Quay' });
    await put('location', L, { name: 'Grey Harbour' });
    await open({ character: C, location: L });
    /** Each mount draws for itself, and one that was left draws nothing, as Home's own do. */
    const mount = () => {
      let gone = false;
      const root = document.createElement('div');
      let draws = 0;
      const drawn = (): void => {
        if (gone) return;
        draws++;
        root.innerHTML = '';
        root.appendChild(buildStrandPanel(W, { alone: false, redraw: drawn }));
      };
      host.replaceChildren(root);
      drawn();
      return { leave: () => { gone = true; }, draws: () => draws };
    };
    const first = mount();
    press('ties:location');
    tick('here', q('[data-role="strand-ties-list"]')!);
    expect(promise()).toHaveLength(1);
    const before = first.draws();
    first.leave();
    const second = mount();
    expect(promise()).toHaveLength(1);
    press('location:confirm');
    await settle();
    expect((await disk(C)).location).toBe(L);
    expect(first.draws()).toBe(before);
    expect(second.draws()).toBeGreaterThan(1);
    expect(promise()).toEqual([]);
    expect(belongs('location')).toBe('Mara is here now');
    expect([...host.querySelectorAll<HTMLButtonElement | HTMLInputElement>('[data-act], input')].some(b => b.disabled)).toBe(false);
  });
});

describe('a box of a three', () => {
  const whole = async (extra: Record<string, unknown> = {}): Promise<void> => {
    await put('narrative', S, { name: 'The salt winter', protagonist: C });
    await put('character', C, { name: 'Mara', location: L, ...extra });
    await put('location', L, { name: 'Grey Harbour' });
    await put('location', O, { name: 'Old Quay' });
    await open({ narrative: S, character: C, location: L });
  };

  it('is headed by its kind, with no story lines and no joining words', async () => {
    await whole();
    expect([...host.querySelectorAll('.atlas-home-strand-word')].map(w => w.textContent)).toEqual(['Narrative', 'Character', 'Location']);
    expect(q('[data-role="strand-lines"]')).toBeNull();
    expect(q('[data-role="strand-join"]')).toBeNull();
    expect(host.textContent).not.toMatch(/main character|happened in or at/);
    expect(belongs('narrative')).toBeNull();
    expect(belongs('character')).toBe('takes the lead');
    expect(belongs('location')).toBe('Mara is here now');
  });

  it('its press opens the lines as ticks: each writes at once, the list stays open, the focus stays on the tick', async () => {
    await whole();
    press('ties:location');
    const list = () => q('[data-role="strand-ties-list"]')!;
    expect(q('[data-strand-key="ties:location"]')!.getAttribute('aria-expanded')).toBe('true');
    tick('placed', list());
    await settle();
    expect((await disk(S)).locations).toEqual([L]);
    expect(list()).not.toBeNull();
    expect(document.activeElement).toBe(list().querySelector('[data-tie="placed"]'));
    expect(belongs('location')).toBe('Mara is here now, The salt winter takes place here');
    tick('placed', list());
    await settle();
    tick('here', list());
    await settle();
    expect(await disk(C)).toMatchObject({ location: null });
    expect(belongs('location')).toBe('How does Grey Harbour belong?');
    expect(await mark()).toEqual({ narrative: S, character: C, location: L });
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    list().querySelector('input')!.dispatchEvent(esc);
    expect(q('[data-role="strand-ties-list"]')).toBeNull();
    expect(document.activeElement).toBe(q('[data-strand-key="ties:location"]'));
  });

  it('an untick that did not land is said as what it is: the tie still stands', async () => {
    vi.spyOn(toastManager, 'problem').mockImplementation(() => {});
    await whole();
    press('ties:location');
    const update = store.updateElementWith.bind(store);
    store.updateElementWith = async (id, m) => { if (id === C) throw new Error('locked'); return update(id, m); };
    tick('here', q('[data-role="strand-ties-list"]')!);
    await settle();
    expect(said()).toBe('Not taken away: Mara is here now.');
    expect((await disk(C)).location).toBe(L);
    expect(belongs('location')).toBe('Mara is here now');
  });

  it('a tick that would take a link from another says it first; Cancel leaves the tick as the world has it', async () => {
    await whole({ location: O });
    press('ties:location');
    const list = () => q('[data-role="strand-ties-list"]')!;
    tick('here', list());
    expect(promise()).toEqual(['Mara is in Old Quay now. Grey Harbour takes its place.']);
    press('location:cancel');
    expect(list().querySelector<HTMLInputElement>('[data-tie="here"]')!.checked).toBe(false);
    expect((await disk(C)).location).toBe(O);
    tick('here', list());
    press('location:confirm');
    await settle();
    expect((await disk(C)).location).toBe(L);
  });

  it('the antagonist is said, and has no tick', async () => {
    await put('narrative', S, { antagonist: C });
    await put('character', C, { name: 'Mara' });
    await open({ narrative: S, character: C, location: null });
    expect(box('character').querySelector('[data-role="strand-ties-words"]')!.textContent).toBe('is the antagonist');
    expect(belongs('character')).toBe('How does Mara belong?');
  });

  it('Use another opens the slot\'s card with its lines and says whose place is taken; the old element\'s links stay', async () => {
    await whole();
    await put('character', D, { name: 'Odile' });
    await refresh();
    draw();
    q<HTMLButtonElement>('[data-strand-key="character:another"]')!.click();
    expect(title()).toBe('Use another Character in place of Mara.');
    expect([...card().querySelectorAll('[data-act]')].map(b => b.getAttribute('data-act'))).toEqual(['make', 'pick', 'keep']);
    pick('Odile');
    // Mara leads it, so Odile plays a part.
    expect(ways().slice(0, 2)).toEqual(['- Odile takes the lead.', 'x Odile plays a part.']);
    card().requestSubmit();
    expect(promise()).toEqual(["Odile will be the strand's Character in place of Mara."]);
    press('character:confirm');
    await settle();
    expect(await mark()).toEqual({ narrative: S, character: D, location: L });
    expect(await disk(S)).toMatchObject({ protagonist: C, characters: [D] });
    expect((await disk(C)).location).toBe(L);
  });

  it('Clear the strand, on every box, after its promise; the elements stay, and are offered back', async () => {
    await put('character', C, { name: 'Mara' });
    await open({ character: C, location: null });
    press('character:clear');
    expect(promise()).toEqual(['The world will have no strand. The elements and their links stay.']);
    press('character:confirm');
    await settle();
    expect(await mark()).toBeUndefined();
    expect((await disk(C)).name).toBe('Mara');
    expect(q('[data-role="strand-first"]')!.textContent).toBe('Your world already has Mara.Make them your first');
  });
});

describe('what was open lets go once what it was opened on moved', () => {
  it('a promise, once the mark moved; Use another, once the box holds somebody else; a pick, once it is gone', async () => {
    await put('narrative', S, { protagonist: D });
    await put('character', C, { name: 'Mara' });
    await put('character', D, { name: 'Odile' });
    await open({ narrative: S, character: null, location: null });
    pick('Mara');
    tick('lead');
    card().requestSubmit();
    expect(promise()).toHaveLength(1);
    await store.writeWorldMeta({ x_strand: { narrative: S, character: null, location: L } } as unknown as Partial<WorldMeta>);
    await refresh();
    draw();
    expect(promise()).toEqual([]);
    expect(q('[data-role="strand-picked"]')!.textContent).toBe('Mara');
    await store.deleteElement(C);
    await refresh();
    draw();
    expect(q('[data-role="strand-picked"]')).toBeNull();
    expect(card().querySelector('[data-field="name"]')).not.toBeNull();

    await put('character', C, { name: 'Mara' });
    await store.writeWorldMeta({ x_strand: { narrative: S, character: C, location: null } } as unknown as Partial<WorldMeta>);
    await refresh();
    draw();
    q<HTMLButtonElement>('[data-strand-key="character:another"]')!.click();
    expect(title()).toBe('Use another Character in place of Mara.');
    await store.writeWorldMeta({ x_strand: { narrative: S, character: D, location: null } } as unknown as Partial<WorldMeta>);
    await refresh();
    draw();
    expect(asked()).toBe('location');
    expect(box('character').textContent).toContain('Odile');
  });
});

describe('who may write', () => {
  const contributor = { state: 'api-linked', api: { world_id: 'a', api_key: 'k', member_role: 'contributor', membership: 'm-1' } } as never;
  it('a contributor: no card, no Use another; only the ties on what they made, the rest in words', async () => {
    await put('narrative', S, { name: 'The salt winter', created_by: null, protagonist: C });
    await put('character', C, { name: 'Mara', created_by: 'm-1' });
    await put('location', L, { name: 'Grey Harbour', created_by: null });
    await open({ narrative: S, character: C, location: L }, contributor);
    expect(card()).toBeNull();
    expect(q('[data-role="strand-read-only"]')!.textContent).toBe(READ_ONLY_LINE);
    expect(q('[data-act="another"]')).toBeNull();
    expect(q('[data-act="clear"]')).toBeNull();
    expect(belongs('character')).toBeNull();
    expect(box('character').querySelector('[data-role="strand-ties-words"]')!.textContent).toBe('takes the lead');
    press('ties:location');
    expect([...host.querySelectorAll('[data-role="strand-ties-list"] [data-tie]')].map(t => t.getAttribute('data-tie'))).toEqual(['here', 'born']);
  });

  it('a view-only world begun with an Event shows its strand first, with nothing to press', async () => {
    await put('event', E, { name: 'The Founding', characters: [C] });
    await put('character', C, { name: 'Mara' });
    await open({ event: E, character: C, location: null }, { copy_of: { world_id: 'x' } } as never);
    expect(strandTabShows(W)).toBe(true);
    expect(chosenTab(W)).toBe('strand');
    expect(card()).toBeNull();
    expect(q('[data-act="ties"]')).toBeNull();
    expect(box('character').textContent).toContain('was involved');
  });
});

describe('a mark Atlas cannot draw, and a world with none', () => {
  it('a value of neither form draws the empty three, and is written over only after it was said', async () => {
    await open({ hero: 'x' });
    expect(doorsShut()).toBe(true);
    press('start:opener');
    typeIn('name', 'The salt winter');
    card().requestSubmit();
    expect(promise()).toEqual(["This world has a strand Atlas can't read. Yours takes its place."]);
    expect(await mark()).toEqual({ hero: 'x' });
    press('opener:confirm');
    await settle();
    expect(await mark()).toEqual({ narrative: (await named('The salt winter')).id, character: null, location: null });
  });

  it('a small world with no mark is offered what it holds: the mark, and no link', async () => {
    await put('narrative', S, { name: 'The salt winter' });
    await put('character', C, { name: 'Mara' });
    await open();
    expect(q('[data-role="strand-first"] p')!.textContent).toBe('Your world already has The salt winter and Mara.');
    press('first:make');
    await settle();
    expect(await mark()).toEqual({ narrative: S, character: C, location: null });
    expect((await disk(S)).protagonist).toBeUndefined();
    expect(asked()).toBe('location');
    expect(belongs('character')).toBe('How does Mara belong?');
  });

  it('one of the three deleted here: the next one is made at the first press; in a linked world it is asked', async () => {
    await put('narrative', S, { name: 'The salt winter' });
    await open({ narrative: S, character: C, location: null });
    expect(asked()).toBe('character');
    await create('Odile');
    expect(promise()).toEqual([]);
    expect(await mark()).toEqual({ narrative: S, character: (await named('Odile')).id, location: null });
    await open({ narrative: S, character: C, location: null }, { state: 'api-linked', api: { world_id: 'x', api_key: 'k' } } as never);
    typeIn('name', 'Wren');
    card().requestSubmit();
    expect(promise()).toEqual(["Wren will be the strand's Character in place of one Atlas can't find here."]);
  });

  it('a five whose story was deleted says so and names what leaves', async () => {
    await put('event', E, { name: 'The Founding' });
    await put('location', O, { name: 'Old Quay' });
    await open({ narrative: S, event: E, location: O });
    press('start:opener');
    typeIn('name', 'The thaw');
    card().requestSubmit();
    expect(promise()).toEqual(["The strand's story is gone.", 'The Founding and Old Quay stay in the world, but leave the strand.']);
    press('opener:confirm');
    await settle();
    expect(await mark()).toEqual({ narrative: (await named('The thaw')).id, character: null, location: null });
  });

  it('the offer names only what is still there: an element gone since the draw, and nothing is written', async () => {
    await put('narrative', S, { name: 'The salt winter' });
    await put('character', C, { name: 'Mara' });
    await open();
    await store.deleteElement(C);
    press('first:make');
    await settle();
    expect(await mark()).toBeUndefined();
    expect(said()).toBe('The strand changed meanwhile, so nothing was saved.');
  });

  it('a world on OnlyWorlds is offered nothing until a round has finished, and Home does not open on the strand for it', async () => {
    const answered = vi.spyOn(attach, 'worldWasRead').mockReturnValue(false);
    await put('narrative', S, { name: 'The salt winter' });
    await open(undefined, { state: 'api-linked', api: { world_id: 'a', api_key: 'k' } } as never);
    expect(q('[data-role="strand-first"]')).toBeNull();
    expect(chosenTab(W)).toBe('picture');
    answered.mockReturnValue(true);
    draw();
    // It comes late, so it stands under the doors and their line and moves neither.
    expect(q('[data-role="strand-first"]')!.previousElementSibling).toBe(q('[data-role="strand-else"]'));
  });

  it('skipped to the end is not whole; the strand whole asks for a copy', async () => {
    await put('narrative', S);
    await open({ narrative: S, character: null, location: null });
    press('card:character:skip');
    press('card:location:skip');
    expect(q('[data-role="strand-whole"]')).toBeNull();
    expect(q('[data-slot="character"]')!.textContent).toBe('Add a Character');
    expect(keepSafeStrand(W)).toEqual({ story: S, whole: false });
  });
});

describe('from five to three', () => {
  const five = async (): Promise<void> => {
    await put('narrative', S, { name: 'The salt winter', events: [E], protagonist: C });
    await put('narrative', S2, { name: 'The thaw' });
    await put('event', E, { name: 'The Founding', locations: [L] });
    await put('character', C, { name: 'Mara', location: O });
    await put('location', L, { name: 'Grey Harbour' });
    await put('location', O, { name: 'Old Quay' });
    await open({ narrative: S, event: E, location: L });
  };
  const words = 'The strand keeps Mara and Grey Harbour. The Founding and Old Quay stay in the world, but leave the strand.';

  // That a five's own writes leave its mark alone is strand-write.test.ts's: "Hero: the story's protagonist, one
  // field, no mark write" and "Make one for where the hero is now: a Location made, then the hero's location".
  it('a five draws all it has', async () => {
    await five();
    expect([...host.querySelectorAll('[data-box]')].map(b => b.getAttribute('data-box'))).toEqual(['narrative', 'event', 'location', 'character', 'now']);
  });

  it('Use another on the story says what is kept and what leaves, then writes the three', async () => {
    await five();
    q<HTMLButtonElement>('[data-strand-key="narrative:another"]')!.click();
    q<HTMLButtonElement>('[data-strand-key="narrative:pick"]')!.click();
    [...host.querySelectorAll<HTMLElement>('[role="option"]')].find(o => o.textContent === 'The thaw')!.click();
    expect(q('[data-role="strand-promise"]')!.textContent).toBe(`The thaw will be the story in place of The salt winter. ${words}`);
    press('narrative:confirm');
    await settle();
    expect(await mark()).toEqual({ narrative: S2, character: C, location: L });
    expect(cells()).toEqual(['opener', 'character', 'location']);
    expect((await disk(S)).events).toEqual([E]);
  });

  it('its promise lets go once the Character it named is another: what is said is what is written', async () => {
    await five();
    await put('character', D, { name: 'Odile' });
    await refresh();
    draw();
    q<HTMLButtonElement>('[data-strand-key="narrative:another"]')!.click();
    q<HTMLButtonElement>('[data-strand-key="narrative:pick"]')!.click();
    [...host.querySelectorAll<HTMLElement>('[role="option"]')].find(o => o.textContent === 'The thaw')!.click();
    expect(q('[data-role="strand-promise"]')!.textContent).toContain('The strand keeps Mara');
    await store.updateElement(S, { protagonist: D } as Partial<Element>);
    await refresh();
    draw();
    expect(q('[data-role="strand-promise"]')).toBeNull();
    expect(await mark()).toEqual({ narrative: S, event: E, location: L });
  });

  it('whatever moved between the two presses, the second writes whom the line on screen names', async () => {
    await five();
    await put('character', D, { name: 'Odile' });
    await refresh();
    draw();
    const choose = () => {
      q<HTMLButtonElement>('[data-strand-key="narrative:another"]')!.click();
      q<HTMLButtonElement>('[data-strand-key="narrative:pick"]')!.click();
      [...host.querySelectorAll<HTMLElement>('[role="option"]')].find(o => o.textContent === 'The thaw')!.click();
    };
    choose();
    await store.updateElement(S, { protagonist: D } as Partial<Element>);
    await store.updateElement(E, { locations: [] } as Partial<Element>);
    await refresh();
    draw();
    // The line may have gone with what it said: then it is asked again.
    if (!q('[data-role="strand-promise"]')) choose();
    const line = q('[data-role="strand-promise"]')!.textContent!;
    expect(line).toContain('The strand keeps Odile.');
    press('narrative:confirm');
    await settle();
    expect(await mark()).toEqual({ narrative: S2, character: D, location: null });
  });

  it('both stories stand apart in its first sentence where they read right to left', async () => {
    await five();
    const [was, next] = ['\u05D7\u05D5\u05E8\u05E3', '\u05D4\u05E4\u05E9\u05E8\u05D4'];
    await store.updateElement(S, { name: was } as Partial<Element>);
    await store.updateElement(S2, { name: next } as Partial<Element>);
    await refresh();
    draw();
    q<HTMLButtonElement>('[data-strand-key="narrative:another"]')!.click();
    q<HTMLButtonElement>('[data-strand-key="narrative:pick"]')!.click();
    [...host.querySelectorAll<HTMLElement>('[role="option"]')].find(o => o.textContent === next)!.click();
    expect(q('[data-role="strand-promise"]')!.textContent).toBe(`\u2068${next}\u2069 will be the story in place of \u2068${was}\u2069. ${words}`);
  });

  it('from a page: said before the second press; an Event\'s page offers it too, and a three keeps its other two', async () => {
    vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    await five();
    const el = (id: string) => getState().data.elements.find(e => e.id === id)!;
    const page = document.createElement('div');
    document.body.appendChild(page);
    page.appendChild(buildPageStrandOffer(el(S2), W)!);
    page.querySelector<HTMLButtonElement>('[data-action="strand-make"]')!.click();
    expect(page.querySelector('[data-role="strand-make-promise"]')!.textContent).toBe(words);
    expect(await mark()).toEqual({ narrative: S, event: E, location: L });
    page.querySelector<HTMLButtonElement>('[data-action="strand-make-confirm"]')!.click();
    await settle();
    expect(await mark()).toEqual({ narrative: S2, character: C, location: L });
    // Now a three: an Event's page names whom it replaces, and one press does it.
    expect(strandOfferFor(el(E), W)).toEqual({ kind: 'make', instead: 'The thaw', lines: [] });
    page.innerHTML = '';
    page.appendChild(buildPageStrandOffer(el(E), W)!);
    page.querySelector<HTMLButtonElement>('[data-action="strand-make"]')!.click();
    await settle();
    expect(await mark()).toEqual({ event: E, character: C, location: L });
    expect(strandOfferFor(el(E), W)).toEqual({ kind: 'is' });
  });

  it('from the writing room\'s bar: a dialog says it, and closing it changes nothing', async () => {
    vi.spyOn(toastManager, 'show').mockImplementation(() => {});
    await five();
    const bar = document.createElement('div');
    document.body.appendChild(bar);
    bar.appendChild(buildBarStrandOffer(getState().data.elements.find(e => e.id === S2)!, W)!);
    const dialog = () => document.querySelector<HTMLElement>('[data-modal="strand-change"]');
    bar.querySelector('button')!.click();
    expect([...dialog()!.querySelectorAll('.atlas-modal-hint')].map(p => p.textContent).join(' ')).toBe(words);
    dialog()!.querySelector<HTMLButtonElement>('[data-action="cancel"]')!.click();
    await settle();
    expect(await mark()).toEqual({ narrative: S, event: E, location: L });
    bar.querySelector('button')!.click();
    dialog()!.querySelector<HTMLButtonElement>('[data-action="go-on"]')!.click();
    await settle();
    expect(await mark()).toEqual({ narrative: S2, character: C, location: L });
  });
});

describe('the frame beside the story', () => {
  it('a three: its Character and its Location, an empty one picked on Home', async () => {
    await put('narrative', S);
    await put('character', C, { name: 'Mara', location: O });
    await put('location', O);
    await open({ narrative: S, character: C, location: null });
    const frame = buildStrandFrame(getState().data.elements.find(e => e.id === S)!)!;
    expect([...frame.querySelectorAll('.atlas-context-strand-word')].map(w => w.textContent)).toEqual(['Character', 'Location']);
    expect(frame.querySelector('[data-slot="character"]')!.textContent).toContain('Mara');
    expect(frame.querySelector('[data-slot="location"] [data-action="strand-pick-on-home"]')).not.toBeNull();
    press('card:location:skip');
    openStrandTab(W, 'location');
    draw();
    expect(asked()).toBe('location');
    expect(document.activeElement).toBe(card().querySelector('[data-field="name"]'));
  });

  it('who may not choose is not told a slot is empty: it may be an element they may not see', async () => {
    await put('narrative', S);
    await put('location', O, { name: 'Old Quay' });
    await open({ narrative: S, character: null, location: O }, {}, { exported_as: { kind: 'member', role: 'contributor' } });
    const frame = buildStrandFrame(getState().data.elements.find(e => e.id === S)!)!;
    expect([...frame.querySelectorAll('[data-slot]')].map(r => r.getAttribute('data-slot'))).toEqual(['location']);
    expect(frame.textContent).not.toContain('Empty');
  });
});
