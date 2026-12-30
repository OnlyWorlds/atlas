/**
 * The first press after writing (1.155.0): leaving a box saves it, the save draws the lists again, and a row drawn
 * again between a press and its release never hears the click. A press here is held 90 ms, as a hand holds one.
 */
import { test, expect, type Locator, type Page } from './engine';

const ID = (n: number) => `0192a000-0000-7000-8000-0000005d00${String(n).padStart(2, '0')}`;
const [ADA, BRAM, BOOK, ONE, TWO, QUAY, ATLAS, CITY] = [1, 2, 3, 4, 5, 6, 7, 8].map(ID);

const go = (page: Page, hash: string) => page.evaluate(h => { window.location.hash = h; }, hash);

/** A new browser world that holds two people, a story of two scenes, a Location and two maps. */
async function setup(page: Page): Promise<string> {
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
  await page.fill('input[name="world-name"]', 'Hive Shoal');
  await dialog.locator('[data-action="pick"]').click();
  await page.waitForFunction(() => {
    const s = (window as any).__atlasTestApi.getState();
    return !!s.active?.worldId && !s.data.loading;
  });
  return page.evaluate(async ({ ADA, BRAM, BOOK, ONE, TWO, QUAY, ATLAS, CITY }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    const worldId = api.getState().active.worldId as string;
    const { supertypeForTier } = await import('/src/middle/writing-helpers.ts' as string);
    const put = (type: string, el: object) => store.createElement(type, el);
    await put('character', { id: ADA, name: 'Ada', supertype: 'Keeper' });
    await put('character', { id: BRAM, name: 'Bram', supertype: 'Sailor', characters: [ADA] });
    await put('narrative', { id: BOOK, name: 'The hives', supertype: supertypeForTier('l1', worldId), order: 0 });
    await put('narrative', { id: ONE, name: 'First swarm', supertype: supertypeForTier('l2', worldId), parent_narrative: BOOK, order: 0, characters: [ADA] });
    await put('narrative', { id: TWO, name: 'Second swarm', supertype: supertypeForTier('l2', worldId), parent_narrative: BOOK, order: 1 });
    await put('location', { id: QUAY, name: 'Quay' });
    await put('map', { id: ATLAS, name: 'The coast', width: 400, height: 300 });
    await put('map', { id: CITY, name: 'The town', width: 400, height: 300 });
    api.patchData(await store.listElements());
    return worldId;
  }, { ADA, BRAM, BOOK, ONE, TWO, QUAY, ATLAS, CITY });
}

/** Down where it stands now, a hand's moment, up there. */
async function press(page: Page, on: Locator, during?: () => Promise<unknown>): Promise<void> {
  await on.scrollIntoViewIfNeeded();
  const b = (await on.boundingBox())!;
  await page.mouse.move(b.x + Math.min(60, b.width / 2), b.y + b.height / 2);
  await page.mouse.down();
  await during?.();
  await page.waitForTimeout(90);
  await page.mouse.up();
}
const row = (page: Page, name: string) => page.locator('.atlas-list .atlas-row', { hasText: name });
const title = (page: Page) => page.locator('.atlas-middle [data-role="element-name"]');

/** Ada's page open, a line typed in its text box and not yet saved. */
async function write(page: Page, wid: string): Promise<void> {
  await go(page, `#/w/${wid}/element/${ADA}`);
  await expect(title(page)).toHaveText('Ada');
  await page.locator('.atlas-short-text').click();
  await page.keyboard.type('She counted the hives twice.');
}
const saved = (page: Page, id: string, field: string) => page.evaluate(async ({ id, field }) =>
  (await (window as any).__atlasTestApi.getActiveStore().getElement(id))?.[field] ?? null, { id, field });

