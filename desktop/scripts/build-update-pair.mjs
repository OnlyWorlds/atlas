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

for (const v of ['TAURI_SIGNING_PRIVATE_KEY', 'OW_DESKTOP_UPDATE_PUBKEY']) {
  if (!process.env[v]) throw new Error(`${v} is not set: the pair is signed with a key given by environment only`);
}
const N = process.env.OW_PAIR_N || '1.125.51';
const N1 = process.env.OW_PAIR_N1 || '1.125.52';
const dest = join(OUT, 'update-pair');
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
buildWeb('test');
// The pair's installer is the shipped template (src-tauri/nsis/installer.nsi) with its two shortcut
// calls taken out: a silent install would put OnlyWorlds.lnk on the Desktop and in the Start menu of
// the machine it runs on, a person's own folders there, and overwrite one of that name another
// OnlyWorlds tool made. Everything else, the install folder above all (P18), is the shipped form.
const template = readFileSync(join(DESKTOP, 'src-tauri', 'nsis', 'installer.nsi'), 'utf8');
const calls = ['    Call CreateOrUpdateStartMenuShortcut', '    Call CreateOrUpdateDesktopShortcut'];
let pairTemplate = template;
for (const c of calls) {
  if (pairTemplate.split(c).length !== 2) throw new Error('the template no longer holds exactly one: ' + c.trim());
  pairTemplate = pairTemplate.replace(c, '    ; the update pair: no shortcut (scripts/build-update-pair.mjs)');
}
// The bundle job (§6): "Delete app data" cannot be ticked in a silent uninstall. The pair's own
// template, and only it, ticks it when its uninstaller is given /OWDELETEDATA, so the runner's B7 and
// B7b rows read what the box does without changing what the shipped uninstaller does.
const unInitEnd = '  ${GetOptions} $CMDLINE "/UPDATE" $UpdateMode
  ${IfNot} ${Errors}
    StrCpy $UpdateMode 1
  ${EndIf}
FunctionEnd

Section Uninstall';
if (pairTemplate.split(unInitEnd).length !== 2) throw new Error('the template no longer holds un.onInit's /UPDATE read as written');
pairTemplate = pairTemplate.replace(unInitEnd, unInitEnd.replace('FunctionEnd', '  ; the update pair: the box ticked by /OWDELETEDATA (scripts/build-update-pair.mjs)
  ${GetOptions} $CMDLINE "/OWDELETEDATA" $R0
  ${IfNot} ${Errors}
    StrCpy $DeleteAppDataCheckboxState 1
  ${EndIf}
FunctionEnd'));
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
