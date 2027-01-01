/**
 * The density layer's pure kernels. The DOM pass is exercised by the
 * maps e2e; these lock the placement rules that make a 200-pin map legible.
 */

import { describe, it, expect } from 'vitest';
import {
  areaNameAside,
  areaNamePlaces,
  chooseVisibleLabels,
  lineNamePlaces,
  moveOffLines,
  nameInAreaPlaces,
  pinLabelPlacements,
  medianNearestNeighbour,
  pinScaleForSpacing,
  labelNameKey,
  PIN_SCALE_MIN,
  type Box,
  type LabelCandidate,
} from '../../src/tabs/right/map-label-density';

const VIEW = { w: 1000, h: 800 };
const box = (x0: number, y0: number, w = 60, h = 16): Box => ({ x0, y0, x1: x0 + w, y1: y0 + h });
const cand = (id: string, b: Box, extra: Partial<LabelCandidate> = {}): LabelCandidate =>
  ({ id, pri: 1, weight: 0, boxes: [b], ...extra });

describe('chooseVisibleLabels', () => {
  it('keeps every label that has room', () => {
    const chosen = chooseVisibleLabels([cand('a', box(0, 0)), cand('b', box(0, 100)), cand('c', box(200, 0))], VIEW);
    expect([...chosen.keys()].sort()).toEqual(['a', 'b', 'c']);
    expect([...chosen.values()]).toEqual([0, 0, 0]);
  });

  it('drops the lower-priority label of a colliding pair', () => {
    const chosen = chooseVisibleLabels([cand('zone', box(10, 10), { pri: 2 }), cand('pin', box(20, 12), { pri: 1 })], VIEW);
    expect(chosen.has('pin')).toBe(true);
    expect(chosen.has('zone')).toBe(false);
  });

  it('within a tier the heavier label wins, ties broken by id for determinism', () => {
    const chosen = chooseVisibleLabels([cand('light', box(10, 10), { weight: 1 }), cand('heavy', box(20, 12), { weight: 9 })], VIEW);
    expect([...chosen.keys()]).toEqual(['heavy']);
    const tie = chooseVisibleLabels([cand('b', box(10, 10)), cand('a', box(20, 12))], VIEW);
    expect([...tie.keys()]).toEqual(['a']);
  });

  it('a label ending flush against another is a collision (the 4px pad)', () => {
    const chosen = chooseVisibleLabels([cand('a', box(0, 0, 60)), cand('b', box(62, 0, 60))], VIEW);
    expect(chosen.size).toBe(1);
    const apart = chooseVisibleLabels([cand('a', box(0, 0, 60)), cand('b', box(70, 0, 60))], VIEW);
    expect(apart.size).toBe(2);
  });

  it('falls through a label\'s placements in order and reports which one it took', () => {
    const blocker = cand('blocker', box(0, 20), { pri: 0 });
    const c: LabelCandidate = { id: 'c', pri: 1, weight: 0, boxes: [box(0, 20), box(0, 40), box(0, 60)] };
    const chosen = chooseVisibleLabels([blocker, c], VIEW);
    expect(chosen.get('c')).toBe(1);
  });

  it('never covers a pin icon that is not its own', () => {
    const icon = { id: 'p1', box: box(100, 100, 32, 32) };
    const own = cand('own', box(90, 130), { owner: 'p1' });
    const other = cand('other', box(110, 110), { owner: 'p2' });
    const chosen = chooseVisibleLabels([own, other], VIEW, [icon]);
    expect(chosen.has('own')).toBe(true);
    expect(chosen.has('other')).toBe(false);
  });

  it('a name whose edge falls exactly on a pin\'s touches it: another side', () => {
    const next = { id: 'p2', box: box(100, 100, 12.8, 12.8) };
    expect(chooseVisibleLabels([cand('a', box(80, 112.8), { boxes: [box(80, 112.8), box(200, 100)] })], VIEW, [next]).get('a')).toBe(1);
    expect(chooseVisibleLabels([cand('a', box(80, 113), { boxes: [box(80, 113), box(200, 100)] })], VIEW, [next]).get('a')).toBe(0);
  });

  it('a heavy label never covers another pin: it takes a clear side or is culled (show\'s rule)', () => {
    const icon = { id: 'p1', box: box(100, 100, 32, 32) };
    const heavy = cand('a', box(110, 110), { owner: 'x', weight: 1000, pri: 0 });
    expect(chooseVisibleLabels([heavy], VIEW, [icon]).has('a')).toBe(false);
    const withSide: LabelCandidate = { ...heavy, boxes: [box(110, 110), box(300, 300)] };
    expect(chooseVisibleLabels([withSide], VIEW, [icon]).get('a')).toBe(1);
  });

  it('prints a name once: the pin carries it, its same-name zone stays quiet', () => {
    const pin = cand('pin', box(10, 10), { pri: 1, name: 'snack nebula' });
    const zone = cand('zone', box(400, 400), { pri: 2, name: 'snack nebula' });
    const other = cand('other', box(400, 600), { pri: 2, name: 'crumblefields' });
    expect([...chooseVisibleLabels([zone, pin, other], VIEW).keys()].sort()).toEqual(['other', 'pin']);
  });

  it('a culled pin hands its name to the zone of the same name', () => {
    const blocker = cand('blocker', box(10, 10), { pri: 0 });
    const pin = cand('pin', box(12, 12), { pri: 1, name: 'snack nebula' });
    const zone = cand('zone', box(400, 400), { pri: 2, name: 'snack nebula' });
    expect([...chooseVisibleLabels([blocker, pin, zone], VIEW).keys()].sort()).toEqual(['blocker', 'zone']);
  });

  it('a box across the viewport edge is not taken: another side, else culled', () => {
    const c: LabelCandidate = { id: 'c', pri: 1, weight: 0, boxes: [box(-20, 100), box(40, 100)] };
    expect(chooseVisibleLabels([c], VIEW).get('c')).toBe(1);
    expect(chooseVisibleLabels([cand('edge', box(970, 100))], VIEW).has('edge')).toBe(false);
  });

  it('labels off screen neither compete nor get culled', () => {
    const chosen = chooseVisibleLabels([cand('off', box(-500, -500)), cand('on', box(10, 10))], VIEW);
    expect(chosen.get('off')).toBe(0);
    expect(chosen.get('on')).toBe(0);
  });
});

