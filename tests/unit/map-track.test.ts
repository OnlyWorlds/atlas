import { describe, expect, it } from 'vitest';
import { namesTrack, ROAD, TRACK, TRACK_COLOUR, trackLook } from '../../src/tabs/right/map-track';

describe('a name that is a track\'s', () => {
  it('holds one of the four words as a word of its own, in any case', () => {
    for (const n of ['The track', 'TRACK', 'Goat path', 'The long way, north', 'Way?', 'Mill-road', 'The old road', 'Road\u00a0Nine', 'Path\u2019s end']) expect([n, namesTrack(n)]).toEqual([n, true]);
  });
  it('is no other word, and a name may be missing', () => {
    for (const n of ['Broadway', 'Pathfinder', 'Railway', 'Trackless', 'Roads', 'Tracks', 'The river', 'Road7', 'r o a d', '', '  ', undefined, null, 7, {}, ['road']]) expect([n, namesTrack(n)]).toEqual([n, false]);
  });
});

describe('which line wears the sand', () => {
  it('one whose own colour is exactly this one, trimmed and in any case of letters: dashes, or whole where the name says road', () => {
    for (const c of ['#d8cda6', '#D8CDA6', ' #d8cda6\n']) {
      expect(['The track', 'Goat path', 'The long way'].map(n => trackLook('line', c, n, {}) === TRACK)).toEqual([true, true, true]);
      expect(['The old road', 'ROAD', 'The track by the road'].map(n => trackLook('line', c, n, {}) === ROAD)).toEqual([true, true, true]);
    }
  });
  it('no other colour, no other name, no area', () => {
    for (const c of ['#d8cda7', '#d8cda6ff', 'red', 'url(#x)', '', null, undefined, 7, ['#d8cda6']]) expect([c, trackLook('line', c, 'The track', {})]).toEqual([c, undefined]);
    for (const n of ['The river', 'Broadway', '', undefined, 7]) expect([n, trackLook('line', TRACK_COLOUR, n, {})]).toEqual([n, undefined]);
    expect(trackLook('polygon', TRACK_COLOUR, 'The road', {})).toBeUndefined();
  });
  it('not where a rule of the world says anything of its look; a fill or a label is none', () => {
    for (const rule of [{ color: '#aa0000' }, { weight: 5 }, { dash: 'dotted' as const }, { dash: 'solid' as const }]) expect([rule, trackLook('line', TRACK_COLOUR, 'The road', rule)]).toEqual([rule, undefined]);
    expect(trackLook('line', TRACK_COLOUR, 'The road', { fill_opacity: 0.2, label_priority: true })).toBe(ROAD);
  });
  it('as they were drawn: the sand, its width and dashes, and the dark under it', () => {
    const look = (t: typeof TRACK) => [t.stroke, t.weight, t.strokeOpacity, t.dash, t.rough, t.bed];
    expect(look(TRACK)).toEqual(['#d8cda6', 2.1, 1, '6 6.5', 0, { color: '#1b1a14', opacity: 0.42, width: 4.6 }]);
    expect(look(ROAD)).toEqual(['#d8cda6', 3.2, 1, undefined, 0, { color: '#1b1a14', opacity: 0.55, width: 6.4 }]);
  });
});
