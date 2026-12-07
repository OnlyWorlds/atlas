// The standard user the install rows run as when the job is elevated (the bundle job, §6): made in
// the run with a password made in the run, never kept or printed (it reaches PowerShell by
// environment only), given read access to the checkout and to RUNNER_TEMP's marker, and removed
// with its profile at the end. GitHub's hosted runner only (the guard is taken by run.mjs first).
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runnerOnly } from '../../scripts/runner-guard.cjs';

// the guard before anything here can make a user or change an access list (gate 1, A-M1)
runnerOnly();

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, '..', '..', '..');

function ps(script, env = {}) {
  return spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', env: { ...process.env, ...env } });
}

/** Whether this process runs elevated (its token's integrity is high). */
export function elevated() {
  return /S-1-16-12288/.test(spawnSync('whoami', ['/groups'], { encoding: 'utf8' }).stdout);
}

/** Makes the user; its name and password (the password only in the returned object). */
export function makeUser() {
  const name = `owrow${randomBytes(3).toString('hex')}`;
  const pw = `Ow!${randomBytes(18).toString('base64url')}9a`;
  const r = ps(`$s = ConvertTo-SecureString $env:OW_ROW_PW -AsPlainText -Force; New-LocalUser -Name '${name}' -Password $s -PasswordNeverExpires -AccountNeverExpires | Out-Null; Add-LocalGroupMember -Group 'Users' -Member '${name}'`, { OW_ROW_PW: pw });
  if (r.status !== 0) throw new Error('the standard user could not be made: ' + r.stderr);
  // read and run the checkout; read the marker
  spawnSync('icacls', [REPO, '/grant', `${name}:(OI)(CI)RX`, '/T', '/Q']);
  const marker = join(process.env.RUNNER_TEMP, 'ow-guard-ok');
  spawnSync('icacls', [process.env.RUNNER_TEMP, '/grant', `${name}:(RX)`, '/Q']);
  spawnSync('icacls', [marker, '/grant', `${name}:(R)`, '/Q']);
  const out = join(process.env.RUNNER_TEMP, 'ow-rows');
  mkdirSync(out, { recursive: true });
  spawnSync('icacls', [out, '/grant', `${name}:(OI)(CI)M`, '/Q']);
  // the node the job uses
  spawnSync('icacls', [dirname(process.execPath), '/grant', `${name}:(OI)(CI)RX`, '/T', '/Q']);
  return { name, pw, out };
}

/**
 * Runs `exe args` as the user, with its own environment (as-user.ps1); its exit code and output.
 * The arguments go as base64 of their JSON list (a JSON list in -ArgumentList's command line lost its
 * quotes to Windows' parser: the runner's sixth run). The wait is for that one process, never
 * Start-Process -Wait, which waits for every process it started (the service a `launch` leaves
 * running), and it ends at `timeoutMs` with code 124. One line per call says what ran and how it ended.
 */
export function asUser(user, exe, args = [], { cwd = '', tag = 'run', timeoutMs = 600000 } = {}) {
  const log = join(user.out, `${tag}-${Date.now()}.log`);
  const b64 = Buffer.from(JSON.stringify(args), 'utf8').toString('base64');
  // -Credential hands the script the user's environment and none of the caller's: the runner's names
  // and the run's own OW_ ones are carried by name (never the user's password).
  const carried = Object.fromEntries(Object.entries(process.env)
    .filter(([k]) => /^(GITHUB_ACTIONS|RUNNER_ENVIRONMENT|RUNNER_TEMP|CI)$/i.test(k) || (/^OW_/i.test(k) && k.toUpperCase() !== 'OW_ROW_PW')));
  const envB64 = Buffer.from(JSON.stringify(carried), 'utf8').toString('base64');
  const inner = `-NoProfile -ExecutionPolicy Bypass -File "${join(here, 'as-user.ps1')}" -Exe "${exe}" -ArgsB64 ${b64} -EnvB64 ${envB64} -Cwd "${cwd}" -Out "${log}"`;
  const script = `$c = New-Object System.Management.Automation.PSCredential('${user.name}', (ConvertTo-SecureString $env:OW_ROW_PW -AsPlainText -Force)); `
    + `$p = Start-Process -FilePath powershell -ArgumentList '${inner.replace(/'/g, "''")}' -Credential $c -LoadUserProfile -WorkingDirectory '${REPO}' -WindowStyle Hidden -PassThru; `
    + `$null = $p.Handle; if (-not $p.WaitForExit(${timeoutMs})) { Stop-Process -Id $p.Id -Force; exit 124 }; exit $p.ExitCode`;
  const t0 = Date.now();
  const r = ps(script, { OW_ROW_PW: user.pw });
  const output = existsSync(log) ? readFileSync(log, 'utf8') : r.stderr;
  console.log(`# as the standard user (${tag}): ${basename(exe)} ${args.length} argument(s), code ${r.status} in ${Date.now() - t0} ms`);
  return { code: r.status, output };
}

/** The user's own folders, read as the user. */
export function userFolders(user) {
  const r = asUser(user, 'powershell', ['-NoProfile', '-Command', "[Environment]::GetFolderPath('UserProfile'); [Environment]::GetFolderPath('LocalApplicationData'); [Environment]::GetFolderPath('ApplicationData')"], { tag: 'folders' });
  const [home, local, roaming] = r.output.trim().split(/\r?\n/).map((s) => s.trim());
  return { home, local, roaming };
}

/** Removes the user and its profile. */
export function removeUser(user) {
  ps(`Get-CimInstance Win32_UserProfile | Where-Object { $_.LocalPath -like '*\\${user.name}' } | Remove-CimInstance; Remove-LocalUser -Name '${user.name}'`);
}
