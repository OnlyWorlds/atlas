// B1's list and B2 (the bundle job, §3), read from the builds on this computer:
// - B1: the shipped installer's file list, read from the NSIS script the bundler generated for it
//   (kept as desktop/out/installer/installer.nsi), is the app, the service's three files and the
//   uninstaller; each of the three comes from the shipped service build; the hooks are in it. The
//   same for each of the update pair, from the test service build, when the pair is built.
// - B2: in each build the app's scripts make, `onlyworlds-service.exe --version` prints the version
//   that build gives the app (`--version` of a shipped build is the one verb run here); in the test
//   build, the running service's hello answers it too (its `status`, through the door). The hello of
//   the shipped and installer builds is the runner's (bundle/runner/).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { DESKTOP, OUT, SERVICE_FILES, sandbox, installFrom, startService, startBridge, verb, cleanup, versionOf, versions, read } from '../lib.mjs';

const boxes = [];
after(async () => { for (const sb of boxes) await cleanup(sb); });
const v = versions();

/** What an NSIS script copies into the install folder: each `File` line's name there, and the uninstaller. */
function fileList(nsi) {
  const text = read(nsi);
  const install = text.slice(text.indexOf('Section Install'), text.indexOf('SectionEnd', text.indexOf('Section Install')));
  const files = [];
  for (const m of install.matchAll(/^\s*File (?:\/a )?(?:"\/oname=([^"]+)" )?"([^"]+)"/gm)) files.push({ name: m[1] ?? basename(m[2]), from: m[2] });
  const main = /^!define MAINBINARYNAME "([^"]+)"/m.exec(text)[1];
  const mainSrc = /^!define MAINBINARYSRCPATH "([^"]+)"/m.exec(text)[1];
  for (const f of files) if (f.from === '${MAINBINARYSRCPATH}') { f.name = `${main}.exe`; f.from = mainSrc; }
  const uninst = /WriteUninstaller "\$INSTDIR\\([^"]+)"/.exec(install);
  return { files, uninstaller: uninst?.[1], text, main };
}

function readsAsList(nsi, mainExe, serviceKind) {
  const { files, uninstaller, text } = fileList(nsi);
  assert.deepEqual(files.map((f) => f.name).sort(), [mainExe, ...SERVICE_FILES].sort(), 'the app and the service\'s three files');
  assert.equal(uninstaller, 'uninstall.exe');
  for (const f of files.filter((x) => SERVICE_FILES.includes(x.name))) {
    assert.match(f.from.replace(/\\/g, '/'), new RegExp(`/service/out/${serviceKind}/${f.name.replace('.', '\\.')}$`), `${f.name} from the ${serviceKind} service build`);
  }
  assert.match(text, /^!include "[^"]*hooks\.nsh"$/m, 'the hooks included');
  for (const h of ['NSIS_HOOK_PREINSTALL', 'NSIS_HOOK_POSTINSTALL', 'NSIS_HOOK_PREUNINSTALL', 'NSIS_HOOK_POSTUNINSTALL']) assert.match(text, new RegExp(`!insertmacro ${h}`));
}

test('B1: the shipped installer\'s list is the app, the service\'s three files and the uninstaller', () => {
  const nsi = join(OUT, 'installer', 'installer.nsi');
  assert.ok(existsSync(nsi), 'run `npm run build:installer` first');
  readsAsList(nsi, 'OnlyWorlds.exe', 'shipped');
});

test('B1: each of the update pair carries the test service and the hooks', (t) => {
  const pair = join(OUT, 'update-pair');
  const nsis = existsSync(pair) ? readdirSync(pair).filter((f) => /^installer-.*\.nsi$/.test(f)) : [];
  if (!nsis.length) return t.skip('the pair is not built here: the runner\'s install-rows job runs this case right after it builds the pair (the runner\'s second run, R6)');
  for (const f of nsis) readsAsList(join(pair, f), 'OnlyWorlds-test.exe', 'test');
});

test('B2: --version in each build is the version that build gives the app', (t) => {
  const builds = [
    ['build:shipped', join(OUT, 'shipped', 'onlyworlds-service.exe'), v.shell],
    ['build:test', join(OUT, 'test', 'onlyworlds-service.exe'), v.shell],
    ['build:installer', join(OUT, 'installer', 'service', 'onlyworlds-service.exe'), v.atlas],
  ];
  const pair = join(OUT, 'update-pair');
  if (existsSync(pair)) for (const d of readdirSync(pair).filter((f) => f.startsWith('service-'))) builds.push([`the pair's ${d.slice(8)}`, join(pair, d, 'onlyworlds-service.exe'), d.slice(8)]);
  let seen = 0;
  for (const [name, exe, want] of builds) {
    if (!existsSync(exe)) { t.diagnostic(`${name}: not built here`); continue; }
    seen += 1;
    const got = versionOf(exe);
    assert.equal(got, want, `${name}: ${exe} prints ${got}${got === v.cargo ? ", Cargo.toml's version" : ''}`);
  }
  assert.ok(seen >= 3, 'the shipped, test and installer builds are all built');
});

test('B2: the test build\'s running service answers the version in its hello, and its bridge too', async () => {
  const sb = sandbox('b2-hello');
  boxes.push(sb);
  installFrom(sb, join(OUT, 'test'));
  await startService(sb);
  assert.equal(verb(sb, ['status']).json.version, v.shell);
  const br = startBridge(sb);
  const r = await br.init('b2');
  assert.equal(r.result.serverInfo.version, v.shell);
  br.close();
  await br.exited;
});
