/** A browser world with a Map on it, for the woods' tests: areas and lines by name, Pins by their spot. */
import { expect, type Page } from './engine';

export type Pt = [x: number, y: number];
export interface Area { name: string; at: Pt[]; line?: boolean; color?: string; subtype?: string }

export const round = (cx: number, cy: number, r: number, n = 16): Pt[] => Array.from({ length: n }, (_, i): Pt => {
  const t = (i / n) * Math.PI * 2, k = r * (1 + 0.12 * Math.sin(3 * t));
  return [Math.round(cx + k * Math.cos(t)), Math.round(cy + k * Math.sin(t))];
});

export interface World { w: string; map: string; zones: Record<string, string>; pinned: string[] }

/** `pins`: a spot and the type of what stands there; `more`: fields of the Map. */
export async function world(page: Page, areas: Area[] = [], sea = false, pins: Array<[x: number, y: number, type: string]> = [], more: Record<string, unknown> = {}): Promise<World> {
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
  await page.locator('input[name="world-name"]').waitFor();
  const where = dialog.locator('input[name="where"][value="browser"]');
  if (await where.count()) await where.check();
  await page.fill('input[name="world-name"]', 'Grey Shoal');
  await dialog.locator('[data-action="pick"]').click();
  await page.waitForFunction(() => { const s = (window as any).__atlasTestApi.getState(); return !!s.active?.worldId && !s.data.loading; });
  return page.evaluate(async ({ areas, sea, pins, more }) => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    const map = await store.createElement('map', { name: 'Saltmere', width: 2000, height: 2000, ...(sea ? { background_color: '#0c2531' } : {}), ...more });
    const zones: Record<string, string> = {}, pinned: string[] = [];
    for (const a of areas) {
      const zone = await store.createZone({ name: a.name, shape: a.line ? 'line' : 'polygon', ...(a.color ? { atlas_color: a.color } : {}), ...(a.subtype ? { subtype: a.subtype } : {}) });
      zones[a.name] = zone.id;
      for (let i = 0; i < a.at.length; i++) await store.createMarker({ name: '', map_id: map.id, zone_id: zone.id, x: a.at[i][0], y: a.at[i][1], order: i });
    }
    for (const [x, y, type] of pins) {
      const el = await store.createElement(type, { name: `The ${type}` });
      pinned.push(el.id);
      await store.createPin({ map_id: map.id, element_id: el.id, element_type: type, x, y });
    }
    const { getState } = await import('/src/core/state.ts' as string);
    api.patchData(await store.listElements());
    return { w: getState().active.worldId as string, map: map.id as string, zones, pinned };
  }, { areas, sea, pins, more });
}

export const canvas = (page: Page) => page.locator('.atlas-map-canvas-container');
/** Until nothing slides any more. */
export const settled = (page: Page) => page.waitForTimeout(350);
export async function openMap(page: Page, { w, map }: { w: string; map: string }): Promise<void> {
  await page.evaluate(async to => { (await import('/src/tabs/right/map-open.ts' as string)).navigateWithMap(to); }, `#/w/${w}/map/${map}`);
  await expect(canvas(page)).toBeVisible();
  await settled(page);
}
