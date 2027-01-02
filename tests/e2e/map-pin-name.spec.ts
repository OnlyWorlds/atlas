/**
 * The name beside a pin opens what the pin opens, over a zone too, and a zone's name the zone; it stands in the way of nothing else:
 * a press on it while a Location is being placed places one there.
 */
import { test, expect, type Page } from './engine';
import { addWorld } from './add-world';

const MILL = { x: 1000, y: 1000 };

async function mill(page: Page, withZone: boolean): Promise<string> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    api.setNextDirectory(await root.getDirectoryHandle('pin-name-root', { create: true }));
    await api.setupHomeFolder();
  });
  await addWorld(page, 'create-local');
  await page.fill('input[name="world-name"]', 'Skerrow');
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
  const id = await page.evaluate(async ([at, zone]) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    const map = await store.createElement('map', { name: 'Skerrow valley', width: 2000, height: 2000 });
    const loc = await store.createElement('location', { name: 'Mill Cottage' });
    await store.createPin({ map_id: map.id, element_id: loc.id, element_type: 'location', ...at });
    if (zone) {
      const z = await store.createZone({ name: 'The low fields', supertype: 'Polygon' });
      for (const [order, x, y] of [[0, 400, 400], [1, 1600, 400], [2, 1600, 1600], [3, 400, 1600]]) await store.createMarker({ map_id: map.id, zone_id: z.id, x, y, order });
    }
    api.patchData(await store.listElements());
    window.location.hash = `#/w/${api.getState().active.worldId}/map/${map.id}`;
    return loc.id as string;
  }, [MILL, withZone] as const);
  await expect(page.locator('.pin-label-text', { hasText: 'Mill Cottage' })).toBeVisible();
  await page.waitForTimeout(400); // the fit's own movement
  return id;
}
const middleOf = async (page: Page) => {
  const r = (await page.locator('.pin-label-text', { hasText: 'Mill Cottage' }).boundingBox())!;
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
};
const selected = (page: Page) => page.evaluate(() => (window as any).__atlasTestApi.getState().ui.selectedElementId as string | null);

for (const zone of [false, true]) for (const tag of ['', ' @firefox']) {
  test(`a press on a pin's name opens its Location${zone ? ', over a zone' : ''}${tag}`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 650 });
    const id = await mill(page, zone);
    const at = await middleOf(page);
    await page.mouse.move(at.x, at.y);
    await expect(page.locator('.is-over-pin-name')).toHaveCount(1);
    await page.mouse.click(at.x, at.y);
    await expect.poll(() => selected(page)).toBe(id);
    await expect(page).toHaveURL(new RegExp(`/element/${id}`));
    // Below the name is the map again, or the zone.
    await page.mouse.move(at.x, at.y + 35);
    await expect(page.locator('.is-over-pin-name')).toHaveCount(0);
    await page.mouse.click(at.x, at.y + 35);
    if (!zone) { expect(await selected(page)).toBe(id); return; }
    await expect.poll(() => selected(page)).not.toBe(id);
    const zoneId = await selected(page);
    // The zone's own name hangs below it, on the bare map: it opens the zone.
    await page.mouse.click(at.x, at.y);
    await expect.poll(() => selected(page)).toBe(id);
    const name = (await page.locator('.atlas-zone-label span', { hasText: 'The low fields' }).boundingBox())!;
    await page.mouse.click(name.x + name.width / 2, name.y + name.height - 4);
    await expect.poll(() => selected(page)).toBe(zoneId);
  });
}

test('a press on a name twice, over a zone, never opens the zone\'s shape', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 650 });
  const id = await mill(page, true);
  const at = await middleOf(page);
  await page.mouse.dblclick(at.x, at.y);
  await expect.poll(() => selected(page)).toBe(id);
  await page.waitForTimeout(400);
  await expect(page.locator('[data-zone-edit-overlay], .atlas-zone-edit-toolbar')).toHaveCount(0);
  expect(await selected(page)).toBe(id);
});

test('while a zone is shaped a press on a name is the zone\'s, and while one is drawn it puts a point there', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 650 });
  await mill(page, true);
  const at = await middleOf(page);
  const editing = () => page.locator('.atlas-zone-editing');
  await page.mouse.dblclick(at.x, at.y + 35);
  await expect(editing()).toHaveCount(1);
  const url = page.url();
  await page.mouse.click(at.x, at.y);
  await page.waitForTimeout(400);
  await expect(editing()).toHaveCount(1);
  expect(page.url()).toBe(url);
  await page.keyboard.press('Escape');
  await expect(editing()).toHaveCount(0);
  await page.click('[data-action="draw-polygon"]');
  await expect(page.locator('[data-zone-draft-overlay]')).toBeVisible();
  const before = page.url();
  const points = () => page.evaluate(async () => (await import('/src/tabs/right/zone-drawing.ts' as string)).getActiveDraft()?.markerCount ?? -1);
  const n = await points();
  await page.mouse.click(at.x, at.y);
  await expect.poll(points).toBe(n + 1);
  expect(page.url()).toBe(before);
  // A double press on the zone puts points; it never starts shaping that zone.
  await page.mouse.dblclick(at.x + 20, at.y + 35);
  await page.waitForTimeout(400);
  expect(await points()).toBeGreaterThan(n + 1);
  await expect(page.locator('[data-zone-edit-overlay], .atlas-zone-edit-toolbar')).toHaveCount(0);
  expect(await page.evaluate(async () => (await import('/src/tabs/right/zone-edit-mode.ts' as string)).isEditing())).toBe(false);
});

test('on a laptop, with zones and pins there, every map tool stands inside its bar', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 650 });
  await mill(page, true);
  for (const width of [1366, 1280, 1180, 1100]) {
    await page.setViewportSize({ width, height: 650 });
    await page.waitForTimeout(300);
    const [bar, put] = await Promise.all(['[data-map-tab-toolbar]', '[data-action="put-location"]'].map(s => page.locator(s).boundingBox()));
    expect(put!.x + put!.width, `at ${width}`).toBeLessThanOrEqual(bar!.x + bar!.width + 0.5);
    expect(put!.x, `at ${width}`).toBeLessThan(bar!.x + bar!.width / 2); // where it always stood: among the first
  }
});

test('while a Location is being placed, a press on a name places one there', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 650 });
  await mill(page, false);
  await page.locator('[data-action="put-location"]').click();
  await expect(page.locator('.atlas-map-placement-hint')).toBeVisible();
  const at = await middleOf(page);
  await page.mouse.move(at.x, at.y);
  await page.waitForTimeout(100);
  await expect(page.locator('.is-over-pin-name')).toHaveCount(0);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('[data-role="picker-search"], [data-modal="create-element"]').first()).toBeVisible();
  expect(page.url()).toContain('/map/');
});
