// How asUser (users.mjs) runs one program as the standard user: the PowerShell it hands
// Start-Process, the environment it carries, the output it reads back. Kept apart from users.mjs, which
// takes the guard as it loads, so the local check (bundle/test/b00-as-user) drives this very code on
// any computer with no credential (`user.name` null): the same Start-Process -PassThru and WaitForExit,
// with the caller's own account. It makes no user and changes no access list; with a credential it is
// reached only through users.mjs, after the guard.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(here, '..', '..', '..');
export const AS_USER_PS1 = join(here, 'as-user.ps1');
/**
 * The caller's names carried into the user's environment (code gate 5, note 2): those the rows read,
 * found by grep over bundle/runner/ and what it imports: the guard's (runner-guard.cjs: GITHUB_ACTIONS,
 * RUNNER_ENVIRONMENT, RUNNER_TEMP), CI, and the pair's versions (runner/lib.mjs: OW_PAIR_N,
 * OW_PAIR_N1). The rows read no OW_SUITE_* name. A name the rows come to read is added here.
 */
export const CARRIED = ['GITHUB_ACTIONS', 'RUNNER_ENVIRONMENT', 'RUNNER_TEMP', 'CI', 'OW_PAIR_N', 'OW_PAIR_N1'];

function ps(script, env = {}) {
  return spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env: { ...process.env, ...env } });
}

/**
 * Runs `exe args` as the user, with its own environment (as-user.ps1); its exit code and output.
 * The arguments go as base64 of the program's command line, built here by winArg (a JSON list in
 * -ArgumentList's command line lost its quotes to Windows' parser: the runner's sixth run). The wait is for that one process, never
 * Start-Process -Wait, which waits for every process it started (the service a `launch` leaves
 * running), and it ends at `timeoutMs` with code 124. One line per call says what ran and how it ended.
 * `user.name` null: no credential, the caller's own account (the local check only).
 */
export function runAs(user, exe, args = [], { cwd = '', tag = 'run', timeoutMs = 600000, repo = REPO } = {}) {
  const log = join(user.out, `${tag}-${Date.now()}.log`);
  return runLine(user, asUserLine(exe, args, cwd, log), log, { timeoutMs, repo, what: `${tag}): ${basename(exe)} ${args.length} argument(s)` });
}

/**
 * One Windows command-line argument, as CommandLineToArgvW (and the C runtime's and .NET's parsers)
 * reads it back (code gate 5, note 1): left bare unless empty or holding a space, a tab or a quote;
 * else in quotes, each quote escaped, and every run of backslashes doubled where it comes before a
 * quote, the closing one included (backslashes elsewhere are read as they are). Every argument of
 * both command lines is built here: the program's, and powershell's -File, -Exe, -Cwd and -Out.
 */
export function winArg(s) {
  s = String(s);
  if (s !== '' && !/[\s"]/.test(s)) return s;
  return `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/** The line powershell is started with: as-user.ps1 and its parameters. */
export function asUserLine(exe, args, cwd, log) {
  // the program's own command line, built here and handed over whole as base64 (no quote in it can
  // meet a parser on the way)
  const b64 = Buffer.from(args.map(winArg).join(' '), 'utf8').toString('base64');
  // -Credential hands the script the user's environment and none of the caller's: the names the rows
  // read are carried, by name (CARRIED), never every OW_ one (a key or PIN on a command line any
  // process can read) and never the user's password
  const carried = Object.fromEntries(Object.entries(process.env).filter(([k]) => CARRIED.includes(k.toUpperCase())));
  const envB64 = Buffer.from(JSON.stringify(carried), 'utf8').toString('base64');
  return `-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ${winArg(AS_USER_PS1)} -Exe ${winArg(exe)} -LineB64 ${winArg(b64)} -EnvB64 ${winArg(envB64)} -Cwd ${winArg(cwd)} -Out ${winArg(log)}`;
}

/**
 * What there is to read when as-user.ps1 wrote no -Out (code gate 5, S1): the program's own
 * `.stdout` and `.stderr` files as far as they got (read shared: Node opens a file for reading with
 * every share), and the caller's PowerShell's own words, under a line that says why.
 */
function unfinished(log, r, timeoutMs) {
  const why = r.status === 124 ? `the limit of ${timeoutMs} ms passed: the program and its tree were stopped` : `as-user.ps1 ended with code ${r.status} and wrote no output`;
  const parts = [`# as the standard user: ${why}; what was written follows`];
  for (const f of [`${log}.stdout`, `${log}.stderr`]) {
    if (!existsSync(f)) continue;
    let text = '';
    try { text = readFileSync(f, 'utf8'); } catch (e) { text = `(${f} could not be read: ${e.code})`; }
    if (text) parts.push(`# ${basename(f)}:`, text.trimEnd());
  }
  for (const [k, text] of [['stdout', r.stdout], ['stderr', r.stderr]]) if (text?.trim()) parts.push(`# the caller's ${k}:`, text.trimEnd());
  return parts.join('\n');
}

/** Starts `powershell <inner>` as the user and waits for it (runAs's second half; the check hands it lines of its own). */
export function runLine(user, inner, log, { timeoutMs = 600000, what = 'line)', repo = REPO } = {}) {
  const credential = user.name ? `$c = New-Object System.Management.Automation.PSCredential('${user.name}', (ConvertTo-SecureString $env:OW_ROW_PW -AsPlainText -Force)); ` : '';
  const as = user.name ? '-Credential $c -LoadUserProfile ' : '';
  const script = credential
    + `$p = Start-Process -FilePath powershell -ArgumentList '${inner.replace(/'/g, "''")}' ${as}-WorkingDirectory '${repo.replace(/'/g, "''")}' -WindowStyle Hidden -PassThru; `
    // at the limit the whole tree goes (taskkill /T, while as-user.ps1 still parents the program), never
    // as-user.ps1 alone, which left the program running (code gate 5, S1)
    + `$null = $p.Handle; if (-not $p.WaitForExit(${timeoutMs})) { taskkill /T /F /PID $p.Id | Out-Null; Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; exit 124 }; exit $p.ExitCode`;
  const t0 = Date.now();
  const r = ps(script, user.pw ? { OW_ROW_PW: user.pw } : {});
  const output = existsSync(log) ? readFileSync(log, 'utf8') : unfinished(log, r, timeoutMs);
  console.log(`# as the standard user (${what}, code ${r.status} in ${Date.now() - t0} ms`);
  return { code: r.status, output };
}
