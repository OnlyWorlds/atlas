// Job 2's Windows suite, its planted faults (§6: each check shown red on its planted fault, then
// green with the plant removed). `node scripts/plant-window.mjs [<id> ...]` (in desktop/): each plant
// is put into the source, the test build of the window made again (the service's build kept, or made
// again for a plant in it), its check run and expected red; then the plant is taken out, the build
// made again, the check run and expected green. Each outcome is a line of
// desktop/measurements/window-planted-windows.jsonl. Every run is hidden (the suite's own switches), but
// for the plants that ask for a shown window: those run only when they are named.
//   --red        only the red half: the green one is the suite's own run on the same tree
//   <id>+<id>    these planted together, one build, each one's check run
// A plant may hold further edits (`also`), and its check may be one of the shell's own tests (`cargo`) or
// the page suite's (`page`), which need no build of the app. `holds`: a wall taken out behind which another
// stands; its check is expected green. `web`: a plant in Atlas itself, whose page is made again with the app.
import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { DESKTOP, buildShell, buildWeb, placeExe } from './build.mjs';

const LOG = join(DESKTOP, 'measurements', 'window-planted-windows.jsonl');

const PLANTS = [
  { id: 'W1-seam', check: 'W1', says: 'a line added to one of the port\'s seams (a file outside desktop/)', file: '../src/main.ts', find: null, append: '\n// planted\n', build: false, spec: 'atlas', grep: 'nothing outside' },
  { id: 'W1-address', check: 'W1', says: 'Atlas loaded from another address', file: 'src-tauri/src/shell.rs', find: 'WebviewBuilder::new(crate::panel::ATLAS, WebviewUrl::App("index.html".into()))', put: 'WebviewBuilder::new(crate::panel::ATLAS, WebviewUrl::App("changelog.html".into()))', spec: 'atlas', grep: 'same address' },
  { id: 'W2-not-moved', check: 'W2', says: 'a view left at its old size after a resize', file: 'src-tauri/src/shell.rs', find: '        let _ = a.set_position(PhysicalPosition::new(r.x as i32, r.y as i32));\n        let _ = a.set_size(PhysicalSize::new(r.width.max(1) as u32, r.height.max(1) as u32));', put: '', spec: 'views', grep: 'W2' },
  { id: 'W2-two-roundings', check: 'W2', says: 'a rectangle rounded differently in two places', file: 'src-tauri/src/shell.rs', find: '        let _ = a.set_size(PhysicalSize::new(r.width.max(1) as u32, r.height.max(1) as u32));', put: '        let _ = a.set_size(PhysicalSize::new((inner.width as i64 - (inner.width as f64 / 3.0) as i64).max(1) as u32, r.height.max(1) as u32));', spec: 'views', grep: 'W2' },
  { id: 'W3-one-capability', check: 'W3', says: 'one capability for both views', file: 'src-tauri/capabilities/chrome.json', find: '"webviews": [\n    "chrome"\n  ]', put: '"webviews": [\n    "chrome",\n    "atlas"\n  ]', spec: 'views', grep: 'W3' },
  { id: 'W3-one-origin', check: 'W3', says: 'the app\'s page served from Atlas\'s address', file: 'src-tauri/src/shell.rs', find: 'WebviewUrl::CustomProtocol(Url::parse(window_page()).unwrap())', put: 'WebviewUrl::App("index.html".into())', spec: 'views', grep: 'W3' },
  { id: 'W4-hello', check: 'W4', says: 'the shell\'s own hello request passed on to the page', file: 'src-tauri/src/panel.rs', find: '        c.door = Some(door);', put: '        let mut door = door;\n        door["hello"] = json!({"token": read_token(&service_data_dir())});\n        c.door = Some(door);', spec: 'views', grep: 'W4' },
  { id: 'W6-page-only', check: 'W6', says: 'a press that changes the page and not the service', file: 'window/src/main.ts', find: "      const r = await press(id, 'panel_disconnect', { attachment: v });", put: "      const r: unknown = await Promise.resolve({});", spec: 'service', grep: 'Allow always and Not now' },
  { id: 'W7-close-ends', check: 'W7', says: 'a window whose close ends the service', file: 'src-tauri/src/shell.rs', find: '        gate.allowed.store(true, Ordering::SeqCst);', put: '        gate.allowed.store(true, Ordering::SeqCst);\n        let _ = crate::panel::run_verb(&["quit"], Duration::from_secs(10));', spec: 'service', grep: 'the window closed' },
  { id: 'W10-typeface', check: 'W10', says: 'a typeface asked of another address', file: 'window/src/style.css', find: '* { box-sizing: border-box }', put: "@font-face { font-family: 'Far'; src: url('https://fonts.example.invalid/far.woff2') format('woff2'); }\n* { box-sizing: border-box }\nbody { font-family: Far, Lato, sans-serif }", spec: 'policy', grep: 'W10', env: { OW_W10_MS: '20000' } },
  { id: 'W11-waits', check: 'W11', says: 'an app that waits on the door before it shows Atlas', file: 'src-tauri/src/main.rs', find: '            let (window, atlas) = shell::build_window(&handle, script)?;', put: '            { let t = std::time::Instant::now(); while !panel::service_exe().is_file() && t.elapsed().as_secs() < 60 { std::thread::sleep(std::time::Duration::from_millis(200)); } }\n            let (window, atlas) = shell::build_window(&handle, script)?;', spec: 'service', grep: 'the service missing' },
  { id: 'W11-quit-as-stop', check: 'W11', says: 'a quit shown as a stop', file: 'src-tauri/src/panel.rs', find: '                    c.look = "not_running";\n                    c.reason = None;\n                    self.changed(&mut c);', put: '                    c.look = "stopped";\n                    c.reason = None;\n                    self.changed(&mut c);', spec: 'service', grep: 'the service missing' },
  { id: 'A2-S1-words-first', check: 'A2-S1', says: 'Show the file reading the disk before the path\'s words (canonicalize first, as at 46797047)', file: 'src-tauri/src/panel.rs', find: '        if !spelled {\n            return None;\n        }', put: '        let _ = spelled;', spec: 'gate2', grep: 'A2-S1' },
  // the owner's visible run 1 (OWNER-RUN-1.md): M1's two faults past the one the run met (that one, the writer's
  // end unseen, is shown red on the build of the leg before it, as written in REPORT-window.md)
  { id: 'OR1-M1-close-at-once', check: 'OR1-M1', says: 'a change of drawn that closes the connection at once (the naive mend): the press waiting on it is lost', file: 'src-tauri/src/panel.rs', find: '        self.resub.notify_one();\n        true\n    }', put: '        if let Some(s) = &self.core.lock().unwrap().sender {\n            let _ = s.send(String::new());\n        }\n        true\n    }', spec: 'owner1', grep: 'a flip while a press waits' },
  { id: 'OR1-M1-drain-none', check: 'OR1-M1', says: 'a connection handed over closed before the presses sent on it are answered', file: 'src-tauri/src/panel.rs', find: '            if !self.core.lock().unwrap().waiting.values().any(|(n, _)| *n == conn) {\n                break;\n            }', put: '            break;', spec: 'owner1', grep: 'a flip while a press waits' },
  { id: 'OR1-M2-throw-before', check: 'OR1-M2', says: 'the root of the page read before the F6 part is installed, as the line that threw did (document.documentElement is null when the script runs)', file: 'bridge/observe.js', find: '  // F6 (§2k): focus to the other view; back here', put: '  void document.documentElement.childNodes;\n  // F6 (§2k): focus to the other view; back here', spec: 'owner1', grep: 'M2' },
  { id: 'OR1-S3-not-fitted', check: 'OR1-S3', says: 'the first window at its first size wherever it opens, not fitted to the work area', file: 'src-tauri/src/shell.rs', find: '        .build()?;\n    fit_to_work_area(&window);', put: '        .build()?;', spec: 'owner1', grep: 'S3' },
  { id: 'G8-S1-published-first', check: 'G8-S1', says: 'the new connection\'s sender published before its hello and subscribe are queued (the order before the gate of leg 8)', file: 'src-tauri/src/panel.rs', find: '        // the test build: `OW_DESKTOP_TEST_HOLD_HELLO` names a file; while it holds a number of ms,\n        // each new connection waits that long here, before its hello is queued, so that a press can\n        // be pressed into a hand-over\'s gap (the gate of leg 8, S-1)\n        #[cfg(feature = "test-build")]\n        if let Some(ms) = test_file_n("OW_DESKTOP_TEST_HOLD_HELLO") {\n            tokio::time::sleep(Duration::from_millis(ms)).await;\n        }\n        // the hello is the shell\'s own: it never reaches a page (W4). It and the subscribe are queued\n        // before `sender` is published, so a press waiting out a hand-over goes after them: the\n        // service closes a connection whose first line is not its hello (the gate of leg 8, S-1)\n        let _ = tx.send(json!({"jsonrpc": "2.0", "id": 1, "method": "ow/hello", "params": {"token": token, "role": "control", "pid": std::process::id()}}).to_string());\n        drop(token);\n        let _ = tx.send(json!({"jsonrpc": "2.0", "id": 2, "method": "ow/subscribe", "params": {"asks": asks}}).to_string());\n        let me = {\n            let mut c = self.core.lock().unwrap();\n            c.conn += 1;\n            c.sender = Some(tx.clone());\n            c.handing = false;\n            c.asks = asks;\n            c.conn\n        };\n', put: '        let me = {\n            let mut c = self.core.lock().unwrap();\n            c.conn += 1;\n            c.sender = Some(tx.clone());\n            c.handing = false;\n            c.asks = asks;\n            c.conn\n        };\n        // the test build: `OW_DESKTOP_TEST_HOLD_HELLO` names a file; while it holds a number of ms,\n        // each new connection waits that long here, before its hello is queued, so that a press can\n        // be pressed into a hand-over\'s gap (the gate of leg 8, S-1)\n        #[cfg(feature = "test-build")]\n        if let Some(ms) = test_file_n("OW_DESKTOP_TEST_HOLD_HELLO") {\n            tokio::time::sleep(Duration::from_millis(ms)).await;\n        }\n        // the hello is the shell\'s own: it never reaches a page (W4)\n        let _ = tx.send(json!({"jsonrpc": "2.0", "id": 1, "method": "ow/hello", "params": {"token": token, "role": "control", "pid": std::process::id()}}).to_string());\n        drop(token);\n        let _ = tx.send(json!({"jsonrpc": "2.0", "id": 2, "method": "ow/subscribe", "params": {"asks": asks}}).to_string());\n', spec: 'owner1', grep: 'S-1' },
  { id: 'G8-S3-handover-gone', check: 'G8-S3', says: 'a hand-over whose new connection is refused taking the road of a door gone at once (the code before the gate of leg 8)', file: 'src-tauri/src/panel.rs', find: '                            if let Ok(c) = self.connect().await {\n                                next = Some(c);\n                                continue;\n                            }\n                            // its new connection refused: made again as a drop\'s is, below, before\n                            // the road of a door gone for good (the gate of leg 8, S-3)\n                        }\n', put: '                            if let Ok(c) = self.connect().await {\n                                next = Some(c);\n                            }\n                            continue;\n                        }\n', spec: 'owner1', grep: 'S-3' },
  { id: 'G8-S3-gone-drops-drained', check: 'G8-S3', says: 'the road of a door gone dropping the presses waiting on a connection still drained', file: 'src-tauri/src/panel.rs', find: '                    let Core { waiting, draining, .. } = &mut *c;\n                    waiting.retain(|_, (n, _)| draining.contains(n));\n', put: '                    for (_, w) in c.waiting.drain() {\n                        drop(w);\n                    }\n', spec: 'owner1', grep: 'S-3' },
  { id: 'G8-N1-started-before', check: 'G8-N1', says: 'an answer tagged with the run the door held when the press was pressed, read before its wait', file: 'src-tauri/src/panel.rs', find: '        let mut r = self.request(method, params).await?;\n        // read after the answer: a press that waited out a hand-over may be answered by a new run,\n        // whose subscription came before the answer on that connection (the gate of leg 8, N1)\n        let started = self.started();\n', put: '        let started = self.started();\n        let mut r = self.request(method, params).await?;\n', spec: 'owner1', grep: 'N1' },
  { id: 'G8-N4-area-unread', check: 'G8-N4', says: 'the work area given taken in place of a monitor never read', file: 'src-tauri/src/shell.rs', find: '        if n.len() == 4 && area.is_some() {', put: '        if n.len() == 4 {', spec: 'owner1', grep: 'N4' },
  { id: 'W13-markup', check: 'W13', says: 'one value set as markup', file: 'window/src/vdom.ts', find: "  if (typeof v === 'string') return document.createTextNode(v);", put: "  if (typeof v === 'string') { if (v.includes('<')) { const t = document.createElement('span'); t.innerHTML = v; return t; } return document.createTextNode(v); }", spec: 'service', grep: 'W13' },
];

