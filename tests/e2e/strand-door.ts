import { expect, type Locator, type Page } from '@playwright/test';

/** The three ways to begin an empty world: doors, none of them open (1.153.0). */
export const doors = (page: Page): Locator => page.locator('[data-role="strand-doors"] button');

/** Nothing chosen yet: three doors and no card. */
export async function expectDoorsShut(page: Page): Promise<void> {
  await expect(doors(page)).toHaveCount(3);
  await expect(page.locator('[data-role="strand-doors"] [aria-expanded="true"]')).toHaveCount(0);
  await expect(page.locator('[data-role="strand-card"]')).toHaveCount(0);
}

/** A new world's first press: that door's card, the caret in its first field: a story's text, the others' Name. */
export async function openDoor(page: Page, slot: 'opener' | 'character' | 'location'): Promise<void> {
  await page.locator(`[data-strand-key="start:${slot}"]`).click();
  const card = page.locator(`[data-role="strand-card"][data-mode="make"][data-card-slot="${slot}"]`);
  await expect(card.locator(`[data-field="${slot === 'opener' ? 'text' : 'name'}"]`)).toBeFocused();
}
