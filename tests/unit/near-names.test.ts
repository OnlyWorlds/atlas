/** Whom a new name may be here already (`near-names.ts`), and the two places of an import's review that say it. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nearNames } from '../../src/import/near-names';
import { mountImportRoom } from '../../src/middle/import-room';
import { getState, patchSlice } from '../../src/core/state';
import { ToastManager } from '../../src/ui/toast-manager';
import type { Element, ElementType } from '../../src/core/types';

let n = 0;
const el = (type: ElementType, name: string): Element => ({ id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, type, name }) as unknown as Element;
const HERE = [
  el('object', 'Tea flask'), el('object', 'Workshop stove'), el('object', 'The old pump'), el('location', 'Skerrow mill'), el('location', 'The watch of Kallipolis'),
  el('character', 'Dov Lantry'), el('character', 'Lord Aldric Ferrow'), el('character', 'Josiah Tarn'), el('event', 'The quarrel in the mess'),
];

describe('whom the world holds under a name like it', () => {
  const near = nearNames(HERE);
  const says = (type: ElementType, name: string): string[] => near(type, name).map(e => e.name);
  it('a thing by what it is, a person by the first name', () => {
    expect(says('object', 'Radio room flask')).toEqual(['Tea flask']);
    expect(says('object', 'The Pump')).toEqual(['The old pump']);
    expect(says('character', 'Dov')).toEqual(['Dov Lantry']);
    expect(says('character', 'Aldric')).toEqual(['Lord Aldric Ferrow']);
  });
  it('never by a place, a surname, a title, another kind, or the same name', () => {
    expect(says('location', 'The harbour of Kallipolis')).toEqual([]);
    expect(says('character', 'Walter Tarn')).toEqual([]);
    expect(says('character', 'Lord Osmund')).toEqual([]);
    expect(says('object', 'Skerrow mill')).toEqual([]);
    expect(says('object', '  tea  FLASK ')).toEqual([]);
    expect(says('event', 'Another quarrel')).toEqual([]);
    expect(says('object', '')).toEqual([]);
    expect(says('object', 'No. 1')).toEqual([]);
  });
  it('two that both say whose, and differ, are two', () => {
    const near2 = nearNames([el('location', 'The mint of Himera'), el('character', 'Gorgos son of Theron')]);
    expect([near2('location', 'The mint of Selinous'), near2('character', 'Gorgos son of Nymbelos')]).toEqual([[], []]);
    expect(near2('location', 'The mint').map(e => e.name)).toEqual(['The mint of Himera']);
  });
  it('a word that more than three carry says nothing', () => {
    const cottages = ['Nab', 'Mill', 'Low', 'Beck'].map(w => el('location', `${w} cottage`));
    expect(nearNames(cottages.slice(0, 3))('location', 'High cottage')).toHaveLength(3);
    expect(nearNames(cottages)('location', 'High cottage')).toEqual([]);
  });
});

describe('the review', () => {
  let room: HTMLElement;
  let unmount: () => void;
  beforeEach(() => {
    window.location.hash = '';
    patchSlice('registry', { ...getState().registry, worlds: [{ id: 'w', name: 'Station' }] } as never);
    patchSlice('active', { worldId: 'w', meta: { id: 'w', name: 'Station' }, opened: true } as never);
    patchSlice('data', { elements: HERE, loading: false } as never);
    room = document.createElement('div'); document.body.appendChild(room);
    unmount = mountImportRoom(room, new ToastManager());
    room.querySelector<HTMLTextAreaElement>('[data-role="paste"]')!.value = JSON.stringify({ Object: [{ name: 'Radio room flask' }, { name: 'Workshop stove' }, { name: '<b>Lamp</b>' }], Character: [{ name: 'Hanne' }] });
    room.querySelector<HTMLElement>('[data-action="load"]')!.click();
  });
  afterEach(() => { unmount(); document.body.innerHTML = ''; patchSlice('active', null as never); });
  const create = (): HTMLElement => room.querySelector<HTMLElement>('[data-action="created"]')!;

  it('the count of what is created opens into the names, and says whom he has', () => {
    expect(room.querySelector('#imp-created')).toBeNull();
    expect([create().getAttribute('aria-expanded'), create().className.includes('is-warn')]).toEqual(['false', false]);
    create().click();
    expect(create().getAttribute('aria-expanded')).toBe('true');
    expect([...room.querySelectorAll('#imp-created li')].map(l => l.textContent)).toEqual(['Radio room flask (Object), you have: Tea flask', '<b>Lamp</b> (Object)', 'Hanne (Character)']);
    create().click();
    expect(room.querySelector('#imp-created')).toBeNull();
  });
  it('so do the names of a type, for the new ones alone', () => {
    room.querySelector<HTMLElement>('[data-open-type="object"]')!.click();
    expect([...room.querySelectorAll('.atlas-import-name-says')].map(s => s.textContent)).toEqual(['new, you have: Tea flask', 'unchanged', 'new']);
  });
  it('nobody is compared where the import becomes a world of its own', () => {
    const i = room.querySelector<HTMLInputElement>('input[value="new"]')!; i.checked = true; i.dispatchEvent(new Event('change', { bubbles: true }));
    create().click();
    expect(room.querySelector('#imp-created')!.textContent).not.toContain('you have');
  });
});
