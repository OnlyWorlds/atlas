/**
 * Which ticked parents are given up so that nothing stands under itself: the same as asking each of them
 * again and again until none does, which is how it was first written, and in one walk instead.
 */
import { describe, expect, it } from 'vitest';
import { parentsGivenUp } from '../../src/import/parent-loops';

/** The first way: every ticked one asked in order, each given up at once, until a round gives up none. */
function slowly(order: string[], theirs: Map<string, string>, mine: Map<string, string>): string[] {
  const taken = new Map(theirs);
  const loops = (id: string): boolean => {
    const seen = new Set<string>();
    for (let at = taken.get(id) ?? mine.get(id); at && !seen.has(at); at = taken.get(at) ?? mine.get(at)) { if (at === id) return true; seen.add(at); }
    return false;
  };
  const out: string[] = [];
  for (let again = true; again;) {
    again = false;
    for (const id of order) if (taken.has(id) && loops(id)) { taken.delete(id); out.push(id); again = true; }
  }
  return out.sort();
}

describe('the parents that are given up', () => {
  it('are the same ones as before: 5,000 small worlds made by chance', () => {
    let seed = 11;
    const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor((seed / 0x7fffffff) * n); };
    let some = 0;
    for (let i = 0; i < 5000; i++) {
      const n = 2 + rnd(9);
      const mine = new Map<string, string>();
      // Mine is a tree, but now and then a world is not.
      for (let k = 1; k < n; k++) if (rnd(6)) mine.set(`e${k}`, `e${rnd(20) ? rnd(k) : rnd(n)}`);
      const order = Array.from({ length: n }, (_, k) => `e${k}`).filter(() => rnd(4)).sort(() => rnd(3) - 1);
      const theirs = new Map(order.map(id => [id, `e${rnd(n)}`]));
      const got = [...parentsGivenUp(order, id => theirs.get(id), id => mine.get(id))].sort();
      expect(got, JSON.stringify([order, [...theirs], [...mine]])).toEqual(slowly(order, theirs, mine));
      if (got.length > 1) some++;
    }
    expect(some).toBeGreaterThan(500);
  });

  it('twenty thousand in a row, turned round: the time grows with their number', () => {
    const time = (n: number): number => {
      const order = Array.from({ length: n - 1 }, (_, k) => `e${k}`);
      const t0 = performance.now();
      parentsGivenUp(order, id => `e${Number(id.slice(1)) + 1}`, id => (id === 'e0' ? undefined : `e${Number(id.slice(1)) - 1}`));
      return performance.now() - t0;
    };
    time(1000);
    expect(time(20_000)).toBeLessThan(1000);
  });
});
