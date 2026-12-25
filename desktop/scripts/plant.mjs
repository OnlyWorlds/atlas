// §6's planted faults: each is planted in a clean tree, the build it lives in is
// made again, the specs that must read red on it are run, and the fault is
// taken out (git checkout of the file). Results are appended to
// desktop/measurements/planted.json. The clean builds are made again at the end.
//   node desktop/scripts/plant.mjs            every fault
//   node desktop/scripts/plant.mjs <id> ...   only those
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DESKTOP, REPO } from './build.mjs';

const PW = join(REPO, 'node_modules', '@playwright', 'test', 'cli.js');
const LOG = join(DESKTOP, 'measurements', 'planted.json');

/** One fault: the file and the exact text it replaces, what to build, what must read red. */
const FAULTS = [
  { id: 'save-over-a-link', row: 'P20: a save over a link to another computer', file: 'desktop/src-tauri/src/shell.rs',
    find: 'let c = match crate::links::road(&parent, &chosen) {', put: 'let c = match fs::canonicalize(&chosen).map_err(crate::links::Stopped::Unread) { // PLANTED: Windows asked where the link leads',
    build: ['shell-test'], specs: ['specs/round-b.spec.ts'], grep: 'P20: a save over a link' },
  { id: 'silent-write', row: 'adapter checks; the 34 copied cases', file: 'desktop/src-tauri/src/fsops.rs',
    find: '        crate::winfs::replace(&w.staging, &w.dest)\n', put: '        let _ = (&w.staging, &w.dest); Ok(()) // PLANTED: reports success, writes nothing\n',
    build: ['shell-test'], specs: ['specs/adapter.spec.ts', 'copied/folder-store-fs.spec.ts'] },
  { id: 'busy-as-plain', row: 'adapter checks: a file held by another process', file: 'desktop/src-tauri/src/errors.rs',
    find: '    if is_hold(code) {\n', put: '    if is_hold(code) && false { // PLANTED: a busy file answered as a plain error\n',
    build: ['shell-test'], specs: ['specs/adapter.spec.ts'] },
  { id: 'same-by-object', row: 'identity', file: 'desktop/bridge/adapter.js',
    find: "      if (o === tokens.get(this)) return true;\n      return call('fs_same', { token: tokens.get(this), other: o }).catch(() => false);",
    put: "      return other === this; // PLANTED: compares by object",
    build: ['shell-test'], specs: ['specs/identity.spec.ts'] },
  { id: 'vault-refuses-child', row: 'identity', file: 'desktop/src-tauri/src/grants.rs',
    find: '        let entry = self.entry(token)?;\n        let vt = format!("owv1.{}", random_hex(16));',
    put: '        let entry = self.entry(token)?;\n        if !entry.rel.is_empty() { return Err(FsError::outside()); } // PLANTED: refuses a child\n        let vt = format!("owv1.{}", random_hex(16));',
    build: ['shell-test'], specs: ['specs/identity.spec.ts'] },
  { id: 'copy-edited', row: 'the script that proves the copies', file: 'desktop/suite/copied/folder-store-fs.spec.ts',
    find: "  expect(layout).toEqual(['.atlas', 'elements', 'media']);", put: "  expect(layout).toEqual(['.atlas', 'elements', 'media']); // PLANTED",
    build: [], command: ['node', 'scripts/check-copies.mjs'] },
  { id: 'crlf-on-write', row: 'the same bytes as Atlas (P2)', file: 'desktop/bridge/adapter.js',
    find: "    if (typeof data === 'string') return new TextEncoder().encode(data);",
    put: "    if (typeof data === 'string') return new TextEncoder().encode(data.replace(/\\r?\\n/g, '\\r\\n')); // PLANTED: line endings rewritten",
    build: ['shell-test'], specs: ['specs/same-bytes.spec.ts'] },
  { id: 'crlf-on-write-hidden', row: 'the same bytes as Atlas (P2): line endings rewritten on write and undone on read, so only the disk shows it', file: 'desktop/bridge/adapter.js',
    find: "    if (typeof data === 'string') return new TextEncoder().encode(data);",
    put: "    if (typeof data === 'string') return new TextEncoder().encode(data.replace(/\\r?\\n/g, '\\r\\n')); // PLANTED: line endings rewritten",
    also: [{ find: "        return new File([body], head.name, { lastModified: head.lastModified, type: mimeOf(head.name) });",
             put: "        return new File([new TextDecoder().decode(body).replace(/\\r\\n/g, '\\n')], head.name, { lastModified: head.lastModified, type: mimeOf(head.name) }); // PLANTED: and undone on read" }],
    build: ['shell-test'], specs: ['specs/same-bytes.spec.ts'] },
  { id: 's1-cut', row: 'restart: S1 cut', file: 'src/store/handle-vault.ts',
    find: "    if (typeof stored === 'string') return (await shellVault()?.vault.rebuild(stored)) ?? undefined;",
    put: "    if (typeof stored === 'string') return undefined; // PLANTED: S1 cut (a stored handle never comes back)",
    build: ['web-test', 'shell-test'], specs: ['specs/restart.spec.ts'] },
  { id: 'browser-id-unset', row: 'restart: the browser id not set (round B, in place of the tab id)', file: 'desktop/bridge/adapter.js',
    find: "  try { if (boot.browserId) localStorage.setItem('atlas_browser_id', boot.browserId); } catch (_) { /* storage refused */ }",
    put: '  // PLANTED: the browser id not set',
    build: ['shell-test'], specs: ['specs/round-b.spec.ts'], grep: 'the browser id' },
  { id: 's4-cut', row: 'restart: S4 cut', file: 'src/main.ts',
    find: '?.setLeaveFlush(flushBeforeLeavingWorld);', put: '; void flushBeforeLeavingWorld; // PLANTED: S4 cut',
    build: ['web-test', 'shell-test'], specs: ['specs/restart.spec.ts', 'specs/close-gate.spec.ts'] },
  { id: 'action-route-restored', row: 'restart: an action route restored', file: 'desktop/src-tauri/src/shell.rs',
    find: '    if ACTION_ROUTES.iter().any(', put: '    if false && ACTION_ROUTES.iter().any( // PLANTED: an action route restored\n',
    build: ['shell-test'], specs: ['specs/restart.spec.ts'] },
  { id: 'any-path', row: 'confinement (P5)', file: 'desktop/src-tauri/src/fsops.rs',
    find: '    if !valid_child_name(&name) || is_staging_name(&name) {\n        return Err(FsError::bad_name());\n    }\n    let want_dir',
    put: '    // PLANTED: a bridge that opens any path (no name check, no grant check)\n    let want_dir',
    also: [{ find: '            if is_link(&lm) && !leads_inside(&store, &entry, &child) {\n                return Err(FsError::outside());\n            }\n            let m = fs::metadata(&child)', put: '            let m = fs::metadata(&child)' }],
    build: ['shell-test'], specs: ['specs/confinement.spec.ts'] },
  { id: 'second-window', row: 'the lock (P4): a second launch', file: 'desktop/src-tauri/src/main.rs',
    find: '        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {',
    put: '        // PLANTED: a second window instead of the first (no single instance)\n        .plugin(if true { tauri::plugin::Builder::new("planted-no-single-instance").build() } else { tauri_plugin_single_instance::init(|app, _argv, _cwd| {',
    also: [{ find: '        }))\n        .plugin(tauri_plugin_updater', put: '        }) })\n        .plugin(tauri_plugin_updater' }],
    build: ['shell-test'], specs: ['specs/lock.spec.ts'] },
  { id: 'every-scheme', row: 'the scheme list', file: 'desktop/src-tauri/src/shell.rs',
    find: '    matches!(u.scheme(), "http" | "https" | "mailto") && !is_app_origin(u)', put: '    !is_app_origin(u) // PLANTED: an opener that passes every scheme',
    build: ['shell-test'], specs: ['specs/links-dialog.spec.ts'] },
  { id: 'door-left-on', row: 'absence: the door\'s flag left on', file: 'desktop/scripts/build.mjs',
    find: "...(kind === 'shipped' ? {} : { VITE_ATLAS_TEST_DOOR: '1' })", put: "VITE_ATLAS_TEST_DOOR: '1' /* PLANTED: the door's flag left on */",
    build: ['web-shipped', 'shell-shipped'], shippedSpecs: ['shipped/absence.spec.ts'] },
  { id: 'plugin-left-in', row: 'absence: the plugin left in', file: 'vite.config.ts',
    find: '  plugins: SHELL ? [] : [', put: '  plugins: [ // PLANTED: the plugin left in',
    also: [{ find: "  ...(SHELL ? { resolve:", put: "  ...(false ? { resolve:" }],
    build: ['web-shipped', 'shell-shipped'], shippedSpecs: ['shipped/absence.spec.ts'] },
  { id: 'debug-server-on', row: 'sockets: a debug server left on', file: 'desktop/src-tauri/src/shell.rs',
    find: '    wb = wb.additional_browser_args(&args);', put: '    args.push_str(" --remote-debugging-port=9333"); // PLANTED: a debug server left on\n    wb = wb.additional_browser_args(&args);',
    build: ['shell-shipped'], shippedSpecs: ['shipped/absence.spec.ts'], grep: 'no listening socket' },

  // ---- round B (contract B §6) ----
  { id: 'web-words-left', row: 'P11: one sentence left in the web\'s words', file: 'src/middle/welcome-panel.ts',
    find: "(import.meta.env.VITE_ATLAS_SHELL ? appWords('welcome.createInFolder') : 'In a folder or in this browser')",
    put: "('In a folder or in this browser' /* PLANTED: the web's words left in */)",
    build: ['web-test', 'shell-test'], specs: ['specs/words.spec.ts'] },
  { id: 'state-unchecked', row: 'P12: state not checked', file: 'src/sync/onlyworlds-sign-in.ts',
    find: "if (error instanceof OwSignInError && error.reason === 'state_mismatch' && pendingSignInResume({ clientId, storage }) !== null) {",
    put: "if (String(error) === 'never' && pendingSignInResume({ clientId, storage }) !== null) { // PLANTED: state not checked",
    build: ['web-test', 'shell-test'], specs: ['specs/round-b.spec.ts'], grep: 'P12: another' },
  { id: 'port-left-open', row: 'P12: the port left open', file: 'desktop/src-tauri/src/signin.rs',
    find: '                        return; // accepted: the port closes',
    put: '                        continue; // PLANTED: the port left open',
    build: ['shell-test'], specs: ['specs/round-b.spec.ts'], grep: 'P12: another' },
  { id: 'where-browser-left', row: 'P13: the where-question\'s browser answer left in', file: 'src/ui/where-choice.ts',
    plantFn: 'whereBrowserLeft',
    build: ['web-test', 'shell-test'], specs: ['specs/folders-only.spec.ts'] },
  { id: 'shell-dialog-off', row: 'P14: the shell\'s dialog switched off', file: 'desktop/src-tauri/src/main.rs',
    find: '            dialogs::install(&main);', put: '            let _ = &main; // PLANTED: the shell\'s dialog switched off',
    build: ['shell-test'], specs: ['specs/titles.spec.ts'], visible: true },
  { id: 'label-from-ua', row: 'P15: a label read from the user agent', file: 'src/setup/join-door.ts',
    find: "  if (import.meta.env.VITE_ATLAS_SHELL) return 'OnlyWorlds app';\n  if (/Firefox\\//.test(ua)) return 'Atlas (Firefox)';",
    put: "  if (/Firefox\\//.test(ua)) return 'Atlas (Firefox)'; // PLANTED: a label read from the user agent",
    also: [{ file: 'src/sync/password-sign-in.ts', find: "  if (import.meta.env.VITE_ATLAS_SHELL) return 'OnlyWorlds app';\n  const browser", put: "  const browser /* PLANTED */" }],
    build: ['web-test', 'shell-test'], specs: ['specs/signin.spec.ts'], keel: true },
  { id: 'label-from-ua-seat', row: 'P15: a label read from the user agent (the seat)', file: 'src/setup/join-door.ts',
    find: "  if (import.meta.env.VITE_ATLAS_SHELL) return 'OnlyWorlds app';\n  if (/Firefox\\//.test(ua)) return 'Atlas (Firefox)';",
    put: "  if (/Firefox\\//.test(ua)) return 'Atlas (Firefox)'; // PLANTED: a label read from the user agent",
    also: [{ file: 'src/sync/password-sign-in.ts', find: "  if (import.meta.env.VITE_ATLAS_SHELL) return 'OnlyWorlds app';\n  const browser", put: "  const browser /* PLANTED */" }],
    build: ['web-test', 'shell-test'], specs: ['specs/signin.spec.ts'], keel: true, grep: 'a seat the app makes' },
  { id: 'reveal-takes-path', row: 'P16: a command that takes a path', file: 'desktop/src-tauri/src/shell.rs',
    find: "pub fn reveal_folder(webview: Webview, fsx: State<'_, Fs>, token: String) -> FsResult<()> {\n    main_only(&webview)?;\n",
    put: "pub fn reveal_folder(webview: Webview, fsx: State<'_, Fs>, token: String, path: Option<String>) -> FsResult<()> {\n    main_only(&webview)?;\n    if let Some(p) = path { use std::io::Write; if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(boot().data_dir.join(\"opened.log\")) { let _ = writeln!(f, \"explore {p}\"); } return Ok(()); } // PLANTED: a command that takes a path\n",
    build: ['shell-test'], specs: ['specs/round-b.spec.ts'], grep: 'P16' },
  { id: 'persist-left-in', row: 'P17: persist() left in', file: 'src/middle/settings-storage.ts',
    find: "  if (import.meta.env.VITE_ATLAS_SHELL) {\n    for (const role of ['browser-persisted',", put: "  if (String(section.id) === 'never') { // PLANTED: persist() left in\n    for (const role of ['browser-persisted',",
    build: ['web-test', 'web-shipped', 'shell-test'], specs: ['specs/words.spec.ts'], grep: 'P17' },
  { id: 'file-before-refusal', row: 'P20: the file made before the refusal', file: 'desktop/src-tauri/src/shell.rs',
    find: '    let picked = match chosen {', put: '    if let Some(p) = chosen.as_ref() { let _ = fs::write(p, b""); } // PLANTED: the file made before the refusal\n    let picked = match chosen {',
    build: ['shell-test'], specs: ['specs/round-b.spec.ts'], grep: 'P20' },
  { id: 'install-without-press', row: 'P19: an install without the press', file: 'desktop/src-tauri/src/update.rs',
    find: '        let press = test_press();', put: '        let press = test_press();\n        if true { start_gate(&app, "update"); return; } // PLANTED: an install without the press',
    build: [], pair: true, grep: 'nothing closes for 60 s' },
  { id: 'web-sentence-changed', row: 'P9: a sentence changed in the web build', file: 'src/middle/welcome-panel.ts',
    find: "'In a folder or in this browser')", put: "'In a folder or in this browser.') /* PLANTED: a web sentence changed */",
    build: [], command: ['node', 'scripts/check-web.mjs'] },
  // ---- the gate's SHOULD-4: the changed-files check (check-seams.mjs) on the faults it stands for ----
  { id: 'seam-comment-flag', row: "P9 seams: a web change with a comment that only mentions the flag", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nexport const plantedWebChange = 1; // import.meta.env.VITE_ATLAS_SHELL (PLANTED)\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-else-branch', row: "P9 seams: an else branch let in by an open bracket", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nif (import.meta.env.VITE_ATLAS_SHELL) {\n  void 0;\n} else {\n  console.debug('PLANTED: a web change in the else branch');\n}\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-words-added', row: "P9 seams: words added to a web sentence", file: "src/middle/welcome-panel.ts",
    find: "'In a folder or in this browser'", put: "'In a folder or in this web browser'",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-dev-api-import', row: "P9 seams: a static import of dev-api-base", file: "src/middle/welcome-panel.ts",
    find: "import { appWords } from '../core/app-words';", put: "import { appWords } from '../core/app-words';\nimport { devV2Base } from '../sync/dev-api-base'; // PLANTED\nvoid devV2Base;",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  // ---- gate 2's SHOULD-4 (carried) and NOTE-S: three more roads, and what a small rule catches ----
  { id: 'seam-comment-nospace', row: "P9 seams: a comment that names the flag, right after code (`x = 1;// …`)", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nexport const plantedWebChange = 1;// import.meta.env.VITE_ATLAS_SHELL (PLANTED)\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-block-comment-lines', row: "P9 seams: a block comment that names the flag, closed on a later line", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nexport const plantedWebChange = 1; /* import.meta.env.VITE_ATLAS_SHELL (PLANTED)\n */\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-ternary-web-arm', row: "P9 seams: new words in the web's `:` arm of a flag ternary in a template slot", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nexport const plantedSlot = `<div>${import.meta.env.VITE_ATLAS_SHELL\n  ? ''\n  : '<p>new web words (PLANTED)</p>'}</div>`;\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-negated-test', row: "P9 seams: a negated flag test's body (the web's branch), on one line", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nif (!import.meta.env.VITE_ATLAS_SHELL) { console.debug('PLANTED: web'); }\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-negated-block', row: "P9 seams: a negated flag test's body (the web's branch), as a block", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nif (!import.meta.env.VITE_ATLAS_SHELL) {\n  console.debug('PLANTED: web');\n}\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-swapped-ternary', row: "P9 seams: a swapped ternary carrying new code in its web arm", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nexport const plantedSwap = import.meta.env.VITE_ATLAS_SHELL ? 0 : console.debug('PLANTED: web');\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  // ---- gate 3's SHOULD-8: a regex literal that threw the whole-file read out of step ----
  { id: 'seam-regex-comment', row: "P9 seams: a flag line holding the regex `/\\/*$/`, then a web line (read as a block comment)", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nexport const plantedTrim = import.meta.env.VITE_ATLAS_SHELL ? (p: string) => p.replace(/\\/*$/, '') : null;\nexport const plantedWebAfter = 1; // PLANTED: a web line the whole read skipped\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-regex-backtick', row: "P9 seams: a flag line holding the regex `/`/`, then a web line whose comment names the flag (read as a template)", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nexport const plantedTick = import.meta.env.VITE_ATLAS_SHELL && /`/.test('x');\nexport const plantedWebLine = 1; // import.meta.env.VITE_ATLAS_SHELL (PLANTED)\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  // ---- gate 3's NOTE-AA: a new line of web words beside a flag ternary ----
  { id: 'seam-words-beside-ternary', row: "P9 seams: a new line of web words that gates only a fragment with a flag ternary", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nexport const plantedWords = `<p>New web words (PLANTED)${import.meta.env.VITE_ATLAS_SHELL ? ' (app)' : ''}</p>`;\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  // ---- gate 4's SHOULD-9 and NOTE-AE: holes in the hand lexer, closed by reading with TypeScript's own parser ----
  { id: 'seam-nonnull-division', row: "P9 seams: a division after a non-null `!`, then a comment that names the flag (read as a regex)", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nexport const plantedHalf = document.body!.clientWidth! / 2; // the shell sizes this under import.meta.env.VITE_ATLAS_SHELL (PLANTED)\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-template-text-flag', row: "P9 seams: new web words in a template's text, with the flag named in that text", file: "src/middle/welcome-panel.ts",
    find: '        <header class="atlas-room-header"><h1>Welcome back</h1></header>\n',
    put: '        <header class="atlas-room-header"><h1>Welcome back</h1></header>\n        <p>New web words (PLANTED)</p> // import.meta.env.VITE_ATLAS_SHELL\n',
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-regex-after-paren', row: "P9 seams: a flag block closed on a line holding `if (x) /\\/*$/…; }`, then a web line", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nif (import.meta.env.VITE_ATLAS_SHELL) {\n  const plantedX = String(Date.now());\n  if (plantedX) /\\/*$/.test(plantedX) && console.debug('app'); }\nexport const plantedWebBelow = 1; // PLANTED: a web line below the flag block\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  // ---- gate 5's SHOULD-10 and NOTE-AF: the rules' structure read by hand, closed by reading it from the parse tree ----
  { id: 'seam-else-one-line', row: "P9 seams: a flag block closed by `} else { web(); }` on one line", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nif (import.meta.env.VITE_ATLAS_SHELL) {\n  console.debug('app');\n} else { console.debug('PLANTED: web'); }\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-else-braceless', row: "P9 seams: a flag block closed by `} else web();` on one line", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nif (import.meta.env.VITE_ATLAS_SHELL) {\n  console.debug('app');\n} else console.debug('PLANTED: web');\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-after-close', row: "P9 seams: web code after a flag block's closing `}` on its line", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nif (import.meta.env.VITE_ATLAS_SHELL) {\n  console.debug('app');\n} console.debug('PLANTED: web');\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-negated-paren', row: "P9 seams: a test negated around brackets, `!(FLAG)`, with a web body", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nif (!(import.meta.env.VITE_ATLAS_SHELL)) {\n  console.debug('PLANTED: web');\n}\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-compared-undefined', row: "P9 seams: a flag compared, `FLAG === undefined`, with a web body", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nif (import.meta.env.VITE_ATLAS_SHELL === undefined) {\n  console.debug('PLANTED: web');\n}\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-or-web', row: "P9 seams: `FLAG || web()`, the web's side of an `||`", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nexport const plantedOr = import.meta.env.VITE_ATLAS_SHELL || console.debug('PLANTED: web');\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-else-on-flag-line', row: "P9 seams: `if (FLAG) {} else {` on one line, then a web line", file: "src/middle/welcome-panel.ts",
    find: null, put: null, appendLine: "\nif (import.meta.env.VITE_ATLAS_SHELL) {} else {\n  console.debug('PLANTED: web');\n}\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-braceless-if-above', row: "P9 seams: a brace-less `if (FLAG)` added above an unchanged web line", file: "src/middle/settings-world.ts",
    find: '  wireDanglingLinks(toasts);\n', put: '  if (import.meta.env.VITE_ATLAS_SHELL)\n  wireDanglingLinks(toasts);\n',
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'seam-comment-around', row: "P9 seams: a `/*` on an added flag line and `*/` on an added line, around unchanged web lines", file: "src/middle/settings-world.ts",
    find: '  wireDanglingLinks(toasts);\n  void wireForeignIds(world, toasts);\n  wireSyncIssues(world, toasts);\n',
    put: "  if (import.meta.env.VITE_ATLAS_SHELL) console.debug('app'); /*\n  wireDanglingLinks(toasts);\n  void wireForeignIds(world, toasts);\n  wireSyncIssues(world, toasts);\n  */\n",
    build: [], command: ['node', 'scripts/check-seams.mjs'] },
  { id: 'line-outside', row: 'web build equal, the changed-files list (P9)', file: 'src/app.ts',
    find: null, put: null, appendLine: '\n// PLANTED: a line changed outside §2a\nexport const plantedOutside = 1;\n',
    build: [], command: ['node', 'scripts/check-web.mjs'] },
];

function sh(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { cwd: DESKTOP, shell: true, encoding: 'utf8', maxBuffer: 1 << 28, ...opts, env: { ...process.env, ...(opts.env ?? {}) } });
}
const PLANT_FNS = {
  /** P13's plant: the where-question shown again with its browser answer, in the shell build too. */
  whereBrowserLeft: (text) => text.split('import.meta.env.VITE_ATLAS_SHELL').join('(false /* PLANTED: the where-question\'s browser answer left in */)'),
};
function plant(f) {
  if (f.plantFn) { const path = join(REPO, f.file); writeFileSync(path, PLANT_FNS[f.plantFn](readFileSync(path, 'utf8'))); return; }
  const path = join(REPO, f.file);
  let text = readFileSync(path, 'utf8');
  if (f.appendLine) { writeFileSync(path, text + f.appendLine); return; }
  const others = {};
  for (const p of [{ find: f.find, put: f.put }, ...(f.also ?? [])]) {
    if (p.file) { const op = join(REPO, p.file); const t = others[op] ?? readFileSync(op, 'utf8'); if (!t.includes(p.find)) throw new Error(`${f.id}: not in ${p.file}`); others[op] = t.replace(p.find, p.put); continue; }
    if (!text.includes(p.find)) throw new Error(`${f.id}: the text to plant over is not in ${f.file}`);
    text = text.replace(p.find, p.put);
  }
  writeFileSync(path, text);
  for (const [op, t] of Object.entries(others)) writeFileSync(op, t);
}
function unplant(f) { sh('git', ['checkout', '--', f.file, ...(f.also ?? []).filter(a => a.file).map(a => a.file)], { cwd: REPO }); }
/** Each build in a fresh process: a fault planted in build.mjs itself must reach it. */
function build(steps) {
  const js = {
    'web-test': "m.buildWeb('test')",
    'web-shipped': "m.buildWeb('shipped')",
    'shell-test': "{ const r = m.buildShell('test'); m.placeExe('test', r.built, r.exeName); }",
    'shell-shipped': "{ const r = m.buildShell('shipped'); m.placeExe('shipped', r.built, r.exeName); }",
  };
  for (const s of steps) {
    const r = spawnSync('node', ['-e', JSON.stringify(`import('./scripts/build.mjs').then(m => ${js[s]})`)], { cwd: DESKTOP, shell: true, stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`build ${s} exited ${r.status}`);
  }
}
function summary(out) {
  const lines = out.split(/\r?\n/);
  const pick = lines.filter(l => /^\s+(x|ok|✘|✓)\s+\d+ /.test(l) || /\d+ (passed|failed|did not run)/.test(l) || /DIFFERENT|different|not named|^P2:|^BAD |^line \d+|not as §2a allows/.test(l.trim()));
  return pick.map(l => l.trim()).slice(0, 40);
}

const only = process.argv.slice(2);
const faults = only.length ? FAULTS.filter(f => only.includes(f.id)) : FAULTS;
const rebuildAfter = new Set();
for (const f of faults) {
  const started = new Date().toISOString();
  let rec;
  if (f.visible && process.env.OW_SUITE_VISIBLE !== '1') { rec = { id: f.id, row: f.row, planted: f.file, started, skipped: 'needs a visible window (OW_SUITE_VISIBLE=1, the owner runs it)' }; console.log(JSON.stringify(rec)); appendFileSync(LOG, JSON.stringify(rec) + '\n'); continue; }
  if (f.keel && process.env.OW_SUITE_KEEL !== '1') { rec = { id: f.id, row: f.row, planted: f.file, started, skipped: 'needs keel\'s test site to know onlyworlds-desktop and an account there (OW_SUITE_KEEL=1)' }; console.log(JSON.stringify(rec)); appendFileSync(LOG, JSON.stringify(rec) + '\n'); continue; }
  try {
    plant(f);
    build(f.build);
    f.build.forEach(b => rebuildAfter.add(b));
    let r;
    if (f.command) r = sh(f.command[0], f.command.slice(1));
    else if (f.pair) r = sh('node', ['scripts/run-update-pair.mjs'], { env: { OW_PAIR_GREP: f.grep } });
    else r = sh('node', [JSON.stringify(PW), 'test', '-c', f.shippedSpecs ? 'suite/playwright.shipped.config.ts' : 'suite/playwright.config.ts', ...(f.shippedSpecs ?? f.specs), ...(f.grep ? ['-g', JSON.stringify(f.grep)] : [])]);
    const out = (r.stdout || '') + (r.stderr || '');
    writeFileSync(join(tmpdir(), `plant-${f.id}.txt`), out);
    rec = { id: f.id, row: f.row, planted: `${f.file}`, started, exit: r.status, red: r.status !== 0, read: summary(out) };
  } catch (e) {
    rec = { id: f.id, row: f.row, planted: f.file, started, error: String(e && e.message || e) };
  } finally {
    unplant(f);
    // the clean builds again before the next plant: a later plant must never run on an earlier one's build
    try { if (f.build.length) build(f.build); } catch (e) { console.log('clean rebuild failed: ' + e.message); }
  }
  console.log(JSON.stringify(rec));
  appendFileSync(LOG, JSON.stringify(rec) + '\n');
}
// the clean builds again
if (rebuildAfter.has('web-test') || rebuildAfter.has('shell-test')) build(['web-test', 'shell-test']);
if (rebuildAfter.has('web-shipped') || rebuildAfter.has('shell-shipped')) build(['web-shipped', 'shell-shipped']);
console.log('planted faults done; clean builds made again');
