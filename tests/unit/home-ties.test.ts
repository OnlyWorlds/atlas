/**
 * Home's picture and a plain tie: in the grid a line between two squares with its word while one is asked, no
 * square and nothing "not shown"; in the centred picture the title goes along with whoever is pressed, and a
 * phone keeps a strip free above the circles and below them.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { gridInput } from '../../src/middle/home-grid-picture';
import { drawGrid, geometryFor } from '../../src/middle/home-grid-view';
import { resetGridActsForTests, wireGridActs } from '../../src/middle/home-grid-acts';
import { placeTieWords } from '../../src/middle/home-grid-ties';
import { buildHomePicture, resetHomePictureForTests } from '../../src/middle/home-picture';
import { clearContextGraphLayoutMemo } from '../../src/tabs/right/context-pane-graph';
import { patchSlice } from '../../src/core/state';
import type { Element } from '../../src/core/types';

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
beforeEach(() => { resetHomePictureForTests(); clearContextGraphLayoutMemo(); });
const media = window.matchMedia;
afterEach(() => { document.body.innerHTML = ''; resetGridActsForTests(); window.matchMedia = media; });

const ID = (n: number) => `0698cccc-0000-7000-8000-${String(n).padStart(12, '0')}`;
const mk = (n: number, type: string, name: string, extra: Record<string, unknown> = {}): Element => ({ id: ID(n), type, name, ...extra }) as unknown as Element;
const joren = mk(1, 'character', 'Joren Oske');
const marit = mk(2, 'character', 'Marit Oske');
const ebba = mk(3, 'character', 'Ebba Lind');
const tie = (n: number, word: string, extra: Record<string, unknown> = {}): Element =>
  mk(n, 'relation', `Relation ${n}`, { supertype: word, actor: ID(1), characters: [ID(2)], ...extra });

describe('the grid', () => {
  const read = (...els: Element[]) => { const all = [joren, marit, ebba, ...els]; return gridInput(all, all)!; };

  it('a tie is a line between the two squares and no square; its two are linked to each other', () => {
    const input = read(tie(10, 'brother'), tie(11, 'debtor'));
    expect(input.ids).toEqual([ID(1), ID(2), ID(3)]);
    expect(input.count).toBe(3);
    expect(input.grid(4).cells.map(c => c.id)).toEqual([ID(1), ID(2), ID(3)]);
    expect(input.grid(4).links.map(l => [l.source, l.target])).toEqual([[ID(1), ID(2)]]);
    expect(input.linkedTo(ID(2))).toEqual([ID(1)]);
    expect(input.names.isLoose(ID(1))).toBe(false);
    expect(input.names.isLoose(ID(3))).toBe(true);
    expect(input.ties).toEqual([{ a: ID(1), b: ID(2), words: 'brother · debtor' }]);
  });

  it('a link of the two\'s own is the line; four words and more are counted', () => {
    const friends = { ...joren, friends: [ID(2)] } as unknown as Element;
    const all = [friends, marit, ...['a', 'b', 'c', 'd'].map((w, i) => tie(10 + i, w))];
    const input = gridInput(all, all)!;
    expect(input.grid(4).links).toHaveLength(1);
    expect(input.ties[0].words).toBe('a · b · c · +1');
  });

  it('any other Relation is a square, and so is one with an end the grid leaves out', () => {
    expect(read(tie(10, 'pact', { characters: [ID(2), ID(3)] })).ids).toContain(ID(10));
    expect(read(tie(10, ''))!.ids).toContain(ID(10));
    const hidden = { ...marit, hidden: true } as unknown as Element;
    const all = [joren, hidden, tie(10, 'brother')];
    expect(gridInput(all, all)!.ids).toEqual([ID(1), ID(10)]);
  });

  it('ties do not make a world too big for the grid', () => {
    const forty = Array.from({ length: 45 }, (_, i) => mk(100 + i, 'object', `Thing ${i}`));
    expect(read(...forty, ...['a', 'b', 'c', 'd'].map((w, i) => tie(10 + i, w)))).not.toBeNull();
    expect(gridInput([joren, marit, ...forty, ...[1, 2].map(i => tie(10 + i, ''))], [])).toBeNull();
  });

  it('the word stands while one of the two is hovered, focused or pressed', () => {
    const input = read(tie(10, '<b>brother</b>'));
    const host = document.createElement('div');
    document.body.appendChild(host);
    const geo = geometryFor(600);
    drawGrid(host, input.grid(geo.perLine), geo, input.names, null, input.ties);
    const unwire = wireGridActs(host, {
      worldId: 'w', targetsOf: () => [], linkedTo: id => input.linkedTo(id), writeOf: () => null, cannotLink: () => null,
      say: () => {}, drop: () => {}, open: () => {}, onSelect: () => {},
    });
    const word = host.querySelector<HTMLElement>('.atlas-home-grid-tie')!;
    const cell = (id: string) => host.querySelector<HTMLElement>(`[data-grid-id="${id}"]`)!;
    expect(word.textContent).toBe('<b>brother</b>');
    expect(word.hidden).toBe(true);
    for (const [on, off] of [['mouseenter', 'mouseleave'], ['focus', 'blur']]) {
      cell(ID(2)).dispatchEvent(new Event(on));
      expect(word.hidden).toBe(false);
      cell(ID(2)).dispatchEvent(new Event(off));
      expect(word.hidden).toBe(true);
    }
    cell(ID(3)).dispatchEvent(new Event('mouseenter'));
    expect(word.hidden).toBe(true);
    unwire();
  });
});

describe('where the words stand on the grid', () => {
  /** A host 400 wide with straight paths that can be measured, as a browser's can, and words 60 by 16. */
  const scene = (lines: Array<{ ends: string; from: [number, number]; to: [number, number] }>, words: string[]) => {
    const host = document.createElement('div');
    host.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400 }) as DOMRect;
    const svg = host.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
    for (const { ends, from, to } of lines) {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path') as SVGPathElement;
      p.setAttribute('data-ends', ends);
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      p.getTotalLength = () => length;
      p.getPointAtLength = d => ({ x: from[0] + (to[0] - from[0]) * d / length, y: from[1] + (to[1] - from[1]) * d / length }) as DOMPoint;
      svg.appendChild(p);
    }
    return { host, els: words.map(ends => {
      const w = document.createElement('span');
      w.dataset.tieEnds = ends;
      Object.defineProperty(w, 'offsetWidth', { value: 60 });
      Object.defineProperty(w, 'offsetHeight', { value: 16 });
      return host.appendChild(w);
    }) };
  };
  const at = (w: HTMLElement): [number, number] => [parseFloat(w.style.left), parseFloat(w.style.top)];

  it('in the middle of its own line, whichever end is named first', () => {
    const { host, els } = scene([{ ends: 'b a', from: [50, 100], to: [350, 100] }], ['a b']);
    placeTieWords(host, els);
    expect(at(els[0])).toEqual([200, 100]);
  });

  it('where two lines run close, on a stretch that is its own line\'s alone', () => {
    const { host, els } = scene([
      { ends: 'a b', from: [40, 100], to: [360, 100] },
      { ends: 'a c', from: [360, 104], to: [180, 104] },
    ], ['a b', 'a c']);
    placeTieWords(host, els);
    // The second line ends at 180: the first word stands left of it.
    expect(at(els[0])[0] + 30).toBeLessThan(180);
    // The second has no stretch of its own; it keeps off the first word at least.
    expect(at(els[1])[0] - 30).toBeGreaterThanOrEqual(at(els[0])[0] + 30);
  });
});

