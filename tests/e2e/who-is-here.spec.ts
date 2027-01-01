/**
 * "Who is here?" on a Location's page (1.170.0): from its Pin on the map to its page, a name and Enter, a second
 * name, and back on the map both stand at the Pin; on disk two Characters with a name and a `location`, and nothing
 * else written. On a phone under a finger, at a desk, and in the other engines.
 */
import { test, expect, type Page } from './engine';
import { canvas, openMap, round, settled, world } from './wood-world';

interface Ids { w: string; map: string; netterby: string; salt: string }

/** An island with Netterby and Saltmouth on it, a Pin each, and somebody at Saltmouth when `marit`. */
async function island(page: Page, marit = false): Promise<Ids> {
  const { w, map } = await world(page, [{ name: 'Mere Island', at: round(1000, 1000, 700) }], true);
  const made = await page.evaluate(async ({ map, marit }) => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    const ids: string[] = [];
    for (const [name, x, y] of [['Netterby', 800, 900], ['Saltmouth', 1300, 1200]] as const) {
      const l = await store.createElement('location', { name });
      await store.createPin({ map_id: map, element_id: l.id, element_type: 'location', x, y });
      ids.push(l.id);
    }
    if (marit) await store.createElement('character', { name: 'Marit Vey', location: ids[1] });
    api.patchData(await store.listElements());
    return ids;
  }, { map, marit });
  return { w, map, netterby: made[0], salt: made[1] };
}
const who = (page: Page) => page.locator('[data-role="who-here"]');
const line = (page: Page) => page.getByRole('textbox', { name: 'Who is here?' });
const row = (page: Page) => who(page).locator('.atlas-who-row .atlas-link-chip-name');
const said = (page: Page) => who(page).locator(':scope > [role="status"]');
const openPage = (page: Page, w: string, id: string) => page.evaluate(h => { window.location.hash = h; }, `#/w/${w}/element/${id}`);
/** Every element in the folder, without its stamps and ids of its own. */
const disk = (page: Page) => page.evaluate(async () => (await (window as any).__atlasTestApi.getActiveStore().listElements()).map((e: any) => {
  const { id: _i, local_updated_at: _l, created_at: _c, updated_at: _u, ...rest } = e;
  return rest;
}) as Array<Record<string, unknown>>);
/** The fields of the Characters that hold something. */
const people = async (page: Page) => (await disk(page)).filter(e => e.type === 'character')
  .map(e => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && v.length === 0))))
  .sort((a, b) => String(a.name).localeCompare(String(b.name)));
const rest = async (page: Page) => JSON.stringify((await disk(page)).filter(e => e.type !== 'character'));

const FACES = [
  { name: 'a phone', width: 390, height: 780, touch: true, tag: '' },
  { name: 'a desk', width: 1440, height: 900, touch: false, tag: '' },
  { name: 'a desk, the other engines', width: 1440, height: 900, touch: false, tag: ' @firefox' },
] as const;

