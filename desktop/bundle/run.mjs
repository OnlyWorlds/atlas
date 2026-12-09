// The bundle's checks (the bundle job, §6, §8.1).
//   npm run test:bundle          the checks that run on any Windows computer without an install:
//                                the service's cargo checks of this job (tests_bundle: B5 over the
//                                stand-in pipe, B11's S1 new key and control), then bundle/test/
//                                against the builds (`npm run build:shipped`, `build:test` and
//                                `build:installer` first). `connect release` and `connect restore`
//                                run only with OW_SERVICE_CLIENT_HOME and OW_SERVICE_CLIENT_PATH set
//                                to folders of the test's own (service/test/lib/client-guard.mjs).
//   npm run test:bundle:runner   the install rows (bundle/runner/): installs, upgrades, the pair's
//                                update and uninstalls. They refuse to start unless the guard of
//                                §8.6 passes (scripts/runner-guard.cjs): GitHub's hosted runner only.
//   ... -- <name> ...            only the files whose names start so
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [, , kind = 'anywhere', ...only] = process.argv;

// Every check here spawns Windows PowerShell (powershell.exe, 5.1). Started from PowerShell 7 (the
// hosted runner's default shell), it inherits 7's PSModulePath, finds 7's own copy of a module such as
// Microsoft.PowerShell.Security first and cannot load it ("found in the module ... but the module
// could not be loaded"; the runner's fifth run, at the first standard user). So the 7 entries are
// dropped here, before any child starts, and what was dropped is printed.
if (process.platform === 'win32' && process.env.PSModulePath) {
  const parts = process.env.PSModulePath.split(';');
  // 7's own folders only: Documents\PowerShell, Program Files\PowerShell and PowerShell\7*; another
  // program's ...\PowerShell\Modules (SQL Server's tools) stays. Keyed to the hosted runner's 7 (the
  // toolcache's, an MSI install); not covered (code gate 5, note 3, left as ruled): the Microsoft
  // Store's $PSHOME (...\WindowsApps\Microsoft.PowerShell_7...\Modules), a dotnet global tool's, a zip
  // or scoop install's, a localized or redirected Documents (...\OneDrive\Dokumente\PowerShell\Modules),
  // Program Files (x86)\PowerShell\Modules; and any ...\PowerShell\7<x>\Modules is dropped though
  // another program's. The steps that start Windows PowerShell outside this script
  // (run-update-pair.mjs, absence.spec.ts) get no such drop.
  const seven = (p) => /[\\/](Documents|Program Files)[\\/]PowerShell[\\/]Modules[\\/]?$/i.test(p) || /[\\/]PowerShell[\\/]7[^\\/]*[\\/]Modules[\\/]?$/i.test(p);
  const dropped = parts.filter(seven);
  if (dropped.length) {
    process.env.PSModulePath = parts.filter((p) => !seven(p)).join(';');
    console.log(`PSModulePath: PowerShell 7's entries dropped for Windows PowerShell's children: ${dropped.join('; ')}`);
  }
}

function files(dir) {
  return readdirSync(join(here, dir))
    .filter((f) => f.endsWith('.test.mjs'))
    .filter((f) => only.length === 0 || only.some((o) => f.startsWith(o)))
    .sort()
    .map((f) => join(here, dir, f));
}

function run(cmd, args, opts = {}) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  return spawnSync(cmd, args, { stdio: 'inherit', ...opts }).status === 0;
}

let ok = true;
if (kind === 'anywhere') {
  if (process.platform !== 'win32') { console.log('The bundle\'s checks run on Windows.'); process.exit(1); }
  if (only.length === 0 || only.includes('cargo')) {
    ok = run('cargo', ['test', '--features', 'test-build', 'tests_bundle', '--', '--test-threads', '2'], { cwd: join(here, '..', 'service') }) && ok;
  }
  const list = files('test');
  if (list.length) ok = run(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=900000', ...list]) && ok;
} else if (kind === 'runner') {
  // the guard first: nothing below may start off GitHub's hosted runner
  const { runnerOnly } = await import('../scripts/runner-guard.cjs');
  runnerOnly();
  const { elevated, makeUser, asUser, removeUser } = await import('./runner/users.mjs');
  if (elevated()) {
    // §6: the job is elevated. B4d and B4b's refusal run as the job's elevated user; every other row
    // runs as a standard local user the job makes, with that user's own environment.
    ok = run(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=1800000', ...files(join('runner', 'elevated'))]) && ok;
    const user = makeUser();
    try {
      // The limit ends inside the job, so a hang is cut here, with what the rows wrote printed below,
      // never by GitHub's cut, which prints nothing of them (code gate 5, S1). The job has 60 minutes
      // (desktop.yml, install-rows); in the runner's ninth run this step began 17 minutes in (16:17:17 to
      // 16:34:07). 60 - 17 = 43 left for the elevated rows above, this call, the user's removal and the
      // absence step after; 35 here leaves 8 for the rest. A longer build before this step shrinks that 8.
      const r = asUser(user, process.execPath, [join(here, 'run.mjs'), 'rows', ...only], { cwd: join(here, '..'), tag: 'rows', timeoutMs: 35 * 60000 });
      console.log(r.output);
      ok = r.code === 0 && ok;
    } finally {
      removeUser(user);
    }
  } else {
    console.log('the job is not elevated: the rows run as its own (standard) user; B4d and B4b\'s refusal need an elevated user and are skipped');
    ok = run(process.execPath, [join(here, 'run.mjs'), 'rows', ...only]);
  }
} else if (kind === 'rows') {
  // the rows themselves, as the user they run as; the guard again (the marker readable by this user)
  const { runnerOnly } = await import('../scripts/runner-guard.cjs');
  runnerOnly();
  ok = run(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=1800000', ...files('runner')]);
} else {
  console.log('node bundle/run.mjs anywhere|runner [<name> ...]');
  process.exit(2);
}
process.exit(ok ? 0 : 1);
