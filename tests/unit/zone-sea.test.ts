/**
 * The sea drawn on a real Leaflet map: one water round all its islands, under all the land; the land by its size; the
 * colours, the lines and the names as on any map; and back to the plain order without it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import L from 'leaflet';
import { ZoneOverlay, type ZoneShape } from '../../src/visualization/leaflet-2d/ZoneOverlay';
import { ISLAND } from '../../src/tabs/right/map-sea';

(L.Browser as unknown as { svg: boolean }).svg = true;
let map: L.Map, over: ZoneOverlay, box: HTMLElement;
const square = (x: number, y: number, r: number) => [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]].map(([a, b]) => ({ x: a, y: b }));
const zones: Record<string, Omit<ZoneShape, 'id' | 'ink'>> = {
  wood: { mode: 'polygon', points: square(100, 100, 10), labelText: 'Wood', labelBelow: true },
  road: { mode: 'line', points: [{ x: 60, y: 100 }, { x: 140, y: 100 }] },
  red: { mode: 'polygon', points: square(100, 100, 60), color: '#ff0000' },
  isle: { mode: 'polygon', points: square(100, 100, 40) },
  skerry: { mode: 'polygon', points: square(170, 100, 20) },
};
const ids = Object.keys(zones);
const islands = ['wood', 'isle', 'skerry'];
const soon = () => new Promise(r => setTimeout(r));
const none: ReadonlySet<string> = new Set();
const wear = async (sea: boolean) => {
  for (const id of ids) over.addZone({ id, ...zones[id], ink: sea && islands.includes(id) ? ISLAND : undefined });
  if (sea) over.applySeaOrder(ids, none); else over.applyPlainOrder(ids);
  for (const id of ids) over.setZoneSelected(id, false); // each sync says who is selected, and the look is put on then
  await soon();
};
const pathOf = (id: string): Element => (over as unknown as { entries: Map<string, { visibleLayer: L.Path }> }).entries.get(id)!.visibleLayer.getElement()!;
/** Everything drawn, lowest first, by name. */
const drawn = (): string[] => [...box.querySelectorAll('svg g > *')].flatMap(e => {
  if (e.tagName.toLowerCase() === 'use') return [`${e.getAttribute('stroke')} ${e.getAttribute('stroke-width')}`];
  if (e.classList.contains('atlas-shores')) return ['outlines'];
  const id = ids.find(i => pathOf(i) === e);
  return id ? [id] : [];
});
const outlines = () => box.querySelector('.atlas-shores')?.getAttribute('d')?.match(/M/g)?.length ?? 0;
const bands = ISLAND.shore!.map(b => `${b.color} ${b.width}`);

beforeEach(() => {
  box = document.createElement('div');
  document.body.append(box);
  Object.defineProperties(box, { clientWidth: { value: 400 }, clientHeight: { value: 400 } });
  map = L.map(box, { crs: L.CRS.Simple, zoomAnimation: false }).setView([100, 100], 0);
  over = new ZoneOverlay(map, 200);
});
afterEach(() => { over.dispose(); map.remove(); document.body.innerHTML = ''; });

