import { describe, expect, it } from 'vitest';
import { drawsWoods, groundOffered, hasPicture, isWood, isWoodColour, mayHoldWoods, mayTakeGreen, namesWood, WOOD, WOOD_COLOUR } from '../../src/tabs/right/map-wood';
import { liesInAnotherArea } from '../../src/tabs/right/zone-derived';
import { weaveWoods, type Laid } from '../../src/visualization/leaflet-2d/zone-woods';
import { liesIn } from '../../src/visualization/leaflet-2d/ZoneGeometry';

describe('a name that is a wood\'s', () => {
  it('holds one of the words as a word of its own, in any case', () => {
    for (const n of ['The old wood', 'WOODS', 'Forest', 'the grove, north', 'The trees Odo doesn\'t cut', 'Jungle?', 'Hazel-copse', 'Forest\u00a0Edge', 'Forest\u2019s end']) expect([n, namesWood(n)]).toEqual([n, true]);
  });
  it('is no other word, and a name may be missing', () => {
    for (const n of ['Elwood', 'Hollywood', 'Woodbridge', 'Groves', 'tree', 'Woód', 'Wood7', 'W o o d', '', '   ', undefined, null, 7, {}, ['wood']]) expect([n, namesWood(n)]).toEqual([n, false]);
  });
  it('is offered the green, every other the sea, and so is a lake of that name', () => {
    expect([groundOffered('The old wood', undefined), groundOffered('Mere Island', undefined), groundOffered(undefined, undefined), groundOffered('Forest Lake', 'Lake')]).toEqual(['green', 'sea', 'sea', 'sea']);
  });
});

describe('which area wears the green', () => {
  it('one whose own colour is exactly this one, trimmed and in any case of letters', () => {
    for (const c of ['#3b5740', '#3B5740', ' #3b5740\n']) expect([isWoodColour(c), isWood('polygon', c), isWood('line', c)]).toEqual([true, true, false]);
    for (const c of ['#3b5741', '#3b5740ff', 'green', 'url(#x)', '', null, undefined, 7, ['#3b5740']]) expect([c, isWoodColour(c)]).toEqual([c, false]);
  });
  it('it is offered only where the area has no colour, neither its own nor its kind\'s, whatever stands there', () => {
    for (const none of [undefined, null, '', '  ']) expect(mayTakeGreen('polygon', none, none)).toBe(true);
    for (const c of ['#ff0000', WOOD_COLOUR, 'odd', 7]) expect([mayTakeGreen('polygon', c, undefined), mayTakeGreen('polygon', undefined, c)]).toEqual([false, false]);
    expect(mayTakeGreen('line', undefined, undefined)).toBe(false);
  });
});

describe('which Map holds woods', () => {
  const laid = { id: 'm', type: 'map', width: 120, height: 70, x_layout: { method: 'trail-by-place', settings: { ground: { map: 'g', width: 100, height: 50 }, margin: 10 } } } as never;
  const over = (image_url: string) => [laid, { id: 'g', type: 'map', name: 'Ground', width: 100, height: 50, image_url }] as never;
  it('none with a picture on it, its own or the one of the Map it is laid out over', () => {
    for (const m of [{ image_url: 'https://x.y/z.png' }, { image_media_id: 'm1' }]) expect([hasPicture(m, []), mayHoldWoods(m, []), drawsWoods(m, [])]).toEqual([true, false, false]);
    expect([hasPicture(laid, over('https://x.y/g.webp')), hasPicture(laid, over(''))]).toEqual([true, false]);
    expect([mayHoldWoods({}, []), drawsWoods({}, [])]).toEqual([true, true]);
  });
  it('none with a style; one of a later Atlas reads as plain and is still somebody\'s choice', () => {
    expect([mayHoldWoods({ atlas_map_style: 'ink' }, []), drawsWoods({ atlas_map_style: 'ink' }, [])]).toEqual([false, false]);
    expect([mayHoldWoods({ atlas_map_style: 'later' }, []), drawsWoods({ atlas_map_style: 'later' }, [])]).toEqual([false, true]);
  });
  it('a wood is two steps of six-digit colours, and no stroke of its own', () => {
    const { steps, ...hem } = WOOD.wood!;
    expect(steps.map(s => [s.ground, s.hem, s.crown])).toEqual([['#3b5740', '#8fb088', '#54755a'], ['#294130', '#6f9670', '#3f5f48']]);
    expect([hem, WOOD.weight, WOOD.rough, WOOD.region]).toEqual([{ apart: 9, dot: 12.6, inner: 9.8 }, 0, 0, undefined]);
  });
});

const round = (x: number, y: number, r: number, n = 12) => Array.from({ length: n }, (_, i) => ({ x: x + r * Math.cos((i / n) * 2 * Math.PI), y: y + r * Math.sin((i / n) * 2 * Math.PI) }));

