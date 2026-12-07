// The install rows' own housekeeping, read and run where it can be (gate 1, A-S3, A-S4):
// - `clean()` checks that no real AI app is on the machine before it removes any AI app's settings;
// - the guard's first step (`runner-guard.mjs --first`) also refuses when %LOCALAPPDATA%\OnlyWorlds,
//   ~\.codex, %APPDATA%\Claude or Claude Code's file in the home is there before the job made it
//   (run here against folders of the test's own under TEMP, never the real ones);
// - `clean()` takes the stand-in `claude` folder off the user's sign-in Path again.
// The runner lib itself loads only behind the guard; its text is read here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESKTOP, TEMP, read } from '../lib.mjs';
import * as guard from '../../scripts/runner-guard.mjs';

const lib = read(join(DESKTOP, 'bundle', 'runner', 'lib.mjs'));
function body(name) {
  const m = new RegExp(`export (async )?function ${name}\\b[^\\n]*\\n([\\s\\S]*?)\\n\\}`).exec(lib);
  assert.ok(m, `no function ${name}`);
  return m[2];
}

test('A-S3: clean() looks for real AI apps before it removes anything', () => {
  const b = body('clean');
  const check = b.indexOf('noRealApps()');
  assert.ok(check >= 0, 'clean() calls noRealApps()');
  for (const w of ['rmSync(', 'uninstall(', 'quitAndWait(']) {
    const at = b.indexOf(w);
    if (at >= 0) assert.ok(check < at, `${w} before noRealApps()`);
  }
});

test('A-S4: clean() takes the stand-in claude folder off the sign-in Path', () => {
  const b = body('clean');
  assert.match(b, /takeStandInOffPath\(\)/, 'clean() calls takeStandInOffPath()');
  const off = body('takeStandInOffPath');
  assert.match(off, /SetEnvironmentVariable\('Path'/);
  assert.match(off, /STANDIN_DIR/);
});

test('A-S3: the guard\'s first step refuses when an AI app\'s or OnlyWorlds\'s folder is there before the job made it', () => {
  assert.equal(typeof guard.firstProblem, 'function', 'runner-guard.mjs exports firstProblem(env, hasKey)');
  const root = join(TEMP, 'ow-bundle', `first-${process.pid}`);
  rmSync(root, { recursive: true, force: true });
  const env = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', USERPROFILE: join(root, 'home'), LOCALAPPDATA: join(root, 'local'), APPDATA: join(root, 'roaming') };
  for (const d of [env.USERPROFILE, env.LOCALAPPDATA, env.APPDATA]) mkdirSync(d, { recursive: true });
  const none = () => false;
  assert.equal(guard.firstProblem(env, none), null, 'a clean machine passes');
  assert.match(guard.firstProblem(env, () => true), /Uninstall/, 'the uninstall key');
  const plants = [
    [join(env.LOCALAPPDATA, 'OnlyWorlds'), 'dir'],
    [join(env.USERPROFILE, '.codex'), 'dir'],
    [join(env.APPDATA, 'Claude'), 'dir'],
    [join(env.USERPROFILE, '.claude' + '.json'), 'file'],
    [join(env.LOCALAPPDATA, 'Programs', 'OnlyWorlds'), 'dir'],
  ];
  for (const [p, kind] of plants) {
    if (kind === 'dir') mkdirSync(p, { recursive: true }); else writeFileSync(p, '{}');
    assert.ok(guard.firstProblem(env, none)?.includes(p), `refused for ${p}`);
    rmSync(p, { recursive: true, force: true });
  }
  rmSync(root, { recursive: true, force: true });
});
