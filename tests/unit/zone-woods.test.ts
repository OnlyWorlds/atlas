/**
 * Woods drawn on a real Leaflet map: one hem for all the woods of a step, a step darker in another wood, among the
 * land, the lakes and the lines; and right again after any of them is moved, hidden or gone.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import L from 'leaflet';
import { ZoneOverlay, type ZoneShape } from '../../src/visualization/leaflet-2d/ZoneOverlay';
import { ISLAND } from '../../src/tabs/right/map-sea';
import { WOOD } from '../../src/tabs/right/map-wood';

(L.Browser as unknown as { svg: boolean }).svg = true;
let map: L.Map, over: ZoneOverlay, box: HTMLElement;
const square = (x: number, y: number, r: number) => [[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r]].map(([a, b]) => ({ x: a, y: b }));
type Plain = Omit<ZoneShape, 'id'>;
const G = '#3b5740';
const wood = (x: number, r: number): Plain => ({ mode: 'polygon', points: square(x, 100, r), color: G, labelText: 'Wood', labelBelow: true, ink: WOOD });
const zones = (): Record<string, Plain> => ({
  path: { mode: 'line', points: [{ x: 10, y: 100 }, { x: 190, y: 100 }] },
  inner: wood(90, 15),
  lake: { mode: 'polygon', points: square(110, 100, 5), color: '#1040c0' },
  old: wood(100, 30),
  isle: { mode: 'polygon', points: square(100, 100, 60) },
  far: wood(180, 10),
});
const soon = () => new Promise(r => setTimeout(r));
const put = async (all: Record<string, Plain>, sea = false): Promise<void> => {
  for (const [id, z] of Object.entries(all)) over.addZone({ id, ...z, ink: z.ink ?? (sea && id === 'isle' ? ISLAND : undefined) });
  for (const id of over.getZoneIds()) if (!all[id]) over.removeZone(id);
  if (sea) over.applySeaOrder(Object.keys(all), new Set(['lake'])); else over.applyPlainOrder(Object.keys(all));
  for (const id of Object.keys(all)) over.setZoneSelected(id, false);
  await soon();
};
const pathOf = (id: string): SVGElement => (over as unknown as { entries: Map<string, { visibleLayer: L.Path }> }).entries.get(id)!.visibleLayer.getElement() as SVGElement;
/** Everything drawn, lowest first, by name: a hem by how many woods it goes round, its uses by their colour. */
const drawn = (): string[] => [...box.querySelectorAll('svg g > *')].flatMap(e => {
  if (e.classList.contains('atlas-hem')) return [`hem of ${e.getAttribute('d')!.match(/M/g)!.length}`];
  if (e.classList.contains('atlas-shores')) return ['shores'];
  if (e.tagName.toLowerCase() === 'use') return e.classList.contains('atlas-shore') ? [] : [e.getAttribute('stroke')!];
  const id = over.getZoneIds().find(i => pathOf(i) === e);
  return id ? [id] : [];
});
const fill = (id: string) => pathOf(id).getAttribute('fill');
const OPEN = 'url(#atlas-ink-crowns-54755a-on-3b5740)', DEEP = 'url(#atlas-ink-crowns-3f5f48-on-294130)';
const [HEM, HEM2] = [['#8fb088', '#3b5740'], ['#6f9670', '#294130']];

beforeEach(() => {
  box = document.createElement('div');
  document.body.append(box);
  Object.defineProperties(box, { clientWidth: { value: 400 }, clientHeight: { value: 400 } });
  map = L.map(box, { crs: L.CRS.Simple, zoomAnimation: false }).setView([100, 100], 0);
  over = new ZoneOverlay(map, 200);
});
afterEach(() => { over.dispose(); map.remove(); document.body.innerHTML = ''; });

