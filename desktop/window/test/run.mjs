// `npm run test:window` (§8.1): the app's page's own suite, anywhere. Builds the page (Vite, as the
// port builds) into desktop/out/window-standin, then runs the checks against the stand-in for the
// shell in a browser. Arguments after the script go to Playwright (a file, --grep, ...).
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const WINDOW = resolve(here, '..');
const REPO = resolve(WINDOW, '../..');
const out = process.env.OW_WINDOW_OUT || resolve(WINDOW, '../out/window-standin');
const bin = (n) => join(REPO, 'node_modules', '.bin', process.platform === 'win32' ? `${n}.cmd` : n);
const env = { ...process.env, OW_WINDOW_OUT: out };
const sh = (cmd, args) => spawnSync(`"${cmd}"`, args.map((a) => (/[\s"|&<>^()]/.test(a) ? JSON.stringify(a) : a)), { cwd: WINDOW, stdio: 'inherit', env, shell: true });

let r = sh(bin('tsc'), ['-p', 'tsconfig.json']);
if (r.status !== 0) process.exit(r.status ?? 1);
if (!process.env.OW_WINDOW_NO_BUILD) {
  r = sh(bin('vite'), ['build', '--logLevel', 'warn']);
  if (r.status !== 0) process.exit(r.status ?? 1);
}
r = sh(bin('playwright'), ['test', '-c', 'test/playwright.config.ts', ...process.argv.slice(2)]);
process.exit(r.status ?? 1);
