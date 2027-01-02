/**
 * Coming back (Atlas 1.182.0): the bare address opens the last world where somebody left off; a question left for next
 * time has Home first; a link outranks it; a world that is gone says so, and one that waits for a press offers it. With
 * it, two things out of the same stranger's two evenings: every window closes by a press one can see and by Back, the
 * page under it standing, and Home's picture is in sight once it was asked for.
 */
import { test, expect, type Page } from './engine';

const C = '0192a000-0000-7000-8000-000000a00031';
const E = '0192a000-0000-7000-8000-000000a00011';
const L = '0192a000-0000-7000-8000-000000a00021';
const MINE = 'atlas_last_place_v1';

async function world(page: Page): Promise<string> {
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await page.goto('/');
  await page.getByRole('button', { name: 'Create a world' }).first().click();
  const dialog = page.locator('[data-modal="create-world"]');
  await dialog.locator('input[name="world-name"]').fill('Roggeplaat');
  const where = dialog.locator('input[name="where"][value="browser"]');
  if (await where.count()) await where.check();
  await dialog.locator('[data-action="pick"]').click();
  await expect(page.locator('.atlas-world-home')).toBeVisible();
  return page.evaluate(async ([c, e, l]) => {
    const api = (window as any).__atlasTestApi;
    const store = api.getActiveStore();
    const at = '2027-01-01T00:00:00.000Z';
    await store.createElementVerbatim('character', { id: c, type: 'character', name: 'Aagje Dorn', local_updated_at: at });
    await store.createElementVerbatim('event', { id: e, type: 'event', name: 'The dark night', local_updated_at: at });
    await store.createElementVerbatim('location', { id: l, type: 'location', name: 'The light', local_updated_at: at });
    api.patchData(await store.listElements());
    return api.getState().active.worldId as string;
  }, [C, E, L]);
}
const go = (page: Page, hash: string) => page.evaluate(h => { window.location.hash = h; }, hash);
/** Away to another page of the web, then the address of Atlas and nothing more. */
async function comeBack(page: Page, address = '/'): Promise<void> {
  await page.goto('about:blank');
  await page.goto(address);
}
const entry = (page: Page, change: string) => page.evaluate(src => {
  const reg = JSON.parse(localStorage.getItem('atlas_worlds_registry')!);
  (new Function('w', src))(reg.worlds[0]);
  localStorage.setItem('atlas_worlds_registry', JSON.stringify(reg));
}, change);

for (const engine of ['', '@firefox ']) test(`${engine}the bare address opens the last world where one left off, and a link outranks it`, async ({ page }) => {
  const wid = await world(page);
  await comeBack(page);
  await expect(page.locator('.atlas-world-home h1')).toContainText('Roggeplaat');
  await go(page, `#/w/${wid}/element/${C}`);
  await expect.poll(() => page.evaluate(k => localStorage.getItem(k), MINE)).toContain(C);
  await go(page, `#/w/${wid}/settings`); // no place somebody was in the middle of
  await comeBack(page);
  await expect(page).toHaveURL(new RegExp(`#/w/${wid}/element/${C}$`));
  await expect(page.locator('.atlas-middle-content')).toContainText('Aagje Dorn');
  await comeBack(page, '/#/settings');
  await expect(page).toHaveURL(/#\/settings/);

  // The page is gone since: Home, and no page that says it cannot be found.
  await page.evaluate(([k, w]) => localStorage.setItem(k, JSON.stringify({ worldId: w, hash: `#/w/${w}/element/0192a000-0000-7000-8000-0000000000ff` })), [MINE, wid]);
  await comeBack(page);
  await expect(page).toHaveURL(new RegExp(`#/w/${wid}$`));
  await expect(page.locator('.atlas-world-home h1')).toContainText('Roggeplaat');
});

test('a question left for next time has Home first, and the arrow beside the name opens the list on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const wid = await world(page);
  await go(page, `#/w/${wid}/element/${C}`);
  await expect.poll(() => page.evaluate(k => localStorage.getItem(k), MINE)).toContain(C);
  await page.goto('/licenses-none.txt').catch(() => {});
  await entry(page, "w.find_out = { text: 'Who is the fourth one?', at: '2027-01-01T20:00:00.000Z' }");
  await comeBack(page);
  await expect(page.locator('.atlas-world-home')).toContainText('Who is the fourth one?');
  await expect(page.locator('body')).not.toHaveClass(/atlas-sidebar-open|sidebar-open/);
  await page.locator('[data-action="home-worlds"]').click();
  await expect(page.locator('[data-world-id]', { hasText: 'Roggeplaat' }).first()).toBeInViewport();
});