describe('a name no place of its own had room for', () => {
  const pick = (cands: LabelCandidate[], obstacles: Parameters<typeof chooseVisibleLabels>[2] = []) => {
    const moved = new Map<string, Box>();
    return { chosen: chooseVisibleLabels(cands, VIEW, obstacles, moved), moved };
  };

  it('looks further only after every other name has had its turn, so none that shows without it goes or moves', () => {
    const big = cand('big', box(100, 100), { pri: 2, weight: 9, further: () => [box(100, 200)] });
    const small = cand('small', box(100, 200), { pri: 3 });
    const pin = cand('pin', box(100, 100), { pri: 1 });
    const { chosen, moved } = pick([big, small, pin]);
    expect([...chosen]).toEqual([['pin', 0], ['small', 0]]);
    expect(moved.size).toBe(0); // its other place is the small one's own
    expect([...pick([{ ...big, further: () => [box(100, 200), box(300, 300)] }, small, pin]).moved]).toEqual([['big', box(300, 300)]]);
  });

  it('is not asked where else it could stand while its own place is free, or its name printed already', () => {
    const never = () => { throw new Error('asked'); };
    pick([cand('free', box(0, 0), { further: never })]);
    pick([cand('pin', box(0, 100), { pri: 1, name: 'gela' }), cand('zone', box(300, 300), { pri: 2, name: 'gela', further: never })]);
  });

  it('with its own place out of sight it comes into sight where it can, and else stays where it is', () => {
    const own = box(400, 900);
    const { chosen, moved } = pick([cand('large', own, { name: 'isle', further: () => [own, box(400, 400)] }), cand('gone', box(-500, 0), { further: () => [box(-400, 0)] }), cand('plain', box(0, 900))]);
    expect([[...chosen], [...moved]]).toEqual([[['gone', 0], ['plain', 0]], [['large', box(400, 400)]]]);
    // Printed in sight already by a Pin of that name: once is enough.
    expect(pick([cand('pin', box(0, 0), { pri: 1, name: 'isle' }), cand('large', own, { pri: 2, name: 'isle', further: () => [box(400, 400)] })]).moved.size).toBe(0);
  });

  it('two of them never take one place, nor one over a Pin or across the edge', () => {
    const pin = cand('pin', box(100, 100), { pri: 0 });
    const a = cand('a', box(100, 100), { further: () => [box(400, 400)] }), b = cand('b', box(100, 100), { further: () => [box(400, 400), box(980, 0), box(600, 600), box(500, 500)] });
    const { moved } = pick([pin, a, b], [{ id: 'p', box: box(600, 600, 10, 10) }]);
    expect([...moved]).toEqual([['a', box(400, 400)], ['b', box(500, 500)]]);
  });

  it('a line: its own place, over it, then along it, each beneath or above the point it stands at', () => {
    const at = { x: 500, y: 300 }, own = box(470, 306);
    const places = lineNamePlaces(own, at, [{ x: 100, y: 300 }, { x: 900, y: 300 }], VIEW.w, 16);
    expect(places.slice(0, 2)).toEqual([own, box(470, 278)]);
    expect(places.slice(4, -1).map(p => (p.x0 + p.x1) / 2)).toEqual([380, 380, 620, 620, 260, 260, 740, 740]);
    expect(places[places.length - 1]).toEqual(box(470, 266)); // its foot 2 px over a Pin of 16 that stands on the line
    // The same where names stand on their lines and not under them.
    expect(lineNamePlaces(box(470, 292), at, [], VIEW.w, 16).pop()).toEqual(box(470, 266));
    // A line of one spot, or none, throws nothing.
    expect(lineNamePlaces(own, at, [at, at], VIEW.w, 16)).toEqual([own, box(470, 278), box(470, 266)]);
    expect(lineNamePlaces(own, at, [], VIEW.w, 16)).toHaveLength(3);
  });

  it('is moved in from the side by at most half its width', () => {
    const ps = (x: number) => lineNamePlaces(box(x - 30, 306), { x, y: 300 }, [], VIEW.w, 16)[0].x0;
    expect([ps(10), ps(990), ps(-10)]).toEqual([2, 938, -10]);
  });

  it('an area: beneath it, inside it where the whole name fits, over it', () => {
    const ring = [{ x: 200, y: 200 }, { x: 400, y: 200 }, { x: 400, y: 400 }, { x: 200, y: 400 }], at = { x: 300, y: 400 }, own = box(270, 406);
    expect(areaNamePlaces(own, at, ring, () => ({ x: 300, y: 300 }), VIEW.w)).toEqual([own, box(270, 292), box(270, 178)]);
    // Too narrow for its name: the point farthest inside is not even looked for.
    const sliver = ring.map(p => ({ x: p.x === 400 ? 240 : p.x, y: p.y }));
    expect(areaNamePlaces(own, at, sliver, () => { throw new Error('asked'); }, VIEW.w)).toHaveLength(2);
    // Something smaller lies there: the name would seem to be its.
    expect(areaNamePlaces(own, at, ring, () => null, VIEW.w)).toEqual([own, box(270, 178)]);
    // A bay reaches into where the name would stand.
    const bay = [...ring.slice(0, 2), { x: 400, y: 290 }, { x: 310, y: 300 }, { x: 400, y: 310 }, ...ring.slice(2)];
    expect(areaNamePlaces(own, at, bay, () => ({ x: 300, y: 300 }), VIEW.w)).toHaveLength(2);
  });

  it('a line of twenty thousand points costs no more than its points', () => {
    const long = Array.from({ length: 20_000 }, (_, i) => ({ x: i / 20, y: 300 + Math.sin(i) }));
    const t = performance.now();
    for (let i = 0; i < 10; i++) lineNamePlaces(box(470, 306), { x: 500, y: 300 }, long, VIEW.w, 16);
    expect(performance.now() - t).toBeLessThan(400);
  });
});

