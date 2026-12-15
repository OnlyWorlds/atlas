/**
 * The shell suite (P8c) on the test build: desktop/out/test, started from
 * outside and reached through its web view's debugging port (9333). One worker:
 * every spec starts the one app on the one port.
 */
import { defineConfig } from 'playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: ['copied/**/*.spec.ts', 'specs/**/*.spec.ts'],
  // #3062: a clean start, and no process from the test build alive at the run's end
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 12_000 },
  reporter: [['list']],
  outputDir: '../test-results',
  use: {
    baseURL: 'http://tauri.localhost',
    trace: 'off',
  },
});
