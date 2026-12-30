/**
 * In a small web every word on its lines stands at rest (1.150.0): one under the other, on the line or beside it,
 * and where that is not enough the line is made longer. jsdom lays nothing out, so labels and words are given the
 * sizes a browser gives them, at the two widths the pane has on a desk and on a phone.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { clearContextGraphLayoutMemo, contextGraphLastLayout, mountContextGraph } from '../../src/tabs/right/context-pane-graph';
import { GRAPH_LABEL_SIDES, labelBoxFor } from '../../src/tabs/right/graph-labels';
import { patchSlice } from '../../src/core/state';
import type { Element } from '../../src/core/types';

const DESK = { w: 412, h: 474, row: 14.3, char: 5.1 };
const PHONE = { w: 342, h: 512, row: 26, char: 5.6 };
let pane = DESK;
const words = (e: HTMLElement) => [...e.querySelectorAll('button')].map(b => b.textContent!.length);
const is = (e: HTMLElement, c: string) => e.classList.contains(c);
const real = { rect: HTMLElement.prototype.getBoundingClientRect, context: HTMLCanvasElement.prototype.getContext };
beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  HTMLElement.prototype.getBoundingClientRect = function () { return { width: pane.w, height: pane.h, left: 0, top: 0, right: pane.w, bottom: pane.h } as DOMRect; };
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get(this: HTMLElement) {
    return is(this, 'atlas-context-graph-tie') ? Math.max(...words(this)) * pane.char + 10 : is(this, 'atlas-context-graph-node-label') ? Math.min(140, this.textContent!.length * 5.3) : 36;
  } });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) {
    return is(this, 'atlas-context-graph-tie') ? (words(this).length > 1 ? words(this).length * pane.row : 14.3) + 2 : is(this, 'atlas-context-graph-node-label') ? 12 : 36;
  } });
});
afterAll(() => {
  HTMLElement.prototype.getBoundingClientRect = real.rect;
  HTMLCanvasElement.prototype.getContext = real.context;
  for (const k of ['offsetWidth', 'offsetHeight']) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
});
afterEach(() => { document.body.innerHTML = ''; pane = DESK; });

const ID = (n: number) => `0698cccc-0000-7000-8000-${String(n).padStart(12, '0')}`;
const NAMES = ['Joren Oske', 'Marit Oske', 'Ebba Lind', 'Bartholomew Featherstonehaugh', 'Ares', 'Hallow Quay', 'The Net Mender', 'Io'];
const person = (n: number, extra: Record<string, unknown> = {}): Element => ({ id: ID(n), type: 'character', name: NAMES[n - 1] ?? `Person Number ${n}`, ...extra }) as unknown as Element;
let next = 100;
const tie = (a: number, b: number, word: string): Element =>
  ({ id: ID(next++), type: 'relation', name: '', supertype: 'Personal', subtype: word, actor: ID(a), characters: [ID(b)] }) as unknown as Element;
const named = (a: number, b: number, word: string): Element =>
  ({ ...tie(a, b, word), name: `${NAMES[a - 1]}, ${word}${/ (to|about)$/.test(word) ? '' : ' of'} ${NAMES[b - 1]}` }) as unknown as Element;

interface Box { l: number; t: number; r: number; b: number }
function web(elements: Element[], centre: Element, hop: 1 | 2 = 2) {
  patchSlice('registry', { worlds: [{ id: 'w', name: 'W', where: 'folder', state: 'local-only' }] } as never);
  patchSlice('active', { worldId: 'w', meta: { name: 'W' } } as never);
  patchSlice('data', { elements } as never);
  clearContextGraphLayoutMemo();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const g = mountContextGraph({ host, subject: centre, onSelect: () => {}, hopDepth: hop });
  const ties = [...host.querySelectorAll<HTMLElement>('.atlas-context-graph-tie')];
  const boxes = ties.map((e): Box => { const [x, y] = [parseFloat(e.style.left), parseFloat(e.style.top)]; return { l: x - e.offsetWidth / 2, r: x + e.offsetWidth / 2, t: y - e.offsetHeight / 2, b: y + e.offsetHeight / 2 }; });
  const discs = [...host.querySelectorAll<HTMLElement>('.atlas-context-graph-node')].map(n => ({ x: parseFloat(n.style.left) + (is(n, 'is-center') ? 22 : 18), y: parseFloat(n.style.top) + (is(n, 'is-center') ? 22 : 18), r: is(n, 'is-center') ? 22 : 18 }));
  const cut = boxes.filter(b => b.l < 0 || b.t < 0 || b.r > pane.w || b.b > pane.h).length;
  const laps = boxes.filter((p, i) => boxes.some((q, j) => i !== j && p.l < q.r && p.r > q.l && p.t < q.b && p.b > q.t)).length;
  const onDisc = boxes.filter(b => discs.some(d => Math.hypot(Math.min(Math.max(d.x, b.l), b.r) - d.x, Math.min(Math.max(d.y, b.t), b.b) - d.y) < d.r)).length;
  const names = [...host.querySelectorAll<HTMLElement>('.atlas-context-graph-node:not(.is-label-hidden)')].map((n, i) => {
    const label = n.querySelector<HTMLElement>('.atlas-context-graph-node-label')!;
    const side = GRAPH_LABEL_SIDES.find(x => x !== 'below' && is(n, `is-label-${x}`)) ?? 'below';
    const r = is(n, 'is-center') ? 22 : 18;
    return labelBoxFor({ id: String(i), cx: parseFloat(n.style.left) + r, cy: parseFloat(n.style.top) + r, r, w: label.offsetWidth, h: label.offsetHeight, priority: 0 }, side);
  });
  const onName = boxes.filter(b => names.some(n => b.l < n.right && b.r > n.left && b.t < n.bottom && b.b > n.top)).length;
  const out = { onName, ties: ties.length, waiting: ties.filter(e => is(e, 'is-word-hidden')).length, cut, laps, onDisc };
  g.destroy();
  return out;
}
const clear = (ties: number) => ({ ties, waiting: 0, cut: 0, laps: 0, onDisc: 0, onName: 0 });

const CASES: string[][] = [
  ['brother'], ['debtor'], ['old friend'], ['in debt to'], ['childhood friend'], ['keeper of the scale'], ['pays hush money to'], ['the one who knows about'],
  ['blackmailer about the scale'], ['brother', 'debtor'], ['old friend', 'debtor'], ['brother', 'debtor', 'rival'], ['keeper of the scale', 'pays hush money to', 'rival', 'heir'],
];

it('the pane dragged narrow and wide again: the web is laid out as it was at that width', () => {
  let resized = (): void => {};
  const Observer = globalThis.ResizeObserver;
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { constructor(run: () => void) { resized = run; } observe() {} disconnect() {} unobserve() {} };
  let frame: FrameRequestCallback = () => {};
  const frames = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(run => { frame = run; return 1; });
  try {
    const all = [person(1), person(2), ...['keeper of the scale', 'pays hush money to', 'the one who knows about'].map(w => named(1, 2, w))];
    patchSlice('data', { elements: all } as never);
    clearContextGraphLayoutMemo();
    const host = document.body.appendChild(document.createElement('div'));
    const g = mountContextGraph({ host, subject: all[0], onSelect: () => {}, hopDepth: 1 });
    const places = () => contextGraphLastLayout().map(n => [Math.round(n.x), Math.round(n.y)]);
    const at = new Map<number, unknown>([[pane.w, places()]]);
    for (const w of [300, 220, 160, 120, 100, 101, 102, 103, 120, 160, 220, 300, 412]) {
      pane = { ...DESK, w };
      resized();
      frame(0);
      if (at.has(w)) expect(places(), String(w)).toEqual(at.get(w)); else at.set(w, places());
    }
    g.destroy();
  } finally {
    frames.mockRestore();
    globalThis.ResizeObserver = Observer;
  }
});

describe.each([['a desk', DESK], ['a phone', PHONE]] as const)('on %s', (_name, size) => {
  it.each(CASES.map(c => [c.join(' · '), c] as const))('two people, "%s": it stands at rest from either', (_said, set) => {
    pane = size;
    const all = [person(1), person(2), ...set.map(w => named(1, 2, w))];
    for (const centre of [0, 1]) expect(web(all, all[centre])).toEqual(clear(1));
  });

  it.each(CASES.map(c => [c.join(' · '), c] as const))('and in a web of three to six: "%s"', (_said, set) => {
    pane = size;
    const seen: Record<string, unknown> = {};
    for (let n = 3; n <= 6; n++) {
      const others = Array.from({ length: n - 1 }, (_, i) => i + 2);
      const place = { id: ID(50), type: 'location', name: 'Hallow Quay' } as unknown as Element;
      // One of them tied, the rest friends; all of them tied in that word; a chain; and with a Location between them.
      const one = [person(1, { friends: others.slice(1).map(ID) }), ...others.map(o => person(o)), ...set.map(w => named(1, 2, w))];
      const star = [person(1), ...others.map(o => person(o)), ...others.map((o, i) => named(1, o, i ? 'rival' : set[0])), ...set.slice(1).map(w => named(1, 2, w))];
      const chain = [person(1), ...others.map(o => person(o)), ...others.map(o => named(o - 1, o, set[0]))];
      const placed = [...[1, ...others.slice(1)].map(o => person(o, { location: ID(50) })), place, ...set.map(w => named(1, 3, w))];
      Object.assign(seen, { [`one of ${n}`]: web(one, one[0]), [`star of ${n}`]: web(star, star[0]), [`chain of ${n}`]: web(chain, chain[1]), [`placed ${n}`]: web(placed, placed[0]) });
    }
    const wrong = Object.entries(seen).filter(([, r]) => { const x = r as ReturnType<typeof web>; return x.waiting + x.cut + x.laps + x.onDisc + x.onName > 0; });
    expect(wrong).toEqual([]);
  });
});
