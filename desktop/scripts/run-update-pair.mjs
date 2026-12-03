// P7 in the trial, end to end: two throwaway keys made inside this run (in the
// system's temp, never in the repository), the pair built and signed with the
// first, N+1 (and N+1 changed) signed with the second for the "another key"
// and "file and feed entry together" cases, then suite/shipped/update.spec.ts.
//   node desktop/scripts/run-update-pair.mjs [--no-build]   (OW_PAIR_GREP=<a case's words> runs that case alone)
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DESKTOP, OUT, REPO } from './build.mjs';
import { makeThrowawayKey } from './throwaway-key.mjs';

const N1 = process.env.OW_PAIR_N1 || '1.125.52';
const a = makeThrowawayKey();
const b = makeThrowawayKey();
const keyEnv = (k) => ({ TAURI_SIGNING_PRIVATE_KEY: k.TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: k.TAURI_SIGNING_PRIVATE_KEY_PASSWORD, OW_DESKTOP_UPDATE_PUBKEY: k.OW_DESKTOP_UPDATE_PUBKEY });
const run = (cmd, args, env, cwd = DESKTOP) => {
  const r = spawnSync(cmd, args, { cwd, shell: true, stdio: 'inherit', env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} exited ${r.status}`);
};
let other = null;
try {
  if (!process.argv.includes('--no-build')) run('node', ['scripts/build-update-pair.mjs'], keyEnv(a));
  other = mkdtempSync(join(tmpdir(), 'ow-other-sig-'));
  const installer = join(OUT, 'update-pair', `OnlyWorlds_${N1}_x64-setup.exe`);
  // the other key reaches the signer by environment too, never on a command line
  const sign = (file) => run('npx', ['tauri', 'signer', 'sign', JSON.stringify(file)], { TAURI_SIGNING_PRIVATE_KEY: b.TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: b.TAURI_SIGNING_PRIVATE_KEY_PASSWORD });
  // N+1 signed with the other key
  const copy = join(other, `OnlyWorlds_${N1}_x64-setup.exe`);
  writeFileSync(copy, readFileSync(installer));
  sign(copy);
  // the same byte the spec flips, then signed with the other key: file and feed entry changed together
  const changed = Buffer.from(readFileSync(installer));
  changed[changed.length - 10] ^= 0xff;
  const changedFile = join(other, 'changed.exe');
  writeFileSync(changedFile, changed);
  sign(changedFile);
  writeFileSync(join(other, 'changed.sig'), readFileSync(changedFile + '.sig'));
  run('node', [JSON.stringify(join(REPO, 'node_modules', '@playwright', 'test', 'cli.js')), 'test', '-c', 'suite/playwright.shipped.config.ts', 'shipped/update.spec.ts', ...(process.env.OW_PAIR_GREP ? ['-g', JSON.stringify(process.env.OW_PAIR_GREP)] : [])], { OW_PAIR_OTHER_SIG_DIR: other });
} finally {
  rmSync(a.dir, { recursive: true, force: true });
  rmSync(b.dir, { recursive: true, force: true });
  // the copies signed with the other key go too
  if (other) rmSync(other, { recursive: true, force: true });
}
