/**
 * Phase 3 — Make-Online modal UI surface.
 *
 * Verifies the modal opens from settings, has both routes (create + link),
 * tab switching works, validation surfaces inline. Full network flow runs
 * in Titus's manual smoke (Bout I); see also the make-online vitest
 * integration tests for the underlying helpers.
 */

import { test, expect, Page } from '@playwright/test';
import { ADD_WORLD, addWorld } from './add-world';

async function freshBoot(page: Page) {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => {
    await (window as any).__atlasTestApi.resetAll();
  });
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.waitForSelector('.atlas-shell');
}

async function setupAtlasRoot(page: Page, dirName: string = 'make-online-root') {
  await page.evaluate(async (name) => {
    const api = (window as any).__atlasTestApi;
    const root = await navigator.storage.getDirectory();
    const sub = await root.getDirectoryHandle(name, { create: true });
    api.setNextDirectory(sub);
  }, dirName);
  await page.evaluate(() => (window as any).__atlasTestApi.setupHomeFolder());
  await page.waitForSelector(ADD_WORLD);
}

/**
 * After a reload the world in the address opens on its own, and a press
 * that lands first is replaced when it does (Settings opened before it gives
 * way to the world's Home). The elements search shows before the world is
 * open, so this waits for the world itself.
 */
async function worldInAddressOpen(page: Page) {
  await page.waitForFunction(() => {
    const active = (window as any).__atlasTestApi?.getState().active;
    return !!active && location.hash.includes(active.worldId);
  });
}

async function createLocalWorld(page: Page, name: string) {
  await addWorld(page, 'create-local');
  await page.fill('input[name="world-name"]', name);
  await page.click('[data-modal="create-world"] [data-action="pick"]');
  // Creating a local world flips the sidebar to elements mode automatically,
  // so wait for the elements body rather than a worlds-list row.
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await freshBoot(page);
});

test('Make Online button is shown in settings for a local-only world', async ({ page }) => {
  await setupAtlasRoot(page);
  await createLocalWorld(page, 'Sandbox');
  await page.click('[data-action="open-settings"]');
  await page.click('[data-settings-tab="world"]');
  await expect(page.locator('[data-action="make-online"]')).toBeVisible();
});

test('Make Online modal opens with both route tabs', async ({ page }) => {
  await setupAtlasRoot(page);
  await createLocalWorld(page, 'Sandbox');
  await page.click('[data-action="open-settings"]');
  await page.click('[data-settings-tab="world"]');
  await page.click('[data-action="make-online"]');

  await expect(page.locator('[data-modal="make-online"]')).toBeVisible();
  await expect(page.locator('[data-route-tab="create"]')).toBeVisible();
  await expect(page.locator('[data-route-tab="link"]')).toBeVisible();
  // Default pane is "create new".
  await expect(page.locator('[data-route-tab="create"]')).toHaveClass(/active/);
  await expect(page.locator('[data-route-pane="create"]')).toBeVisible();
  await expect(page.locator('[data-route-pane="link"]')).toBeHidden();
  // No account yet: where to make one and set its PIN.
  const noAccount = page.locator('[data-route-pane="create"] [data-role="no-account"]');
  await expect(noAccount.locator('a[data-link="signup"]')).toHaveAttribute('href', 'https://www.onlyworlds.com/accounts/signup/');
  await expect(noAccount.locator('a[data-link="set-pin"]')).toHaveAttribute('href', 'https://www.onlyworlds.com/account/settings/pin');

  // Display name defaults to the world's name.
  await expect(page.locator('input[name="create-name"]')).toHaveValue('Sandbox');
});

