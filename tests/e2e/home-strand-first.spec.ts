/**
 * A new world's Home with the first steps retired (1.115.0): no card, ever. Since 1.120.0 a world
 * with nothing in it is the strand alone, no tab head, asking for its first element (since 1.144.0 a story or an Event), and under it the Quiet
 * ways to bring a world in. Once the world holds more than its strand, Home's next opening has the
 * two tabs. Bring in a file lands in the Data room.
 */

import { test, expect, Page } from '@playwright/test';
import { ADD_WORLD, addWorld } from './add-world';
import { doors, expectDoorsShut, openDoor } from './strand-door';

async function freshBoot(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.waitForSelector('.atlas-shell');
}

/** Count every first-steps card drawn from now on: an end-state check cannot see a flash. */
async function watchCards(page: Page) {
  await page.evaluate(() => {
    (window as any).__cards = 0;
    new MutationObserver(() => {
      if (document.querySelector('[data-role="guide-block"]')) (window as any).__cards++;
    }).observe(document.body, { childList: true, subtree: true });
  });
}
const cardsDrawn = (page: Page): Promise<number> => page.evaluate(() => (window as any).__cards);

/** A new browser world, on its Home, every card counted from before it was made. */
async function setupWorld(page: Page, name = 'Strandfirst') {
  await freshBoot(page);
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    api.setNextDirectory(await root.getDirectoryHandle('home-strand-first-root', { create: true }));
  });
  await page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
  await page.waitForSelector(ADD_WORLD);
  await watchCards(page);
  await addWorld(page, 'create-local');
  const dialog = page.locator('[data-modal="create-world"]');
  await page.locator('input[name="world-name"]').waitFor();
  // Firefox has no folder mode, so its dialog draws no choice: a browser world is the only kind there.
  const where = dialog.locator('input[name="where"][value="browser"]');
  if (await where.count()) await where.check();
  await page.fill('input[name="world-name"]', name);
  await dialog.locator('[data-action="pick"]').click();
  await page.waitForFunction(() => {
    const s = (window as any).__atlasTestApi.getState();
    return !!s.active?.worldId && !s.data.loading;
  });
  expect(await page.evaluate(() => {
    const s = (window as any).__atlasTestApi.getState();
    return s.registry.worlds.find((w: { id: string }) => w.id === s.active.worldId)?.where;
  })).toBe('browser');
  await goHome(page);
}

async function goHome(page: Page) {
  await page.evaluate(() => {
    const s = (window as any).__atlasTestApi.getState();
    window.location.hash = `#/w/${s.active.worldId}/home`;
  });
  await expect(page.locator('.atlas-world-home')).toBeVisible();
}

async function createViaStore(page: Page, type: string, data: Record<string, unknown>): Promise<string> {
  return page.evaluate(async ({ type, data }) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    const el = await store.createElement(type, data);
    api.patchData(await store.listElements());
    return el.id as string;
  }, { type, data });
}

const tabs = (page: Page) => page.locator('[data-role="home-tabs"] [data-tab]');
const bringIn = (page: Page) => page.locator('[data-role="home-bring-in"]');
const card = (page: Page) => page.locator('[data-role="strand-card"][data-mode="make"]');

test('a new world opens on the strand alone: no tab head, three doors and the ways in, never a first-steps card; with two elements, Home opened again has both tabs', async ({ page }) => {
  await setupWorld(page);
  // No tab head (1.120.0, R1): an empty world's Home is the strand, asking for its first element.
  await expect(page.locator('[data-role="home-tabs"]')).toHaveCount(0);
  await expectDoorsShut(page);
  await expect(page.locator('[data-role="home-strand"] [data-slot]')).toHaveCount(0);
  // Under them, the ways in from what someone already has: Quiet, the doors the main act.
  await expect(bringIn(page)).toHaveCount(1);
  await expect(bringIn(page)).toContainText('Already have a world file or notes?');
  await expect(bringIn(page).locator('[data-bring-action="file"]')).toHaveText('Bring in a file');
  await expect(bringIn(page).locator('.atlas-btn-primary')).toHaveCount(0);
  // The three ways in their order, the folder only where this browser opens one (the old path's test, kept).
  const folders = await page.evaluate(() => 'showDirectoryPicker' in window);
  expect(await bringIn(page).locator('[data-bring-action]').evaluateAll(els => els.map(e => [e.getAttribute('data-bring-action'), e.textContent])))
    .toEqual([['file', 'Bring in a file'], ...(folders ? [['folder', 'Open a folder']] : []), ['download', 'Download a world']]);
  expect(await cardsDrawn(page), 'no first-steps card, not for a frame').toBe(0);

  // Two elements made (a Character, an Event with no date): no head in this visit.
  await createViaStore(page, 'character', { name: 'Mira' });
  await createViaStore(page, 'event', { name: 'The Founding' });
  await expect(page.locator('[data-role="home-tabs"]')).toHaveCount(0);
  // Home opened again: the world holds more than a strand, so both tabs.
  await page.evaluate(() => {
    const s = (window as any).__atlasTestApi.getState();
    window.location.hash = `#/w/${s.active.worldId}/settings`;
  });
  await expect(page.locator('.atlas-world-home')).toHaveCount(0);
  await goHome(page);
  await expect(tabs(page)).toHaveCount(2);
  expect(await tabs(page).evaluateAll(els => els.map(e => e.getAttribute('data-tab')))).toEqual(['picture', 'strand']);
  // One Character and one Event, no mark: Home opens where they are offered as the first ones (1.144.0).
  await expect(tabs(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-role="strand-first"]')).toContainText('Your world already has The Founding and Mira.');
  // Home's tabs draw a keyboard ring when reached by Tab (`.atlas-home-tab:focus-visible`).
  await tabs(page).first().focus();
  await page.keyboard.press('Tab');
  await expect(tabs(page).nth(1)).toBeFocused();
  expect(await tabs(page).nth(1).evaluate(e => {
    const s = getComputedStyle(e);
    return [e.matches(':focus-visible'), s.outlineStyle, s.outlineWidth, s.outlineOffset];
  })).toEqual([true, 'solid', '2px', '1px']);
  // No longer empty: the ways in under the strand are gone.
  await expect(bringIn(page)).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await cardsDrawn(page), 'no first-steps card once the world holds something').toBe(0);
  await expect(page.locator('[data-role="guide-block"]')).toHaveCount(0);
});

