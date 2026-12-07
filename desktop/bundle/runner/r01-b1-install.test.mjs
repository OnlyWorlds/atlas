// B1 and B2 on the runner (the bundle job, §3): the shipped installer run by `/S` into a folder of
// its own (`/D=`, last): each of the service's three files is byte-equal to the shipped service build
// it carried, and node.exe is Node's own file as published (the cache, trusted twice) with Node's
// own valid signature. The installed service's hello answers the installer's version; so does the
// shipped build's (desktop/out/shipped). Uninstalled: none of the three is left.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, existsSync, readFileSync, rmSync, join, OUT, SERVICE, SERVICE_FILES, LOCAL, ENV, shippedInstaller, runInstaller, verb, waitFor, versions, versionOf, clean } from './lib.mjs';

const DIR = join(LOCAL, 'ow-r01-install', 'OnlyWorlds');
after(clean);

test('B1: installed by /D=, the three files are the shipped build\'s, node.exe Node\'s own and signed; uninstalled, none is left', async () => {
  rmSync(join(LOCAL, 'ow-r01-install'), { recursive: true, force: true });
  assert.equal(runInstaller(shippedInstaller(), ['/S', `/D=${DIR}`]), 0, 'installed');
  const carried = join(OUT, 'installer', 'service');
  for (const f of SERVICE_FILES) assert.ok(readFileSync(join(DIR, f)).equals(readFileSync(join(carried, f))), `${f} byte-equal to the shipped service build`);
  const { NODE_VERSION } = await import('../../service/scripts/fetch-node.mjs');
  assert.ok(readFileSync(join(DIR, 'node.exe')).equals(readFileSync(join(SERVICE, 'out', 'node-cache', NODE_VERSION, 'node.exe'))), 'node.exe as published');
  const sig = spawnSync('powershell', ['-NoProfile', '-Command', `$s = Get-AuthenticodeSignature '${join(DIR, 'node.exe')}'; "$($s.Status)|$($s.SignerCertificate.Subject)"`], { encoding: 'utf8' }).stdout.trim();
  assert.match(sig, /^Valid\|.*(OpenJS|Node\.js)/i, sig);

  // B2: the installed (shipped) service's hello answers the installer's version
  const exe = join(DIR, 'onlyworlds-service.exe');
  assert.equal(versionOf(exe), versions().atlas);
  verb(['launch'], { exe });
  await waitFor(() => verb(['status'], { exe }).json?.state === 'on', 30000, 'the installed service');
  assert.equal(verb(['status'], { exe }).json.version, versions().atlas);
  verb(['quit'], { exe });
  await waitFor(() => verb(['status'], { exe }).json?.state === 'not_running', 15000, 'quit');

  assert.equal(runInstaller(join(DIR, 'uninstall.exe'), ['/S', `_?=${DIR}`]), 0, 'uninstalled');
  for (const f of SERVICE_FILES) assert.equal(existsSync(join(DIR, f)), false, `${f} left`);
});

test('B2: the shipped build\'s running service answers its version in the hello', async () => {
  const exe = join(OUT, 'shipped', 'onlyworlds-service.exe');
  assert.equal(versionOf(exe), versions().shell);
  spawnSync(exe, ['launch'], { env: ENV });
  await waitFor(() => verb(['status'], { exe }).json?.state === 'on', 30000, 'the shipped service');
  assert.equal(verb(['status'], { exe }).json.version, versions().shell);
  verb(['quit'], { exe });
  await waitFor(() => verb(['status'], { exe }).json?.state === 'not_running', 15000, 'quit');
});