test('a world that waits for one press offers it, and one the browser cleared says so', async ({ page }) => {
  await world(page);
  await page.goto('/licenses-none.txt').catch(() => {});
  await entry(page, "delete w.where; w.folder = { handle_key: 'world-none', folder_name: 'roggeplaat' }");
  await comeBack(page);
  await expect(page.locator('[data-action="open-closed"]')).toHaveText('Open Roggeplaat');
  await page.goto('/licenses-none.txt').catch(() => {});
  await entry(page, "w.where = 'browser'; w.cleared_at = '2027-01-01T20:00:00.000Z'; w.folder = { handle_key: '', folder_name: 'none' }");
  await comeBack(page);
  await expect(page.locator('[data-role="no-world-line"]')).toContainText('"Roggeplaat" was cleared by this browser.');
});

test('in a second tab the world is held by the first: one line says so, and one press asks to take it', async ({ page, context }) => {
  await world(page);
  const second = await context.newPage();
  const asked: string[] = [];
  second.on('dialog', d => { asked.push(d.message()); void d.dismiss(); });
  await second.goto('/');
  const line = second.locator('.ow-toast', { hasText: 'stayed closed here' });
  await expect(line).toHaveCount(1);
  expect(asked, 'nobody pressed anything yet').toEqual([]);
  await second.locator('[data-action="open-closed"]').click();
  await expect.poll(() => asked.length).toBe(1);
  await expect(line).toHaveCount(1);
  await expect(page.locator('.atlas-world-home h1')).toContainText('Roggeplaat');
});

test('a window closes by Cancel and by Back, the page under it standing', async ({ page }) => {
  const wid = await world(page);
  await go(page, `#/w/${wid}/element/${C}`);
  await expect(page.locator('.atlas-middle-content')).toContainText('Aagje Dorn');
  const ask = () => page.evaluate(async () => {
    const m = await import('/src/ui/element-picker-modal.ts');
    (window as any).__picked = 'open';
    void m.pickElement({ restrictToType: 'location', title: 'Which Location stands here?' }).then(el => { (window as any).__picked = el; });
  });
  const picker = page.locator('[data-modal="pick-element"]');
  await ask();
  await picker.getByRole('button', { name: 'Cancel' }).click();
  await expect(picker).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__picked)).toBeNull();
  await ask();
  await picker.locator('input').click();
  await page.goBack({ timeout: 2000 }).catch(() => {}); // held: no navigation comes of it
  await expect(picker).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/element/${C}$`));

  // Something typed: the first Back keeps the window and says so, the second closes it, and the page stands through both.
  await page.evaluate(async () => {
    const m = await import('/src/ui/element-create-modal.ts'), t = await import('/src/ui/toast-manager.ts');
    new m.ElementCreateModal(t.toastManager, { initialType: 'character' }).open();
  });
  const dialog = page.locator('[data-modal="create-element"]');
  await dialog.locator('input[name="element-name"]').click();
  await page.keyboard.type('Wim Dorn');
  await page.goBack({ timeout: 1500 }).catch(() => {});
  await expect(page.locator('.ow-toast', { hasText: 'Back again closes this window.' })).toBeVisible();
  await expect(dialog.locator('input[name="element-name"]')).toHaveValue('Wim Dorn');
  await dialog.locator('input[name="element-name"]').click();
  await page.goBack({ timeout: 1500 }).catch(() => {});
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/element/${C}$`));
  await page.goBack();
  await expect(page.locator('.atlas-world-home')).toBeVisible();
});

test('the picture is in sight once it was asked for, on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  const wid = await world(page);
  await page.evaluate(async ([c, e, l]) => {
    const mark = { event: e, character: c, location: l };
    await (window as any).__atlasTestApi.getActiveStore().writeWorldMeta({ x_strand: mark });
    const { getState, patchActiveMeta } = await import('/src/core/state.ts');
    patchActiveMeta(getState().active!.worldId, { x_strand: mark } as never);
    ((await import('/src/middle/home-strand.ts')) as any).resetStrandTabForTests();
  }, [C, E, L]);
  await go(page, `#/w/${wid}/settings`);
  await expect(page.locator('.atlas-world-home')).toHaveCount(0);
  await go(page, `#/w/${wid}`);
  await page.locator('[data-role="strand-whole"] button', { hasText: /^picture$/ }).click();
  await expect(page.locator('[data-tab="picture"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-tab="picture"]')).toBeInViewport();
  await expect(page.locator('#atlas-home-tabpanel section, #atlas-home-tabpanel').first()).toBeInViewport({ ratio: 0.3 });
});
