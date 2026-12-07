// asUser's ways out (code gate 5, S1; the owner's rulings on it). The rows as the standard user run
// through bundle/runner/as-user-run.mjs; here that very code runs with no credential (`name: null`),
// in the driver shape gate 5 used: Start-Process -ArgumentList with -PassThru and WaitForExit, as the
// caller's own account. Each way out but the happy one must say what happened: at the limit, what the
// program had written and its whole tree stopped; a program that cannot start, named; a parameter
// as-user.ps1 could not bind, named, never a hidden prompt. Every child here is a harmless node script
// in a scratch folder of this check's own under TEMP\ow-bundle; each is stopped by its pid at the end.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESKTOP, TEMP, alive, sleep } from '../lib.mjs';
import { removeFolder } from '../../service/test/lib/links.mjs';
import { runAs, runLine, asUserLine } from '../runner/as-user-run.mjs';

const DIR = join(TEMP, 'ow-bundle', `as-user-${process.pid}`);
mkdirSync(DIR, { recursive: true });
const ME = { name: null, out: DIR };
/** Every pid a child wrote, stopped at the end whatever the case did. */
const pids = [];

after(() => {
  for (const pid of pids) if (alive(pid)) { try { process.kill(pid); } catch { /* gone */ } }
  removeFolder(DIR);
});

/** A node script in the scratch folder: writes its pid, says one line, then sleeps `ms` (or ends). */
function child(name, ms) {
  const f = join(DIR, `${name}.mjs`);
  const pidFile = join(DIR, `${name}.pid`);
  writeFileSync(f, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nconsole.log('${name} is up');\n${ms ? `setTimeout(() => {}, ${ms});\n` : ''}`);
  return { f, pid: () => (existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : null) };
}

test('gate 5, S1: at the limit, what the program wrote is read back and its whole tree is stopped', async () => {
  const c = child('sleeper', 60000);
  const t0 = Date.now();
  const r = runAs(ME, process.execPath, [c.f], { tag: 'sleeper', timeoutMs: 5000 });
  const pid = c.pid();
  if (pid) pids.push(pid);
  assert.equal(r.code, 124, 'code 124 at the limit');
  assert.ok(Date.now() - t0 < 30000, 'back soon after the limit');
  assert.ok(pid, 'the sleeper started');
  assert.match(r.output, /sleeper is up/, 'its first line read back');
  for (let i = 0; i < 50 && alive(pid); i += 1) await sleep(100);
  assert.equal(alive(pid), false, `the sleeper (pid ${pid}) stopped with its tree`);
});

test('gate 5, S1: a program that cannot start is named in the output', () => {
  const missing = join(DIR, 'no-such-program.exe');
  const r = runAs(ME, missing, ['x'], { tag: 'missing', timeoutMs: 60000 });
  assert.notEqual(r.code, 0, 'not 0');
  assert.notEqual(r.code, 124, 'not the limit: as-user.ps1 ended by itself');
  assert.match(r.output, /no-such-program\.exe/, 'the missing program named');
});

test('gate 5, S1: a parameter as-user.ps1 could not bind is named in its output, never a hidden prompt', () => {
  const log = join(DIR, `unbound-${Date.now()}.log`);
  const line = asUserLine(process.execPath, [], '', log).replace(' -Out ', ' -Bogus x -Out ');
  assert.match(line, /-Bogus x -Out/);
  const r = runLine(ME, line, log, { timeoutMs: 60000 });
  assert.notEqual(r.code, 0, 'not 0');
  assert.notEqual(r.code, 124, 'not the limit');
  assert.match(r.output, /Bogus/, 'the parameter named');
});

test('gate 5, S1: as-user.ps1 with no -Exe says so at once (the inner line is non-interactive)', () => {
  const log = join(DIR, `no-exe-${Date.now()}.log`);
  // winArg quotes only a path that needs it: the runner's node path has no space (R15).
  const line = asUserLine(process.execPath, [], '', log).replace(/ -Exe (?:"[^"]*"|\S+)/, '');
  assert.doesNotMatch(line, / -Exe /);
  const t0 = Date.now();
  const r = runLine(ME, line, log, { timeoutMs: 20000 });
  assert.notEqual(r.code, 124, `not the limit (${Date.now() - t0} ms)`);
  assert.notEqual(r.code, 0, 'not 0');
  assert.match(r.output, /no -Exe/, 'the missing -Exe named');
});

test('gate 5, S1: the rows\' own limit ends inside the job, with room after it', () => {
  const yml = readFileSync(join(DESKTOP, '..', '.github', 'workflows', 'desktop.yml'), 'utf8');
  const job = Number(/\n  install-rows:\n(?:    .*\n)*?    timeout-minutes: (\d+)/.exec(yml)?.[1]);
  const rows = /tag: 'rows', timeoutMs: (\d+) \* 60000/.exec(readFileSync(join(DESKTOP, 'bundle', 'run.mjs'), 'utf8'));
  assert.ok(job > 0 && rows, 'the job\'s and the rows\' limits read');
  // the runner's ninth run: this step began 17 minutes into the job; the user's removal and the
  // absence step come after it
  const BEFORE = 17;
  const AFTER = 8;
  assert.ok(Number(rows[1]) <= job - BEFORE - AFTER, `the rows' ${rows[1]} minutes end inside the job's ${job}, ${BEFORE} before and ${AFTER} after`);
});

// Gate 5, note 1: every argument arrives whole through both layers (CommandLineToArgvW's rules):
// backslashes before a quote and before the closing quote, the program's arguments and -Exe, -Cwd, -Out.
const ECHO = join(DIR, 'echo.mjs');
writeFileSync(ECHO, "console.log(JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }));\n");
const echoed = (r) => JSON.parse(r.output.replace(/^\uFEFF/, '').trim().split(/\r?\n/).pop());

test('gate 5, note 1: the program\'s arguments arrive whole, backslashes before a quote and at the end among them', () => {
  const args = ['a\\"b', 'next', 'C:\\dir with space\\', 'after', '', 'sp ace', 'q"uote', "it's", '$x', '`b', 'ünï日本', '%PATH%', '^&|', 'tail\\\\', '\\\\"x\\\\', 'last'];
  const r = runAs(ME, process.execPath, [ECHO, ...args], { tag: 'args', timeoutMs: 60000 });
  assert.equal(r.code, 0, r.output);
  assert.deepEqual(echoed(r).argv, args);
});

