/**
 * A folder world whose folder the browser no longer finds (law 208), with the browser's own folder handles:
 * it stays on the list with its stored folder, opens again once the folder is back, and leaves the list only
 * by the person's own press. A folder in the origin private file system stands in for the picked one: its
 * stored handle answers `NotFoundError` once the folder is away, as a handle to a deleted folder or an
 * unplugged disk does.
 */
import { expect, test, type Page } from '@playwright/test';

const ID = '0190aaaa-0000-7000-8000-0000000000e1';
const LINE = 'Atlas cannot find the folder of "Marshland". It may have been moved or renamed, or be on a drive that is not connected. If it moved, open it from where it is now.';

const putFolder = (page: Page, name = 'Marshland'): Promise<void> => page.evaluate(async ([id, name]) => {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(name, { create: true });
  const w = await (await dir.getFileHandle('world.json', { create: true })).createWritable();
  await w.write(JSON.stringify({ id, name: 'Marshland' }));
  await w.close();
  (window as any).__atlasTestApi.setNextDirectory(dir);
}, [ID, name]);
const takeFolderAway = (page: Page): Promise<void> => page.evaluate(async () => {
  await (await navigator.storage.getDirectory()).removeEntry('Marshland', { recursive: true });
});
/** Atlas again with no world open: by the bare address it would open the last one (1.182.0). */
const startAgain = async (page: Page): Promise<void> => {
  await page.goto('about:blank');
  await page.goto('/#/settings');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
};

/** Open a world folder, the picker answering with the folder put last. */
const openAFolder = (page: Page): Promise<void> => page.evaluate(async () => {
  const { runAddWorldAction } = await import('/src/setup/world-doors.ts' as string);
  const { toastManager } = await import('/src/ui/toast-manager.ts' as string);
  await runAddWorldAction('open-folder', toastManager);
});

test('stays on the list, opens again when the folder is back, and goes only by the person\'s own press', async ({ page }) => {
  await startAgain(page);
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await startAgain(page);
  await putFolder(page);
  await openAFolder(page);
  await page.waitForFunction(() => (window as any).__atlasTestApi.getState().active?.meta?.name === 'Marshland');

  await startAgain(page);
  await takeFolderAway(page);
  const row = page.locator('[data-role="open-world"]', { hasText: 'Marshland' });
  await row.click();
  const line = page.locator('.ow-toast', { hasText: LINE });
  await expect(line).toBeVisible();
  await expect(line.locator('.ow-toast-action')).toHaveText(['Try again', 'Take it off the list']);
  await expect(row).toBeVisible();
  if (process.env.FOLDER_GONE_SHOT) await page.screenshot({ path: process.env.FOLDER_GONE_SHOT });

  await putFolder(page);
  await line.getByRole('button', { name: 'Try again' }).click();
  await page.waitForFunction(() => (window as any).__atlasTestApi.getState().active?.meta?.name === 'Marshland');
  await expect(line).toHaveCount(0);

  await startAgain(page);
  await takeFolderAway(page);
  await row.click();
  const asked: string[] = [];
  page.once('dialog', d => { asked.push(d.message()); void d.accept(); });
  await line.getByRole('button', { name: 'Take it off the list' }).click();
  await expect(row).toHaveCount(0);
  expect(asked).toEqual(['Take "Marshland" off your list? No file is deleted. To bring it back, open its folder again.']);
});

