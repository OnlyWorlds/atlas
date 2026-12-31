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
