/**
 * A Map's picture swapped for another stays in the world's files: its page names it and deletes it on a press, and so
 * does Settings, where the picture of a Map that is gone is found too. The one in use is never offered.
 */
import { test, expect, type Page } from './engine';
import { world } from './wood-world';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const pick = (page: Page, name: string) => page.locator('.atlas-map-localimage input[type="file"]').setInputFiles({ name, mimeType: 'image/png', buffer: PNG });
const names = (page: Page) => page.evaluate(async () => (await (window as any).__atlasTestApi.getActiveStore().listUnusedMedia()).map((i: any) => i.filename));

for (const face of [
  { name: 'a phone', width: 390, height: 780, touch: true, tag: '' },
  { name: 'a desk', width: 1280, height: 800, touch: false, tag: ' @firefox' },
]) test.describe(face.name, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });

  test(`a picture that was swapped is named where it was, and goes on a press${face.tag}`, async ({ page }, info) => {
    const { w, map } = await world(page);
    const to = (hash: string) => page.evaluate(h => { location.hash = h; }, hash);
    await to(`#/w/${w}/element/${map}`);
    const row = page.locator('.atlas-map-localimage');
    const left = page.locator('[data-role="map-unused-pictures"]');
    page.on('dialog', d => void d.accept());
    await expect(row).toBeVisible();
    await pick(page, 'harbour.png');
    await expect(row).toContainText('harbour.png');
    await expect(left).toHaveCount(0);
    await pick(page, 'harbour without the sign.png');
    await expect(row.locator('.atlas-map-localimage-chip')).toContainText('harbour without the sign.png');
    await expect(left).toHaveText('harbour.png is no longer used, but it is still kept with this world.Delete it');
    await left.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`map-${face.width}.png`) });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await left.getByRole('button', { name: 'Delete harbour.png' }).click();
    await expect(left).toHaveCount(0);
    expect(await names(page)).toEqual([]);

    await row.getByRole('button', { name: 'Clear' }).click();
    await expect(left).toContainText('harbour without the sign.png is no longer used');

    // The Map goes, its picture stays: Settings is where it is found then.
    await page.evaluate(async id => {
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      await store.deleteMap(id);
      api.patchData(await store.listElements());
    }, map);
    await to('#/settings/world');
    const box = page.locator('[data-role="unused-pictures"]');
    await expect(box).toBeVisible();
    await expect(box).toContainText('One picture is no longer used, but it is still kept with this world:');
    await box.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`settings-${face.width}.png`) });
    await box.getByRole('button', { name: 'Delete harbour without the sign.png' }).click();
    await expect(box).toBeHidden();
    expect(await names(page)).toEqual([]);
  });
});
