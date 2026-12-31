/**
 * A track and a road on a map with no picture (1.165.0): the sand written as the line is kept, drawn over a wood and an
 * island with its dark bed under every line, and a plain line again under another name or a picture.
 */
import { test, expect, type Page } from './engine';
import { canvas, openMap, round, world, type Pt } from './wood-world';

const SAND = '#d8cda6';
const bar = (page: Page) => page.locator('[data-role="map-bar"]');
/** The lines the map paints and what lies under them, lowest first: a bed by its width, each line by its colour, width and dashes. */
const painted = (page: Page) => canvas(page).evaluate(box => [...box.querySelectorAll('.leaflet-overlay-pane svg g > *')].flatMap(e => {
  const its = (k: string) => e.getAttribute(k);
  if (e.classList.contains('atlas-hem')) return ['wood'];
  if (e.classList.contains('atlas-shores')) return ['sea'];
  if (e.classList.contains('atlas-bed')) return [`bed ${e.nextElementSibling!.getAttribute('stroke-width')}`];
  if (e.tagName === 'use' || its('fill') !== 'none' || its('stroke-opacity') === '0') return [];
  return [[its('stroke'), its('stroke-width'), its('stroke-dasharray')].filter(Boolean).join(' ')];
}));
async function keep(page: Page, name: string, at: Pt[]): Promise<void> {
  await page.locator('[data-action="draw-line"]').click();
  await page.evaluate(async at => { const m = await import('/src/tabs/right/zone-drawing.ts' as string); for (const [x, y] of at) m.placeMarkerAt({ x, y }, 2000, 2000); }, at);
  await page.locator('[data-zone-draft-overlay] [data-action="finish"]').click();
  await page.locator('[data-role="zone-draft-name"]').fill(name);
  await page.locator('[data-zone-draft-overlay] [data-action="keep"]').click();
  await expect(bar(page).locator('.atlas-map-bar-says')).toHaveText(`${name} is on the map.`);
}
const patch = (page: Page, id: string, more: Record<string, unknown>) => page.evaluate(async ({ id, more }) => {
  const api = (window as any).__atlasTestApi, store = api.getActiveStore();
  await store.updateElement(id, more);
  api.patchData(await store.listElements());
}, { id, more });
const zones = (page: Page) => page.evaluate(() => (window as any).__atlasTestApi.getState().data.elements.filter((e: any) => e.type === 'zone').map((z: any) => [z.name, z.atlas_color ?? null, z.id]).sort());
const spot = (page: Page, x: number, y: number) => page.evaluate(async ([x, y]) => {
  const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
  const m = [...mapTabCache.values()][0].manager.getMap(), r = m.getContainer().getBoundingClientRect(), p = m.latLngToContainerPoint([y, x]);
  return { x: r.x + p.x, y: r.y + p.y };
}, [x, y]);
/** Its shaping as the map shows it: the shaping's dashes, no resting dots, and how many points it has. */
const shaping = (page: Page, id: string) => page.evaluate(async id => {
  const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
  const e = [...mapTabCache.values()][0];
  return [e.container.classList.contains('atlas-zone-editing'), e.zoneOverlay.entries.get(id).visibleLayer.getElement().getAttribute('stroke-dasharray'), e.container.querySelectorAll('.atlas-zone-vertex-dot').length,
    (window as any).__atlasTestApi.getState().data.elements.filter((m: any) => m.type === 'marker' && m.zone_id === id).length];
}, id);

