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

/** Open a block by its button, by keyboard: Safari focuses no button that is clicked. */
const openText = async (page: Page, n: number) => {
  await blocks(page).nth(n).getByRole('button', { name: 'Edit block' }).focus();
  await page.keyboard.press('Enter');
};
/** The caret at the end of the text: the editor takes the focus a frame after it opens, its caret with it. */
const pressUntilEnd = async (page: Page) => {
  await page.waitForTimeout(150);
  // On a Mac the end of a text is Command and the arrow down; its End key only scrolls.
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End');
};

const LINE = 'Somebody changed this text while you were writing. Both are here.';

for (const size of [{ name: 'desk', width: 1440, height: 900 }, { name: 'desk @firefox', width: 1440, height: 900 }, { name: 'phone', width: 390, height: 844 }]) {
  test(`what he changes in the text Ada has open is in it at once, and the caret stays in hers, ${size.name}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    const id = await adasPage(page);
    await openText(page, 1);
    const mine = page.locator('.atlas-share-prose-rich .ProseMirror');
    await expect(mine).toBeFocused();
    await mine.evaluate(node => { (node as HTMLElement).dataset.probe = 'same-node'; });
    await pressUntilEnd(page);
    await page.keyboard.press('Enter');
    await page.keyboard.type('She writes of the wolves');
    // Another paragraph of the open text, one after it, and one elsewhere on the page.
    await comesDown(page, id, '# Barovia\n\nThe mists seldom lift.\n\n[ Strahd \u00b7 element card ]\n\nHe leaves at night.');
    await expect(mine.locator('p').first()).toHaveText('The mists seldom lift.');
    await expect(blocks(page).last()).toContainText('He leaves at night.');
    await page.keyboard.type(' on the road.');
    await expect(page.locator('.ProseMirror[data-probe="same-node"] p')).toHaveText(['The mists seldom lift.', 'She writes of the wolves on the road.']);
    await expect(page.locator('.atlas-share-both-texts')).toHaveCount(0);

    // The very paragraph she is in: both, his first, and the line stands in sight.
    await expect.poll(() => story(page, id)).toContain('on the road.');
    await page.keyboard.type(' At dusk');
    await comesDown(page, id, '# Barovia\n\nThe mists seldom lift.\n\nShe writes of the bats on the road.\n\n[ Strahd \u00b7 element card ]\n\nHe leaves at night.');
    await page.keyboard.type(' they come.');
    await expect(mine.locator('p')).toHaveText(['The mists seldom lift.', 'She writes of the bats on the road.', 'She writes of the wolves on the road. At dusk they come.']);
    await expect(page.locator('.atlas-share-both-texts')).toHaveText(LINE);
    await expect(page.locator('.atlas-share-both-texts')).toBeInViewport();
    await page.locator('.atlas-share-block-done').focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => story(page, id)).toBe('# Barovia\n\nThe mists seldom lift.\n\nShe writes of the bats on the road.\n\nShe writes of the wolves on the road. At dusk they come.\n\n[ Strahd \u00b7 element card ]\n\nHe leaves at night.');
    const [line, hers] = await Promise.all([page.locator('.atlas-share-both-texts'), blocks(page).nth(1)].map(async l => (await l.boundingBox())!));
    expect(line.y + line.height).toBeLessThanOrEqual(hers.y);
    expect(line.x + line.width).toBeLessThanOrEqual(size.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
  });
}

test('Bram has the whole page as one text: a word of hers changes that word, and his text is not there twice', async ({ page }) => {
  const id = await adasPage(page);
  const whole = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} of the page.`);
  await page.evaluate(async ({ id, text }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    await store.updateElement(id, { atlas_page_blocks: undefined, atlas_page_refs: undefined, story: text });
    api.patchData(await store.listElements());
  }, { id, text: whole.join('\n\n') });
  await expect(blocks(page)).toHaveCount(1);
  await openText(page, 0);
  const his = page.locator('.atlas-share-prose-rich .ProseMirror');
  await expect(his).toBeFocused();
  await pressUntilEnd(page);
  await page.keyboard.type(' And so');
  const top = () => his.locator('p').last().evaluate(p => p.getBoundingClientRect().top);
  const was = await top();
  await comesDown(page, id, ['Before it all.', ...whole.map((p, i) => (i === 3 ? 'Paragraph 3, as she has it.' : p)), 'After it all.'].join('\n\n').replace('Paragraph 9 of the page.', 'Paragraph 9 of the page.\n\nOne more of hers.'));
  await expect(his.locator('p')).toHaveCount(31);
  // The line he writes in stays where it is on the screen.
  expect(Math.abs(await top() - was)).toBeLessThan(2);
  await page.keyboard.type(' it ends.');
  await page.locator('.atlas-share-block-done').click();
  await expect.poll(() => story(page, id)).toBe(['Before it all.', ...whole.slice(0, 3), 'Paragraph 3, as she has it.', ...whole.slice(4, 10), 'One more of hers.', ...whole.slice(10, 29), 'Paragraph 29 of the page. And so it ends.', 'After it all.'].join('\n\n'));
  await expect(page.locator('.atlas-share-both-texts')).toHaveCount(0);
});

