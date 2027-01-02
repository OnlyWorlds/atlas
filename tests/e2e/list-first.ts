/**
 * The bare address opens the last world (1.182.0, `core/last-place.ts`). A test about the list itself, or about opening
 * a world by its row, begins without one: nobody was anywhere.
 */
import type { BrowserContext } from '@playwright/test';

export const listFirst = (context: BrowserContext): Promise<void> => context.addInitScript(() => {
  try {
    localStorage.removeItem('atlas_last_place_v1');
    const reg = JSON.parse(localStorage.getItem('atlas_worlds_registry') ?? 'null');
    if (!reg?.active_world_id) return;
    delete reg.active_world_id;
    localStorage.setItem('atlas_worlds_registry', JSON.stringify(reg));
  } catch { /* no storage on this page */ }
});
