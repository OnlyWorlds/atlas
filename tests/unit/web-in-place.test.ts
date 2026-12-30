/**
 * The Web while the world changes under it (`context-tab.ts` `refreshInPlace`, `context-pane-graph.ts` `refresh`): a
 * press that began on it lands, whomever somebody pressed on to stays in the middle, and it is painted anew only where
 * it shows something else.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { patchSlice } from '../../src/core/state';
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
  it('the page\'s own name is followed by the crumb home', () => {
    node(quay)!.click();
    world(but({ ...ada, name: 'Ada Lind' } as Element));
    expect(crumbs()[0]).toContain('Ada Lind');
    expect(middle()).toBe(quay.id);
  });
});
