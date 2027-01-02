/**
 * 2026-12-20: a page keel refuses as too large says which block weighs most and how to
 * lighten it, with keel's own figures. Keel is routed: every read answers empty,
 * every element write is refused, and the sharing POST answers keel's own 400 for
 * a payload over its limit, so nothing here reaches a real server.
 */
import { test, expect, type Page } from '@playwright/test';
import { addWorld } from './add-world';

const V2 = 'https://www.onlyworlds.com/api/v2';
const SHARING = 'https://www.onlyworlds.com/api/sharing';
const SERVER_WORLD = '44444444-5555-4666-8777-888888883251';
const AT = '2026-12-20T00:00:00.000Z';

async function setupOnlineWorld(page: Page) {
  await page.route(`${V2}/**`, async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname.replace('/api/v2', '');
    if (req.method() !== 'GET') return route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'routed', type: 'api_error' } } });
    if (p === '/world' || p === '/world/') return route.fulfill({ json: { id: SERVER_WORLD, name: 'weights', updated_at: AT } });
    if (p === '/members' || p === '/members/') return route.fulfill({ status: 403, json: { error: { code: 'forbidden', message: 'routed', type: 'permission_error' } } });
    return route.fulfill({ json: { data: [], has_more: false, next_cursor: null } });
  });
  await page.route(`${SHARING}/**`, route => route.fulfill({
    status: 400,
    json: { error: { code: 'payload_too_large', detail: 'Payload is 300897 bytes; the limit is 262144 bytes.' } },
  }));
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.waitForSelector('.atlas-shell');
  await page.evaluate(async () => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    api.setNextDirectory(await root.getDirectoryHandle('share-weight-root', { create: true }));
  });
  await page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
  await addWorld(page, 'create-local');
  await page.fill('input[name="world-name"]', 'weights');
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
  // A card heavy enough to carry the page: Gelon with a long description, as a pull leaves him.
  await page.evaluate(async (at) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    await store.createElementVerbatim('character', {
      id: '0193f2c4-0000-7000-8000-000000003251', type: 'character', name: 'Gelon',
      description: 'Hipparch of all the Geloan horse. '.repeat(9000), local_updated_at: at, server_updated_at: at,
    });
    api.patchData(await store.listElements());
  }, AT);
  await page.evaluate((sid) => {
    const reg = JSON.parse(localStorage.getItem('atlas_worlds_registry')!);
    reg.worlds[0].state = 'api-linked';
    reg.worlds[0].api = { world_id: sid, api_key: 'ow_w_' + 'K'.repeat(32) };
    reg.pin = '4242';
    localStorage.setItem('atlas_worlds_registry', JSON.stringify(reg));
  }, SERVER_WORLD);
  await page.reload();
  await page.waitForSelector('.atlas-shell');
}

test('a page over the publish limit names its heaviest block and what to drop (2026-12-20)', async ({ page }) => {
  await setupOnlineWorld(page);
  await page.click('.atlas-room-nav-btn[data-room="share"]');
  await page.click('button.atlas-share-new');
  await page.locator('.atlas-share-block-add-btn', { hasText: 'Element' }).click();
  await page.locator('[data-role="picker-search"]').fill('Gelon');
  await page.locator('.atlas-picker-row', { hasText: 'Gelon' }).first().click();
  await expect(page.locator('.atlas-share-blocks, .atlas-share-detail').getByText('Hipparch of all the Geloan horse').first()).toBeVisible();
  const publish = page.locator('[data-action="publish"]');
  if (!(await publish.isVisible())) await page.click('.atlas-share-meta-summary');
  await page.locator('input.atlas-share-slug').fill('gelon-weight');
  await publish.click();
  const toast = page.locator('.ow-toast', { hasText: 'a published page can be up to' });
  await expect(toast).toContainText('This page is 294 KB, and a published page can be up to 256 KB.');
  await expect(toast).toContainText('Most of it is the card for Gelon (');
  await expect(toast).toContainText('show fewer of its fields');
  await expect(page.locator('.ow-toast', { hasText: 'Remove some blocks' })).toHaveCount(0);
});