// The journey's A7: signed in, the account makes the world, so Make online
// asks no email and says whose account; the PIN alone goes with it.
test('Signed in, Make online asks only the PIN and makes the world on the account', async ({ page }) => {
  const V2 = 'https://www.onlyworlds.com/api/v2';
  let made: unknown = null;
  await page.route(`${V2}/**`, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v2', '');
    if (path === '/account/worlds' && req.method() === 'POST') {
      made = req.postDataJSON();
      return route.fulfill({ status: 201, json: { id: '0e2e0000-0000-4000-8000-0000000000a7', name: 'Sandbox', key: 'ow_w_' + 'a'.repeat(40) } });
    }
    if (path === '/account') return route.fulfill({ json: { username: 'e2e-member', email: null } });
    return route.fulfill({ json: { data: [] } });
  });
  await setupAtlasRoot(page);
  await createLocalWorld(page, 'Sandbox');
  await page.evaluate(() => {
    const reg = JSON.parse(localStorage.getItem('atlas_worlds_registry')!);
    reg.account_token = 'ow_a_' + 'e'.repeat(40);
    reg.account_username = 'e2e-member';
    localStorage.setItem('atlas_worlds_registry', JSON.stringify(reg));
  });
  await page.reload();
  await page.waitForSelector('.atlas-shell');
  await worldInAddressOpen(page);
  await page.click('[data-action="open-settings"]');
  await page.click('[data-settings-tab="world"]');
  await page.click('[data-action="make-online"]');
  const pane = page.locator('[data-route-pane="create"]');
  await expect(pane).toBeVisible();
  await expect(pane.locator('input[name="create-email"]')).toHaveCount(0);
  await expect(pane.locator('[data-role="no-account"]')).toHaveCount(0);
  await expect(pane.locator('[data-role="signed-in"]')).toContainText('e2e-member');
  // The PIN's reason sits under its field, said once (2026-10-22).
  await expect(pane.getByText("The account PIN lets Atlas upload the world's contents.")).toHaveCount(1);
  await expect(page.locator('[data-route-pane="link"] label', { has: page.locator('input[name="link-pin"]') }))
    .toContainText('PIN, or a seat secret');
  await pane.locator('input[name="create-pin"]').fill('1234');
  await pane.locator('[data-action="create-submit"]').click();
  await expect(page.locator('[data-modal="make-online"]')).toHaveCount(0, { timeout: 15_000 });
  // The PIN goes with the create, so keel checks it before the world exists.
  expect(made).toEqual(expect.objectContaining({ name: 'Sandbox', pin: '1234' }));
});

// A copied world (Explore Moppetopia, a linked world's file) carries keel's
// stamps and ids another world holds: Create new says so, the toast carries
// the fix, and Settings, already open under it, offers Give them new ids at
// once (the button used to wait for the element list's next reload).
test('Create new on a copy whose ids keel refuses: the fix on the toast and in Settings at once', async ({ page }) => {
  const V2 = 'https://www.onlyworlds.com/api/v2';
  await page.route(`${V2}/**`, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v2', '');
    if (path === '/account/worlds' && req.method() === 'POST') {
      return route.fulfill({ status: 201, json: { id: '0e2e0000-0000-4000-8000-0000000000c9', name: 'Copy', key: 'ow_w_' + 'c'.repeat(40) } });
    }
    if (path === '/account') return route.fulfill({ json: { username: 'e2e-member', email: null } });
    if (path === '/world') return route.fulfill({ json: { id: '0e2e0000-0000-4000-8000-0000000000c9', name: 'Copy', updated_at: '2026-11-07T00:00:00.000Z' } });
    if (path === '/bulk' && req.method() === 'POST') {
      const body = req.postDataJSON() as { items: Array<{ element: { id: string } }>; atomic?: boolean; create_only?: boolean };
      // keel reads `items`, `atomic` and `create_only` and refuses any other name with 422 (keel's body rule).
      const unknown = Object.keys(body).filter(k => !['items', 'atomic', 'create_only'].includes(k));
      if (unknown.length) return route.fulfill({ status: 422, json: { error: { type: 'invalid_request', code: 'invalid_request', message: `Unknown keys ${unknown.join(', ')}.`, param: null } } });
      // Every id here lives in another world: create_only or not, each slot is that 409.
      return route.fulfill({
        status: 207,
        json: { errors: true, items: body.items.map(it => ({ status: 409, id: it.element.id, error: { code: 'id_conflict', message: 'This id already exists in another world: a copied world folder needs fresh ids.', param: 'id' } })) },
      });
    }
    if (/^\/(character|location)\/[0-9a-f-]+\/?$/.test(path)) return route.fulfill({ status: 404, json: { error: { code: 'not_found' } } });
    return route.fulfill({ json: { data: [] } });
  });
  await setupAtlasRoot(page);
  await createLocalWorld(page, 'Copy');
  await page.evaluate(async () => {
    const store = (window as any).__atlasTestApi.getActiveStore();
    const L = await store.createElement('location', { name: 'Rivendell' });
    const C = await store.createElement('character', { name: 'Elrond', location: L.id });
    await store.stampServerUpdatedAt(L.id, 'location', '2026-01-01T00:00:00.000Z');
    await store.stampServerUpdatedAt(C.id, 'character', '2026-01-01T00:00:00.000Z');
    const reg = JSON.parse(localStorage.getItem('atlas_worlds_registry')!);
    reg.account_token = 'ow_a_' + 'e'.repeat(40);
    reg.account_username = 'e2e-member';
    localStorage.setItem('atlas_worlds_registry', JSON.stringify(reg));
  });
  // The stamps load into memory as a copied world's do.
  await page.reload();
  await page.waitForSelector('.atlas-shell');
  await worldInAddressOpen(page);
  await page.click('[data-action="open-settings"]');
  await page.click('[data-settings-tab="world"]');
  await page.click('[data-action="make-online"]');
  const pane = page.locator('[data-route-pane="create"]');
  await pane.locator('input[name="create-pin"]').fill('1234');
  await pane.locator('[data-action="create-submit"]').click();
  await expect(page.locator('[data-modal="make-online"]')).toHaveCount(0, { timeout: 15_000 });
  const toast = page.locator('.ow-toast', { hasText: 'already belong to another OnlyWorlds world' });
  await expect(toast).toContainText('Settings, under This world, can give them new ids');
  await expect(toast.getByRole('button', { name: 'Give new ids' })).toBeVisible();
  // Settings stayed open under the modal: the row is there now, not after a reload.
  await expect(page.locator('[data-role="foreign-ids"]')).toBeVisible({ timeout: 5_000 });
  // From another tab, the toast's button lands on it.
  await page.click('[data-settings-tab="general"]');
  await expect(page.locator('[data-action="give-new-ids"]')).toHaveCount(0);
  await toast.getByRole('button', { name: 'Give new ids' }).click();
  await expect(page.locator('[data-action="give-new-ids"]')).toHaveText('Give them new ids');
});

