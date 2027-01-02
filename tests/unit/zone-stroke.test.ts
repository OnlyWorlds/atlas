/** What a stroke over the map becomes (`zone-stroke.ts`), and the two sets of words on the strip. */
import { describe, expect, it } from 'vitest';
import { landingOf, secondFinger, withoutLastStep, withStroke, type DraftPoint } from '../../src/tabs/right/zone-stroke';
import { stripOf } from '../../src/tabs/right/zone-drawing-overlay';
import type { Point } from '../../src/visualization/leaflet-2d/ZoneGeometry';

const SIZE = { width: 2000, height: 3000 };
const SCALE = 0.17; // a phone with the whole map in view: one pixel is about six units
const island = (n = 120, r = 700, cx = 1000, cy = 1500): Point[] => Array.from({ length: n }, (_, i) => {
  const t = (i / n) * Math.PI * 1.9; const k = r * (1 + 0.15 * Math.sin(9 * t) + 0.06 * Math.sin(23 * t));
  return { x: cx + k * Math.cos(t), y: cy + k * Math.sin(t) };
});
const line = (...at: [number, number][]): Point[] => at.map(([x, y]) => ({ x, y }));
/** From a to b in steps of 12 units. */
const straight = (a: [number, number], b: [number, number]): Point[] => {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 12);
  return Array.from({ length: n + 1 }, (_, i) => ({ x: a[0] + ((b[0] - a[0]) * i) / n, y: a[1] + ((b[1] - a[1]) * i) / n }));
};
const points = (s: Point[], mode: 'polygon' | 'line' = 'polygon'): Point[] => { const l = landingOf(s, mode, SIZE, SCALE); return l.fate === 'shape' ? l.points : []; };

describe('a stroke lands', () => {
  it('as the few points that carry its shape, ninety at most, whole numbers on the map', () => {
    const kept = points(island());
    expect(kept.length).toBeGreaterThan(12);
    expect(kept.length).toBeLessThanOrEqual(90);
    expect(kept.every(p => Number.isInteger(p.x) && Number.isInteger(p.y))).toBe(true);
    expect(landingOf(island(), 'polygon', SIZE, SCALE)).toMatchObject({ cut: false });
  });
  it('follows a ragged coast within four pixels of the hand, however quick the finger was', () => {
    // Headlands every ten pixels or so, eighteen out and back.
    const coast = Array.from({ length: 30 }, (_, i): Point => ({ x: 600 + (i % 2 ? 110 : 0), y: 200 + i * 75 }));
    const off = (p: Point, a: Point, b: Point): number => {
      const l = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = l === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l));
      return Math.hypot(p.x - a.x - t * (b.x - a.x), p.y - a.y - t * (b.y - a.y));
    };
    for (const px of [2, 5, 9]) {
      const hand = coast.slice(1).flatMap((b, i) => { const a = coast[i], n = Math.ceil((Math.hypot(b.x - a.x, b.y - a.y) * SCALE) / px); return Array.from({ length: n }, (_, k) => ({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n })); });
      const kept = points(hand, 'line');
      expect(kept.length).toBeLessThanOrEqual(90);
      const worst = Math.max(...hand.map(p => Math.min(...kept.slice(1).map((q, i) => off(p, kept[i], q))))) * SCALE;
      expect(worst, `a sample every ${px} px`).toBeLessThan(4);
    }
  });
  it('a press that moves under eight pixels is a tap', () => {
    expect(landingOf(line([100, 100], [120, 110], [140, 100]), 'polygon', SIZE, SCALE).fate).toBe('tap');
    expect(landingOf([], 'polygon', SIZE, SCALE).fate).toBe('tap');
  });
  it('one that is no shape leaves nothing: a short straight swipe is no area, and is a line', () => {
    const swipe = straight([600, 600], [690, 600]); // fifteen pixels
    expect(landingOf(swipe, 'polygon', SIZE, SCALE)).toEqual({ fate: 'nothing', outside: false });
    expect(points(swipe, 'line')).toEqual(line([600, 600], [690, 600]));
  });
});