describe('woods', () => {
  it('one hem for the woods of a step under their grounds, the ground they stand on below, the lake in one and every line over them', async () => {
    await put(zones());
    expect(drawn()).toEqual(['isle', 'hem of 2', ...HEM, 'old', 'far', 'lake', 'hem of 1', ...HEM2, 'inner', 'path']);
    expect([fill('old'), fill('far'), fill('inner')]).toEqual([OPEN, OPEN, DEEP]);
    const [light, ground] = box.querySelectorAll('use');
    expect([light, ground].map(u => ['stroke-width', 'stroke-dasharray', 'stroke-linecap', 'pointer-events'].map(a => u.getAttribute(a)))).toEqual([['12.6', '0 9', 'round', 'none'], ['9.8', '0 9', 'round', 'none']]);
    const hem = box.querySelector('.atlas-hem')!;
    expect([light.getAttribute('href'), ...['stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap'].map(a => hem.getAttribute(a)), hem.getAttribute('fill')]).toEqual([`#${hem.id}`, null, null, null, null, 'none']);
    expect(box.querySelector('pattern')!.querySelectorAll('rect[fill="#3b5740"], path[stroke="#54755a"]')).toHaveLength(2);
  });
  it('on the sea they stand on the sand, with no water of their own, and the shores stay lowest', async () => {
    await put(zones(), true);
    expect(drawn()).toEqual(['shores', 'isle', 'hem of 2', ...HEM, 'old', 'far', 'lake', 'hem of 1', ...HEM2, 'inner', 'path']);
    expect(box.querySelector('.atlas-shores')!.getAttribute('d')!.match(/M/g)).toHaveLength(1);
  });
  it('a wood in a wood is light again when the outer one is hidden, moved off or gone, and dark when it is back', async () => {
    await put(zones());
    over.setZoneVisible('old', false); await soon();
    expect([fill('inner'), drawn().filter(d => d.startsWith('hem'))]).toEqual([OPEN, ['hem of 2']]);
    over.setZoneVisible('old', true); await soon();
    expect(fill('inner')).toBe(DEEP);
    // With the sync that brings it, not after it: a map is laid out once.
    over.updateZone('old', { points: square(40, 100, 30) }); over.applyPlainOrder(Object.keys(zones()));
    expect(fill('inner')).toBe(OPEN);
    await soon();
    over.updateZone('old', { points: square(100, 100, 30) }); await soon();
    expect(fill('inner')).toBe(DEEP);
    const { old: _, ...rest } = zones();
    await put(rest);
    expect([fill('inner'), drawn()]).toEqual([OPEN, ['lake', 'isle', 'hem of 2', ...HEM, 'inner', 'far', 'path']]);
  });
  it('the hem follows an outline in somebody\'s hand, and the layer when it is put away', async () => {
    await put(zones());
    over.setZonePointsLive('old', square(100, 100, 35)); await soon();
    expect(box.querySelector('.atlas-hem')!.getAttribute('d')).toContain(pathOf('old').getAttribute('d')!.replace(/z$/, ''));
    over.setLayerVisible(false); await soon();
    expect(box.querySelectorAll('use, .atlas-hem')).toHaveLength(0);
    over.setLayerVisible(true); await soon();
    expect(drawn().filter(d => d.startsWith('hem'))).toEqual(['hem of 2', 'hem of 1']);
  });
  it('no green any more: the last wood is a plain area, and everything has the order of a plain load', async () => {
    const plain = Object.fromEntries(Object.entries(zones()).map(([id, z]) => [id, z.ink ? { ...z, ink: undefined, color: undefined } : z]));
    await put(plain);
    const [before, look] = [drawn(), Object.keys(plain).map(fill)];
    await put(zones()); await put(plain);
    expect([drawn(), Object.keys(plain).map(fill), box.querySelectorAll('use, .atlas-hem').length]).toEqual([before, look, 0]);
  });
  it('lit it has a line of its own as strong as any area\'s; its name keeps its chip, in its own hem\'s green', async () => {
    await put(zones());
    const line = () => ['stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray'].map(a => pathOf('old').getAttribute(a));
    expect(line()[2]).toBe('0');
    over.setZoneHovered('old', true);
    expect([line().slice(0, 3), pathOf('old').classList.contains('atlas-zone-hovered'), pathOf('old').classList.contains('atlas-zone-ink')]).toEqual([['#8fb088', '3', '1'], true, false]);
    over.setZoneHovered('old', false);
    over.setZoneSelected('old', true); over.setZoneEditing('old', true);
    expect([line(), pathOf('old').classList.contains('atlas-zone-selected')]).toEqual([['#8fb088', '3', '1', '5, 5'], true]);
    const chip = box.querySelector<HTMLElement>('.atlas-zone-label')!;
    expect([chip.classList.contains('atlas-zone-label-ink'), chip.classList.contains('atlas-zone-label-below'), chip.querySelector('span')!.style.borderColor]).toEqual([false, true, 'rgb(111, 150, 112)']);
  });
  it('with an opacity of its own it is faded as one, hem and ground, and is still the one pressed; the others stay whole', async () => {
    await put(zones());
    const faded = async (opacity: number) => { over.updateZone('old', { opacity }); await soon(); return [...box.querySelectorAll('g[opacity]')].map(g => [g.getAttribute('opacity'), g.children.length]); };
    expect(await faded(0.4)).toEqual([['0.4', 3]]);
    const [group, hem] = [box.querySelector('g[opacity]')!, box.querySelector('g[opacity]')!.previousElementSibling as SVGElement];
    expect([...group.children].map(u => u.getAttribute('href'))).toEqual(Array(3).fill(`#${hem.id}`));
    expect([group.lastElementChild!.getAttribute('style'), hem.style.fill]).toEqual([`--atlas-wood-ground: ${OPEN}`, 'var(--atlas-wood-ground, none)']);
    expect([fill('old'), pathOf('old').getAttribute('fill-opacity'), pathOf('far').getAttribute('fill-opacity')]).toEqual([OPEN, '0', '1']);
    expect(drawn().filter(d => /^hem|old|far|inner/.test(d))).toEqual(['hem of 1', 'far', 'hem of 1', 'old', 'hem of 1', 'inner']);
    // Never quite gone, and whole again without one.
    expect(await faded(0)).toEqual([['0.15', 3]]);
    expect(await faded(1)).toEqual([]);
    expect([pathOf('old').getAttribute('fill-opacity'), drawn().filter(d => d.startsWith('hem'))]).toEqual(['1', ['hem of 2', 'hem of 1']]);
  });
  it('a name is words in it as anywhere', async () => {
    await put({ w: { ...wood(100, 30), labelText: '<img src=x onerror=alert(1)>' } });
    expect([box.querySelectorAll('img').length, box.querySelector('.atlas-zone-label')!.textContent]).toEqual([0, '<img src=x onerror=alert(1)>']);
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
