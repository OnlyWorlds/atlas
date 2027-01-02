/**
 * "Add a world" above the list of worlds, then one row of its chooser: how a person adds one.
 * In the tour the same button opens the tour's own Create a world, so a tour spec presses `ADD_WORLD` alone.
 */
import type { Page } from '@playwright/test';
import type { AddWorldAction } from '../../src/setup/world-doors';

export const ADD_WORLD = '.atlas-worlds-header [data-action="add-world"]';

/** Press "Add a world", then the row `way`. */
export async function addWorld(page: Page, way: AddWorldAction): Promise<void> {
  await page.locator(ADD_WORLD).click();
  await page.locator(`[data-modal="add-world"] [data-choice="${way}"]`).click();
}