describe('pinLabelPlacements', () => {
  it('offers below (as measured), right, left, above, each clear of the icon by the gap', () => {
    const icon = box(100, 100, 32, 32);
    const ink = box(96, 139, 40, 14); // below, centred on 116
    const [below, right, left, above] = pinLabelPlacements(ink, icon, 7);
    expect(below).toEqual(ink);
    expect(right.x0).toBe(132 + 7);
    expect(right.y0 + (right.y1 - right.y0) / 2).toBe(116);
    expect(left.x1).toBe(100 - 7);
    expect(above.y1).toBe(100 - 7);
    expect(above.x0 + (above.x1 - above.x0) / 2).toBe(116);
    for (const b of [right, left, above]) {
      expect(b.x1 - b.x0).toBe(40);
      expect(b.y1 - b.y0).toBe(14);
    }
  });
});

describe('nameInAreaPlaces: a name that stands for its Pin', () => {
  const ring = (w: number, h: number) => [{ x: 100, y: 100 }, { x: 100 + w, y: 100 }, { x: 100 + w, y: 100 + h }, { x: 100, y: 100 + h }];
  const SIZE = { w: 60, h: 18 }, SPOT = { x: 120, y: 110 };
  it('its middle on the spot, and as the second place right under the area, from the area\'s own middle', () => {
    expect(nameInAreaPlaces(SPOT, SIZE, ring(200, 80))).toEqual([{ x0: 90, x1: 150, y0: 101, y1: 119 }, { x0: 170, x1: 230, y0: 186, y1: 204 }]);
  });
  it('an area as wide and as high as the name holds it; one narrower or lower has it under it alone', () => {
    expect(nameInAreaPlaces(SPOT, SIZE, ring(60, 18))).toHaveLength(2);
    expect(nameInAreaPlaces(SPOT, SIZE, ring(59, 80))).toEqual([{ x0: 99.5, x1: 159.5, y0: 186, y1: 204 }]);
    expect(nameInAreaPlaces(SPOT, SIZE, ring(200, 17))).toEqual([{ x0: 170, x1: 230, y0: 123, y1: 141 }]);
  });
});

