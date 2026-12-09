/*
 * The app's page's own suite (§6, §8.1 `npm run test:window`): the page as built, against the
 * stand-in for the shell, in a browser. On Windows it runs in the system's Edge (no browser is
 * downloaded); elsewhere set OW_WINDOW_BROWSER=chromium.
 */
import { defineConfig } from 'playwright/test';

const channel = process.env.OW_WINDOW_BROWSER === 'chromium' ? undefined : 'msedge';
export default defineConfig({
  testDir: '.',
  testMatch: ['*.spec.ts'],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 5_000 },
  reporter: [['list']],
  outputDir: '../../test-results/window',
  use: { channel, headless: true, trace: 'off', serviceWorkers: 'block' },
});