const TOOLS = 'src-tauri/src/tools.rs';
const FOLDER_WORLD = 'src-tauri/src/folder_world.rs';
const ONE_PROFILE = [
  { file: TOOLS, find: '.data_directory(boot().data_dir.join(t.browser()))', put: '.data_directory(boot().data_dir.clone())' },
  { file: TOOLS, find: '.additional_browser_args(&shell::tools_browser_args(t.shows_pictures()))', put: '.additional_browser_args(&shell::browser_args())' },
];
const CLOSES = { file: 'bridge/shut.js', find: "  Object.defineProperty(window, 'close',", put: "  void ({}, 'close'," };
// ---- the tools in tabs (tools.spec.ts) ----
PLANTS.push(
  // measured on WebView2 158.0.4370.61: in a shared profile a tool's workers were heard by the tool's own view
  // alone, so this stands green with both walls out; the day it reads red, the profile is what holds
  { id: 'TT-one-profile', check: 'a worker', says: 'the tools in the other two views\' browser, and a command taken whatever page sent it', file: TOOLS, find: '        if !from_its_own_page(', put: '        if false && !from_its_own_page(', also: ONE_PROFILE, holds: true, spec: 'tools', grep: 'a worker of a tool' },
  { id: 'TT-one-profile-walled', check: 'a worker', says: 'the tools in the other two views\' browser, the request\'s own origin still read', ...ONE_PROFILE[0], also: ONE_PROFILE.slice(1), holds: true, spec: 'tools', grep: 'a worker of a tool' },
  { id: 'TT-names', check: 'a name', says: 'the tools\' browser looks names up', file: 'src-tauri/src/shell.rs', find: 'format!("{BROWSER_ARGS} --host-resolver-rules=\\"MAP * ~NOTFOUND\\"")', put: 'BROWSER_ARGS.to_string()', spec: 'tools', grep: 'no name a tool|T3: from' },
  { id: 'TT-rules-late', check: 'the rules first', says: 'a tool\'s view made on the tool\'s own page, its rules set after', file: TOOLS, find: 'WebviewUrl::External(Url::parse("about:blank").expect("the empty page"))', put: 'WebviewUrl::CustomProtocol(t.page())', spec: 'tools', grep: 'rules are set before' },
  { id: 'TT-program', check: 'a program', says: 'an address of another program\'s not cancelled', file: TOOLS, find: '            args.SetCancel(true)?;\n', put: '', spec: 'tools', grep: 'starts no program' },
  { id: 'TT-permission', check: 'permissions', says: 'WebView2 left to ask for a permission', file: TOOLS, find: 'PermissionResponse::Deny)', put: 'PermissionResponse::Default)', spec: 'tools', grep: 'every permission' },
  { id: 'TT-unsaved', check: 'a failed save', says: 'a save that failed not said, nor asked for again', file: TOOLS, find: '    panel(&app).set_unsaved(press, !landed);\n', put: '    landed = true;\n', spec: 'tools', grep: 'a save that failed' },
  { id: 'TT-stopped', check: 'a tool that stops', says: 'nothing listens for a page\'s process that ended', file: TOOLS, find: '.contains(&kind) {', put: '.contains(&kind) && false {', spec: 'tools', grep: 'process ended' },
  { id: 'TT-never-draws', check: 'a tool that draws nothing', says: 'a tool\'s page waited for with no limit', file: TOOLS, find: 'const DRAW_LIMIT: Duration = Duration::from_secs(120);', put: 'const DRAW_LIMIT: Duration = Duration::from_secs(12_000);', spec: 'tools', grep: 'two minutes' },
  { id: 'TT-held', check: 'a held file', says: 'an answer with a file missing taken as the last word', file: 'bridge/tool.js', find: 'given = settles(a); lookLater(a);', put: 'given = keyOf(a);', spec: 'tools', grep: 'a file held' },
  { id: 'TT-let-go', check: 'a file let go', says: 'nothing looked at again by itself', file: 'bridge/tool.js', find: 'given = settles(a); lookLater(a);', put: 'given = settles(a);', spec: 'tools', grep: 'comes in by itself' },
  { id: 'TT-let-go-off', check: 'a file let go', says: 'a tool that is not on looks too', file: 'bridge/tool.js', find: 'on = false; ', put: '', spec: 'tools', grep: 'comes in by itself' },
  { id: 'TT-never-read', check: 'a file never read', says: 'a file that can never be read asked for at every look', file: 'bridge/tool.js', find: 'const READINGS = 3;', put: 'const READINGS = Infinity;', spec: 'tools', grep: 'can never be read' },
  { id: 'TT-held-soon', check: 'a held file', says: 'three readings enough, however soon after one another', file: 'bridge/tool.js', find: 'const HELD_MS = 60_000;', put: 'const HELD_MS = 0;', spec: 'tools', grep: 'a file held' },
  { id: 'TT-hangs', check: 'a save that hangs', says: 'a save still going past its second not said', file: TOOLS, find: '                panel(app).set_unsaved(press, true);\n', put: '', spec: 'tools', grep: 'a save that hangs' },
  { id: 'TT-policy', check: 'choosers', says: 'a tool\'s page with no Permissions-Policy', file: TOOLS, find: '            .header("Permissions-Policy", TOOL_PERMISSIONS)\n', put: '', spec: 'tools', grep: 'every permission' },
  { id: 'TT-service-worker', check: 'a service worker', says: 'a tool\'s script served to a service worker too', file: TOOLS, find: 'self.asset(if headers.contains_key("Service-Worker") { "" } else { path })', put: '{ let _ = headers; self.asset(path) }', spec: 'tools', grep: 'a worker of a tool' },
  { id: 'TT-closes', check: 'a tool that closes itself', says: 'window.close left to the tool', ...CLOSES, spec: 'tools', grep: 'calls close stays' },
  // the tool closes itself, on and hidden, and the shell's own half holds alone
  { id: 'TT-closes-held', check: 'a tool that closes itself', says: 'window.close left to the tool, and the next press finds its window gone', ...CLOSES, holds: true, env: { OW_TOOLS_CLOSE_THEMSELVES: '1' }, spec: 'tools', grep: 'whose window is gone' },
  { id: 'TT-window-gone', check: 'a view with no window', says: 'a tool\'s view never asked whether its window is there', file: TOOLS, find: '        give_up_closed(&app, t).await;\n', put: '        let _ = t;\n', spec: 'tools', grep: 'whose window is gone' },
  { id: 'TT-keyboard', check: 'the keyboard after a stop', says: 'the keyboard left with the view that is gone', file: TOOLS, find: '        if still(&app, press) && !shell::focus_tab(&app, &t.id) {', put: '        if still(&app, press) && false {', env: { OW_SUITE_VISIBLE: '1' }, spec: 'tools', grep: 'on its tab, and the keys' },
  { id: 'TT-keyboard-taken', check: 'the keyboard after a stop', says: 'the keyboard taken from a person at work in the panel', file: 'src-tauri/src/shell.rs', find: '    if keyboard_in_a_view() {', put: '    if false && keyboard_in_a_view() {', env: { OW_SUITE_VISIBLE: '1' }, spec: 'tools', grep: 'at work in the app' },
  { id: 'TT-keyboard-behind', check: 'the keyboard after a stop', says: 'the keyboard not given once the window is in front again', file: TOOLS, find: '                c.owed = Some(t);\n', put: '', env: { OW_SUITE_VISIBLE: '1' }, spec: 'tools', grep: 'behind another window' },
  { id: 'TT-outside', check: 'left before it drew', says: 'a tool left before it drew stands outside the window, not hidden', file: TOOLS, find: '    for (v, _) in views(app) {\n        if but', put: '    for (v, out) in views(app) {\n        if !out && but', spec: 'tools', grep: 'left before it drew' },
  { id: 'TT-order', check: 'the last press', says: 'presses taken in the order they come, not the order they were pressed', file: TOOLS, find: 'page == newest_page && n < newest', put: 'false && page == newest_page && n < newest', spec: 'tools', grep: 'pressing fast ends' },
  { id: 'TT-close-unasked', check: 'T9', says: 'a close that never asks Atlas to save', file: 'src-tauri/src/shell.rs', find: "outcome: 'failed', gen: {gen} }})\");\n", put: "outcome: 'failed', gen: {gen} }})\");\n        let js = if js.is_empty() { js } else { String::new() };\n", spec: 'tools', grep: 'T9: closing' },
  { id: 'TT-no-way-out', check: 'T10', says: 'a tool refused the command F6 goes by', file: 'src-tauri/capabilities/tools.json', find: '    "allow-tool-stamp",\n    "allow-tool-focus-out"\n', put: '    "allow-tool-stamp"\n', spec: 'tools', grep: 'T10: F6' },
  { id: 'TT-rust', check: 'the shell\'s own tests', says: 'a world.json that leads elsewhere followed, elements/ let into the folders kept back, no bound on a file, a link to this computer\'s numbers let out, a command taken from any page, a view\'s end that takes the next one\'s place, one given up while it is made kept, a file refused for its name\'s case, a service worker served', file: FOLDER_WORLD,
    find: '        if !leads_to_itself(world) {\n            return None;\n        }\n', put: '',
    also: [{ file: FOLDER_WORLD, find: ' && !in_another_part(folder, &p, own)', put: '' }, { file: FOLDER_WORLD, find: '    if len > most {', put: '    if false {' }, { file: FOLDER_WORLD, find: '    if b.len() as u64 > most {', put: '    if false {' },
      { file: TOOLS, find: '        url::Host::Ipv4(a) => v4(a),', put: '        url::Host::Ipv4(_) => false,' }, { file: TOOLS, find: '    let Some(origin) = origin else { return true };\n', put: '    let Some(origin) = origin else { return true };\n    if origin.len() > 0 { return true; }\n' },
      { file: TOOLS, find: '        if self.made.get(t.id.as_str()).is_some_and(|m| m.0 == making) {\n            self.made.remove', put: '        if making > 0 {\n            self.made.remove' }, { file: TOOLS, find: ' && !self.given_up.contains(&making);', put: ';' },
      { file: FOLDER_WORLD, find: 'within(&to, p) && within(p, &to)', put: 'to == p' }, { file: TOOLS, find: 'headers.contains_key("Service-Worker")', put: 'headers.contains_key("Not-That")' }],
    cargo: ['a_world_json_that_leads_elsewhere', 'elements_never_leads', 'a_file_over_the_bound', 'a_link_out_is_pressed', 'a_command_is_taken_only', 'a_making_is_ended_once', 'a_view_given_up_while', 'a_file_spelled_in_another_case', 'a_carried_tool_is_served'] },
  { id: 'TT-page-lost', check: 'the row\'s words', says: 'a tool that did not open not said', file: 'window/src/view.ts', find: '  if (lost) return', put: '  if (lost && false) return', page: ['tabs.spec.ts', 'what the shell knows'] },
  { id: 'TT-page-unsaved', check: 'the row\'s words', says: 'a save that failed not said', file: 'window/src/view.ts', find: '  if (st.unsaved) return SAY.notSaved;\n', put: '', page: ['tabs.spec.ts', 'what the shell knows'] },
  { id: 'TT-page-open', check: 'the row\'s words', says: 'a tool opened by the keyboard never said open', file: 'window/src/main.ts', find: ' ui.tabOpened = id;', put: ' ui.tabOpened = null;', page: ['tabs.spec.ts', 'by the keyboard is said'] },
  { id: 'TT-page-dim', check: 'a dim tab', says: 'a dim tab\'s hover says what the tool does, not why it cannot be pressed', file: 'window/src/view.ts', find: 'title: dim(t) ? SAY.openFolderFirst : t.line', put: 'title: t.line', page: ['tabs.spec.ts', 'a tool is dim'] },
);

