/** The Web draws a link that stands in a text alone (1.186.0): a line of its own kind, in the first ring, and no further out. */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildWebLinks, clearContextGraphLayoutMemo, contextGraphLastLayout, mountContextGraph, ringOneOf } from '../../src/tabs/right/context-pane-graph';
import { patchSlice } from '../../src/core/state';
import { PROPOSED_MARK } from '../../src/core/review-mark';
import { pairKey } from '../../src/core/plain-tie';
import type { Element } from '../../src/core/types';

const ID = (n: number): string => `0698dddd-0000-7000-8000-${String(n).padStart(12, '0')}`;
const mk = (n: number, type: string, name: string, more: object = {}): Element => ({ id: ID(n), type, name, ...more }) as unknown as Element;
const to = (n: number, type: string, label: string): string => `[${label}](ow://${type}/${ID(n)})`;

/** Each line drawn: its two ends are not read from a canvas, its kind is. */
let dashes: number[][] = [];
beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  let dash: number[] = [];
  const ctx = new Proxy({}, { get: (_t, k) => (k === 'setLineDash' ? (d: number[]) => { dash = d; } : k === 'stroke' ? () => { dashes.push(dash); } : k === 'clearRect' ? () => { dashes = []; } : k === 'measureText' ? () => ({ width: 40 }) : () => {}), set: () => true });
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
});
beforeEach(() => { clearContextGraphLayoutMemo(); });
afterEach(() => { document.body.innerHTML = ''; });

const light = mk(1, 'location', 'The West Light');
const aagje = mk(2, 'character', 'Aagje Dorn', { description: `Keeps ${to(1, 'location', 'the West Light')}.` });
const wim = mk(3, 'character', 'Wim Dorn', { description: `Rows out to ${to(2, 'character', 'Aagje')}.` });

function drawn(elements: Element[], subject: Element, hopDepth: 1 | 2 = 1): string[] {
  patchSlice('registry', { worlds: [{ id: 'w', name: 'W', where: 'folder', state: 'local-only' }] } as never);
  patchSlice('active', { worldId: 'w', meta: { name: 'W' } } as never);
  patchSlice('data', { elements } as never);
  const host = document.createElement('div');
  document.body.appendChild(host);
  mountContextGraph({ host, subject, onSelect: () => {}, hopDepth });
  return contextGraphLastLayout().filter(n => !n.isCenter).map(n => n.id).sort();
}

describe('a link in a text, in the Web', () => {
  it('joins the two both ways round, and says whose text it is', () => {
    const all = [light, aagje, wim];
    expect(ringOneOf(buildWebLinks(all, aagje.id), aagje.id)).toEqual({ cast: [light.id], back: [wim.id] });
    expect([...buildWebLinks(all, aagje.id).written.values()]).toEqual([[aagje.id, light.id], [wim.id, aagje.id]]);
    expect(drawn(all, light)).toEqual([aagje.id]);
  });

  it('is dotted, and gives way to a link of their own', () => {
    drawn([light, aagje], aagje);
    expect(dashes).toEqual([[0.5, 5]]);
    const there = { ...aagje, location: light.id } as Element;
    expect(buildWebLinks([light, there], there.id).written.size).toBe(0);
    drawn([light, there], there);
    expect(dashes).toEqual([[]]);
  });

  it('brings nobody into a ring further out, and joins two who stand there', () => {
    expect(drawn([light, aagje, wim], light, 2), 'Wim is named by nobody the light is').toEqual([aagje.id]);
    const inn = mk(4, 'event', 'The gale', { characters: [aagje.id, wim.id] });
    expect(drawn([light, aagje, wim, inn], inn, 1)).toEqual([aagje.id, wim.id]);
    expect(dashes.filter(d => d.length > 0), 'between the two').toHaveLength(1);
  });

  it('is none of a proposal, an area or oneself', () => {
    const proposed = { ...aagje, [PROPOSED_MARK]: { by: 'm1', at: '2027-01-01' } } as Element;
    expect(buildWebLinks([light, proposed], light.id).written.size).toBe(0);
    const zone = mk(5, 'zone', 'The shoal', { description: to(1, 'location', 'the light') });
    expect(buildWebLinks([light, zone], light.id).written.size).toBe(0);
    const self = { ...light, description: to(1, 'location', 'itself') } as Element;
    expect(buildWebLinks([self], self.id).written.size).toBe(0);
  });

  it('comes after the links of a field where not all have room', () => {
    const named = Array.from({ length: 70 }, (_, i) => mk(100 + i, 'character', `N${i}`));
    const own = mk(300, 'character', 'Own');
    const hub = mk(301, 'location', 'Hub', { founders: [own.id], description: named.map(n => to(Number(n.id.slice(-3)), 'character', n.name as string)).join(' ') });
    expect(buildWebLinks([hub, own, ...named], hub.id).written.has(pairKey(hub.id, named[0].id))).toBe(true);
    const ring = drawn([hub, own, ...named], hub);
    expect(ring).toHaveLength(60);
    expect(ring).toContain(own.id);
  });
});
