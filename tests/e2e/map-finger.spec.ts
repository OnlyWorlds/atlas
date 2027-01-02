/**
 * A finger on the map, by Chromium's real touches: a swipe moves the map wherever it begins, on a pin too, and leaves every
 * pin where it was; a pin held until its ring shows goes along with the finger; a tap still opens it.
 */
import { test, expect, type Page } from '@playwright/test';
import { addWorld } from './add-world';

test.use({ viewport: { width: 390, height: 664 }, hasTouch: true });

async function croft(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    api.setNextDirectory(await root.getDirectoryHandle('finger-root', { create: true }));
    await api.setupHomeFolder();
  });
  await addWorld(page, 'create-local');
  await page.fill('input[name="world-name"]', 'Skerrow');
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi.getState().active));
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi, store = api.getActiveStore();
    const map = await store.createElement('map', { name: 'Skerrow valley', width: 2000, height: 2000 });
    for (const [name, x, y] of [['Mill Cottage', 1000, 1000], ['Keld Head', 1000, 1250]] as const) {
      const loc = await store.createElement('location', { name });
      await store.createPin({ map_id: map.id, element_id: loc.id, element_type: 'location', x, y });
    }
    api.patchData(await store.listElements());
    window.location.hash = `#/w/${api.getState().active.worldId}/map/${map.id}`;
  });
  await page.evaluate(async () => { (await import('/src/layout/narrow-layout.ts' as string)).openDrawer('right'); });
  await expect(page.locator('img.leaflet-marker-icon')).toHaveCount(2);
  for (let i = 0; i < 3; i++) { await page.waitForTimeout(400); await page.evaluate(() => (document.querySelector('.leaflet-control-zoom-in') as HTMLElement).click()); }
  await page.waitForTimeout(700);
}
const pins = (page: Page) => page.evaluate(async () => (await (window as any).__atlasTestApi.getActiveStore().listElements('pin')).map((p: any) => [p.x, p.y]).sort());
const mapY = (page: Page) => page.evaluate(() => (document.querySelector('.leaflet-map-pane') as any)._leaflet_pos.y as number);
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, at: Array<[number, number]>) => cdp.send('Input.dispatchTouchEvent' as never, { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) } as never).then(() => {});
  return {
    down: (x: number, y: number) => send('touchStart', [[x, y]]), up: () => send('touchEnd', []),
    slide: async (x: number, y: number, dy: number) => { for (let i = 1; i <= 10; i++) { await send('touchMove', [[x, y + dy * i / 10]]); await page.waitForTimeout(12); } },
  };
}
const pin = async (page: Page) => { const b = (await page.locator('img.leaflet-marker-icon[alt*="Mill Cottage"]').boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const; };

test('a swipe begun on a pin, or beside it, moves the map and no pin', async ({ page }) => {
  await croft(page);
  const hand = await finger(page), were = await pins(page);
  for (const beside of [0, 22, 30]) {
    const [x, y] = await pin(page), from = await mapY(page), way = beside === 22 ? -1 : 1;
    await hand.down(x + beside, y); await hand.slide(x + beside, y, 120 * way); await hand.up();
    await page.waitForTimeout(700);
    expect(await pins(page), `${beside} px beside`).toEqual(were);
    expect((await mapY(page) - from) * way, `${beside} px beside`).toBeGreaterThan(80);
  }
});

test('a pin held until its ring shows goes with the finger, and the map stays', async ({ page }) => {
  await croft(page);
  const hand = await finger(page), were = await pins(page), [x, y] = await pin(page), from = await mapY(page);
  await hand.down(x, y);
  await expect(page.locator('.leaflet-marker-icon.is-lifted')).toHaveCount(1);
  await hand.slide(x, y, -90); await hand.up();
  await expect(page.locator('.leaflet-marker-icon.is-lifted')).toHaveCount(0);
  await expect.poll(() => pins(page)).not.toEqual(were);
  expect(await mapY(page)).toBe(from);
  const now = await pins(page);
  for (const [i, p] of now.entries()) expect(Math.abs(p[0] - were[i][0])).toBeLessThanOrEqual(2); // straight up, to a rounding
  // The next swipe is the map's again, and the pin stays where it was put.
  const [x2, y2] = await pin(page);
  await hand.down(x2, y2); await hand.slide(x2, y2, 100); await hand.up();
  await page.waitForTimeout(700);
  expect(await pins(page)).toEqual(now);
  expect(await mapY(page) - from).toBeGreaterThan(60);
});

test('a tap on a pin still opens its Location, and a mouse still drags it at once', async ({ page }) => {
  await croft(page);
  const were = await pins(page), [x, y] = await pin(page);
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 40, { steps: 5 }); await page.mouse.up();
  await expect.poll(() => pins(page)).not.toEqual(were);
  const [tx, ty] = await pin(page);
  await page.touchscreen.tap(tx, ty);
  await expect.poll(() => page.url()).toContain('/element/');
});
