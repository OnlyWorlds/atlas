/**
 * A suite run ends with no process alive from the test build's folder (#3062). The service each
 * launch started outlives its app by design, so the run quits each one its ledger names and stops
 * by pid what is left of it; then the census: any process still running a program file of the test
 * build's folder (the app, the service, its node.exe) fails the run, named by pid, and is left alone
 * unless this run's ledger made it.
 */
import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { ledgerPath, procsIn, readLedger, stopRunServices, testExe } from './lib/app';

export default async function globalTeardown() {
  const dirs = [...new Set([dirname(testExe()), ...readLedger().map(e => dirname(e.exe))])];
  const { quit, killed } = await stopRunServices();
  if (quit.length || killed.length) console.log(`the run's services: ${quit.length} ended by quit${killed.length ? `, ${killed.length} stopped by pid (${killed.join(', ')}): quit did not end them` : ''}`);
  rmSync(ledgerPath(), { force: true });
  const left = procsIn(dirs);
  if (left.length) {
    throw new Error('the run left the test build running (#3062):\n' + left.map(p => `  ${p.pid} (parent ${p.ppid}) ${p.path}`).join('\n'));
  }
}
