/** The page of an area somebody drew: its name, a box for what it is, its color, and the fields nobody asked for behind one press. */
import { test, expect } from './engine';
import { round, world } from './wood-world';

for (const face of [{ width: 390, height: 780, touch: true, tag: '' }, { width: 1280, height: 860, touch: false, tag: ' @firefox' }]) test.describe(`${face.width} wide`, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });
  test(`it begins with a box for what it is, and its color can be taken off${face.tag}`, async ({ page }, info) => {
    const ids = await world(page, [{ name: 'Crow Wood', at: round(900, 1250, 330), color: '#3b5740', subtype: '' }]);
    const zone = ids.zones['Crow Wood'];
    await page.evaluate(async z => {
      const api = (window as any).__atlasTestApi, store = api.getActiveStore();
      await store.updateZone(z, { supertype: 'polygon' });
      api.patchData(await store.listElements());
    }, zone);
    await page.evaluate(to => { window.location.hash = to; }, `#/w/${ids.w}/element/${zone}`);
    await expect(page.locator('[data-role="element-name"]')).toContainText('Crow Wood');
    await expect(page.locator('.atlas-field').first()).toHaveAttribute('data-field', 'description');
    await expect(page.locator('.atlas-field[data-field="supertype"]')).toHaveCount(0);
    await expect(page.locator('.atlas-field[data-field="shape"]')).toHaveCount(0);
    await expect(page.getByPlaceholder('What is it?')).toBeVisible();
    await expect(page.getByText(/empty fields/)).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`area-${face.width}.png`) });
    await page.getByRole('button', { name: 'Take it off' }).click();
    await expect.poll(() => page.evaluate(async z => (await (window as any).__atlasTestApi.getActiveStore().getElement(z)).atlas_color ?? null, zone)).toBe(null);
    await page.getByRole('button', { name: 'Show all fields' }).click();
    await expect(page.locator('.atlas-field[data-field="supertype"]')).toContainText('polygon');
  });
});
