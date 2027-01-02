/**
 * Where a world is kept, under its name on Home and in the list, and the press that would keep it (1.187.0). The table
 * itself is the unit's (`tests/unit/where-kept.test.ts`); this is the room, the dialog and a file that was called off.
 */
import { test, expect, type Page } from './engine';

async function boot(page: Page) {
  // No world open: the bare address would open the last one, whose files then cannot be cleared.
  await page.goto('about:blank');
  await page.goto('/#/settings');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll().catch(() => {}); });
  await page.goto('/');
  await page.waitForSelector('.atlas-shell');
  // The boot reconciliation runs first on the activation chain; a seed that
  // writes browser-worlds/ raw (no make lock) while it runs gets adopted twice
  // (one Firefox run in five). A no-op task queued behind it waits it out.
  await page.evaluate(async () => {
    const { enqueueActivationTask } = await import('/src/core/activation-chain.ts');
    await enqueueActivationTask(async () => {});
  });
}

/** A browser world holding `n` characters, registered as the app registers one. */
async function seed(page: Page, n: number): Promise<string> {
  return page.evaluate(async (count) => {
    const { getState, patchSlice } = await import('/src/core/state.ts');
    const reg = await import('/src/registry/registry.ts');
    const worldId = '0192a000-0000-7000-8000-00000000aaaa';
    const dirName = 'alpha-0192a000-1a2b';
    const home = await (await navigator.storage.getDirectory()).getDirectoryHandle('browser-worlds', { create: true });
    const dir = await home.getDirectoryHandle(dirName, { create: true });
    const write = async (d: FileSystemDirectoryHandle, file: string, body: unknown) => {
      const w = await (await d.getFileHandle(file, { create: true })).createWritable();
      await w.write(JSON.stringify(body, null, 2) + '\n');
      await w.close();
    };
    await write(dir, 'world.json', { id: worldId, name: 'Alpha' });
    const chars = await (await dir.getDirectoryHandle('elements', { create: true })).getDirectoryHandle('character', { create: true });
    const at = '2026-10-01T00:00:00.000Z';
    for (let i = 0; i < count; i++) {
      const id = `0192c000-0000-7000-8000-${String(i).padStart(12, '0')}`;
      await write(chars, `c${i}--${id.slice(-8)}.json`, { id, name: `C${i}`, type: 'character', local_updated_at: at });
    }
    const { next, entry } = (reg as any).createLocalWorld(getState().registry, { name: 'Alpha', folderName: dirName, handleKey: `world-${worldId}`, pathHint: `browser storage/${dirName}` });
    const withWhere = (reg as any).updateWorldEntry(next, entry.id, { where: 'browser' });
    (reg as any).saveRegistry(withWhere);
    patchSlice('registry', withWhere);
    return entry.id as string;
  }, n);
}

async function openHome(page: Page, id: string) {
  await page.evaluate(async (wid) => {
    const { activateWorld } = await import('/src/sidebar/worlds-sidebar.ts');
    const { toastManager } = await import('/src/ui/toast-manager.ts');
    await (activateWorld as any)(wid, toastManager);
    window.location.hash = `#/w/${wid}`;
  }, id);
}

const line = (page: Page) => page.locator('.atlas-world-home [data-role="where-kept"]');
const rowLine = (page: Page) => page.locator('.atlas-sidebar .atlas-row[data-world-id] .atlas-where');
const dialog = (page: Page) => page.locator('[data-modal="keep-world"]');
/** The save picker, answered: a file, or the person's own cancel. */
const picker = (page: Page, answer: 'file' | 'cancel' | 'fails') => page.evaluate((how) => {
  (window as any).showSaveFilePicker = async () => {
    if (how === 'cancel') throw new DOMException('no', 'AbortError');
    const file = await (await navigator.storage.getDirectory()).getFileHandle('kept.zip', { create: true });
    return how === 'file' ? file : { kind: 'file', name: 'kept.zip', createWritable: async () => { throw new DOMException('full', 'QuotaExceededError'); } };
  };
}, answer);
const showWorlds = (page: Page) => page.evaluate(async () => {
  const { getState, patchSlice } = await import('/src/core/state.ts');
  patchSlice('ui', { ...getState().ui, sidebarMode: 'worlds' });
});

