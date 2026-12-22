/**
 * The Family tab's drawing (`src/tabs/right/family-tab.ts`): where it stands,
 * what its buttons are called, and what a press does; and the two fixed tabs
 * of the right pane (`context-tab-lifecycle.ts`).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { familySubject, mountFamilyTab } from '../../src/tabs/right/family-tab';
import { withFixedTabs } from '../../src/tabs/right/context-tab-lifecycle';
import { loadPersistedRightTabs, savePersistedRightTabs } from '../../src/tabs/right/right-tabs-persistence';
import { getState, patchSlice } from '../../src/core/state';
import type { Element, RightTabRef, WorldRegistryEntry } from '../../src/core/types';
import { house, idOf, parent, person, type Row } from '../fixtures/family-house';

let unmount: (() => void) | null = null;

function world(rows: Row[], entry: Partial<WorldRegistryEntry> = {}): void {
  patchSlice('registry', { worlds: [{ id: 'w', name: 'W', state: 'local-only', ...entry }] } as never);
  patchSlice('active', { worldId: 'w', meta: { name: 'W' } } as never);
  patchSlice('data', { elements: rows as unknown as Element[] } as never);
}
function openOn(word: string): HTMLElement {
  window.location.hash = `#/w/w/element/${idOf(word)}`;
  const pane = document.createElement('div');
  document.body.append(pane);
  unmount = mountFamilyTab({ pane, toasts: { info: vi.fn(), success: vi.fn(), problem: vi.fn() } as never });
  return pane;
}
const press = (pane: HTMLElement, name: string): void => {
  [...pane.querySelectorAll<HTMLButtonElement>('button.atlas-family-card')].find(b => b.textContent!.includes(name))!.click();
};
const middle = (pane: HTMLElement): string => pane.querySelector('.is-me .atlas-family-name')!.textContent!;

afterEach(() => {
  unmount?.();
  unmount = null;
  document.body.innerHTML = '';
  window.location.hash = '';
  patchSlice('active', null);
  try { localStorage.clear(); } catch { /* */ }
});

describe('where the tab stands', () => {
  const rows = [...house(), { id: idOf('wolf'), type: 'creature', name: 'Wolf' }];
  it('on a Character\'s page, a map beside it included; nowhere else', () => {
    world(rows);
    const at = (hash: string): string | null => { window.location.hash = hash; return familySubject()?.name ?? null; };
    expect(at(`#/w/w/element/${idOf('osmund')}`)).toBe('Osmund Ferrow');
    expect(at(`#/w/w/map/m1/element/${idOf('osmund')}`)).toBe('Osmund Ferrow');
    expect(at(`#/w/w/element/${idOf('wolf')}`)).toBeNull();
    expect(at(`#/w/w/timeline/${idOf('osmund')}`)).toBeNull();
    expect(at('#/w/w')).toBeNull();
    expect(at(`#/w/other/element/${idOf('osmund')}`)).toBeNull();
  });
});

describe('the presses', () => {
  it('anyone moves the tree and leaves the page; the focus and one spoken line follow; one way back', () => {
    world(house());
    const pane = openOn('osmund');
    const said = pane.querySelector('[aria-live="polite"]')!;
    const page = window.location.hash;
    expect(said.textContent).toBe('');
    press(pane, 'Rowan Ferrow');
    expect(middle(pane)).toBe('Rowan Ferrow');
    expect(window.location.hash).toBe(page);
    expect((document.activeElement as HTMLElement).classList.contains('is-me')).toBe(true);
    expect(said.textContent).toBe('The family of Rowan Ferrow: 2 parents, 3 brothers and sisters, 1 partner, 2 children.');
    const back = pane.querySelector<HTMLButtonElement>('.atlas-family-back')!;
    expect([back.hidden, back.textContent, back.getAttribute('aria-label')]).toEqual([false, '‹ Osmund Ferrow', 'Back to Osmund Ferrow']);
    back.click();
    expect([middle(pane), back.hidden]).toEqual(['Osmund Ferrow', true]);
    expect((document.activeElement as HTMLElement).classList.contains('is-me')).toBe(true);
  });

  it('the middle person opens their page, and says which it does', () => {
    world(house());
    const pane = openOn('osmund');
    expect(pane.querySelector('.is-me')!.getAttribute('aria-label')).toBe('Osmund Ferrow, 1180 – 1239, their page is open');
    press(pane, 'Rowan Ferrow');
    expect(pane.querySelector('.is-me')!.getAttribute('aria-label')).toBe('Rowan Ferrow, born 1204, Open page');
    pane.querySelector<HTMLButtonElement>('.is-me')!.click();
    expect(window.location.hash).toBe(`#/w/w/element/${idOf('rowan')}`);
  });

  it('every person is a button that says the tie, and a place nobody is named for is none', () => {
    world(house());
    const pane = openOn('wat');
    for (const b of pane.querySelectorAll('button.atlas-family-card:not(.is-me)')) expect(b.getAttribute('aria-label')).toMatch(/, (parent of|brother or sister|child with|married)/);
    const nobody = pane.querySelector('.is-nobody')!;
    expect([nobody.tagName, nobody.textContent]).toEqual(['DIV', 'Not named']);
    expect([...pane.querySelectorAll('[role="group"]')].map(g => g.getAttribute('aria-label'))).toEqual(['Parents', 'Brothers and sisters']);
  });
});

