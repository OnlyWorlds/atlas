/** Somebody beside a house is drawn beside it (`pin-steps.ts`): who steps, how far, and what they never step onto. */
import { describe, expect, it } from 'vitest';
import { coveredShare, stepsAside, type Sign } from '../../src/tabs/right/pin-steps';

const SIZE = 24;
const house = (id: string, x: number, y: number): Sign => ({ id, x, y, size: SIZE, person: false });
const person = (id: string, x: number, y: number): Sign => ({ id, x, y, size: SIZE, person: true });
const apart = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);
const stands = (s: Sign, steps: ReadonlyMap<string, { x: number; y: number }>): { x: number; y: number } =>
  ({ x: s.x + (steps.get(s.id)?.x ?? 0), y: s.y + (steps.get(s.id)?.y ?? 0) });

describe('a step aside', () => {
  it('goes away from the house, to the side they stand on, until the two stand apart', () => {
    const inn = house('inn', 100, 100), ferre = person('ferre', 108, 100);
    const steps = stepsAside([inn, ferre]);
    expect([...steps.keys()]).toEqual(['ferre']);
    expect(steps.get('ferre')).toEqual({ x: 18, y: 0 }); // 26 between the middles: two halves and two pixels of air
    const north = stepsAside([inn, person('ferre', 100, 94)]).get('ferre')!;
    expect(north).toEqual({ x: 0, y: -20 });
  });

  it('is none where no more than a quarter is covered', () => {
    expect(stepsAside([house('inn', 100, 100), person('ferre', 118, 100)]).size).toBe(0); // a quarter to the pixel
    expect(stepsAside([house('inn', 100, 100), person('ferre', 117, 100)]).size).toBe(1);
  });

  it('from the very same spot goes down and to the right, and no further than a sign is wide', () => {
    const to = stepsAside([house('inn', 100, 100), person('ferre', 100, 100)]).get('ferre')!;
    expect(to.x).toBe(to.y);
    expect(to.x).toBeGreaterThan(0);
    expect(Math.hypot(to.x, to.y)).toBeLessThanOrEqual(SIZE + 1);
  });

  it('is never a house\'s, nor an Event\'s: two of those lie as they lie', () => {
    expect(stepsAside([house('inn', 100, 100), house('mill', 104, 100)]).size).toBe(0);
  });

  it('of two people is the later one\'s', () => {
    const two = [person('b', 104, 100), person('a', 100, 100)];
    expect([...stepsAside(two).keys()]).toEqual(['b']);
    expect(stepsAside([...two].reverse())).toEqual(stepsAside(two));
  });

  it('goes to the nearest free side where a third stands', () => {
    const inn = house('inn', 100, 100), mill = house('mill', 130, 100), ferre = person('ferre', 108, 101);
    const at = stands(ferre, stepsAside([inn, mill, ferre]));
    expect(coveredShare(ferre, at, inn, inn)).toBeLessThanOrEqual(0.25);
    expect(coveredShare(ferre, at, mill, mill)).toBeLessThanOrEqual(0.25);
    expect(at.y).toBeGreaterThan(101); // they stood a little to the south of it
  });

  it('is not onto somebody who comes later', () => {
    const steps = stepsAside([house('inn', 100, 100), person('a', 108, 100), person('b', 126, 100)]);
    expect(steps.has('a')).toBe(true);
    expect(steps.has('b')).toBe(false);
  });

  it('is none where nothing is free: they stay, on top', () => {
    const ring = Array.from({ length: 24 }, (_, i) => house(`h${i}`, 100 + 24 * Math.cos(i * Math.PI / 12), 100 + 24 * Math.sin(i * Math.PI / 12)));
    expect(stepsAside([house('inn', 100, 100), ...ring, person('ferre', 102, 100)]).size).toBe(0);
  });

  it('off a name that stands for its Pin goes where the name is low', () => {
    const wood: Sign = { id: 'wood', x: 100, y: 100, size: SIZE, person: false, box: { w: 90, h: 18 } };
    const ferre = person('ferre', 110, 102);
    const at = stands(ferre, stepsAside([wood, ferre]));
    expect(coveredShare(ferre, at, wood, wood)).toBeLessThan(0.1);
    expect(at.y).toBeGreaterThan(115); // under the letters, not along them
  });
});

/** The same numbers each time. */
function dice(seed: number): () => number {
  let s = seed * 2654435761 >>> 0;
  return () => { s = (s ^ (s << 13)) >>> 0; s ^= s >>> 17; s = (s ^ (s << 5)) >>> 0; return s / 4294967296; };
}

it('on a hundred maps: nobody under a house where a side is free, no step longer than a sign, the same each time', () => {
  let stepped = 0, stayed = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const next = dice(seed);
    const signs: Sign[] = Array.from({ length: 4 + Math.floor(next() * 40) }, (_, i) =>
      ({ id: `p${String(i).padStart(2, '0')}`, x: next() * 320, y: next() * 320, size: 13 + Math.floor(next() * 2) * 19, person: next() < 0.5 }))
      .map((s, _, all) => ({ ...s, size: all[0].size }));
    const steps = stepsAside(signs);
    expect(stepsAside([...signs].reverse()), `map ${seed}`).toEqual(steps);
    for (const p of signs) {
      const by = steps.get(p.id);
      if (!p.person) { expect(by).toBeUndefined(); continue; }
      const at = stands(p, steps);
      const on = signs.filter(o => o.id !== p.id && coveredShare(p, at, o, stands(o, steps)) > 0.25);
      if (by) {
        stepped++;
        expect(apart(p, at), `map ${seed}`).toBeLessThanOrEqual(p.size + 1);
        expect(on, `map ${seed}: ${p.id} steps onto nobody`).toEqual([]);
      } else if (on.some(o => !o.person)) {
        stayed++;
        // Every side is taken, a whole sign's width off.
        for (let k = 0; k < 8; k++) {
          const to = { x: p.x + p.size * Math.cos(k * Math.PI / 4), y: p.y + p.size * Math.sin(k * Math.PI / 4) };
          const house = on.filter(o => !o.person);
          const free = signs.every(o => o.id === p.id || (coveredShare(p, to, o, stands(o, steps)) <= 0.2 && coveredShare(p, to, o, o) <= 0.2));
          expect(free && house.length === 1, `map ${seed}: ${p.id} had a side to go to`).toBe(false);
        }
      }
    }
  }
  expect(stepped).toBeGreaterThan(100);
  expect(stayed).toBeGreaterThan(0);
});
