/**
 * The context graph's ring 1 was uncapped (a Map's backlinks
 * were every pin and marker on it; a character flood stands in since #185
 * folded those into links) and the O(iters x n^2) sim reran on every
 * elements swap, because the context tab remounts the graph on each one.
 * Locks: ring 1 caps at RING_CAPS[1] (60) with a "+N more not shown" count
 * in the legend, a press that names them; hiding the flood type lets the rest through; a remount over
 * an unchanged node + edge set reuses the layout instead of rerunning the sim.
 */
import { describe, it, expect, afterEach, beforeAll, beforeEach } from 'vitest';
import {
  mountContextGraph, contextGraphSimRuns, clearContextGraphLayoutMemo,
} from '../../src/tabs/right/context-pane-graph';
import { getState, patchSlice } from '../../src/core/state';
import type { Element, ElementType } from '../../src/core/types';

beforeAll(() => {
  // jsdom has no ResizeObserver, and its canvas is "not implemented".
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
beforeEach(() => clearContextGraphLayoutMemo());
afterEach(() => { document.body.innerHTML = ''; });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function worldWithHub(flood: number, locations = 0): { map: Element; elements: Element[] } {
  // A hub the world names by the standard's own links (a fixture's links are claims about the schema).
  const map = { id: uuid(0), type: 'location', name: 'Syrakousai' } as unknown as Element;
  const els: Element[] = [map];
  for (let i = 1; i <= flood; i++) {
    els.push({ id: uuid(i), type: 'character', name: `c${i}`, location: map.id } as unknown as Element);
  }
  for (let i = 1; i <= locations; i++) {
    els.push({ id: uuid(10_000 + i), type: 'location', name: `l${i}`, parent_location: map.id } as unknown as Element);
  }
  return { map, elements: els };
}

function mount(subject: Element, hiddenTypes?: ReadonlySet<ElementType>) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const h = mountContextGraph({ host, subject, onSelect: () => {}, hiddenTypes, hopDepth: 1 });
  return { host, h };
}

describe('context graph ring 1 cap', () => {
  it('a place with 800 characters in it draws the center plus 60, and says how many were left out', () => {
    const { map, elements } = worldWithHub(800);
    patchSlice('data', { elements });
    const { host, h } = mount(map);
    expect(host.querySelectorAll('.atlas-context-graph-node').length).toBe(61);
    expect(host.querySelector('.atlas-context-graph-legend-more')?.textContent).toBe('+740 more not shown');
    h.destroy();
  });

  it('under the cap nothing is left out and no count shows', () => {
    const { map, elements } = worldWithHub(20);
    patchSlice('data', { elements });
    const { host, h } = mount(map);
    expect(host.querySelectorAll('.atlas-context-graph-node').length).toBe(21);
    expect(host.querySelector('.atlas-context-graph-legend-more')).toBeNull();
    h.destroy();
  });

  it('the cap applies after the type filter: hiding characters lets the locations through', () => {
    const { map, elements } = worldWithHub(800, 5);
    patchSlice('data', { elements });
    const { host, h } = mount(map, new Set<ElementType>(['character']));
    const ids = Array.from(host.querySelectorAll<HTMLElement>('.atlas-context-graph-node')).map(n => n.dataset.elementId);
    expect(ids.length).toBe(6);
    expect(host.querySelector('.atlas-context-graph-legend-more')).toBeNull();
    h.destroy();
  });
});

describe('context graph ring 1 cap: who is drawn, and who was left out', () => {
  /** A house with eight rooms and seven people in it; the last of them is linked all through the world. */
  function house(): { hub: Element; elements: Element[]; last: string } {
    const hub = { id: uuid(0), type: 'location', name: 'House' } as unknown as Element;
    const rooms = Array.from({ length: 8 }, (_, i) => ({ id: uuid(i + 1), type: 'location', name: `r${i}`, parent_location: hub.id }));
    const people = Array.from({ length: 7 }, (_, i) => ({ id: uuid(i + 20), type: 'character', name: i === 6 ? '<b>Maren</b>' : `p${i}`, location: hub.id }));
    const events = Array.from({ length: 3 }, (_, i) => ({ id: uuid(i + 40), type: 'event', name: `e${i}`, characters: [uuid(26), ...(i ? [] : [uuid(20)])] }));
    return { hub, elements: [hub, ...rooms, ...people, ...events] as unknown as Element[], last: uuid(26) };
  }
  function mountTwelve() {
    const { hub, elements, last } = house();
    patchSlice('data', { elements });
    patchSlice('active', { worldId: 'w', meta: { id: 'w', name: 'W' }, opened: true } as never);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const h = mountContextGraph({ host, subject: hub, onSelect: () => {}, hopDepth: 1, ringCap: 12 });
    const press = () => host.querySelector<HTMLButtonElement>('button.atlas-context-graph-legend-more')!;
    const drawn = () => Array.from(host.querySelectorAll<HTMLElement>('.atlas-context-graph-node')).map(n => n.dataset.elementId);
    return { host, h, press, drawn, last };
  }

  it('the ones most linked in the whole world come first, equal ones in the links\' order', () => {
    const { drawn, last, h } = mountTwelve();
    expect(drawn()).toHaveLength(13);
    expect(drawn().slice(1, 3)).toEqual([last, uuid(20)]);
    expect(drawn()).toContain(uuid(1));
    h.destroy();
  });

  it('the count is a press that names the ones left out, each opening its element', () => {
    const { host, press, drawn, h } = mountTwelve();
    expect(press().textContent).toBe('+3 more not shown');
    expect(press().getAttribute('aria-expanded')).toBe('false');
    press().click();
    expect(press().getAttribute('aria-expanded')).toBe('true');
    const left = Array.from(host.querySelectorAll<HTMLElement>('.atlas-context-graph-more-list [data-more-id]'));
    expect(left).toHaveLength(3);
    for (const b of left) expect(drawn()).not.toContain(b.dataset.moreId);
    left[0].click();
    expect(window.location.hash).toBe(`#/w/${getState().active!.worldId}/element/${left[0].dataset.moreId}`);
    press().click();
    expect(host.querySelector('.atlas-context-graph-more-list')).toBeNull();
    h.destroy();
  });

  it('Escape closes the list and gives the press the keyboard back; a name is text', () => {
    const { map, elements } = worldWithHub(500);
    patchSlice('data', { elements: elements.map(e => ({ ...e, name: `<i>${e.name}</i>` })) as Element[] });
    const { host, h } = mount(map);
    host.querySelector<HTMLButtonElement>('button.atlas-context-graph-legend-more')!.click();
    const list = () => host.querySelector<HTMLElement>('.atlas-context-graph-more-list');
    expect(list()!.querySelector('i')).toBeNull();
    // 440 left out: the first 200, then a press for the rest.
    expect(list()!.querySelectorAll('[data-more-id]')).toHaveLength(200);
    list()!.querySelector<HTMLButtonElement>('[data-more-rest]')!.click();
    expect(list()!.querySelectorAll('[data-more-id]')).toHaveLength(440);
    expect((document.activeElement as HTMLElement).dataset.moreId).toBe(list()!.querySelectorAll<HTMLElement>('[data-more-id]')[200].dataset.moreId);
    list()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(list()).toBeNull();
    expect((document.activeElement as HTMLElement).className).toBe('atlas-context-graph-legend-more');
    h.destroy();
  });
});

describe('context graph layout memo', () => {
  it('a remount over a new elements array with the same node and edge set does not rerun the sim', () => {
    const { map, elements } = worldWithHub(30);
    patchSlice('data', { elements });
    const first = mount(map);
    const before = contextGraphSimRuns();
    const pos = (host: HTMLElement) => Array.from(host.querySelectorAll<HTMLElement>('.atlas-context-graph-node'))
      .map(n => `${n.dataset.elementId}@${n.style.left},${n.style.top}`);
    const firstPos = pos(first.host);
    first.h.destroy();
    first.host.remove();

    // An autosave-style swap: new array, new objects, an edited description.
    patchSlice('data', { elements: elements.map(e => ({ ...e, description: 'edited' })) });
    const second = mount(map);
    expect(contextGraphSimRuns()).toBe(before);
    expect(pos(second.host)).toEqual(firstPos);
    second.h.destroy();
  });

  it('a changed node set does rerun it', () => {
    const { map, elements } = worldWithHub(30);
    patchSlice('data', { elements });
    mount(map).h.destroy();
    const before = contextGraphSimRuns();
    patchSlice('data', { elements: [...elements, { id: uuid(99), type: 'character', name: 'new', location: map.id } as unknown as Element] });
    mount(map).h.destroy();
    expect(contextGraphSimRuns()).toBe(before + 1);
  });
});
