// The shell's builds (§2c). Each is Atlas at the pin built a second time with
// VITE_ATLAS_SHELL (the test build adds VITE_ATLAS_TEST_DOOR), wrapped by the
// Tauri shell (the test build adds the cargo feature `test-build`).
//
//   node scripts/build.mjs shipped   -> desktop/out/shipped/OnlyWorlds.exe
//   node scripts/build.mjs test      -> desktop/out/test/OnlyWorlds-test.exe
//   node scripts/build.mjs shipped --installer
//                                    -> desktop/out/installer/OnlyWorlds_<version>_x64-setup.exe (unsigned),
//                                       the service's three files carried in it (the bundle job, §2a)
//   node scripts/build.mjs shipped --installer --release
//                                    -> the same installer with release/update.pub compiled in, so it
//                                       asks the release line's feed (src-tauri/src/update.rs). The
//                                       release hand signs it after; no build here holds a private key.
//   node scripts/build.mjs shipped --bundle   (macOS and Linux only; Windows has --installer)
//                                    -> macOS: desktop/out/bundle/OnlyWorlds_<version>_aarch64.app.zip,
//                                       the arm64 .app zipped by ditto (as Finder makes one)
//                                    -> Linux: desktop/out/bundle/OnlyWorlds_<version>_amd64.AppImage
//                                       and OnlyWorlds_<version>_amd64.deb, from the same build
//                                       Unsigned run files of the shipped build, Atlas's version: no
//                                       service (it is Windows-only), no updater key, no updater artifacts.
//   node scripts/build.mjs shipped --bundle --release   (Linux only)
//                                    -> the same AppImage and .deb with release/update.pub compiled in,
//                                       so they ask the release line's feed (src-tauri/src/update.rs),
//                                       and SHA256SUMS.txt beside them. The release hand signs them
//                                       after; no build here holds a private key.
//
// Every build gives the service the version it gives the app (the bundle job, §2c, §8.4):
// OW_SERVICE_VERSION, read by the service's program at compile time.
//
// Exported for build-update-pair.mjs: buildWeb(kind), buildShell(kind, opts).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { removeFolder } from '../service/test/lib/links.mjs';
import { DESKTOP_LICENSES } from './licenses.mjs';
import { writeSources } from './linux-sources.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const DESKTOP = resolve(here, '..');
export const REPO = resolve(DESKTOP, '..');
export const OUT = join(DESKTOP, 'out');
const TAURI_DIR = join(DESKTOP, 'src-tauri');
// Cargo's build output lives outside the repository: tens of thousands of
// files there made Vite's dev server (Atlas's own e2e, P8b) run out of memory
// watching them. CARGO_TARGET_DIR, when set, is kept.
export const TARGET = process.env.CARGO_TARGET_DIR || join(process.env.LOCALAPPDATA || tmpdir(), 'onlyworlds-desktop-build', 'target');
process.env.CARGO_TARGET_DIR = TARGET;

export function run(cmd, args, opts = {}) {
  console.log(`> ${cmd} ${args.join(' ')}${opts.cwd ? `   (in ${opts.cwd})` : ''}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: true, ...opts, env: { ...process.env, ...(opts.env ?? {}) } });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} exited ${r.status}`);
}

/** Atlas's own build, a second time, with the shell's flag (S1-S4). */
export function buildWeb(kind) {
  const outDir = join(OUT, kind === 'shipped' ? 'web-shipped' : 'web-test');
  const env = { VITE_ATLAS_SHELL: '1', ...(kind === 'shipped' ? {} : { VITE_ATLAS_TEST_DOOR: '1' }) };
  run('npm', ['run', 'changelog'], { cwd: REPO });
  run('npx', ['tsc', '--noEmit'], { cwd: REPO });
  run('npx', ['vite', 'build', '--outDir', JSON.stringify(outDir), '--emptyOutDir'], { cwd: REPO, env });
  // the logo's still (public/, so every build serves it, the app's and the web's alike): Atlas's
  // welcome panel rests its sigil on it under reduced motion, and in the app where the video cannot
  // play (WebKitGTK on Linux). Made from the logo video Atlas carries now, or the build stops.
  checkLogoStill(join(REPO, 'public', 'ow-logo.mp4'));
  if (!existsSync(join(outDir, LOGO_STILL))) throw new Error(`the web build in ${outDir} carries no ${LOGO_STILL} (public/${LOGO_STILL})`);
  // Atlas's own list is in the build already (vite.config.ts); beside it, the one of the program around it
  run('node', [JSON.stringify(join(here, 'licenses.mjs')), JSON.stringify(outDir)], { cwd: DESKTOP });
  for (const f of ['licenses.txt', DESKTOP_LICENSES]) if (!existsSync(join(outDir, f))) throw new Error(`the web build in ${outDir} carries no ${f}`);
  return outDir;
}