test('+ New under the doors opens New with no type chosen: a name and Enter go to the types, and the one typed there is made', async ({ page }) => {
  await setupWorld(page);
  await page.locator('[data-role="strand-else"]').getByRole('button', { name: '+ New' }).click();
  const dialog = page.locator('[data-modal="create-element"]');
  await expect(dialog.locator('.atlas-create-type-btn.active')).toHaveCount(0);
  await expect(dialog.locator('[data-action="create"]')).toBeDisabled();
  await page.keyboard.type('The brass key');
  await page.keyboard.press('Enter');
  await expect(dialog.locator('input[name="element-type"]')).toBeFocused();
  await page.keyboard.type('object');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__atlasTestApi.getState().data.elements.map((e: any) => [e.type, e.name]))).toEqual([['object', 'The brass key']]);
});

test('an empty world\'s Bring in a file lands in the Data room', async ({ page }) => {
  await setupWorld(page);
  await bringIn(page).locator('[data-bring-action="file"]').click();
  await expect(page).toHaveURL(/\/import$/);
  await goHome(page);
  // Back with nothing brought in: the same Home, its doors and its ways in.
  await expect(page.locator('[data-role="home-tabs"]')).toHaveCount(0);
  await expectDoorsShut(page);
  await expect(bringIn(page)).toHaveCount(1);
  expect(await cardsDrawn(page)).toBe(0);
});

test('an empty world\'s story made on the strand keeps Home on the strand, after the press and after Home is opened again', async ({ page }) => {
  await setupWorld(page);
  await openDoor(page, 'opener');
  await card(page).locator('[data-field="name"]').fill('A Tale');
  await card(page).locator('[data-field="name"]').press('Enter');
  const story = page.locator('[data-role="home-strand"] [data-slot="opener"]');
  await expect(story.locator('.atlas-home-strand-name')).toHaveText('A Tale');
  // The redraw between the make and the mark saw one element and no strand: it must not leave the strand.
  await expect(page.locator('[data-role="home-tabs"]')).toHaveCount(0);
  // The next question is a Character.
  await expect(card(page)).toHaveAttribute('data-card-slot', 'character');
  await page.evaluate(() => {
    const s = (window as any).__atlasTestApi.getState();
    window.location.hash = `#/w/${s.active.worldId}/settings`;
  });
  await expect(page.locator('.atlas-world-home')).toHaveCount(0);
  await goHome(page);
  // The world holds only its strand's story: still the strand alone, still asking.
  await expect(page.locator('[data-role="home-tabs"]')).toHaveCount(0);
  await expect(story.locator('.atlas-home-strand-name')).toHaveText('A Tale');
  await expect(card(page)).toHaveAttribute('data-card-slot', 'character');
});

test('the first Tab offers Skip to the strand while the strand asks; Enter lands on the first door, or in the open card; gone once Home asks nothing', async ({ page }) => {
  await setupWorld(page);
  const skip = page.locator('[data-role="strand-skip"]');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await expect(skip).toHaveText('Skip to how it began');
  await page.keyboard.press('Enter');
  await expect(doors(page).first()).toBeFocused();
  await openDoor(page, 'location');
  await skip.focus();
  await page.keyboard.press('Enter');
  await expect(card(page).locator('[data-field="name"]')).toBeFocused();

  // A world with more than a strand could hold opens on Picture: no asking card, no ways in, no skip.
  await createViaStore(page, 'character', { name: 'Mira' });
  await createViaStore(page, 'character', { name: 'Ilse' });
  await createViaStore(page, 'event', { name: 'The Founding' });
  await page.evaluate(() => {
    const s = (window as any).__atlasTestApi.getState();
    window.location.hash = `#/w/${s.active.worldId}/settings`;
  });
  await expect(page.locator('.atlas-world-home')).toHaveCount(0);
  await goHome(page);
  await expect(tabs(page)).toHaveCount(2);
  await expect(card(page)).toHaveCount(0);
  await expect(skip).toBeHidden();
});
