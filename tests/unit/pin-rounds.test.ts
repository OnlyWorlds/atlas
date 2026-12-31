/** The rounds under the Pins' signs: under all of them, and wherever the sign is. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import L from 'leaflet';
import { Leaflet2DManager } from '../../src/visualization/leaflet-2d/Leaflet2DManager';

let m: Leaflet2DManager;
const pin = (id: string, x: number, y: number) => m.addPin({ id, name: id, type: 'location', x, y, icon: 'data:,' } as never);
const rounds = () => [...document.querySelectorAll<HTMLElement>('.atlas-pin-round')];
const under = (id: string): boolean => { const p = L.DomUtil.getPosition(m.getPin(id)!.marker.getElement()!); return rounds().some(r => L.DomUtil.getPosition(r).equals(p)); };
beforeEach(async () => {
  document.body.innerHTML = '<div id="m"></div>';
  Object.defineProperties(document.getElementById('m')!, { clientWidth: { value: 400 }, clientHeight: { value: 400 } });
  m = new Leaflet2DManager({ containerId: 'm', canvasWidth: 1000, canvasHeight: 1000, showLabels: true, defaultIconSize: 32 } as never);
  await m.init();
  pin('a', 100, 100);
});
afterEach(() => { m.destroy(); document.body.innerHTML = ''; });

it('none until they are asked for, then one for each sign, those that come later too, in a pane under the signs', () => {
  expect(rounds()).toHaveLength(0);
  m.setPinRounds(true); pin('b', 200, 100);
  expect([rounds().length, under('a'), under('b')]).toEqual([2, true, true]);
  const z = (e: HTMLElement) => Number(e.parentElement!.style.zIndex || 600);
  expect(z(rounds()[0])).toBeLessThan(z(m.getPin('a')!.marker.getElement()!));
  expect(rounds()[0].classList.contains('leaflet-interactive')).toBe(false);
  m.setPinRounds(false);
  expect(rounds()).toHaveLength(0);
});
it('go along with the sign: moved, in a hand, smaller, hidden, shown, gone', () => {
  m.setPinRounds(true); pin('b', 200, 100);
  m.updatePin('a', { x: 300, y: 300 });
  expect(under('a')).toBe(true);
  m.getPin('b')!.marker.setLatLng([50, 60]);
  expect(under('b')).toBe(true);
  m.updatePin('a', { scale: 0.5 });
  expect(rounds().map(r => [r.style.width, r.style.marginLeft])).toContainEqual(['16px', '-8px']);
  m.setPinVisibility(['a']);
  expect([rounds().length, under('a')]).toEqual([1, true]);
  m.setPinVisibility(['a', 'b']);
  expect(rounds()).toHaveLength(2);
  m.setPinsLayerVisible(false);
  expect(rounds()).toHaveLength(0);
  m.setPinsLayerVisible(true); m.removePin('b');
  expect([rounds().length, under('a')]).toEqual([1, true]);
});
