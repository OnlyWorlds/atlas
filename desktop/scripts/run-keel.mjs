// P12 and P15 on keel's test site: the owner's lab account read from an env file outside the
// repository (OW_STAGING_USER, OW_STAGING_PASSWORD, and OW_STAGING_PIN when the owner adds it) into this run's environment only, then
// suite/specs/signin.spec.ts. The values are never printed, logged or written anywhere.
//   node desktop/scripts/run-keel.mjs <path to staging.env> [playwright args, e.g. -g "P15"]
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DESKTOP, REPO } from './build.mjs';

const [file, ...rest] = process.argv.slice(2);
if (!file) throw new Error('usage: run-keel.mjs <staging.env> [playwright args]');
const vars = {};
for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
  if (m) vars[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
}
if (!vars.OW_STAGING_USER || !vars.OW_STAGING_PASSWORD) throw new Error('the env file holds no OW_STAGING_USER and OW_STAGING_PASSWORD');
const r = spawnSync('node', [join(REPO, 'node_modules', '@playwright', 'test', 'cli.js'), 'test', '-c', 'suite/playwright.config.ts', 'specs/signin.spec.ts', ...rest], {
  cwd: DESKTOP,
  stdio: 'inherit',
  env: { ...process.env, OW_SUITE_KEEL: '1', OW_SUITE_KEEL_LOGIN: vars.OW_STAGING_USER, OW_SUITE_KEEL_PASSWORD: vars.OW_STAGING_PASSWORD, ...(vars.OW_STAGING_PIN ? { OW_SUITE_KEEL_PIN: vars.OW_STAGING_PIN } : {}) },
});
process.exit(r.status ?? 1);