const MAP_PICTURE = 'src-tauri/src/map_picture.rs';
const LINKS = 'src-tauri/src/links.rs';
const FSOPS = 'src-tauri/src/fsops.rs';
const POLICY = "img-src 'self' https:; connect-src ipc: http://ipc.localhost; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'\";";
const TELL_LEFT = '    let left = tell_left(app, was);\n';
const MAPPER_POLICY = `const MAPPER_CSP: &str = "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self'; ${POLICY}`;
const LENS_POLICY = MAPPER_POLICY.replace('MAPPER_CSP', 'TOOL_CSP').replace("'self' https:", "'self'");
const WIDE = `"default-src * data: blob: 'unsafe-inline'; connect-src http: https: ipc:";`;
const PICTURES_PASS = '            "https" if picture && self.shows_pictures() => true,\n';
const ANY_TOOL = { file: 'src-tauri/capabilities/tool-mapper.json', find: '    "tool-mapper"\n', put: '    "tool-*"\n' };
const PLAIN = { file: MAP_PICTURE, find: "    valid_child_name(name) && !name.starts_with('.')\n", put: '    !name.is_empty() || valid_child_name(name)\n' };
// Windows hides a cloud drive's marks from a program unless it asks to be shown them, so in the app a marked file is as
// any other. Asked for here, at the start: what a listing costs then, and with each file's road walked as well.
const MARKS_SHOWN = { file: 'src-tauri/src/main.rs', find: 'fn main() {\n', put: `fn main() {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};
        let set = GetProcAddress(GetModuleHandleA(b"ntdll.dll\\0".as_ptr()), b"RtlSetProcessPlaceholderCompatibilityMode\\0".as_ptr()).expect("the call");
        let set: unsafe extern "system" fn(i8) -> i8 = std::mem::transmute(set);
        set(2);
    }
` };
const NOT_WALKED = { file: LINKS, find: '                Ok(there) => return Ok(there),\n                Err(Halt::Said(e)) => return', put: '                Ok(there) => {\n                    let _ = Way::of(&at).map(|w| past_a_link(&w, &w));\n                    return Ok(there);\n                }\n                Err(Halt::Said(e)) => return' };
// ---- the mapper's own road (tools.spec.ts, its last part) ----
PLANTS.push(
  { id: 'MT-spatial', check: 'M1', says: 'spatial/ left out of what a tool is given', file: FOLDER_WORLD, find: 'const LAYOUTS: [&str; 2] = ["elements", "spatial"];', put: 'const LAYOUTS: [&str; 1] = ["elements"];', spec: 'tools', grep: 'M1: what a tool is given' },
  { id: 'MT-web-open', check: 'M2', says: 'the mapper\'s policy wide open, and every request of its view to a web address let through', file: TOOLS, find: MAPPER_POLICY, put: 'const MAPPER_CSP: &str = "default-src * data: blob: \'unsafe-inline\'; connect-src * ipc: http://ipc.localhost";',
    also: [{ file: TOOLS, find: PICTURES_PASS, put: '            "https" | "http" if self.shows_pictures() => true,\n' }], spec: 'tools', grep: 'M2: from the mapper' },
  // the policy out, sockets aside: the shell's own 403 is tried alone, with no new window and but for a sandboxed frame's navigation
  { id: 'MT-policy-wide', check: 'M2', says: 'the mapper\'s policy wide open, the shell\'s own refusal still there', file: TOOLS, find: MAPPER_POLICY, put: `const MAPPER_CSP: &str = ${WIDE}`, holds: true, env: { OW_TOOLS_POLICY_WIDE: '1' }, spec: 'tools', grep: 'M2: from the mapper' },
  { id: 'MT-window', check: 'M2', says: 'the mapper\'s policy wide open, a new window asked for before a fetch', file: TOOLS, find: MAPPER_POLICY, put: `const MAPPER_CSP: &str = ${WIDE}`, spec: 'tools', grep: 'new window, in the mapper.s place' },
  { id: 'MT-window-lens-rule', check: 'M2', says: 'Little Lens\'s policy wide open: its browser finds no address', file: TOOLS, find: LENS_POLICY, put: `const TOOL_CSP: &str = ${WIDE}`, holds: true, spec: 'tools', grep: 'new window, in Little Lens' },
  { id: 'MT-window-lens', check: 'M2', says: 'Little Lens\'s policy wide open, and its browser looks addresses up', file: TOOLS, find: LENS_POLICY, put: `const TOOL_CSP: &str = ${WIDE}`, also: [{ file: 'src-tauri/src/shell.rs', find: 'format!("{BROWSER_ARGS} --host-resolver-rules=\\"MAP * ~NOTFOUND\\"")', put: 'BROWSER_ARGS.to_string()' }], spec: 'tools', grep: 'new window, in Little Lens' },
  { id: 'MT-picture-shut', check: 'M2', says: 'no request of the mapper\'s let through, a picture\'s neither', file: TOOLS, find: PICTURES_PASS, put: '', spec: 'tools', grep: 'M2: a picture at an https' },
  { id: 'MT-referrer', check: 'M2', says: 'the mapper\'s page served with no Referrer-Policy', file: TOOLS, find: '            r = r.header("Referrer-Policy", "no-referrer");\n', put: '', spec: 'tools', grep: 'M2: a picture at an https' },
  { id: 'MT-any-tool', check: 'M3', says: 'a Map\'s picture answered to any tool', file: TOOLS, find: '    if !tool_only(&webview)?.shows_pictures() {', put: '    if tool_only(&webview).is_err() {', also: [ANY_TOOL], spec: 'tools', grep: 'M3: a Map' },
  { id: 'MT-capability-wide', check: 'M3', says: 'the mapper\'s capability given to every tool, the command\'s own refusal still there', ...ANY_TOOL, holds: true, spec: 'tools', grep: 'M3: a Map' },
  { id: 'MT-plain', check: 'M4', says: 'a name out of the folder joined to a path whatever it is', ...PLAIN, spec: 'tools', grep: 'M4 and M5' },
  // the mapper's own page
  { id: 'MT-picture-word', check: 'M6', says: 'a Map\'s picture in the folder never found', file: MAP_PICTURE, find: '["id", "type", "image_media_id"]', put: '["id", "type", "image_media"]', spec: 'tools', grep: 'M6: a Map' },
  { id: 'TT-late-write', check: 'a write that lands late', says: 'nothing told of what Atlas writes while a tool is on', file: TOOLS, find: '        if c.on.is_none() || !is_of_the_world(what) {', put: '        if true || c.on.is_none() || !is_of_the_world(what) {', spec: 'tools', grep: 'what Atlas writes after' },
  { id: 'TT-told-when-off', check: 'a write that lands late', says: 'a tool told of Atlas\'s writes while Atlas\'s own tab is on', file: TOOLS, find: '        if c.on.is_none() || !is_of_the_world(what) {', put: '        if !is_of_the_world(what) {', also: [{ file: TOOLS, find: '        look_again(&app);\n    });\n}\n', put: '        for t in tools() { look(&app, t); }\n    });\n}\n' }], spec: 'tools', grep: 'what Atlas writes after' },
  { id: 'TT-removed-unsaid', check: 'an element deleted in Atlas', says: 'nothing told of a file that Atlas removed', file: 'src-tauri/src/fsops.rs', find: '    crate::tools::atlas_wrote(&app, &gone);\n', put: '    let _ = (&app, &gone);\n', spec: 'tools', grep: 'what Atlas writes after' },
  { id: 'MT-rust-shut', check: 'a link to a place nobody may open: the shell\'s own tests', says: 'taken for a folder that could not be listed', file: FOLDER_WORLD, find: 'if why == Not::Reached && links::is_a_link(&p)', put: 'if false && links::is_a_link(&p)',
    cargo: ['a_link_to_a_place_nobody_may_open'] },
  { id: 'TT-writes-rust', check: 'a long run of writes: the shell\'s own tests', says: 'a look each second for as long as the writes go on', file: TOOLS, find: '        let by = 1u32 << self.looks.min(8);', put: '        let by = 1u32 << self.looks.min(0);', cargo: ['a_long_run_of_writes'] },
  // a tool's word of its own tab, and Tangle's policy
  { id: 'TG-after-the-save', check: 'a tab\'s word', says: 'a tool told that its tab goes off once Atlas\'s save has ended', file: TOOLS, find: TELL_LEFT, put: '    let left = tell_left(app, None);\n    { let a = app.clone(); tauri::async_runtime::spawn(async move { saved(&a).await; tell_left(&a, was); }); }\n', spec: 'tools', grep: 'before Atlas is asked to save' },
  { id: 'TG-after-the-making', check: 'a tab\'s word', says: 'a tool told that its tab goes off once the other tool\'s view is there', file: TOOLS, find: TELL_LEFT, put: '    let left = tell_left(app, None);\n    { let a = app.clone(); tauri::async_runtime::spawn(async move { while !core(&a).made.get(t.id.as_str()).is_some_and(|m| m.1) { tokio::time::sleep(Duration::from_millis(8)).await; } tell_left(&a, was); }); }\n', spec: 'tools', grep: 'first press, though' },
  { id: 'TG-twice', check: 'a tab\'s word', says: 'each word of the shell\'s passed on, the same twice too', file: 'bridge/tool.js', find: 'if (!onTab || told === tab) return;', put: 'if (!onTab) return;', spec: 'tools', grep: 'before Atlas is asked to save' },
  { id: 'TG-press-unwaited', check: 'a tab\'s word', says: 'a press that does not wait for the tool to have heard', file: TOOLS, find: 'const HEARD_AT_A_PRESS: Duration = Duration::from_millis(100);', put: 'const HEARD_AT_A_PRESS: Duration = Duration::from_millis(0);', spec: 'tools', grep: 'before Atlas is asked to save' },
  { id: 'TG-late-callback', check: 'a tab\'s word', says: 'a callback set while the tab is off never told so', file: 'bridge/tool.js', find: ' queueMicrotask(tellTab);', put: '', spec: 'tools', grep: 'before Atlas is asked to save' },
  { id: 'TG-page-load', check: 'a tab\'s word', says: 'a page that was not there yet when its tab went off never told so', file: TOOLS, find: 'if p.event() == PageLoadEvent::Finished {', put: 'if false && p.event() == PageLoadEvent::Finished {', spec: 'tools', grep: 'left before its page was there' },
  { id: 'TG-close', check: 'a close', says: 'a tool never told that the app closes', file: 'src-tauri/src/shell.rs', find: '    crate::tools::leaving(app, gen);\n', put: '', spec: 'tools', grep: 'closing the app with a tool on' },
  { id: 'TG-stays', check: 'a close', says: 'a tool not told that a close was held', file: 'src-tauri/src/shell.rs', find: '    } else {\n        crate::tools::stays(app, gen);\n    }\n', put: '    }\n', spec: 'tools', grep: 'closing the app with a tool on' },
  { id: 'TG-close-unwaited', check: 'a close', says: 'an app that ends without waiting for the tool to have heard', file: TOOLS, find: 'from.elapsed() < HEARD_AT_THE_CLOSE {', put: 'false && from.elapsed() < HEARD_AT_THE_CLOSE {', spec: 'tools', grep: 'closing the app with a tool on' },
  { id: 'TG-policy-first', check: 'G2', says: 'Tangle given the policy every tool has', file: TOOLS, find: '            TANGLE_CSP\n        } else', put: '            TOOL_CSP\n        } else', spec: 'tools', grep: 'G2: from a page' },
  { id: 'TG-policy-wide', check: 'G2', says: 'Tangle\'s policy wide open', file: TOOLS, find: '            TANGLE_CSP\n        } else', put: `            ${WIDE.replace(/;\s*$/, '')}\n        } else`, spec: 'tools', grep: 'G2: from a page' },
  { id: 'TG-rust', check: 'the shell\'s own tests', says: 'Tangle\'s policy given to every tool, no type for a sound, a tool that is back on before it has drawn', file: TOOLS, find: '            TOOL_CSP\n        }\n', put: '            TANGLE_CSP\n        }\n',
    also: [{ file: 'src-tauri/src/main.rs', find: '        "wav" => "audio/wav",\n', put: '' }, { file: TOOLS, find: '            self.returning = self.made.contains_key(t.id.as_str());', put: '            self.returning = false && self.made.contains_key(t.id.as_str());' }],
    cargo: ['tangle_alone_has_its_sounds', 'the_first_two_tools_policies', 'a_sound_and_a_font_have_a_type', 'a_tool_is_on_from_its_opening'] },
  // ---- Tangle's own page (tangle.spec.ts) ----
  { id: 'TW-no-word', check: 'G3', says: 'Tangle never told that its tab goes off, or is on again', file: 'bridge/tool.js', find: "define('__owToolTab', (on) => { tab = on; tellTab(); });", put: "define('__owToolTab', () => {});", spec: 'tangle.spec', grep: 'G3:' },
  { id: 'TW-close', check: 'G7', says: 'Tangle never told that the app closes', file: 'src-tauri/src/shell.rs', find: '    crate::tools::leaving(app, gen);\n', put: '', spec: 'tangle.spec', grep: 'G7:' },
  { id: 'MT-no-look', check: 'M7', says: 'a tool never told to look again, at its tab\'s press or at any other moment', file: TOOLS, find: '        let _ = v.eval("window.__owToolLook && window.__owToolLook()");', put: '        let _ = v;', spec: 'tools', grep: 'M7: a Pin moved' },
  { id: 'MT-rust', check: 'M4, M5: the shell\'s own tests', says: 'a name out of the folder joined whatever it is, no bound on the pixels, a link followed wherever it leads, a Map known by its folder and not its own word, a linked spatial/ let into the world\'s other folders, any request of the mapper\'s let through', ...PLAIN,
    also: [{ file: MAP_PICTURE, find: 'u64::from(w) * u64::from(h) <= MOST_PIXELS', put: 'u64::from(w) * u64::from(h) < u64::MAX' }, { file: MAP_PICTURE, find: 'said.unwrap_or(folder) == "map"', put: 'said.map_or(folder, |_| folder) == "map"' },
      { file: FOLDER_WORLD, find: '        if !plainly_inside(root, &to) {', put: '        if false {' }, { file: FOLDER_WORLD, find: ' && !in_another_part(folder, &p, own)', put: '' }, { file: TOOLS, find: '"https" if picture && self.shows_pictures()', put: '"https" if self.shows_pictures()' }],
    cargo: ['a_name_that_is_a_road_elsewhere', 'a_picture_of_another_kind_or_too_large', 'a_map_is_found_as_the_sdk', 'a_linked_spatial_follows', 'a_link_that_leaves_media', 'a_tool_asks_for_its_own_files'] },
  { id: 'MT-rust-far', check: 'a link to another computer: the shell\'s own tests', says: 'followed all the same', file: LINKS, find: 'Some(mut next) if !next.root.is_another(&home.root) => {', put: 'Some(mut next) => {',
    also: [{ file: LINKS, find: '.filter(|to| !to.root.is_another(&home.root))', put: '' }],
    cargo: ['a_link_to_another_computer_is_refused_and_never', 'a_picture_on_another_computer_is_refused', 'a_link_to_another_computer_is_refused_by_every_command'] },
  { id: 'LK-resolve', check: 'links in a world\'s folder: the shell\'s own tests', says: 'where a token leads asked of Windows outright', file: 'src-tauri/src/grants.rs', find: 'match links::road(&self.grant, &p) {', put: 'match fs::canonicalize(disk(&p)).map_err(Stopped::Unread) {',
    cargo: ['a_link_to_another_computer_is_refused_by_every_command', 'a_road_that_two_readers_read'] },
  { id: 'LK-entry', check: 'links in a world\'s folder: the shell\'s own tests', says: 'where an entry of a folder leads asked of Windows outright', file: FSOPS, find: '        links::road(self.at.root(), p).ok()\n', put: '        fs::canonicalize(disk(p)).ok()\n',
    cargo: ['a_link_to_another_computer_is_refused_by_every_command'] },
  { id: 'LK-remove', check: 'links in a world\'s folder: the shell\'s own tests', says: 'a remove that looks its place up with every link followed', file: FSOPS, find: 'let on_disk = asked.leads(&child).unwrap_or_else(|| child.clone());', put: 'let on_disk = fs::canonicalize(&child).unwrap_or_else(|_| child.clone());',
    cargo: ['a_link_to_another_computer_is_refused_by_every_command'] },
  { id: 'LK-whole', check: 'links in a world\'s folder: the shell\'s own tests', says: 'a path opened with its links followed', file: LINKS, find: 'CASE_INSENSITIVE | DONT_REPARSE', put: 'CASE_INSENSITIVE | (DONT_REPARSE & 0)',
    cargo: ['a_link_to_another_computer_is_refused_by_every_command', 'a_road_that_two_readers_read', 'a_road_with_no_link_is_opened_whole'] },
  { id: 'LK-original', check: 'links in a world\'s folder: the shell\'s own tests', says: 'the path that was asked for put back in the place of the road that was walked', file: LINKS, find: '(None, Halt::Unable) => return place(&at).map_err', put: '(None, Halt::Unable) => return place(p).map_err',
    cargo: ['a_road_that_two_readers_read'] },
  { id: 'LK-to-be', check: 'links in a world\'s folder: the shell\'s own tests', says: 'what is not there yet looked up by the path that was asked for', file: 'src-tauri/src/grants.rs', find: 'links::to_be(&road).map_err', put: 'fs::canonicalize(&p).or_else(|_| links::to_be(&road)).map_err',
    cargo: ['a_road_that_two_readers_read'] },
  { id: 'LK-unread', check: 'links in a world\'s folder: the shell\'s own tests', says: 'a link nobody may look at taken for none', file: LINKS, find: '{ Err(Stopped::Unread(e)) } else { Ok(None) };', put: '{ Ok(None) } else { Ok(None) };',
    cargo: ['a_link_to_another_computer_is_refused_by_every_command'] },
  { id: 'LK-home', check: 'links in a world\'s folder: the shell\'s own tests', says: 'the granted folder itself never looked at', file: LINKS, find: 'for n in 1..=way.names.len() {', put: 'for n in (home.names.len() + 1)..=way.names.len() {',
    cargo: ['a_granted_place_that_became'] },
  { id: 'LK-sweep', check: 'links in a world\'s folder: the shell\'s own tests', says: 'a staging file of an earlier run removed by its stored path', file: 'src-tauri/src/grants.rs', find: 'Some(t) => match links::road(&t, &t) {', put: 'Some(t) => match Ok::<_, Stopped>(t.clone()) {',
    cargo: ['a_granted_place_that_became'] },
  { id: 'LK-show', check: 'links in a world\'s folder: the shell\'s own tests', says: 'Show the file asks where any path in a world leads', file: 'src-tauri/src/panel.rs', find: 'crate::links::road(&folder, &folder.join(names.iter().collect::<PathBuf>())).ok()?', put: 'std::fs::canonicalize(folder.join(names.iter().collect::<PathBuf>())).ok()?',
    cargo: ['a_link_to_another_computer_is_refused_by_every_command'] },
  { id: 'LK-rooted', check: 'links in a world\'s folder: the shell\'s own tests', says: 'a link from its drive\'s root taken for one in the system\'s own words', file: LINKS, find: '=> Says::FromRoot(words),', put: '=> Says::Unknown,',
    cargo: ['a_link_that_stays_in_the_world', 'a_links_words_are_read'] },
  { id: 'LK-raw', check: 'links in a world\'s folder: the shell\'s own tests', says: 'a link in the system\'s own words taken for one from its drive\'s root', file: LINKS, find: '(false, None) => Says::Unknown,', put: '(false, None) => Says::FromRoot(words),',
    cargo: ['a_links_words_are_read'] },
  { id: 'LK-none-followed', check: 'links in a world\'s folder: the shell\'s own tests', says: 'every link refused, wherever it leads', file: LINKS, find: '(Some(next), _) => at = next.path(),', put: '(Some(_), _) => return Err(Stopped::Elsewhere),',
    cargo: ['a_link_that_stays_in_the_world', 'a_road_with_no_link_is_opened_whole'] },
  { id: 'LK-chain', check: 'links in a world\'s folder: the shell\'s own tests', says: 'a road given up after forty links', file: LINKS, find: 'const MOST_LINKS: usize = 63;', put: 'const MOST_LINKS: usize = 40;',
    cargo: ['a_chain_of_links_is_followed'] },
  { id: 'LK-above', check: 'links in a world\'s folder: the shell\'s own tests', says: 'a folder over the world that refuses the look ends the road', file: LINKS, find: 'Err(_) if above_home => None,', put: 'Err(_) if above_home && false => None,',
    cargo: ['a_folder_over_the_world'] },
  { id: 'LK-mapped', check: 'links in a world\'s folder: the shell\'s own tests', says: 'a share\'s letter taken for a drive of this computer', file: LINKS, find: '(Root::Letter(l), _) => is_mapped(*l),', put: '(Root::Letter(l), _) => is_mapped(*l) && false,',
    cargo: ['a_letter_is_read'] },
  { id: 'LK-letter', check: 'links in a world\'s folder: the shell\'s own tests', says: 'a letter that stands for a folder not read', file: LINKS, find: 'if let Some(folder) = stands_for(&way.root) {', put: 'if let Some(folder) = stands_for(&way.root).filter(|_| false) {',
    cargo: ['a_letter_is_read'] },
  { id: 'LK-stream', check: 'links in a world\'s folder: the shell\'s own tests', says: 'a stream\'s name on a link looked at, and taken for no link', file: LINKS, find: 'if way.names[n - 1].contains(&u16::from(b\':\')) {', put: 'if way.names[n - 1].contains(&u16::from(b\':\')) && false {',
    cargo: ['a_road_that_two_readers_read'] },
  { id: 'LK-show-home', check: 'links in a world\'s folder: the shell\'s own tests', says: 'Show the file asks Windows where the world\'s folder lies', file: 'src-tauri/src/panel.rs', find: 'let folder = crate::links::chosen(spelled_in).ok()?;', put: 'let folder = std::fs::canonicalize(spelled_in).ok()?;',
    cargo: ['a_granted_place_that_became'] },
  { id: 'LK-look-home', check: 'links in a world\'s folder: the shell\'s own tests', says: 'the look for the open world asks Windows where a held folder lies', file: 'src-tauri/src/panel.rs', find: 'match (crate::links::chosen(Path::new(a)), crate::links::chosen(Path::new(b))) {', put: 'match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {',
    cargo: ['a_granted_place_that_became'] },
  { id: 'LK-chosen-letter', check: 'links in a world\'s folder: the shell\'s own tests', says: 'a folder chosen by a share\'s letter not read', file: LINKS, find: 'if matches!(way.root, Root::Letter(l) if is_mapped(l)) {', put: 'if matches!(way.root, Root::Letter(l) if is_mapped(l) && false) {',
    cargo: ['a_letter_is_read'] },
  { id: 'MT-rust-walk', check: 'a listing: the shell\'s own tests', says: 'the road to each marked file walked from the drive\'s root', ...NOT_WALKED,
    cargo: ['an_entry_that_is_no_link_is_not_looked_at'] },
  { id: 'MT-rust-unlisted', check: 'a folder that cannot be listed: the shell\'s own tests', says: 'its name left out of the stamp, and no second try', file: FOLDER_WORLD, find: '        ("unlisted", folder).hash(&mut h);\n', put: '        let _ = folder;\n',
    also: [{ file: FOLDER_WORLD, find: '    wait();\n    list_once(w)\n', put: '    Some(once)\n' }],
    cargo: ['a_folder_deleted_after_it_could_not_be_listed', 'a_folder_refused_for_a_moment'] },
  { id: 'MT-rust-for-ever', check: 'a folder that cannot be listed: the shell\'s own tests', says: 'a listing that broke off asked on and on', file: FOLDER_WORLD, find: '            Err(_) => return (out, true),\n', put: '            Err(_) => {}\n',
    cargo: ['a_listing_that_breaks_off_ends_there'] },
  { id: 'MT-rust-unnamed', check: 'a folder that cannot be listed: the shell\'s own tests', says: 'passed over with no word', file: FOLDER_WORLD, find: '                    if Not::from(e) == Not::Reached {', put: '                    if false && Not::from(e) == Not::Reached {',
    cargo: ['a_folder_that_cannot_be_listed_is_named'] },
  { id: 'MT-unlisted', check: 'a folder that cannot be listed', says: 'an answer with a folder missing taken as the last word', file: 'bridge/tool.js', find: '!a.unlisted?.length && ', put: '', spec: 'tools', grep: 'cannot be listed' },
  { id: 'MT-unlisted-unnamed', check: 'a folder that cannot be listed', says: 'the folder not named in the answer', file: FOLDER_WORLD, find: '    if !listing.unlisted.is_empty() {', put: '    if false {', spec: 'tools', grep: 'cannot be listed' },
  { id: 'MT-marks-shown', check: 'a listing', says: 'a cloud drive\'s marks shown to the app: the time is in the row', ...MARKS_SHOWN, holds: true, env: { OW_SUITE_CLOUD: '1' }, spec: 'tools', grep: 'cloud drive' },
  { id: 'MT-marks-walked', check: 'a listing', says: 'a cloud drive\'s marks shown to the app, and the road to each marked file walked: the time is in the row', ...MARKS_SHOWN, also: [NOT_WALKED], holds: true, env: { OW_SUITE_CLOUD: '1' }, spec: 'tools', grep: 'cloud drive' },
  { id: 'MT-rust-read', check: 'a stranger\'s files: the shell\'s own tests', says: 'a file built whole before a field of it is read, one empty or held for a moment not read again, a PNG\'s own word on its side passed over', file: FOLDER_WORLD,
    find: '    let mut json = serde_json::Deserializer::from_str(text);\n', put: '    let _: Value = serde_json::from_str(text).ok()?;\n    let mut json = serde_json::Deserializer::from_str(text);\n',
    also: [{ file: FOLDER_WORLD, find: '            wait();\n            read_up_to(p, most)\n', put: '            read_up_to(p, most)\n' }, { file: MAP_PICTURE, find: 'let on_its_side = b.get(i + 8..end)', put: 'let on_its_side = b.get(i..i)' }],
    cargo: ['a_file_is_never_built', 'a_world_json_is_never_built', 'a_world_json_is_handed_on_without', 'a_map_is_found_as_the_sdk', 'a_picture_or_its_sidecar_is_read_once_more', 'a_pictures_kind_and_size'] },
);

