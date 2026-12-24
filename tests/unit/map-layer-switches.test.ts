/** What a map's toolbar offers by what is on it (`map-layer-switches.ts`): an offer, then a switch, then a line. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildLayerSwitch, buildPutLocation, layerHidden, noteLayer, setLayerHidden } from '../../src/tabs/right/map-layer-switches';
import { defaultRegistry } from '../../src/core/types';
import { patchSlice } from '../../src/core/state';
import type { MapTabCacheEntry } from '../../src/tabs/right/map-tab-cache';

const W = '00000000-0000-4000-8000-0000000000aa';
function open(readOnly = false) {
  patchSlice('registry', { ...defaultRegistry(), worlds: [{ id: W, name: 'W', state: 'local-only', ...(readOnly ? { copy_of: 'x' } : {}) }] } as never);
  patchSlice('active', { worldId: W, meta: { id: W, name: 'W' } } as never);
  const toolbar = document.createElement('div');
  toolbar.append(buildPutLocation(), buildLayerSwitch('zones'), buildLayerSwitch('pins'));
  const container = document.createElement('div');
  document.body.append(toolbar, container);
  const pins = vi.fn(), zones = vi.fn();
  const entry = { toolbar, container, worldId: W, manager: { setPinsLayerVisible: pins }, zoneOverlay: { setLayerVisible: zones } } as unknown as MapTabCacheEntry;
  const seen = (): string[] => [...toolbar.querySelectorAll<HTMLElement>('button')].filter(b => !b.hidden).map(b => b.dataset.action!);
  return { entry, pins, zones, seen, line: () => container.querySelector('.atlas-map-hidden-line')?.textContent ?? null };
}
beforeEach(() => { document.body.innerHTML = ''; });
afterEach(() => { patchSlice('active', null); patchSlice('registry', defaultRegistry()); });

describe('the offer and the switches', () => {
  it('an empty map offers a Location and has nothing to hide', () => {
    const m = open();
    noteLayer(m.entry, 'pins', 0); noteLayer(m.entry, 'zones', 0);
    expect(m.seen()).toEqual(['put-location']);
    noteLayer(m.entry, 'zones', 2);
    expect(m.seen()).toEqual(['put-location', 'toggle-zones-visibility']);
    noteLayer(m.entry, 'pins', 1);
    expect(m.seen()).toEqual(['put-location', 'toggle-zones-visibility', 'toggle-pins-visibility']); // for the next one
  });
  it('a world that is only read is offered nothing', () => {
    const m = open(true);
    noteLayer(m.entry, 'pins', 0); noteLayer(m.entry, 'zones', 0);
    expect(m.seen()).toEqual([]);
  });
});

describe('hidden', () => {
  it('is said on the map, for both in one line, and one press brings both back', () => {
    const m = open();
    noteLayer(m.entry, 'pins', 3); noteLayer(m.entry, 'zones', 1);
    setLayerHidden(m.entry, 'pins', true);
    expect(m.line()).toBe('Pins are hidden.Show them');
    setLayerHidden(m.entry, 'zones', true);
    expect(m.line()).toBe('Pins and Zones are hidden.Show them');
    expect(m.entry.toolbar.querySelector('[data-action="toggle-pins-visibility"]')!.getAttribute('aria-label')).toBe('Show pins');
    m.entry.container.querySelector<HTMLElement>('[data-action="show-hidden"]')!.click();
    expect(m.line()).toBeNull();
    expect([m.pins.mock.calls, m.zones.mock.calls]).toEqual([[[false], [true]], [[false], [true]]]);
  });
  it('a sync while hidden keeps it so; the last pin gone ends it, so the next one is seen', () => {
    const m = open();
    noteLayer(m.entry, 'pins', 1);
    setLayerHidden(m.entry, 'pins', true);
    noteLayer(m.entry, 'pins', 2);
    expect(layerHidden(m.entry, 'pins')).toBe(true);
    noteLayer(m.entry, 'pins', 0);
    expect([layerHidden(m.entry, 'pins'), m.line(), m.pins.mock.lastCall]).toEqual([false, null, [true]]);
  });
});