for (const tag of ['', ' @firefox']) {
  test(`straight from a text box to a row of the list: it opens, and the text is saved${tag}`, async ({ page }) => {
    const wid = await setup(page);
    await write(page, wid);
    await press(page, row(page, 'Bram'));
    await expect(title(page)).toHaveText('Bram');
    await expect.poll(() => saved(page, ADA, 'description')).toBe('She counted the hives twice.');
    await expect(row(page, 'Bram')).toHaveClass(/selected/);
  });
}

for (const tag of ['', ' @firefox']) {
  test(`straight from a text box to a dot of the Web: it comes to the middle, and stays there as the text is saved${tag}`, async ({ page }) => {
    const wid = await setup(page);
    await page.evaluate(async ({ ADA, QUAY }) => {
      const api = (window as any).__atlasTestApi; const store = api.getActiveStore();
      await store.updateElement(ADA, { location: QUAY });
      api.patchData(await store.listElements());
      const { ui } = api.getState();
      api.patchSlice('ui', { ...ui, rightActiveIndex: ui.rightTabs.findIndex((t: any) => t.kind === 'context') });
    }, { ADA, QUAY });
    await write(page, wid);
    const dot = page.locator(`.atlas-context-graph-node[data-element-id="${QUAY}"]`);
    await press(page, dot);
    await expect(dot).toHaveClass(/is-center/);
    await expect.poll(() => saved(page, ADA, 'description')).toBe('She counted the hives twice.');
    await page.waitForTimeout(500);
    await expect(dot).toHaveClass(/is-center/);
    await expect(page.locator('.atlas-context-preview-name')).toHaveText('Quay');
    // And a change under a press that no text box set off.
    const ada = page.locator(`.atlas-context-graph-node[data-element-id="${ADA}"]`);
    await press(page, ada, () => page.evaluate(async id => {
      const api = (window as any).__atlasTestApi; const store = api.getActiveStore();
      await store.updateElement(id, { name: 'The quay' }); api.patchData(await store.listElements());
    }, QUAY));
    await expect(ada).toHaveClass(/is-center/);
    await expect(dot).toContainText('The quay');
    await expect(ada).toHaveClass(/is-center/);
  });
}

test('from a name being changed to a row, and from a text box to a chip over the list', async ({ page }) => {
  const wid = await setup(page);
  await go(page, `#/w/${wid}/element/${ADA}`);
  await title(page).click();
  await page.locator('[data-role="element-name"] input').fill('Adela');
  await press(page, row(page, 'Bram'));
  await expect(title(page)).toHaveText('Bram');
  // The list is drawn again once the press has landed.
  await expect(row(page, 'Adela')).toBeVisible();

  await page.locator('[data-filter-type="character"]').click();
  await page.locator('.atlas-short-text').click();
  await page.keyboard.type('He knots the skeps.');
  const chip = page.locator('.atlas-subfilter-chip', { hasText: 'Sailor' });
  await press(page, chip);
  await expect(chip).toHaveClass(/active/);
  await expect(page.locator('.atlas-list .atlas-row[data-element-id]')).toHaveText([/Bram/]);
});

/** The open scene's name taken up for a change, as a hand leaves it: typed and not entered. */
async function renameScene(page: Page, wid: string): Promise<void> {
  await go(page, `#/w/${wid}/writing/${ONE}`);
  await expect(tree(page, 'First swarm')).toBeVisible();
  await page.locator('.atlas-middle [role="heading"], .atlas-middle h1, .atlas-middle h2', { hasText: 'First swarm' }).first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' of May');
}
const tree = (page: Page, name: string) => page.locator('.atlas-writing-tree-row-body', { hasText: name });

