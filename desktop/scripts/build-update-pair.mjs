// §9.7: the update pair. N and N+1 of the TEST build, N+1's version higher,
// the same identifier, each an NSIS installer installed per user, named as
// Tauri names them (OnlyWorlds_<x.y.z>_x64-setup.exe) with its .sig beside it,
// under desktop/out/update-pair/, each with the service's files it carries beside it in
// service-<version>/ (the bundle job, §2d).
//
// The key reaches it only by environment: TAURI_SIGNING_PRIVATE_KEY and
// TAURI_SIGNING_PRIVATE_KEY_PASSWORD (Tauri's names) for signing, and
// OW_DESKTOP_UPDATE_PUBKEY, the public key both builds verify with (compiled
// in). No key is written into the repository. In the trial the key is a
// throwaway made inside the run (scripts/throwaway-key.mjs), never the real one.
//
//   OW_PAIR_N=1.125.51 OW_PAIR_N1=1.125.52 (defaults) npm run build:update-pair
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildService, buildShell, buildWeb, DESKTOP, OUT, SERVICE_FILES, TARGET } from './build.mjs';
import { pairTemplateOf } from './pair-template.mjs';
import { removeFolder } from '../service/test/lib/links.mjs';

for (const v of ['TAURI_SIGNING_PRIVATE_KEY', 'OW_DESKTOP_UPDATE_PUBKEY']) {
  if (!process.env[v]) throw new Error(`${v} is not set: the pair is signed with a key given by environment only`);
}
const N = process.env.OW_PAIR_N || '1.125.51';
const N1 = process.env.OW_PAIR_N1 || '1.125.52';
const dest = join(OUT, 'update-pair');
removeFolder(dest);
mkdirSync(dest, { recursive: true });
buildWeb('test');
// The pair's own template (scripts/pair-template.mjs): the shipped one less its two shortcut calls,
// and "Delete app data" ticked by /OWDELETEDATA.
const pairTemplate = pairTemplateOf(readFileSync(join(DESKTOP, 'src-tauri', 'nsis', 'installer.nsi'), 'utf8'));
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'installer-pair.nsi'), pairTemplate);
for (const version of [N, N1]) {
  // OW_PAIR_N1_IDENTIFIER: a planted fault only (§6 "a changed identifier"), never set for the real pair
  const identifier = version === N1 ? process.env.OW_PAIR_N1_IDENTIFIER : undefined;
  // the bundle job (§2d): each of the pair carries the test service, built with its own version, and
  // the hooks (the shipped template's, through tauri.conf.json), so one update moves both
  const serviceDir = buildService('test', version);
  buildShell('pair', { version, bundle: true, updater: true, identifier, nsisTemplate: '../out/installer-pair.nsi', service: 'test' });
  // what this installer carries, kept beside it for the bundle's checks (B1, B2 on the pair)
  const carried = join(dest, `service-${version}`);
  mkdirSync(carried, { recursive: true });
  for (const f of SERVICE_FILES) copyFileSync(join(serviceDir, f), join(carried, f));
  copyFileSync(join(TARGET, 'release', 'nsis', 'x64', 'installer.nsi'), join(dest, `installer-${version}.nsi`));
  const dir = join(TARGET, 'release', 'bundle', 'nsis');
  const name = `OnlyWorlds_${version}_x64-setup.exe`;
  for (const f of [name, name + '.sig']) {
    if (!existsSync(join(dir, f))) throw new Error('not built: ' + join(dir, f));
    copyFileSync(join(dir, f), join(dest, f));
  }
  console.log(`pair: ${join(dest, name)} (+ .sig)`);
}