/**
 * A still of Atlas's logo video at its settled frame (6.5 s in: the whole mark, flat, as the macOS
 * picture shows it), WebP, 420x420, its black made transparent (so no dark disc where the page's
 * blend does not reach a poster). Made from Atlas's `public/ow-logo.mp4` with
 * `ffmpeg -ss 6.5 -i public/ow-logo.mp4 -frames:v 1 still.png`, then
 * `magick still.png ( +clone -colorspace gray -level 4%,35% ) -alpha off -compose copy_opacity -composite -quality 90 public/ow-logo-still.webp`.
 * Its first frame is black, so the still is not the first frame. One copy, in Atlas's `public/`,
 * which every web build serves; the app's builds carry it from there.
 */
export const LOGO_STILL = 'ow-logo-still.webp';
/** The sha256 of the `public/ow-logo.mp4` the still was made from. */
export const LOGO_STILL_SOURCE_SHA256 = '7513a6dddb5d2d066975fbbbc3aed1974ddabcca435e22d4cbd14def2598e9d3';

/** The still is of the logo video Atlas carries: when the video changes, the build stops and says so. */
export function checkLogoStill(mp4, want = LOGO_STILL_SOURCE_SHA256) {
  const got = createHash('sha256').update(readFileSync(mp4)).digest('hex');
  if (got !== want) throw new Error(`Atlas's logo video changed (${mp4}, sha256 ${got}): the logo's still public/${LOGO_STILL} needs a new frame of it (LOGO_STILL's recipe), then LOGO_STILL_SOURCE_SHA256 set to the new hash`);
}

const BASE = JSON.parse(readFileSync(join(TAURI_DIR, 'tauri.conf.json'), 'utf8'));
/** keel's test site (round B §7.2): the test build's only added origin. */
export const TEST_SITE = 'https://keel-staging.onrender.com';
/**
 * What the test build's views may do: the shell's own capabilities, and the mapper's and Tangle's once more for the
 * suite's own two tools (tools.rs, `planted` and `planted_game`), which no other build has. Named here and not in a file of capabilities/, which every
 * build carries.
 */
const TEST_CAPABILITIES = () => {
  const own = readdirSync(join(TAURI_DIR, 'capabilities')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(TAURI_DIR, 'capabilities', f), 'utf8')));
  const as = (id, of, whose) => ({ identifier: id, description: `The suite's own tool, in ${whose} place`, webviews: [id], permissions: own.find((c) => c.identifier === of).permissions });
  return [...own.map((c) => c.identifier), as('tool-planted', 'tool-mapper', 'the mapper\'s'), as('tool-planted-game', 'tool-tangle', 'Tangle\'s')];
};

/** Job 2: the app's page (desktop/window), built by Vite into desktop/out/window, which the shell carries. */
export function buildWindow() {
  const out = join(OUT, 'window');
  run('npx', ['tsc', '-p', JSON.stringify(join(DESKTOP, 'window', 'tsconfig.json'))], { cwd: REPO });
  run('npx', ['vite', 'build', '--config', JSON.stringify(join(DESKTOP, 'window', 'vite.config.mts'))], { cwd: REPO, env: { OW_WINDOW_OUT: out } });
  return out;
}

/**
 * The service's three files (the bundle job, §2a): one list for every build. `build:shipped` and
 * `build:test` place them beside the exe; the installers carry them as resources, each to the
 * install folder's root under its own name.
 */
export const SERVICE_FILES = ['onlyworlds-service.exe', 'node.exe', 'onlyworlds-service.mjs'];

/** The version the shell's own config gives the app (`build:shipped`, `build:test`). */
export const SHELL_VERSION = BASE.version;

