/**
 * Where a tie's words stand on Home's grid at rest (`src/core/grid-words.ts`, 1.152.0): clear of everything in a
 * larger world, where they cover least in a small one, narrower and shorter before they are left out.
 */
import { describe, expect, it } from 'vitest';
import { askedSpot, headSpot, meets, restSpot, restWords, shorterWords, type Box, type GridLine, type GridScene, type Size } from '../../src/core/grid-words';

const line = (ends: string, from: [number, number], to: [number, number]): GridLine => {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const at = (d: number) => ({ x: from[0] + (to[0] - from[0]) * d / length, y: from[1] + (to[1] - from[1]) * d / length });
  return { ends: ends.split(' '), length, at, points: Array.from({ length: Math.ceil(length / 6) + 1 }, (_, i) => at(Math.min(length, i * 6))) };
};
const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });
/** 48 px squares, their icons and names, by where each begins. */
const scene = (squares: Record<string, [number, number]>, lines: GridLine[], more: Partial<GridScene> = {}): GridScene => {
  const all = Object.entries(squares);
  return {
    width: 340, height: 300, above: 20, lines,
    squares: all.map(([, [x, y]]) => box(x, y, x + 48, y + 48)),
    squareOf: new Map(all.map(([id, [x, y]]) => [id, box(x, y, x + 48, y + 48)])),
    icons: all.map(([, [x, y]]) => box(x + 13, y + 13, x + 35, y + 35)),
    names: all.map(([, [x, y]]) => box(x - 6, y + 52, x + 54, y + 67)),
    ...more,
  };
};
const word: Size = { w: 40, h: 16 };
const rowsOf = (...widths: number[]): Size => {
  const h = widths.length * 16;
  return { w: Math.max(...widths), h, rows: widths.map((w, i) => box(-w / 2, i * 16 - h / 2, w / 2, (i + 1) * 16 - h / 2)) };
};

describe('a clear spot', () => {
  it('is the middle of its line, and further along where a name, a square, another word or another line is there', () => {
    const l = line('a b', [0, 100], [300, 100]);
    const far = { a: [-100, 80] as [number, number], b: [400, 80] as [number, number] };
    expect(restSpot(scene(far, [l]), l, word, [], null, false)).toMatchObject({ x: 150, y: 100 });
    const busy: Array<[string, GridScene, Box[]]> = [
      ['name', scene(far, [l], { names: [box(120, 90, 180, 110)] }), []],
      ['square', scene({ ...far, c: [126, 80] }, [l]), []],
      ['word', scene(far, [l]), [box(120, 90, 180, 110)]],
      ['line', scene(far, [l, line('c d', [150, 0], [150, 200])]), []],
    ];
    for (const [what, s, taken] of busy) {
      const spot = restSpot(s, l, word, taken, null, false)!;
      expect(spot, what).not.toBeNull();
      expect(Math.abs(spot.x - 150), what).toBeGreaterThan(15);
      expect(Math.abs(spot.x - 150), what).toBeLessThan(75);
    }
  });

  it('is none between two squares side by side, over the top of the grid, or where another line runs along it', () => {
    const near = line('a b', [24, 24], [110, 24]);
    const side = scene({ a: [0, 0], b: [86, 0] }, [near]);
    expect(restSpot(side, near, word, [], null, false)).toBeNull();
    const high = line('a b', [0, -16], [300, -16]);
    expect(restSpot(scene({}, [high], { above: 10 }), high, word, [], null, false)).toBeNull();
    expect(restSpot(scene({}, [high], { above: 26 }), high, word, [], null, false)).not.toBeNull();
    const l = line('a b', [0, 100], [300, 100]);
    expect(restSpot(scene({}, [l, line('a c', [0, 104], [300, 104])]), l, word, [], null, false)).toBeNull();
    // Drawn twice, a link each way: that is no other line.
    expect(restSpot(scene({}, [l, line('b a', [0, 104], [300, 104])]), l, word, [], null, false)).not.toBeNull();
  });
});

it('stands along a straight run of its line rather than over the corner in the middle of it', () => {
  // Up 100 beside a square, then 130 to the right over its top: the middle of the way is a little past the corner.
  const at = (d: number) => (d <= 100 ? { x: 60, y: 100 - d } : { x: d - 40, y: 0 });
  const bent: GridLine = { ends: ['a', 'b'], length: 230, at, points: Array.from({ length: 40 }, (_, i) => at(Math.min(230, i * 6))) };
  const spot = restSpot(scene({ e: [0, 14] }, [bent]), bent, { w: 120, h: 16 }, [], null, false)!;
  expect(spot.y).toBe(0);
  expect(spot.x).toBeGreaterThan(105);
  expect(spot.x).toBeLessThan(140);
});

