/** A finger that swipes a Pin moves the map: where one was just placed, a touch screen says how it is moved. */
import { afterEach, expect, it, vi } from 'vitest';
import { pinPlacedLine } from '../../src/core/pointer';

const hand = (coarse: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: coarse }));
afterEach(() => { vi.unstubAllGlobals(); });

it('says how a Pin is moved to a finger, and nothing more to a mouse', () => {
  hand(true);
  expect(pinPlacedLine()).toBe('Pin placed. To move it, hold it until a ring shows.');
  hand(false);
  expect(pinPlacedLine()).toBe('Pin placed');
});
