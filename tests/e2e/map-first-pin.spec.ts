/**
 * A map with nothing on it offers what its owner came for, in the place where the pins' switch comes to stand:
 * a Location, made on the way, put where she presses. Only then is there a switch, and hidden pins say so.
 */
import { test, expect, type Page } from './engine';

const shot = async (page: Page, name: string): Promise<void> => {
  if (process.env.TAKE_FRAMES) await page.screenshot({ path: `${process.env.TAKE_FRAMES}/${name}.png` });
};

async function emptyMap(page: Page, others: Array<Record<string, unknown> & { type: string }> = []): Promise<string> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    api.setNextDirectory(await root.getDirectoryHandle('first-pin-root', { create: true }));
    await api.setupHomeFolder();
  });
  await page.click('[data-action="create-local"]');
  await page.fill('input[name="world-name"]', 'Skerrow');
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
  return page.evaluate(async (rows) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    const map = await store.createElement('map', { name: 'Skerrow valley' });
    for (const { type, ...data } of rows) await store.createElement(type, data);
    api.patchData(await store.listElements());
    window.location.hash = `#/w/${api.getState().active.worldId}/map/${map.id}`;
    return map.id;
  }, others);
}
const put = (page: Page) => page.locator('[data-action="put-location"]');
const pins = (page: Page) => page.locator('[data-action="toggle-pins-visibility"]');
const zones = (page: Page) => page.locator('[data-action="toggle-zones-visibility"]');
const made = (page: Page) => page.evaluate(() => (window as any).__atlasTestApi.getState().data.elements
  .filter((e: any) => e.type === 'pin' || e.type === 'location').map((e: any) => ({ type: e.type, name: e.name, element_id: e.element_id, id: e.id })));

for (const size of [{ name: 'desk', width: 1366, height: 650 }, { name: 'phone', width: 390, height: 664 }]) {
  for (const tag of ['', ' @firefox']) {
    test(`an empty map takes a Location made on the way; then pins can be hidden, ${size.name}${tag}`, async ({ page, browserName }) => {
      const frame = (n: string) => shot(page, `map-${n}-${size.name}-${browserName}`);
      await page.setViewportSize({ width: 1366, height: 650 });
      await emptyMap(page);
      await page.setViewportSize({ width: size.width, height: size.height });
      if (size.name === 'phone') await page.evaluate(async () => { (await import('/src/layout/narrow-layout.ts' as string)).openDrawer('right'); });
      await expect(put(page)).toBeVisible();
      await expect(pins(page)).toBeHidden(); // nothing to hide
      await expect(zones(page)).toBeHidden();
      // One row of tools, at a phone's width too, where the offer has the next to itself, with its words.
      if (size.name === 'phone') await expect(put(page)).toHaveText(/Put a Location here$/);
      const tops = await page.locator(`[data-map-tab-toolbar] > button:visible${size.name === 'phone' ? ':not([data-action="put-location"])' : ''}`).evaluateAll(bs => bs.map(b => { const r = b.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); }));
      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(4);
      await frame('1-empty');

      await put(page).click();
      await expect(put(page)).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.atlas-map-placement-hint-text')).toHaveText('Click where a Location stands');
      await frame('2-place');
      const canvas = (await page.locator('.atlas-map-canvas-container').boundingBox())!;
      const stands = async () => { const b = (await page.locator('.atlas-map-canvas-container').boundingBox())!; return Math.round(b.y); };
      const pressMap = (dy: number) => page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2 + dy);
      const pinned = async () => (await made(page)).filter((e: any) => e.type === 'pin').length;
      const name = page.locator('[data-modal="create-element"] input[name="element-name"]');
      // Two houses, one after the other: a press, a name, Enter.
      await pressMap(0);
      await expect(name).toBeFocused();
      await page.keyboard.type('Skerrow mill');
      await page.keyboard.press('Enter');
      await expect.poll(pinned).toBe(1);
      await expect(name).toHaveCount(0);
      await expect(pins(page)).toBeVisible();
      expect(await stands()).toBe(Math.round(canvas.y)); // the eye came, and the map did not move
      const search = page.locator('[data-role="picker-search"]');
      await pressMap(-60);
      await expect(search).toBeFocused();
      await page.keyboard.type('Skerrow mill'); // it stands there: no second one
      await page.keyboard.press('Enter');
      await expect(page.locator('.atlas-picker-empty')).toHaveText('"Skerrow mill" is on this map already.');
      await search.fill('');
      await page.keyboard.type('Beck Side');
      await page.keyboard.press('Enter');
      await expect.poll(pinned).toBe(2);
      const all = await made(page);
      for (const n of ['Skerrow mill', 'Beck Side']) {
        const house = all.find((e: any) => e.type === 'location' && e.name === n);
        expect(all.filter((e: any) => e.element_id === house.id)).toHaveLength(1);
      }
      // Escape closes the question and puts nothing down; the map still waits. Then it is done.
      await pressMap(60);
      await expect(search).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(search).toHaveCount(0);
      await expect(put(page)).toHaveAttribute('aria-pressed', 'true');
      await page.locator('.atlas-map-placement-hint-cancel').click();
      await expect(put(page)).toHaveAttribute('aria-pressed', 'false');
      expect(await pinned()).toBe(2);

      await expect(put(page)).toBeVisible(); // for the next one
      await expect(pins(page)).toHaveAttribute('aria-label', 'Hide pins');
      await expect(zones(page)).toBeHidden();
      const marker = page.locator('.atlas-map-canvas-container .leaflet-marker-icon', { hasNotText: 'nothing' }).first();
      await expect(marker).toBeVisible();
      await page.mouse.move(2, 2);
      await expect(page.locator('.ow-toast')).toHaveCount(0, { timeout: 20_000 });
      await frame('3-placed');

      await pins(page).click();
      await expect(marker).toHaveCount(0);
      const line = page.locator('.atlas-map-hidden-line');
      await expect(line).toContainText('Pins are hidden.');
      await expect(pins(page)).toHaveAttribute('aria-label', 'Show pins');
      const box = (await line.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);
      await frame('4-hidden');
      await line.locator('[data-action="show-hidden"]').click();
      await expect(marker).toBeVisible();
      await expect(line).toHaveCount(0);
      await expect(pins(page)).toBeFocused();
      expect((await made(page)).filter((e: any) => e.type === 'pin')).toHaveLength(2); // the press on the line put nothing on the map under it
    });
  }
}

