import { describe, expect, it } from 'vitest';
import { hasIslands, ISLAND, isPlainArea, isSeaColour, isWaterArea, mayTakeSea, SEA_COLOUR, wearsSea } from '../../src/tabs/right/map-sea';

const odd = [0, 7, false, {}, ['#0c2531'], 'blue', '#0c2532', '#0c2531ff'];

describe('which Map may be offered the sea', () => {
  it('one with no picture, no style and no colour, an empty one included', () => {
    for (const none of [undefined, null, '', '  ']) {
      expect(mayTakeSea({ background_color: none, atlas_map_style: none, image_url: none as never, image_media_id: null } as never), String(none)).toBe(true);
    }
  });
  it('none that has any of them, whatever stands there', () => {
    for (const c of [...odd, SEA_COLOUR]) expect(mayTakeSea({ background_color: c }), JSON.stringify(c)).toBe(false);
    for (const s of ['ink', 'one of a later Atlas']) expect(mayTakeSea({ atlas_map_style: s })).toBe(false);
    expect(mayTakeSea({ image_url: 'https://x.y/z.png' })).toBe(false);
    expect(mayTakeSea({ image_media_id: 'm1' })).toBe(false);
  });
});

describe('which Map wears it', () => {
  it('one whose colour is exactly this water, trimmed and in any case of letters', () => {
    for (const c of ['#0c2531', '#0C2531', '  #0c2531\n']) expect([isSeaColour(c), wearsSea({ background_color: c }, []), hasIslands({ background_color: c }, [])]).toEqual([true, true, true]);
    for (const c of [...odd, undefined, null, '']) expect([isSeaColour(c), wearsSea({ background_color: c }, [])], JSON.stringify(c)).toEqual([false, false]);
  });
  it('under a picture it is only a colour; under a style the water stays and the areas are the style\'s', () => {
    expect(wearsSea({ background_color: SEA_COLOUR, image_url: 'https://x.y/z.png' }, [])).toBe(false);
    expect(wearsSea({ background_color: SEA_COLOUR, image_media_id: 'm1' }, [])).toBe(false);
    expect([wearsSea({ background_color: SEA_COLOUR, atlas_map_style: 'ink' }, []), hasIslands({ background_color: SEA_COLOUR, atlas_map_style: 'ink' }, [])]).toEqual([true, false]);
  });
  it('none laid out over another Map\'s ground, unless that ground shows nothing', () => {
    const map = { id: 'm', type: 'map', width: 120, height: 70, background_color: SEA_COLOUR, x_layout: { method: 'trail-by-place', settings: { ground: { map: 'g', width: 100, height: 50 }, margin: 10 } } };
    const ground = (image_url: string) => [map, { id: 'g', type: 'map', name: 'Ground', width: 100, height: 50, image_url }] as never;
    expect([wearsSea(map, ground('https://x.y/g.webp')), hasIslands(map, ground('https://x.y/g.webp'))]).toEqual([false, false]);
    expect(wearsSea(map, ground(''))).toBe(true);
  });
});

it('a plain area is a polygon with no colour of its own, none by its kind, and no water', () => {
  expect(isPlainArea('polygon', undefined, undefined, undefined)).toBe(true);
  expect(isPlainArea('polygon', null, '', 'Forest')).toBe(true);
  expect(isPlainArea('line', undefined, undefined, undefined)).toBe(false);
  expect(isPlainArea('polygon', '#ff0000', undefined, undefined)).toBe(false);
  expect(isPlainArea('polygon', undefined, '#ff0000', undefined)).toBe(false);
  for (const water of ['Lake', ' sea ', 'Lake: salt']) expect([water, isPlainArea('polygon', undefined, undefined, water), isWaterArea('polygon', water)]).toEqual([water, false, true]);
  for (const none of ['Marsh', 'Landmass', 'Sealand', '', 7, null, undefined]) expect(isWaterArea('polygon', none), String(none)).toBe(false);
  expect(isWaterArea('line', 'Sea')).toBe(false);
});

it('an island has its three lines 11, 21 and 34 px out, 1.4 px each, and the water between them, widest first', () => {
  const bands = ISLAND.shore!;
  expect(bands.map(b => b.width)).toEqual([...bands.map(b => b.width)].sort((a, b) => b - a));
  const lines = [0, 2, 4].map(i => [(bands[i].width + bands[i + 1].width) / 4, Number(((bands[i].width - bands[i + 1].width) / 2).toFixed(6)), bands[i].color, bands[i + 1].color]);
  expect(lines).toEqual([[34, 1.4, '#143643', '#0c2531'], [21, 1.4, '#1b4655', '#0e2a37'], [11, 1.4, '#25596a', '#11313f']]);
  expect([ISLAND.fill, ISLAND.stroke, ISLAND.weight, ISLAND.pattern, ISLAND.region, ISLAND.rough]).toEqual(['#6f6a50', '#d8cda6', 2, undefined, undefined, 0]);
});
