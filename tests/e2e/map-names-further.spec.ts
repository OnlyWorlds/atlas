/**
 * What one drew has its name on the map, also where a Pin stands on the spot its name would take, and a first map on a
 * phone holds still under the finger (1.162.0): the last Location put ends the laying out with what is asked after any
 * Pin, and an area kept without a name is asked about as "this area".
 */
import { test, expect, type Page } from './engine';

async function world(page: Page): Promise<{ w: string; map: string }> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => {
    const { CreateWorldModal } = await import('/src/ui/create-world-modal.ts' as string);
    const { toastManager } = await import('/src/ui/toast-manager.ts' as string);
    new CreateWorldModal(toastManager).open();
  });
  const dialog = page.locator('[data-modal="create-world"]');
  await page.locator('input[name="world-name"]').waitFor();
  const where = dialog.locator('input[name="where"][value="browser"]');
  if (await where.count()) await where.check();
  await page.fill('input[name="world-name"]', 'Grey Shoal');
  await dialog.locator('[data-action="pick"]').click();
  await page.waitForFunction(() => { const s = (window as any).__atlasTestApi.getState(); return !!s.active?.worldId && !s.data.loading; });
  return page.evaluate(async () => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    await store.createElement('location', { name: 'The Drowned Bell' });
    const map = await store.createElement('map', { name: 'Saltmere', width: 2000, height: 2000 });
    const draw = async (name: string, shape: string, at: number[][]) => {
      const zone = await store.createZone({ name, shape });
      for (let i = 0; i < at.length; i++) await store.createMarker({ name: '', map_id: map.id, zone_id: zone.id, x: at[i][0], y: at[i][1], order: i });
    };
    await draw('New zone', 'polygon', [[500, 500], [1500, 500], [1500, 1500], [500, 1500]]);
    // Its longest part runs through the middle of the area, where the Pin will stand: under it is the Pin's own name.
    await draw('The path nobody takes in winter', 'line', [[150, 1000], [500, 1000], [1500, 1000], [1850, 1000]]);
    api.patchData(await store.listElements());
    return { w: api.getState().active.worldId as string, map: map.id as string };
  });
}

const canvas = (page: Page) => page.locator('.atlas-map-canvas-container');
const top = async (page: Page) => Math.round((await canvas(page).boundingBox())!.y);
/** Every name in sight on the map, with its box; and whether two of them lie on each other or one is cut. */
const names = (page: Page) => canvas(page).evaluate(box => {
  const o = box.getBoundingClientRect();
  const seen = [...box.querySelectorAll('.atlas-zone-label:not(.atlas-label-culled) span, .pin-label-text')].filter(e => !e.closest('.atlas-label-culled'))
    .map(e => ({ name: e.textContent!, r: e.getBoundingClientRect() })).filter(n => n.r.width > 0);
  return {
    names: seen.map(n => n.name).sort(),
    clash: seen.some((a, i) => seen.some((b, j) => j > i && a.r.left < b.r.right && a.r.right > b.r.left && a.r.top < b.r.bottom && a.r.bottom > b.r.top)),
    cut: seen.some(n => n.r.left < o.left || n.r.right > o.right),
  };
});

for (const [width, tag] of [[320, ''], [360, ''], [375, ''], [390, ''], [390, ' @firefox']] as const) {
  test(`a first map on a phone ${width} wide: the last Location put, the question after it, and the path still named${tag}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    const { w, map } = await world(page);
    await page.evaluate(async to => { (await import('/src/tabs/right/map-open.ts' as string)).navigateWithMap(to); }, `#/w/${w}/map/${map}`);
    await expect(canvas(page)).toBeVisible();
    await page.waitForTimeout(500);
    const was = await top(page);
    await page.locator('[data-action="put-location"]').click();
    await expect(page.locator('.atlas-map-placement-hint-text')).toHaveText('Click where The Drowned Bell stands');
    const b = (await canvas(page).boundingBox())!;
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    const bar = page.locator('[data-role="map-bar"]');
    await expect(bar.locator('.atlas-map-bar-says')).toHaveText('The Drowned Bell is on the map. What is this area?');
    await expect(page.locator('.atlas-map-placement-hint')).toHaveCount(0);
    expect(await top(page)).toBe(was);
    await bar.locator('[data-act="only-area"]').click();
    const all = { names: ['New zone', 'The Drowned Bell', 'The path nobody takes in winter'], clash: false, cut: false };
    await expect.poll(() => names(page)).toEqual(all);
    // The same view again, and closer and back: the same names.
    await page.locator('.leaflet-control-zoom-in').click();
    await page.waitForTimeout(500);
    await page.locator('.leaflet-control-zoom-out').click();
    await page.waitForTimeout(500);
    await expect.poll(() => names(page)).toEqual(all);
    expect(await top(page)).toBe(was);
  });
}

