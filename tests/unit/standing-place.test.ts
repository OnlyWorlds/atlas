/** Where who stands at a Location's Pin finds room (`tabs/right/standing-pins.ts`), pure. */
import { describe, expect, it } from 'vitest';
import type { Box } from '../../src/tabs/right/map-label-density';
import { chooseStanding, standingPlaces, type Taken } from '../../src/tabs/right/standing-pins';

const icon: Box = { x0: 190, y0: 190, x1: 210, y1: 210 };
const base: Box = { x0: 170, y0: 190, x1: 230, y1: 230 }; // its name under it
const screen: Box = { x0: 0, y0: 0, x1: 400, y1: 400 };
const ROW = 20;
const sizeOf = (total: number) => (n: number) => ({ w: 80, h: (n + (total > n ? 1 : 0)) * ROW });
const choose = (total: number, others: Taken[] = [], view = screen) =>
  chooseStanding(total, sizeOf(total), size => standingPlaces(icon, base, size, ROW), [{ box: icon, weight: 4 }, { box: { x0: 170, y0: 213, x1: 230, y1: 230 }, weight: 3 }, ...others], view);
const apart = (a: Box, b: Box): boolean => a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0;

describe('room for who stands there', () => {
  it('is under the Location\'s own name first, never over it', () => {
    const to = choose(1);
    expect(to).toMatchObject({ shown: 1, side: 'center' });
    expect(to.box.y0).toBeGreaterThanOrEqual(base.y1);
  });
  it('is beside it where another Pin lies under', () => {
    const other: Box = { x0: 180, y0: 240, x1: 212, y1: 272 };
    const to = choose(1, [{ box: other, weight: 4 }]);
    expect(apart(to.box, other)).toBe(true);
    expect(to.side).toBe('start');
  });
  it('is for fewer of them where all have none, and the rest is a count', () => {
    const walls: Taken[] = [{ box: { x0: 0, y0: 290, x1: 400, y1: 400 }, weight: 4 }, { box: { x0: 0, y0: 0, x1: 400, y1: 150 }, weight: 4 }];
    const to = choose(6, walls);
    expect(to.shown).toBeLessThan(6);
    expect(to.shown).toBeGreaterThan(0);
    for (const w of walls) expect(apart(to.box, w.box)).toBe(true);
  });
  it('is inside the map while there is any, and always somewhere', () => {
    const low = choose(1, [], { x0: 0, y0: 0, x1: 400, y1: 240 });
    expect(low.box.y1).toBeLessThanOrEqual(240);
    expect(choose(4, [{ box: { x0: -500, y0: -500, x1: 900, y1: 900 }, weight: 1 }]).shown).toBe(1);
  });
  it('is off a drawn shore where another place is free, and on it rather than with fewer names or over a Pin', () => {
    const under: Box = { x0: 0, y0: 235, x1: 400, y1: 250 };
    const meets = (a: Box) => (b: Box): boolean => !apart(a, b);
    const at = (total: number, line: (b: Box) => boolean, taken: Taken[] = []) =>
      chooseStanding(total, sizeOf(total), size => standingPlaces(icon, base, size, ROW), [{ box: base, weight: 3 }, ...taken], screen, line);
    expect(at(1, () => false)).toMatchObject({ side: 'center' });
    const off = at(1, meets(under));
    expect(apart(off.box, under)).toBe(true);
    expect(apart(off.box, base)).toBe(true);
    // A line everywhere: the first free place, with everybody.
    expect(at(3, () => true)).toEqual(at(3, () => false));
  });
  it('is the same each time', () => { expect(choose(5)).toEqual(choose(5)); });
});
