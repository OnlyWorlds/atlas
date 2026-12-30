/** Who stands at a Location's Pin, unasked (`core/standing.ts`). */
import { describe, expect, it } from 'vitest';
import type { Element, Pin } from '../../src/core/types';
import { isSmallWorld, newlyPut, placesOf, whoStands } from '../../src/core/standing';

const at = (n: number): string => `2026-12-30T10:00:${String(n).padStart(2, '0')}.000Z`;
const el = (id: string, type: string, more: Record<string, unknown> = {}): Element =>
  ({ id, type, name: id, local_updated_at: at(0), ...more }) as unknown as Element;
const pin = (id: string, element_id: string, more: Record<string, unknown> = {}): Pin =>
  el(id, 'pin', { element_id, map_id: 'm', x: 10, y: 10, ...more }) as unknown as Pin;
const stand = (all: Element[]): Record<string, string[]> => {
  const byId = new Map(all.map(e => [e.id, e] as const));
  const pins = all.filter((e): e is Pin => e.type === 'pin' && (e as Pin).map_id === 'm');
  return Object.fromEntries([...whoStands(pins, all, byId)].map(([p, who]) => [p, who.map(e => e.id)]));
};

describe('who stands at which Pin', () => {
  const gela = el('gela', 'location');
  it('a Character and a Creature whose Location has a Pin here; nothing else that can be somewhere', () => {
    expect(stand([gela, pin('p', 'gela'), el('gelon', 'character', { location: 'gela' }), el('hound', 'creature', { location: 'gela' }),
      el('sword', 'object', { location: 'gela' }), el('court', 'institution', { location: 'gela' }), el('else', 'character', { location: 'ortygia' }), el('nowhere', 'character')]))
      .toEqual({ p: ['gelon', 'hound'] });
  });
  it('reads a link as another tool may write it', () => {
    expect(stand([gela, pin('p', 'gela'), el('a', 'character', { location: { id: 'gela', name: 'Gela' } }), el('b', 'character', { location: ['gela'] })])).toEqual({ p: ['a', 'b'] });
  });
  it('nobody who has a Pin of their own on this map, even one that cannot be drawn; a Pin on another map is no reason', () => {
    const three = ['a', 'b', 'c'].map(id => el(id, 'character', { location: 'gela' }));
    expect(stand([gela, pin('p', 'gela'), ...three, pin('q', 'a'), pin('r', 'b', { x: null }), pin('s', 'c', { map_id: 'other' })])).toEqual({ p: ['c'] });
  });
  it('the last touched first, and two of one instant always in the same order', () => {
    const who = [el('z', 'character', { location: 'gela', local_updated_at: at(1) }), el('b', 'character', { location: 'gela' }), el('a', 'character', { location: 'gela' })];
    expect(stand([gela, pin('p', 'gela'), ...who])).toEqual({ p: ['z', 'a', 'b'] });
    expect(stand([gela, pin('p', 'gela'), ...[...who].reverse()])).toEqual({ p: ['z', 'a', 'b'] });
  });
  it('at one Pin where a file gives a Location two, and at none that cannot be drawn', () => {
    const a = el('a', 'character', { location: 'gela' });
    expect(stand([gela, pin('q', 'gela'), pin('p', 'gela'), a])).toEqual({ p: ['a'] });
    expect(stand([gela, pin('p', 'gela', { x: Number.NaN }), a])).toEqual({});
  });
  it('a Pin of somebody is no Location: nobody stands at it', () => {
    expect(stand([gela, el('a', 'character', { location: 'gela' }), pin('p', 'a'), el('b', 'character', { location: 'a' })])).toEqual({});
  });
});

describe('a small world', () => {
  const many = (n: number, type = 'character'): Element[] => Array.from({ length: n }, (_, i) => el(`${type}${i}`, type));
  it('is one of twelve elements, however many Markers, Pins and Zones its coast is made of', () => {
    expect(isSmallWorld([...many(300, 'marker'), ...many(12), ...many(40, 'pin'), ...many(5, 'zone')], () => false)).toBe(true);
    expect(isSmallWorld([...many(300, 'marker'), ...many(13)], () => false)).toBe(false);
    expect(isSmallWorld(many(13), id => id === 'character0')).toBe(true);
  });
});

describe('who was put somewhere between two looks', () => {
  const a = el('a', 'character'); const b = el('b', 'creature', { location: 'gela' });
  const then = placesOf([a, b]);
  const here = (id: string, more: Record<string, unknown> = {}): Element => el(id, 'character', { location: 'gela', ...more });
  it('by a change made here: a tick, a move, somebody new', () => {
    expect(newlyPut(then, [here('a'), b])).toEqual([['a', 'gela']]);
    expect(newlyPut(then, [a, { ...b, location: 'ortygia' } as Element])).toEqual([['b', 'ortygia']]);
    expect(newlyPut(then, [a, b, here('c')])).toEqual([['c', 'gela']]);
    expect(newlyPut(then, [here('a', { server_updated_at: at(0), local_updated_at: at(5) }), b])).toEqual([['a', 'gela']]);
  });
  it('not by a sync, not by leaving, not by an edit of something else, not by a file brought in', () => {
    expect(newlyPut(then, [here('a', { server_updated_at: at(5), local_updated_at: at(5) }), b])).toEqual([]);
    expect(newlyPut(then, [a, el('b', 'creature')])).toEqual([]);
    expect(newlyPut(then, [a, { ...b, name: 'Argos', local_updated_at: at(9) } as Element])).toEqual([]);
    expect(newlyPut(then, [a, b, ...Array.from({ length: 7 }, (_, i) => here(`n${i}`))])).toEqual([]);
  });
});
