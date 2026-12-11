// Job 2's Windows suite, its planted faults (§6: each check shown red on its planted fault, then
// green with the plant removed). `node scripts/plant-window.mjs [<id> ...]` (in desktop/): each plant
// is put into the source, the test build of the window made again (the service's build kept, or made
// again for a plant in it), its check run and expected red; then the plant is taken out, the build
// made again, the check run and expected green. Each outcome is a line of
// desktop/measurements/window-planted-windows.jsonl. Every run is hidden (the suite's own switches).
import { readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { DESKTOP, buildShell, placeExe } from './build.mjs';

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

function build() {
  const { built, exeName } = buildShell('test');
  placeExe('test', built, exeName, join(DESKTOP, 'service', 'out', 'test'));
}

function check(p) {
  const r = spawnSync('npx', ['playwright', 'test', '-c', 'suite/playwright.window.config.ts', p.spec, '-g', JSON.stringify(p.grep)], { cwd: DESKTOP, encoding: 'utf8', shell: true, env: { ...process.env, ...(p.env ?? {}) } });
  const lines = (r.stdout + r.stderr).split(/\r?\n/).filter((l) => /✓|✘|passed|failed/.test(l));
  return { ok: r.status === 0, tail: lines.slice(0, 8).join(' | ') };
}

const want = process.argv.slice(2);
mkdirSync(dirname(LOG), { recursive: true });
let bad = 0;
for (const p of PLANTS.filter((x) => !want.length || want.includes(x.id))) {
  const f = join(DESKTOP, p.file);
  const orig = readFileSync(f, 'utf8');
  const crlf = orig.includes('\r\n');
  const nl = (s) => (crlf ? s.replace(/\r?\n/g, '\r\n') : s);
  let planted;
  if (p.find === null) planted = orig + nl(p.append);
  else {
    if (!orig.includes(nl(p.find))) throw new Error(`${p.id}: its line is not in ${p.file}`);
    planted = orig.replace(nl(p.find), nl(p.put));
  }
  let red;
  try {
    writeFileSync(f, planted);
    if (p.build !== false) build();
    red = check(p);
  } finally {
    writeFileSync(f, orig);
  }
  if (p.build !== false) build();
  const green = check(p);
  const line = { at: new Date().toISOString(), plant: p.id, check: p.check, fault: p.says, planted: red.ok ? 'green (the check missed it)' : 'red', removed: green.ok ? 'green' : 'red', red: red.tail, green: green.tail };
  if (red.ok || !green.ok) bad++;
  appendFileSync(LOG, JSON.stringify(line) + '\n');
  console.log(`${p.id}: planted ${line.planted}, removed ${line.removed}`);
}
process.exit(bad ? 1 : 0);
