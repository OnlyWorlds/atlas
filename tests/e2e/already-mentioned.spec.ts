/**
 * Somebody written about before they have a page: their new page says where, and leads there. With a name of one word only
 * the name counts, and nobody's text is touched.
 */
import { test, expect, type Page } from './engine';
import { world } from './wood-world';

const make = (page: Page, type: string, fields: Record<string, unknown>) => page.evaluate(async ({ type, fields }) => {
  const api = (window as any).__atlasTestApi, store = api.getActiveStore();
  const el = await store.createElement(type, fields);
  api.patchData(await store.listElements());
  return el.id as string;
}, { type, fields });
const open = (page: Page, w: string, id: string) => page.evaluate(to => { window.location.hash = to; }, `#/w/${w}/element/${id}`);
const block = (page: Page) => page.locator('[data-role="written-of"]');

for (const face of [
  { name: 'a phone', width: 390, height: 780, touch: true, tag: '' },
  { name: 'a desk', width: 1280, height: 860, touch: false, tag: ' @firefox' },
]) test.describe(face.name, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });

  test(`the page of Bram begins with who has written of him, and a press goes there${face.tag}`, async ({ page }, info) => {
    const { w } = await world(page);
    const text = 'She runs the ferry. Will not carry Bram Tolley.';
    const marit = await make(page, 'character', { name: 'Marit Oske', description: text });
    for (const [name, words] of [['The inn', 'Bram Tolley sleeps here.'], ['The quay', 'They found Bram Tolley <b>here</b>.'], ['The mill', 'Bram Tolley was born here.']]) await make(page, 'location', { name, description: words });
    const bram = await make(page, 'character', { name: 'Bram Tolley' });
    await open(page, w, bram);
    await expect(block(page).getByRole('heading')).toHaveText('Already mentioned');
    await expect(block(page).getByRole('link')).toHaveText(['The mill: “Bram Tolley was born here.”', 'The quay: “They found Bram Tolley <b>here</b>.”', 'The inn: “Bram Tolley sleeps here.”']);
    await page.screenshot({ path: info.outputPath(`written-${face.width}.png`) });
    await block(page).getByRole('button', { name: 'and 1 more' }).click();
    await expect(block(page).getByRole('link')).toHaveCount(4);
    await expect(block(page).getByRole('link').last()).toBeFocused();
    // Typing on the page takes nothing away above the hand.
    await page.locator('.atlas-field[data-field="description"] textarea, [data-role="short-description"] textarea').first().fill('He came back.');
    await page.waitForTimeout(1900);
    await expect(block(page).getByRole('link')).toHaveCount(4);
    await block(page).getByRole('link', { name: 'Marit Oske' }).click();
    await expect.poll(() => page.url()).toContain(`/element/${marit}`);
    expect(await page.evaluate(async id => (await (window as any).__atlasTestApi.getActiveStore().getElement(id)).description, marit)).toBe(text);
    await expect(block(page)).toHaveCount(0);

    const rose = await make(page, 'character', { name: 'Rose' });
    await make(page, 'character', { name: 'Odo', description: 'Grows a rose by the door.' });
    await open(page, w, rose);
    await expect(page.locator('[data-role="element-name"]')).toContainText('Rose');
    await expect(block(page)).toHaveCount(0);
  });
});