test('with Locations in the world a press on the map searches them; Enter takes one, or makes the one typed', async ({ page }) => {
  await emptyMap(page, [{ type: 'location', name: 'Skerrow mill' }, { type: 'location', name: 'Skerrow' }, { type: 'location', name: 'Keld Head' }, { type: 'character', name: 'Josiah Tarn' }]);
  await put(page).click();
  const canvas = (await page.locator('.atlas-map-canvas-container').boundingBox())!;
  const pressMap = (dy: number) => page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2 + dy);
  const picker = page.locator('[data-modal="pick-element"]');
  const search = picker.locator('[data-role="picker-search"]');
  const pinnedNames = async () => { const all = await made(page); return all.filter((e: any) => e.type === 'pin').map((e: any) => all.find((x: any) => x.id === e.element_id)?.name).sort(); };
  await pressMap(0);
  await expect(picker.locator('.atlas-modal-title')).toHaveText('Which Location stands here?');
  await expect(picker.locator('.atlas-picker-row')).toHaveCount(3);
  await expect(search).toBeFocused();
  await page.keyboard.type('skerrow'); // two names hold it, one is it
  await page.keyboard.press('Enter');
  await expect.poll(pinnedNames).toEqual(['Skerrow']);
  await pressMap(-60);
  await expect(picker.locator('.atlas-picker-row')).toHaveCount(2); // one that stands on the map is not asked for again
  await page.keyboard.type('Beck Side');
  await page.keyboard.press('Enter');
  await expect.poll(pinnedNames).toEqual(['Beck Side', 'Skerrow']);
  expect((await made(page)).filter((e: any) => e.type === 'location')).toHaveLength(4);
  // Part of a name is neither: Enter waits.
  await pressMap(60);
  await page.keyboard.type('Keld');
  await page.keyboard.press('Enter');
  await expect(picker).toBeVisible();
  await picker.locator('.atlas-picker-row').click();
  await expect.poll(pinnedNames).toEqual(['Beck Side', 'Keld Head', 'Skerrow']);
  // Another tab, and it is over.
  await expect(put(page)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.atlas-tab[data-tab-kind="map-index"]').click();
  await expect(page.locator('body')).not.toHaveClass(/atlas-placing/);
  await expect(page.locator('.atlas-tab.active')).toHaveAttribute('data-tab-kind', 'map-index');
});

test('on a map\'s own address the other tabs open, and going to it again brings the map back', async ({ page }) => {
  const map = await emptyMap(page, [{ type: 'location', name: 'Skerrow mill' }]);
  const active = page.locator('.atlas-tab.active');
  await expect(active).toHaveAttribute('data-tab-map-id', map);
  for (const kind of ['map-index', 'context']) {
    await page.locator(`.atlas-tab[data-tab-kind="${kind}"]`).click();
    await expect(active).toHaveAttribute('data-tab-kind', kind);
  }
  // Something in the world changes: the tab that was chosen stays.
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi; const store = api.getActiveStore();
    await store.createElement('location', { name: 'Beck Side' }); api.patchData(await store.listElements());
  });
  await expect(page.locator('.atlas-row', { hasText: 'Beck Side' }).first()).toBeVisible();
  await expect(active).toHaveAttribute('data-tab-kind', 'context');
  await page.evaluate(async () => { (await import('/src/core/router.ts' as string)).navigate(window.location.hash); });
  await expect(active).toHaveAttribute('data-tab-map-id', map);
  await page.reload();
  await expect(active).toHaveAttribute('data-tab-map-id', map);
});

