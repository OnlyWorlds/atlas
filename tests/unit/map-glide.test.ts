/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdTheGlide, stoodAt } from '../../src/visualization/leaflet-2d/glide';

const TRAIL = [{ t: 100, x: 0, y: 0 }, { t: 116, x: 10, y: 0 }, { t: 132, x: 18, y: 0 }];

it('the picture on the screen is the last one drawn a frame before the finger; before all of them, the first', () => {
  expect(stoodAt(TRAIL, 150)).toBe(TRAIL[2]);
  expect(stoodAt(TRAIL, 140)).toBe(TRAIL[1]);
  expect(stoodAt(TRAIL, 90)).toBe(TRAIL[0]);
  expect(stoodAt([], 90)).toBeNull();
});

describe('a press on the map', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  /** A map that keeps where it stands and what it was told, and moves only when it is told to. */
  function world() {
    const el = document.createElement('div'), heard: Record<string, Array<() => void>> = {}, at = { x: 0, y: 0 };
    let clock = 0; vi.spyOn(performance, 'now').mockImplementation(() => clock);
    document.elementFromPoint = () => null;
    const map = {
      _panAnim: { _inProgress: false }, _getMapPanePos: () => ({ ...at }), getContainer: () => el, stop: vi.fn(), dragging: { moved: () => false },
      on: (names: string, f: () => void) => { for (const n of names.split(' ')) (heard[n] ??= []).push(f); },
      panBy: vi.fn(([x, y]: [number, number]) => { at.x -= x; at.y -= y; }),
    };
    holdTheGlide(map as never);
    const say = (n: string) => heard[n]?.forEach(f => f());
    return { map, at, say, drawn: (t: number, x: number) => { clock = t; at.x = x; say('move'); },
      press: (t: number) => { const e = new Event('pointerdown', { bubbles: true }); Object.defineProperty(e, 'timeStamp', { value: t }); el.dispatchEvent(e); } };
  }
  it('in the glide puts it back to where it stood when the finger came down', () => {
    const w = world(); w.map._panAnim._inProgress = true;
    w.drawn(100, 0); w.drawn(116, 10); w.drawn(180, 40); w.press(140);
    expect(w.map.stop).toHaveBeenCalledOnce(); expect(w.at.x).toBe(10);
  });
  it('at rest leaves it where it is', () => {
    const w = world(); w.drawn(100, 0); w.drawn(116, 10); w.press(105);
    expect(w.map.stop).not.toHaveBeenCalled(); expect(w.map.panBy).not.toHaveBeenCalled(); expect(w.at.x).toBe(10);
  });
  it('after a zoom in between only stops: a place from before it is none in this picture', () => {
    const w = world(); w.map._panAnim._inProgress = true; w.drawn(100, 0); w.drawn(116, 10); w.say('zoom'); w.press(120);
    expect(w.map.stop).toHaveBeenCalledOnce(); expect(w.map.panBy).not.toHaveBeenCalled();
  });
});