for (const face of FACES) test.describe(face.name, () => {
  test.use({ viewport: { width: face.width, height: face.height }, hasTouch: face.touch });

  test(`from the Pin to the page, two names, and both stand at the Pin${face.tag}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    const ids = await island(page);
    await openMap(page, ids);
    const before = await rest(page);
    const pin = canvas(page).locator('img.leaflet-marker-icon[alt*="Netterby"]');
    if (face.touch) await pin.tap(); else await pin.click();
    await expect(page).toHaveURL(new RegExp(`/element/${ids.netterby}`));
    await expect(line(page)).toBeInViewport({ ratio: 1 });
    await expect(line(page)).not.toBeFocused();
    await expect(line(page)).toHaveAttribute('placeholder', 'A name');
    // First under the name, over everything that can be written of the Location.
    const top = async (sel: string) => (await page.locator(sel).first().boundingBox())!.y;
    expect(await top('[data-role="who-here"]')).toBeLessThan(await top('.atlas-short-text'));
    if (face.touch) {
      expect((await line(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(line(page)).toHaveCSS('font-size', '16px');
      expect((await who(page).getByRole('button', { name: 'Add' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await line(page).tap();
    } else await line(page).click();

    await page.keyboard.type('Marit Vey');
    await page.keyboard.press('Enter');
    await expect(row(page)).toHaveText(['Marit Vey']);
    await expect(said(page)).toHaveText('Marit Vey is here. Saved in this browser.');
    await expect(line(page)).toBeFocused();
    await expect(line(page)).toHaveValue('');
    await expect(who(page).locator('.atlas-tie')).toHaveCount(0); // nothing is asked of the first
    await page.keyboard.type('Joren Hask');
    // Add does what Enter does, and the caret stays in the line.
    const add = who(page).getByRole('button', { name: 'Add' });
    if (face.touch) await add.tap(); else await add.click();
    await expect(row(page)).toHaveText(['Joren Hask', 'Marit Vey']);
    await expect(line(page)).toBeFocused();
    await expect(who(page).locator('.atlas-tie-line')).toHaveText("Joren Hask is Marit Vey's");
    await page.screenshot({ path: info.outputPath(`who-${face.width}.png`) });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(wide).toBeLessThanOrEqual(0);

    expect(await people(page)).toEqual([
      expect.objectContaining({ type: 'character', name: 'Joren Hask', location: ids.netterby }),
      expect.objectContaining({ type: 'character', name: 'Marit Vey', location: ids.netterby }),
    ]);
    for (const p of await people(page)) expect(Object.keys(p).sort()).toEqual(['location', 'name', 'type']);
    expect(await rest(page)).toBe(before);

    // Back on the map both stand at Netterby's Pin.
    await openMap(page, ids);
    await settled(page);
    await expect(page.locator('.atlas-standing-name:visible')).toHaveText(['Joren Hask', 'Marit Vey']);
    await expect(page.locator('.atlas-standing[data-standing]').first()).toHaveAttribute('title', /is in Netterby$/);
  });

  test(`who is who to whom, and somebody from elsewhere${face.tag}`, async ({ page }) => {
    test.setTimeout(90_000);
    const ids = await island(page, true);
    await openPage(page, ids.w, ids.netterby);
    await line(page).click();
    await page.keyboard.type('mari');
    const offer = who(page).locator('.atlas-who-offer');
    await expect(offer).toHaveCount(1);
    const move = offer.getByRole('button', { name: 'Move Marit Vey here from Saltmouth' });
    if (face.touch) { expect((await move.boundingBox())!.height).toBeGreaterThanOrEqual(44); await move.tap(); } else await move.click();
    await expect(row(page)).toHaveText(['Marit Vey']);
    await expect(line(page)).toBeFocused();
    await expect(line(page)).toHaveValue('');
    expect((await people(page)).map(p => [p.name, p.location])).toEqual([['Marit Vey', ids.netterby]]);

    await page.keyboard.type('Joren Hask');
    await page.keyboard.press('Enter');
    const word = who(page).locator('.atlas-tie-word');
    await expect(word).toBeVisible();
    if (face.touch) await word.tap(); else await word.click();
    await page.keyboard.type('nephew');
    await page.keyboard.press('Enter');
    await expect(who(page).locator('.atlas-tie-said')).toHaveText("Joren Hask is Marit Vey's nephew");
    await expect(word).toBeHidden();
    // The caret is in the question that comes, and Enter there, with nothing to say, goes on to the next name.
    await expect(page.getByRole('textbox', { name: 'What does Joren Hask want?' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(line(page)).toBeFocused();
    // The next name typed, and the page has nothing more to ask about the last one.
    await page.keyboard.type('M');
    await expect(who(page).locator('.atlas-tie')).toHaveCount(0);
    expect((await disk(page)).filter(e => e.type === 'relation').map(e => e.name)).toEqual(['Joren Hask, nephew of Marit Vey']);
  });
});

test('in a larger world too, with no map open while the name is typed, they stand at the Pin when it is', async ({ page }) => {
  const ids = await island(page, true);
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    for (let i = 0; i < 15; i++) await store.createElement('object', { name: `Thing ${i}` });
    api.patchData(await store.listElements());
  });
  await openPage(page, ids.w, ids.netterby);
  await page.reload();
  await line(page).click();
  await page.keyboard.type('Joren Hask');
  await page.keyboard.press('Enter');
  await expect(row(page)).toHaveText(['Joren Hask']);
  await openMap(page, ids);
  await settled(page);
  // Marit Vey, whom nobody put anywhere today, stands nowhere: the map stays as quiet as it is.
  await expect(page.locator('.atlas-standing-name:visible')).toHaveText(['Joren Hask']);
});

for (const tag of ['', ' @firefox']) test(`half a name stays with its caret while the world changes under it, and through a reload of the page's parts${tag}`, async ({ page }) => {
  const ids = await island(page);
  await openPage(page, ids.w, ids.netterby);
  await line(page).click();
  await page.keyboard.type('Mart Vey');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
  await page.evaluate(async at => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    await store.createElement('character', { name: 'Edo Brandt', location: at });
    api.patchData(await store.listElements());
  }, ids.netterby);
  await expect(row(page)).toHaveText(['Edo Brandt']);
  await page.keyboard.type('i');
  await expect(line(page)).toHaveValue('Marit Vey');
  // Another page, and back: it is still there, and nobody was made of it.
  await openPage(page, ids.w, ids.salt);
  await expect(line(page)).toHaveValue('');
  await openPage(page, ids.w, ids.netterby);
  await expect(line(page)).toHaveValue('Marit Vey');
  expect((await people(page)).map(p => p.name)).toEqual(['Edo Brandt']);
});

test('a tick for somebody here adds them to the row over it, and the tick stays under the hand', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 560 });
  const ids = await island(page);
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    await store.createElement('character', { name: 'Edo Brandt' });
    api.patchData(await store.listElements());
  });
  await openPage(page, ids.w, ids.netterby);
  const tick = page.locator('[data-role="belong"] [data-tie="here"]');
  await tick.scrollIntoViewIfNeeded();
  const at = (await tick.boundingBox())!.y;
  await tick.check();
  await expect(row(page)).toHaveText(['Edo Brandt']);
  await expect.poll(async () => Math.abs((await tick.boundingBox())!.y - at)).toBeLessThanOrEqual(1);
  await expect(tick).toBeChecked();
});