// ---- a battle's record out of Tangle's tab (tools.spec.ts, its parts named for a record) ----
const RECORD = 'src-tauri/src/record.rs';
const ANY_TOOL_RECORDS = { file: 'src-tauri/capabilities/tool-tangle.json', find: '    "tool-tangle"\n', put: '    "tool-*"\n' };
PLANTS.push(
  { id: 'TW-scrolls', check: 'G1', says: 'a tool scrolled to its first button by the press on its tab', file: 'bridge/tool.js', find: 'el.focus({ preventScroll: true });', put: 'el.focus();', spec: 'tangle', grep: 'G1: the folder' },
  { id: 'RD-no-door', check: 'a battle recorded', says: 'Atlas never sets its door for a record', file: '../src/main.ts', find: "  shell?.setRecord((world, record) => import('./core/record-door').then(m => m.recordIntoFolder(world, record)));\n", put: '', web: true, spec: 'tangle', grep: 'recorded into the folder' },
  { id: 'RD-any-view', check: 'G10', says: 'every tool\'s view let hand a record on', ...ANY_TOOL_RECORDS, also: [{ file: TOOLS, find: '    if !t.is_a_game() {\n        return Err(', put: '    if false && !t.is_a_game() {\n        return Err(' }], spec: 'tools', grep: 'G10: a record' },
  { id: 'RD-capability-wide', check: 'G10', says: 'Tangle\'s capability given to every tool, the command\'s own refusal still there', ...ANY_TOOL_RECORDS, holds: true, spec: 'tools', grep: 'G10: a record' },
  { id: 'RD-tab-off', check: 'G10', says: 'a record taken while the tab is off', file: TOOLS, find: '    if !core(&app).is_on(t) {', put: '    if false && !core(&app).is_on(t) {', spec: 'tools', grep: 'G10: a record' },
  { id: 'RD-too-large', check: 'G11', says: 'a record never weighed', file: RECORD, find: '    if record.len() > MOST {', put: '    if false && record.len() > MOST {', spec: 'tools', grep: 'G9 and G11' },
  { id: 'RD-too-soon', check: 'G11', says: 'a new record at any moment', file: RECORD, find: '            if self.last.is_some_and(', put: '            if false && self.last.is_some_and(', spec: 'tools', grep: 'G9 and G11' },
  { id: 'RD-other-world', check: 'G11', says: 'a record for another world taken for the one that is open', file: RECORD, find: 'if tools::value_of(app, entry) == world {', put: 'if true || tools::value_of(app, entry) == world {', spec: 'tools', grep: 'G9 and G11' },
  { id: 'RD-unseen', check: 'a record\'s answer', says: 'written, on Atlas\'s word alone', file: RECORD, find: '    if state == "written" {', put: '    if false && state == "written" {', spec: 'tools', grep: 'Atlas is long about' },
  { id: 'RD-wait', check: 'a record\'s answer', says: 'an answer waited for longer than its 30 s', file: RECORD, find: 'const ANSWER: Duration = Duration::from_secs(30);', put: 'const ANSWER: Duration = Duration::from_secs(45);', spec: 'tools', grep: 'Atlas is long about' },
  { id: 'RD-joins', check: 'a record\'s answer', says: 'the same record asked again taken for another', file: RECORD, find: 'r.world == world && r.ids == *ids)', put: 'false && r.world == world && r.ids == *ids)', spec: 'tools', grep: 'Atlas is long about' },
  { id: 'RD-beside', check: 'a record\'s pace: the shell\'s own tests', says: 'two records at a time, more than thirty in one run, and one counted that was no new one', file: RECORD, find: '        if self.running.is_some() {', put: '        if false && self.running.is_some() {',
    also: [{ file: RECORD, find: '            if self.known.len() >= IN_ONE_RUN {', put: '            if false && self.known.len() >= IN_ONE_RUN {' }, { file: RECORD, find: 'filter(|_| state == "removed")', put: 'filter(|_| state == "never")' }],
    cargo: ['one_at_a_time_and_the_same', 'thirty_in_one_run', 'one_that_was_taken_apart'] },
  { id: 'RD-others-wait', check: 'a record\'s answer: the shell\'s own tests', says: 'another record told to come back in a moment while one is on its way, and a pin in somebody\'s hand taken for a failure', file: RECORD, find: 'return Begun::Not("waiting");', put: 'return Begun::Not("too_soon");',
    also: [{ file: RECORD, find: '"busy" => Some("waiting"),', put: '"busy" => Some("failed"),' }],
    cargo: ['one_at_a_time_and_the_same', 'atlas_says_one_of_its_states'] },
  { id: 'RD-no-object', check: 'a day with no turning point: the shell\'s own tests', says: 'an Object asked of every record, and one looked for in the folder whether the record has it or not', file: RECORD, find: 'if three.object.get() == "null" {', put: 'if false {',
    also: [{ file: RECORD, find: '.filter_map(|(of, id)| Some((of, id.as_ref()?))).all(', put: '.map(|(of, id)| (of, id.as_deref().unwrap_or("none"))).all(' }, { file: RECORD, find: 'own.as_deref() == Some(id.as_str())', put: 'own.as_deref() == Some(id)' }],
    cargo: ['a_record_is_three_elements', 'written_is_what_the_folders_own'] },
);