describe('in a small world', () => {
  const near = line('a b', [24, 24], [110, 24]);
  const side = scene({ a: [0, 0], b: [86, 0] }, [near]);

  it('a word may lie over a square\'s edge, never over its icon or a name', () => {
    const spot = restSpot(side, near, { w: 60, h: 16 }, [], null, true)!;
    expect(spot).toMatchObject({ x: 67, y: 24 });
    expect(restSpot(side, near, { w: 70, h: 16 }, [], null, true)).toBeNull();
    // Three rows reach neither name; four do.
    expect(restSpot(side, near, rowsOf(40, 50, 40), [], null, true)).not.toBeNull();
    expect(restSpot(side, near, rowsOf(40, 50, 40, 50, 40), [], null, true)).toBeNull();
  });

  it('its own head is never under its letters: beside a short row, or between two', () => {
    const head = headSpot(side, near, 'a')!;
    expect([head.x, head.y]).toEqual([expect.closeTo(50, -0.5), 24]);
    expect(restSpot(side, near, { w: 60, h: 16 }, [], head, true)).toBeNull();
    const two = restSpot(side, near, rowsOf(50, 16), [], head, true)!;
    expect(two.y).toBe(24);
    expect(two.boxes).toHaveLength(2);
  });

  it('it stands where it covers least, not the first place it may', () => {
    const l = line('a b', [0, 100], [300, 100]);
    const small = (lines: GridLine[], squares = {}): number => restSpot(scene(squares, [l, ...lines]), l, { w: 60, h: 16 }, [], null, true)!.x;
    const down = (x: number, ends = 'c d'): GridLine => line(ends, [x, 0], [x, 200]);
    // Lines cross it all the way, two at a time in its first half and one in the rest.
    const far = [20, 40, 80, 100, 140, 160].map(x => down(x)), near = [215, 265].map(x => down(x));
    expect(small([...far, ...near])).toBeGreaterThan(180);
    // The same with a square's edge in the middle: beside the square.
    const all = Array.from({ length: 11 }, (_, i) => down(5 + i * 29));
    expect(Math.abs(small(all, { c: [126, 100] }) - 150)).toBeGreaterThanOrEqual(54);
  });
});

describe('a word one could read on two lines', () => {
  const l = line('a b', [0, 100], [300, 100]);
  const at = (others: GridLine[], small = true, own = l): number | null => restSpot(scene({}, [own, ...others]), own, { w: 60, h: 16 }, [], null, small)?.x ?? null;

  it('stands on a stretch of its own line that is its alone, and waits where it has none, in a small world too', () => {
    // Another runs along beside it for the first two thirds; then all the way.
    expect(at([line('c d', [0, 104], [200, 104])])).toBeGreaterThan(228);
    expect(at([line('c d', [0, 104], [300, 104])])).toBeNull();
    expect(at([line('c d', [0, 109], [300, 109])])).toBeNull();
    expect(at([line('c d', [0, 125], [300, 125])])).toBe(150);
    // One at a slant that is nearly its own, too.
    expect(at([line('c d', [120, 92], [180, 112])], true, line('a b', [110, 100], [190, 100]))).toBeNull();
  });

  it('may lie over a line that only crosses, but not where several go to the same square', () => {
    const cross = (ends: string) => [130, 150, 170].map(x => line(ends, [x, 0], [x, 200]));
    const short = line('a b', [120, 100], [180, 100]);
    expect(at(cross('c d'), true, short)).not.toBeNull();
    // Written on its own flat line it is that one's, whoever else goes to its square.
    expect(at(cross('b d'), true, short)).not.toBeNull();
    // Drawn from edge to edge, shorter than its word: still its own.
    expect(at(cross('b d'), true, line('a b', [140, 100], [166, 100]))).not.toBeNull();
    const steep = line('a b', [150, 60], [150, 140]);
    const slant = (ends: string) => [80, 95, 110, 125].map(y => line(ends, [110, y - 40], [190, y + 40]));
    expect(at(slant('c d'), true, steep)).not.toBeNull();
    expect(at(slant('b d'), true, steep)).toBeNull();
  });

  it('is not written right over a flat line that its own only crosses', () => {
    const steep = line('a b', [150, 40], [150, 100]);
    // The flat one at the foot of it: the word stands well over it.
    const spot = restSpot(scene({}, [steep, line('c d', [100, 100], [200, 100])]), steep, { w: 60, h: 16 }, [], null, true)!;
    expect(spot.y).toBeLessThanOrEqual(84);
    expect(restSpot(scene({}, [steep, line('c d', [100, 100], [200, 100])], { names: [box(100, 20, 200, 78)] }), steep, { w: 60, h: 16 }, [], null, true)).toBeNull();
  });

  it('stands all the same when it is asked for', () => {
    const s = scene({}, [l, line('c d', [0, 104], [300, 104])]);
    expect(restSpot(s, l, { w: 60, h: 16 }, [], null, true, true)!.x).toBe(150);
  });
});