/**
 * Job 2 (§8.1): the service's matching build, made as the service makes it (its own node.exe fetched
 * as today). The bundle job (§2c): `version`, the version this build gives the app, is the
 * service's too, by OW_SERVICE_VERSION.
 */
export function buildService(kind, version) {
  if (!version) throw new Error('buildService: the version this build gives the app is required (the bundle job, §2c)');
  run('npm', ['run', kind === 'shipped' ? 'build:shipped' : 'build:test'], { cwd: join(DESKTOP, 'service'), env: { OW_SERVICE_VERSION: version } });
  return join(DESKTOP, 'service', 'out', kind);
}

/** The installer's resources (map form): each of the service's files to the install folder's root. */
export function serviceResources(service) {
  // relative to src-tauri: an absolute C:/ path reads as a URL to Tauri
  return Object.fromEntries(SERVICE_FILES.map((f) => [`../service/out/${service}/${f}`, f]));
}

/**
 * The Tauri shell around it. `bundle` makes the NSIS installer (the shipped installer and the update
 * pair), carrying the service's build `service` names ('shipped' or 'test') as resources.
 */
export function buildShell(kind, { version, bundle = false, updater = false, identifier, nsisTemplate, service } = {}) {
  if (bundle && !service) throw new Error('an installer carries the service: name its build (the bundle job, §2a)');
  const resources = bundle ? { resources: serviceResources(service) } : {};
  const test = kind !== 'shipped';
  const web = join(OUT, test ? 'web-test' : 'web-shipped');
  const overlay = {
    mainBinaryName: test ? 'OnlyWorlds-test' : 'OnlyWorlds',
    // relative to src-tauri: an absolute C:/ path reads as a URL to Tauri
    build: { frontendDist: test ? '../out/web-test' : '../out/web-shipped' },
    ...(version ? { version } : {}),
    ...(identifier ? { identifier } : {}),
    // the test build talks to keel's test site (round B, P12, P15): its policy gains that origin and nothing else
    ...(test ? { app: { security: { csp: { ...BASE.app.security.csp, 'connect-src': BASE.app.security.csp['connect-src'] + ' ' + TEST_SITE }, capabilities: TEST_CAPABILITIES() } } } : {}),
    ...(updater ? { bundle: { ...resources, createUpdaterArtifacts: true, ...(nsisTemplate ? { windows: { nsis: { installMode: 'currentUser', template: nsisTemplate } } } : {}) }, plugins: { updater: { pubkey: process.env.OW_DESKTOP_UPDATE_PUBKEY ?? '', endpoints: [], dangerousInsecureTransportProtocol: true, windows: { installMode: 'quiet' } } } } : (bundle ? { bundle: resources } : {})),
  };
  mkdirSync(OUT, { recursive: true });
  const overlayFile = join(OUT, `tauri.${kind}.conf.json`);
  writeFileSync(overlayFile, JSON.stringify(overlay, null, 2));
  buildWindow();
  // the tools in tabs, on Windows alone: each archive had and its hash checked, or the build stops
  if (process.platform === 'win32') run('node', [JSON.stringify(join(here, 'tools.mjs'))], { cwd: DESKTOP });
  const args = ['tauri', 'build', '--config', JSON.stringify(overlayFile)];
  if (test) args.push('--features', 'test-build');
  if (bundle) args.push('--bundles', 'nsis'); else args.push('--no-bundle');
  run('npx', args, { cwd: DESKTOP });
  // off Windows the binary has no extension (the Linux walk's test build, desktop/walk/build-test.mjs)
  const exeName = process.platform === 'win32' ? `${overlay.mainBinaryName}.exe` : overlay.mainBinaryName;
  const built = join(TARGET, 'release', exeName);
  if (!existsSync(built)) throw new Error('no exe at ' + built);
  return { built, exeName };
}

