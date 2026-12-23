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
    find: '    let kept_ok = kept(env).save(FILE, &file).is_ok();',
    put: '    let kept_ok = true; // PLANTED: nothing written',
    build: 'svc', check: { node: ['b07b-verbs', 'release unconnects all three'] } },
  { id: 'B7b-none-no-file', row: 'B7b: a connect release that writes nothing when no AI app is connected', file: 'service/src/connect/reconnect.rs',
    find: '    let kept_ok = kept(env).save(FILE, &file).is_ok();',
    put: '    let kept_ok = if file.clients.is_empty() { true } else { kept(env).save(FILE, &file).is_ok() }; // PLANTED',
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
    find: '    !insertmacro OW_RemoveDataFolder "$LOCALAPPDATA\\OnlyWorlds\\service"', put: '    !insertmacro OW_RemoveDataFolder "$LOCALAPPDATA\\OnlyWorlds" ; PLANTED',
    build: 'none', check: { node: ['b00-hooks-read', 'B7: the data folder'] } },
  { id: 'B4c-goes-on', row: 'B4c: the copy after a failed rename', file: HOOKS,
    find: '      Abort "OnlyWorlds was not installed: a file of its service is held by another program."\n',
    put: '      ; PLANTED: the install goes on to the copy\n',
    build: 'none', check: { node: ['b00-hooks-read', 'B4c'] } },
  { id: 'B10-kept-unchecked', row: 'B10: the hash check against the kept value taken out', file: 'service/scripts/fetch-node.mjs',
    find: "  if (got !== kept) throw new Error(`${what}: SHA-256 ${got} is not the kept NODE_SHA256 ${kept}; refused`);\n",
    put: '  // PLANTED: the kept value not checked\n',
    build: 'none', check: { node: ['b10-node-hash', 'planted wrong kept hash'] } },
  { id: 'B14-tool-unchecked', row: 'B14: the hash check of a tool\'s archive taken out', file: 'scripts/tools.mjs',
    find: "    if (got !== tool.sha256) throw stop(",
    put: "    if (false) throw stop(",
    // each road an archive comes by reads red of its own
    build: 'none', check: { node: ['b14-tools', 'in a local copy|the address answers|in the kept copy|is another one'], each: true } },
  { id: 'B14-tool-one-try', row: 'B14: a tool\'s archive asked for once', file: 'scripts/tools.mjs',
    find: "    if (i >= waits.length) {", put: "    if (true) {",
    build: 'none', check: { node: ['b14-tools', 'tried again'] } },
  { id: 'B14-tool-not-whole', row: 'B14: an archive that is not whole unpacked all the same', file: 'scripts/tools.mjs',
    find: "    if (!/^[0-7]+$/.test(said)) throw new Error(", put: "    if (false) throw new Error(",
    build: 'none', check: { node: ['b14-tools', 'is not whole'] } },
  { id: 'B14-tool-folder-named', row: 'B14: a variable that names the folder the tools are carried from', file: 'src-tauri/build.rs',
    find: '    carried(None, "../out/tools",', put: '    carried(Some("OW_TOOLS_DIST"), "../out/tools",',
    build: 'none', check: { node: ['b14-tools', 'no variable names'] } },
  { id: 'B11-case-exact', row: 'B11: a changed-path test that stays case-exact', file: 'service/src/service/worlds.rs',
    find: '    matches!(folded.as_str(), "elements" | "spatial" | "world.json") && first != folded',
    put: '    false && matches!(folded.as_str(), "elements" | "spatial" | "world.json") && first != folded // PLANTED',
    // gate 1, B-S5: each case that rests on the fold under the plant, each to read red. The rename
    // case does not rest on it (the old name `elements/` counts by the reader's own test, so the
    // world is read whole either way); it has a plant of its own, B11-rename-unread, below
    build: 'svc', check: { node: ['b11-sdk', 'gains an Elements|becomes World\\.json'], each: true } },
  { id: 'B11-rename-unread', row: "B11: a folder's own rename that makes no whole read (the rename case)", file: 'service/src/service/worlds.rs',
    find: '                Pending::Folder => ask.push(format!("{p}/")),',
    put: '                Pending::Folder => {} // PLANTED: a folder\'s own change asks nothing',
    build: 'svc', check: { node: ['b11-sdk', 'renamed Elements'] } },
  { id: 'B11-lock', row: 'B11: the lock left at 4.227.1', file: 'service/package-lock.json',
    find: '    "node_modules/@onlyworlds/sdk": {\n      "version": "4.237.0",',
    put: '    "node_modules/@onlyworlds/sdk": {\n      "version": "4.227.1",',
    build: 'none', check: { node: ['b11-sdk', 'npm ls'] } },
  // gate 1's findings, each with a plant of its own
  { id: 'G1-A-M1-guard-late', row: 'A-M1: a write of machine state before the guard (absence.spec.ts)', file: 'suite/shipped/absence.spec.ts',
    find: "  // the guard before anything is written (gate 1, A-M1): off the runner it exits here, and nothing is left behind\n  runnerOnly();\n  const exe = shippedExe();",
    put: "  const exe = shippedExe(); // PLANTED: the guard after the write",
    build: 'none', check: { node: ['b00-guard-order', 'A-M1'] } },
  { id: 'G1-A-S1-no-retry', row: 'A-S1: a rename back tried once only', file: HOOKS,
    find: '    Sleep 200\n    Goto ow_back_loop_${OW_R_ID}',
    put: '    Goto ow_back_fail_${OW_R_ID} ; PLANTED: tried once',
    build: 'none', check: { node: ['b00-hooks-read', 'A-S1: a rename back'] } },
  { id: 'G1-A-S1-restore-unguarded', row: 'A-S1: connect restore with no service program in place', file: HOOKS,
    find: '      ${If} ${FileExists} "$INSTDIR\\${OW_SERVICE}"\n      ${AndIf} $UpdateMode <> 1\n        !insertmacro OW_Verb "connect restore"',
    put: '      ${If} $UpdateMode <> 1 ; PLANTED: no FileExists\n        !insertmacro OW_Verb "connect restore"',
    build: 'none', check: { node: ['b00-hooks-read', 'A-S1: at an uninstall'] } },
  { id: 'G1-B-S1-no-data-dir', row: 'B-S1: the client guard ignores the data folder', file: 'service/test/lib/client-guard.mjs',
    find: "for (const name of ['OW_SERVICE_CLIENT_HOME', 'OW_SERVICE_CLIENT_PATH', 'OW_SERVICE_DATA_DIR']) {",
    put: "for (const name of ['OW_SERVICE_CLIENT_HOME', 'OW_SERVICE_CLIENT_PATH']) { // PLANTED",
    build: 'none', check: { node: ['b07b-verbs', 'B-S1'] } },
  { id: 'G1-A-S3-clean-first', row: 'A-S3: clean() removes the AI apps\' settings before it looks for real apps', file: 'bundle/runner/lib.mjs',
    find: 'export async function clean() {\n  noRealApps();\n',
    put: 'export async function clean() { // PLANTED: no look first\n',
    build: 'none', check: { node: ['b00-runner-lib', 'A-S3: clean'] } },
  { id: 'G1-A-S3-first-folders', row: 'A-S3: the first step refuses only on the key and the install folder', file: 'scripts/runner-guard.cjs',
    find: "  ].filter((p) => existsSync(p));",
    put: "  ].slice(0, 1).filter((p) => existsSync(p)); // PLANTED",
    build: 'none', check: { node: ['b00-runner-lib', "first step"] } },
  { id: 'G1-A-S4-path-kept', row: 'A-S4: the stand-in claude folder left on the sign-in Path', file: 'bundle/runner/lib.mjs',
    find: 'CLAUDE_CODE, CLAUDE_ARGS]) removeFolder(p);\n  takeStandInOffPath();\n',
    put: 'CLAUDE_CODE, CLAUDE_ARGS]) removeFolder(p); // PLANTED: left on the Path\n',
    build: 'none', check: { node: ['b00-runner-lib', 'A-S4'] } },
  { id: 'G1-B-S2-gate-out', row: 'B-S2: release without its gate (a client there and not connected is released)', file: 'service/src/connect/reconnect.rs',
    find: '        if !connected(env, client) {\n            continue;\n        }\n',
    put: '        // PLANTED: no gate\n',
    build: 'svc', check: { node: ['b07b-verbs', 'B-S2'] } },
  { id: 'G1-B-S3-lost', row: 'B-S3: a failed write of reconnect.json loses what was released', file: 'service/src/connect/reconnect.rs',
    find: '    let kept_ok = kept(env).save(FILE, &file).is_ok();\n',
    put: '    let kept_ok = kept(env).save(FILE, &file).is_ok();\n    if !kept_ok { return (json!({"error": {"code": "write_failed"}}), false); } // PLANTED\n',
    build: 'svc', check: { node: ['b07b-verbs', 'B-S3'] } },
  { id: 'G1-B-S3-shared-tmp', row: 'B-S3: two writers share one temporary file', file: 'service/src/kept.rs',
    find: '        let tmp = self.path(&format!("{name}.{}.tmp", std::process::id()));',
    put: '        let tmp = self.path(&format!("{name}.tmp")); // PLANTED',
    build: 'none', check: { cargo: 'g1_b_s3' } },
  { id: 'G1-note-desktop-partial', row: 'note: Claude Desktop released from some of its files and not recorded', file: 'service/src/connect/reconnect.rs',
    find: '            Ok(_) => {\n                // released (gate 1',
    put: '            Ok(_) if client == "claude-desktop" && desktop::holds_in_any(env) => failed.push(json!({"client": client, "code": "write_failed"})), // PLANTED\n            Ok(_) => {\n                // released (gate 1',
    build: 'svc', check: { node: ['b07b-verbs', 'gate 1 note'] } },
  { id: 'G1-A-S2-folder-link', row: 'A-S2: the data folder itself a link, followed (its own attributes not read)', file: HOOKS,
    find: '  IntOp $1 $0 & 0x400\n  ${If} $1 <> 0\n    RMDir "${dir}"',
    put: '  StrCpy $1 0 ; PLANTED: its own attributes not read\n  ${If} $1 <> 0\n    RMDir "${dir}"',
    build: 'none', check: { node: ['b00-hooks-read', 'A-S2'] } },
  { id: 'G1-A-S2-inner-links', row: 'A-S2: a link inside the data folder left to RMDir /r', file: HOOKS,
    find: '    IntOp $1 $0 & 0x400\n    ${If} $1 <> 0\n      IntOp $1 $0 & 0x10',
    put: '    StrCpy $1 0 ; PLANTED: no entry read for a link\n    ${If} $1 <> 0\n      IntOp $1 $0 & 0x10',
    build: 'none', check: { node: ['b00-hooks-read', 'A-S2'] } },
  { id: 'G1-A-N2-fixed-wait', row: 'A-N2: the details name a fixed 10 s', file: HOOKS,
    find: '"OnlyWorlds\'s service had not ended after its wait: $1"',
    put: '"OnlyWorlds\'s service still answered 10 s after it was asked to quit: $1" ; PLANTED',
    build: 'none', check: { node: ['b00-hooks-read', 'A-N2'] } },
  { id: 'G1-A-N3-not-started', row: 'A-N3: a release that cannot be started writes no failure line', file: HOOKS,
    find: '      ${If} $0 == "error"\n', put: '      ${If} $0 <> 0 ; PLANTED: "error" reads as 0\n',
    build: 'none', check: { node: ['b00-hooks-read', 'A-N3'] } },
  { id: 'G2-N2-kept-silent', row: 'gate 2, note 2: a release whose file could not be written says nothing of it', file: HOOKS,
    find: "      !insertmacro OW_Holds $2 $1 '\"kept\":false'\n", put: "      !insertmacro OW_Holds $2 $1 '\"kept\":never' ; PLANTED\n",
    build: 'none', check: { node: ['b00-hooks-read', 'kept false says'] } },
  { id: 'G2-N2-only-on-exit', row: 'gate 2, note 2: the failed clients named only when release exits non-zero', file: HOOKS,
    find: '      ; the clients in failed: each a {"client":…} object there, and nowhere else in the output\n',
    put: '      ; the clients in failed: each a {"client":…} object there, and nowhere else in the output\n      ${If} $0 != "0" ; PLANTED: only when the exit says so\n',
    build: 'none', check: { node: ['b00-hooks-read', 'whatever the exit'] } },
  { id: 'G1-B-S4-updated-for-good', row: 'B-S4: the updated state made permanent (the old bridge never attaches again)', file: 'service/src/bridge/mod.rs',
    find: '    async fn try_link(self: &Arc<Self>, within: Duration) {\n        if self.linked() {\n            return;\n        }',
    put: '    async fn try_link(self: &Arc<Self>, within: Duration) {\n        if self.linked() || self.door_state() == Door::Updated { // PLANTED: updated for good\n            return;\n        }',
    build: 'svc', check: { node: ['b05-old-bridge', 'B5'] } },
  // the runner's first run
  { id: 'R1-no-parse', row: 'R1: a runner script that does not parse (a newline inside a quoted string)', file: 'scripts/pair-template.mjs',
    find: "  'Section Uninstall',\n",
    put: "  'Section\nUninstall', // PLANTED\n",
    build: 'none', check: { node: ['b00-parse', 'every .mjs'] } },
  { id: 'R2-sddl-as-text', row: "R2: an access list's SID compared as text (the runner's LA)", file: 'service/src/tests_bundle.rs',
    find: 'pub fn same_dacl(a: &str, b: &str) -> bool {\n',
    put: 'pub fn same_dacl(a: &str, b: &str) -> bool {\n    if true { return a == b; } // PLANTED: as text\n',
    build: 'none', check: { cargo: 'r2_' } },
  { id: 'R3-folder-as-given', row: "R3: the files read given the world's folder as spelled, not its final path (TEMP in 8.3 short form)", file: 'service/src/tests_gate2.rs',
    find: '        let dir = final_of(&crate::tests_anywhere::temp("g2m1-glue"));',
    put: '        let dir = crate::tests_anywhere::temp("g2m1-glue"); let _ = &final_of; // PLANTED: as spelled',
    build: 'none', check: { cargo: 'the_files_read_follows_no_volume_junction', shortTemp: true } },
  // the owner's rulings after the runner's first run
  { id: 'RR1-guard-empty', row: "g2_m1's junctions not removed on the way out (a failed run leaves a mount point)", file: 'service/src/tests_gate2.rs',
    find: '                if let Err(e) = std::fs::remove_dir(&l) {\n',
    put: '                if let Err(e) = Ok::<(), std::io::Error>(()) { let _ = &l; // PLANTED: nothing removed on the way out\n',
    build: 'none', check: { node: ['b00-junction-guard', 'leaves no link'] } },
  { id: 'RR2-walker', row: 'a folder removal of the bundle job that does not go through links.mjs', file: 'bundle/lib.mjs',
    find: '  removeFolder(dir);\n',
    put: '  rmSync(dir, { recursive: true, force: true }); // PLANTED\n',
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  // the runner's second run
  { id: 'R4-spec-imports-mjs', row: 'R4: a spec the runner loads imports an .mjs helper (Playwright turns it into CommonJS)', file: 'suite/shipped/update.spec.ts',
    find: "import { runnerOnly } from '../../scripts/runner-guard.cjs';",
    // an .mjs that uses import.meta, as the old guard did: one with none (pair-template.mjs, links.mjs)
    // loads under Playwright's transform, and could not show this fault
    put: "import { runnerOnly } from '../../scripts/runner-guard.cjs';\nimport { DESKTOP as PLANTED_D } from '../../bundle/lib.mjs'; void PLANTED_D; // PLANTED",
    build: 'none', check: { node: ['b00-load', "shipped specs load"] } },
  { id: 'R6-pair-case-nowhere', row: "R6: B1's pair case runs in no job (the step after the pair taken out)", file: '../.github/workflows/desktop.yml',
    find: "      - name: the pair's file list and versions (B1, B2)\n        if: ${{ !cancelled() && steps.guard.outcome == 'success' && steps.guard.outputs.present == 'yes' }}\n        working-directory: desktop\n        run: node --test --test-concurrency=1 bundle/test/b01-b02-builds.test.mjs\n",
    put: '      # PLANTED: the pair\'s case runs nowhere\n',
    build: 'none', check: { node: ['b00-workflow', 'R6'] } },
  // the notes of gate 2
  { id: 'G2-N1-launch-old', row: "gate 2, note 1: LAUNCH.md names release's output without kept", file: 'service/LAUNCH.md',
    find: '`{"released":[…],"failed":[{"client":…,"code":…}],"kept":true|false}`',
    put: '`{"released":[…],"failed":[{"client":…,"code":…}]}` (PLANTED)',
    build: 'none', check: { node: ['b07b-verbs', 'note 1'] } },
  { id: 'G2-N3-left', row: "gate 2, note 3: a dead writer's temporary file left at the start", file: 'service/src/sweep.rs',
    find: '        if pid == std::process::id() || alive(pid) {',
    put: '        if pid == std::process::id() || alive(pid) || true { // PLANTED: every one left',
    build: 'none', check: { cargo: 'g2_n3' } },
  // code gate 3 (the owner's rulings on it)
  { id: 'G3-M1-del-back', row: "gate 3, M1: removeLink falls back to deleting the files at the top of a link rmdir refused (del /f /q's effect)", file: 'service/test/lib/links.mjs',
    find: '  try { rmdirSync(p); } catch (e) { refusal = e; }\n',
    put: '  try { rmdirSync(p); } catch (e) { refusal = e; for (const n of readdirSync(p)) { try { unlinkSync(join(p, n)); } catch { /* a folder */ } } } // PLANTED\n',
    build: 'none', check: { node: ['b00-links', 'M1'] } },
  { id: 'G3-S1-as-given', row: "gate 3, S1: the folder read as given, its last part by split (a trailing separator, a short name)", file: 'service/test/lib/links.mjs',
    find: '  const dir = resolve(given);\n',
    put: '  const dir = given; if (dir) return dir; // PLANTED: the folder as given\n',
    more: [['isLink(dir, basename(dir), ', 'isLink(dir, dir.split(/[\\\\/]/).pop(), ']],
    build: 'none', check: { node: ['b00-links', 'S1'], each: true } },
  { id: 'G3-N1-drop-silent', row: "gate 3, note 1: a link g2_m1's guard could not remove passed over without a word", file: 'service/src/tests_gate2.rs',
    find: '                if let Err(e) = std::fs::remove_dir(&l) {\n',
    put: '                if let Err(e) = std::fs::remove_dir(&l).or(Ok::<(), std::io::Error>(())) { // PLANTED\n',
    build: 'none', check: { cargo: 'g3_n1_a_link_the_guard' } },
  { id: 'G3-N2-unresolved-as-link', row: 'gate 3, note 2: a folder whose real path cannot be read taken for a link', file: 'service/test/lib/links.mjs',
    find: '  try { real = realpathSync.native(p); } catch (e) {\n',
    put: '  try { real = realpathSync.native(p); } catch (e) { return true; } if (real === undefined) { // PLANTED\n',
    build: 'none', check: { node: ['b00-links', 'cannot be resolved'] } },
  { id: 'G3-N2-unlisted-skipped', row: 'gate 3, note 2: a folder that cannot be listed skipped', file: 'service/test/lib/links.mjs',
    find: '    try { names = readdirSync(d); realD = realpathSync.native(d); } catch (e) {\n',
    put: '    try { names = readdirSync(d); realD = realpathSync.native(d); } catch (e) { return; } if (names === undefined) { // PLANTED\n',
    build: 'none', check: { node: ['b00-links', 'cannot be listed'] } },
  { id: 'G3-N2-file-walked', row: 'gate 3, note 2: a plain file given to removeFolder listed as a folder (and so refused)', file: 'service/test/lib/links.mjs',
    find: '  if (!st.isDirectory()) return out;\n',
    put: '  // PLANTED: a file walked as a folder\n',
    build: 'none', check: { node: ['b00-links', 'plain file'] } },
  { id: 'G3-N3-crash-silent', row: 'gate 3, note 3: a release that crashed gets no plain line in the details', file: HOOKS,
    find: '        DetailPrint "OnlyWorlds\'s release stopped before it finished (exit $0), so the AI apps may not all be unconnected; the uninstall goes on."\n',
    put: '        ; PLANTED: no line for a crash\n',
    build: 'none', check: { node: ['b00-hooks-read', 'note 3'] } },
  { id: 'G3-N3-none-unconnected', row: 'gate 3, note 3: nothing released and kept false says the AI apps were unconnected', file: HOOKS,
    find: '            DetailPrint "No AI app was connected, and OnlyWorlds could not remember them; nothing changes for the AI apps."\n',
    put: '            DetailPrint "The AI apps were unconnected, but OnlyWorlds could not remember them (PLANTED)."\n',
    build: 'none', check: { node: ['b00-hooks-read', 'note 3'] } },
  { id: 'G3-N4-always-writes', row: "gate 3, note 4: LAUNCH.md says release always writes reconnect.json", file: 'service/LAUNCH.md',
    find: '`connect release` unconnects every AI app that is connected, then writes `reconnect.json`\n',
    put: '`connect release` unconnects every AI app that is connected and always writes `reconnect.json` (PLANTED)\n',
    build: 'none', check: { node: ['b07b-verbs', 'note 4'] } },
  { id: 'G3-N5-past-the-guard', row: "gate 3, note 5: the pair's B1 and B2 step runs past a refused guard", file: '../.github/workflows/desktop.yml',
    find: "        if: ${{ !cancelled() && steps.guard.outcome == 'success' && steps.guard.outputs.present == 'yes' }}\n",
    put: "        if: ${{ !cancelled() && steps.guard.outputs.present == 'yes' }}\n",
    build: 'none', check: { node: ['b00-workflow', 'note 5'] } },
  // code gate 4 (the owner's rulings on it)
  { id: 'G4-S3-relative', row: "gate 4, S3: a path that is not absolute resolved against the current folder and walked", file: 'service/test/lib/links.mjs',
    find: '    throw new Error(`the folder "${given}" is not an absolute path: never listed or removed`);\n',
    put: '    void 0; // PLANTED: a path that is not absolute taken\n',
    build: 'none', check: { node: ['b00-links', 'gate 4, S3'] } },
  // the runner's third run
  { id: 'R7-manu-kept', row: 'R7: the uninstaller leaves the manufacturer key (the empty-only removal taken out)', file: 'src-tauri/nsis/installer.nsi',
    find: '      DeleteRegKey /ifempty SHCTX "${MANUKEY}"\n',
    put: '      ; PLANTED: the manufacturer key left\n',
    build: 'none', check: { node: ['b00-hooks-read', 'R7'] } },
  { id: 'R7-manu-whole', row: 'R7: the uninstaller removes the manufacturer key whatever is in it', file: 'src-tauri/nsis/installer.nsi',
    find: '      DeleteRegKey /ifempty HKCU "${MANUKEY}"\n',
    put: '      DeleteRegKey HKCU "${MANUKEY}" ; PLANTED: the whole tree\n',
    build: 'none', check: { node: ['b00-hooks-read', 'R7'] } },
  { id: 'R7-values-unread', row: 'R7: the manufacturer key removed with a value in it (the value not read)', file: 'src-tauri/nsis/installer.nsi',
    find: '    EnumRegValue $R1 SHCTX "${MANUKEY}" 0\n',
    put: '    StrCpy $R1 "" ; PLANTED: no value read\n',
    build: 'none', check: { node: ['b00-hooks-read', 'R7'] } },
  // S2: each form of recursive removal, put into a file the census reads
  { id: 'G3-S2-rmdir-args', row: "gate 3, S2: an rmdir with /s spawned as an args array, found by the census", file: 'bundle/lib.mjs',
    find: "  removeFolder(dir);\n",
    put: "  spawnSync('cmd', ['/d', '/c', 'rmdir', '/q', '/s', dir]); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-rd', row: "gate 3, S2: an rd with /s in a run step, found by the census", file: '../.github/workflows/desktop.yml',
    find: "        run: npm run test:bundle\n",
    put: "        run: cmd /c rd /s /q out & npm run test:bundle\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-rmSync-lines', row: "gate 3, S2: an rmSync whose recursive is on a line of its own, found by the census", file: 'suite/shipped/update.spec.ts',
    find: "    removeFolder(chosen);\n",
    put: "    rmSync(chosen, {\n      force: true,\n      recursive: true,\n    }); void removeFolder; // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-rmSync-variable', row: "gate 3, S2: an rmSync given its options by a variable, found by the census", file: 'scripts/build.mjs',
    find: "export function placeExe(kind, built, exeName, serviceDir) {\n  const dir = join(OUT, kind);\n  removeFolder(dir);\n",
    put: "export function placeExe(kind, built, exeName, serviceDir) {\n  const dir = join(OUT, kind);\n  const opts = { force: true, recursive: true };\n  rmSync(dir, opts); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-rmdirSync', row: "gate 3, S2: an rmdirSync with recursive, found by the census", file: 'bundle/runner/lib.mjs',
    find: "  removeFolder(STANDIN_DIR);\n",
    put: "  rmdirSync(STANDIN_DIR, { recursive: true }); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-promises-rm', row: "gate 3, S2: an fs.promises.rm with recursive, found by the census", file: 'service/test/lib/harness.mjs',
    find: "  removeFolder(dir);\n",
    put: "  void import('node:fs').then((fs) => fs.promises.rm(dir, { recursive: true, force: true })); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-rimraf', row: "gate 3, S2: a rimraf, found by the census", file: 'scripts/run-update-pair.mjs',
    find: "  removeFolder(a.dir);\n",
    put: "  rimraf.sync(a.dir); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-rm-r', row: "gate 3, S2: an rm -rf in a run step, found by the census", file: '../.github/workflows/desktop.yml',
    find: "        run: npm run test:bundle\n",
    put: "        run: rm -rf out/bundle && npm run test:bundle\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-rm-R', row: "gate 3, S2: an rm -R in a PowerShell script, found by the census", file: 'bundle/runner/as-user.ps1',
    find: "$ErrorActionPreference = 'Stop'\n",
    put: "$ErrorActionPreference = 'Stop'\nrm -R $env:TEMP\\ow-x # PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-Remove-Item-Recurse', row: "gate 3, S2: a Remove-Item with -Recurse, found by the census", file: 'bundle/runner/as-user.ps1',
    find: "$ErrorActionPreference = 'Stop'\n",
    put: "$ErrorActionPreference = 'Stop'\nRemove-Item -LiteralPath $env:TEMP -Recurse -Force # PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-Remove-Item-r', row: "gate 3, S2: a Remove-Item with -r, found by the census", file: 'bundle/runner/as-user.ps1',
    find: "$ErrorActionPreference = 'Stop'\n",
    put: "$ErrorActionPreference = 'Stop'\nRemove-Item $env:TEMP -r # PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-Directory-Delete', row: "gate 3, S2: a [IO.Directory]::Delete with $true, found by the census", file: 'bundle/runner/as-user.ps1',
    find: "$ErrorActionPreference = 'Stop'\n",
    put: "$ErrorActionPreference = 'Stop'\n[IO.Directory]::Delete($env:TEMP, $true) # PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-del-s', row: "gate 3, S2: a del with /s run by the hooks, found by the census", file: HOOKS,
    find: "!macro OW_FindRunning\n",
    put: "!macro OW_FindRunning\n  nsExec::Exec 'cmd /c del /s /q \"$INSTDIR\"' ; PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-RMDir-r', row: "gate 3, S2: an RMDir /r in the hooks, found by the census", file: HOOKS,
    find: "!macro OW_FindRunning\n",
    put: "!macro OW_FindRunning\n  RMDir /r \"$INSTDIR\" ; PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G3-S2-remove_dir_all', row: "gate 3, S2: a remove_dir_all outside tests_anywhere's temp(), found by the census", file: 'service/src/sweep.rs',
    find: "pub fn sweep(dir: &Path) -> Vec<(String, bool)> {\n",
    put: "pub fn sweep(dir: &Path) -> Vec<(String, bool)> {\n    let _ = std::fs::remove_dir_all(dir); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  // code gate 4, S1: each spelling the census missed, put into a file the census reads
  { id: 'G4-S1-rmdir-join', row: "gate 4, S1: an rmdir whose argument is built by a call before /s, found by the census", file: 'bundle/lib.mjs',
    find: "  removeFolder(dir);\n",
    put: "  spawnSync('cmd', ['/d', '/c', 'rmdir', join(dir, '.'), '/s', '/q']); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G4-S1-rmdir-template', row: "gate 4, S1: an rmdir in a template whose argument is built by a call, found by the census", file: 'scripts/run-update-pair.mjs',
    find: "  removeFolder(a.dir);\n",
    put: "  execSync(`rmdir \"${join(a.dir, '.')}\" /s /q`); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G4-S1-del-join', row: "gate 4, S1: a del whose argument is built by a call before /s, found by the census", file: 'service/test/lib/harness.mjs',
    find: "  removeFolder(dir);\n",
    put: "  spawnSync('cmd', ['/c', 'del', join(dir, '*'), '/s', '/q']); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G4-S1-rd-chain', row: "gate 4, S1: an rd spawned by Rust with its argument and /s in an .arg chain, found by the census", file: 'service/src/sweep.rs',
    find: "pub fn sweep(dir: &Path) -> Vec<(String, bool)> {\n",
    put: "pub fn sweep(dir: &Path) -> Vec<(String, bool)> {\n    let _ = std::process::Command::new(\"cmd\").args([\"/c\", \"rd\"]).arg(dir).args([\"/s\", \"/q\"]).status(); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G4-S1-rd-nospace', row: "gate 4, S1: an rd/s/q with no space, found by the census", file: '../.github/workflows/desktop.yml',
    find: "        run: npm run test:bundle\n",
    put: "        run: cmd /c rd/s/q out & npm run test:bundle\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G4-S1-rmdir-nospace', row: "gate 4, S1: an rmdir/s/q with no space, found by the census", file: 'scripts/build.mjs',
    find: "export function placeExe(kind, built, exeName, serviceDir) {\n  const dir = join(OUT, kind);\n  removeFolder(dir);\n",
    put: "export function placeExe(kind, built, exeName, serviceDir) {\n  const dir = join(OUT, kind);\n  execSync(`rmdir/s/q \"${dir}\"`); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G4-S1-rm-f-r', row: "gate 4, S1: an rm -f -r (the recursive flag second), found by the census", file: '../.github/workflows/desktop.yml',
    find: "        run: npm run test:bundle\n",
    put: "        run: rm -f -r out/bundle && npm run test:bundle\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G4-S1-rm-long', row: "gate 4, S1: an rm --force --recursive, found by the census", file: '../.github/workflows/desktop.yml',
    find: "        run: npm run test:bundle\n",
    put: "        run: rm --force --recursive out/bundle && npm run test:bundle\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G4-S1-rm-args', row: "gate 4, S1: an rm spawned with '-f', '-r' apart, found by the census", file: 'bundle/runner/lib.mjs',
    find: "  removeFolder(STANDIN_DIR);\n",
    put: "  spawnSync('rm', ['-f', '-r', STANDIN_DIR]); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G4-S1-Remove-Item-args', row: "gate 4, S1: a Remove-Item with -Recurse in an args array, found by the census", file: 'suite/shipped/update.spec.ts',
    find: "    removeFolder(chosen);\n",
    put: "    spawnSync('powershell', ['-Command', 'Remove-Item', chosen, '-Recurse']); void removeFolder; // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G4-S1-Remove-Item-backtick', row: "gate 4, S1: a Remove-Item with -Recurse after a backtick continuation, found by the census", file: 'bundle/runner/as-user.ps1',
    find: "$ErrorActionPreference = 'Stop'\n",
    put: "$ErrorActionPreference = 'Stop'\nRemove-Item -LiteralPath $env:TEMP\\ow-x `\n  -Recurse -Force # PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  // code gate 4, N5
  { id: 'G4-N5-none-before-client', row: "gate 4, N5: nothing released and a client failed: the details say no AI app was connected (failed not read)", file: HOOKS,
    find: "          !insertmacro OW_Holds $3 $1 '\"failed\":[]'\n",
    put: "          StrCpy $3 1 ; PLANTED: failed not read\n",
    build: 'none', check: { node: ['b00-hooks-read', 'gate 4, N5'] } },
  // code gate 4, S2: the service's build script, read by the census
  { id: 'G4-S2-service-build', row: "gate 4, S2: the service's build removes its output folder by a recursive rmSync, found by the census", file: 'service/scripts/build.mjs',
    find: "  removeFolder(out);\n",
    put: "  rmSync(out, { recursive: true, force: true }); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  // code gate 5, S1: asUser's ways out
  { id: 'G5-S1-one-process', row: "gate 5, S1: at the limit only as-user.ps1's PowerShell is stopped, the program left running", file: 'bundle/runner/as-user-run.mjs',
    find: 'taskkill /T /F /PID $p.Id | Out-Null; ',
    put: '<# PLANTED: no taskkill #> ',
    build: 'none', check: { node: ['b00-as-user', 'at the limit'] } },
  { id: 'G5-S1-out-only', row: "gate 5, S1: the output read only from -Out, nothing when as-user.ps1 wrote none", file: 'bundle/runner/as-user-run.mjs',
    find: ' : unfinished(log, r, timeoutMs);',
    put: ' : r.stderr; void unfinished; // PLANTED',
    build: 'none', check: { node: ['b00-as-user', 'at the limit'] } },
  { id: 'G5-S1-ps1-silent', row: "gate 5, S1: as-user.ps1 writes its own failure nowhere but its hidden window", file: 'bundle/runner/as-user.ps1',
    find: '  if ($Out) { try { Set-Content -Path $Out -Value $msg -Encoding UTF8 } catch { } }\n',
    put: '  # PLANTED: the failure not written to -Out\n',
    build: 'none', check: { node: ['b00-as-user', 'cannot start|could not bind|no -Exe'], each: true } },
  { id: 'G5-S1-prompt', row: "gate 5, S1: a mandatory -Exe and no -NonInteractive: a missing one waits at a hidden prompt until the limit", file: 'bundle/runner/as-user.ps1',
    find: "  [string]$Exe = '',\n",
    put: "  [Parameter(Mandatory = $true)][string]$Exe, # PLANTED\n",
    elsewhere: [{ file: 'bundle/runner/as-user-run.mjs', find: 'return `-NoProfile -NonInteractive -ExecutionPolicy', put: 'return `-NoProfile -ExecutionPolicy' }],
    build: 'none', check: { node: ['b00-as-user', 'no -Exe'] } },
  { id: 'G5-S1-rows-45', row: "gate 5, S1: the rows' own limit at 45 minutes, past the job's end", file: 'bundle/run.mjs',
    find: "tag: 'rows', timeoutMs: 35 * 60000 }",
    put: "tag: 'rows', timeoutMs: 45 * 60000 } /* PLANTED */",
    build: 'none', check: { node: ['b00-as-user', 'inside the job'] } },
  // code gate 5, S2: drive-less rooted paths
  { id: 'G5-S2-drive-less', row: "gate 5, S2: a path with no drive that Node roots on the current drive taken as absolute", file: 'service/test/lib/links.mjs',
    find: "\n    || win32.resolve('C:\\\\a', given) !== win32.resolve('D:\\\\b', given)) {",
    put: ") { void win32; // PLANTED: the two drives' test taken out",
    build: 'none', check: { node: ['b00-links', 'gate 5, S2: a path with no drive'], each: true } },
  // code gate 5, S3: the census's missed spellings
  { id: 'G5-S3-rd-q-s', row: "gate 5, S3: an rd /q/s (/s straight after /q), found by the census", file: '../.github/workflows/desktop.yml',
    find: "        run: npm run test:bundle\n",
    put: "        run: cmd /c rd /q/s out & npm run test:bundle\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G5-S3-rd-q-s-nospace', row: "gate 5, S3: an rd/q/s with no space, found by the census", file: '../.github/workflows/desktop.yml',
    find: "        run: npm run test:bundle\n",
    put: "        run: cmd /c rd/q/s out & npm run test:bundle\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G5-S3-del-q-s', row: "gate 5, S3: a del with '/q/s' in an args array, found by the census", file: 'bundle/lib.mjs',
    find: "  removeFolder(dir);\n",
    put: "  spawnSync('cmd', ['/d', '/c', 'del', '/q/s', dir]); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G5-S3-rd-chain-lines', row: "gate 5, S3: an rd spawned by Rust as a chain one call per line, found by the census", file: 'service/src/sweep.rs',
    find: "pub fn sweep(dir: &Path) -> Vec<(String, bool)> {\n",
    put: "pub fn sweep(dir: &Path) -> Vec<(String, bool)> {\n    let _ = std::process::Command::new(\"cmd\")\n        .args([\"/c\", \"rd\"])\n        .arg(dir)\n        .args([\"/s\", \"/q\"])\n        .status(); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G5-S3-rmdir-long-arg', row: "gate 5, S3: an rmdir whose argument is built across more than four lines before /s, found by the census", file: 'scripts/run-update-pair.mjs',
    find: "  removeFolder(a.dir);\n",
    put: "  spawnSync('cmd', ['/c', 'rmdir', join(\n    a.dir,\n    '.',\n    '.',\n    '.',\n  ), '/s', '/q']); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G5-S3-rm-rf-after', row: "gate 5, S3: an rm with -rf after its operand, found by the census", file: '../.github/workflows/desktop.yml',
    find: "        run: npm run test:bundle\n",
    put: "        run: rm out -rf && npm run test:bundle\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G5-S3-rm-args-after', row: "gate 5, S3: an rm spawned with '-r' after its operand, found by the census", file: 'bundle/runner/lib.mjs',
    find: "  removeFolder(STANDIN_DIR);\n",
    put: "  spawnSync('rm', ['-f', STANDIN_DIR, '-r']); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  // the runner's ninth run, R14: the rows wait for what they started (read here; the rows run on the runner)
  { id: 'R14-bridge-unwaited', row: "R14: B8 closes its bridge and does not wait for its exit", file: 'bundle/runner/r08-update.test.mjs',
    find: "  await exitedWithin(s.br.exited, s.br.pid, 'the stand-in bridge');\n",
    put: "  // PLANTED: the bridge's exit not awaited\n",
    build: 'none', check: { node: ['b00-runner-lib', 'R14: B8'] } },
  { id: 'R14-b7b-unwaited', row: "R14: B7b's last case ends without waiting for what it started", file: 'bundle/runner/r07b-uninstall-first.test.mjs',
    find: "  await nothingLeftRunning();\n",
    put: "  // PLANTED: no wait\n",
    build: 'none', check: { node: ['b00-runner-lib', "R14: B7b"] } },
  // code gate 5, note 5: clean() fails its hook when it stopped anything
  { id: 'G5-N5-stop-silent', row: "gate 5, note 5: clean() stops what a case left and the hook passes", file: 'bundle/runner/lib.mjs',
    find: "  if (stopped.length) throw new Error(",
    put: "  if (stopped.length) console.log( // PLANTED: a line, not a red\n    ",
    build: 'none', check: { node: ['b00-runner-lib', 'note 5'] } },
  // code gate 5, note 1: one quoting by CommandLineToArgvW's rules
  { id: 'G5-N1-quotes-only', row: "gate 5, note 1: a quote escaped and the backslashes before it, and before the closing quote, left as they are", file: 'bundle/runner/as-user-run.mjs',
    find: ".replace(/(\\\\*)\"/g, '$1$1\\\\\"').replace(/(\\\\+)$/, '$1$1')}",
    put: ".replace(/\"/g, '\\\\\"')}",
    build: 'none', check: { node: ['b00-as-user', 'arguments arrive whole'] } },
  { id: 'G5-N1-cwd-as-was', row: "gate 5, note 1: -Cwd put in quotes as it is: a drive's root swallows -Out", file: 'bundle/runner/as-user-run.mjs',
    find: '-Cwd ${winArg(cwd)}',
    put: '-Cwd "${cwd}"',
    build: 'none', check: { node: ['b00-as-user', 'drive\'s root'] } },
  { id: 'G5-N1-empty-bare', row: "gate 5, note 1: an empty -LineB64 left bare: it takes the next parameter's name", file: 'bundle/runner/as-user-run.mjs',
    find: '-LineB64 ${winArg(b64)}',
    put: '-LineB64 ${b64}',
    build: 'none', check: { node: ['b00-as-user', 'no argument at all'] } },
  { id: 'G5-N1-repo-apostrophe', row: "gate 5, note 1: the working folder put into a PowerShell string with its apostrophes as they are", file: 'bundle/runner/as-user-run.mjs',
    find: "-WorkingDirectory '${repo.replace(/'/g, \"''\")}'",
    put: "-WorkingDirectory '${repo}'",
    build: 'none', check: { node: ['b00-as-user', 'apostrophe'] } },
  // code gate 5, note 2: the carry by a named list
  { id: 'G5-N2-every-OW', row: "gate 5, note 2: every OW_ name but the password carried onto the command line", file: 'bundle/runner/as-user-run.mjs',
    find: ".filter(([k]) => CARRIED.includes(k.toUpperCase())));",
    put: ".filter(([k]) => CARRIED.includes(k.toUpperCase()) || (/^OW_/i.test(k) && k.toUpperCase() !== 'OW_ROW_PW'))); // PLANTED",
    build: 'none', check: { node: ['b00-as-user', 'note 2'] } },
  // code gate 5, note 6: removeLink's own absolute test
  { id: 'G5-N6-link-relative', row: "gate 5, note 6: removeLink takes a relative path (a plain file or an empty folder by the current folder)", file: 'service/test/lib/links.mjs',
    find: "export function removeLink(p) {\n  absolute(p);\n",
    put: "export function removeLink(p) {\n  // PLANTED: no absolute test\n",
    build: 'none', check: { node: ['b00-links', 'note 6'] } },
  // code gate 5, note 7: the census's cheap cuts
  { id: 'G5-N7-quoted-amp', row: "gate 5, note 7: an rd whose folder holds & in quotes before /s, found by the census", file: 'bundle/lib.mjs',
    find: "  removeFolder(dir);\n",
    put: "  execSync('rd \"R&D\" /s /q'); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G5-N7-quoted-semicolon', row: "gate 5, note 7: a Remove-Item whose path holds ; in quotes before -Recurse, found by the census", file: 'bundle/runner/as-user.ps1',
    find: "$ErrorActionPreference = 'Stop'\n",
    put: "$ErrorActionPreference = 'Stop'\nRemove-Item -LiteralPath 'a;b' -Recurse # PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G5-N7-js-or', row: "gate 5, note 7: an rmdir whose argument holds a JS || before /s, found by the census", file: 'scripts/run-update-pair.mjs',
    find: "  removeFolder(a.dir);\n",
    put: "  spawnSync('cmd', ['/c', 'rmdir', a.dir || join(a.dir, '.'), '/s', '/q']); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
  { id: 'G5-N7-concat', row: "gate 5, note 7: an rd array with /s added by .concat([...]), found by the census", file: 'service/test/lib/harness.mjs',
    find: "  removeFolder(dir);\n",
    put: "  spawnSync('cmd', ['/c', 'rd', dir].concat(['/s', '/q'])); // PLANTED\n",
    build: 'none', check: { node: ['b00-removals', 'no folder removal'] } },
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
    ['R14-left-running', 'R14 and gate 5 note 5: a row that leaves a process running from the install folder (r08, r07b: the row ends red naming it; the next clean() fails its hook)'],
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
    // `shortTemp` (the runner's first run, R3): TEMP and TMP spelled with 8.3 short names, as on the runner
    const env = c.shortTemp ? (() => {
      const s = spawnSync('powershell', ['-NoProfile', '-Command', '(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:TEMP).ShortPath'], { encoding: 'utf8' }).stdout.trim();
      return { TEMP: s, TMP: s };
    })() : {};
    const r = sh('cargo', ['test', '--features', 'test-build', c.cargo], { cwd: SERVICE, env });
    return { ok: r.ok, tail: r.out.split(/\r?\n/).filter((l) => /^test |test result|panicked/.test(l)).slice(-6).join(' | ') };
  }
  const [file, pattern] = c.node;
  const r = sh(process.execPath, ['--test', '--test-concurrency=1', `--test-name-pattern=${pattern}`, join(here, 'test', `${file}.test.mjs`)], { cwd: DESKTOP });
  const count = (k) => Number((new RegExp(`^# ${k} (\\d+)`, 'm').exec(r.out) ?? [0, 0])[1]);
  // `each` (gate 1, B-S5): red only when every case the pattern matches fails
  return { ok: r.ok, allFailed: count('pass') === 0 && count('fail') > 0, tail: r.out.split(/\r?\n/).filter((l) => /^(not )?ok \d|^# (pass|fail)/.test(l)).slice(0, 8).join(' | ') };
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
  // `more` (code gate 3, S1): further exact edits in the same file, each found once, made together;
  // `elsewhere` (code gate 5, S1): one exact edit in each of other files, made with them
  const files = [{ file: p.file, edits: [[p.find, p.put], ...(p.more ?? [])] }, ...(p.elsewhere ?? []).map((e) => ({ file: e.file, edits: [[e.find, e.put]] }))];
  for (const f of files) {
    f.path = join(DESKTOP, f.file);
    f.text = readFileSync(f.path, 'utf8');
    f.planted = f.text;
    for (const [find, put] of f.edits) {
      if (f.text.split(find).length !== 2) throw new Error(`${p.id}: the text to plant is not in ${f.file} exactly once`);
      f.planted = f.planted.replace(find, () => put);
    }
  }
  let red;
  for (const f of files) writeFileSync(f.path, f.planted);
  try {
    build(p.build);
    red = check(p.check);
  } finally {
    for (const f of files) writeFileSync(f.path, f.text);
  }
  build(p.build);
  const green = check(p.check);
  const isRed = p.check.each ? red.allFailed : !red.ok;
  const ok = isRed && green.ok;
  if (!ok) bad += 1;
  appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), id: p.id, row: p.row, red: isRed, green: green.ok, redTail: red.tail, greenTail: green.tail }) + '\n');
  console.log(`${ok ? 'ok  ' : 'BAD '} ${p.id}: red ${isRed}, green ${green.ok}\n     red:   ${red.tail}\n     green: ${green.tail}`);
}
process.exit(bad ? 1 : 0);