// A file another tool wrote can hold 2.5 in a whole-number field, which keel stores cut (conv. 200):
// the element is never sent, and the toast and Settings name the field and its value.
test('Create new holds an element whose whole-number field holds 2.5, and names it', async ({ page }) => {
  const V2 = 'https://www.onlyworlds.com/api/v2';
  const sent: string[] = [];
  await page.route(`${V2}/**`, async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v2', '');
    // Stamped at keel's own now, as keel does: a stamp older than the edit reads as a change still waiting.
    const at = new Date().toISOString();
    if (path === '/account/worlds' && req.method() === 'POST') {
      return route.fulfill({ status: 201, json: { id: '0e2e0000-0000-4000-8000-0000000000d9', name: 'Kinds', key: 'ow_w_' + 'd'.repeat(40) } });
    }
    if (path === '/account') return route.fulfill({ json: { username: 'e2e-member', email: null } });
    if (path === '/world') return route.fulfill({ json: { id: '0e2e0000-0000-4000-8000-0000000000d9', name: 'Kinds', updated_at: at } });
    if (path === '/bulk' && req.method() === 'POST') {
      const body = req.postDataJSON() as { items: Array<{ element: { id: string; name?: string } }> };
      for (const it of body.items) sent.push(it.element.name ?? it.element.id);
      return route.fulfill({ json: { errors: false, items: body.items.map(it => ({ status: 201, id: it.element.id, created_at: at, updated_at: at })) } });
    }
    if (req.method() !== 'GET') {
      const el = (req.postDataJSON?.() ?? {}) as { id?: string; name?: string };
      sent.push(el.name ?? el.id ?? path);
      return route.fulfill({ status: req.method() === 'POST' ? 201 : 200, json: { ...el, id: el.id ?? path.split('/').filter(Boolean)[1], created_at: at, updated_at: at } });
    }
    return route.fulfill({ json: { data: [] } });
  });
  await setupAtlasRoot(page);
  await createLocalWorld(page, 'Kinds');
  await page.evaluate(async () => {
    const store = (window as any).__atlasTestApi.getActiveStore();
    await store.createElement('location', { name: 'Rivendell' });
    await store.createElement('location', { name: 'Lorien' });
    // As another tool would write it: the store keeps what it is given.
    await store.createElement('character', { name: 'Elrond', birth_date: 2.5 });
    const reg = JSON.parse(localStorage.getItem('atlas_worlds_registry')!);
    reg.account_token = 'ow_a_' + 'e'.repeat(40);
    reg.account_username = 'e2e-member';
    localStorage.setItem('atlas_worlds_registry', JSON.stringify(reg));
  });
  await page.reload();
  await page.waitForSelector('.atlas-shell');
  await worldInAddressOpen(page);
  await page.click('[data-action="open-settings"]');
  await page.click('[data-settings-tab="world"]');
  await page.click('[data-action="make-online"]');
  const pane = page.locator('[data-route-pane="create"]');
  await pane.locator('input[name="create-pin"]').fill('1234');
  await pane.locator('[data-action="create-submit"]').click();
  await expect(page.locator('[data-modal="make-online"]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.ow-toast', { hasText: 'Kinds is online.' })).toContainText('1 element was not sent: a field that takes only a whole number holds something else (birth date 2.5)');
  const issues = page.locator('.atlas-settings-issue-line');
  await expect(issues.filter({ hasText: 'Its birth date field holds 2.5' })).toBeVisible({ timeout: 5_000 });
  await expect(issues).toHaveCount(1);
  expect(sent.sort()).toEqual(['Lorien', 'Rivendell']);
});

