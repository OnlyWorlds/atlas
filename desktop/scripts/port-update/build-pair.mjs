// The update pair off Windows (the Windows pair is scripts/build-update-pair.mjs): N and N+1 of the
// TEST build as the system's own run file, each with the updater's artifact and its signature, under
// desktop/out/port-update/<version>/:
//   Linux: OnlyWorlds_<v>_amd64.AppImage and its .sig (the AppImage is what the updater writes in place),
//          and from the same build OnlyWorlds_<v>_amd64.deb and its .sig (what the updater gives dpkg)
//   macOS: OnlyWorlds.app (N is placed from it) and OnlyWorlds.app.tar.gz with its .sig (what the
//          updater unpacks over the .app)
// Unsigned for the system (macOS: the linker's ad hoc signature), signed for the updater with a key
// given by environment only: TAURI_SIGNING_PRIVATE_KEY and TAURI_SIGNING_PRIVATE_KEY_PASSWORD
// (Tauri's names) sign, OW_DESKTOP_UPDATE_PUBKEY is compiled into both (update.rs). The key is a
// throwaway made inside the run (run-pair.mjs, scripts/throwaway-key.mjs), never the real one, and
// no run file leaves the runner.
//   OW_PAIR_N=1.125.51 OW_PAIR_N1=1.125.52 (defaults) node scripts/port-update/build-pair.mjs
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildWeb, buildWindow, gstreamerAllowlist, OUT, run, TARGET, TEST_SITE } from '../build.mjs';

for (const v of ['TAURI_SIGNING_PRIVATE_KEY', 'OW_DESKTOP_UPDATE_PUBKEY']) {
  if (!process.env[v]) throw new Error(`${v} is not set: the pair is signed with a key given by environment only`);
}
const mac = process.platform === 'darwin';
if (!mac && process.platform !== 'linux') throw new Error('build-pair.mjs makes the macOS and Linux pair; Windows has scripts/build-update-pair.mjs');
export const N = process.env.OW_PAIR_N || '1.125.51';
export const N1 = process.env.OW_PAIR_N1 || '1.125.52';
const DESKTOP_DIR = join(OUT, '..');
const BASE = JSON.parse(readFileSync(join(DESKTOP_DIR, 'src-tauri', 'tauri.conf.json'), 'utf8'));
const dest = join(OUT, 'port-update');
mkdirSync(dest, { recursive: true });

buildWeb('test');
buildWindow();
const target = mac ? 'aarch64-apple-darwin' : null;
for (const version of [N, N1]) {
  const overlay = {
    mainBinaryName: 'OnlyWorlds-test',
    build: { frontendDist: '../out/web-test' },
    version,
    // the test build's one added origin, as buildShell gives it
    app: { security: { csp: { ...BASE.app.security.csp, 'connect-src': BASE.app.security.csp['connect-src'] + ' ' + TEST_SITE } } },
    bundle: {
      createUpdaterArtifacts: true,
      ...(mac ? { icon: [...BASE.bundle.icon, 'icons/icon.icns'], macOS: { minimumSystemVersion: '11.0' } } : { linux: { appimage: { bundleMediaFramework: true } } }),
    },
    plugins: { updater: { pubkey: process.env.OW_DESKTOP_UPDATE_PUBKEY, endpoints: [], dangerousInsecureTransportProtocol: true } },
  };
  const overlayFile = join(OUT, `tauri.port-update-${version}.conf.json`);
  writeFileSync(overlayFile, JSON.stringify(overlay, null, 2));
  const args = ['tauri', 'build', '--config', JSON.stringify(overlayFile), '--features', 'test-build', '--bundles', mac ? 'app' : 'appimage,deb'];
  if (target) args.push('--target', target);
  // as buildRunFile: macOS unwinds (wry's catch of WebKit's exceptions), Linux carries the allowlist's plugins
  const env = mac ? { CARGO_PROFILE_RELEASE_PANIC: 'unwind' } : { GSTREAMER_PLUGINS_DIR: gstreamerAllowlist() };
  run('npx', args, { cwd: DESKTOP_DIR, env });
  const bundles = join(TARGET, ...(target ? [target] : []), 'release', 'bundle');
  const out = join(dest, version);
  mkdirSync(out, { recursive: true });
  if (mac) {
    const dir = join(bundles, 'macos');
    for (const f of ['OnlyWorlds.app.tar.gz', 'OnlyWorlds.app.tar.gz.sig']) {
      if (!existsSync(join(dir, f))) throw new Error(`not built: ${join(dir, f)} (found: ${readdirSync(dir).join(', ')})`);
      copyFileSync(join(dir, f), join(out, f));
    }
    cpSync(join(dir, 'OnlyWorlds.app'), join(out, 'OnlyWorlds.app'), { recursive: true, verbatimSymlinks: true });
  } else {
    for (const [kind, name] of [['appimage', `OnlyWorlds_${version}_amd64.AppImage`], ['deb', `OnlyWorlds_${version}_amd64.deb`]]) {
      const dir = join(bundles, kind);
      for (const f of [name, name + '.sig']) {
        if (!existsSync(join(dir, f))) throw new Error(`not built: ${join(dir, f)} (found: ${existsSync(dir) ? readdirSync(dir).join(', ') : 'no folder'})`);
        copyFileSync(join(dir, f), join(out, f));
      }
    }
  }
  console.log(`pair: ${out} (${readdirSync(out).join(', ')})`);
}
