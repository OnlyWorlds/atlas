/**
 * What `@playwright/test` resolves to for the copied specs (this folder's
 * tsconfig maps it here), so each copied file keeps the original's import line
 * word for word: Playwright's own `test`, with `page` reaching the shell's own
 * window over its debugging port instead of a browser tab. The test build is
 * started once per worker on a fresh grant folder and data folder.
 */
import { test as base } from 'playwright/test';
import { launchApp, type App } from '../lib/app';

export * from 'playwright/test';

export const test = base.extend<{}, { shellApp: App }>({
  shellApp: [async ({}, use) => {
    const app = await launchApp();
    await use(app);
    await app.close().catch(async () => { await app.kill(); });
  }, { scope: 'worker', timeout: 90_000 }],
  page: async ({ shellApp }, use) => {
    await use(shellApp.page);
  },
});
