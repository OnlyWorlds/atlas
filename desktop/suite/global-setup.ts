/**
 * A suite run starts with nothing running from the test build's folder (#3062): the census at the
 * run's end (global-teardown.ts) then counts only what this run left. The run's id names its
 * ledger of the services its launches start; the workers inherit it.
 */
import { dirname } from 'node:path';
import { procsIn, testExe } from './lib/app';

export default async function globalSetup() {
  process.env.OW_SUITE_RUN = `${process.pid}-${Date.now()}`;
  const left = procsIn([dirname(testExe())]);
  if (left.length) {
    throw new Error('the test build is already running (a run before this one, or a hand): stop these first, by pid:\n'
      + left.map(p => `  ${p.pid} ${p.path}`).join('\n'));
  }
}
