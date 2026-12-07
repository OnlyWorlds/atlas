// Every spec the runner loads, loads (the runner's second run, R4; R1's parse check widened). A parse
// check could not see R4: Playwright's loader turned the .mjs a spec imports into CommonJS, and Node
// then ran that output as an ES module. So each is loaded here as the runner loads it, and nothing in
// it is run:
// - the port's shipped specs, by Playwright's own `--list` on their config, one file at a time;
// - the install rows `npm run test:bundle:runner` names, by Node.
// A file that takes the guard as it loads (update.spec.ts, and every row through runner/lib.mjs) exits
// off the runner with `runner only`: that line is its load passing, since an ES module's imports are
// all loaded and linked before any of it runs. Any other error is a failed load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DESKTOP, REPO } from '../lib.mjs';

const PLAYWRIGHT = join(REPO, 'node_modules', '@playwright', 'test', 'cli.js');
const LOAD_FAILED = /ReferenceError|SyntaxError|TypeError|Error: Cannot find|ERR_|No tests found|exports is not defined|require is not defined/;

/** Playwright's --list of one spec under a config; its output. */
function list(config, spec) {
  // the guard's own variables are taken out, so it refuses here whatever the shell holds
  const env = { ...process.env };
  for (const k of ['GITHUB_ACTIONS', 'RUNNER_ENVIRONMENT', 'RUNNER_TEMP']) delete env[k];
  const r = spawnSync(process.execPath, [PLAYWRIGHT, 'test', '-c', config, spec, '--list'], { cwd: DESKTOP, encoding: 'utf8', env, timeout: 120000 });
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
}

test('R4: the port\'s shipped specs load under Playwright (--list)', () => {
  const config = 'suite/playwright.shipped.config.ts';
  const absence = list(config, 'shipped/absence.spec.ts');
  assert.doesNotMatch(absence.out, LOAD_FAILED, absence.out.slice(0, 1500));
  assert.match(absence.out, /absence\.spec\.ts/, 'its tests listed');
  assert.equal(absence.code, 0, absence.out.slice(0, 1500));
  const update = list(config, 'shipped/update.spec.ts');
  assert.doesNotMatch(update.out, LOAD_FAILED, update.out.slice(0, 1500));
  // it takes the guard at its start: off the runner, that is where its load ends
  assert.match(update.out, /runner only/, update.out.slice(0, 1500));
});

test('R4: every install row test:bundle:runner names loads (each ends at the guard here)', () => {
  const env = { ...process.env };
  for (const k of ['GITHUB_ACTIONS', 'RUNNER_ENVIRONMENT', 'RUNNER_TEMP']) delete env[k];
  const runner = join(DESKTOP, 'bundle', 'runner');
  const rows = [
    ...readdirSync(runner).filter((f) => f.endsWith('.test.mjs')).map((f) => join(runner, f)),
    ...readdirSync(join(runner, 'elevated')).filter((f) => f.endsWith('.test.mjs')).map((f) => join(runner, 'elevated', f)),
  ];
  assert.ok(rows.length >= 9);
  const bad = [];
  for (const f of rows) {
    const r = spawnSync(process.execPath, [f], { cwd: DESKTOP, encoding: 'utf8', env, timeout: 60000 });
    const out = (r.stdout ?? '') + (r.stderr ?? '');
    if (LOAD_FAILED.test(out) || !/runner only/.test(out)) bad.push(`${f}: ${out.trim().split(/\r?\n/).slice(0, 3).join(' / ')}`);
  }
  assert.deepEqual(bad, [], 'rows that do not load');
});
