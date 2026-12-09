// A failing junction test leaves no link behind (the owner's rulings after the runner's first run, 1).
// tests_gate2::g2_m1 makes a junction to a volume's root (a mount point) inside its world; a failure
// after it is made (planted by OW_TEST_G2M1_FAIL) must still take it away, as a link. Its TEMP is a
// folder of this check's own; afterwards that folder is listed for links without entering one
// (bundle/links.mjs). Any found is removed alone, as a link, before this check reads red; the folder
// is then removed by fs.rmSync, which takes a link as a link (MACHINE.md rule 8). Nothing is walked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { SERVICE, TEMP } from '../lib.mjs';
import { linksUnder, removeFolder } from '../../service/test/lib/links.mjs';

test('a g2_m1 that fails with its mount point made leaves no link behind', () => {
  const own = join(TEMP, 'ow-bundle', `g2m1-guard-${process.pid}`);
  removeFolder(own);
  mkdirSync(own, { recursive: true });
  const r = spawnSync('cargo', ['test', '--features', 'test-build', 'the_files_read_follows_no_volume_junction'], {
    cwd: SERVICE, encoding: 'utf8', env: { ...process.env, TEMP: own, TMP: own, OW_TEST_G2M1_FAIL: '1' },
  });
  const out = (r.stdout ?? '') + (r.stderr ?? '');
  assert.notEqual(r.status, 0, 'the planted failure failed the test');
  assert.match(out, /planted failure \(OW_TEST_G2M1_FAIL\)/, 'it failed where planted, with the mount point made');
  const left = removeFolder(own);
  assert.equal(existsSync(own), false, 'the folder removed, each link in it as a link');
  assert.deepEqual(left, [], 'a link left behind by the failed test');
});
