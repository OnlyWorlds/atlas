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
      // One row of tools, at a phone's width too.
      const tops = await page.locator('[data-map-tab-toolbar] > button:visible').evaluateAll(bs => bs.map(b => { const r = b.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); }));
      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(4);
      await frame('1-empty');

      await put(page).click();
      const dialog = page.locator('[data-modal="create-element"]');
      await dialog.locator('input[name="element-name"]').fill('Skerrow mill');
      await dialog.locator('[data-action="create"]').click();
      await expect(page.locator('.atlas-map-placement-hint-text')).toHaveText('Click the map to place Skerrow mill');
      await frame('2-place');
      const canvas = (await page.locator('.atlas-map-canvas-container').boundingBox())!;
      await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
      await expect.poll(async () => (await made(page)).filter((e: any) => e.type === 'pin').length).toBe(1);
      const [mill, pin] = [(await made(page)).find((e: any) => e.type === 'location'), (await made(page)).find((e: any) => e.type === 'pin')];
      expect([mill.name, pin.element_id]).toEqual(['Skerrow mill', mill.id]);

      await expect(put(page)).toBeHidden();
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
      expect((await made(page)).filter((e: any) => e.type === 'pin')).toHaveLength(1); // the press on the line put nothing on the map under it
    });
  }
}

test('with Locations in the world the search offers them, and a new one', async ({ page }) => {
  await emptyMap(page, [{ type: 'location', name: 'Skerrow mill' }, { type: 'character', name: 'Josiah Tarn' }]);
  await put(page).click();
  const picker = page.locator('[data-modal="pick-element"]');
  await expect(picker.locator('.atlas-modal-title')).toHaveText('Which Location goes on Skerrow valley?');
  await expect(picker.locator('.atlas-picker-row')).toHaveCount(1);
  await expect(picker.locator('[data-action="picker-create"]')).toHaveText('New Location');
  await picker.locator('.atlas-picker-row').click();
  await expect(page.locator('.atlas-map-placement-hint-text')).toHaveText('Click the map to place Skerrow mill');
});