for (const face of [
  { name: 'a phone', width: 390, height: 780, touch: true, tag: '' },
  { name: 'a desk', width: 1280, height: 800, touch: false, tag: '' },
  { name: 'a desk, the other engines', width: 1280, height: 800, touch: false, tag: ' @firefox' },
]) test.describe(face.name, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });

  test(`a track and a road drawn through the wood are sand on their beds, and the line there before stays what it was${face.tag}`, async ({ page }) => {
    test.setTimeout(90_000);
    const ids = await world(page, [
      { name: 'The path', at: [[300, 300], [1700, 350]], line: true },
      { name: 'Old wood', at: round(1000, 1000, 420), color: '#3b5740' },
      { name: 'Mere Island', at: round(1000, 1000, 720) },
    ], true);
    await openMap(page, ids);
    const OLD = '#22d3ee 2';
    await expect.poll(() => painted(page)).toEqual(['sea', 'wood', OLD]);
    await keep(page, 'The track', [[250, 900], [1000, 1050], [1750, 950]]);
    await expect.poll(() => painted(page)).toEqual(['sea', 'wood', 'bed 4.6', OLD, `${SAND} 2.1 6 6.5`]);
    await keep(page, 'The old road', [[900, 1800], [1100, 1000], [1000, 200]]);
    const [under, over] = [['sea', 'wood', 'bed 6.4', 'bed 4.6', OLD], [`${SAND} 2.1 6 6.5`, `${SAND} 3.2`]];
    await expect.poll(() => painted(page)).toEqual([...under, ...over]);
    await keep(page, 'The river', [[300, 1300], [1700, 1350]]);
    // Drawn last, and still the track and the road go over it.
    await expect.poll(() => painted(page)).toEqual([...under, OLD, ...over]);
    const made = await zones(page);
    expect(made.map(([name, colour]: string[]) => [name, colour])).toEqual([['Mere Island', null], ['Old wood', '#3b5740'], ['The old road', SAND], ['The path', null], ['The river', null], ['The track', SAND]]);
    await expect(canvas(page).locator('.atlas-zone-label span', { hasText: 'The track' })).toHaveCSS('border-top-color', 'rgb(216, 205, 166)');

    // The look is its name's and its colour's, read each time.
    const track = made.find(([name]: string[]) => name === 'The track')![2];
    await patch(page, track, { name: 'The old road north' });
    await expect.poll(async () => (await painted(page)).filter(p => p.startsWith(SAND))).toEqual([`${SAND} 3.2`, `${SAND} 3.2`]);
    await patch(page, track, { name: 'The brook' });
    await expect.poll(async () => (await painted(page)).filter(p => p.startsWith(SAND)).sort()).toEqual([`${SAND} 2`, `${SAND} 3.2`]);
    // Under a picture it is a line of that colour like any other.
    await patch(page, track, { name: 'The track' });
    await patch(page, ids.map, { image_url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' });
    await expect.poll(async () => (await painted(page)).filter(p => p.startsWith(SAND) || p.startsWith('bed'))).toEqual([`${SAND} 2`, `${SAND} 2`]);
  });
});

for (const tag of ['', ' @firefox']) test.describe(`shaping a track${tag}`, () => {
  test.use({ viewport: { width: 1400, height: 850 } });
  for (const [what, change] of [['renamed a brook', { name: 'The brook' }], ['renamed a road', { name: 'The road' }], ['given another color', { atlas_color: '#c04040' }]] as const) test(`goes on when it is ${what} meanwhile: a press on a stretch adds a point`, async ({ page }) => {
    const ids = await world(page, [{ name: 'The track', at: [[400, 900], [1000, 1000], [1600, 900]], line: true, color: SAND }]);
    await openMap(page, ids);
    const id = ids.zones['The track'], at = await spot(page, 700, 950);
    await page.mouse.dblclick(at.x, at.y);
    await expect.poll(() => shaping(page, id)).toEqual([true, '5, 5', 0, 3]);
    await patch(page, id, change);
    await expect.poll(() => shaping(page, id)).toEqual([true, '5, 5', 0, 3]);
    const middle = await spot(page, 1300, 950);
    await page.mouse.click(middle.x, middle.y);
    await expect.poll(() => shaping(page, id)).toEqual([true, '5, 5', 0, 4]);
  });
});
