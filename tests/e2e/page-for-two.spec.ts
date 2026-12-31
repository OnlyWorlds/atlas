/**
 * A page two people build: what somebody else changed in a page's text, as it comes down in a sync round, is on the
 * page of whoever made its blocks, and the next save keeps it.
 */
import { test, expect, type Page } from './engine';

const STRAHD = '0192a000-0000-7000-8000-0000005c0001';

/** A new browser world with a Character and Ada's page: a heading, prose and a full card of it. */
async function adasPage(page: Page): Promise<string> {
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
  await page.fill('input[name="world-name"]', 'Barovia');
  await dialog.locator('[data-action="pick"]').click();
  await page.waitForFunction(() => {
    const s = (window as any).__atlasTestApi.getState();
    return !!s.active?.worldId && !s.data.loading;
  });
  const { world, id } = await page.evaluate(async STRAHD => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    const { pageBlocksPatch } = await import('/src/core/sharing.ts' as string);
    await store.createElement('character', { id: STRAHD, name: 'Strahd', description: 'The count, who never leaves.' });
    const made = await store.createElement('narrative', {
      name: 'The Domain', subtype: 'page', atlas_page_intent: 'show',
      ...pageBlocksPatch([
        { id: 'h', kind: 'heading', text: 'Barovia', level: 1 },
        { id: 'p', kind: 'prose', markdown: 'The mists never lift.', richtextJson: null },
        { id: 'c', kind: 'element-card', elementId: STRAHD, variant: 'full', fields: ['description'] },
      ], () => 'Strahd'),
    });
    api.patchData(await store.listElements());
    return { world: api.getState().active.worldId as string, id: made.id as string };
  }, STRAHD);
  await page.evaluate(h => { window.location.hash = h; }, `#/w/${world}/share/${id}`);
  await expect(blocks(page)).toHaveCount(3);
  return id;
}

const blocks = (page: Page) => page.locator('.atlas-share-block');
const story = (page: Page, id: string): Promise<string> => page.evaluate(async id => (await (window as any).__atlasTestApi.getActiveStore().getElement(id)).story, id);
/** The page's text as Bram saved it comes down: the text alone, as a sync round leaves it. */
const comesDown = (page: Page, id: string, text: string) => page.evaluate(async ({ id, text }) => {
  const api = (window as any).__atlasTestApi;
  const store = api.getActiveStore();
  await store.updateElement(id, { story: text });
  api.patchData(await store.listElements());
}, { id, text });

test('a paragraph Bram added is on Ada\'s page, her card still a card, and her next save keeps it', async ({ page }) => {
  const id = await adasPage(page);
  await comesDown(page, id, '# Barovia\n\nThe mists never lift.\n\nWolves on the road.\n\n[ Strahd · element card ]');
  await expect(blocks(page)).toHaveCount(4);
  await expect(blocks(page).nth(2)).toHaveText(/Wolves on the road\./);
  await expect(blocks(page).nth(3).locator('.atlas-share-card.is-full')).toContainText('The count, who never leaves.');

  await page.locator('.atlas-share-block-add-btn', { hasText: 'heading' }).click();
  await page.fill('input.atlas-share-heading-input', 'Reward');
  await page.keyboard.press('Enter');
  await expect.poll(() => story(page, id)).toBe('# Barovia\n\nThe mists never lift.\n\nWolves on the road.\n\n[ Strahd · element card ]\n\n# Reward');
});

const LINE = 'Somebody changed this text while you were writing. Both are here.';

