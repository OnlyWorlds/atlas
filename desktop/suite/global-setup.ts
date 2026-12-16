/**
 * A suite run starts with nothing running from the test build's folder (#3062): the census at the
 * run's end (global-teardown.ts) then counts only what this run left. The run's id names its
 * ledger of the services its launches start; the workers inherit it.
 *
 * And the test build is the tree's (#3067): a run on an older `out/test` reads as the tree's reds
 * (12-15: six dialog and F5 cases red on a control build left there). `built-from.json`, written by
 * the build, names the commit; a change since then outside the suite and the docs, committed or
 * not, stops the run before it starts. A run on purpose against another build sets
 * OW_SUITE_TEST_EXE (that build is never checked) or OW_SUITE_ALLOW_STALE=1.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { procsIn, testExe } from './lib/app';
import { DESKTOP } from './lib/launch-md';

const outsideSuite = (p: string) => !p.startsWith('desktop/suite/') && !p.endsWith('.md');

export function staleBuild(): string | null {
  if (process.env.OW_SUITE_TEST_EXE || process.env.OW_SUITE_ALLOW_STALE === '1') return null;
  const stamp = join(dirname(testExe()), 'built-from.json');
  if (!existsSync(stamp)) return `${stamp} is missing: the test build is older than its stamp`;
  const { head, at } = JSON.parse(readFileSync(stamp, 'utf8')) as { head: string; at: string };
  // lines as git prints them, never trimmed: a porcelain line's first column can be a space
  const git = (...a: string[]) => spawnSync('git', a, { cwd: DESKTOP, encoding: 'utf8' }).stdout.split(/\r?\n/).filter(Boolean);
  const top = git('rev-parse', '--show-toplevel')[0].trim();
  const committed = git('diff', '--name-only', head, 'HEAD').filter(outsideSuite);
  // uncommitted: a path changed after the build was made (its own edits at build time are in the build)
  const built = Date.parse(at);
  const uncommitted = git('status', '--porcelain').map(l => l.slice(3).replace(/^"|"$/g, '')).filter(outsideSuite)
    .filter(p => { try { return statSync(join(top, p)).mtimeMs > built; } catch { return true; } });
  const changed = [...new Set([...committed, ...uncommitted])];
  if (!changed.length) return null;
  return `out/test was built from ${head.slice(0, 8)} at ${at}; since then ${changed.length} file(s) outside the suite changed (${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ', …' : ''}): npm run build:test first`;
}

export default async function globalSetup() {
  process.env.OW_SUITE_RUN = `${process.pid}-${Date.now()}`;
  const stale = staleBuild();
  if (stale) throw new Error(stale);
  const left = procsIn([dirname(testExe())]);
  if (left.length) {
    throw new Error('the test build is already running (a run before this one, or a hand): stop these first, by pid:\n'
      + left.map(p => `  ${p.pid} ${p.path}`).join('\n'));
  }
}