test('renamed, and picked under its new name: asked once; no changes nothing, yes opens it with its key', async ({ page }) => {
  await startAgain(page);
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await startAgain(page);
  await putFolder(page);
  await openAFolder(page);
  await page.waitForFunction(() => (window as any).__atlasTestApi.getState().active?.meta?.name === 'Marshland');
  // a key only the list holds; paused, so nothing is sent
  await page.evaluate(async () => {
    const { getState } = await import('/src/core/state.ts' as string);
    const { saveRegistry } = await import('/src/registry/registry.ts' as string);
    const reg = getState().registry;
    saveRegistry({ ...reg, worlds: reg.worlds.map((w: any) => ({ ...w, state: 'api-linked', sync_paused: true, api: { world_id: w.id, api_key: 'only-here' } })) });
  });
  await startAgain(page);
  // renamed: the browser's storage has no rename for a folder, so the new name comes and the old one goes
  await takeFolderAway(page);
  await putFolder(page, 'Marshland, renamed');

  const asked: string[] = [];
  let yes = false;
  page.on('dialog', d => { asked.push(d.message()); void (yes ? d.accept() : d.dismiss()); });
  const entry = () => page.evaluate(() => { const s = (window as any).__atlasTestApi.getState(); const w = s.registry.worlds[0]; return { worlds: s.registry.worlds.length, folder: w.folder.folder_name, key: w.api?.api_key, open: s.active !== null }; });
  await openAFolder(page);
  expect(asked).toEqual(['Atlas cannot reach the folder it knows for "Marshland". Open the world from the folder you picked from now on? The other folder is not changed.']);
  expect(await entry()).toEqual({ worlds: 1, folder: 'Marshland', key: 'only-here', open: false });
  await expect(page.locator('.ow-toast')).toHaveCount(0);

  yes = true;
  await openAFolder(page);
  expect(asked).toHaveLength(2);
  await page.waitForFunction(() => (window as any).__atlasTestApi.getState().active?.meta?.name === 'Marshland');
  expect(await entry()).toEqual({ worlds: 1, folder: 'Marshland, renamed', key: 'only-here', open: true });

  // the browser keeps the new folder: its row opens it after a restart, and nothing is asked
  await startAgain(page);
  await page.locator('[data-role="open-world"]', { hasText: 'Marshland' }).click();
  await page.waitForFunction(() => (window as any).__atlasTestApi.getState().active?.meta?.name === 'Marshland');
  expect(asked).toHaveLength(2);
});

test('taken away while its world is open: everything stays on the page, a line says so once, and it goes when the folder is back', async ({ page }) => {
  const people = ['Ada Reed', 'Bram Tolley'];
  /** The world's folder as another disk brings it: the same files again. */
  const files: Record<string, string> = {};
  const save = (): Promise<Record<string, string>> => page.evaluate(async () => {
    const out: Record<string, string> = {};
    const walk = async (d: any, at: string): Promise<void> => { for await (const [n, h] of d.entries()) { if (h.kind === 'directory') await walk(h, `${at}${n}/`); else out[at + n] = await (await h.getFile()).text(); } };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('Marshland'), '');
    return out;
  });
  const bringBack = (): Promise<void> => page.evaluate(async (all) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Marshland', { create: true });
    for (const [path, text] of Object.entries(all)) {
      const parts = path.split('/'); const name = parts.pop()!;
      let d = root; for (const p of parts) d = await d.getDirectoryHandle(p, { create: true });
      const w = await (await d.getFileHandle(name, { create: true })).createWritable(); await w.write(text); await w.close();
    }
  }, files);
  const names = (): Promise<string[]> => page.evaluate(() => (window as any).__atlasTestApi.getState().data.elements.map((e: any) => e.name).sort());
  /** The person comes back to the window. */
  const look = async (): Promise<void> => { await page.waitForTimeout(5200); await page.evaluate(() => { window.dispatchEvent(new Event('focus')); }); await page.waitForTimeout(800); };

  await startAgain(page);
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await startAgain(page);
  await putFolder(page);
  await openAFolder(page);
  await page.waitForFunction(() => (window as any).__atlasTestApi.getState().active?.meta?.name === 'Marshland');
  await page.evaluate(async (all) => {
    const api = (window as any).__atlasTestApi;
    for (const name of all) await api.getActiveStore().createElement('character', { name });
    api.patchData(await api.getActiveStore().listElements());
  }, people);
  expect(await names()).toEqual(people);
  Object.assign(files, await save());

  await takeFolderAway(page);
  const line = page.locator('.ow-toast', { hasText: 'Atlas cannot find the folder of "Marshland" just now.' });
  await look();
  expect(await names()).toEqual(people);
  await expect(line).toHaveCount(1);
  await look(); // said once, however often the person comes back
  expect(await names()).toEqual(people);
  await expect(page.locator('.ow-toast')).toHaveCount(1);

  await bringBack();
  await line.getByRole('button', { name: 'Look again' }).click();
  await expect(line).toHaveCount(0);
  expect(await names()).toEqual(people);
});
