/**
 * Tracks and roads drawn on a real Leaflet map: one dark bed for all of a look, under every line and over every area; and
 * right again after any of them is moved, hidden, renamed or gone.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import L from 'leaflet';
import { getZoneSvgRendererForMap, ZoneOverlay, type ZoneShape } from '../../src/visualization/leaflet-2d/ZoneOverlay';
import { ISLAND } from '../../src/tabs/right/map-sea';
import { ROAD, TRACK } from '../../src/tabs/right/map-track';
import { WOOD } from '../../src/tabs/right/map-wood';

(L.Browser as unknown as { svg: boolean }).svg = true;
let map: L.Map, over: ZoneOverlay, box: HTMLElement;
type Plain = Omit<ZoneShape, 'id'>;
const square = (x: number, y: number, r: number) => [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]].map(([a, b]) => ({ x: a, y: b }));
const line = (y: number, more: Partial<Plain> = {}): Plain => ({ mode: 'line', points: [{ x: 10, y }, { x: 100, y: y + 5 }, { x: 190, y }], ...more });
const sand = (y: number, ink = TRACK, labelText = 'The track'): Plain => line(y, { color: ' #D8CDA6', ink, labelText });
const zones = (): Record<string, Plain> => ({
  track: sand(100), river: line(90), road: sand(110, ROAD, 'The old road'),
  wood: { mode: 'polygon', points: square(100, 100, 30), color: '#3b5740', ink: WOOD },
  isle: { mode: 'polygon', points: square(100, 100, 60) },
  path: sand(120),
});
const soon = () => new Promise(r => setTimeout(r));
const put = async (all: Record<string, Plain>, sea = false): Promise<void> => {
  for (const [id, z] of Object.entries(all)) over.addZone({ id, ...z, ink: z.ink ?? (sea && id === 'isle' ? ISLAND : undefined) });
  for (const id of over.getZoneIds()) if (!all[id]) over.removeZone(id);
  if (sea) over.applySeaOrder(Object.keys(all), new Set()); else over.applyPlainOrder(Object.keys(all));
  for (const id of Object.keys(all)) over.setZoneSelected(id, false);
  await soon();
};
type Its = { visibleLayer: L.Path; hitLayer?: L.Path };
const layers = (id: string): Its => (over as unknown as { entries: Map<string, Its> }).entries.get(id)!;
const pathOf = (id: string): SVGElement => layers(id).visibleLayer.getElement() as SVGElement;
/** Everything drawn, lowest first, by name: a bed by its width and how many lines lie on it. */
const drawn = (): string[] => [...box.querySelectorAll('svg g > *')].flatMap(e => {
  if (e.classList.contains('atlas-bed')) return [`bed ${e.nextElementSibling!.getAttribute('stroke-width')} of ${e.getAttribute('d')!.match(/M/g)!.length}`];
  if (e.classList.contains('atlas-shores')) return ['shores'];
  const id = over.getZoneIds().find(i => pathOf(i) === e);
  return id ? [id] : [];
});
const of = (e: Element, ...names: string[]) => names.map(n => e.getAttribute(n));
const lineOf = (id: string) => of(pathOf(id), 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray');

beforeEach(() => {
  box = document.createElement('div');
  document.body.append(box);
  Object.defineProperties(box, { clientWidth: { value: 400 }, clientHeight: { value: 400 } });
  map = L.map(box, { crs: L.CRS.Simple, zoomAnimation: false }).setView([100, 100], 0);
  over = new ZoneOverlay(map, 200);
});
afterEach(() => { over.dispose(); map.remove(); document.body.innerHTML = ''; });

describe('tracks and roads', () => {
  it('two beds for all of them, over the island, its water and the wood, and under every line; the tracks and roads over a river, whichever was drawn first', async () => {
    await put(zones());
    expect(drawn()).toEqual(['isle', 'wood', 'bed 6.4 of 1', 'bed 4.6 of 2', 'river', 'track', 'road', 'path']);
    await put(zones(), true);
    expect(drawn()).toEqual(['shores', 'isle', 'wood', 'bed 6.4 of 1', 'bed 4.6 of 2', 'river', 'track', 'road', 'path']);
  });
  it('drawn as decided, the same at every zoom, and pressed as widely as any line', async () => {
    await put(zones());
    for (const zoom of [0, 2, -1]) {
      map.setZoom(zoom);
      expect([lineOf('track'), lineOf('road')]).toEqual([['#d8cda6', '2.1', '1', '6 6.5'], ['#d8cda6', '3.2', '1', null]]);
      const beds = [...box.querySelectorAll('.atlas-bed')];
      expect(beds.map(b => of(b.nextElementSibling!, 'stroke', 'stroke-opacity', 'stroke-width', 'stroke-dasharray', 'pointer-events'))).toEqual([['#1b1a14', '0.55', '6.4', null, 'none'], ['#1b1a14', '0.42', '4.6', null, 'none']]);
      expect(beds.map(b => of(b, 'fill', 'stroke', 'stroke-width', 'stroke-opacity'))).toEqual(Array(2).fill(['none', null, null, null]));
      expect(beds.some(b => /z/i.test(b.getAttribute('d')!))).toBe(false);
    }
    expect([pathOf('track'), pathOf('river')].map(e => of(e, 'stroke-linecap', 'stroke-linejoin'))).toEqual(Array(2).fill(['round', 'round']));
    expect(['track', 'river'].map(id => of(layers(id).hitLayer!.getElement()!, 'stroke-width', 'stroke-opacity'))).toEqual(Array(2).fill(['20', '0']));
  });
  it('lit it is a pixel wider and glows, in somebody\'s hand it has the drawing\'s dashes, and the bed goes with it', async () => {
    await put(zones());
    over.setZoneHovered('track', true);
    expect([lineOf('track').slice(0, 3), pathOf('track').classList.contains('atlas-zone-hovered'), pathOf('track').classList.contains('atlas-zone-ink')]).toEqual([['#d8cda6', '3.1', '1'], true, false]);
    over.setZoneHovered('track', false);
    over.setZoneSelected('road', true); over.setZoneEditing('road', true);
    expect([lineOf('road'), pathOf('road').classList.contains('atlas-zone-selected'), box.querySelectorAll('.atlas-zone-vertex-dot').length]).toEqual([['#d8cda6', '4.2', '1', '5, 5'], true, 3]);
    over.setZonePointsLive('road', [{ x: 10, y: 60 }, { x: 100, y: 40 }, { x: 190, y: 60 }]); await soon();
    expect(box.querySelector('.atlas-bed')!.getAttribute('d')).toBe(pathOf('road').getAttribute('d'));
  });
  it('made anew while it is being shaped, by another name or colour, it is shaped still, and the shaping\'s stretches stay on top', async () => {
    await put(zones());
    over.setZoneSelected('road', true); over.setVertexDotsSuppressed('road', true); over.setZoneEditing('road', true);
    const stretch = L.polyline([[100, 10], [110, 100]], { renderer: getZoneSvgRendererForMap(map) }).addTo(map);
    over.keepOnTop([stretch]);
    const shaped = () => [lineOf('road')[3], box.querySelectorAll('.atlas-zone-vertex-dot').length, box.querySelector('svg g')!.lastElementChild === stretch.getElement(), pathOf('road').classList.contains('atlas-zone-selected')];
    expect(shaped()).toEqual(['5, 5', 0, true, true]);
    for (const next of [sand(110, TRACK), line(110), line(110, { color: '#c04040' }), sand(110, ROAD)]) {
      over.updateZone('road', { ink: undefined, color: undefined, ...next }); over.applyPlainOrder(Object.keys(zones())); await soon();
      expect(shaped()).toEqual(['5, 5', 0, true, true]);
    }
    // Another zone comes, one is hidden.
    over.addZone({ id: 'late', ...line(50) }); expect(shaped()[2]).toBe(true);
    for (const id of ['track', 'path', 'wood']) over.setZoneVisible(id, false);
    await soon(); expect(shaped()[2]).toBe(true);
    over.setVertexDotsSuppressed('road', false); over.setZoneEditing('road', false);
    expect(shaped().slice(0, 2)).toEqual([null, 3]);
  });
  it('its name keeps its chip, in the line\'s colour, and is words as anywhere', async () => {
    await put({ t: sand(100, TRACK, 'The <img src=x onerror=alert(1)> track') });
    const chip = box.querySelector<HTMLElement>('.atlas-zone-label')!;
    expect([chip.classList.contains('atlas-zone-label-ink'), chip.querySelector('span')!.style.borderColor, chip.textContent, box.querySelectorAll('.atlas-zone-label img').length])
      .toEqual([false, 'rgb(216, 205, 166)', 'The <img src=x onerror=alert(1)> track', 0]);
  });
  it('hidden, renamed or gone, no bed stays behind; without one the lines stand where they stood', async () => {
    const plain = Object.fromEntries(Object.entries(zones()).map(([id, z]) => [id, { ...z, ink: undefined, color: undefined }]));
    await put(plain);
    const before = drawn();
    expect(before).toEqual(Object.keys(plain));
    await put({ ...plain, track: sand(100) });
    expect(drawn()).toEqual(['wood', 'isle', 'bed 4.6 of 1', 'river', 'road', 'path', 'track']);
    over.setZoneVisible('track', false); await soon();
    expect(drawn()).toEqual(before);
    over.setZoneVisible('track', true); await soon();
    expect(drawn()[2]).toBe('bed 4.6 of 1');
    over.setLayerVisible(false); await soon();
    expect(box.querySelectorAll('use, .atlas-bed')).toHaveLength(0);
    over.setLayerVisible(true); await soon();
    await put({ ...plain, track: sand(100, ROAD, 'The road') });
    expect(drawn()[2]).toBe('bed 6.4 of 1');
    await put(plain);
    expect([drawn(), box.querySelectorAll('use, .atlas-bed').length]).toEqual([before, 0]);
    const { track: _, ...rest } = zones();
    await put(zones()); await put(rest);
    expect(drawn().filter(d => d.startsWith('bed'))).toEqual(['bed 6.4 of 1', 'bed 4.6 of 1']);
  });
  it('moves nothing when nothing changed', async () => {
    await put(zones());
    const moved: number[] = [];
    const watch = new MutationObserver(m => moved.push(m.length));
    watch.observe(box.querySelector('svg g')!, { childList: true, subtree: true });
    await put(zones());
    watch.disconnect();
    expect(moved).toEqual([]);
  });
});
