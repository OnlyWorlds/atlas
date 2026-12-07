// The bundle job's planted faults (its §6: each check shown red on its planted fault, then green with
// the plant removed). `npm run plant:bundle [-- <id> ...]` (in desktop/): each plant replaces one
// exact text in one file, the build it lives in is made again, its check is run and must read red;
// then the file is put back as it was, the build made again, and the same check must read green.
// Each outcome is a line of desktop/measurements/bundle-planted.jsonl.
//
// A plant marked `runner` is a fault of an install row: it is listed here for the runner, where we
// show it red and green; this script does not run it (no installer runs on a person's computer).
import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const DESKTOP = join(here, '..');
const SERVICE = join(DESKTOP, 'service');
const LOG = join(DESKTOP, 'measurements', 'bundle-planted.jsonl');
const SHELL_VERSION = JSON.parse(readFileSync(join(DESKTOP, 'src-tauri', 'tauri.conf.json'), 'utf8')).version;
const HOOKS = 'src-tauri/nsis/hooks.nsh';

// build: 'none' (the check reads the file itself), 'svc' (the service's test build made again, with
// the test build's version, and put into desktop/out/test), 'installer' (npm run build:installer),
// 'desktop-test' (npm run build:test). check: { cargo: <filter> } or { node: [<file>, <name pattern>] }.
const PLANTS = [
  { id: 'B1-left-out', row: 'B1: one file left out of the list', file: 'scripts/build.mjs',
    find: "export const SERVICE_FILES = ['onlyworlds-service.exe', 'node.exe', 'onlyworlds-service.mjs'];",
    put: "export const SERVICE_FILES = ['onlyworlds-service.exe', 'onlyworlds-service.mjs']; // PLANTED: node.exe left out",
    build: 'installer', check: { node: ['b01-b02-builds', "shipped installer's list"] } },
  { id: 'B2-cargo-version', row: "B2: one build left on Cargo.toml's version", file: 'scripts/build.mjs',
    find: "{ cwd: join(DESKTOP, 'service'), env: { OW_SERVICE_VERSION: version } });",
    put: "{ cwd: join(DESKTOP, 'service'), env: kind === 'test' ? {} : { OW_SERVICE_VERSION: version } }); // PLANTED",
    build: 'desktop-test', check: { node: ['b01-b02-builds', 'B2: --version'] } },
  { id: 'B5-compares-nothing', row: 'B5: a bridge that compares nothing', file: 'service/src/bridge/mod.rs',
    find: '!= Some(self.opts.version.as_str()) => {',
    put: '!= Some(self.opts.version.as_str()) && false => { // PLANTED',
    build: 'none', check: { cargo: 'tests_bundle::b5' } },
  { id: 'B5-attach-first', row: 'B5: a bridge that attaches before it compares', file: 'service/src/bridge/mod.rs',
    find: '!= Some(self.opts.version.as_str()) => {\n                link.sender.close();',
    put: '!= Some(self.opts.version.as_str()) => {\n                let _ = self.request(&link, "ow/attach", json!({"client": {"name": "planted"}}), HELLO_WAIT).await; // PLANTED\n                link.sender.close();',
    build: 'none', check: { cargo: 'tests_bundle::b5' } },
  { id: 'B5-not-ours-after-rename', row: "B5: a bridge that answers not_ours's sentence after its file was renamed", file: 'service/src/main.rs',
    find: 'win::pipe::connect_checked(&pipe, &exe, std::time::Duration::from_secs(2))',
    put: 'win::pipe::connect_checked(&pipe, &win::sec::process_image(std::process::id()).unwrap_or(exe.clone()), std::time::Duration::from_secs(2)) /* PLANTED: its image as it is now */',
    build: 'svc', check: { node: ['b05-old-bridge', 'B5'] } },
  { id: 'B6-wider', row: 'B6: a sweep by a wider pattern', file: 'service/src/sweep.rs',
    find: 'ASIDE.iter().any(|base| name.strip_prefix(base).map(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())).unwrap_or(false))',
    put: 'name.contains(".old") // PLANTED: a wider pattern',
    build: 'svc', check: { node: ['b06-sweep', 'B6'] } },
  { id: 'B7b-writes-nothing', row: 'B7b: a connect release that writes nothing', file: 'service/src/connect/reconnect.rs',
    find: '    k.save(FILE, &file).map_err(',
    put: '    Ok::<(), std::io::Error>(()).map_err( // PLANTED: nothing written\n',
    build: 'svc', check: { node: ['b07b-verbs', 'release unconnects all three'] } },
  { id: 'B7b-none-no-file', row: 'B7b: a connect release that writes nothing when no AI app is connected', file: 'service/src/connect/reconnect.rs',
    find: '    let k = kept(env);\n    k.save(FILE, &file)',
    put: '    let k = kept(env);\n    if file.clients.is_empty() { return Ok(json!({"released": released, "failed": failed})); } // PLANTED\n    k.save(FILE, &file)',
    build: 'svc', check: { node: ['b07b-verbs', 'with no AI app connected'] } },
  { id: 'B7b-left-after-success', row: 'B7b: a connect restore that leaves the file after success', file: 'service/src/connect/reconnect.rs',
    find: '    if left.is_empty() {\n        let _ = std::fs::remove_file(k.path(FILE));',
    put: '    if left.is_empty() {\n        // PLANTED: the file left',
    build: 'svc', check: { node: ['b07b-verbs', 'restore within the hour'] } },
  { id: 'B7b-past-the-hour', row: 'B7b: a restore from a file past the hour', file: 'service/src/connect/reconnect.rs',
    find: '    if !fresh(&file.written, SystemTime::now()) {',
    put: '    if false && !fresh(&file.written, SystemTime::now()) { // PLANTED',
    build: 'svc', check: { node: ['b07b-verbs', 'past the hour'] } },
  { id: 'B7b-dropped-kept', row: 'B7b: a dropped client kept', file: 'service/src/connect/reconnect.rs',
    find: '            Ok(c) if c["found"] == json!(false) => dropped.push(client.clone()),',
    put: '            Ok(c) if c["found"] == json!(false) => { dropped.push(client.clone()); left.push(client.clone()); } // PLANTED',
    build: 'svc', check: { node: ['b07b-verbs', 'not found is dropped'] } },
  { id: 'B7b-no-launch', row: 'B7b: no launch after an "uninstall first" with the service running', file: 'service/src/connect/reconnect.rs',
    find: '"launch": file.service_running, "stale": false',
    put: '"launch": false, "stale": false /* PLANTED */',
    build: 'svc', check: { node: ['b07b-verbs', 'restore within the hour'] } },
  { id: 'B7b-hook-reads', row: 'B7b: a hook that reads reconnect.json itself', file: HOOKS,
    find: '  ; 2. the service comes back only if it was there\n',
    put: '  ; 2. the service comes back only if it was there\n  FileOpen $9 "$LOCALAPPDATA\\OnlyWorlds\\service\\reconnect.json" r ; PLANTED\n',
    build: 'none', check: { node: ['b07b-verbs', 'never read reconnect.json'] } },
  { id: 'B4b-quit-first', row: 'B4b: a hook that quits, renames or releases before the app check', file: HOOKS,
    find: '  !insertmacro CheckIfAppIsRunning "$INSTDIR\\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"\n  StrCpy $OwFoundRunning 0\n  ${If} ${FileExists} "$INSTDIR\\${OW_SERVICE}"\n    ; 2. found running?  3.-5. quit, wait, rename aside\n    !insertmacro OW_FindRunning',
    put: '  StrCpy $OwFoundRunning 0\n  ${If} ${FileExists} "$INSTDIR\\${OW_SERVICE}"\n    ; 2. found running?  3.-5. quit, wait, rename aside\n    !insertmacro OW_FindRunning\n    !insertmacro OW_QuitAndWait ; PLANTED: a quit before the app check\n    !insertmacro CheckIfAppIsRunning "$INSTDIR\\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"',
    build: 'none', check: { node: ['b00-hooks-read', 'B4b'] } },
  { id: 'B4-start', row: 'B4: start in place of launch', file: HOOKS,
    find: '      !insertmacro OW_Verb "launch"', put: '      !insertmacro OW_Verb "start" ; PLANTED',
    build: 'none', check: { node: ['b00-hooks-read', 'B4: the hooks start'] } },
  { id: 'B7-release-in-update', row: 'B7: connect release in update mode', file: HOOKS,
    find: '    ${If} $UpdateMode <> 1\n      ${If} $OwFoundRunning = 1\n        !insertmacro OW_Verb "connect release --service-running"',
    put: '    ${If} 1 = 1 ; PLANTED: in update mode too\n      ${If} $OwFoundRunning = 1\n        !insertmacro OW_Verb "connect release --service-running"',
    build: 'none', check: { node: ['b00-hooks-read', 'B7: connect release only'] } },
  { id: 'B7-parent', row: 'B7: the parent folder removed', file: HOOKS,
    find: '    RMDir /r "$LOCALAPPDATA\\OnlyWorlds\\service"', put: '    RMDir /r "$LOCALAPPDATA\\OnlyWorlds" ; PLANTED',
    build: 'none', check: { node: ['b00-hooks-read', 'B7: the data folder'] } },
  { id: 'B4c-goes-on', row: 'B4c: the copy after a failed rename', file: HOOKS,
    find: '      Abort "OnlyWorlds was not installed: a file of its service is held by another program."\n',
    put: '      ; PLANTED: the install goes on to the copy\n',
    build: 'none', check: { node: ['b00-hooks-read', 'B4c'] } },
  { id: 'B10-kept-unchecked', row: 'B10: the hash check against the kept value taken out', file: 'service/scripts/fetch-node.mjs',
    find: "  if (got !== kept) throw new Error(`${what}: SHA-256 ${got} is not the kept NODE_SHA256 ${kept}; refused`);\n",
    put: '  // PLANTED: the kept value not checked\n',
    build: 'none', check: { node: ['b10-node-hash', 'planted wrong kept hash'] } },
  { id: 'B11-case-exact', row: 'B11: a changed-path test that stays case-exact', file: 'service/src/service/worlds.rs',
    find: '    matches!(folded.as_str(), "elements" | "spatial" | "world.json") && first != folded',
    put: '    false && matches!(folded.as_str(), "elements" | "spatial" | "world.json") && first != folded // PLANTED',
    build: 'svc', check: { node: ['b11-sdk', 'gains an Elements'] } },
  { id: 'B11-lock', row: 'B11: the lock left at 4.227.1', file: 'service/package-lock.json',
    find: '    "node_modules/@onlyworlds/sdk": {\n      "version": "4.237.0",',
    put: '    "node_modules/@onlyworlds/sdk": {\n      "version": "4.227.1",',
    build: 'none', check: { node: ['b11-sdk', 'npm ls'] } },
  // the install rows' faults: shown red and green on the runner, by us (§6); never run here
  ...[
    ['B1-node-changed', "B1: node.exe changed by one byte on its way in (r01: the installed node.exe against Node's published file and its signature)"],
    ['B3-no-quit', 'B3: a hook that does not quit (r03: the old service lives on)'],
    ['B3-bridge-ended', 'B3: a hook that ends the bridge (r03: the bridge\'s pid)'],
    ['B3-no-rename', 'B3: a hook that does not rename aside (r03: the copy fails)'],
    ['B4-launch-unfound', 'B4: a launch run when no service was found (r03: none afterwards)'],
    ['B4b-before-check', 'B4b: a quit, rename or release before the app check (elevated/r04b)'],
    ['B4c-first-left', 'B4c: a first file left renamed aside (r03, r07)'],
    ['B4c-released', 'B4c: an uninstall that stops with the AI apps left released (r07)'],
    ['B4d-elevated-launch', 'B4d: a launch from an elevated installer (elevated/r04d)'],
    ['B7-half-entry', 'B7: a half-written Claude Desktop entry left (r07)'],
    ['B7-link-followed', 'B7: a link followed (r07, the box row)'],
    ['B7-hang', 'B7: a hanging verb that holds the uninstall (r07)'],
    ['B7b-after-box', 'B7b: a restore after a ticked box (r07b)'],
    ['B8-no-service', 'B8: a pair that carries no service (r08, and B1\'s pair list)'],
    ['B8-no-update-hook', 'B8: no hook in update mode (r08)'],
    ['B8-default-pipe', 'B8: a launch that comes up on the default pipe (r08)'],
    ['B9-address', 'B9: one address put in the shipped list (r09)'],
  ].map(([id, row]) => ({ id, row, runner: true })),
];