describe('the centred picture', () => {
  const folk = ['Ada', 'Bram', 'Cole'].map((n, i) => mk(20 + i, 'character', n, { location: ID(4) }));
  const keep = mk(4, 'location', 'Hollow Keep');
  const mounted = (elements: Element[]) => {
    patchSlice('registry', { worlds: [{ id: 'w', name: 'W', where: 'folder', state: 'local-only' }] } as never);
    patchSlice('active', { worldId: 'w', meta: { name: 'W' } } as never);
    patchSlice('data', { elements } as never);
    const p = buildHomePicture('w', String(Math.random()))!;
    document.body.appendChild(p.section);
    p.mount();
    return p;
  };
  const title = () => document.querySelector('.atlas-home-picture-title')!.textContent;
  const open = () => document.querySelector<HTMLElement>('[data-action="home-picture-open"]')!;

  it('the title and the link go along with whoever is pressed, and back', () => {
    const p = mounted([keep, ...folk]);
    expect(title()).toBe('Hollow Keep and what it touches');
    document.querySelector<HTMLElement>(`[data-element-id="${ID(21)}"]`)!.click();
    expect(title()).toBe('Bram and what it touches');
    expect(open().textContent).toBe('Open Bram');
    // A press beside the circles leaves Bram's picture, so the title too.
    document.querySelector<HTMLElement>('.atlas-home-picture-graph')!.click();
    expect(title()).toBe('Bram and what it touches');
    document.querySelector<HTMLElement>('[data-trail-index="-1"]')!.click();
    expect(title()).toBe('Hollow Keep and what it touches');
    expect(open().hidden).toBe(true);
    p.destroy();
  });

  it('a tie is not among the ones not shown', () => {
    const many = Array.from({ length: 11 }, (_, i) => mk(40 + i, 'object', `Thing ${i}`));
    const hub = { ...joren, objects: many.map(m => m.id) } as unknown as Element;
    const p = mounted([hub, marit, ...many, tie(10, 'brother'), tie(11, 'debtor')]);
    expect(title()).toBe('Joren Oske and what it touches');
    expect(document.querySelector('.atlas-context-graph-legend-more')).toBeNull();
    p.destroy();
  });

  it('on a phone the circles keep out of a strip above and one below; elsewhere they fill the picture', () => {
    const tops = (phone: boolean): number[] => {
      window.matchMedia = ((q: string) => ({ matches: phone, media: q, addEventListener() {}, removeEventListener() {} })) as never;
      HTMLElement.prototype.getBoundingClientRect = function () { return { width: 340, height: phone ? 338 : 260, left: 0, top: 0, right: 0, bottom: 0 } as DOMRect; };
      const p = mounted([keep, ...folk]);
      const out = [...document.querySelectorAll<HTMLElement>('.atlas-context-graph-node')].map(n => parseFloat(n.style.top));
      p.destroy();
      document.body.innerHTML = '';
      return out;
    };
    const real = HTMLElement.prototype.getBoundingClientRect;
    try {
      const desk = tops(false);
      // The very same picture, moved down by the strip above.
      expect(tops(true).map(t => t - 34)).toEqual(desk.map(t => expect.closeTo(t, 3)));
    } finally { HTMLElement.prototype.getBoundingClientRect = real; }
  });
});