describe('the sea', () => {
  it('lies under all the land, the widest band lowest; the larger land first; then the colours and the lines', async () => {
    await wear(false);
    expect(drawn()).toEqual(ids);
    await wear(true);
    expect(drawn()).toEqual(['outlines', ...bands, 'isle', 'skerry', 'wood', 'road', 'red']);
    expect(outlines()).toBe(3);
    // The outlines draw nothing themselves, and nothing of it takes a press.
    const path = box.querySelector('.atlas-shores')!;
    expect([path.getAttribute('stroke'), path.getAttribute('stroke-width'), path.getAttribute('fill')]).toEqual([null, null, 'none']);
    expect([...box.querySelectorAll('use')].map(u => [u.getAttribute('href'), u.getAttribute('pointer-events')])).toEqual(bands.map(() => [`#${path.id}`, 'none']));
  });
  it('a lake lies among the land by its size, with a colour or without: on its island, under its islet, and nothing round it', async () => {
    // Drawn first the smallest, so the order is the rule's and not the drawing's.
    const at = { islet: 5, tarn: 15, lake: 30, isle2: 50, kingdom: 55 };
    for (const [id, r] of Object.entries(at)) {
      over.addZone({ id, mode: 'polygon', points: square(100, 100, r), color: id === 'lake' || id === 'kingdom' ? '#1040c0' : undefined, ink: id.startsWith('isl') ? ISLAND : undefined });
    }
    over.applySeaOrder(Object.keys(at), new Set(['tarn', 'lake']));
    await soon();
    const kids = [...box.querySelector('svg g')!.children];
    expect(Object.keys(at).sort((a, b) => kids.indexOf(pathOf(a)) - kids.indexOf(pathOf(b)))).toEqual(['isle2', 'lake', 'tarn', 'islet', 'kingdom']);
    expect(outlines()).toBe(2);
  });
  it('goes, and everything has the order it had', async () => {
    await wear(false); await wear(true); await wear(false);
    expect(drawn()).toEqual(ids);
    expect(box.querySelectorAll('use, .atlas-shores')).toHaveLength(0);
  });
  it('sand and shore are the land\'s; a colour, a line and a name are what they were', async () => {
    await wear(true);
    const look = (id: string) => ['fill', 'fill-opacity', 'stroke', 'stroke-width'].map(a => pathOf(id).getAttribute(a));
    expect(look('isle')).toEqual(['#6f6a50', '1', '#d8cda6', '2']);
    expect(look('red')).toEqual(['#ff0000', '0.4', '#ff0000', '2']);
    expect(look('road')[2]).toBe('#22d3ee');
    const name = box.querySelector('.atlas-zone-label')!;
    expect([name.classList.contains('atlas-zone-label-ink'), name.classList.contains('atlas-zone-label-below')]).toEqual([false, true]);
    over.setZoneHovered('isle', true);
    expect([pathOf('isle').classList.contains('atlas-zone-ink'), pathOf('isle').classList.contains('atlas-zone-hovered'), look('isle')[3]]).toEqual([false, true, '3']);
  });
  it('goes round what is in sight, as it is drawn now: hidden, the layer off, in somebody\'s hand, gone', async () => {
    await wear(true);
    const d = () => box.querySelector('.atlas-shores')!.getAttribute('d')!;
    over.setZoneVisible('skerry', false); await soon();
    expect(outlines()).toBe(2);
    over.setLayerVisible(false); await soon();
    expect(box.querySelectorAll('use, .atlas-shores')).toHaveLength(0);
    over.setLayerVisible(true); await soon();
    expect([outlines(), drawn().slice(0, 7)]).toEqual([2, ['outlines', ...bands]]);
    const before = d();
    over.setZonePointsLive('isle', square(100, 100, 45)); await soon();
    expect(d()).not.toBe(before);
    expect(d()).toContain(pathOf('isle').getAttribute('d')!.replace(/z$/, ''));
    over.removeZone('isle'); await soon();
    expect(outlines()).toBe(1);
  });
  it('is drawn together with the land, so a map is laid out once', () => {
    void wear(true);
    expect(outlines()).toBe(3);
  });
  it('moves nothing when nothing changed, and an island that comes takes its place', async () => {
    await wear(true);
    const g = box.querySelector('svg g')!;
    const moved: number[] = [];
    const watch = new MutationObserver(m => moved.push(m.length));
    watch.observe(g, { childList: true });
    await wear(true);
    expect(moved).toEqual([]);
    over.addZone({ id: 'big', mode: 'polygon', points: square(100, 100, 90), ink: ISLAND });
    over.applySeaOrder([...ids, 'big'], none); await soon();
    watch.disconnect();
    expect(outlines()).toBe(4);
    const kids = [...g.children];
    expect(kids.indexOf(pathOf('big'))).toBe(kids.indexOf(pathOf('isle')) - 1);
  });
});
