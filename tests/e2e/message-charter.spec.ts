/**
 * #526 e2e: a message reads as a message (From and To above its text, each a
 * link to its Character), and a world's charter (a Law with supertype Charter)
 * leads Home, its name a link and its first paragraph read there. The rules
 * themselves: tests/unit/message-and-charter.test.ts.
 */

import { test, expect, Page } from '@playwright/test';
import { ADD_WORLD, addWorld } from './add-world';

async function freshBoot(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.waitForSelector('.atlas-shell');
}

async function setupWorld(page: Page) {
  await freshBoot(page);
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    const sub = await root.getDirectoryHandle('message-charter-root', { create: true });
    api.setNextDirectory(sub);
  });
  await page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
  await page.waitForSelector(ADD_WORLD);
  await addWorld(page, 'create-local');
  await page.fill('input[name="world-name"]', 'mcworld');
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
  // Past its first steps (as Done writes): while the path is open the cover holds back its cast
  // doors and count line, so nothing above the grid moves with an act.
  await page.evaluate(async () => {
    const { getState, patchSlice } = await import('/src/core/state.ts');
    const reg = await import('/src/registry/registry.ts');
    const s = getState();
    const next = (reg as any).updateWorldEntry(s.registry, s.active!.worldId, { guide_step: 'done' });
    (reg as any).saveRegistry(next);
    patchSlice('registry', next);
  });
}

async function createElement(page: Page, type: string, data: Record<string, unknown>): Promise<string> {
  return await page.evaluate(async ({ type, data }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    if (!store) throw new Error('no active store');
    const created = await store.createElement(type, data);
    api.patchData(await store.listElements());
    return created.id;
  }, { type, data });
}

async function worldId(page: Page): Promise<string> {
  return await page.evaluate(() => (window as any).__atlasTestApi.getState().active.worldId);
}

// The charter profile (1.100): a Charter leads only with its mark, read by presence.
const MARK = 'w-charter-mark';

test.describe('#526 messages and the charter', () => {
  test('a message shows From and To above its text, and a story does not', async ({ page }) => {
    await setupWorld(page);
    const codex = await createElement(page, 'character', { name: 'Codex' });
    const bea = await createElement(page, 'character', { name: 'Bea' });
    const kit = await createElement(page, 'character', { name: 'Kit' });
    const msg = await createElement(page, 'narrative', {
      name: 'Re: the partner lines', supertype: 'Message', narrator: codex, characters: [bea, kit], story: 'Checked.', description: 'About the partner lines',
    });
    const saga = await createElement(page, 'narrative', { name: 'A saga', narrator: codex, characters: [bea], description: 'A long tale', story: 'Once.' });
    const w = await worldId(page);

    await page.evaluate(([w, id]) => { window.location.hash = `#/w/${w}/element/${id}`; }, [w, msg]);
    const line = page.locator('[data-role="message-parties"]');
    // A folder world has no roster, so the sender is a claim (the message profile).
    await expect(line).toHaveText('From Codex (not confirmed) · To Bea, Kit');
    // A message's words lead: its story stands right after the description, before the narrative's
    // own sections (the views file's message row).
    const order = await page.locator('[data-field]').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.field));
    expect(order.indexOf('story')).toBe(order.indexOf('description') + 1);
    await line.getByRole('link', { name: 'Bea' }).click();
    await expect(page).toHaveURL(new RegExp(`#/w/${w}/element/${bea}$`));

    // Every field shown, for the schema's own order: a story with little in it opens short, its filled fields together.
    await page.evaluate(() => {
      const api = (window as any).__atlasTestApi;
      const reg = api.getState().registry;
      api.patchSlice('registry', { ...reg, editor_settings: { ...(reg.editor_settings ?? {}), hide_empty_fields: false } });
    });
    await page.evaluate(([w, id]) => { window.location.hash = `#/w/${w}/element/${id}`; }, [w, saga]);
    await expect(page.locator('[data-role="element-name"]')).toHaveText('A saga');
    await expect(page.locator('[data-role="message-parties"]')).toHaveCount(0);
    // A story that is not a message keeps the schema's place for its story.
    const sagaOrder = await page.locator('[data-field]').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.field));
    expect(sagaOrder.indexOf('story')).toBeGreaterThan(sagaOrder.indexOf('description') + 1);

    // An empty Characters list is addressed to everyone.
    const all = await createElement(page, 'narrative', { name: 'To the crew', supertype: 'Message', narrator: kit, characters: [] });
    await page.evaluate(([w, id]) => { window.location.hash = `#/w/${w}/element/${id}`; }, [w, all]);
    await expect(page.locator('[data-role="message-parties"]')).toHaveText('From Kit (not confirmed) · To everyone');
  });

  test("a world's charter leads Home and opens from there", async ({ page }) => {
    await setupWorld(page);
    const w = await worldId(page);
    await page.evaluate((w) => { window.location.hash = `#/w/${w}`; }, w);
    await expect(page.locator('.atlas-home-world-name')).toBeVisible();
    await expect(page.locator('[data-role="charter"]')).toHaveCount(0);

    await createElement(page, 'law', { name: 'House rules', supertype: 'Regulation', description: 'Not the charter.' });
    const charter = await createElement(page, 'law', {
      name: 'Charter', supertype: 'Charter', x_charter_of: MARK,
      description: 'What this world is\nThe team and its partners.\n\nWho is here\nThe owner and three agents.',
    });
    const card = page.locator('[data-role="charter"]');
    await expect(card).toBeVisible();
    await expect(card.locator('.atlas-home-charter-lead')).toHaveText('What this world is The team and its partners.');
    await card.getByRole('link', { name: 'Charter' }).click();
    await expect(page).toHaveURL(new RegExp(`#/w/${w}/element/${charter}$`));
  });

  test("world.json's charter picks which marked Charter leads Home, through a reopen (§4.6 (a))", async ({ page }) => {
    await setupWorld(page);
    const rules = await createElement(page, 'law', { name: 'House rules', supertype: 'Charter', x_charter_of: MARK, description: 'The rules this folder names.' });
    await createElement(page, 'law', { name: 'Charter', supertype: 'Charter', x_charter_of: MARK, description: 'The newest marked one.' });
    const w = await worldId(page);
    await page.evaluate((w) => { window.location.hash = `#/w/${w}`; }, w);
    // The newest marked one first (the higher id; neither was read back from a server): the folder names nothing yet.
    await expect(page.locator('[data-role="charter"]').getByRole('link')).toHaveText('Charter');
    await page.evaluate(async (id) => {
      await (window as any).__atlasTestApi.getActiveStore().writeWorldMeta({ charter: id });
    }, rules);
    await page.reload();
    await page.waitForSelector('.atlas-shell');
    await page.evaluate((w) => { window.location.hash = `#/w/${w}`; }, w);
    await expect(page.locator('[data-role="charter"]').getByRole('link')).toHaveText('House rules');
    await expect(page.locator('.atlas-home-charter-lead')).toHaveText('The rules this folder names.');
  });
});
