// The guard (the bundle job, §8.6): an installer, an uninstaller, the pair's update and a shipped
// service's verb run only where three tests pass.
//   1. GITHUB_ACTIONS is `true`;
//   2. RUNNER_ENVIRONMENT is `github-hosted`;
//   3. before the job's first install, there is no uninstall key of OnlyWorlds under HKCU (the
//      template's UNINSTKEY, read from the template) and no install folder; nor (gate 1, A-S3)
//      %LOCALAPPDATA%\OnlyWorlds, ~\.codex, %APPDATA%\Claude or Claude Code's file in the home.
// The third is taken once, by the workflow's first step (`node desktop/scripts/runner-guard.mjs
// --first`), which then leaves the marker `ow-guard-ok` in RUNNER_TEMP. Every script that runs one
// of those checks the first two and the marker (`runnerOnly`), and exits 1 with `runner only` otherwise.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const DESKTOP = resolve(here, '..');
export const MARKER = 'ow-guard-ok';

/** The template's UNINSTKEY with PRODUCTNAME put in: `Software\Microsoft\Windows\CurrentVersion\Uninstall\OnlyWorlds`. */
export function uninstallKey() {
  const nsi = readFileSync(join(DESKTOP, 'src-tauri', 'nsis', 'installer.nsi'), 'utf8');
  const m = /^!define UNINSTKEY "([^"]+)"/m.exec(nsi);
  if (!m) throw new Error('the template defines no UNINSTKEY');
  const product = JSON.parse(readFileSync(join(DESKTOP, 'src-tauri', 'tauri.conf.json'), 'utf8')).productName;
  return m[1].replace('${PRODUCTNAME}', product);
}

/** The per-user install folder the template picks: `%LOCALAPPDATA%\Programs\OnlyWorlds`. */
export function installFolder(env = process.env) {
  const product = JSON.parse(readFileSync(join(DESKTOP, 'src-tauri', 'tauri.conf.json'), 'utf8')).productName;
  return join(env.LOCALAPPDATA ?? '', 'Programs', product);
}

/** Tests 1 and 2, and the marker; the reason it fails, or null. */
export function guardProblem(env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true') return 'GITHUB_ACTIONS is not true';
  if (env.RUNNER_ENVIRONMENT !== 'github-hosted') return 'RUNNER_ENVIRONMENT is not github-hosted';
  if (!env.RUNNER_TEMP || !existsSync(join(env.RUNNER_TEMP, MARKER))) return `no ${MARKER} in RUNNER_TEMP`;
  return null;
}

/** Exits 1 with `runner only` unless the guard passes. Called before anything is installed or started. */
export function runnerOnly(env = process.env) {
  const why = guardProblem(env);
  if (why) {
    console.log('runner only');
    console.error(`(${why})`);
    process.exit(1);
  }
}

/**
 * Test 3's reason to refuse, or null (gate 1, A-S3: the AI apps' and OnlyWorlds's own folders too):
 * the uninstall key under HKCU (`hasKey(key)`), the install folder, %LOCALAPPDATA%\OnlyWorlds, ~\.codex,
 * %APPDATA%\Claude or Claude Code's file in the home, any of them there before the job made it.
 */
export function firstProblem(env, hasKey) {
  if (env.GITHUB_ACTIONS !== 'true' || env.RUNNER_ENVIRONMENT !== 'github-hosted') return "not GitHub's hosted runner";
  const key = `HKCU\\${uninstallKey()}`;
  if (hasKey(key)) return `${key} is there before the first install`;
  const there = [
    installFolder(env),
    join(env.LOCALAPPDATA ?? '', 'OnlyWorlds'),
    join(env.USERPROFILE ?? '', '.codex'),
    join(env.APPDATA ?? '', 'Claude'),
    join(env.USERPROFILE ?? '', '.claude' + '.json'),
  ].filter((p) => existsSync(p));
  if (there.length) return `${there.join(', ')} ${there.length === 1 ? 'is' : 'are'} there before the job made it`;
  return null;
}

/** Test 3, taken once by the workflow's first step; then the marker. */
function first() {
  const env = process.env;
  const why = firstProblem(env, (key) => spawnSync('reg', ['query', key], { encoding: 'utf8' }).status === 0);
  if (why) { console.log(`runner only: ${why}`); process.exit(1); }
  writeFileSync(join(env.RUNNER_TEMP, MARKER), `${new Date().toISOString()}\n`);
  console.log(`guard: no uninstall key, no install folder, no OnlyWorlds or AI app folder; ${MARKER} left in RUNNER_TEMP`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--first')) first();
  else { runnerOnly(); console.log('guard: passes'); }
}
