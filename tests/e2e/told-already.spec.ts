/**
 * What somebody has told already is taken along (1.173.0): an Event put first in its world brings the one Character and
 * the one Location it names, and with two of each the cards offer them by name. Under a finger
 * at 390, at a desk, and in Firefox.
 */
import { test, expect, type Locator, type Page } from './engine';
import { world } from './wood-world';

/** Elements put in the folder, and their ids, in order. */
const made = (page: Page, list: ReadonlyArray<readonly [string, Record<string, unknown>]>) => page.evaluate(async all => {
  const api = (window as any).__atlasTestApi, store = api.getActiveStore();
  const ids: string[] = [];
  for (const [type, fields] of all) ids.push((await store.createElement(type, fields)).id);
  api.patchData(await store.listElements());
  return ids;
}, list as any) as Promise<string[]>;
const go = (page: Page, hash: string) => page.evaluate(h => { window.location.hash = h; }, hash);
const onDisk = (page: Page, type: string) => page.evaluate(async t => (await (window as any).__atlasTestApi.getActiveStore().listElements()).filter((e: any) => e.type === t), type) as Promise<Array<Record<string, unknown>>>;
const mark = (page: Page) => page.evaluate(async () => (await (window as any).__atlasTestApi.getActiveStore().readWorldMeta()).x_strand ?? null);
const look = async (page: Page, name: string): Promise<void> => { if (process.env.LOOK) await page.screenshot({ path: `${process.env.LOOK}/${name}.png` }); };
const noSideways = async (page: Page): Promise<void> => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

const NIGHT = 'Gerda heard it first. By the time Bas had his boots on, the whole wood was singing.';

for (const face of [
  { name: 'a phone', width: 390, height: 780, touch: true, tag: '' },
  { name: 'a desk', width: 1280, height: 800, touch: false, tag: '' },
  { name: 'a desk, the other engines', width: 1280, height: 800, touch: false, tag: ' @firefox' },
]) test.describe(face.name, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });
  const press = (l: Locator): Promise<void> => (face.touch ? l.tap() : l.click());

  test(`an Event with one Character and one Location, put first, asks nothing${face.tag}`, async ({ page }) => {
    const { w } = await world(page);
    const [gerda, wood] = await made(page, [['character', { name: 'Gerda' }], ['location', { name: 'Wet Wood' }]]);
    const [night] = await made(page, [['event', { name: 'The night of the singing', description: NIGHT, characters: [gerda], locations: [wood] }]]);
    await go(page, `#/w/${w}/element/${night}`);
    const first = page.locator('[data-action="strand-make"]');
    await expect(first).toHaveText('Put this first');
    await expect(page.locator('[data-role="strand-offer"] .atlas-page-offer-under')).toHaveText('On Home.');
    if (face.touch) expect((await first.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await first.scrollIntoViewIfNeeded();
    await noSideways(page);
    await look(page, `event-${face.width}`);
    await press(first);
    const now = page.locator('[data-role="strand-offer"]');
    await expect(now).toContainText('This stands first in your world');
    await expect(now.locator('[data-action="strand-clear"]')).toHaveText('Take it from there');
    expect(await mark(page)).toEqual({ event: night, character: gerda, location: wood });
    await press(now.locator('[data-action="strand-open"]'));
    await expect(page.locator('[data-box="event"]')).toContainText('The night of the singing');
    await expect(page.locator('[data-box="character"]')).toContainText('Gerda');
    await expect(page.locator('[data-box="location"]')).toContainText('Wet Wood');
    await expect(page.locator('[data-role="strand-card"]')).toHaveCount(0);
  });

  test(`with two of each, the cards offer them by name, and a press puts one there${face.tag}`, async ({ page }) => {
    const { w } = await world(page);
    const [gerda, bas, wood, mill] = await made(page, [['character', { name: 'Gerda' }], ['character', { name: 'Bas' }], ['location', { name: 'Wet Wood' }], ['location', { name: 'The mill' }]]);
    const [night] = await made(page, [['event', { name: 'The night of the singing', description: NIGHT, characters: [gerda, bas], locations: [wood, mill] }]]);
    await go(page, `#/w/${w}/element/${night}`);
    await press(page.locator('[data-action="strand-make"]'));
    await press(page.locator('[data-role="strand-offer"] [data-action="strand-open"]'));
    const card = page.locator('[data-role="strand-card"]');
    const named = card.locator('[data-role="strand-named"] button');
    await expect(named).toHaveText(['Gerda', 'Bas']);
    await expect(card.locator('.atlas-home-strand-new')).toHaveText('Somebody new');
    expect(await mark(page)).toEqual({ event: night, character: null, location: null });
    await named.first().scrollIntoViewIfNeeded();
    await expect(named.first()).toBeInViewport({ ratio: 1 });
    if (face.touch) expect((await named.first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await noSideways(page);
    // What the press before said lies over the foot of a phone, until it is closed.
    const toast = page.locator('.ow-toast', { hasText: 'This stands first in your world now' });
    if (await toast.count()) await press(toast.getByRole('button', { name: /close|dismiss/i }));
    await expect(toast).toHaveCount(0);
    await look(page, `card-${face.width}`);
    await press(named.nth(1));
    await expect(named).toHaveText(['Wet Wood', 'The mill']);
    await expect(card.locator('.atlas-home-strand-new')).toHaveText('Somewhere else');
    await press(named.first());
    await expect(card).toHaveCount(0);
    expect(await mark(page)).toEqual({ event: night, character: bas, location: wood });
    expect(await onDisk(page, 'character')).toHaveLength(2);
  });
});
