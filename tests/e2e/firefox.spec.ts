/**
 * Real Firefox. Until now the only non-Chromium coverage was a
 * Chromium page with `showDirectoryPicker` deleted (tour.spec's
 * "Safari-shaped" boot). These run in the `firefox` and `firefox-private`
 * projects (playwright.config.ts) and nowhere else.
 *
 *   @firefox  the landing offers the tour and says why there is no folder
 *             door; the tour makes its world in browser storage and reaches
 *             the consul beat.
 *   @private  a private window refuses browser storage (getDirectory throws
 *             SecurityError), so the landing says so in one plain line and
 *             offers no door that would stall. Before that fix the tour started
 *             and stopped at its first create with the raw error.
 */
import { test, expect, Page } from './engine';

async function boot(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll().catch(() => {}); });
  await page.goto('/');
  await page.waitForSelector('.atlas-shell');
}

test('@firefox the landing offers the tour, and the tour builds its world in browser storage', async ({ page }) => {
  await boot(page);
  await expect(page.locator('[data-action="start-tour"]')).toBeVisible();
  // No folder picker here: Other ways in never offers a world folder.
  await expect(page.locator('[data-action="other-ways-in"]')).not.toHaveAttribute('title', /folder/);
  await expect(page.locator('.atlas-landing-note')).toContainText('Chrome, Edge or Brave');

  await page.click('[data-action="start-tour"]');
  await page.locator('.atlas-tour-controls button', { hasText: /^Start$/ }).click();
  const bar = page.locator('.atlas-tour-bar');
  await expect(bar).toHaveAttribute('data-tour-step', '2');
  await page.locator('.atlas-worlds-header [data-action="create-local"]').click();
  await page.locator('[data-modal="create-world"] [data-action="pick"]').click();
  await expect(bar).toHaveAttribute('data-tour-step', '3');
  await page.locator('[data-action="create-element"]').click();
  await page.locator('.atlas-modal-overlay button', { hasText: /^Create$/ }).click();
  await expect(page.locator('.atlas-element-name').first()).toContainText('The Consul');
});

test('@firefox the landing starts a world in this browser, and other ways in has no folder door', async ({ page }) => {
  await boot(page);
  // The landing is the front door for 1.17's worlds on Firefox (contract §8).
  await expect(page.locator('[data-action="start-world"]')).toBeVisible();
  await page.click('[data-action="other-ways-in"]');
  const chooser = page.locator('[data-modal="add-world"]');
  await expect(chooser.locator('[data-choice="open-file"]')).toBeVisible();
  await expect(chooser.locator('[data-choice="open-folder"]')).toHaveCount(0);
  // Every line true for this browser (found by own eyes): no folder here.
  await expect(chooser.locator('[data-choice="create-local"] .atlas-add-world-text')).toContainText('in this browser');
  await expect(chooser.locator('[data-choice="create-local"] .atlas-add-world-text')).not.toContainText('folder');
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);

  await page.click('[data-action="start-world"]');
  const dialog = page.locator('[data-modal="create-world"]');
  await expect(dialog.locator('[data-role="where-browser"]')).toHaveText('It lives in this browser, and clearing its data removes it. You can download it as one file any time.');
  await expect(dialog.locator('input[name="where"]')).toHaveCount(0);
  await dialog.locator('input[name="world-name"]').fill('Fox World');
  await dialog.locator('[data-action="pick"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
  const where = await page.evaluate(() => {
    const s = (window as any).__atlasTestApi.getState();
    return s.registry.worlds.find((w: any) => w.name === 'Fox World')?.where ?? null;
  });
  expect(where).toBe('browser');
});

test('@private a private window says why there is no tour, and offers no door that would stall', async ({ page }) => {
  await page.goto('/');
  await page.waitForSelector('.atlas-shell');
  await expect(page.locator('.atlas-landing-note')).toContainText('does not allow browser storage, so no world can be kept here');
  await expect(page.locator('[data-action="start-tour"]')).toHaveCount(0);
  // 1.17: every landing door needs browser storage here, so none is offered.
  await expect(page.locator('[data-action="start-world"]')).toHaveCount(0);
  await expect(page.locator('[data-action="other-ways-in"]')).toHaveCount(0);
  // Any other door into the tour refuses with the same line.
  const refused = await page.evaluate(async () => {
    const engine = await import('/src/tour/tour-engine.ts');
    try { await (engine as any).launchTour(); return 'started'; } catch (e) { return String((e as Error).message); }
  });
  expect(refused).toContain('does not allow browser storage, so no world can be kept here');
});

test('@private a world handed over in a link is not opened there, and one press copies the link for a normal window', async ({ page }) => {
  // The clipboard is a stand-in: what the press writes is what is read.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { (window as any).__copied = t; } } });
  });
  await page.goto('/#/take/UEsDBAoAAAAA');
  const toast = page.locator('.ow-toast', { hasText: 'the one in this link was not opened' });
  await expect(toast).toBeVisible();
  expect(new URL(page.url()).hash).toBe('#/');
  await toast.getByRole('button', { name: 'Copy the link' }).click();
  expect(await page.evaluate(() => (window as any).__copied)).toBe(`${new URL(page.url()).origin}/#/take/UEsDBAoAAAAA`);
  await expect(page.locator('.ow-toast', { hasText: 'Paste it into a normal window' })).toBeVisible();
});