describe('medianNearestNeighbour', () => {
  it('is Infinity below two points', () => {
    expect(medianNearestNeighbour([])).toBe(Infinity);
    expect(medianNearestNeighbour([{ x: 1, y: 1 }])).toBe(Infinity);
  });
  it('is the median of each point\'s nearest gap', () => {
    // 0, 10, 20 in a row: gaps 10, 10, 10; a far point at 100: gap 80.
    const pts = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 100, y: 0 }];
    expect(medianNearestNeighbour(pts)).toBe(10);
  });
});

describe('pinScaleForSpacing', () => {
  it('never grows past 1 and floors at PIN_SCALE_MIN', () => {
    expect(pinScaleForSpacing(1000, 32)).toBe(1);
    expect(pinScaleForSpacing(Infinity, 32)).toBe(1);
    expect(pinScaleForSpacing(1, 32)).toBe(PIN_SCALE_MIN);
  });
  it('lets the icon fill ~70% of the gap between icons (Sikelia at fit: 24px gap → 17px icon)', () => {
    expect(pinScaleForSpacing(24, 32)).toBeCloseTo(0.525, 1);
    expect(pinScaleForSpacing(20, 32)).toBe(0.44);
    expect(pinScaleForSpacing(48, 32)).toBe(1);
  });
});

describe('labelNameKey', () => {
  it('compares names trimmed and case-folded; an empty name is no name', () => {
    expect(labelNameKey('  Snack Nebula ')).toBe('snack nebula');
    expect(labelNameKey('')).toBeUndefined();
    expect(labelNameKey(null)).toBeUndefined();
  });
});

