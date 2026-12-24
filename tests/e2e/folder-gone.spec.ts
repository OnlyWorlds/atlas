/**
 * A folder world whose folder the browser no longer finds (law 208), with the browser's own folder handles:
 * it stays on the list with its stored folder, opens again once the folder is back, and leaves the list only
 * by the person's own press. A folder in the origin private file system stands in for the picked one: its
 * stored handle answers `NotFoundError` once the folder is away, as a handle to a deleted folder or an
 * unplugged disk does.
 */
import { expect, test, type Page } from '@playwright/test';

const ID = '0190aaaa-0000-7000-8000-0000000000e1';
const LINE = 'Atlas cannot find the folder of "Marshland". It may be on a drive that is not connected.';

const putFolder = (page: Page): Promise<void> => page.evaluate(async (id) => {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle('Marshland', { create: true });
  const w = await (await dir.getFileHandle('world.json', { create: true })).createWritable();
  await w.write(JSON.stringify({ id, name: 'Marshland' }));
  await w.close();
  (window as any).__atlasTestApi.setNextDirectory(dir);
}, ID);
const takeFolderAway = (page: Page): Promise<void> => page.evaluate(async () => {
  await (await navigator.storage.getDirectory()).removeEntry('Marshland', { recursive: true });
});
/** The first page again, with no world open. */
const startAgain = async (page: Page): Promise<void> => {
  await page.goto('about:blank');
  await page.goto('/');
  await page.waitForFunction(() => Boolean((window as any).__atlasTestApi));
};

test('stays on the list, opens again when the folder is back, and goes only by the person\'s own press', async ({ page }) => {
  await startAgain(page);
  await page.evaluate(async () => { await (window as any).__atlasTestApi.resetAll(); });
  await startAgain(page);
  await putFolder(page);
  await page.evaluate(async () => {
    const { runAddWorldAction } = await import('/src/setup/world-doors.ts' as string);
    const { toastManager } = await import('/src/ui/toast-manager.ts' as string);
    await runAddWorldAction('open-folder', toastManager);
  });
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
