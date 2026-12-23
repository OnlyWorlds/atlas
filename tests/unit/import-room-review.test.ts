/**
 * The Data room's review of an import, mounted: where it goes by default, the three choices for what the
 * world already holds, and what its row of counts says and names before the press.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountImportRoom } from '../../src/middle/import-room';
import { markBringInAsWorld } from '../../src/core/bring-in-intent';
import { getState, patchSlice } from '../../src/core/state';
import { ToastManager } from '../../src/ui/toast-manager';
import type { Element } from '../../src/core/types';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OSTE = [
  { id: id(1), type: 'character', name: 'Anselm Rook', background: 'Miller at Oste.', friends: [id(2)] },
  { id: id(2), type: 'character', name: 'Bette Lund' },
] as unknown as Element[];
const SECOND = { Character: [
  { name: 'Anselm Rook', motivations: 'Wants the mill back.', friends: ['Cass Hale'] },
  { name: 'Cass Hale', friends: ['Bette Lund'] },
] };

let room: HTMLElement;
let unmount: () => void;

function open(elements: Element[] | null, entry: Record<string, unknown> = {}): void {
  const world = { id: 'w', name: 'Oste', ...entry };
  patchSlice('registry', { ...getState().registry, worlds: elements ? [world] : [] } as never);
  patchSlice('active', (elements ? { worldId: 'w', meta: { id: 'w', name: 'Oste' }, opened: true } : null) as never);
  patchSlice('data', { elements: elements ?? [], loading: false } as never);
}
function mount(): void {
  room = document.createElement('div');
  document.body.appendChild(room);
  unmount = mountImportRoom(room, new ToastManager());
}
function load(payload: unknown): void {
  room.querySelector<HTMLTextAreaElement>('[data-role="paste"]')!.value = JSON.stringify(payload);
  room.querySelector<HTMLElement>('[data-action="load"]')!.click();
}
const words = (sel: string): string[] => [...room.querySelectorAll<HTMLElement>(sel)].map(e => e.textContent!.replace(/\s+/g, ' ').trim());
const modes = () => [...room.querySelectorAll<HTMLInputElement>('input[name="imp-mode"]')].map(i => `${i.checked ? '(x) ' : ''}${i.value}`);
const stats = () => words('.atlas-import-stat').map(s => s.replace(/expand_(more|less)$/, ''));
const choose = (value: string): void => { const i = room.querySelector<HTMLInputElement>(`input[value="${value}"]`)!; i.checked = true; i.dispatchEvent(new Event('change', { bubbles: true })); };

beforeEach(() => { window.location.hash = ''; });
afterEach(() => { unmount(); document.body.innerHTML = ''; open(null); });

describe('where an import goes', () => {
  it('a second batch goes into the open world first, also for a person who came to bring in a world', () => {
    open(OSTE); markBringInAsWorld(); mount();
    load(SECOND);
    expect(modes()).toEqual(['(x) merge', 'new']);
    expect(words('[data-action="import"]')).toEqual(['Merge into Oste']);
  });

  it('so does a World block that carries no id, when one of its elements is known here', () => {
    open(OSTE); mount();
    load({ World: { name: 'Second' }, ...SECOND });
    expect(modes()).toEqual(['(x) merge', 'new']);
  });

  it('with no match, as before: a world is new, and so is a list for a person who came to bring in a world', () => {
    open(OSTE); markBringInAsWorld(); mount();
    load({ Character: [{ name: 'Dirk' }] });
    expect(modes()).toEqual(['merge', '(x) new']);
    load({ World: { name: 'Else' }, Character: [{ name: 'Dirk' }] });
    expect(modes()).toEqual(['(x) new', 'merge']);
  });

  it('a world with an id of its own stays a world of its own, whatever names it shares', () => {
    open(OSTE); mount();
    load({ World: { id: id(90), name: 'Else' }, ...SECOND });
    expect(modes()).toEqual(['(x) new', 'merge']);
  });

  it('a view-only world is never the first choice', () => {
    open(OSTE, { api: { read_only: true, world_id: 'x', api_key: 'y' } }); mount();
    load({ World: { name: 'Second' }, ...SECOND });
    expect(modes()).toEqual(['(x) new', 'merge']);
  });

  it('the open world read only after the paste: the choice follows, unless the person made one', () => {
    open([]); patchSlice('data', { elements: [], loading: true } as never); mount();
    load({ World: { name: 'Second' }, ...SECOND });
    expect(modes()).toEqual(['(x) new', 'merge']);
    patchSlice('data', { elements: OSTE, loading: false } as never);
    expect(modes()).toEqual(['(x) merge', 'new']);
    choose('new');
    patchSlice('data', { elements: OSTE, loading: true } as never);
    patchSlice('data', { elements: [...OSTE], loading: false } as never);
    expect(modes()).toContain('(x) new');
  });
});

describe('the new world\'s name', () => {
  const nameField = () => room.querySelector<HTMLInputElement>('[data-role="world-name"]')!;
  const type = (value: string) => { nameField().value = value; nameField().dispatchEvent(new Event('input', { bubbles: true })); };
  const story = (...names: string[]) => ({ Character: [{ name: 'Maren' }], Narrative: names.map(name => ({ name })) });
  beforeEach(() => { open(null); mount(); });

  it('its one story\'s name; with none or several, the plain word; its own name first', () => {
    load(story('A Winter at Kelp House'));
    expect(nameField().value).toBe('A Winter at Kelp House');
    load(story());
    expect(nameField().value).toBe('Imported world');
    load(story('One', 'Two'));
    expect(nameField().value).toBe('Imported world');
    load({ World: { name: 'Kelp' }, ...story('A Winter at Kelp House') });
    expect(nameField().value).toBe('Kelp');
    load({ World: { description: 'No name here.' }, ...story('A Winter at Kelp House') });
    expect(nameField().value).toBe('A Winter at Kelp House');
  });

  it('a name the person typed stays through another load, until Clear', () => {
    load(story('A Winter at Kelp House'));
    type('Mine');
    load(story('Another'));
    expect(nameField().value).toBe('Mine');
    room.querySelector<HTMLElement>('[data-action="clear"]')!.click();
    load(story('Another'));
    expect(nameField().value).toBe('Another');
  });
});

describe('what happens to the ones already there', () => {
  beforeEach(() => { open(OSTE); mount(); load(SECOND); });

  it('three choices, Add to what\'s there first and chosen', () => {
    expect(words('[data-role="conflict"] label')).toEqual([
      "Add to what's thereFills what is empty and joins lists. Where both say something, yours stays.",
      'Keep mineLeaves them as they are.',
      'Overwrite with importedReplaces each field the import has, lists of links too.',
    ]);
    expect(room.querySelector<HTMLInputElement>('input[name="imp-conflict"]:checked')!.value).toBe('add');
  });

  it('the counts say each before the press', () => {
    expect(stats()).toEqual(['1 create', '1 added to']);
    choose('skip');
    expect(stats()).toEqual(['1 create', '1 skip, with 2 new things in it']);
    choose('overwrite');
    expect(stats()).toEqual(['1 create', '1 update']);
  });

  it('a choice made from the keyboard keeps the keyboard', () => {
    room.querySelector<HTMLInputElement>('input[value="skip"]')!.focus();
    choose('skip');
    expect((document.activeElement as HTMLInputElement).value).toBe('skip');
  });

  it('what stays as yours is counted, and its names are words on the page, not a tooltip', () => {
    load({ World: { description: 'x' }, Character: [
      { name: 'Anselm Rook', background: 'Baker.' }, { name: 'Bette Lund', description: 'New.' },
    ] });
    expect(stats()).toEqual(['0 create', '1 added to', "the world's description filled in", '1 unchanged', '1 text left as yours']);
    expect(room.querySelector('[data-role="left"]')).toBeNull();
    const press = () => room.querySelector<HTMLButtonElement>('[data-action="left"]')!;
    expect(press().getAttribute('aria-expanded')).toBe('false');
    press().focus();
    press().click();
    expect(words('[data-role="left"] li')).toEqual(['Anselm Rook: background']);
    expect(press().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(press());
  });

  it('one word for what stays: values as soon as one is no text', () => {
    patchSlice('data', { elements: [{ ...OSTE[0], birth_date: 3 }, OSTE[1]], loading: false } as never);
    load({ Character: [{ name: 'Anselm Rook', background: '<b>Baker</b>', birth_date: 4 }] });
    expect(stats()).toContain('2 values left as yours');
  });
});
