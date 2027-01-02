/** What an empty map says while one draws (`tabs/right/draw-invite.ts`): which map is empty, and words that are true of the hand. */
import { describe, expect, it } from 'vitest';
import type { Element } from '../../src/core/types';
import { buildDrawInvite, mapIsBare } from '../../src/tabs/right/draw-invite';

const el = (x: Record<string, unknown>): Element => x as unknown as Element;
const map = el({ id: 'm', type: 'map', name: 'Grey Shoal' });

describe('an empty map', () => {
  it('has no picture, and nothing drawn or placed on it', () => {
    expect(mapIsBare('m', [map])).toBe(true);
    expect(mapIsBare('m', [el({ id: 'm', type: 'map', image_url: 'https://a.b/c.png' })])).toBe(false);
    for (const on of [{ map_id: 'm' }, { map: 'm' }]) for (const type of ['pin', 'marker']) expect(mapIsBare('m', [map, el({ id: 'x', type, ...on })])).toBe(false);
    expect(mapIsBare('m', [map, el({ id: 'x', type: 'pin', map_id: 'other' }), null as unknown as Element])).toBe(true);
    expect(mapIsBare('gone', [map])).toBe(false);
  });
  it('says what the hand does: a finger, a mouse that draws by holding, and one that places points', () => {
    const i = buildDrawInvite();
    const how = (): string => i.root.querySelector('[data-part="how"]')!.textContent!;
    i.update('polygon', true, true);
    expect([i.root.querySelector('[data-part="what"]')!.textContent, how()]).toEqual(['Draw a shore here', 'Put your finger down anywhere and move it.']);
    i.update('line', false, true);
    expect([i.root.querySelector('[data-part="what"]')!.textContent, how()]).toEqual(['Draw a road or a river here', 'Hold the mouse button anywhere and move.']);
    i.update('line', false, false);
    expect(how()).toBe('Press once for each point of it.');
  });
});
