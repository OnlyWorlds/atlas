/**
 * A short page says what somebody came for, and asks what they want (1.171.0): an Event's text over the press that
 * makes it the world's strand; from a Location's page two names, a word between them and what the second one wants,
 * each on disk; and the same line on a Character's own page, where the press that leaves it lands. On a phone under a
 * finger, at a desk, and in the other engines.
 */
import { test, expect, type Locator, type Page } from './engine';
import { round, world } from './wood-world';

/** Elements put in the folder, and their ids, in order. */
const made = (page: Page, list: ReadonlyArray<readonly [string, Record<string, unknown>]>) => page.evaluate(async all => {
  const api = (window as any).__atlasTestApi, store = api.getActiveStore();
  const ids: string[] = [];
  for (const [type, fields] of all) ids.push((await store.createElement(type, fields)).id);
  api.patchData(await store.listElements());
  return ids;
}, list as any);
const openPage = (page: Page, w: string, id: string) => page.evaluate(h => { window.location.hash = h; }, `#/w/${w}/element/${id}`);
const onDisk = (page: Page, type: string) => page.evaluate(async t => (await (window as any).__atlasTestApi.getActiveStore().listElements()).filter((e: any) => e.type === t), type) as Promise<Array<Record<string, unknown>>>;
const top = async (l: Locator): Promise<number> => (await l.boundingBox())!.y;
const want = (page: Page, name: string) => page.getByRole('textbox', { name: `What does ${name} want?`, exact: true });
const saved = (page: Page) => page.locator('[data-role="want-saved"]');
const look = async (page: Page, name: string): Promise<void> => { if (process.env.LOOK) await page.screenshot({ path: `${process.env.LOOK}/${name}.png` }); };

const FACES = [
  { name: 'a phone', width: 390, height: 780, touch: true, tag: '' },
  { name: 'a desk', width: 1440, height: 900, touch: false, tag: '' },
  { name: 'a desk, the other engines', width: 1440, height: 900, touch: false, tag: ' @firefox' },
] as const;

