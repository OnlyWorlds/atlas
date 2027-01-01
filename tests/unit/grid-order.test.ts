/** The order of Home's squares where no arrival says it (`core/grid-order.ts`): by their ties, and nobody else moves. */
import { afterEach, describe, expect, it } from 'vitest';
import type { Element } from '../../src/core/types';
import { lineSum, looseOrder } from '../../src/core/grid-order';
import { gridOf, type GridEdge, type GridNode } from '../../src/core/home-grid';
import { forgetOrdersForTests, gridInput } from '../../src/middle/home-grid-picture';

/** An id that says no time (a converter's), and one that does. */
const old = (n: number): string => `00000000-0000-5000-8000-${String(n).padStart(12, '0')}`;
const born = (n: number): string => `0198cccc-${String(1000 + n)}-7000-8000-000000000000`;
const line = (source: string, target: string): GridEdge => ({ source, field: '', target, index: 0 });
const people = (...ids: string[]): GridNode[] => ids.map(id => ({ id, type: 'character' }));
const run = (nodes: GridNode[], edges: GridEdge[], per: number) => {
  const order = looseOrder(nodes, edges, per);
  const grid = gridOf(nodes, edges, per, null, new Map(order.map((id, i) => [id, i])));
  const at = new Map(grid.cells.map(c => [c.id, c]));
  return { order, at, far: Math.max(...edges.map(e => { const [a, b] = [at.get(e.source)!, at.get(e.target)!]; return Math.max(Math.abs(a.pos - b.pos), Math.abs(a.line - b.line)); })) };
};
afterEach(forgetOrdersForTests);

describe('the order by ties', () => {
  it('whoever is tied stands beside each other: a chain in any order of ids comes out in one-step lines', () => {
    const ids = [4, 9, 1, 12, 7, 2, 11, 5, 10, 3, 8, 6].map(old);
    const chain = ids.slice(1).map((id, i) => line(ids[i], id));
    const { order, far } = run(people(...ids), chain, 4);
    expect([...order].sort()).toEqual([...ids].sort());
    expect(far).toBe(1);
  });

  it('the same world gives the same order, whichever way it is handed in', () => {
    const ids = Array.from({ length: 14 }, (_, i) => old(i + 1));
    const edges = ids.flatMap((id, i) => [line(id, ids[(i * 5 + 3) % 14]), line(id, ids[(i * 3 + 1) % 14])]).filter(e => e.source !== e.target);
    expect(looseOrder(people(...ids).reverse(), edges, 4)).toEqual(looseOrder(people(...ids), edges, 4));
  });

  it('an arrival of one\'s own is kept, and nobody is moved for one', () => {
    const made = [1, 2, 3, 4, 5].map(born);
    expect(looseOrder(people(...made), [line(made[0], made[4])], 3)).toEqual([]);
    const some = people(old(1), old(2), old(3), ...made);
    const { at } = run(some, [line(old(1), made[0]), line(old(3), old(2))], 4);
    expect(made.map(id => at.get(id)!.col)).toEqual([3, 4, 5, 6, 7]);
    expect(at.get(old(1))!.col).toBe(2);
  });

  it('elements that share one arrival keep their order: they said one', () => {
    const at = '2026-12-31T10:00:00Z';
    const nodes = [3, 1, 2].map(n => ({ id: old(n), type: 'character', created_at: at }));
    expect(looseOrder(nodes, [line(old(3), old(1))], 2)).toEqual([]);
  });

  it('with people held in Locations the lines never come out longer than by their ids', () => {
    let dice = 7;
    const roll = (n: number): number => { dice = (Math.imul(dice, 1103515245) + 12345) & 0x7fffffff; return (dice >>> 8) % n; };
    for (let w = 0; w < 60; w++) {
      const nodes: GridNode[] = Array.from({ length: 16 }, (_, i) => ({ id: old(i + 1), type: i % 4 === 0 ? 'location' : 'character' }));
      const edges: GridEdge[] = nodes.flatMap(n => (n.type === 'character' && roll(2) ? [{ source: n.id, field: 'location', target: old(1 + 4 * roll(4)), index: 0 }] : [line(n.id, old(1 + roll(16)))])).filter(e => e.source !== e.target);
      const order = looseOrder(nodes, edges, 4);
      const sum = (prefer: string[]): number => lineSum(gridOf(nodes, edges, 4, null, new Map(prefer.map((id, i) => [id, i]))), edges);
      expect(sum(order)).toBeLessThanOrEqual(sum([]) + 1e-9);
    }
  });

  it('48 squares, each tied to four, in a moment', () => {
    const ids = Array.from({ length: 48 }, (_, i) => old(i + 1));
    const edges = ids.flatMap((id, i) => [7, 11, 17, 23].map(s => line(id, ids[(i + s) % 48])));
    const from = performance.now();
    looseOrder(people(...ids), edges, 8);
    expect(performance.now() - from).toBeLessThan(1500);
  });
});

describe('the order in a visit', () => {
  const mk = (id: string, more: Record<string, unknown> = {}): Element => ({ id, type: 'character', name: id.slice(-2), ...more }) as unknown as Element;
  const to = (id: string): string => `[x](ow://character/${id})`;
  const cols = (els: Element[]): [string, number][] => gridInput(els, els, null, 'w')!.grid(4).cells.map(c => [c.id, c.col] as [string, number]).sort();

  it('what is linked afterwards moves nobody, and whoever is made stands last; one that comes in from outside stands behind the others', () => {
    const ids = [1, 2, 3, 4, 5, 6, 7, 8].map(old);
    const first = ids.map((id, i) => mk(id, i < 7 ? { description: to(ids[(i * 3 + 2) % 8]) } : {}));
    const before = cols(first);
    const linked = first.map(e => (e.id === ids[7] ? { ...e, description: to(ids[0]) } as Element : e));
    expect(cols(linked)).toEqual(before);
    expect(cols([...linked, mk(born(1))]).filter(([id]) => id !== born(1))).toEqual(before);
    expect(cols([...linked, mk(born(1))]).find(([id]) => id === born(1))![1]).toBe(8);
    // By its id it would be the first.
    const late = '00000000-0000-5000-8000-000000000000';
    const after = cols([...linked, mk(late)]);
    expect([after.filter(([id]) => id !== late), after.find(([id]) => id === late)![1]]).toEqual([before, 8]);
  });

  it('nor does a late one move anybody where nobody is tied', () => {
    const some = [1, 2, 3, 4, 5].map(n => mk(old(n)));
    const before = cols(some);
    const late = '00000000-0000-5000-8000-000000000000';
    const after = cols([...some, mk(late)]);
    expect([after.filter(([id]) => id !== late), after.find(([id]) => id === late)![1]]).toEqual([before, 5]);
  });
});