for (const tag of ['', ' @firefox']) {
  test(`one thing made is enough; only a file that was saved counts, and nothing under the line moves${tag}`, async ({ page }) => {
    await boot(page);
    const id = await seed(page, 1);
    await openHome(page, id);
    await showWorlds(page);
    await expect(line(page)).toHaveText('Only in this browser. Keep it safe');
    await expect(rowLine(page)).toHaveText('Only in this browser. Keep it safe');
    await expect(page.locator('[data-role="sync-pill"]')).toBeHidden();
    const below = async () => (await page.locator('.atlas-home-statline').first().boundingBox())!.y;
    const was = await below();

    await line(page).getByRole('button', { name: 'Keep it safe' }).click();
    await expect(dialog(page).locator('[data-way]').first()).toHaveAttribute('data-way', 'file');
    await expect(dialog(page).locator('[data-way="file"]')).toBeFocused();
    for (const how of ['cancel', 'fails'] as const) {
      await picker(page, how);
      await dialog(page).locator('[data-way="file"]').click();
      await expect(dialog(page).locator('[data-way="file"] strong')).toHaveText('Save it as a file');
      await expect(dialog(page).locator('[data-way="file"]')).toBeEnabled();
      // Over, not only begun: while one save is under way a second press does nothing.
      await expect.poll(() => page.evaluate(async wid => (await import('/src/middle/where-kept-line.ts')).isSaving(wid), id)).toBe(false);
      await expect(page.locator('.atlas-where', { hasText: 'You saved' }), how).toHaveCount(0);
    }
    await picker(page, 'file');
    // By keys: in Safari a mouse's press leaves the focus nowhere, and the last line asks where the keys stand.
    await dialog(page).locator('[data-way="file"]').focus();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveCount(0);
    await expect(line(page)).toHaveText('You saved a copy today.');
    await expect(rowLine(page)).toHaveText('You saved a copy today.');
    expect(await below()).toBe(was);
    // By keys one stands beside where the press was, not at the page's top.
    await expect(page.locator('.atlas-home-identity-edit')).toBeFocused();
  });

  test(`from a day before: "Save a new one" opens the world it is of, and there it saves at once${tag}`, async ({ page }) => {
    await boot(page);
    const id = await seed(page, 1);
    await page.evaluate(async (wid) => {
      const { getState, patchSlice } = await import('/src/core/state.ts');
      const reg = await import('/src/registry/registry.ts');
      const next = (reg as any).updateWorldEntry(getState().registry, wid, { kept_download_at: '2026-01-02T12:00:00.000Z' });
      (reg as any).saveRegistry(next);
      patchSlice('registry', next);
    }, id);
    await showWorlds(page);
    await expect(rowLine(page)).toHaveText('You saved a copy on 2 January 2026. Save a new one');
    await picker(page, 'file');
    await rowLine(page).getByRole('button', { name: 'Save a new one' }).click();
    await expect(dialog(page).locator('.atlas-modal-title')).toHaveText('Save a copy');
    expect(await page.evaluate(() => (window as any).__atlasTestApi.getState().active?.worldId)).toBe(id);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await showWorlds(page);
    await rowLine(page).getByRole('button', { name: 'Save a new one' }).click();
    await expect(rowLine(page)).toHaveText('You saved a copy today.');
    await expect(dialog(page)).toHaveCount(0);
  });
}

test('at 320: two rows at most, and it is the folder\'s name that gives way', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await boot(page);
  const id = await seed(page, 1);
  await openHome(page, id);
  await expect(line(page)).toBeVisible();
  const read = async (patch: object, pin?: string) => page.evaluate(async ({ wid, patch, pin }) => {
    const { getState, patchSlice } = await import('/src/core/state.ts');
    const reg = getState().registry;
    // With a PIN all of it is there as well; without one its changes wait.
    patchSlice('data', { ...getState().data, elements: getState().data.elements.map((e: any) => ({ ...e, server_updated_at: pin ? e.local_updated_at : undefined })) } as never);
    patchSlice('registry', { ...reg, pin, worlds: reg.worlds.map((w: any) => (w.id === wid ? { ...w, ...patch } : w)) } as never);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const p = document.querySelector<HTMLElement>('.atlas-world-home [data-role="where-kept"]')!;
    p.style.minHeight = '';
    const name = p.querySelector<HTMLElement>('.atlas-where-folder > span');
    return { rows: Math.round(p.offsetHeight / parseFloat(getComputedStyle(p).lineHeight)), cut: !!name && name.scrollWidth > name.clientWidth, over: p.scrollWidth - p.clientWidth };
  }, { wid: id, patch, pin });
  const folder = { handle_key: 'h', folder_name: 'the-long-winter-of-hollerbach-and-the-mill-nobody-works' };
  const api = { world_id: 's', api_key: 'ow_w_x' };
  expect(await read({ where: 'folder', folder })).toEqual({ rows: 2, cut: true, over: 0 });
  expect(await read({ where: 'folder', folder, state: 'api-linked', api }, '1234')).toEqual({ rows: 2, cut: true, over: 0 });
  await expect(line(page)).toContainText('On onlyworlds.com, and in your folder');
  // Its changes wait on the PIN, and the press still has its place beside the name.
  expect(await read({ where: 'folder', folder, state: 'api-linked', api })).toEqual({ rows: 2, cut: true, over: 0 });
  await expect(line(page)).toContainText('Put them online');
  expect(await read({ where: 'browser', state: 'api-linked', api, notes: 'x' }, '1234')).toEqual({ rows: 2, cut: false, over: 0 });
  expect(await read({ where: 'browser', state: 'local-only', api: undefined, kept_export_at: '2026-12-01T00:00:00Z' })).toEqual({ rows: 2, cut: false, over: 0 });
  // The dialog stands whole between the edges of a small phone.
  await line(page).getByRole('button').click();
  const box = (await page.locator('.atlas-modal-panel').boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
});
