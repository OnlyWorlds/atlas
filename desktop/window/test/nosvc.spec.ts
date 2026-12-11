/*
 * A system with no service (macOS and Linux at rung one): the shell sends the look `no_service` and
 * a rect with no panel (Atlas the window's whole width). The AI part folds to one line at the
 * window's foot, in the panel's own colour, with nothing to press: "Connecting an AI app works only
 * on Windows." No panel is drawn and nothing of the service is said. `missing` (Windows, the
 * program not found) still draws its panel.
 */
import { test, expect } from 'playwright/test';
import { open, text, calls } from './lib';
import { state, world } from './fx';

const W = 1280;
const H = 800;
const noPanel = { x: 0, y: 70, width: W, height: H - 70 - 28, panel_width: 0, scale: 1 };

test('no service: no panel, one line at the foot, Atlas the whole width', async ({ page }) => {
  await open(page, { ...state({ look: 'no_service', door: false, worlds: [world()] }), rect: noPanel }, [], W, H, '#strip .nosvc');
  await page.waitForTimeout(100);

  // the panel is not drawn, and holds nothing
  await expect(page.locator('#panel')).toBeHidden();
  expect(await page.locator('#svc').count()).toBe(0);
  expect(await page.locator('#panel button, #panel a').count()).toBe(0);

  // the one line, exactly, and nothing to press on it
  const line = page.locator('#strip .nosvc');
  await expect(line).toHaveText('Connecting an AI app works only on Windows.');
  expect(await line.locator('a, button').count()).toBe(0);
  expect(await page.locator('#strip a').count()).toBe(0);
  // in the panel's own colour
  const colours = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement).getPropertyValue('--panel').trim();
    const probe = document.createElement('i');
    probe.style.background = root;
    document.body.appendChild(probe);
    const want = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { want, got: getComputedStyle(document.querySelector('#strip .nosvc')!).backgroundColor };
  });
  expect(colours.got).toBe(colours.want);

  // nothing of the service is said, and the open world's name still stands at the right
  const all = await text(page);
  for (const w of ['Service running', 'Service not running', 'Service stopped', 'Service starting', 'Start', 'Connect an AI']) expect(all).not.toContain(w);
  await expect(page.locator('#strip .seg2.r')).toContainText('Moppetopia');

  // the row above Atlas spans the window: Atlas has the panel's width
  const row = await page.locator('#row').boundingBox();
  expect(Math.round(row!.width)).toBe(W);
  const strip = await page.locator('#strip').boundingBox();
  expect(Math.round(strip!.y)).toBe(H - 28);

  // the page asked the service for nothing
  for (const c of ['panel_start', 'panel_connect', 'panel_connect_status', 'panel_record', 'panel_problems']) expect((await calls(page, c)).length, c).toBe(0);
});

test('no service, no world open: the line and "No world open"', async ({ page }) => {
  await open(page, { ...state({ look: 'no_service', door: false, open: null }), rect: noPanel }, [], W, H, '#strip .nosvc');
  await page.waitForTimeout(100);
  await expect(page.locator('#strip .nosvc')).toHaveText('Connecting an AI app works only on Windows.');
  await expect(page.locator('#strip .seg2.r')).toHaveText('No world open');
  await expect(page.locator('#panel')).toBeHidden();
});

test('missing (Windows, the program not found) still draws its panel', async ({ page }) => {
  await open(page, state({ look: 'missing', door: false, reason: { code: 'system', text: 'The system cannot find the file specified.' } }), [], W, H);
  await page.waitForTimeout(100);
  await expect(page.locator('#panel')).toBeVisible();
  await expect(page.locator('#svc')).toBeVisible();
  expect(await page.locator('#strip .nosvc').count()).toBe(0);
});