export function placeExe(kind, built, exeName, serviceDir) {
  const dir = join(OUT, kind);
  removeFolder(dir);
  mkdirSync(dir, { recursive: true });
  copyFileSync(built, join(dir, exeName));
  // job 2 (§8.1): the build's folder also holds the service's matching build, from the one list
  if (serviceDir) {
    for (const f of SERVICE_FILES) copyFileSync(join(serviceDir, f), join(dir, f));
  }
  // what the build was made from, for the suite's check that out/<kind> is the tree's
  const git = (...a) => spawnSync('git', a, { cwd: DESKTOP, encoding: 'utf8' }).stdout ?? '';
  // a porcelain line is two status letters, a space, the path: never trimmed before the cut
  const dirty = git('status', '--porcelain').split(/\r?\n/).filter(Boolean).map(l => l.slice(3));
  writeFileSync(join(dir, 'built-from.json'), JSON.stringify({ head: git('rev-parse', 'HEAD').trim(), dirty, at: new Date().toISOString() }, null, 2) + '\n');
  console.log(`built ${join(dir, exeName)}`);
  return join(dir, exeName);
}

/**
 * Linux: the GStreamer plugins the AppImage carries, copied into desktop/out/gst-plugins. The
 * allowlist bounds them: the plugin files (`.../gstreamer-1.0/libgst*.so`) of GStreamer's own core
 * package and of its base and good packages, as dpkg lists them on the build system, so no plugin
 * the build system happens to have (libav, the bad and ugly sets, the GL and X sets) is ever
 * carried. Without the core's elements WebKitGTK's audio sink was built with a hole in it
 * (GStreamer-CRITICAL at Atlas's first screen, measured on the runner). The folder holds files
 * only, each replaced by name.
 */
export const GSTREAMER_PACKAGES = ['libgstreamer1.0-0', 'gstreamer1.0-plugins-base', 'gstreamer1.0-plugins-good'];

/**
 * Of the allowlist, the plugins the AppImage carries (SHOULD-3, by measure): the 12 WebKitGTK's web
 * process loads on the runner at Atlas's first screen (WebKitGTK 2.50.4, GStreamer 1.20;
 * GStreamer's own log, GST_PLUGIN_LOADING), its player and audio sink: playback, app, autodetect and
 * the sinks autodetect tries (pulseaudio, jack, oss4, ossaudio), coreelements, audioconvert,
 * audioresample, audiofx, volume. The first screen's video is refused there before any pipeline
 * (the app's scheme), so nothing of a video's own loads; a video played on the runner (VP9 WebM,
 * a road measured and not built) loaded seven more: typefindfunctions, matroska, vpx, videoconvert,
 * videoscale, videofilter, deinterlace. ALSA's sink is not on the allowlist (Ubuntu ships it in
 * gstreamer1.0-alsa): on a system without PulseAudio, autodetect finds no working sink, as on the
 * runner, and the muted logo needs none.
 */
export const GSTREAMER_PLUGINS = [
  'app', 'audioconvert', 'audiofx', 'audioresample', 'autodetect', 'coreelements',
  'jack', 'oss4', 'ossaudio', 'playback', 'pulseaudio', 'volume',
];

/** The one line `--bundle` says on a Linux system without dpkg, which lists the allowlist's packages. */
export const NEEDS_DPKG = '--bundle on Linux needs dpkg, which lists the GStreamer packages the AppImage carries plugins from; this system has none (build on Ubuntu 22.04 or Debian).';

/** Is dpkg on this system? */
export function hasDpkg() {
  const r = spawnSync('dpkg', ['--version'], { encoding: 'utf8' });
  return !r.error && r.status === 0;
}

export function gstreamerAllowlist() {
  const packages = GSTREAMER_PACKAGES;
  if (!hasDpkg()) throw new Error(NEEDS_DPKG);
  const r = spawnSync('dpkg', ['-L', ...packages], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`dpkg -L ${packages.join(' ')} failed (${r.status}): ${r.stderr || r.error}`);
  const allowed = r.stdout.split('\n').filter(p => /\/gstreamer-1\.0\/libgst[^/]*\.so$/.test(p) && existsSync(p));
  if (allowed.length === 0) throw new Error(`dpkg -L ${packages.join(' ')} lists no GStreamer plugin`);
  const plugins = chosenPlugins(allowed);
  const dir = join(OUT, 'gst-plugins');
  mkdirSync(dir, { recursive: true });
  // linuxdeploy copies every file of this folder into the AppImage: it must be a real folder (never
  // a link to another), holding the allowlist's plugin files and nothing else
  checkPluginFolder(dir);
  for (const n of readdirSync(dir)) rmSync(join(dir, n), { force: true });
  for (const p of plugins) copyFileSync(p, join(dir, p.slice(p.lastIndexOf('/') + 1)));
  checkPluginFolder(dir, new Set(plugins.map(p => p.slice(p.lastIndexOf('/') + 1))));
  console.log(`GStreamer plugins: ${plugins.length} of the allowlist's ${allowed.length} (${packages.join(', ')}) in ${dir}`);
  return dir;
}

