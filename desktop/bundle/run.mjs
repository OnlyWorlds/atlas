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
//                                §8.6 passes (scripts/runner-guard.mjs): GitHub's hosted runner only.
//   ... -- <name> ...            only the files whose names start so
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [, , kind = 'anywhere', ...only] = process.argv;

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
  const { runnerOnly } = await import('../scripts/runner-guard.mjs');
  runnerOnly();
  const { elevated, makeUser, asUser, removeUser } = await import('./runner/users.mjs');
  if (elevated()) {
    // §6: the job is elevated. B4d and B4b's refusal run as the job's elevated user; every other row
    // runs as a standard local user the job makes, with that user's own environment.
    ok = run(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=1800000', ...files(join('runner', 'elevated'))]) && ok;
    const user = makeUser();
    try {
      const r = asUser(user, process.execPath, [join(here, 'run.mjs'), 'rows', ...only], { cwd: join(here, '..'), tag: 'rows' });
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
  const { runnerOnly } = await import('../scripts/runner-guard.mjs');
  runnerOnly();
  ok = run(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=1800000', ...files('runner')]);
} else {
  console.log('node bundle/run.mjs anywhere|runner [<name> ...]');
  process.exit(2);
}
process.exit(ok ? 0 : 1);
