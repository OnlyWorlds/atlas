/** Notes and another app's export brought to "Bring in a file, notes or JSON", with no world yet: each is told what it is and what one can do with it (1.162.0). */
import { test, expect, type Page } from './engine';
import { strToU8, zipSync } from 'fflate';

const error = (page: Page) => page.locator('[data-role="error"]');
const NOTES = 'These are notes, not a world yet. You can paste them into a new world as a story, or copy our prompt and give both to an AI.';

for (const tag of ['', ' @firefox']) test(`a page of notes, an export and a broken JSON, from a phone${tag}`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/import');
  const input = page.locator('.atlas-import-drop [data-role="file"]');
  await input.waitFor({ state: 'attached' });
  const bring = (name: string, mimeType: string, buffer: Uint8Array) => input.setInputFiles({ name, mimeType, buffer: Buffer.from(buffer) });

  await bring('greywater.md', 'text/markdown', strToU8('# Greywater\n\nMarit keeps the light.'));
  await expect(error(page)).toHaveText(NOTES);
  await expect(error(page)).toHaveClass(/is-kind/);
  await expect(error(page)).toBeInViewport({ ratio: 1 });
  await expect(error(page).getByRole('button', { name: 'copy our prompt' })).toBeVisible();
  const box = (await error(page).boundingBox())!;
  expect(box.x >= 0 && box.x + box.width <= 390).toBe(true);

  await bring('quay.zip', 'application/zip', zipSync({ 'info.json': strToU8('{}'), 'campaign.json': strToU8('{}'), 'characters/a_1.json': strToU8('{}') }));
  await expect(error(page)).toHaveText("This looks like a Kanka export. Atlas can't open it yet; here's how it becomes a world.");
  await expect(error(page).getByRole('link', { name: "here's how it becomes a world" })).toHaveAttribute('href', /^https:\/\/docs\.onlyworlds\.com\//);

  await bring('world.json', 'application/json', strToU8('{"Character": [{"name": "A",}]}'));
  await expect(error(page)).toContainText("isn't valid JSON");
  await expect(error(page)).not.toHaveClass(/is-kind/);

  const paste = page.locator('[data-role="paste"]');
  await paste.fill('Marit keeps the light at Greywater.');
  await expect(page.locator('[data-role="live"]')).toHaveText(NOTES);
  await expect(paste).not.toHaveClass(/is-invalid/);
});