test('gate 5, note 2: the line carries the named list only, never another OW_ name or the password', () => {
  const set = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_TEMP: 'C:\\rt', CI: 'true', OW_PAIR_N: '1.0.0', OW_PAIR_N1: '1.0.1', OW_API_KEY: 'a-secret', OW_SUITE_PIN: '1234', OW_ROW_PW: 'pw', ow_row_pw: 'pw2' };
  const was = {};
  for (const [k, v] of Object.entries(set)) { was[k] = process.env[k]; process.env[k] = v; }
  let line;
  try {
    line = asUserLine(process.execPath, [], '', join(DIR, 'env.log'));
  } finally {
    for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  const b64 = / -EnvB64 (\S+) /.exec(line)[1].replace(/^"|"$/g, '');
  const carried = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  assert.deepEqual(Object.keys(carried).map((k) => k.toUpperCase()).sort(), ['CI', 'GITHUB_ACTIONS', 'OW_PAIR_N', 'OW_PAIR_N1', 'RUNNER_ENVIRONMENT', 'RUNNER_TEMP']);
  assert.equal(carried.OW_PAIR_N, '1.0.0');
  assert.doesNotMatch(line, /a-secret|1234/);
});

test('gate 5, note 1: a program given no argument at all runs (an empty command line passed as such)', () => {
  const r = runAs(ME, 'hostname', [], { tag: 'none', timeoutMs: 60000 });
  assert.equal(r.code, 0, r.output);
  assert.match(r.output, /\S/, 'its line read back');
});

test('gate 5, note 1: a -Cwd ending in a backslash (a drive\'s root) arrives whole, -Out after it bound', () => {
  const root = DIR.slice(0, 3);
  assert.match(root, /^[A-Za-z]:\\$/);
  const r = runAs(ME, process.execPath, [ECHO], { cwd: root, tag: 'root', timeoutMs: 60000 });
  assert.equal(r.code, 0, r.output);
  assert.equal(echoed(r).cwd.toLowerCase(), root.toLowerCase());
});

test('gate 5, note 1: a working folder and a program path holding an apostrophe, $ and a space', () => {
  const odd = join(DIR, "it's a dir $x");
  mkdirSync(odd, { recursive: true });
  const r = runAs(ME, process.execPath, [ECHO], { tag: 'odd', timeoutMs: 60000, repo: odd });
  assert.equal(r.code, 0, r.output);
  // The runner's TEMP is an 8.3 name (RUNNER~1); the program reports the long one (R15).
  assert.equal(realpathSync.native(echoed(r).cwd), realpathSync.native(odd), 'the program started in the working folder given');
});