for (const size of [{ name: 'desk', width: 1366, height: 650 }, { name: 'phone', width: 390, height: 664 }]) {
  test(`a press beside the map puts nothing down, and offers to make it taller; the map then takes it, ${size.name}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    const map = await emptyMap(page, [{ type: 'location', name: 'Skerrow mill' }]);
    await page.setViewportSize({ width: size.width, height: size.height });
    if (size.name === 'phone') await page.evaluate(async () => { (await import('/src/layout/narrow-layout.ts' as string)).openDrawer('right'); });
    await put(page).click();
    const hint = page.locator('.atlas-map-placement-hint');
    const frame = () => page.evaluate(id => { const m = (window as any).__atlasTestApi.getState().data.elements.find((e: any) => e.id === id); return [m.width, m.height]; }, map);
    /** Where a point of the map stands on the screen, by the frame drawn. */
    const edge = () => page.evaluate(async id => {
      const { mapTabCache } = await import('/src/tabs/right/map-tab-cache.ts' as string);
      const entry = mapTabCache.get(id); const m = entry.manager.getMap();
      const { width, height } = (window as any).__atlasTestApi.getState().data.elements.find((e: any) => e.id === id);
      const c = entry.container.getBoundingClientRect(); const a = m.latLngToContainerPoint([height, 0]), b = m.latLngToContainerPoint([0, width]);
      return { x: c.x + a.x, y: c.y + a.y, width: b.x - a.x, height: b.y - a.y };
    }, map);
    const [w, h] = await frame();
    const first = await edge();
    await page.mouse.click(first.x + first.width / 2, first.y - Math.max(24, first.height * 0.06));
    await expect(hint.locator('[data-role="map-edge"]')).toHaveText('The map ends here.');
    await expect(page.locator('[data-role="picker-search"]')).toHaveCount(0);
    // The side pressed beside is lit from end to end, so "here" points at something.
    const litSide = page.locator('path.atlas-map-edge-lit');
    await expect.poll(async () => { const r = await litSide.boundingBox(); return r ? Math.round(r.width) >= Math.round(first.width) - 2 : false; }).toBe(true);
    if (size.name === 'phone') expect((await hint.getByRole('button', { name: 'Make it taller' }).boundingBox())!.height).toBeGreaterThanOrEqual(31.5);
    await page.waitForTimeout(400);
    await shot(page, `map-edge-${size.name}`);
    // On a phone the drawer may still be sliding in: where it comes to rest is what counts.
    await expect.poll(async () => { const box = (await hint.boundingBox())!; return box.x >= 0 && box.x + box.width <= size.width; }).toBe(true);
    await hint.getByRole('button', { name: 'Make it taller' }).click();
    await expect.poll(async () => (await frame())[1]).toBeGreaterThan(h);
    expect((await frame())[0]).toBe(w);
    // The map stands anew at its new size, and waits for the press.
    await expect(hint.locator('.atlas-map-placement-hint-text')).toHaveText('Click where a Location stands');
    await expect(hint.locator('[data-role="map-edge"]')).toHaveCount(0);
    await expect(litSide).toHaveCount(0);
    await page.waitForTimeout(400);
    const now = await edge();
    await page.mouse.click(now.x + now.width / 2, now.y + now.height * 0.05); // what was beside it before
    await page.locator('.atlas-picker-row').first().click();
    await expect.poll(async () => (await made(page)).filter((e: any) => e.type === 'pin').length).toBe(1);
    // Below or left of it nothing grows: the line says where it ends, and no more.
    await page.mouse.click(now.x + now.width / 2, now.y + now.height + Math.max(16, now.height * 0.04));
    await expect(hint.locator('[data-role="map-edge"]')).toBeVisible();
    await expect(hint.locator('[data-action="grow-map"]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('a map\'s Height changed on its page while it stands open: it is drawn anew with its pins, and nothing is thrown', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const map = await emptyMap(page, [{ type: 'location', name: 'Skerrow mill' }]);
  await page.evaluate(async id => {
    const api = (window as any).__atlasTestApi; const store = api.getActiveStore();
    const loc = api.getState().data.elements.find((e: any) => e.type === 'location');
    await store.createPin({ map_id: id, element_id: loc.id, element_type: 'location', x: 300, y: 300 });
    api.patchData(await store.listElements());
  }, map);
  const marker = page.locator('.atlas-map-canvas-container .leaflet-marker-icon');
  await expect(marker.first()).toBeVisible();
  for (const height of [2600, 1400, 3000]) {
    await page.evaluate(async ([id, h]) => {
      const api = (window as any).__atlasTestApi; const store = api.getActiveStore();
      await store.updateElement(id, { height: h });
      api.patchData(await store.listElements());
      api.patchData([...await store.listElements()]); // the save's second look, while the map is built anew
    }, [map, height] as const);
    await expect(marker.first()).toBeVisible();
  }
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
  await expect(page.locator('.ow-toast')).toHaveCount(0);
});
