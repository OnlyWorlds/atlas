// The install rows' own housekeeping, read and run where it can be (gate 1, A-S3, A-S4):
// - `clean()` checks that no real AI app is on the machine before it removes any AI app's settings;
// - the guard's first step (`runner-guard.cjs --first`) also refuses when %LOCALAPPDATA%\OnlyWorlds,
//   ~\.codex, %APPDATA%\Claude or Claude Code's file in the home is there before the job made it
//   (run here against folders of the test's own under TEMP, never the real ones);
// - `clean()` takes the stand-in `claude` folder off the user's sign-in Path again.
// The runner lib itself loads only behind the guard; its text is read here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESKTOP, TEMP, read } from '../lib.mjs';
import * as guard from '../../scripts/runner-guard.cjs';
import { removeFolder } from '../../service/test/lib/links.mjs';

const lib = read(join(DESKTOP, 'bundle', 'runner', 'lib.mjs'));
function body(name, text = lib) {
  const m = new RegExp(`(?:^|\\n)(?:export )?(async )?function ${name}\\b[^\\n]*\\n([\\s\\S]*?)\\n\\}`).exec(text);
  assert.ok(m, `no function ${name}`);
  return m[2];
}

test('A-S3: clean() looks for real AI apps before it removes anything', () => {
  const b = body('clean');
  const check = b.indexOf('noRealApps()');
  assert.ok(check >= 0, 'clean() calls noRealApps()');
  for (const w of ['rmSync(', 'removeFolder(', 'uninstall(', 'quitAndWait(']) {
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
  assert.equal(typeof guard.firstProblem, 'function', 'runner-guard.cjs exports firstProblem(env, hasKey)');
  const root = join(TEMP, 'ow-bundle', `first-${process.pid}`);
  removeFolder(root);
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
    removeFolder(p);
  }
  removeFolder(root);
});

// R14 (the runner's ninth run): the two rows whose leftovers clean() stopped wait for what they
// started to end before they end. Read here, as the rows run only on the runner.
const row = (f) => read(join(DESKTOP, 'bundle', 'runner', f));
/** The text of the case whose name starts so, to the next case or the file's end. */
function caseText(text, starts) {
  const at = text.indexOf(`test('${starts}`);
  assert.ok(at >= 0, `no case ${starts}`);
  const next = text.indexOf('\ntest(', at + 1);
  return text.slice(at, next < 0 ? undefined : next);
}

test('R14: B8 ends what it started and waits: the bridge closed and its exit awaited, the app gone, the service quit, nothing left running', () => {
  const r08 = row('r08-update.test.mjs');
  const end = body('endN', r08);
  assert.match(end, /\.close\(\);[\s\S]*await exitedWithin\(s\.br\.exited\b/, "the bridge's exit awaited after its close");
  assert.match(end, /await waitFor\([^\n]*!alive/, "the app's processes waited out");
  assert.match(end, /not_running/, 'the service waited out');
  assert.match(end, /await nothingLeftRunning\(/, 'nothing left running from the install folder');
  for (const c of ['B8: Restart', 'B8: Later']) assert.match(caseText(r08, c), /withN\(/, `${c} goes through withN, which ends with endN`);
  assert.match(body('withN', r08), /await endN\(s\)/);
});

test('R14: B7b\'s last case (the box ticked) waits until nothing it started runs from the install folder', () => {
  const r07b = row('r07b-uninstall-first.test.mjs');
  assert.match(caseText(r07b, 'B7b: with the box ticked'), /await nothingLeftRunning\(/);
});

test('gate 5, note 5: clean() finishes its removal, then fails its hook when it stopped anything', () => {
  const b = body('clean');
  const stop = /const (\w+) = [^\n]*await stopLeftInInstall\(\)/.exec(b);
  assert.ok(stop, "what stopLeftInInstall() stopped is kept");
  assert.match(body('stopLeftInInstall'), /return left;/, 'stopLeftInInstall() returns what it stopped');
  const thrown = b.indexOf(`if (${stop[1]}.length) throw new Error(`);
  assert.ok(thrown >= 0, 'a throw when anything was stopped');
  for (const w of ['removeFolder(p)', 'takeStandInOffPath()', 'uninstall(']) assert.ok(b.indexOf(w) >= 0 && b.indexOf(w) < thrown, `${w} before the throw`);
});