for (const size of [{ name: 'desk', width: 1440, height: 900 }, { name: 'phone', width: 390, height: 844 }]) {
  test(`the text Ada has open is changed meanwhile: both are there, with the line, and the caret stays in hers, ${size.name}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    const id = await adasPage(page);
    await blocks(page).nth(1).locator('.atlas-share-block-content').click();
    const mine = page.locator('.atlas-share-prose-rich .ProseMirror');
    await expect(mine).toBeVisible();
    await mine.evaluate(node => { (node as HTMLElement).dataset.probe = 'same-node'; });
    await page.keyboard.press('Control+End');
    // His text comes inside the pause after which hers is saved.
    await page.keyboard.type(' Nor does she');
    await comesDown(page, id, '# Barovia\n\nThe mists lift at noon.\n\n[ Strahd · element card ]\n\nWolves on the road.');
    // Another block just shows, at once; the text she is in waits for her save.
    await expect(blocks(page)).toHaveCount(4);
    await page.keyboard.type(', ever.');
    await expect(page.locator('.atlas-share-both-texts')).toHaveText(LINE);
    await page.keyboard.type(' Go.');
    await expect(page.locator('.ProseMirror[data-probe="same-node"]')).toHaveText('The mists never lift. Nor does she, ever. Go.');
    await page.locator('.atlas-share-block-done').click();
    await expect.poll(() => story(page, id)).toBe('# Barovia\n\nThe mists lift at noon.\n\nThe mists never lift. Nor does she, ever. Go.\n\n[ Strahd · element card ]\n\nWolves on the road.');
    // His, the line, hers, one under the other and inside the page.
    const [his, line, hers] = await Promise.all([blocks(page).nth(1), page.locator('.atlas-share-both-texts'), blocks(page).nth(2)].map(async l => (await l.boundingBox())!));
    expect(his.y + his.height).toBeLessThanOrEqual(line.y);
    expect(line.y + line.height).toBeLessThanOrEqual(hers.y);
    expect(line.x + line.width).toBeLessThanOrEqual(size.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
  });
}

test('with nothing typed Ada\'s open text becomes his, and the caret stays where it was', async ({ page }) => {
  const id = await adasPage(page);
  await blocks(page).nth(1).locator('.atlas-share-block-content').click();
  const open = page.locator('.atlas-share-prose-rich .ProseMirror');
  await expect(open).toBeFocused();
  const caret = () => page.evaluate(() => window.getSelection()!.anchorOffset);
  // The editor takes the focus a frame after it opens, its caret with it: the keys are pressed again until they hold.
  await expect.poll(async () => {
    await page.keyboard.press('Control+Home');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(100);
    return caret();
  }).toBe(3);
  await comesDown(page, id, '# Barovia\n\nThe mists lift at noon.\n\n[ Strahd · element card ]');
  await expect(open).toHaveText('The mists lift at noon.');
  await expect(open).toBeFocused();
  expect(await caret()).toBe(3);
  await page.keyboard.type('se');
  await page.locator('.atlas-share-block-done').click();
  await expect.poll(() => story(page, id)).toBe('# Barovia\n\nThese mists lift at noon.\n\n[ Strahd · element card ]');
  await expect(page.locator('.atlas-share-both-texts')).toHaveCount(0);
});

test('where the page has no blocks a card\'s line is a card, and a text he adds keeps it one', async ({ page }) => {
  const id = await adasPage(page);
  await page.evaluate(async id => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    await store.updateElement(id, { atlas_page_blocks: undefined, atlas_page_refs: undefined });
    api.patchData(await store.listElements());
  }, id);
  await expect(blocks(page)).toHaveCount(2);
  await expect(blocks(page).nth(1).locator('.atlas-share-card.is-compact')).toContainText('Strahd');
  await page.locator('.atlas-share-block-add-btn', { hasText: 'text' }).click();
  await expect(page.locator('.atlas-share-prose-rich .ProseMirror')).toBeFocused();
  await page.keyboard.type('Wolves on the road.');
  await page.locator('.atlas-share-block-done').click();
  await expect.poll(() => story(page, id)).toBe('# Barovia\n\nThe mists never lift.\n\n[ Strahd · element card ]\n\nWolves on the road.');
  await expect(blocks(page).nth(1).locator('.atlas-share-card.is-compact')).toBeVisible();
});
