// The runner's jobs, read (the runner's second run, R6): a check that skips in one job runs in another.
// B1's pair case skips in `windows` (the pair is not built there); it runs in `install-rows`, in a step
// of its own right after the step that builds the pair, whatever the port's update checks in that same
// step did. And the skip names the job that runs it instead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DESKTOP, REPO, read } from '../lib.mjs';

const wf = read(join(REPO, '.github', 'workflows', 'desktop.yml'));
const job = (name) => {
  const from = wf.indexOf(`\n  ${name}:\n`);
  assert.ok(from >= 0, `no job ${name}`);
  const next = wf.slice(from + 1).search(/\n  [a-z-]+:\n/);
  return next < 0 ? wf.slice(from) : wf.slice(from, from + 1 + next);
};

test('R6: B1\'s pair case runs in install-rows, right after the pair is built, and its skip in windows says so', () => {
  const rows = job('install-rows');
  const pair = rows.indexOf('node scripts/run-update-pair.mjs');
  assert.ok(pair > 0, 'the pair is built in install-rows');
  const after = rows.slice(pair);
  const step = /- name: [^\n]*\n\s+if: \$\{\{ !cancelled\(\) && steps\.guard\.outputs\.present == 'yes' \}\}\n\s+working-directory: desktop\n\s+run: node --test [^\n]*bundle\/test\/b01-b02-builds\.test\.mjs/.exec(after);
  assert.ok(step, 'a step after the pair runs bundle/test/b01-b02-builds.test.mjs, even when the update checks failed');
  assert.equal(after.slice(0, step.index).includes('- name:'), false, 'it is the very next step');
  const b01 = read(join(DESKTOP, 'bundle', 'test', 'b01-b02-builds.test.mjs'));
  assert.match(b01, /t\.skip\([^)]*install-rows/, 'the skip names the job that runs it instead');
});
