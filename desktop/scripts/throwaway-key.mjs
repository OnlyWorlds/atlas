// A throwaway update key, made inside one run and never kept (P7, §8: the one
// exception to "a builder never signs"). Written to a fresh folder in the
// system's temp, outside the repository; returns the three variables
// build-update-pair.mjs reads, and prints only the public key when run directly.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

export function makeThrowawayKey() {
  const dir = mkdtempSync(join(tmpdir(), 'ow-throwaway-key-'));
  const password = randomBytes(18).toString('hex');
  const key = join(dir, 'throwaway.key');
  const r = spawnSync('npx', ['tauri', 'signer', 'generate', '--ci', '-w', JSON.stringify(key), `--password=${password}`, '-f'], { cwd: join(import.meta.dirname, '..'), shell: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('tauri signer generate: ' + r.stderr + r.stdout);
  return {
    dir,
    TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, 'utf8').trim(),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password,
    OW_DESKTOP_UPDATE_PUBKEY: readFileSync(key + '.pub', 'utf8').trim(),
  };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  // Run directly, it says where the key is and prints the public key alone: a private key or its
  // password is never printed, not even a throwaway's (the owner's gate, NOTE-11)
  const k = makeThrowawayKey();
  process.stdout.write(`a throwaway key in ${k.dir} (private key and password not printed)
public key: ${k.OW_DESKTOP_UPDATE_PUBKEY}
`);
}