for (const face of FACES) test.describe(face.name, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });
  const press = (l: Locator): Promise<void> => (face.touch ? l.tap() : l.click());

  test(`an Event's text stands over the strand's press, and its code waits${face.tag}`, async ({ page }) => {
    const { w } = await world(page, [{ name: 'Mere Island', at: round(1000, 1000, 700) }], true);
    const [, , , event] = await made(page, [
      ['character', { name: 'Marit Vey' }], ['location', { name: 'Netterby' }], ['object', { name: 'The bell' }],
      ['event', { name: 'The night Joren left', description: 'The boat was gone by four, and nobody had heard the bell.' }],
    ]);
    await openPage(page, w, event);
    const text = page.locator('.atlas-field[data-field="description"]');
    const strand = page.locator('[data-action="strand-make"]');
    const all = page.locator('[data-action="show-all-fields"]');
    await expect(text).toContainText('The boat was gone by four');
    await expect(text).toBeInViewport({ ratio: 1 });
    const order = [await top(text), await top(page.locator('[data-role="belong"]')), await top(strand), await top(all)];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const foot = page.locator('.atlas-detail-meta');
    await expect(foot).toContainText('Updated locally');
    await expect(foot).not.toContainText(event);
    await look(page, `event-${face.width}`);
    await press(all);
    await expect(foot).toContainText(event);
    expect(await top(strand)).toBeLessThan(await top(page.locator('[data-action="hide-empty-fields"]')));
  });

  test(`a Location, two names, a word, and what the second one wants${face.tag}`, async ({ page }) => {
    test.setTimeout(90_000);
    const { w } = await world(page, [{ name: 'Mere Island', at: round(1000, 1000, 700) }], true);
    const [netterby] = await made(page, [['location', { name: 'Netterby' }]]);
    await openPage(page, w, netterby);
    const line = page.getByRole('textbox', { name: 'Who is here?' });
    await press(line);
    for (const name of ['Joren Hask', 'Marit Vey']) {
      await page.keyboard.type(name);
      await page.keyboard.press('Enter');
      await expect(page.locator('.atlas-who-row .atlas-link-chip-name').first()).toHaveText(name);
    }
    const box = want(page, 'Marit Vey');
    const word = page.locator('.atlas-who .atlas-tie-word');
    await expect(word).toBeVisible();
    await expect(box).toBeHidden();
    await press(word);
    await page.keyboard.type('nephew');
    await page.keyboard.press('Enter');
    await expect(box).toBeVisible();
    await expect(word).toBeHidden();
    await expect(box).toHaveAttribute('placeholder', 'One line is enough');
    await look(page, `location-asks-${face.width}`);
    if (face.touch) {
      expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(box).toHaveCSS('font-size', '16px');
    }
    // Typed straight away, the answer lands in the question; Enter goes on to the next name.
    await expect(box).toBeFocused();
    await expect(box).toBeInViewport({ ratio: 1 });
    await page.keyboard.type('To see the lamp lit again');
    await page.keyboard.press('Enter');
    await expect(line).toBeFocused();
    await expect(saved(page)).toHaveText('Saved in this browser');
    await expect(box).toHaveValue('To see the lamp lit again');
    await look(page, `location-${face.width}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

    // Typed on, and straight to the next name: that text is written, and the question goes.
    await press(box);
    await page.keyboard.press('End');
    await page.keyboard.type(', once');
    await press(line);
    await page.keyboard.type('O');
    await expect(box).toHaveCount(0);
    await expect.poll(async () => (await onDisk(page, 'character')).map(e => [e.name, e.location, e.motivations ?? null]).sort()).toEqual([
      ['Joren Hask', netterby, null], ['Marit Vey', netterby, 'To see the lamp lit again, once'],
    ]);
    expect((await onDisk(page, 'relation')).map(e => e.name)).toEqual(['Marit Vey, nephew of Joren Hask']);
  });

  test(`a Character's own page: the word, then what they want, and the press that leaves it lands${face.tag}`, async ({ page }) => {
    const { w } = await world(page, [{ name: 'Mere Island', at: round(1000, 1000, 700) }], true);
    const [, , marit] = await made(page, [['location', { name: 'Netterby' }], ['character', { name: 'Joren Hask' }], ['character', { name: 'Marit Vey' }]]);
    await openPage(page, w, marit);
    const box = want(page, 'Marit Vey');
    const word = page.locator('.atlas-tie-word');
    await expect(word).toBeVisible();
    await expect(box).toBeHidden();
    await press(word);
    await page.keyboard.type('nephew');
    await page.keyboard.press('Enter');
    await expect(box).toBeVisible();
    expect(await top(box)).toBeGreaterThan(await top(word));
    await box.scrollIntoViewIfNeeded();
    await look(page, `character-${face.width}`);
    await expect(box).toBeFocused();
    await page.keyboard.type('To see the lamp lit again');
    // Straight from the box to the name: the text is written while the press is down, and the press still lands.
    const title = page.locator('.atlas-middle [data-role="element-name"]');
    await title.scrollIntoViewIfNeeded();
    const b = (await title.boundingBox())!;
    await page.mouse.move(b.x + 8, b.y + b.height / 2);
    await page.mouse.down();
    await expect.poll(async () => (await onDisk(page, 'character')).find(e => e.id === marit)!.motivations).toBe('To see the lamp lit again');
    await page.waitForTimeout(150);
    await page.mouse.up();
    await expect(title.locator('input')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(box).toHaveValue('To see the lamp lit again');
    await expect(page.locator('.atlas-detail-section [data-field="motivations"]')).toHaveCount(0);
    // Opened again, it is a field like any other, and nothing asks.
    await page.reload();
    await expect(page.locator('.atlas-detail-section [data-field="motivations"]')).toContainText('To see the lamp lit again');
    await expect(box).toHaveCount(0);
  });
});
