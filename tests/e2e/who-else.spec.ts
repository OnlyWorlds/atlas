/**
 * Two people in one night, from Home (1.155.0): the card for a story or an Event asks who else was in it, the box says
 * it, and a scene written before the strand asked for one stands over the card's text by its name.
 */
import { test, expect, type Locator, type Page } from './engine';

const M = '0192a000-0000-7000-8000-0000005c0001';
const B = '0192a000-0000-7000-8000-0000005c0002';

/** A new browser world that holds these, its strand begun with Marit, on its Home. */
async function setup(page: Page, more: Array<Record<string, unknown>> = []): Promise<string> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => {
    const { CreateWorldModal } = await import('/src/ui/create-world-modal.ts' as string);
    const { toastManager } = await import('/src/ui/toast-manager.ts' as string);
    new CreateWorldModal(toastManager).open();
  });
  const dialog = page.locator('[data-modal="create-world"]');
  await expect(dialog).toBeVisible();
  const where = dialog.locator('input[name="where"][value="browser"]');
  if (await where.count()) await where.check();
  await page.fill('input[name="world-name"]', 'Grey Shoal');
  await dialog.locator('[data-action="pick"]').click();
  await page.waitForFunction(() => {
    const s = (window as any).__atlasTestApi.getState();
    return !!s.active?.worldId && !s.data.loading;
  });
  const wid = await page.evaluate(async ({ els, M }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    for (const { type, ...el } of els as any[]) await store.createElement(type, el);
    await store.writeWorldMeta({ x_strand: { character: M, location: null } });
    const { getState, patchActiveMeta } = await import('/src/core/state.ts' as string);
    patchActiveMeta(getState().active!.worldId, { x_strand: { character: M, location: null } } as never);
    api.patchData(await store.listElements());
    return getState().active!.worldId as string;
  }, { els: [{ type: 'character', id: M, name: 'Marit Oske', description: 'Mends nets on the quay.' }, { type: 'character', id: B, name: 'Bram Tolley' }, ...more], M });
  await go(page, `#/w/${wid}/settings`);
  await expect(page.locator('.atlas-world-home')).toHaveCount(0);
  await page.evaluate(async () => { ((await import('/src/middle/home-strand.ts' as string)) as any).resetStrandTabForTests(); });
  await go(page, `#/w/${wid}`);
  const tab = page.locator('[data-role="home-tabs"] [data-tab="strand"]');
  await tab.click();
  await expect(card(page)).toBeVisible();
  return wid;
}
const go = (page: Page, hash: string) => page.evaluate(h => { window.location.hash = h; }, hash);
const card = (page: Page) => page.locator('[data-role="strand-card"][data-card-slot="opener"]');
const name = (page: Page) => card(page).locator('[data-field="name"]');
const who = (page: Page, id: string) => card(page).locator(`[data-who="${id}"]`);
const line = (page: Page) => page.locator('[data-role="strand-box-who"]');
const have = (page: Page) => card(page).locator('[data-role="strand-have"]');

const LONG = 'The Night the Ferry Came Back Without Its Lanterns and Nobody on the Quay at Saltmere-on-the-Outermost-Shoal Would Say Why';

/** The world as its files hold it, once no write runs. */
const onDisk = async (page: Page): Promise<{ mark: any; all: any[] }> => {
  await expect.poll(() => page.evaluate(async () => ((await import('/src/middle/home-strand-model.ts' as string)) as any).memory.inFlight.size)).toBe(0);
  return page.evaluate(async () => {
    const store = (window as any).__atlasTestApi.getActiveStore();
    return { mark: (await store.readWorldMeta()).x_strand, all: await store.listElements() };
  });
};