function sh(cmd, args, opts = {}) {
  // npm is a script and wants a shell; node and cargo are run as they are (node's path holds a space)
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: cmd === 'npm', maxBuffer: 1 << 28, ...opts, env: { ...process.env, ...(opts.env ?? {}) } });
  return { ok: r.status === 0, out: (r.stdout ?? '') + (r.stderr ?? '') };
}

function build(kind) {
  if (kind === 'none') return;
  if (kind === 'svc') {
    const r = sh('npm', ['run', 'build:test'], { cwd: SERVICE, env: { OW_SERVICE_VERSION: SHELL_VERSION } });
    if (!r.ok) throw new Error('the service\'s test build failed:\n' + r.out.slice(-3000));
    for (const f of ['onlyworlds-service.exe', 'node.exe', 'onlyworlds-service.mjs']) cpSync(join(SERVICE, 'out', 'test', f), join(DESKTOP, 'out', 'test', f));
    return;
  }
  const r = sh('npm', ['run', kind === 'installer' ? 'build:installer' : 'build:test'], { cwd: DESKTOP });
  if (!r.ok) throw new Error(`${kind} failed:\n` + r.out.slice(-3000));
}

function check(c) {
  if (c.cargo) {
    const r = sh('cargo', ['test', '--features', 'test-build', c.cargo], { cwd: SERVICE });
    return { ok: r.ok, tail: r.out.split(/\r?\n/).filter((l) => /^test |test result|panicked/.test(l)).slice(-6).join(' | ') };
  }
  const [file, pattern] = c.node;
  const r = sh(process.execPath, ['--test', '--test-concurrency=1', `--test-name-pattern=${pattern}`, join(here, 'test', `${file}.test.mjs`)], { cwd: DESKTOP });
  return { ok: r.ok, tail: r.out.split(/\r?\n/).filter((l) => /^(not )?ok \d|^# (pass|fail)/.test(l)).slice(0, 8).join(' | ') };
}

const only = process.argv.slice(2);
mkdirSync(dirname(LOG), { recursive: true });
let bad = 0;
for (const p of PLANTS.filter((x) => only.length === 0 || only.includes(x.id))) {
  if (p.runner) {
    appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), id: p.id, row: p.row, ran: false, where: 'the runner (an install row): not run on this computer' }) + '\n');
    console.log(`--   ${p.id}: the runner's`);
    continue;
  }
  const path = join(DESKTOP, p.file);
  const text = readFileSync(path, 'utf8');
  if (text.split(p.find).length !== 2) throw new Error(`${p.id}: the text to plant is not in ${p.file} exactly once`);
  let red;
  writeFileSync(path, text.replace(p.find, p.put));
  try {
    build(p.build);
    red = check(p.check);
  } finally {
    writeFileSync(path, text);
  }
  build(p.build);
  const green = check(p.check);
  const ok = !red.ok && green.ok;
  if (!ok) bad += 1;
  appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), id: p.id, row: p.row, red: !red.ok, green: green.ok, redTail: red.tail, greenTail: green.tail }) + '\n');
  console.log(`${ok ? 'ok  ' : 'BAD '} ${p.id}: red ${!red.ok}, green ${green.ok}\n     red:   ${red.tail}\n     green: ${green.tail}`);
}
process.exit(bad ? 1 : 0);
