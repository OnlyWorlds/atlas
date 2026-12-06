// The suite (spec §6).
//   node test/run.mjs anywhere   (npm test)              the checks with no Windows in them: cargo's
//                                                        tests (S1, S9, S10 over the stand-in pipe, the
//                                                        writers' and sentences' unit tests) and S11
//   node test/run.mjs windows    (npm run test:windows)  everything that touches a real pipe, an access
//                                                        list, a real process: against out/test/
//   node test/run.mjs windows s2 s7                      only those files
// Each run of the program sets OW_SERVICE_NO_TRAY=1 and a pipe suffix of its own (test/lib/harness.mjs).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SERVICE = resolve(here, '..');
const [, , kind = 'anywhere', ...only] = process.argv;

function run(cmd, args, opts = {}) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd: SERVICE, stdio: 'inherit', shell: false, ...opts, env: { ...process.env, ...(opts.env ?? {}) } });
  return r.status === 0;
}

function files(dir) {
  return readdirSync(join(here, dir))
    .filter((f) => f.endsWith('.test.mjs'))
    .filter((f) => only.length === 0 || only.some((o) => f.startsWith(o)))
    .map((f) => join('test', dir, f));
}

const exe = join(SERVICE, 'out', 'test', 'onlyworlds-service.exe');
let ok = true;
if (kind === 'anywhere') {
  ok = run(process.execPath, ['scripts/bundle-glue.mjs']) && ok;
  ok = run(process.execPath, ['scripts/gen-lists.mjs']) && ok;
  if (only.length === 0 || only.includes('cargo')) {
    ok = run('cargo', ['test', '--features', 'test-build', '--', '--test-threads', '4']) && ok;
  }
  const list = files('anywhere');
  if (list.length) {
    if (!existsSync(exe)) {
      console.log('out/test/ is not built: S11 drives the program itself. Run `npm run build:test` first.');
      ok = false;
    } else {
      ok = run(process.execPath, ['--test', '--test-concurrency=1', ...list]) && ok;
    }
  }
} else if (kind === 'windows') {
  if (process.platform !== 'win32') {
    console.log('These checks run on Windows only; none of them is called done here.');
    process.exit(1);
  }
  if (!existsSync(exe)) {
    console.log('out/test/ is not built. Run `npm run build:test` first.');
    process.exit(1);
  }
  ok = run(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=900000', ...files('windows')]);
} else {
  console.log('node test/run.mjs anywhere|windows');
  process.exit(2);
}
process.exit(ok ? 0 : 1);