test('names measured while the markers still glide after a zoom stand where they would at rest', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const { w, map } = await world(page);
  await page.evaluate(async ({ map }) => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    const inn = api.getState().data.elements.find((e: any) => e.type === 'location');
    await store.createPin({ map_id: map, element_id: inn.id, element_type: 'location', x: 1000, y: 1000 });
    api.patchData(await store.listElements());
  }, { map });
  await page.evaluate(async to => { (await import('/src/tabs/right/map-open.ts' as string)).navigateWithMap(to); }, `#/w/${w}/map/${map}`);
  await page.waitForTimeout(500); // the drawer slides in, and the map takes its size
  await expect.poll(async () => (await names(page)).names.length).toBe(3);
  const [rest, gliding] = await page.evaluate(async id => {
    const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
    const { refreshLabelDensity } = await import('/src/tabs/right/map-label-density.ts' as string);
    const entry = mapTabCache.get(id);
    const labels = [...entry.container.querySelectorAll('.leaflet-marker-icon')].filter((e: any) => e.querySelector('span')) as HTMLElement[];
    const where = () => labels.map(e => [e.textContent, e.classList.contains('atlas-label-culled'), Math.round(parseFloat(e.style.marginLeft)), Math.round(parseFloat(e.style.marginTop))]);
    refreshLabelDensity(entry);
    const a = where();
    for (const e of labels) e.style.translate = '0 -50px'; // on their way
    refreshLabelDensity(entry);
    const b = where();
    for (const e of labels) e.style.translate = '';
    return [a, b];
  }, map);
  // At rest the path's name stands over the Pin on it: measured on the way, its own place would seem free.
  expect(rest.find(([name]: any[]) => name.startsWith('The path'))![3]).toBeLessThan(-30);
  expect(gliding).toEqual(rest);
});

test('a zoom whose markers take their time: names and who stands at a Pin come out where they do at rest', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const { w, map } = await world(page);
  await page.evaluate(async ({ map }) => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    const inn = api.getState().data.elements.find((e: any) => e.type === 'location');
    await store.createElement('character', { name: 'Mara', location: inn.id });
    await store.createPin({ map_id: map, element_id: inn.id, element_type: 'location', x: 900, y: 1000 });
    api.patchData(await store.listElements());
  }, { map });
  await page.evaluate(async to => { (await import('/src/tabs/right/map-open.ts' as string)).navigateWithMap(to); }, `#/w/${w}/map/${map}`);
  await expect(page.locator('[data-standing]')).toBeVisible();
  await page.waitForTimeout(500);
  await page.addStyleTag({ content: '.leaflet-zoom-anim .leaflet-zoom-animated { transition-duration: 4s !important; }' });
  await page.locator('.leaflet-control-zoom-in').click();
  await page.waitForTimeout(900); // the zoom counts as over after a quarter of a second, and the pass has run
  const [after, rest] = await page.evaluate(async id => {
    const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
    const { refreshLabelDensity } = await import('/src/tabs/right/map-label-density.ts' as string);
    const entry = mapTabCache.get(id);
    const where = () => [...entry.container.querySelectorAll('.atlas-zone-label, .leaflet-2d-pin-label, .atlas-standing-box')].map((e: any) => [e.textContent, e.classList.contains('atlas-label-culled'), e.style.marginLeft, e.style.marginTop, e.style.left, e.style.top]);
    const a = where();
    for (const x of entry.container.getAnimations({ subtree: true })) x.finish();
    refreshLabelDensity(entry); entry.afterLabels();
    return [a, where()];
  }, map);
  expect(rest.length).toBeGreaterThanOrEqual(4);
  expect(after).toEqual(rest);
});