function build(web) {
  if (web) buildWeb('test');
  const { built, exeName } = buildShell('test');
  placeExe('test', built, exeName, join(DESKTOP, 'service', 'out', 'test'));
}

/** The whole of a check's words, kept beside the suite's own results. */
function keep(p, r) {
  const dir = join(DESKTOP, 'test-results-planted');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${p.id}.log`), r.stdout + r.stderr);
  return r;
}

function check(p) {
  if (p.cargo) {
    // each of its tests reads red of its own
    const each = p.cargo.map((name) => {
      const r = spawnSync('cargo', ['test', '--locked', '--features', 'test-build', '--manifest-path', join('src-tauri', 'Cargo.toml'), name], { cwd: DESKTOP, encoding: 'utf8' });
      const ran = Number(/running (\d+) test/.exec(r.stdout)?.[1] ?? 0);
      return { name, ran, ok: r.status === 0, says: (r.stdout + r.stderr).split(/\r?\n/).filter((l) => /^test |^error|panicked|left:|right:/.test(l)).join(' ') };
    });
    return { ok: each.some((e) => e.ok || e.ran !== 1), tail: each.map((e) => `${e.name}: ${e.ran !== 1 ? `ran ${e.ran}` : e.ok ? 'green' : 'red'} ${e.says}`).join(' | ') };
  }
  if (p.page) {
    const r = spawnSync(process.execPath, [join('window', 'test', 'run.mjs'), p.page[0], '-g', p.page[1]], { cwd: DESKTOP, encoding: 'utf8' });
    return { ok: r.status === 0, tail: said(r) };
  }
  const r = spawnSync('npx', ['playwright', 'test', '-c', 'suite/playwright.window.config.ts', p.spec, '-g', JSON.stringify(p.grep)], { cwd: DESKTOP, encoding: 'utf8', shell: true, env: { ...process.env, ...(p.env ?? {}) } });
  keep(p, r);
  return { ok: r.status === 0, tail: said(r) };
}
/** What a run says of its cases, and of the first thing each expected. */
function said(r) {
  const lines = (r.stdout + r.stderr).split(/\r?\n/).filter((l) => /✓|✘|passed|failed|^\s+Error:|Expected|Received|^the |^a listing of /.test(l));
  return lines.slice(0, 12).map((l) => l.trim().slice(0, 600)).join(' | ');
}

const redOnly = process.argv.includes('--red');
const want = process.argv.slice(2).filter((a) => a !== '--red');
mkdirSync(dirname(LOG), { recursive: true });
let bad = 0;

/** Puts every edit of these plants in; answers what puts the files back. */
function plantAll(ps) {
  const was = new Map();
  const put = new Set();
  const back = () => { for (const [f, s] of was) writeFileSync(f, s); };
  try {
    for (const p of ps) for (const e of [p, ...(p.also ?? [])]) {
      // two plants of one build may share an edit
      const edit = JSON.stringify([e.file, e.find, e.put, e.append]);
      if (put.has(edit)) continue;
      put.add(edit);
      const f = join(DESKTOP, e.file);
      const s = readFileSync(f, 'utf8');
      const nl = (t) => (s.includes('\r\n') ? t.replace(/\r?\n/g, '\r\n') : t);
      if (!was.has(f)) was.set(f, s);
      if (e.find === null) { writeFileSync(f, s + nl(e.append)); continue; }
      if (!s.includes(nl(e.find))) throw new Error(`${p.id}: its line is not in ${e.file}`);
      writeFileSync(f, s.replace(nl(e.find), () => nl(e.put)));
    }
  } catch (e) { back(); throw e; }
  return back;
}

for (const ids of want.length ? want : PLANTS.filter((p) => !p.env?.OW_SUITE_VISIBLE).map((p) => p.id)) {
  const ps = ids.split('+').map((id) => {
    const p = PLANTS.find((x) => x.id === id);
    if (!p) throw new Error(`no plant is named ${id}`);
    return p;
  });
  const builds = ps.some((p) => p.build !== false && !p.cargo && !p.page);
  const red = new Map();
  const back = plantAll(ps);
  try {
    if (builds) build(ps.some((p) => p.web));
    for (const p of ps) red.set(p, check(p));
  } finally {
    back();
  }
  if (builds && !redOnly) build(ps.some((p) => p.web));
  for (const p of ps) {
    const r = red.get(p);
    const green = redOnly ? null : check(p);
    const planted = p.holds ? (r.ok ? 'green, as it must be' : 'red (the wall behind it gave way)') : r.ok ? 'green (the check missed it)' : 'red';
    const line = { at: new Date().toISOString(), plant: p.id, check: p.check, fault: p.says, planted, removed: green ? (green.ok ? 'green' : 'red') : 'not run here', ...(ps.length > 1 ? { with: ids } : {}), red: r.tail, green: green?.tail };
    if (r.ok !== Boolean(p.holds) || (green && !green.ok)) bad++;
    appendFileSync(LOG, JSON.stringify(line) + '\n');
    console.log(`${p.id}: planted ${line.planted}, removed ${line.removed}${redOnly ? `\n     ${r.tail}` : ''}`);
  }
}
process.exit(bad ? 1 : 0);
