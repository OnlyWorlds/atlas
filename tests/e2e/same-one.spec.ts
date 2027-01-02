/**
 * Somebody writes on Home of what the world has already: The West Light stands there, and then "Keeps the West Light"
 * under a new Character. Home asks once whether it is that one. A yes ties the two with the words unchanged, and the
 * picture draws it; a no is not asked again.
 */
import { test, expect, type Page } from './engine';
import { world } from './wood-world';

const home = (page: Page) => page.locator('.atlas-world-home');
const asks = (page: Page) => page.locator('[data-role="same-one"]');
const textOf = (page: Page, name: string) => page.evaluate(async n => (await (window as any).__atlasTestApi.getActiveStore().listElements()).find((e: any) => e.name === n)?.description, name);
const idOf = (page: Page, name: string): Promise<string> => page.evaluate(async n => (await (window as any).__atlasTestApi.getActiveStore().listElements()).find((e: any) => e.name === n)?.id, name);

/** A world whose strand begins with The West Light, on its Home; then Aagje made on the card there, with this text. */
async function keeper(page: Page, text: string, tap: boolean): Promise<void> {
  const { w } = await world(page);
  await page.evaluate(async w => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    const light = await store.createElement('location', { name: 'The West Light' });
    const x_strand = { character: null, location: light.id };
    await store.writeWorldMeta({ x_strand });
    (await import('/src/core/state.ts' as string)).patchActiveMeta(w, { x_strand });
    api.patchData(await store.listElements());
    window.location.hash = `#/w/${w}/settings`;
  }, w);
  await expect(home(page)).toHaveCount(0);
  await page.evaluate(h => { window.location.hash = h; }, `#/w/${w}`);
  const card = page.locator('[data-role="strand-card"][data-card-slot="character"]');
  await card.locator('[data-field="name"]').fill('Aagje Dorn');
  // Where she is now is a tick of its own: without it nothing ties the two but her words.
  for (const box of await card.locator('input[data-tie]:checked').all()) await box.uncheck();
  await card.locator('[data-field="text"]').fill(text);
  const make = card.locator('[data-act="make"]');
  await (tap ? make.tap() : make.click());
  await expect(page.locator('[data-slot="character"] .atlas-home-strand-name')).toHaveText('Aagje Dorn');
}

for (const face of [
  { name: 'a phone', width: 390, height: 780, touch: true, tag: '' },
  { name: 'a desk', width: 1280, height: 860, touch: false, tag: ' @firefox' },
]) test.describe(face.name, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });
  const text = 'Keeps the West Light, and put it out one winter.';

  test(`a yes ties them where the name stands, Undo takes it back, and the picture draws it${face.tag}`, async ({ page }, info) => {
    await keeper(page, text, face.touch);
    const press = (name: string) => { const b = asks(page).getByRole('button', { name, exact: true }); return face.touch ? b.tap() : b.click(); };
    await expect(asks(page)).toHaveCount(1);
    await expect(asks(page).locator('p')).toHaveText('Is “the West Light” the one you already have?');
    await expect(asks(page), 'in sight, and no press of it has the focus').toBeFocused();
    await expect(asks(page)).toBeInViewport({ ratio: 1 });
    await expect(page.locator('[data-slot="character"] .atlas-home-strand-name')).toBeInViewport({ ratio: 1 });
    if (face.touch) for (const b of await asks(page).getByRole('button').all()) { const r = (await b.boundingBox())!; expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(44); }
    await page.screenshot({ path: info.outputPath(`asks-${face.width}.png`) });
    const light = await idOf(page, 'The West Light');
    await press('Yes');
    await expect(asks(page).locator('p')).toHaveText('Tied together.');
    expect(await textOf(page, 'Aagje Dorn')).toBe(text.replace('the West Light', `[the West Light](ow://location/${light})`));
    await expect(page.locator('[data-slot="character"] .atlas-home-strand-box-text')).toHaveText(text);
    await expect(asks(page).getByRole('button', { name: 'Undo' })).toBeFocused();
    await page.screenshot({ path: info.outputPath(`tied-${face.width}.png`) });
    await press('Undo');
    await expect(asks(page).getByRole('button', { name: 'Yes' })).toBeFocused();
    expect(await textOf(page, 'Aagje Dorn')).toBe(text);
    await press('Yes');
    await expect(asks(page).locator('p')).toHaveText('Tied together.');
    await page.locator('[data-tab="picture"]').click();
    const ends = [await idOf(page, 'Aagje Dorn'), light];
    await expect.poll(() => page.locator('.atlas-world-home path[data-ends]').evaluateAll((all, ends) => all.filter(p => ends.every(id => p.getAttribute('data-ends')!.split(' ').includes(id))).length, ends)).toBeGreaterThan(0);
  });

  test('a no is kept: nothing moves under the hand, and it is not asked again', async ({ page }) => {
    await keeper(page, text, face.touch);
    await expect(asks(page)).toHaveCount(1);
    const under = page.locator('[data-slot="character"] [data-role="strand-people"]');
    const no = asks(page).getByRole('button', { name: 'No', exact: true });
    await no.scrollIntoViewIfNeeded();
    const before = (await under.boundingBox())!.y;
    await (face.touch ? no.tap() : no.click());
    await expect(asks(page)).toHaveCount(0);
    expect(Math.abs((await under.boundingBox())!.y - before)).toBeLessThanOrEqual(1);
    await expect(page.locator('[data-slot="character"] .atlas-home-strand-name')).toBeFocused();
    expect(await textOf(page, 'Aagje Dorn')).toBe(text);
    const at = page.url();
    await page.evaluate(() => { window.location.hash = window.location.hash.replace(/$/, '/settings'); });
    await expect(home(page)).toHaveCount(0);
    await page.evaluate(h => { window.location.hash = h; }, new URL(at).hash);
    await expect(under).toBeVisible();
    await expect(asks(page)).toHaveCount(0);
  });
});

test('the focus stays on the question through a redraw, and goes to no question of somebody else', async ({ page }) => {
  await keeper(page, 'Keeps the West Light.', false);
  await expect(asks(page)).toBeFocused();
  // A sync round stamps the file, and Home is drawn again.
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    const a = (await store.listElements()).find((e: any) => e.name === 'Aagje Dorn');
    await store.updateElement(a.id, { server_updated_at: '2027-01-02T07:00:00Z' });
    api.patchData(await store.listElements());
  });
  await page.waitForTimeout(400);
  await expect(asks(page)).toBeFocused();
});

test('somebody added later is asked about in their own line, and one at a time', async ({ page }) => {
  await keeper(page, 'Nobody visits her.', false);
  await expect(asks(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Add another Character' }).click();
  const card = page.locator('[data-role="strand-card"][data-mode="second"]');
  await card.locator('[data-field="name"]').fill('Wim');
  await card.locator('[data-field="text"]').fill('Rows to the West Light on Sundays.');
  await card.locator('[data-act="second-make"]').click();
  const line = page.locator('[data-role="strand-people"] li', { hasText: 'Wim' });
  await expect(line.locator('[data-role="same-one"] p')).toHaveText('Is “the West Light” the one you already have?');
  await expect(asks(page)).toHaveCount(1);
  await line.getByRole('button', { name: 'Yes' }).click();
  await expect(line.locator('[data-role="same-one"] p')).toHaveText('Tied together.');
  expect(await textOf(page, 'Wim')).toContain('](ow://location/');
});