/**
 * Of the allowlist's plugin files (full paths), the ones `GSTREAMER_PLUGINS` names, each found
 * once; a name the allowlist lacks fails the build (a plugin carried from outside it is never the
 * answer).
 */
export function chosenPlugins(allowed, names = GSTREAMER_PLUGINS) {
  const file = (p) => p.slice(p.lastIndexOf('/') + 1);
  const chosen = names.map(n => {
    const found = allowed.filter(p => file(p) === `libgst${n}.so`);
    if (found.length !== 1) throw new Error(`GStreamer plugin ${n}: ${found.length ? 'listed twice' : 'not on the allowlist'} (${GSTREAMER_PACKAGES.join(', ')})`);
    return found[0];
  });
  return chosen;
}

/**
 * The plugin folder as linuxdeploy will read it: a folder (by lstat, so a link to a folder is
 * refused), each entry a plain file named `libgst*.so`, and with `want`, exactly those names.
 * Anything else (a link, a subfolder, a stray file) is refused, never removed.
 */
export function checkPluginFolder(dir, want = null) {
  const st = lstatSync(dir);
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error(`${dir} must be a folder of its own (it is ${st.isSymbolicLink() ? 'a link' : 'not a folder'})`);
  const names = readdirSync(dir);
  const extra = names.filter(n => !/^libgst[^/]*\.so$/.test(n) || !lstatSync(join(dir, n)).isFile() || (want && !want.has(n)));
  if (extra.length) throw new Error(`${dir} holds what the AppImage must not carry: ${extra.join(', ')}`);
  if (want) {
    const missing = [...want].filter(n => !names.includes(n));
    if (missing.length) throw new Error(`${dir} lacks allowlisted plugins: ${missing.join(', ')}`);
  }
}

/**
 * Off Windows: the system's own run file of the shipped build (the web build already made), beside
 * buildShell rather than through it, so no Windows build changes. macOS: an arm64 `.app` (the icon
 * list gains icon.icns for this build only), zipped into desktop/out/bundle with ditto. Linux: an
 * AppImage, made on the oldest system it is meant to run on (Ubuntu 22.04 in CI), carrying
 * GStreamer's core, base and good plugins from that system (`gstreamerAllowlist`), and from the
 * same build a .deb, which carries none of them: apt installs what its control file names.
 * Neither carries the service or updater artifacts, and neither is signed; an updater key only in
 * the Linux release (`--bundle --release`), whose key the caller sets before.
 */
