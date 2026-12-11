/*
 * The ring beside "OnlyWorlds" in the top bar stands for the service. On a system with none
 * (`no_service`, macOS and Linux at rung one) it is not drawn; under every other look it is, as on
 * Windows today. "OnlyWorlds" and the open world's name stand in the bar either way.
 */
import { test, expect } from 'playwright/test';
import { open } from './lib';
import { state, world } from './fx';

const W = 1280;
const H = 800;
const noPanel = { x: 0, y: 70, width: W, height: H - 70 - 28, panel_width: 0, scale: 1 };

test('no service: no ring, the name and the world as before', async ({ page }) => {
  await open(page, { ...state({ look: 'no_service', door: false, worlds: [world()] }), rect: noPanel }, [], W, H, '#strip .nosvc');
  await page.waitForTimeout(100);
  expect(await page.locator('#bar .logo').count()).toBe(0);
  await expect(page.locator('#bar .app')).toHaveText('OnlyWorlds');
  await expect(page.locator('#bar .wn')).toHaveText('Moppetopia');
});

const looks: Array<{ look: string; door?: boolean; reason?: { code: string; text: string | null } }> = [
  { look: 'on' },
  { look: 'stopped' },
  { look: 'starting', door: false },
  { look: 'not_running', door: false },
  { look: 'missing', door: false, reason: { code: 'system', text: 'The system cannot find the file specified.' } },
  { look: 'failed', door: false, reason: { code: 'not_ours', text: null } },
];

for (const l of looks) {
  test(`${l.look}: the ring is drawn beside the name`, async ({ page }) => {
    await open(page, state({ look: l.look, door: l.door, reason: l.reason ?? null }), [], W, H, '#bar .app');
    await page.waitForTimeout(100);
    const ring = page.locator('#bar .app .logo');
    expect(await ring.count()).toBe(1);
    await expect(ring).toBeVisible();
    await expect(page.locator('#bar .app')).toHaveText('OnlyWorlds');
    await expect(page.locator('#bar .wn')).toHaveText('Moppetopia');
  });
}
