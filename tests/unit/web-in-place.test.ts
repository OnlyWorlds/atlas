/**
 * The Web while the world changes under it (`context-tab.ts` `refreshInPlace`, `context-pane-graph.ts` `refresh`): a
 * press that began on it lands, whomever somebody pressed on to stays in the middle, and it is painted anew only where
 * it shows something else.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getState, patchSlice } from '../../src/core/state';
import type { Element, WorldsRegistry } from '../../src/core/types';
import { mountContextTab } from '../../src/tabs/right/context-tab';

const id = (n: number): string => `068e5012-d77c-799d-8000-${String(n).padStart(12, '0')}`;
const el = (n: number, type: string, name: string, extra: Record<string, unknown> = {}): Element =>
  ({ id: id(n), type, name, local_updated_at: '2026-12-30T10:00:00Z', ...extra }) as unknown as Element;
const ada = el(1, 'character', 'Ada', { location: id(3) });
const bram = el(2, 'character', 'Bram', { location: id(3) });
const quay = el(3, 'location', 'Grey Quay');
const boat = el(4, 'object', 'The boat', { location: id(3) });
const all = [ada, bram, quay, boat];
const world = (elements: Element[], worldId = 'w1'): void => {
  patchSlice('active', { worldId, meta: {} } as never);
  patchSlice('data', { elements } as never);
};
const but = (changed: Element, from = all): Element[] => from.map(e => (e.id === changed.id ? changed : e));
const node = (e: Element): HTMLElement | null => document.querySelector<HTMLElement>(`.atlas-context-graph-node[data-element-id="${e.id}"]`);
const middle = (): string | undefined => document.querySelector<HTMLElement>('.atlas-context-graph-node.is-center')?.dataset.elementId;
const preview = (): string => document.querySelector('.atlas-context-pane-preview-host .atlas-context-preview-name')?.textContent ?? '';
const crumbs = (): string[] => [...document.querySelectorAll('.atlas-context-graph-trail > :not(.atlas-context-graph-trail-sep) , .atlas-context-graph-trail-current')].map(c => c.textContent ?? '');
const point = (on: EventTarget, type: string): void => { on.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, button: 0 }), {})); };

const go = (hash: string): void => { window.location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); };
const wheel = (): void => { document.querySelector('.atlas-context-pane-graph')!.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, clientX: 50, clientY: 50, bubbles: true, cancelable: true })); };
const fits = (): number => document.querySelectorAll('.atlas-context-graph-fit').length;

let unmount: () => void = () => {};
beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
beforeEach(() => {
  patchSlice('registry', { version: 1, worlds: [{ id: 'w1', name: 'W' }, { id: 'w2', name: 'V' }] } as unknown as WorldsRegistry);
  world(all);
  window.location.hash = `#/w/w1/element/${ada.id}`;
  const pane = document.createElement('div');
  document.body.appendChild(pane);
  unmount = mountContextTab({ pane, toasts: { success: vi.fn(), error: vi.fn(), show: vi.fn() } as never });
});
afterEach(() => { unmount(); vi.useRealTimers(); document.body.innerHTML = ''; window.location.hash = ''; });

describe('the Web while the world changes under it', () => {
  it('a save while a dot is pressed waits for the press, which lands, and what it opened stays', async () => {
    vi.useFakeTimers();
    const dot = node(quay)!;
    point(dot, 'pointerdown');
    world(but({ ...ada, description: 'She counted the hives.' } as Element));
    expect(node(quay)).toBe(dot); // still the one under the hand
    point(dot, 'pointerup');
    dot.click();
    expect([middle(), preview()]).toEqual([quay.id, 'Grey Quay']);
    await vi.advanceTimersByTimeAsync(400);
    expect([middle(), preview()]).toEqual([quay.id, 'Grey Quay']);
  });
  it('a save that changes nothing it shows leaves every dot as it is', () => {
    const dots = [ada, quay].map(node);
    world(but({ ...ada, height: 170 } as Element));
    expect([ada, quay].map(node)).toEqual(dots);
    expect(node(ada)).toBe(dots[0]);
    expect(node(quay)).toBe(dots[1]);
  });
  it('it is painted anew for a name, a line, a mark, a first sentence, and somebody new', () => {
    const anew = (elements: Element[], says: () => void): void => { const was = node(ada); world(elements); expect(node(ada)).not.toBe(was); says(); };
    let now = but({ ...quay, name: 'Black Quay' } as Element);
    anew(now, () => expect(node(quay)!.textContent).toContain('Black Quay'));
    now = but({ ...bram, location: null } as Element, now);
    anew(now, () => expect(node(bram)).toBeNull());
    now = but({ ...boat, x_review_proposed: { by: 'x' } } as Element, now);
    anew(now, () => expect(node(boat)!.classList.contains('is-proposed')).toBe(true));
    now = but({ ...now[2], description: 'It stinks of tar.' } as Element, now);
    anew(now, () => expect(node(quay)!.title).toContain('It stinks of tar.'));
    now = [...now, el(5, 'character', 'Cy', { friends: [ada.id] })];
    anew(now, () => expect(node(now[4])).not.toBeNull());
  });
  it('whomever somebody pressed on to stays in the middle as the web round them changes, with the crumbs', () => {
    node(quay)!.click();
    node(bram)!.click();
    expect(middle()).toBe(bram.id);
    world([...all, el(5, 'object', 'The oar', { location: id(3) })]);
    expect([middle(), preview()]).toEqual([bram.id, 'Bram']);
    expect(crumbs().join(' ')).toContain('Grey Quay');
    // The one on the way is deleted: what came after goes with them.
    world(all.filter(e => e.id !== quay.id).map(e => ({ ...e, location: null }) as unknown as Element));
    expect([middle(), preview()]).toEqual([ada.id, 'Bram']);
    world([ada, boat]);
    expect([middle(), preview()]).toEqual([ada.id, 'Ada']);
  });
  it('another page, and another world, never wait for a press', () => {
    point(node(quay)!, 'pointerdown');
    world([el(9, 'character', 'Somebody else')], 'w2');
    expect(node(ada)).toBeNull();
    world(all);
    point(node(quay)!, 'pointerdown');
    window.location.hash = `#/w/w1/element/${bram.id}`;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(middle()).toBe(bram.id);
  });
  it('somebody\'s zoom stays through a save, with the press that leads out of it, and goes with whoever was in the middle', () => {
    const at = (e: Element): string => `${node(e)!.style.left} ${node(e)!.style.top}`;
    const rest = at(quay);
    wheel();
    const near = at(quay);
    expect(near).not.toBe(rest);
    world(but({ ...quay, name: 'Black Quay' } as Element));
    expect([at(quay), fits()]).toEqual([near, 1]);
    node(bram)!.click();
    wheel();
    world(all.filter(e => e !== bram));
    expect([middle(), fits(), at(quay)]).toEqual([ada.id, 0, at(quay)]);
  });
  it('the words on the lines of a web somebody has zoomed keep the room they had', () => {
    const was = [HTMLElement.prototype.getBoundingClientRect, Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!, Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!] as const;
    const is = (e: HTMLElement, c: string): boolean => e.classList.contains(`atlas-context-graph-${c}`);
    const words = (e: HTMLElement): number[] => [...e.querySelectorAll('button')].map(b => b.textContent!.length);
    HTMLElement.prototype.getBoundingClientRect = () => ({ width: 342, height: 512, left: 0, top: 0, right: 342, bottom: 512 }) as DOMRect;
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get(this: HTMLElement) { return is(this, 'tie') ? Math.max(...words(this)) * 5.1 + 10 : is(this, 'node-label') ? Math.min(140, this.textContent!.length * 5.3) : 36; } });
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return is(this, 'tie') ? words(this).length * 14.3 + 2 : is(this, 'node-label') ? 12 : 36; } });
    try {
      const people = [1, 2, 11, 12, 13, 14].map(n => el(n, 'character', `Person Number ${n}`));
      const tie = (n: number, a: number, b: number, word: string): Element => el(n, 'relation', '', { supertype: 'Personal', subtype: word, actor: id(a), characters: [id(b)] });
      const ties = [[1, 2], [1, 11], [1, 12], [1, 13], [2, 11], [12, 13], [11, 12], [1, 14], [14, 2]].flatMap(([a, b], i) => [tie(50 + i, a, b, 'the one who knows about the scale'), tie(80 + i, a, b, 'rival')]);
      const waiting = (): number => document.querySelectorAll('.atlas-context-graph-tie.is-word-hidden').length;
      world([...people, ...ties]);
      expect(document.querySelectorAll('.atlas-context-graph-tie')).toHaveLength(9);
      expect(waiting()).toBe(0);
      wheel();
      const seen = waiting();
      world([...people.map(p => (p.id === id(13) ? { ...p, name: 'Person Number 15' } as Element : p)), ...ties]);
      expect(waiting()).toBeLessThanOrEqual(seen);
      document.querySelector('.atlas-context-pane-graph')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      expect(waiting()).toBe(0);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = was[0];
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', was[1]);
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', was[2]);
    }
  });
  describe('in the writing room', () => {
    const tale = el(7, 'narrative', 'The tale', { characters: [ada.id] });
    beforeEach(() => { world([...all, tale]); go(`#/w/w1/writing/${tale.id}`); });
    it('whoever is previewed stays through a save, the story itself too', () => {
      expect([middle(), preview()]).toEqual([tale.id, '']);
      for (const [who, name] of [[ada, 'Ada'], [tale, 'The tale']] as const) {
        node(who)!.click();
        expect(preview()).toBe(name);
        world([...all, { ...tale, story: `${name} sat down.` } as Element]);
        expect(preview()).toBe(name);
      }
    });
    it('the menu of somebody who is deleted closes: it could still put them in the story', () => {
      const menu = (): globalThis.Element | null => document.querySelector('.atlas-context-graph-node-menu');
      node(ada)!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      world([...all, { ...tale, story: 'More.' } as Element]);
      expect(menu()).not.toBeNull();
      world([bram, quay, boat, tale]);
      expect(menu()).toBeNull();
    });
  });
  it('on a page of the hidden room a press is waited for too, and hiding the room leaves none of it in the preview', () => {
    const line = el(8, 'narrative', 'A line', { supertype: 'Message', x_room_of: 'w1', characters: [ada.id] });
    const hide = (hideRoom: boolean): void => patchSlice('ui', { ...getState().ui, hideRoom });
    hide(false);
    world([...all, line]);
    node(line)!.click();
    expect([middle(), preview()]).toEqual([line.id, 'A line']);
    hide(true);
    expect([middle(), preview()]).toEqual([ada.id, 'Ada']);
    go(`#/w/w1/element/${line.id}`);
    const dot = node(ada)!;
    point(dot, 'pointerdown');
    world([...all, { ...line, name: 'Another line' } as Element]);
    expect(node(ada)).toBe(dot);
  });
  it('the page\'s own name is followed by the crumb home', () => {
    node(quay)!.click();
    world(but({ ...ada, name: 'Ada Lind' } as Element));
    expect(crumbs()[0]).toContain('Ada Lind');
    expect(middle()).toBe(quay.id);
  });
});