it('a head that points up keeps the letters off its foot', () => {
  const up = line('a b', [24, 100], [24, 128]);
  const s = scene({ a: [0, 34], b: [0, 128] }, [up], { names: [], icons: [] });
  const head = headSpot(s, up, 'b')!;
  const spot = restSpot(s, up, { w: 30, h: 16 }, [], head, true)!;
  expect(spot.boxes.every(b => !meets(b, head.box))).toBe(true);
});

describe('every word at rest', () => {
  const item = (ends: string, sizes: Size[], to: string | null = null) => ({ id: ends, ends: ends.split(' '), to, sizes: () => sizes });
  const near = line('a b', [24, 24], [110, 24]);
  const over = line('a c', [24, -8], [196, -8]);
  const side = scene({ a: [0, 0], b: [86, 0], c: [172, 0] }, [near, over]);

  it('a larger world leaves out what has no clear spot; a small one makes it narrower or shorter until it stands', () => {
    const sizes = [{ w: 90, h: 16 }, { w: 80, h: 32 }, { w: 40, h: 16 }];
    expect([...restWords(side, [item('a b', sizes), item('a c', sizes)], false).keys()]).toEqual(['a c']);
    const small = restWords(side, [item('a b', sizes), item('a c', sizes)], true);
    expect([small.get('a b')!.size, small.get('a c')!.size]).toEqual([2, 0]);
    expect(restWords(side, [item('a b', [{ w: 90, h: 16 }])], true).size).toBe(0);
    // In the larger one a word stands as it is or not at all, though a shorter one would have room.
    expect(restWords(side, [item('a c', [{ w: 400, h: 16 }, word])], false).size).toBe(0);
  });

  it('no two of them meet, heads included, and a word goes with its head', () => {
    const out = restWords(side, [item('a c', [word], 'c'), item('a b', [word], 'a')], true);
    const boxes = [...out.values()].flatMap(r => [...r.spot.boxes, r.head!.box]);
    expect(boxes).toHaveLength(4);
    boxes.forEach((b, i) => boxes.slice(i + 1).forEach(o => expect(meets(b, o)).toBe(false)));
    // The square its head belongs by isn't drawn: no head, so no word.
    expect(restWords(side, [item('a c', [word], 'x')], true).size).toBe(0);
    expect(restWords(side, [item('a x', [word])], true).size).toBe(0);
  });
});

it('a word asked for always stands, where it covers least', () => {
  const near = line('a b', [24, 24], [110, 24]);
  const side = scene({ a: [0, 0], b: [86, 0] }, [near]);
  expect(askedSpot(side, near, { w: 200, h: 16 }, [])).toMatchObject({ y: 24 });
});

describe('words made shorter', () => {
  it('of several the last are counted, those left out before with them, then the first is cut', () => {
    expect(shorterWords('brother of · debtor of · +3').slice(0, 2)).toEqual(['brother of +4', 'brother… +4']);
    expect(shorterWords('brother · debtor · rival').slice(0, 2)).toEqual(['brother · debtor +1', 'brother +2']);
  });
  it('one is cut to three letters at the least, with no space or comma before the dots', () => {
    const out = shorterWords('pays hush money to');
    expect(out[0]).toBe('pays hush mon…');
    expect(out).toContain('pays…');
    expect(out[out.length - 1]).toBe('pay…');
    expect(shorterWords('kin')).toEqual([]);
  });
});
