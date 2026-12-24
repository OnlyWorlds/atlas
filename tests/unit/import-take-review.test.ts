/**
 * "Values left as yours", opened: both texts of each, a tick to take the new one, one press for all, and
 * the numbers that follow each tick, in the counts, on the button and beside each name. Nothing here is
 * written before Import.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountImportRoom } from '../../src/middle/import-room';
import { getState, patchSlice } from '../../src/core/state';
import { ToastManager } from '../../src/ui/toast-manager';
import type { Element } from '../../src/core/types';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const el = (n: number, type: string, name: string, rest: Record<string, unknown> = {}): Element => ({ id: id(n), type, name, ...rest }) as unknown as Element;
const HELD = [
  el(1, 'character', 'Imke', { description: 'She does not know who mends the nets at the mill.', birthplace: id(3) }),
  el(2, 'object', 'The loom', { description: 'It runs all night.' }),
  el(3, 'location', 'Tarn'), el(4, 'location', 'Vale'),
];
const EVENING = {
  Character: [{ name: 'Imke', description: 'She knows who mends the nets at the mill.', birthplace: 'Vale', reputation: 'Stubborn.' }],
  Object: [{ name: 'The loom', description: 'Since Sunday nobody works there.' }],
};

let room: HTMLElement;
let unmount: () => void;
function open(elements: Element[] | null, entry: Record<string, unknown> = {}, meta: Record<string, unknown> = {}): void {
  patchSlice('registry', { ...getState().registry, worlds: elements ? [{ id: 'w', name: 'Lowfield', ...entry }] : [] } as never);
  patchSlice('active', (elements ? { worldId: 'w', meta: { id: 'w', name: 'Lowfield', ...meta }, opened: true } : null) as never);
  patchSlice('data', { elements: elements ?? [], loading: false } as never);
}
function load(payload: unknown): void {
  room.querySelector<HTMLTextAreaElement>('[data-role="paste"]')!.value = JSON.stringify(payload);
  room.querySelector<HTMLElement>('[data-action="load"]')!.click();
}
const flat = (e: Element | HTMLElement): string => (e as HTMLElement).textContent!.replace(/\s+/g, ' ').trim();
const words = (sel: string): string[] => [...room.querySelectorAll<HTMLElement>(sel)].map(flat);
const stats = () => words('.atlas-import-stat').map(s => s.replace(/ ?expand_(more|less)$/, ''));
const press = (sel: string): void => room.querySelector<HTMLElement>(sel)!.click();
const pairs = () => [...room.querySelectorAll<HTMLElement>('[data-pair]')];
const pair = (head: string): HTMLElement => pairs().find(p => flat(p.querySelector<HTMLElement>('.atlas-import-pair-head')!) === head)!;
const box = (head: string) => pair(head).querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const side = (head: string, which: 'mine' | 'theirs') => pair(head).querySelector<HTMLElement>(`[data-side="${which}"]`)!;
const importWords = () => words('[data-action="import"]')[0];

beforeEach(() => {
  window.location.hash = '';
  open(HELD);
  room = document.createElement('div');
  document.body.appendChild(room);
  unmount = mountImportRoom(room, new ToastManager());
});
afterEach(() => { unmount(); document.body.innerHTML = ''; open(null); });

describe('what stays as yours, opened', () => {
  beforeEach(() => { load(EVENING); press('[data-action="left"]'); });

  it('each with both texts, each said to be that, and a tick that is off', () => {
    expect(stats()).toEqual(['0 create', '1 added to', '1 unchanged', '3 values left as yours']);
    expect(pairs().map(p => flat(p.querySelector<HTMLElement>('.atlas-import-pair-head')!))).toEqual(['Imke: description', 'Imke: birthplace', 'The loom: description']);
    expect(words('[data-pair] dt')).toEqual(['Yours', 'New', 'Yours', 'New', 'Yours', 'New']);
    expect([flat(side('The loom: description', 'mine')), flat(side('The loom: description', 'theirs'))]).toEqual(['It runs all night.', 'Since Sunday nobody works there.']);
    // A link by its name, never as an id.
    expect([flat(side('Imke: birthplace', 'mine')), flat(side('Imke: birthplace', 'theirs'))]).toEqual(['Tarn', 'Vale']);
    expect(pairs().map(p => p.querySelector<HTMLInputElement>('input')!.checked)).toEqual([false, false, false]);
    expect(words('[data-pair] label')).toEqual(['Take the new one', 'Take the new one', 'Take the new one']);
    expect(importWords()).toBe('Merge into Lowfield');
  });

  it('a few words that differ stand out in both; two other texts are not marked', () => {
    expect(words('[data-pair] mark')).toEqual(['does not know', 'knows']);
  });

  it('the counts, the button and the names follow each tick, and the keyboard stays on it', () => {
    press('[data-open-type="character"]');
    press('[data-open-name="character:0"]');
    expect(words('.atlas-import-name-says')).toEqual(['1 added, 2 left as yours']);
    const b = box('Imke: description');
    b.focus();
    b.click();
    expect(stats()).toEqual(['0 create', '1 added to', '1 unchanged', '1 new taken', '2 values left as yours']);
    expect(importWords()).toBe('Merge into Lowfield and take 1 new');
    expect(words('.atlas-import-name-says')).toEqual(['1 added, 1 new taken, 1 left as yours']);
    expect(words('.atlas-import-one-row')[0]).toBe('DescriptionShe knows who mends the nets at the mill.Taken instead of yours: She does not know who mends the nets at the mill.');
    expect(document.activeElement).toBe(box('Imke: description'));
    box('The loom: description').click();
    expect(stats()).toEqual(['0 create', '2 added to', '2 new taken', '1 value left as yours']);
    box('Imke: description').click();
    expect(stats()).toEqual(['0 create', '2 added to', '1 new taken', '2 values left as yours']);
  });

  it('one press takes all, and then keeps all', () => {
    const all = () => room.querySelector<HTMLElement>('[data-action="take-all"]')!;
    expect(flat(all())).toBe('Take all the new ones');
    all().focus();
    all().click();
    expect(flat(all())).toBe('Keep all of yours');
    expect(document.activeElement).toBe(all());
    expect(stats()).toEqual(['0 create', '2 added to', '3 new taken', '0 values left as yours']);
    expect(pairs().every(p => p.querySelector<HTMLInputElement>('input')!.checked)).toBe(true);
    box('Imke: birthplace').click();
    expect(flat(all())).toBe('Take all the new ones');
    all().click();
    all().click();
    expect(stats()).toEqual(['0 create', '1 added to', '1 unchanged', '3 values left as yours']);
  });

  it('a tick is kept while the review is drawn anew, falls with the text it was for, and goes with another load', () => {
    box('Imke: description').click();
    box('The loom: description').click();
    press('[data-open-type="object"]');
    for (const value of ['skip', 'add']) {
      const i = room.querySelector<HTMLInputElement>(`input[value="${value}"]`)!;
      i.checked = true; i.dispatchEvent(new Event('change', { bubbles: true }));
      if (value === 'skip') expect(room.querySelector('[data-pair]')).toBeNull();
    }
    expect(stats()).toContain('2 new taken');
    // Somebody else writes: another element first, then one of the two.
    patchSlice('data', { elements: [...HELD, el(5, 'character', 'Joss')], loading: false } as never);
    expect(stats()).toContain('2 new taken');
    patchSlice('data', { elements: HELD.map(e => (e.name === 'The loom' ? { ...e, description: 'It runs by day.' } : e)), loading: false } as never);
    expect(stats()).toContain('1 new taken');
    expect(box('The loom: description').checked).toBe(false);
    expect(flat(side('The loom: description', 'mine'))).toBe('It runs by day.');
    load(EVENING);
    expect(stats()).toContain('3 values left as yours');
  });
});

describe('a tick never stands where nothing may be taken', () => {
  const HIDDEN = { Character: [{ name: 'Imke', description: 'The traitor.', hidden: true }] };
  it('those are plain lines, with their reason, and no text of a hidden record', () => {
    open([el(1, 'character', 'Imke', { description: 'A weaver.', birth_date: 3 })], {}, { time_basic_unit: 'Day' });
    load({ World: { time_basic_unit: 'Year' }, ...HIDDEN });
    press('[data-action="left"]');
    expect(words('#imp-left li')).toEqual(['Imke: description (hidden in this import), hidden (who sees it stays as it is)', 'Lowfield: calendar (a calendar that is here stays)']);
    expect(room.querySelector('#imp-left input')).toBeNull();
    expect(room.querySelector('[data-action="take-all"]')).toBeNull();
    expect(room.querySelector('#imp-left')!.textContent).not.toContain('traitor');
  });

  it('a view-only world: the lines, and nothing to tick', () => {
    open(HELD, { api: { read_only: true, world_id: 'x', api_key: 'y' } });
    load(EVENING);
    const merge = room.querySelector<HTMLInputElement>('input[value="merge"]')!;
    merge.checked = true; merge.dispatchEvent(new Event('change', { bubbles: true }));
    press('[data-action="left"]');
    expect(words('#imp-left li')).toEqual(['Imke: description, birthplace', 'The loom: description']);
    expect(room.querySelector('#imp-left input')).toBeNull();
  });
});

describe('what the page draws of a text', () => {
  it('a text is text, in the name, in both texts and in the words that stand out', () => {
    const bad = '<img src=x onerror=alert(1)>';
    open([el(1, 'character', `Imke ${bad}`, { description: `one two three four "five" ${bad} six`, x_list: ['a', bad] })]);
    load({ Character: [{ name: `Imke ${bad}`, description: `one two three four "five" <b>${bad}</b> six`, x_list: [bad] }] });
    press('[data-action="left"]');
    expect(room.querySelector('#imp-left img, #imp-left b')).toBeNull();
    expect(flat(pairs()[0].querySelector<HTMLElement>('.atlas-import-pair-head')!)).toBe(`Imke ${bad}: description`);
    expect(words('[data-pair] mark').join(' ')).toContain('<b><img');
  });

  it('a link in a text reads as its words, and a list that is not joined as its values: no id', () => {
    open([...HELD, el(5, 'character', 'Joss', { description: `Lives in [Tarn](ow://location/${id(3)}).`, x_seen: [id(3), 'the mill'], x_card: { at: id(4) } })]);
    load({ Character: [{ name: 'Joss', description: `Lives in [Vale](ow://location/${id(4)}).`, x_seen: [id(4)], x_card: { at: id(3) } }] });
    press('[data-action="left"]');
    expect(flat(side('Joss: description', 'mine'))).toBe('Lives in Tarn.');
    expect(flat(side('Joss: description', 'theirs'))).toBe('Lives in Vale.');
    expect(flat(side('Joss: seen', 'mine'))).toBe('Tarn, the mill');
    expect(room.querySelector('#imp-left')!.textContent).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
  });

  it('short ones first; a long one is cut, begins near what differs, and a press brings the rest', () => {
    const long = 'The road goes on past the lake and the mill. '.repeat(30);
    open([el(1, 'character', 'Imke', { description: `${long}She does not know.`, background: 'Weaver.' })]);
    load({ Character: [{ name: 'Imke', description: `${long}She knows.`, background: 'Miller.' }] });
    press('[data-action="left"]');
    expect(pairs().map(p => flat(p.querySelector<HTMLElement>('.atlas-import-pair-head')!))).toEqual(['Imke: background', 'Imke: description']);
    expect(flat(side('Imke: description', 'theirs'))).toMatch(/^….{20,120} She knows\.$/);
    const more = () => pair('Imke: description').querySelector<HTMLButtonElement>('[data-action="pair-whole"]')!;
    expect([flat(more()), more().getAttribute('aria-expanded')]).toEqual(['Show the whole text', 'false']);
    more().focus();
    more().click();
    expect(flat(side('Imke: description', 'theirs'))).toBe(`${long}She knows.`);
    expect([flat(more()), more().getAttribute('aria-expanded')]).toEqual(['Show less', 'true']);
    expect(document.activeElement).toBe(more());
    // The whole text stays open when a tick moves the numbers, and when the review is drawn anew.
    box('Imke: description').click();
    patchSlice('data', { elements: [...getState().data.elements, el(9, 'object', 'x')], loading: false } as never);
    expect(more().getAttribute('aria-expanded')).toBe('true');
  });

  it('a text of a million characters is drawn in part, and at once', () => {
    const huge = 'a'.repeat(1_000_000);
    open([el(1, 'character', 'Imke', { description: huge })]);
    load({ Character: [{ name: 'Imke', description: `${huge}b` }] });
    const t0 = performance.now();
    press('[data-action="left"]');
    press('[data-action="pair-whole"]');
    expect(performance.now() - t0).toBeLessThan(500);
    expect(flat(side('Imke: description', 'theirs'))).toMatch(/980,001 more characters\)$/);
  });

  it('an address cut in two where the drawing ends shows no half of an id', () => {
    const text = `${'a '.repeat(9_990)}[Tarn](ow://location/${id(3)}) and on`;
    open([el(1, 'character', 'Imke', { description: text })]);
    load({ Character: [{ name: 'Imke', description: `${text}.` }] });
    press('[data-action="left"]');
    press('[data-action="pair-whole"]');
    expect(room.querySelector('#imp-left')!.textContent).not.toContain('ow://');
  });

  it('a tick in a large import moves the numbers at once', () => {
    const many = Array.from({ length: 3000 }, (_, k) => el(k + 1, 'character', `Guard ${k}`, { description: `Stands at gate ${k}.`, friends: [id(((k + 1) % 3000) + 1)] }));
    open(many);
    load({ Character: many.slice(0, 1000).map(e => ({ name: e.name, description: 'Sleeps.', background: 'x' })) });
    press('[data-action="left"]');
    const t0 = performance.now();
    box('Guard 0: description').click();
    const took = performance.now() - t0;
    expect(stats()).toContain('1 new taken');
    expect(took).toBeLessThan(1500);
  });

  it('more than are drawn at first: a press for the rest, and one press ticks those too', () => {
    const many = Array.from({ length: 70 }, (_, k) => el(k + 1, 'character', `Guard ${k}`, { description: 'Stands.' }));
    open(many);
    load({ Character: many.map(e => ({ name: e.name, description: 'Sleeps.' })) });
    press('[data-action="left"]');
    expect(pairs()).toHaveLength(50);
    press('[data-action="take-all"]');
    expect(stats()).toEqual(['0 create', '70 added to', '70 new taken', '0 texts left as yours']);
    press('[data-action="pairs-rest"]');
    expect(pairs()).toHaveLength(70);
    expect(pairs().every(p => p.querySelector<HTMLInputElement>('input')!.checked)).toBe(true);
    expect(document.activeElement).toBe(pairs()[50].querySelector('input'));
  });

  it('fields that are one statement are one block', () => {
    open([el(1, 'event', 'The flood', { start_date: 10, end_date: 12 })]);
    load({ Event: [{ name: 'The flood', start_date: 20, end_date: 22 }] });
    press('[data-action="left"]');
    expect(pairs()).toHaveLength(1);
    expect(flat(side('The flood: start date and end date', 'mine'))).toBe('start date 10, end date 12');
    box('The flood: start date and end date').click();
    expect(stats()).toEqual(['0 create', '1 added to', '2 new taken', '0 values left as yours']);
  });

  it('a parent that leads back alone says so, and stays yours', () => {
    open([el(1, 'location', 'Vale'), el(2, 'location', 'Tarn', { parent_location: id(1) }), el(3, 'location', 'Mill', { parent_location: id(2) })]);
    load({ Location: [{ name: 'Tarn', parent_location: 'Mill' }, { name: 'Mill', parent_location: 'Vale' }] });
    press('[data-action="left"]');
    box('Tarn: parent location').click();
    expect(stats()).toContain('2 values left as yours');
    expect(flat(pair('Tarn: parent location').querySelector<HTMLElement>('[data-role="pair-note"]')!)).toBe('As things stand, this would put Tarn under itself, so yours stays.');
    box('Mill: parent location').click();
    expect(stats()).toEqual(['0 create', '2 added to', '2 new taken', '0 values left as yours']);
    expect(pair('Tarn: parent location').querySelector<HTMLElement>('[data-role="pair-note"]')!.hidden).toBe(true);
  });

  it('two records that say two things: the first, and a line that there is another', () => {
    load({ Character: [{ name: 'Imke', description: 'She knows.' }, { name: 'Imke', description: 'She has left.' }] });
    press('[data-action="left"]');
    expect(flat(side('Imke: description', 'theirs'))).toBe('She knows.');
    expect(flat(pair('Imke: description').querySelector<HTMLElement>('[data-role="pair-others"]')!)).toBe('This import says something else here too. This is the first.');
  });
});
