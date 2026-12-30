/** New stands on the type made last in this world, for this visit: a row of Locations asks for the type once. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ElementCreateModal, type ElementCreateOptions } from '../../src/ui/element-create-modal';
import { patchSlice } from '../../src/core/state';
import { setActiveStore } from '../../src/core/active-store';
import { setDefaultCreateTypePref } from '../../src/core/ui-prefs';

const toasts = { error: vi.fn(), success: vi.fn(), info: vi.fn() };
const createElement = vi.fn(async (type: string, data: { name: string }) => ({ id: `new-${createElement.mock.calls.length}`, type, name: data.name }));
let world = 0;
const enter = (id: string): void => {
  patchSlice('active', { worldId: id } as never);
  setActiveStore({ createElement, listElements: vi.fn(async () => []) } as never);
};
const dialog = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-modal="create-element"]');
function open(opts: ElementCreateOptions = {}) {
  new ElementCreateModal(toasts as never, { suppressNavigate: true, suppressToast: true, ...opts }).open();
  const panel = dialog()!;
  const line = panel.querySelector<HTMLElement>('[data-role="type-from-filter"]')!;
  return {
    title: () => panel.querySelector('.atlas-modal-title')!.firstChild!.textContent,
    type: (text: string) => {
      const field = panel.querySelector<HTMLInputElement>('input[name="element-type"]')!;
      field.value = text;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    },
    stands: () => panel.querySelector('.atlas-create-type-btn.active')?.getAttribute('data-type') ?? null,
    says: () => (line.hidden ? null : line.textContent),
    pick: (t: string) => panel.querySelector<HTMLButtonElement>(`.atlas-create-type-btn[data-type="${t}"]`)!.click(),
    make: async (name: string) => {
      panel.querySelector<HTMLInputElement>('input[name="element-name"]')!.value = name;
      panel.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await vi.waitFor(() => expect(dialog()).toBeNull());
    },
    leave: () => panel.querySelector<HTMLButtonElement>('[data-action="cancel"]')!.click(),
  };
}
const stands = (opts?: ElementCreateOptions): string | null => { const d = open(opts); const t = d.stands(); d.leave(); return t; };
const make = async (type: string, opts?: ElementCreateOptions): Promise<void> => { const d = open(opts); d.pick(type); await d.make('Beck Side'); };

beforeEach(() => { localStorage.clear(); createElement.mockClear(); enter(`w${++world}`); });
afterEach(() => { document.body.innerHTML = ''; setActiveStore(null); });

it('a world\'s own word for a type is printed as the world writes it', () => {
  patchSlice('active', { worldId: 'named', meta: { x_names: { version: 1, types: { character: { one: 'eMployee' } } } } } as never);
  const d = open();
  expect(d.title()).toBe('New eMployee');
  d.leave();
});

describe('opened with no type yet', () => {
  it('no type is lit and Create waits; Enter in the name goes to the types and makes nothing; a type picked, it is as always', async () => {
    const d = open({ noTypeYet: true });
    await Promise.resolve();
    const panel = dialog()!;
    const name = panel.querySelector<HTMLInputElement>('input[name="element-name"]')!;
    const field = panel.querySelector<HTMLInputElement>('input[name="element-type"]')!;
    const create = panel.querySelector<HTMLButtonElement>('[data-action="create"]')!;
    const hint = panel.querySelector<HTMLElement>('[data-role="type-hint"]')!;
    expect([d.stands(), d.title(), field.value, create.disabled, document.activeElement === name]).toEqual([null, 'New element', '', true, true]);
    // Nothing is wrong yet: the line that asks is no warning.
    expect([hint.textContent, hint.hidden, hint.classList.contains('atlas-modal-hint-warn')]).toEqual(['Pick a type below.', false, false]);
    name.value = 'The brass key';
    const enterKey = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    name.dispatchEvent(enterKey);
    expect([enterKey.defaultPrevented, document.activeElement === field]).toEqual([true, true]);
    expect(createElement).not.toHaveBeenCalled();
    // Words that name no type are a mistake to point at, as ever.
    d.type('zzz');
    expect([hint.textContent, hint.classList.contains('atlas-modal-hint-warn')]).toEqual(['No type called "zzz". Pick one below.', true]);
    d.pick('object');
    expect([d.stands(), d.title(), create.disabled, hint.hidden]).toEqual(['object', 'New Object', false, true]);
    await d.make('The brass key');
    expect(createElement.mock.calls.map(c => [c[0], c[1].name])).toEqual([['object', 'The brass key']]);
    // The next New stands on it, as after any other.
    expect(stands()).toBe('object');
  });
});

describe('New and the type made last', () => {
  it('starts on the setting, then stays on what was made; the title names the type that is lit', async () => {
    const first = open();
    expect([first.stands(), first.title(), first.says()]).toEqual(['character', 'New Character', null]);
    first.pick('location');
    expect(first.title()).toBe('New Location');
    await first.make('Toll Bar');
    const next = open();
    expect([next.stands(), next.title(), next.says()]).toEqual(['location', 'New Location', null]);
    next.type('zzz');
    expect(next.title()).toBe('New element');
    next.type('ev');
    expect(next.title()).toBe('New Event');
    next.leave(); // picked and not made: nothing changes
    expect(stands()).toBe('location');
  });
  it('a Map is not kept, nor another square pressed while the element is being made', async () => {
    await make('location');
    const d = open({ onCreated: vi.fn(), staysOnLastType: true });
    d.pick('map');
    await d.make('The valley');
    expect(stands()).toBe('location');
    let done = (): void => {};
    createElement.mockImplementationOnce(async (type, data) => { await new Promise<void>(r => { done = r; }); return { id: 'slow', type, name: data.name }; });
    const created = vi.fn();
    const slow = open({ afterCreate: created });
    const made = slow.make('Nab Cottage');
    await vi.waitFor(() => expect(createElement).toHaveBeenLastCalledWith('location', expect.anything()));
    slow.pick('event');
    done();
    await made;
    expect(created).toHaveBeenCalledWith('slow', 'location');
    expect(stands()).toBe('location');
  });
  it('another world starts on the setting, and so does a new choice in Settings', async () => {
    await make('location');
    const here = `w${world}`;
    enter('elsewhere');
    expect(stands()).toBe('character');
    enter(here);
    expect(stands()).toBe('location');
    setDefaultCreateTypePref('event');
    expect(stands()).toBe('event');
  });
  it('a type a caller asked for says nothing of the next New, and wins over the last', async () => {
    await make('location');
    await open({ initialType: 'character' }).make('Josiah');
    expect(stands()).toBe('location');
    expect(stands({ initialType: 'object' })).toBe('object');
  });
  it('the list\'s filter counts as a choice, and keeps its own line', async () => {
    const d = open({ initialType: 'object', typeFromFilter: true });
    expect(d.says()).toContain('since the list shows only');
    await d.make('Tea flask');
    expect(stands()).toBe('object');
  });
  it('from selected words the setting holds; a pin\'s own dialog stays on the last', async () => {
    await make('location');
    const onCreated = vi.fn();
    expect(stands({ onCreated })).toBe('character');
    // Its own title says no type, so a line does, until another is picked.
    const pin = open({ onCreated, staysOnLastType: true, excludeTypes: ['map'], title: 'New pin' });
    expect([pin.stands(), pin.title(), pin.says()]).toEqual(['location', 'New pin', 'A Location, like the last one you made with New.']);
    pin.pick('event');
    expect(pin.says()).toBeNull();
    pin.leave();
    await make('event', { onCreated });
    expect(stands()).toBe('location');
    await make('event', { onCreated, staysOnLastType: true });
    expect(stands()).toBe('event');
  });
});