test('from a scene\'s name to another scene in the tree, and to a drag of one', async ({ page }) => {
  const wid = await setup(page);
  await renameScene(page, wid);
  await press(page, tree(page, 'Second swarm'));
  await expect.poll(() => page.evaluate(() => window.location.hash)).toContain(TWO);
  await expect(tree(page, 'First swarm of May')).toBeVisible();

  // The tree is drawn again when the drag is over, not under it: the drop lands where it was made.
  await renameScene(page, wid);
  const [from, to] = [(await tree(page, 'Second swarm').boundingBox())!, (await tree(page, 'First swarm').boundingBox())!];
  await page.mouse.move(from.x + 40, from.y + from.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(90);
  await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 6 });
  await page.waitForTimeout(400);
  await page.mouse.move(to.x + 40, to.y + 3, { steps: 3 });
  await page.mouse.up();
  await expect.poll(() => saved(page, TWO, 'order')).toBe(0);
  await expect(page.locator('.atlas-writing-tree-row-body')).toHaveText([/The hives/, /Second swarm/, /First swarm of May of May/]);
});

test('from a text box to a map in the list of maps', async ({ page }) => {
  const wid = await setup(page);
  await write(page, wid);
  await page.locator('.atlas-tab', { hasText: 'Maps' }).first().click();
  await page.locator('.atlas-short-text').click();
  await page.keyboard.type(' And again.');
  await press(page, page.locator('.atlas-map-tree-row .atlas-map-tree-name', { hasText: 'The town' }));
  await expect.poll(() => page.evaluate(() => (window as any).__atlasTestApi.getState().ui.rightTabs.map((t: any) => t.mapId ?? t.kind))).toContain(CITY);
});

// No box on these two is saved by being left, but a save elsewhere, a sync round or another tab redraws them all the same.
test('a name in a box of Home, and a row in the list of worlds, pressed as the world changes', async ({ page }) => {
  const wid = await setup(page);
  await page.evaluate(async ({ ADA }) => {
    const { getState, patchActiveMeta } = await import('/src/core/state.ts' as string);
    const m = { x_strand: { character: ADA, location: null } };
    await (window as any).__atlasTestApi.getActiveStore().writeWorldMeta(m);
    patchActiveMeta(getState().active!.worldId, m as never);
    ((await import('/src/middle/home-strand.ts' as string)) as any).resetStrandTabForTests();
  }, { ADA });
  await go(page, `#/w/${wid}/settings`);
  await expect(page.locator('.atlas-world-home')).toHaveCount(0);
  await go(page, `#/w/${wid}`);
  await page.locator('[data-role="home-tabs"] [data-tab="strand"]').click();
  await press(page, page.locator('[data-strand-key="character:open"]'), () => page.evaluate(async ({ BRAM }) => {
    const api = (window as any).__atlasTestApi;
    await api.getActiveStore().updateElement(BRAM, { name: 'Bram Tolley' });
    api.patchData(await api.getActiveStore().listElements());
  }, { BRAM }));
  await expect(title(page)).toHaveText('Ada');

  // From Settings, the open world's own row goes back to where one was in it.
  await go(page, `#/w/${wid}/settings`);
  await expect(title(page)).toHaveCount(0);
  await page.locator('[data-action="mode-worlds"]').click();
  const world = page.locator('.atlas-list .atlas-row', { hasText: 'Hive Shoal' });
  await press(page, world, () => page.evaluate(async () => {
    const { getState, patchSlice } = await import('/src/core/state.ts' as string);
    const reg = getState().registry;
    patchSlice('registry', { ...reg, worlds: reg.worlds.map((w: any) => ({ ...w, name: 'Hive Shoal West' })) });
  }));
  await expect(title(page)).toHaveText('Ada');
  await expect(page.locator('[data-action="mode-elements"]')).toHaveText('Hive Shoal West');
});

test('the keyboard opens a row at once, by Enter and by a Space still held', async ({ page }) => {
  await setup(page);
  await row(page, 'Bram').focus();
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveText('Bram');
  await row(page, 'Ada').focus();
  await page.keyboard.down('Space');
  await expect(title(page)).toHaveText('Ada');
  await expect(row(page, 'Ada')).toHaveClass(/selected/);
  await page.keyboard.up('Space');
});