for (const tag of ['', ' @firefox']) {
  test(`two people in one night, by the keyboard: ticked, kept through another room, written in one, said by the box${tag}`, async ({ page }) => {
    const wid = await setup(page, [{ type: 'character', name: 'Ilse Marrow' }]);
    await expect(card(page).locator('[data-role="strand-who"] legend')).toHaveText('Who else was in it?');
    await expect(card(page).locator('[data-role="strand-who"] .atlas-home-strand-way-words')).toHaveText(['Ilse Marrow', 'Bram Tolley']);
    await expect(card(page).locator('[data-who]:checked')).toHaveCount(0);
    await name(page).fill('The long night');
    await who(page, B).focus();
    await page.keyboard.press('Space');
    await expect(who(page, B)).toBeChecked();
    // A line of it, and then another room: the tick is still there.
    await card(page).locator('[data-field="text"]').fill('Nobody slept.');
    await expect(who(page, B)).toBeChecked();
    await go(page, `#/w/${wid}/settings`);
    await expect(page.locator('.atlas-world-home')).toHaveCount(0);
    await go(page, `#/w/${wid}`);
    await expect(who(page, B)).toBeChecked();
    await expect(name(page)).toHaveValue('The long night');
    await name(page).press('Enter');
    await expect(line(page)).toHaveText('With Bram Tolley');
    const { mark, all } = await onDisk(page);
    const night = all.find(e => e.name === 'The long night');
    expect(night).toMatchObject({ type: 'narrative', story: 'Nobody slept.', protagonist: M, characters: [B] });
    expect(mark).toEqual({ narrative: night.id, character: M, location: null });
    await line(page).getByRole('link', { name: 'Bram Tolley' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.atlas-middle [data-role="element-name"]')).toHaveText('Bram Tolley');
  });
}

for (const size of [{ n: 'desk', width: 1366, height: 650, touch: false }, { n: 'phone', width: 390, height: 844, touch: true }]) test.describe(size.n, () => {
  test.use({ viewport: { width: size.width, height: size.height }, hasTouch: size.touch, isMobile: size.touch });
  const press = (l: Locator) => (size.touch ? l.tap() : l.click());

  test(`a scene written first is found on Home by its name and tied to both, ${size.n}`, async ({ page }) => {
    await setup(page, [{ type: 'narrative', name: 'The ticket window' }]);
    const theirs = have(page).getByRole('button', { name: 'The ticket window' });
    await expect(theirs).toBeVisible();
    // It stays while a name is typed, nothing moves, and pressed then it keeps what was typed for Cancel.
    await press(name(page));
    const at = async () => (await name(page).boundingBox())!.y;
    const was = await at();
    await page.keyboard.type('The long night');
    await expect(theirs).toBeVisible();
    expect(await at()).toBe(was);
    await press(theirs);
    await press(card(page).locator('[data-act="unpick"]'));
    await expect(name(page)).toHaveValue('The long night');
    if (size.touch) {
      const low = await card(page).locator('.atlas-home-strand-act, .atlas-home-strand-way').evaluateAll(els => els.filter(e => e.checkVisibility()).map(e => Math.round(e.getBoundingClientRect().height)).filter(h => h < 44));
      expect(low).toEqual([]);
    }

    await press(theirs);
    await expect(card(page).locator('[data-role="strand-picked"]')).toHaveText('The ticket window');
    expect((await onDisk(page)).mark).toEqual({ character: M, location: null });
    await press(card(page).locator('.atlas-home-strand-way', { hasText: 'Bram Tolley' }));
    await press(card(page).locator('[data-act="use"]'));
    await expect(line(page)).toHaveText('With Bram Tolley');
    const { mark, all } = await onDisk(page);
    const scenes = all.filter(e => e.type === 'narrative');
    expect(scenes).toHaveLength(1);
    expect(scenes[0]).toMatchObject({ protagonist: M, characters: [B] });
    expect(mark).toEqual({ narrative: scenes[0].id, character: M, location: null });
    // Nothing runs out of the window, and a finger meets the name.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const link = line(page).getByRole('link', { name: 'Bram Tolley' });
    if (size.touch) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await press(link);
    await expect(page.locator('.atlas-middle [data-role="element-name"]')).toHaveText('Bram Tolley');
  });
});

test('a Character added from Home after the night was made goes into it with one tick', async ({ page }) => {
  await setup(page);
  await name(page).fill('The night the hives were moved');
  await name(page).press('Enter');
  await page.locator('[data-strand-key="second:begin"]').click();
  const second = page.locator('[data-role="strand-card"][data-mode="second"]');
  await page.keyboard.type('Piet');
  await expect(second.locator('[data-role="strand-in-it"] legend')).toHaveText('Was Piet in it too?');
  await second.locator('.atlas-tie-word').fill('debtor');
  const into = second.getByRole('checkbox', { name: 'in The night the hives were moved' });
  await expect(into).not.toBeChecked();
  await into.focus();
  await page.keyboard.press('Space');
  await second.locator('[data-act="second-make"]').click();
  await expect(line(page)).toHaveText('With Piet');
  const { all } = await onDisk(page);
  const piet = all.find(e => e.name === 'Piet');
  expect(all.find(e => e.type === 'narrative')).toMatchObject({ protagonist: M, characters: [piet.id] });
  expect(all.filter(e => e.type === 'relation').map(e => [e.subtype, e.actor])).toEqual([['debtor', piet.id]]);
});

/** Own-eyes pictures, dark and light: written only when ATLAS_SNAPS names a folder. */
test.describe('pictures', () => {
  const dir = process.env.ATLAS_SNAPS;
  for (const size of [{ n: 'desk', width: 1366, height: 650, touch: false }, { n: 'phone', width: 390, height: 844, touch: true }]) test.describe(size.n, () => {
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: size.touch, isMobile: size.touch });
    test(`the card, the box and a scene by name, ${size.n}`, async ({ page }) => {
      test.skip(!dir, 'ATLAS_SNAPS not set');
      test.setTimeout(150_000);
      const shot = async (step: string, full = true) => {
        // The whole panel at once: the room's own scroll would cut it.
        await page.setViewportSize({ width: size.width, height: full ? 2000 : size.height });
        for (const theme of ['dark', 'light']) {
          await page.evaluate(t => { if (t === 'light') document.documentElement.setAttribute('data-theme', 'light'); else document.documentElement.removeAttribute('data-theme'); }, theme);
          await page.waitForTimeout(250);
          if (full) await page.locator('[data-role="home-strand"]').screenshot({ path: `${dir}/${step}-${size.n}-${theme}.png` });
          else await page.screenshot({ path: `${dir}/${step}-${size.n}-${theme}.png` });
        }
      };
      const people = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'character', name: ['Ilse Marrow', 'Joren Oske', 'Ebba Lind', 'Anders Holm', 'Sunniva Ravn', 'Old Tobias', 'The harbour master of Saltmere-on-the-Outermost-Shoal'][i] }));
      await setup(page);
      await shot('1-one-other', false);
      await shot('1-one-other-whole');
      await who(page, B).check();
      await name(page).fill('The long night');
      await shot('2-ticked');
      await card(page).locator('[data-act="make"]').click();
      await expect(line(page)).toHaveText('With Bram Tolley');
      await shot('3-box');
      await setup(page, people(1));
      await shot('4-two-others');
      await setup(page, people(7));
      await shot('5-eight-others');
      await card(page).locator('[data-act="who-more"]').click();
      for (const b of await card(page).locator('[data-who]').all()) await b.check();
      await name(page).fill('The long night');
      await shot('6-eight-ticked');
      await card(page).locator('[data-act="make"]').click();
      await expect(line(page)).toBeVisible();
      await shot('7-eight-box');
      await setup(page, [{ type: 'narrative', name: 'The ticket window', characters: [B] }]);
      await shot('8-one-scene', false);
      await shot('8-one-scene-whole');
      await name(page).fill('Th');
      await shot('9-typed');
      await have(page).getByRole('button').click();
      await shot('10-picked');
      await setup(page, [{ type: 'narrative', name: LONG }, { type: 'event', name: 'The night of the ferry' }]);
      await shot('11-long-scene');
      await name(page).fill('Th');
      await shot('11-long-scene-typed');
      await have(page).getByRole('button').last().click();
      await shot('12-long-picked');
      await setup(page, [{ type: 'narrative', name: 'The ticket window' }, { type: 'event', name: 'The night of the ferry' }]);
      await shot('13-two-scenes');
      await name(page).fill('Th');
      await shot('13-two-scenes-typed');
      await setup(page, [{ type: 'narrative', name: LONG }]);
      await have(page).getByRole('button').click();
      await card(page).locator('[data-act="use"]').click();
      await page.locator('[data-strand-key="second:begin"]').click();
      await shot('15-another-in-it');
      await page.keyboard.type('Piet');
      await page.locator('[data-strand-key="second:in-it"]').check();
      await shot('15-another-in-it-ticked');
      const [moshe, shira] = ['0192a000-0000-7000-8000-0000005c0003', '0192a000-0000-7000-8000-0000005c0004'];
      await setup(page, [{ type: 'character', id: moshe, name: 'משה (הזקן)' }, { type: 'character', id: shira, name: 'שירה' }, { type: 'narrative', name: 'לילה ארוך!', characters: [moshe, shira, B] }]);
      await shot('14-right-to-left');
      await have(page).getByRole('button').click();
      await card(page).locator('[data-act="use"]').click();
      await expect(line(page)).toBeVisible();
      await shot('14-right-to-left-box');
    });
  });
});