test('Tab switching toggles the active route pane', async ({ page }) => {
  await setupAtlasRoot(page);
  await createLocalWorld(page, 'Sandbox');
  await page.click('[data-action="open-settings"]');
  await page.click('[data-settings-tab="world"]');
  await page.click('[data-action="make-online"]');

  await page.click('[data-route-tab="link"]');
  await expect(page.locator('[data-route-tab="link"]')).toHaveClass(/active/);
  await expect(page.locator('[data-route-tab="create"]')).not.toHaveClass(/active/);
  await expect(page.locator('[data-route-pane="link"]')).toBeVisible();
  await expect(page.locator('[data-route-pane="create"]')).toBeHidden();

  // Link route has the policy radios.
  await expect(page.locator('input[name="link-policy"][value="b"]')).toBeChecked();
  await expect(page.locator('input[name="link-policy"][value="c"]')).not.toBeChecked();
});

test('Cancel button closes the modal without side-effects', async ({ page }) => {
  await setupAtlasRoot(page);
  await createLocalWorld(page, 'Sandbox');
  await page.click('[data-action="open-settings"]');
  await page.click('[data-settings-tab="world"]');
  await page.click('[data-action="make-online"]');

  // Two cancel buttons (one per pane); the visible pane's button is what we click.
  await page.locator('[data-route-pane="create"] [data-action="cancel"]').click();
  await expect(page.locator('[data-modal="make-online"]')).toHaveCount(0);
});

test('Link route requires api key and pin', async ({ page }) => {
  await setupAtlasRoot(page);
  await createLocalWorld(page, 'Sandbox');
  await page.click('[data-action="open-settings"]');
  await page.click('[data-settings-tab="world"]');
  await page.click('[data-action="make-online"]');
  await page.click('[data-route-tab="link"]');

  // Both fields empty → click submit → inline error.
  await page.fill('input[name="link-pin"]', '');
  await page.click('[data-action="link-submit"]');
  await expect(page.locator('[data-role="link-error"]')).toBeVisible();
  await expect(page.locator('[data-role="link-error"]')).toContainText(/api key/i);
});

test('Make Online button is hidden for an already-api-linked world', async ({ page }) => {
  // Create a local world, then mark it api-linked in the registry (no real
  // server attach — we just want the UI branch). This is a UI-only assertion.
  await setupAtlasRoot(page);
  await createLocalWorld(page, 'Already Online');
  await page.evaluate(() => {
    const raw = localStorage.getItem('atlas_worlds_registry')!;
    const reg = JSON.parse(raw);
    reg.worlds[0].state = 'api-linked';
    reg.worlds[0].api = { world_id: 'fake-server-id', api_key: 'fake-key' };
    localStorage.setItem('atlas_worlds_registry', JSON.stringify(reg));
  });
  await page.reload();
  await page.waitForSelector('.atlas-shell');
  // The world was left active (in elements mode) before reload, and that
  // state persists across reload — swap back to worlds mode first,
  // then re-open the world via its row.
  await expect(page.locator('[data-role="elements-search"]')).toBeVisible();
  await page.click('.atlas-mode-btn[data-action="mode-worlds"]');
  await page.click('.atlas-row[data-world-id]:has-text("Already Online")');
  // Now go to settings → World tab. Make-online is hidden for api-linked worlds.
  await page.click('[data-action="open-settings"]');
  await page.click('[data-settings-tab="world"]');
  await expect(page.locator('[data-action="make-online"]')).toHaveCount(0);
});