describe('an area in another', () => {
  it('lies in the larger one, a little over its edge too; not half out, not beside it, not in itself or a smaller one', () => {
    const wood = round(0, 0, 100);
    expect([liesIn(round(0, 0, 20), wood), liesIn(round(85, 0, 20), wood)]).toEqual([true, true]);
    expect([liesIn(round(100, 0, 20), wood), liesIn(round(200, 0, 20), wood), liesIn(wood, wood), liesIn(wood, round(0, 0, 20)), liesIn([], wood), liesIn(wood, [])]).toEqual(Array(6).fill(false));
  });
  it('is asked of one Map\'s areas, by their markers in order: a line holds nothing, and a broken marker is none', () => {
    const zone = (id: string, points: { x: number; y: number }[], more: object = {}, map = 'm') => [
      { id, type: 'zone', ...more }, ...points.map((p, i) => ({ id: `${id}${i}`, type: 'marker', zone_id: id, map_id: map, order: i, ...p })).reverse(),
    ];
    const isle = zone('isle', round(0, 0, 100)), hut = zone('hut', round(0, 0, 20));
    const asks = (...all: object[][]) => ['hut', 'isle'].map(id => liesInAnotherArea(id, 'm', all.flat() as never));
    expect(asks(hut, isle)).toEqual([true, false]);
    expect(asks(isle, hut)).toEqual([true, false]);
    expect(asks(hut, zone('isle', round(0, 0, 100), { shape: 'line' }))).toEqual([false, false]);
    expect(asks(hut, zone('isle', round(0, 0, 100), {}, 'another'))).toEqual([false, false]);
    expect(asks(hut, isle, [{ id: 'bad', type: 'marker', zone_id: 'isle', map_id: 'm', order: 3, x: NaN, y: 1 }])).toEqual([true, false]);
    expect(liesInAnotherArea('gone', 'm', isle as never)).toBe(false);
  });
});

describe('what lies over what', () => {
  type T = [id: string, as: Laid['as'], points: Laid['points']];
  const woven = (...all: T[]) => {
    const w = weaveWoods(all, ([, as, points]) => ({ as, points }));
    const ids = (t: T[]) => t.map(([id]) => id).join(' ');
    return [ids(w.under), ...w.steps.flatMap(s => [`[${ids(s.woods)}]`, ids(s.over)]), ids(w.lines)];
  };
  const wood = (id: string, x: number, r: number): T => [id, 'wood', round(x, 0, r)];
  it('a wood in a wood is a step on, a third another, whichever was drawn first; two that only touch are one step', () => {
    expect(woven(wood('c', 0, 10), wood('a', 0, 100), wood('b', 0, 50))).toEqual(['', '[a]', '', '[b]', '', '[c]', '', '']);
    expect(woven(wood('a', 0, 50), wood('b', 60, 49), wood('same', 0, 50))[1]).toBe('[a same b]');
    // In two that overlap, it lies one deep.
    expect(woven(wood('a', 0, 50), wood('b', 40, 45), wood('in both', 20, 8))).toEqual(['', '[a b]', '', '[in both]', '', '']);
  });
  it('a glade and a lake in a wood lie over it, the ground it stands on under it, every line over all', () => {
    expect(woven(['path', 'line', [{ x: -200, y: 0 }, { x: 200, y: 0 }]], ['lake', 'area', round(0, 0, 20)], ['glade', 'sand', round(30, 0, 20)], wood('w', 0, 60), ['isle', 'sand', round(0, 0, 100)], ['march', 'area', round(0, 0, 200)]))
      .toEqual(['isle march', '[w]', 'lake glade', 'path']);
  });
  it('a lake in the inner wood lies over that one too', () => {
    expect(woven(wood('a', 0, 100), ['lake', 'area', round(0, 0, 10)], wood('b', 0, 50))).toEqual(['', '[a]', '', '[b]', 'lake', '']);
  });
  it('a border that runs through a wood stays to be seen; an island nearly as small as its wood does not hide it', () => {
    expect(woven(wood('w', 0, 50), ['march', 'area', round(100, 0, 100)])).toEqual(['', '[w]', 'march', '']);
    expect(woven(wood('w', 0, 50), ['isle', 'sand', round(0, 0, 48)])).toEqual(['isle', '[w]', '', '']);
    expect(woven(wood('w', 0, 50), ['isle', 'sand', round(60, 0, 80)])).toEqual(['isle', '[w]', '', '']);
  });
  it('no wood, no steps; shapes of no point or two are no trouble', () => {
    expect(woven(['a', 'area', []], ['b', 'area', round(0, 0, 9)], ['l', 'line', []])).toEqual(['a b', 'l']);
    expect(woven(['v', 'wood', []], ['w', 'wood', [{ x: 1, y: 1 }, { x: 2, y: 2 }]], ['b', 'area', round(50, 0, 9)])).toEqual(['b', '[v w]', '', '']);
  });
});