export function buildRunFile(version) {
  const mac = process.platform === 'darwin';
  if (!mac && process.platform !== 'linux') throw new Error(`--bundle makes the macOS and Linux run files; ${process.platform} has none`);
  if (!mac && process.arch !== 'x64') throw new Error(`the AppImage is built on x64 (amd64), not ${process.arch}`);
  const target = mac ? 'aarch64-apple-darwin' : null;
  const overlay = {
    mainBinaryName: 'OnlyWorlds',
    // relative to src-tauri, as buildShell's
    build: { frontendDist: '../out/web-shipped' },
    version,
    // macOS 11 is the arm64 binary's own floor (Apple silicon shipped with it): the bundle says so
    // rather than Tauri's default 10.13
    ...(mac ? { bundle: { icon: [...BASE.bundle.icon, 'icons/icon.icns'], macOS: { minimumSystemVersion: '11.0' } } } : {}),
    // Linux: the AppImage carries the GStreamer plugins Atlas's first screen loads, from the allowlist of
    // GStreamer's core, base and good plugins (`GSTREAMER_PLUGINS`, `gstreamerAllowlist`; the start
    // refuses any other plugin, libav among them). Without any its
    // GStreamer found no plugin at all, so Atlas's first screen (its <video>) found no audio sink and
    // WebKitGTK's web process for Atlas crashed on it, leaving Atlas's view blank (measured on the runner).
    ...(mac ? {} : { bundle: { linux: { appimage: { bundleMediaFramework: true } } } }),
  };
  mkdirSync(OUT, { recursive: true });
  const overlayFile = join(OUT, 'tauri.bundle.conf.json');
  writeFileSync(overlayFile, JSON.stringify(overlay, null, 2));
  buildWindow();
  const args = ['tauri', 'build', '--config', JSON.stringify(overlayFile), '--bundles', mac ? 'app' : 'appimage,deb'];
  if (target) args.push('--target', target);
  // macOS: the release profile's `panic = "abort"` makes every frame unable to unwind, so an
  // Objective-C exception WebKit raises inside wry's answer to a request the page has already
  // dropped (`WKURLSchemeTask didFinish` on a stopped task) ends the app instead of reaching the
  // catch wry puts around it (the first run file's start aborted on Atlas's first screen). The run
  // file unwinds, and a Rust panic in it still aborts by its hook (menu_mac.rs, abort_on_panic);
  // Windows's builds keep the profile as it is.
  // Linux: linuxdeploy's GStreamer plugin copies every file of the folder it is given; it is given
  // the allowlist's folder, never the system's whole plugin folder
  const env = mac ? { CARGO_PROFILE_RELEASE_PANIC: 'unwind' } : { GSTREAMER_PLUGINS_DIR: gstreamerAllowlist() };
  run('npx', args, { cwd: DESKTOP, env });
  const bundles = join(TARGET, ...(target ? [target] : []), 'release', 'bundle');
  // desktop/out/bundle holds files only, each replaced by name: no folder is ever removed here
  const dir = join(OUT, 'bundle');
  mkdirSync(dir, { recursive: true });
  for (const n of readdirSync(dir)) {
    if (/^OnlyWorlds_.*(\.(app\.zip|AppImage|deb)|_linux-sources\.txt)$/.test(n)) rmSync(join(dir, n), { force: true });
  }
  if (mac) {
    const app = join(bundles, 'macos', 'OnlyWorlds.app');
    if (!existsSync(app)) throw new Error('no .app at ' + app);
    // the .app as a person gets it: the zip (the bundle job starts what it unpacks)
    const zip = join(dir, `OnlyWorlds_${version}_aarch64.app.zip`);
    run('ditto', ['-c', '-k', '--keepParent', JSON.stringify(app), JSON.stringify(zip)]);
    console.log(`built ${zip}`);
    return { zip };
  }
  const name = `OnlyWorlds_${version}_amd64.AppImage`;
  const made = join(bundles, 'appimage', name);
  if (!existsSync(made)) {
    const found = existsSync(join(bundles, 'appimage')) ? readdirSync(join(bundles, 'appimage')).join(', ') : 'no appimage folder';
    throw new Error(`no ${name} in ${join(bundles, 'appimage')} (found: ${found})`);
  }
  const placed = join(dir, name);
  copyFileSync(made, placed);
  chmodSync(placed, 0o755);
  console.log(`built ${placed}`);
  // the plugins are copied out of the allowlist's folder, so their packages are named here as well
  writeSources(placed, version, dir, GSTREAMER_PACKAGES);
  const debName = `OnlyWorlds_${version}_amd64.deb`;
  const debMade = join(bundles, 'deb', debName);
  if (!existsSync(debMade)) {
    const found = existsSync(join(bundles, 'deb')) ? readdirSync(join(bundles, 'deb')).join(', ') : 'no deb folder';
    throw new Error(`no ${debName} in ${join(bundles, 'deb')} (found: ${found})`);
  }
  const deb = join(dir, debName);
  copyFileSync(debMade, deb);
  console.log(`built ${deb}`);
  return { appimage: placed, deb };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const kind = process.argv[2];
  const installer = process.argv.includes('--installer');
  if (kind !== 'shipped' && kind !== 'test') throw new Error('usage: build.mjs shipped|test [--installer]');
  if (installer && kind !== 'shipped') throw new Error('--installer is for the shipped build only');
  // the macOS and Linux run files (buildRunFile); Windows's own is the installer
  const bundle = process.argv.includes('--bundle');
  if (bundle && process.platform === 'win32') {
    console.error('--bundle makes the macOS and Linux run files. On Windows, use --installer: node scripts/build.mjs shipped --installer');
    process.exit(1);
  }
  if (bundle && (kind !== 'shipped' || installer)) throw new Error('--bundle is for the shipped build alone (no --installer)');
  if (bundle && process.argv.includes('--release') && process.platform !== 'linux') throw new Error('--bundle --release is the Linux release (the AppImage and the .deb); there is no macOS release yet');
  // Linux: the AppImage's plugins come from dpkg's lists; said in one line before any build starts
  if (bundle && process.platform === 'linux' && !hasDpkg()) {
    console.error(NEEDS_DPKG);
    process.exit(1);
  }
  const release = process.argv.includes('--release');
  if (release && !installer && !bundle) throw new Error('--release is for the shipped installer, or on Linux the shipped run files (--bundle)');
  // The release line's public half, compiled in only here (update.rs reads it at compile time); every
  // other shipped build carries no key and checks for nothing.
  if (release) process.env.OW_DESKTOP_UPDATE_PUBKEY = readFileSync(join(DESKTOP, 'release', 'update.pub'), 'utf8').trim();
  else if (kind === 'shipped') delete process.env.OW_DESKTOP_UPDATE_PUBKEY;
  // A release ships no path of the machine that built it: the crates' sources under cargo's home
  // (a user's folder) and this repository are remapped in every panic message and debug path,
  // for the app and the service alike (both are built by cargo under this environment).
  if (release) {
    const cargoHome = process.env.CARGO_HOME || join(homedir(), '.cargo');
    const remaps = [`--remap-path-prefix=${cargoHome}=cargo`, `--remap-path-prefix=${REPO}=atlas`];
    process.env.CARGO_ENCODED_RUSTFLAGS = [process.env.CARGO_ENCODED_RUSTFLAGS, ...remaps].filter(Boolean).join('\x1f');
  }
  buildWeb(kind);
  if (bundle) {
    // Atlas's own version, as the installer's; no service off Windows (rung one there is the shell alone)
    const made = buildRunFile(JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).version);
    // the Linux release: both files' sums beside them, for the release hand to check before it signs
    if (release) {
      const files = [made.appimage, made.deb];
      const sums = files.map((f) => `${createHash('sha256').update(readFileSync(f)).digest('hex')}  ${f.split(/[\\/]/).pop()}`).join('\n') + '\n';
      writeFileSync(join(OUT, 'bundle', 'SHA256SUMS.txt'), sums);
      console.log(`release: ${files.join(', ')}\n${sums}`);
    }
  } else if (installer) {
    // The NSIS installer, unsigned and with no updater artifacts: for trying the app by hand, or with
    // --release the build the release hand signs. Its version is Atlas's own, and the service it
    // carries is built with it (the bundle job, §2a, §2c).
    const version = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).version;
    buildService('shipped', version);
    buildShell(kind, { version, bundle: true, service: 'shipped' });
    const nsis = join(TARGET, 'release', 'bundle', 'nsis');
    const setups = readdirSync(nsis).filter(n => n.endsWith('-setup.exe') && n.includes(`_${version}_`));
    if (setups.length !== 1) throw new Error(`expected one installer for ${version} in ${nsis}, found: ${setups.join(', ') || 'none'}`);
    const dir = join(OUT, 'installer');
    removeFolder(dir);
    mkdirSync(dir, { recursive: true });
    copyFileSync(join(nsis, setups[0]), join(dir, setups[0]));
    // the bundle job's checks (B1, B2): the NSIS script the bundler generated for it, and the service's
    // files it carries, kept beside it (the bundler's own folder is written over by the next build)
    copyFileSync(join(TARGET, 'release', 'nsis', 'x64', 'installer.nsi'), join(dir, 'installer.nsi'));
    mkdirSync(join(dir, 'service'), { recursive: true });
    for (const f of SERVICE_FILES) copyFileSync(join(DESKTOP, 'service', 'out', 'shipped', f), join(dir, 'service', f));
    console.log(`built ${join(dir, setups[0])}`);
  } else {
    const serviceDir = buildService(kind, SHELL_VERSION);
    const { built, exeName } = buildShell(kind);
    placeExe(kind, built, exeName, serviceDir);
  }
}