describe('a stroke that leaves the map', () => {
  it('is cut at the edge, and the cut side is one side, not a row of points on it', () => {
    const wide = island(160, 1300); // over both sides of a map 2000 wide
    const l = landingOf(wide, 'polygon', SIZE, SCALE);
    expect(l).toMatchObject({ fate: 'shape', cut: true });
    const kept = points(wide);
    expect(kept.every(p => p.x >= 0 && p.x <= 2000 && p.y >= 0 && p.y <= 3000)).toBe(true);
    // No more than two points in a row on one side.
    for (const x of [0, 2000]) for (let i = 0; i + 2 < kept.length; i++) expect(kept.slice(i, i + 3).every(p => p.x === x)).toBe(false);
  });
  it('a river that runs off the map ends at its edge', () => {
    const river = [...straight([1000, 1500], [1990, 1500]), ...straight([2050, 1500], [2300, 2400])];
    const kept = points(river, 'line');
    expect(kept[0]).toEqual({ x: 1000, y: 1500 });
    expect(kept[kept.length - 1]).toEqual({ x: 2000, y: 1500 });
    expect(landingOf(river, 'line', SIZE, SCALE)).toMatchObject({ cut: true });
  });
  it('a hair over the edge is on it, and one beside the map altogether leaves nothing', () => {
    const hair = island().map(p => ({ x: Math.min(p.x, 1000) - 210, y: p.y })); // some units over
    expect(Math.min(...hair.map(p => p.x))).toBeLessThan(0);
    expect(landingOf(hair.map(p => ({ ...p, x: Math.max(p.x, -15) })), 'polygon', SIZE, SCALE)).toMatchObject({ fate: 'shape', cut: false });
    expect(landingOf(island(120, 300, -600, 1500), 'polygon', SIZE, SCALE)).toEqual({ fate: 'nothing', outside: true });
  });
});

describe('a second finger', () => {
  const half = island().slice(0, 70);
  it('in the first quarter of a second was a pinch, however far the stroke got', () => {
    expect(secondFinger(half, 249, 'polygon', SIZE, SCALE)).toBe('pinch');
    expect(secondFinger(half, 250, 'polygon', SIZE, SCALE)).toBe('ignored');
  });
  it('later too, while the stroke is no shape', () => {
    expect(secondFinger(straight([600, 600], [900, 600]), 2000, 'polygon', SIZE, SCALE)).toBe('pinch');
    expect(secondFinger(straight([600, 600], [900, 600]), 2000, 'line', SIZE, SCALE)).toBe('ignored');
  });
});

describe('strokes and taps in one shape', () => {
  const tap = (x: number, y: number, step: number): DraftPoint => ({ x, y, step });
  const A = line([100, 100], [500, 100], [500, 500]), B = line([400, 700], [100, 700], [50, 400]);
  it('Undo takes the last stroke whole, then the one before', () => {
    const both = withStroke(withStroke([], A, 'polygon'), B, 'polygon');
    expect(both).toHaveLength(6);
    expect(both.every(p => p.traced)).toBe(true);
    expect(withoutLastStep(both)).toEqual(withStroke([], A, 'polygon'));
    expect(withoutLastStep(withoutLastStep(both))).toEqual([]);
  });
  it('or the last tapped point, wherever in the outline it went', () => {
    const shape = [tap(0, 0, 1), tap(50, 0, 4), tap(100, 0, 2), tap(100, 100, 3)];
    expect(withoutLastStep(shape).map(p => p.step)).toEqual([1, 2, 3]);
  });
  it('a stray tap or two before a stroke are no corner of it; a shape before it is kept', () => {
    for (const stray of [[tap(1900, 2900, 1)], [tap(1900, 2900, 1), tap(10, 10, 2)]]) {
      expect(withStroke(stray, A, 'polygon').map(({ x, y }) => ({ x, y }))).toEqual(A);
    }
    const shape = [tap(0, 0, 1), tap(100, 0, 2), tap(100, 100, 3)];
    expect(withStroke(shape, B, 'polygon')).toHaveLength(6);
    expect(withStroke([tap(1, 1, 1)], A, 'line')).toHaveLength(3);
    expect(withStroke([tap(1, 1, 1), tap(9, 9, 2)], A, 'line')).toHaveLength(5);
  });
});

describe('the words on the strip', () => {
  it('a finger: what to do, no key, no count, no degrees; Done once there is a shape', () => {
    const s = stripOf({ finger: true, mode: 'polygon', count: 0, trace: true });
    expect(s).toEqual({ lead: 'Draw with your finger', count: null, hint: null, trace: false, keys: false, undo: false, done: null });
    expect(stripOf({ finger: true, mode: 'polygon', count: 2, trace: true })).toMatchObject({ undo: true, done: null });
    expect(stripOf({ finger: true, mode: 'polygon', count: 3, trace: true }).done).toEqual({ label: 'Done', ready: true });
    expect(stripOf({ finger: true, mode: 'line', count: 2, trace: true }).done).toEqual({ label: 'Done', ready: true });
  });
  it('a mouse: the shape, the count, the keys and Trace', () => {
    expect(stripOf({ finger: false, mode: 'polygon', count: 2, trace: false }))
      .toEqual({ lead: '', count: '2', hint: 'snap', trace: true, keys: true, undo: true, done: { label: 'Finish', ready: false } });
    expect(stripOf({ finger: false, mode: 'line', count: 2, trace: true })).toMatchObject({ lead: '', hint: 'trace', done: { ready: true } });
    expect(stripOf({ finger: false, mode: 'polygon', count: 0, trace: true }).count).toBeNull();
  });
});
