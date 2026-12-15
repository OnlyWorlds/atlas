/**
 * Job 2's Windows suite (`npm run test:window:windows`): the window's test build (desktop/out/test)
 * with the service's test build beside it, started hidden from outside and reached through the web
 * views' one debugging port (9333). One worker: every spec starts the one app on the one port.
 */
import { defineConfig } from 'playwright/test';
import { join } from 'node:path';

// the service's harness drives the service program beside the window's exe
process.env.OW_TEST_EXE = process.env.OW_TEST_EXE || join(__dirname, '..', 'out', 'test', 'onlyworlds-service.exe');

export default defineConfig({
  testDir: './window',
  // #3062: a clean start, and no process from the test build alive at the run's end
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  testMatch: ['*.spec.ts'],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 240_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  outputDir: '../test-results/window-windows',
  use: { trace: 'off', actionTimeout: 20_000 },
});
