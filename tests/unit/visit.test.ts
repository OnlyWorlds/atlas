/** A visit ends when Atlas is closed, or when nothing was pressed or typed in it for four hours (`core/visit.ts`). */
import { describe, expect, it } from 'vitest';
import { VISIT_GAP_MS, Visits } from '../../src/core/visit';

const T = Date.parse('2026-12-31T20:00:00Z');
const H = 3_600_000;

describe('a visit', () => {
  it('goes on while something is pressed within four hours, however long it lasts', () => {
    const v = new Visits(T);
    for (let h = 1; h <= 12; h++) { v.touch(T + h * 3 * H); expect(v.number(T + h * 3 * H)).toBe(1); }
    expect(v.number(T + 36 * H + VISIT_GAP_MS - 1)).toBe(1);
    expect(v.waiting(T + 36 * H + VISIT_GAP_MS - 1)).toBe(false);
  });

  it('is over once four hours went by, and the next begins once, however long nobody comes', () => {
    const v = new Visits(T);
    expect(v.number(T + VISIT_GAP_MS)).toBe(2);
    expect(v.waiting(T + VISIT_GAP_MS)).toBe(true);
    expect(v.number(T + 30 * H)).toBe(2);
    v.touch(T + 30 * H);
    expect(v.number(T + 30 * H)).toBe(2);
    expect(v.waiting(T + 30 * H)).toBe(false);
    expect(v.number(T + 34 * H)).toBe(3);
  });

  it('a press after four hours that nobody asked about is a new visit too', () => {
    const v = new Visits(T);
    v.touch(T + 5 * H);
    expect(v.number(T + 5 * H)).toBe(2);
    expect(v.waiting(T + 5 * H)).toBe(false);
  });
});