describe('moveOffLines: a name leaves the spot where another line runs', () => {
  type P = { x: number; y: number };
  const road: P[] = [{ x: 100, y: 400 }, { x: 900, y: 400 }];
  const path: P[] = [{ x: 500, y: 100 }, { x: 500, y: 700 }];
  const lines = (...l: Array<[string, P[]]>) => new Map(l);
  // A name on its line, and the places a line's name may take.
  const named = (id: string, at: P, along: P[], extra: Partial<LabelCandidate> = {}): LabelCandidate => {
    const own = box(at.x - 30, at.y - 8);
    return cand(`zone:${id}`, own, { zone: id, pri: 3, further: () => lineNamePlaces(own, at, along, VIEW.w, 16), ...extra });
  };
  const run = (cands: LabelCandidate[], l: Map<string, P[]>, obstacles: Parameters<typeof moveOffLines>[5] = [], areas = new Map<string, P[]>()) => {
    const moved = new Map<string, Box>();
    const chosen = chooseVisibleLabels(cands, VIEW, obstacles, moved);
    const before = new Set([...chosen.keys(), ...moved.keys()]);
    moveOffLines(cands, chosen, moved, l, VIEW, obstacles, () => areas);
    expect(new Set([...chosen.keys(), ...moved.keys()])).toEqual(before);
    return { chosen, moved };
  };

  it('slides along its own line until the crossing is free', () => {
    const { chosen, moved } = run([named('road', { x: 500, y: 400 }, road)], lines(['road', road], ['path', path]));
    expect(chosen.has('zone:road')).toBe(false);
    const to = moved.get('zone:road')!;
    expect(to.x1 < 498 || to.x0 > 502).toBe(true);
    expect([to.y0, to.y1]).toEqual([392, 408]); // still on the road
  });

  it('its own line is no other line, and a name that lies on none stays', () => {
    const alone = run([named('road', { x: 500, y: 400 }, road)], lines(['road', road]));
    expect([...alone.chosen]).toEqual([['zone:road', 0]]);
    const beside = run([named('road', { x: 300, y: 400 }, road)], lines(['road', road], ['path', path]));
    expect([...beside.chosen]).toEqual([['zone:road', 0]]);
    expect(beside.moved.size).toBe(0);
  });

  it('a line that passes a corner without touching the box is not under it; one that cuts the corner is', () => {
    const at = { x: 500, y: 400 }; // the box: 470 to 530, 392 to 408
    const slant = (d: number): P[] => [{ x: 530 + d - 100, y: 408 + d + 100 }, { x: 530 + d + 100, y: 408 + d - 100 }];
    expect(run([named('road', at, road)], lines(['road', road], ['path', slant(6)])).moved.size).toBe(0);
    expect(run([named('road', at, road)], lines(['road', road], ['path', slant(-3)])).moved.size).toBe(1);
  });

  it('never onto another name or a Pin, and with no free place it stays on the crossing', () => {
    const rails = Array.from({ length: 41 }, (_, i): [string, P[]] => [`p${i}`, [{ x: 100 + i * 20, y: 0 }, { x: 100 + i * 20, y: 800 }]]);
    const full = run([named('road', { x: 500, y: 400 }, road)], lines(['road', road], ...rails));
    expect([...full.chosen]).toEqual([['zone:road', 0]]);

    const other = cand('pin:a', box(350, 392), { pri: 1 });
    const icon = { id: 'b', box: box(630, 384, 32, 32) };
    const { moved } = run([named('road', { x: 500, y: 400 }, road), other], lines(['road', road], ['path', path]), [icon]);
    const to = moved.get('zone:road')!;
    for (const b of [other.boxes[0], icon.box]) expect(to.x0 < b.x1 && to.x1 > b.x0 && to.y0 < b.y1 && to.y1 > b.y0).toBe(false);
  });

  it("a line's own name moves before an area's, and lettering with no further place is left alone", () => {
    const at = { x: 500, y: 400 };
    const spot = box(340, 392);
    const area = cand('zone:wood', box(470, 380, 60, 10), { zone: 'wood', pri: 0, further: () => [spot, box(700, 600)] });
    const line = named('road', at, road, { further: () => [spot] });
    const { moved } = run([area, line], lines(['road', road], ['path', path]));
    expect(moved.get('zone:road')).toEqual(spot);
    expect(moved.get('zone:wood')).toEqual(box(700, 600));
    expect(run([cand('zone:sea', box(470, 380), { zone: 'sea' })], lines(['path', path])).moved.size).toBe(0);
  });

  it("an area's name keeps by its area: under or over it to one side, or beside it", () => {
    const ring = [{ x: 400, y: 300 }, { x: 600, y: 300 }, { x: 600, y: 500 }, { x: 400, y: 500 }];
    const own = box(470, 504), at = { x: 500, y: 500 };
    const brook: P[] = [{ x: 500, y: 100 }, { x: 500, y: 700 }];
    const wood = cand('zone:wood', own, { zone: 'wood', pri: 2, further: () => [own], aside: () => areaNameAside(own, at, ring) });
    expect(run([wood], lines(['brook', brook])).moved.get('zone:wood')).toEqual(box(520, 504));
    for (const b of areaNameAside(own, at, ring)) {
      expect([b.x1 - b.x0, b.y1 - b.y0]).toEqual([60, 16]);
      expect(b.x0 <= 604 && b.x1 >= 396 && b.y0 <= 504 && b.y1 >= 296).toBe(true);
    }
    expect(areaNameAside(own, at, ring.slice(0, 2))).toEqual([]);
    // Only to leave a line: a name with no room keeps to its further places.
    const first = cand('pin:a', own, { pri: 1 });
    expect(chooseVisibleLabels([first, wood], VIEW, [], new Map()).has('zone:wood')).toBe(false);
  });

  it("an area's name never goes onto a smaller area, whose name it would seem; the smaller one's may go onto the larger", () => {
    const square = (x: number, y: number, r: number): P[] => [{ x: x - r, y: y - r }, { x: x + r, y: y - r }, { x: x + r, y: y + r }, { x: x - r, y: y + r }];
    const areas = new Map([['wood', square(500, 300, 200)], ['trees', square(600, 300, 60)]]);
    const brook: P[] = [{ x: 500, y: 0 }, { x: 500, y: 800 }];
    // Within the trees, across their edge, and the trees' middle under a name as wide as they are.
    const on = [box(570, 292), box(510, 292), box(530, 232, 140, 136)];
    const wood = cand('zone:wood', box(470, 504), { zone: 'wood', pri: 2, further: () => [...on, box(520, 504)] });
    expect(run([wood], lines(['brook', brook]), [], areas).moved.get('zone:wood')).toEqual(box(520, 504));
    const trees = cand('zone:trees', box(470, 364), { zone: 'trees', pri: 2, further: () => [box(560, 364)] });
    expect(run([trees], lines(['brook', brook]), [], areas).moved.get('zone:trees')).toEqual(box(560, 364));
  });

  it("nor into a larger area it does not lie in; into the one it lies in it may", () => {
    const square = (x: number, y: number, r: number): P[] => [{ x: x - r, y: y - r }, { x: x + r, y: y - r }, { x: x + r, y: y + r }, { x: x - r, y: y + r }];
    const wood: P[] = square(300, 300, 50), brook: P[] = [{ x: 300, y: 0 }, { x: 300, y: 800 }];
    const c = cand('zone:wood', box(270, 354), { zone: 'wood', pri: 2, further: () => [box(330, 354), box(200, 354)] });
    const beside = new Map([['wood', wood], ['moor', square(480, 300, 120)]]);
    expect(run([c], lines(['brook', brook]), [], beside).moved.get('zone:wood')).toEqual(box(200, 354));
    const round = new Map([['wood', wood], ['moor', square(300, 300, 290)]]);
    expect(run([c], lines(['brook', brook]), [], round).moved.get('zone:wood')).toEqual(box(330, 354));
  });

  it('to the nearest clear place, wherever in the list it stands', () => {
    const c = named('road', { x: 500, y: 400 }, road, { further: () => [box(700, 392), box(300, 200)], aside: () => [box(520, 392), box(400, 392)] });
    expect(run([c], lines(['road', road], ['path', path])).moved.get('zone:road')).toEqual(box(520, 392));
  });

  it('keeps its side while the map is dragged, though two places are equally far', () => {
    const ring = (x: number, y: number): P[] => Array.from({ length: 16 }, (_, i) => ({ x: x + 80 * Math.cos(i * Math.PI / 8), y: y + 80 * Math.sin(i * Math.PI / 8) }));
    const sides = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const x = 400 + i * 0.37, y = 300 + i * 0.61;
      const line: P[] = [{ x: x - 200, y: y - 90 }, { x: x + 200, y: y + 90 }], cross: P[] = [{ x: x - 30, y: y - 250 }, { x: x + 30, y: y + 250 }];
      const r = ring(x, y), own = box(x - 30, y + 84), at = { x, y: y + 80 };
      const wood = cand('zone:wood', own, { zone: 'wood', pri: 2, further: () => [], aside: () => areaNameAside(own, at, r) });
      const road = run([named('road', { x, y }, line)], lines(['road', line], ['path', cross])).moved.get('zone:road')!;
      const area = run([wood], lines(['path', cross]), [], new Map([['wood', r]])).moved.get('zone:wood')!;
      sides.add([road.x0 - x, road.y0 - y, area.x0 - x, area.y0 - y].map(Math.round).join(' '));
    }
    expect([...sides].length).toBe(1);
  });

  it("an area's name stays by the area, where the corner of its box is far from it", () => {
    // A slanted strip from the lower left to the upper right: over its left end there is nothing.
    const strip: P[] = [{ x: 200, y: 560 }, { x: 560, y: 200 }, { x: 600, y: 240 }, { x: 240, y: 600 }];
    const own = box(370, 412), at = { x: 400, y: 410 }, cross: P[] = [{ x: 300, y: 300 }, { x: 500, y: 500 }];
    const c = cand('zone:range', own, { zone: 'range', pri: 2, further: () => [], aside: () => [box(200, 200), box(470, 330)] });
    expect(run([c], lines(['path', cross]), [], new Map([['range', strip]])).moved.get('zone:range')).toEqual(box(470, 330));
  });

  it('a name that had moved already for want of room moves on from a line too', () => {
    const at = { x: 300, y: 400 };
    const first = cand('pin:a', box(270, 392), { pri: 1 });
    const c = named('road', at, road, { further: () => [box(470, 392), box(700, 392)] });
    expect(run([first, c], lines(['road', road])).moved.get('zone:road')).toEqual(box(470, 392));
    expect(run([first, c], lines(['road', road], ['path', path])).moved.get('zone:road')).toEqual(box(700, 392));
  });

  it('a large map is read in a few milliseconds', () => {
    const many = lines(...Array.from({ length: 300 }, (_, i): [string, P[]] => [`l${i}`, Array.from({ length: 60 }, (_, k) => ({ x: (i * 37 + k * 16) % 1000, y: (i * 53 + k * 9) % 800 }))]));
    const cands = Array.from({ length: 100 }, (_, i) => named(`l${i}`, { x: 50 + (i % 10) * 95, y: 40 + Math.floor(i / 10) * 75 }, many.get(`l${i}`)!));
    const t = performance.now();
    run(cands, many);
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

describe('a Pin\'s name steps aside for one that has no place', () => {
  const ICON = 16;
  /** A Pin at x, y with its name's four places, as the map hands them over. */
  const pin = (id: string, x: number, y: number, w: number, extra: Partial<LabelCandidate> = {}): { c: LabelCandidate; icon: { id: string; box: Box } } => {
    const icon: Box = { x0: x - ICON / 2, y0: y - ICON / 2, x1: x + ICON / 2, y1: y + ICON / 2 };
    return { c: cand(id, box(0, 0), { owner: id, boxes: pinLabelPlacements({ x0: x - w / 2, y0: y + 17, x1: x + w / 2, y1: y + 36 }, icon, 9), ...extra }), icon: { id, box: icon } };
  };
  const run = (pins: Array<ReturnType<typeof pin>>, more: LabelCandidate[] = [], view = VIEW) => chooseVisibleLabels([...pins.map(p => p.c), ...more], view, pins.map(p => p.icon));
  const at = (pins: Array<ReturnType<typeof pin>>, chosen: Map<string, number>, id: string): Box => pins.find(p => p.c.id === id)!.c.boxes[chosen.get(id)!];
  const meet = (a: Box, b: Box): boolean => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

  // A harbour between somebody just put there and a boat, as a phone showed it: her name took the spot under both, the
  // village's stood over the harbour, and the harbour's own was gone.
  const quay = () => {
    const village = pin('village', 188, 510, 54, { weight: 1 });
    village.c = { ...village.c, boxes: [box(205, 504, 54, 19)] };
    return [pin('marit', 208, 555, 58, { pri: 0 }), pin('harbour', 238, 555, 62), pin('boat', 265, 547, 80, { weight: 1 }), village];
  };
  const PHONE = { w: 390, h: 714 };
  it('the harbour keeps its name when a person is put beside it', () => {
    const pins = quay();
    const chosen = run(pins, [], PHONE);
    expect([...chosen.keys()].sort()).toEqual(['boat', 'harbour', 'marit', 'village']);
    expect(chosen.get('marit')).not.toBe(0);
    expect(meet(at(pins, chosen, 'marit'), at(pins, chosen, 'harbour'))).toBe(false);
  });

  it('one goes aside for a name with a single place of its own, under its area', () => {
    const mill = pin('mill', 100, 100, 60, { pri: 0 });
    const wood = cand('wood', mill.c.boxes[0], { owner: 'wood' });
    const chosen = run([mill], [wood]);
    expect([chosen.get('wood'), chosen.get('mill')]).toEqual([0, 1]);
  });

  it('one that lies in its own area stays there, with another place to go to', () => {
    const wood = pin('wood', 100, 100, 60, { pri: 0 });
    const mill = cand('mill', wood.c.boxes[0], { owner: 'mill' });
    expect([...run([wood], [mill]).keys()].sort()).toEqual(['mill', 'wood']);
    wood.c = { ...wood.c, stays: true };
    expect([...run([wood], [mill])]).toEqual([['wood', 0]]);
  });

  it('one with nowhere else to go stays, and so does the name of a Zone', () => {
    const fixed = pin('a', 100, 100, 60, { pri: 0 });
    fixed.c = { ...fixed.c, boxes: [fixed.c.boxes[0], fixed.c.boxes[0]] };
    const b = pin('b', 110, 100, 60);
    b.c = { ...b.c, boxes: [b.c.boxes[0], b.c.boxes[0]] };
    expect([...run([fixed, b]).keys()]).toEqual(['a']);
    const zone = cand('zone', b.c.boxes[0], { pri: 0 });
    expect([...run([b], [zone]).keys()]).toEqual(['zone']);
  });

  it('with dice: nobody who showed is lost, no two names and no name and Pin meet, and a second pass says the same', () => {
    let seed = 7;
    const dice = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    let gained = 0;
    for (let map = 0; map < 300; map++) {
      const pins = Array.from({ length: 4 + dice(22) }, (_, i) => pin(`p${i}`, 30 + dice(330), 30 + dice(640), 34 + dice(70), { weight: dice(4) }));
      const chosen = run(pins, [], PHONE);
      // The same names as no Pin's own, so that none steps aside.
      const without = chooseVisibleLabels(pins.map(p => ({ ...p.c, parts: p.c.boxes.map(b => [b]) })), PHONE, pins.map(p => p.icon));
      for (const id of without.keys()) expect(chosen.has(id), `map ${map}: ${id}`).toBe(true);
      gained += chosen.size - without.size;
      const shown = pins.filter(p => chosen.has(p.c.id)).map(p => ({ id: p.c.id, b: p.c.boxes[chosen.get(p.c.id)!] }));
      for (const [i, x] of shown.entries()) {
        for (const y of shown.slice(i + 1)) expect(meet(x.b, y.b), `map ${map}: ${x.id} on ${y.id}`).toBe(false);
        for (const p of pins) if (p.c.id !== x.id) expect(meet(x.b, p.icon.box), `map ${map}: ${x.id} on the Pin of ${p.c.id}`).toBe(false);
      }
      expect([...run(pins, [], PHONE)].sort()).toEqual([...chosen].sort());
    }
    expect(gained).toBeGreaterThan(50);
  });

  it('a map of 800 Pins costs a few milliseconds more at most', () => {
    const pins = Array.from({ length: 800 }, (_, i) => pin(`p${i}`, 20 + (i * 37) % 1360, 20 + (i * 53) % 820, 70, { weight: i % 9 }));
    const time = (): number => { const t = performance.now(); run(pins, [], { w: 1400, h: 860 }); return performance.now() - t; };
    time(); time();
    expect(Math.min(time(), time(), time())).toBeLessThan(60);
  });
});