describe('a redraw', () => {
  it('happens only when something drawn changed, and keeps the focus where it was', () => {
    world(house());
    const pane = openOn('osmund');
    const tess = pane.querySelector<HTMLElement>(`[data-p="${idOf('tess')}"]`)!;
    tess.focus();
    patchSlice('data', { ...getState().data, elements: [...getState().data.elements] } as never);
    expect(document.activeElement).toBe(tess);
    patchSlice('data', { ...getState().data, elements: getState().data.elements.map(e => (e.id === idOf('elin') ? { ...e, name: 'Elin the Fair' } : e)) } as never);
    expect(pane.textContent).toContain('Elin the Fair');
    expect(tess.isConnected).toBe(false);
    expect((document.activeElement as HTMLElement).dataset.p).toBe(idOf('tess'));
  });

  it('someone deleted while they stood in the middle gives the place back to the page\'s person', () => {
    world(house());
    const pane = openOn('osmund');
    press(pane, 'Rowan Ferrow');
    patchSlice('data', { ...getState().data, elements: getState().data.elements.filter(e => e.id !== idOf('rowan')) } as never);
    expect(middle(pane)).toBe('Osmund Ferrow');
    expect(pane.querySelector<HTMLElement>('.atlas-family-back')!.hidden).toBe(true);
  });
});

describe('text from a world', () => {
  it('is only ever text', () => {
    const bad = '<img src=x onerror="window.__hit=1"><b>Bad</b>';
    world([person('a', bad, undefined, undefined, { birth_date: '<i>1</i>' }), person('b', 'Bo'), person('c', bad), parent('a', ['b', 'c'])]);
    const pane = openOn('b');
    expect(pane.querySelector('img, b, i')).toBeNull();
    expect(pane.textContent).toContain(bad);
    press(pane, bad);
    expect(pane.querySelector('img, b, i')).toBeNull();
  });
});

describe('nobody written down yet', () => {
  it('a world one may write to offers three; a view-only one says so and offers nothing', () => {
    world([person('a', 'Ada'), person('b', 'Bo')]);
    let pane = openOn('a');
    expect([...pane.querySelectorAll('[data-add]')].map(b => b.getAttribute('aria-label'))).toEqual(['Add a parent', 'Add a marriage', 'Add a child']);
    unmount!();
    world([person('a', 'Ada'), person('b', 'Bo')], { state: 'api-linked', api: { read_only: true } as never });
    pane = openOn('a');
    expect(pane.querySelectorAll('[data-add]')).toHaveLength(0);
    expect(pane.textContent).toContain("Nobody's family is written down here.");
  });
});

describe('under the tree', () => {
  const offers = (pane: HTMLElement) => [pane.querySelector('.atlas-family-extend p')?.textContent, ...[...pane.querySelectorAll('.atlas-family-extend [data-add]')].map(b => b.getAttribute('aria-label'))];
  it('what can be added to the person in the middle, by name once the tree has moved', () => {
    world(house());
    const pane = openOn('osmund');
    expect(offers(pane)).toEqual(['Add a marriage or a child', 'Add a marriage', 'Add a child']);
    press(pane, 'Elin Harrow');
    expect(offers(pane)).toEqual(['Add a parent, a marriage or a child for Elin Harrow', 'Add a parent for Elin Harrow', 'Add a marriage for Elin Harrow', 'Add a child for Elin Harrow']);
  });
  it('nothing in a world that is only read', () => {
    world(house(), { state: 'api-linked', api: { read_only: true } as never });
    expect(offers(openOn('osmund'))).toEqual([undefined]);
  });
  it('every card\'s name holds the text it shows', () => {
    world([...house(), parent('rowan', ['osmund'])].map(r => (r.name === 'Brida Voss' ? { ...r, hidden: true } : r)));
    const pane = openOn('osmund');
    const check = () => {
      for (const b of pane.querySelectorAll('button.atlas-family-card')) {
        expect(b.getAttribute('aria-label')!.replace(/,/g, '').startsWith(b.textContent!.replace(/,/g, ''))).toBe(true);
      }
    };
    check();
    press(pane, 'Rowan Ferrow');
    check();
  });
});

describe('the two fixed tabs', () => {
  const map: RightTabRef = { kind: 'map', mapId: 'm', label: 'M' };
  it('the Web first and the family second, the active tab followed to its new place', () => {
    expect(withFixedTabs([{ kind: 'context' }, { kind: 'family' }, map], 2)).toBeNull();
    expect(withFixedTabs([{ kind: 'map-index' }], 0)).toEqual({ tabs: [{ kind: 'context' }, { kind: 'family' }, { kind: 'map-index' }], active: 2 });
    expect(withFixedTabs([{ kind: 'context' }, { kind: 'map-index' }, map], 2)).toMatchObject({ active: 3 });
    expect(withFixedTabs([{ kind: 'context' }, { kind: 'map-index' }], 0)).toMatchObject({ active: 0 });
    expect(withFixedTabs([{ kind: 'family' }, { kind: 'context' }], 0)).toMatchObject({ active: 1 });
  });
  it('a family tab left active is remembered over a reload', () => {
    savePersistedRightTabs([{ kind: 'context' }, { kind: 'family' }, { kind: 'map-index' }], 1);
    expect(loadPersistedRightTabs()).toEqual({ tabs: [{ kind: 'context' }, { kind: 'family' }, { kind: 'map-index' }], activeIndex: 1 });
  });
});
