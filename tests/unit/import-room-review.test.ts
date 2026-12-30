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
    for (const World of [{ description: 'No name here.' }, { name: '  oste ' }]) {
      load({ World, ...SECOND });
      expect(modes()).toEqual(['(x) merge', 'new']);
    }
  });

  it('a world of another name is a world of its own, whatever it shares with this one', () => {
    open([...OSTE, { id: id(3), type: 'species', name: 'Human' } as unknown as Element]); mount();
    load({ World: { name: 'Neon Saigon' }, Species: [{ name: 'human' }], Character: [{ name: 'Runner' }] });
    expect(modes()).toEqual(['(x) new', 'merge']);
    expect(words('[data-action="import"]')).toEqual(['Create world']);
  });

  it('counts the types it holds, not the empty lists a saved file carries', () => {
    open(OSTE); mount();
    load({ World: { name: 'Else' }, Character: [{ name: 'Dirk' }, { name: 'Ada' }], Species: [], Location: [{ name: 'Mill' }], Zone: [] });
    expect(words('.atlas-import-summary-meta')).toEqual(['3 elements · 2 types']);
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
    load({ World: { name: 'Oste' }, ...SECOND });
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
      "Add to what's thereFills what is empty and joins lists. Where both say something, yours stays, unless you take the new one.",
      'Keep yoursLeaves them as they are.',
      'Overwrite with importedReplaces each field the import has, lists of links too. One that changes after this review opens stays.',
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
    expect(words('[data-role="left"] .atlas-import-pair-head')).toEqual(['Anselm Rook: background']);
    expect(press().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(press());
  });

  it('six chats in one paste: the person who is there is one, and it says how often the name stands', () => {
    load({ Character: [
      { name: 'Anselm Rook', motivations: 'The mill' }, { name: 'Bette Lund', friends: ['Anselm Rook'] }, { name: 'Anselm Rook' },
      { name: 'Anselm Rook', physicality: 'Tall' }, { name: 'Cass Hale', friends: ['Anselm Rook'] },
    ] });
    expect(words('[data-role="conflict"] .atlas-import-conflict-count')).toEqual(['2 already exist in this world']);
    expect(stats()).toEqual(['1 create', '2 added to']);
    expect(words('[data-role="said"] li')).toEqual(['Anselm Rook stands 3 times in this import']);
    room.querySelector<HTMLElement>('[data-open-type="character"]')!.click();
    expect(words('.atlas-import-name-says')).toEqual(['1 added', '1 added', 'unchanged', '1 added', 'new']);
    // What points at the one person stands under each record of them.
    for (const at of [0, 3]) {
      room.querySelector<HTMLElement>(`[data-open-name="character:${at}"]`)!.click();
      expect(words(`#imp-one-character-${at} [data-role="linked-from"]`)[0]).toContain('Bette Lund (Character), Cass Hale (Character)');
    }
    choose('new');
    expect(words('[data-role="said"] li')).toEqual(['Anselm Rook stands 3 times in this import']);
  });

  it('a name two elements here answer to: said, with what stays out, before the press', () => {
    const rook = { type: 'character', name: 'Rook' };
    patchSlice('data', { elements: [...OSTE, { ...rook, id: id(3) }, { ...rook, id: id(4) }], loading: false } as never);
    load({ Character: [{ name: 'Rook', motivations: 'x' }, { name: 'Bette Lund', friends: ['Rook', '11111111-1111-4111-8111-111111111111'], rivals: ['Nobody'] }] });
    expect(words('[data-role="said"] li')).toEqual(['Rook: two of this name are here, so nothing is added']);
    expect(stats()).toEqual(['0 create', '1 unchanged', '3 links dropped']);
    expect(room.querySelector('[data-role="dropped"]')).toBeNull();
    room.querySelector<HTMLElement>('[data-action="dropped"]')!.click();
    expect(words('[data-role="dropped"] li')).toEqual([
      'Bette Lund: friends, Rook (more than one of this name here)',
      'Bette Lund: friends, an id that no element here has',
      'Bette Lund: rivals, Nobody (not found)',
    ]);
    room.querySelector<HTMLElement>('[data-open-type="character"]')!.click();
    expect(words('.atlas-import-name-says')).toEqual(['left out', 'unchanged']);
    room.querySelector<HTMLElement>('[data-open-name="character:1"]')!.click();
    expect(words('#imp-one-character-1 .atlas-import-one-row')[0]).toBe('FriendsRook (more than one here, left out), (missing element), left out');
    choose('overwrite');
    expect(words('[data-role="said"] li')).toEqual(['Rook: two of this name are here, so nothing is overwritten']);
    choose('skip');
    expect(room.querySelector('[data-role="said"]')).toBeNull();
  });

  it('a contributor: what others made takes nothing, and one line says how many and why', () => {
    open(OSTE.map(e => ({ ...e, created_by: e.id === id(1) ? null : 'm2' })) as unknown as Element[], { api: { member_role: 'contributor', membership: 'm2' } });
    load({ World: { description: 'A mill town.' }, Character: [...SECOND.Character, { name: 'Bette Lund', motivations: 'y' }] });
    expect(words('[data-role="conflict"] .atlas-import-conflict-count')).toEqual(['2 already exist in this world']);
    expect(stats()).toEqual(['1 create', '1 added to']);
    expect(words('[data-role="said"] li')).toEqual([
      '1 of these was made by others, and here you may change only what you made, so nothing is added there',
      "Only the world's owner may change its own details, so they stay as they are",
    ]);
    room.querySelector<HTMLElement>('[data-open-type="character"]')!.click();
    expect(words('.atlas-import-name-says')).toEqual(['made by others', 'new', '1 added']);
  });

  it('a record marked hidden or proposed: said, and beside its name', () => {
    load({ Character: [{ name: 'Anselm Rook', mentality: 'The traitor.', hidden: true }, { name: 'Bette Lund', motivations: 'x', hidden: true }, { name: 'Bette Lund', background: 'y' }] });
    expect(words('[data-role="conflict"] .atlas-import-conflict-count')).toEqual(['2 already exist in this world']);
    expect(stats()).toEqual(['0 create', '1 added to']);
    expect(words('[data-role="said"] li')).toEqual([
      'Anselm Rook is hidden in this import, so nothing is added',
      'Bette Lund is hidden in one record of this import, so nothing is added from it',
      'Bette Lund stands 2 times in this import',
    ]);
    room.querySelector<HTMLElement>('[data-open-type="character"]')!.click();
    expect(words('.atlas-import-name-says')).toEqual(['hidden, left out', 'hidden, left out', '1 added']);
  });

  it('dates of another calendar, and a link to an element of another type: said', () => {
    patchSlice('active', { worldId: 'w', meta: { id: 'w', name: 'Oste', time_basic_unit: 'Year' }, opened: true } as never);
    patchSlice('data', { elements: [...OSTE, { id: id(3), type: 'location', name: 'Lund' }], loading: false } as never);
    load({ World: { time_basic_unit: 'Day' }, Character: [{ name: 'Bette Lund', birth_date: 113880, friends: [id(3)] }] });
    expect(words('[data-role="said"] li')).toEqual(["Their dates are counted in another calendar than this world's"]);
    expect(words('.atlas-import-issue-line')).toEqual([`"${id(3)}" is a Location, and "friends" takes a Character; the link is left out`]);
    room.querySelector<HTMLElement>('[data-action="dropped"]')!.click();
    expect(words('[data-role="dropped"] li')).toEqual(['Bette Lund: friends, Lund (a Location)']);
    room.querySelector<HTMLElement>('[data-open-type="character"]')!.click();
    room.querySelector<HTMLElement>('[data-open-name="character:0"]')!.click();
    expect(words('#imp-one-character-0 .atlas-import-one-row')).toContain('FriendsLund (a Location, left out)');
  });

  it('a new element whose link has to guess between two says so', () => {
    const rook = { type: 'character', name: 'Rook' };
    patchSlice('data', { elements: [...OSTE, { ...rook, id: id(3) }, { ...rook, id: id(4) }], loading: false } as never);
    load({ Character: [{ name: 'Cass Hale', friends: ['Rook', 'Bette Lund'] }] });
    room.querySelector<HTMLElement>('[data-open-type="character"]')!.click();
    room.querySelector<HTMLElement>('[data-open-name="character:0"]')!.click();
    expect(words('#imp-one-character-0 .atlas-import-one-row')).toEqual(['FriendsRook (one of two here), Bette Lund']);
  });

  it('a calendar left out because dates stand here says why', () => {
    patchSlice('data', { elements: [{ ...OSTE[0], birth_date: 312 }, OSTE[1]], loading: false } as never);
    load({ World: { time_basic_unit: 'Day' }, Character: [{ name: 'Bette Lund' }] });
    room.querySelector<HTMLElement>('[data-action="left"]')!.click();
    expect(words('[data-role="left"] li')).toEqual(['Oste: calendar (dates here were written without it)']);
  });

  it("the open world's name stands in a run of its own", () => {
    expect([...room.querySelectorAll('[data-role="mode"] bdi, [data-action="import"] bdi')].map(b => b.textContent)).toEqual(['Oste', 'Oste']);
  });

  it('many such lines: the first five, and a press for the rest; a name is text', () => {
    const names = ['<b>A</b>', 'B', 'C', 'D', 'E', 'F', 'G'];
    load({ Character: names.flatMap(name => [{ name }, { name }]) });
    expect(words('[data-role="said"] li')).toHaveLength(6);
    room.querySelector<HTMLElement>('[data-action="said-rest"]')!.click();
    expect(words('[data-role="said"] li')).toEqual(names.map(n => `${n} stands 2 times in this import`));
    expect(room.querySelector('[data-role="said"] b')).toBeNull();
  });

  it('one word for what stays: values as soon as one is no text', () => {
    patchSlice('data', { elements: [{ ...OSTE[0], birth_date: 3 }, OSTE[1]], loading: false } as never);
    load({ Character: [{ name: 'Anselm Rook', background: '<b>Baker</b>', birth_date: 4 }] });
    expect(stats()).toContain('2 values left as yours');
  });
});