test('what both of them still need is one list, and she writes on in her point', async ({ page }) => {
  const id = await adasPage(page);
  const page_ = (...points: string[]) => `# Barovia\n\nWe still need\n\n${points.map(p => `- ${p}`).join('\n')}\n\n[ Strahd \u00b7 element card ]`;
  await comesDown(page, id, page_('rope', 'salt'));
  await openText(page, 1);
  const open = page.locator('.atlas-share-prose-rich .ProseMirror');
  await expect(open).toBeFocused();
  await pressUntilEnd(page);
  // Under a list the editor keeps an empty paragraph: her point is one line up.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('a lam');
  await comesDown(page, id, page_('bread', 'rope, ten yards', 'salt', 'oil'));
  await expect(open.locator('li')).toHaveText(['bread', 'rope, ten yards', 'salt', 'oil', 'a lam']);
  await page.keyboard.type('p');
  await page.keyboard.press('Enter');
  await page.keyboard.type('nails');
  await page.locator('.atlas-share-block-done').click();
  await expect.poll(() => story(page, id)).toBe(page_('bread', 'rope, ten yards', 'salt', 'oil', 'a lamp', 'nails'));
  await expect(page.locator('.atlas-share-both-texts')).toHaveCount(0);
});

test('two tabs: a card made small in one stays so when a text open in the other is saved', async ({ page, context }) => {
  const id = await adasPage(page);
  const other = await context.newPage();
  // A world is open in one tab, unless its owner takes it over in a second, which leaves the first as it was.
  other.on('dialog', d => { void d.accept(); });
  await other.goto('/');
  await other.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await other.evaluate(async world => {
    const { activateWorld } = await import('/src/sidebar/worlds-sidebar.ts' as string);
    const { toastManager } = await import('/src/ui/toast-manager.ts' as string);
    await activateWorld(world, toastManager);
  }, await page.evaluate(() => (window as any).__atlasTestApi.getState().active.worldId));
  await other.evaluate(hash => { window.location.hash = hash; }, new URL(page.url()).hash);
  await expect(blocks(other)).toHaveCount(3);
  await openText(page, 1);
  await expect(page.locator('.atlas-share-prose-rich .ProseMirror')).toBeFocused();
  await pressUntilEnd(page);

  await blocks(other).nth(2).getByRole('button', { name: 'Edit block' }).click();
  await other.getByRole('button', { name: 'Compact' }).click();
  await other.locator('.atlas-share-block-done').click();
  const card = (tab: Page) => tab.evaluate(async id => (await (window as any).__atlasTestApi.getActiveStore().getElement(id)).atlas_page_blocks.find((b: any) => b.kind === 'element-card').variant, id);
  await expect.poll(() => card(other)).toBe('compact');

  await page.keyboard.type(' Nor does she.');
  await page.locator('.atlas-share-block-done').click();
  await expect.poll(() => story(page, id)).toContain('Nor does she.');
  expect(await card(page)).toBe('compact');
  await expect(blocks(page).nth(2).locator('.atlas-share-card')).toHaveClass(/is-compact/);

  // And a text saved in one is in the other's next save.
  await other.locator('.atlas-share-block-add-btn', { hasText: 'heading' }).click();
  await other.fill('input.atlas-share-heading-input', 'Reward');
  await other.keyboard.press('Enter');
  await expect.poll(() => story(other, id)).toBe('# Barovia\n\nThe mists never lift. Nor does she.\n\n[ Strahd \u00b7 element card ]\n\n# Reward');
});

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

test('undo by keyboard takes back what Ada typed, and never what came in between', async ({ page }) => {
  const id = await adasPage(page);
  await openText(page, 1);
  const mine = page.locator('.atlas-share-prose-rich .ProseMirror');
  await expect(mine).toBeFocused();
  await pressUntilEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Hers');
  await comesDown(page, id, '# Barovia\n\nThe mists never lift.\n\nHis own.\n\n[ Strahd \u00b7 element card ]');
  await expect(mine.locator('p')).toHaveText(['The mists never lift.', 'His own.', 'Hers']);
  await page.keyboard.type(' and later');
  for (let n = 0; n < 6; n++) await page.keyboard.press('ControlOrMeta+z');
  await expect(mine.locator('p').nth(1)).toHaveText('His own.');
  await expect(mine).not.toContainText('later');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(mine.locator('p')).toHaveText(['The mists never lift.', 'His own.', 'Hers and later']);
  await page.locator('.atlas-share-block-done').click();
  await expect.poll(() => story(page, id)).toBe('# Barovia\n\nThe mists never lift.\n\nHis own.\n\nHers and later\n\n[ Strahd \u00b7 element card ]');
});
