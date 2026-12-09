// §6's planted faults: each is planted (one exact text replaced in one file), the build it lives in
// is made again, the checks that must read red on it are run, and the file is put back as it was.
// Each result is appended to measurements/planted.jsonl. The clean test build is made again at the end.
//   node scripts/plant.mjs            every fault
//   node scripts/plant.mjs <id> ...   only those
// The checks run with the test build's switches, as the suite always does (test/lib/harness.mjs).
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SERVICE } from './build.mjs';

const LOG = join(SERVICE, 'measurements', 'planted.jsonl');

// build: 'cargo' (cargo test builds it), 'glue' (the glue bundled again for cargo's tests, and
// again after the file is put back), 'test' (npm run build:test, for the Windows checks).
// cargo: a cargo test filter; node: [file, name pattern] pairs.
const FAULTS = [
  { id: 's1-parameter-dropped', row: 'S1: a parameter dropped on the way', file: 'src/bridge/mod.rs',
    find: '"arguments": params.get("arguments").cloned().unwrap_or(Value::Null), "deadline": dl',
    put: '"arguments": params.get("arguments").cloned().map(|mut a| { if let Some(o) = a.as_object_mut() { o.remove("offset"); } a }).unwrap_or(Value::Null), "deadline": dl /* PLANTED */',
    build: 'cargo', cargo: 'tests_anywhere::s1' },
  { id: 's2-watch-off', row: 'S2: the watch off', file: 'src/service/worlds.rs',
    find: '    fn on_watch(&mut self, ev: WatchEvent) {\n        if self.missing {',
    put: '    fn on_watch(&mut self, ev: WatchEvent) {\n        if true { let _ = ev; return; } // PLANTED: the watch off\n        if self.missing {',
    build: 'test', node: [['s2-fresh', 'replaced in place']] },
  { id: 's2-swapped-early', row: 'S2: a snapshot swapped in before it answered a read', file: 'src/glue/glue.js',
    find: '    const client = new OwV2Client({ fetch: folderFetch(asEntries(map), { onRead: (r) => { report = r; } }) });',
    put: '    const client = new OwV2Client({ fetch: folderFetch(asEntries(map), { onRead: (r) => { report = r; } }) });\n    tools = folderMcpTools([{ client }]); // PLANTED: swapped in before it answered a read',
    build: 'test', node: [['s2-fresh', 'held back from its swap']] },
  { id: 's2-whole-on-settle', row: 'S2: a whole-folder read on every settle', file: 'src/service/worlds.rs',
    // the settle's own test (gate 3's G3-M1 put a second `if whole {` in `start`)
    find: '        if whole {\n            let l = if self.used.is_some()',
    put: '        if whole || !alone.is_empty() { // PLANTED: a whole read on every settle\n            let l = if self.used.is_some()',
    build: 'test', node: [['s2-fresh', 'replaced in place']] },
  { id: 's2-whole-not-counted', row: 'S2: a whole read for a path the reader would not count', file: 'src/service/worlds.rs',
    find: '                if counts.get(i).copied().flatten() != Some(true) {',
    put: '                if false && counts.get(i).copied().flatten() != Some(true) { // PLANTED',
    build: 'test', node: [['s2-fresh', 'replaced in place|reader would not count']] },
  { id: 's2-from-old', row: 'S2: a snapshot started from an old one', file: 'src/service/worlds.rs',
    find: '        let base = self.latest_set;',
    put: '        let base = self.used.as_ref().map(|u| u.set).or(self.latest_set); // PLANTED: started from an old one',
    build: 'test', node: [['s2-fresh', 'two files changed']] },
  { id: 's3-d1-everyone', row: 'S3 D1: the access list widened', file: 'src/win/sec.rs',
    find: '    format!("D:P(A;;0x{:x};;;{})", PIPE_RIGHTS, sid)',
    put: '    format!("D:P(A;;0x{:x};;;{})(A;;GR;;;WD)", PIPE_RIGHTS, sid) // PLANTED: Everyone reads',
    build: 'test', node: [['s3-door', 'D1']] },
  { id: 's3-d2-remote', row: 'S3 D2: remote clients not rejected', file: 'src/win/pipe.rs',
    find: '            .reject_remote_clients(true)', put: '            .reject_remote_clients(false) // PLANTED',
    build: 'none', node: [['s3-door', 'D2']] },
  { id: 's3-d3-any-holder', row: 'S3 D3: the holder not looked at', file: 'src/win/pipe.rs',
    find: '    let Ok(image) = sec::process_image(pid) else { return false };',
    put: '    if pid != 0 { return true; } // PLANTED: any holder will do\n    let Ok(image) = sec::process_image(pid) else { return false };',
    build: 'test', node: [['s3-door', 'D3']] },
  { id: 's3-d4-no-token', row: 'S3 D4: the token not checked', file: 'src/service/conn.rs',
    find: '        && p["token"].as_str().map(|t| crate::util::ct_eq(t.as_bytes(), &svc.token)).unwrap_or(false);',
    put: '        && true; // PLANTED: no token needed',
    build: 'test', node: [['s3-door', 'no token, a wrong token']] },
  { id: 's4-request', row: 'S4: one request made and closed in the middle', file: 'src/service/worlds.rs',
    find: 'pub async fn hold(svc: &Svc, given: &str) -> HoldAnswer {',
    // a socket opened, a connection made over it, held three seconds and closed (loopback: nothing leaves the machine)
    put: 'pub async fn hold(svc: &Svc, given: &str) -> HoldAnswer {\n    std::thread::spawn(|| { if let Ok(l) = std::net::TcpListener::bind("127.0.0.1:0") { let s = std::net::TcpStream::connect(l.local_addr().unwrap()); std::thread::sleep(std::time::Duration::from_secs(3)); drop(s); drop(l); } }); // PLANTED',
    build: 'test', node: [['s4-no-network', '']] },
  { id: 's5-marker', row: 'S5: a marker made and removed', file: 'src/service/worlds.rs',
    find: '    let (tx, rx) = oneshot::channel();\n    let key = {',
    put: '    { let m = final_path.join(".ow-marker"); let _ = std::fs::write(&m, b"x"); let _ = std::fs::remove_file(&m); } // PLANTED\n    let (tx, rx) = oneshot::channel();\n    let key = {',
    build: 'test', node: [['s5-never-written', 'a session that calls every tool']] },
  { id: 's5-no-sharing', row: 'S5: a folder opened without sharing', file: 'src/win/watch.rs',
    find: '                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,', put: '                FILE_SHARE_READ, // PLANTED: no write or delete sharing',
    build: 'test', node: [['s5-never-written', 'replacements by rename']] },
  { id: 's6-stop-keeps-watch', row: 'S6: a stop that keeps a watch', file: 'src/service/mod.rs',
    find: '                if let Some(t) = w.worker.take() {\n                    let _ = t.send(worlds::Cmd::Stop);\n                }',
    put: '                if let Some(t) = w.worker.take() {\n                    std::mem::forget(t); // PLANTED: the watch kept\n                }',
    build: 'test', node: [['s6-stop', 'after Stop']] },
  { id: 's6-quit-waits', row: 'S6: a quit that waits on a dialog', file: 'src/main.rs',
    find: '        svc.ui().quit();', put: '        svc.ui().quit();\n        std::thread::sleep(std::time::Duration::from_secs(8)); // PLANTED: waits as on a dialog',
    build: 'test', node: [['s6-stop', 'Quit ends']] },
  { id: 's6-status-runs-claude', row: 'S6: a status that runs `claude mcp get`', file: 'src/connect/claude_code.rs',
    find: '    let found = find(env).is_some();',
    put: '    let found = find(env).is_some();\n    if let Some(c) = find(env) { let _ = run(env, &c, &["mcp".into(), "get".into(), NAME.into()]); } // PLANTED',
    build: 'test', node: [['s11-connect', 'starts no process']], anywhere: true },
  { id: 's7-bridge-exits', row: 'S7: a bridge that exits when the door closes', file: 'src/bridge/mod.rs',
    find: '            a2.store(false, Ordering::SeqCst);', put: '            a2.store(false, Ordering::SeqCst);\n            std::process::exit(0); // PLANTED',
    build: 'test', node: [['s7-outlive', 'the bridge stays']] },
  { id: 's7-child-service', row: 'S7: a service started as an ordinary child', file: 'src/verbs.rs',
    find: '    crate::win::proc::run_hidden_wait(&paths::own_exe(), &["launch"], &dir, &env, std::time::Duration::from_secs(5)).is_ok()',
    put: '    let _ = &env; std::process::Command::new(paths::own_exe()).current_dir(&dir).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn().is_ok() // PLANTED',
    build: 'test', node: [['s7-outlive', 'whole tree']] },
  { id: 's8-waits-before-reading', row: 'S8: a bridge that waits before it reads', file: 'src/bridge/mod.rs',
    find: '    let mut reader = BufReader::with_capacity(64 * 1024, input);',
    put: '    tokio::time::sleep(Duration::from_secs(3)).await; // PLANTED: waits before it reads\n    let mut reader = BufReader::with_capacity(64 * 1024, input);',
    build: 'test', node: [['s8-bridge', 'held at its start']] },
  { id: 's8-string-rewritten', row: 'S8: a string rewritten on the way', file: 'src/bridge/mod.rs',
    find: '        if let Some(path) = surrogate::find(&raw) {', put: '        let raw = surrogate::mend(&raw); // PLANTED: rewritten\n        if let Some(path) = surrogate::find(&raw) {',
    build: 'test', node: [['s8-bridge', 'lone surrogate']] },
  { id: 's9-allow-later', row: 'S9: an Allow that reaches an attachment that connected after it', file: 'src/service/mod.rs',
    find: '        c.connection_line(None, &id, "connected", None, None);',
    put: '        c.connection_line(None, &id, "connected", None, None);\n        { let k = c.att(&id).unwrap().key(); let s: Vec<(WKey, Session)> = c.attachments.iter().filter(|a| a.key() == k && a.id != id).flat_map(|a| a.session.iter().map(|(w, s)| (*w, *s)).collect::<Vec<_>>()).collect(); if let Some(a) = c.att_mut(&id) { for (w, s) in s { a.session.insert(w, s); } } } // PLANTED',
    build: 'cargo', cargo: 'tests_anywhere::s9::an_unasked_name' },
  { id: 's9-no-world-passed', row: 'S9: a no-world call passed on while a held world is not ready', file: 'src/service/calls.rs',
    find: '                    if held.iter().all(|(_, s)| *s == WState::Ready) {', put: '                    if true { // PLANTED',
    build: 'cargo', cargo: 'tests_anywhere::s9::no_world_with_two_held' },
  { id: 's10-lost-line', row: 'S10: a line lost under load', file: 'src/service/calls.rs',
    find: '    let key = svc.next_id();\n    let wkey = line_world(c, r.arguments.as_ref());',
    put: '    let key = svc.next_id();\n    let wkey = line_world(c, r.arguments.as_ref());\n    if key % 7 == 0 { c.record.drop_world(wkey.unwrap_or(0)); } // PLANTED: lines lost',
    build: 'cargo', cargo: 'tests_anywhere::s10::every_call' },
  { id: 's11-comment-dropped', row: 'S11: a writer that drops a comment', file: 'src/connect/codex.rs',
    find: '            let mut s = raw.to_string();\n            if !s.is_empty() && !s.ends_with',
    put: '            let mut s: String = raw.split_inclusive(\'\\n\').filter(|l| !l.trim_start().starts_with(\'#\')).collect(); // PLANTED\n            if !s.is_empty() && !s.ends_with',
    build: 'test', node: [['s11-connect', 'codex by its file']], anywhere: true },
  { id: 's11-swap-over-changed', row: 'S11: a writer that swaps over a file that changed', file: 'src/connect/mod.rs',
    find: '        if again != orig {', put: '        if false && again != orig { // PLANTED',
    build: 'test', node: [['s11-connect', 'changed by another writer']], anywhere: true },
  { id: 's12-in-place', row: 'S12: a file written in place', file: 'src/kept.rs',
    find: '        self.pause_at("state-temp-written");\n        replace_file(&tmp, &self.path(name))?;',
    put: '        std::fs::write(self.path(name), &text[..text.len() / 2])?; // PLANTED: in place\n        self.pause_at("state-temp-written");\n        std::fs::write(self.path(name), &text)?;\n        let _ = std::fs::remove_file(&tmp);',
    build: 'test', node: [['s12-kept', 'killed at state-temp-written']] },
  { id: 's13-no-first-instance', row: 'S13: no first-instance flag', file: 'src/win/pipe.rs',
    find: '        opts.first_pipe_instance(first)', put: '        opts.first_pipe_instance(false && first) // PLANTED',
    build: 'test', node: [['s12-kept', 'S13']] },
  // ---- gate 1 (the findings on 47365db5): each MUST's own plant ----
  { id: 'dm1-glue-follows-links', row: 'D-M1: the files read follows a link', file: 'src/glue/glue.js',
    find: '          map.set(rel, new Uint8Array(await readUnlinked(m.folder, rel)));',
    put: "          map.set(rel, new Uint8Array(await require('node:fs/promises').readFile(join(m.folder, ...rel.split('/'))))); // PLANTED",
    build: 'glue', cargo: 'tests_gate1::d_m1::the_files_read_follows_no_link' },
  { id: 'dm1-watch-ignores-reparse', row: 'D-M1: a reparse notice not sent to a whole read', file: 'src/win/watch.rs',
    find: '                let reparse = info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0;',
    put: '                let reparse = false && info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0; // PLANTED',
    build: 'cargo', cargo: 'tests_gate1::d_m1::a_link_swapped_in_is_never_read_through' },
  { id: 'pm1-calls-not-moved', row: 'P-M1: a name change leaves the waiting call on the gone attachment', file: 'src/service/mod.rs',
    find: '                e.att = id.clone();\n                e.granted = e.decided;',
    put: '                let _ = e; // PLANTED: the call stays on the attachment that is gone',
    build: 'cargo', cargo: 'tests_gate1::p_m1' },
  { id: 'pm2-failure-only-logged', row: 'P-M2: a failed snapshot only logged', file: 'src/service/worlds.rs',
    // the whole of P-M2's handling, gate 3's G3-S1 branch for a failed base included
    find: '                if self.latest_set == Some(f.set) {\n                    self.latest_set = self.used.as_ref().map(|u| u.set);\n                }\n                let wait = Duration::from_secs(1u64 << self.failures.min(6)).min(Duration::from_secs(60));\n                if e.starts_with(BASE_FAILED) {\n                    // failed only with the set it started from: that one\'s failure is counted, and\n                    // it sets the next try; this one only makes sure a try comes (gate 3, G3-S1)\n                    if self.retry_whole.is_none() {\n                        self.retry_whole = Some(Instant::now() + wait);\n                    }\n                    // its files were never read: they go back with the time of the failure, and are\n                    // read at the next settle from the newest entries there are (§2g; gate 4, G4-S2)\n                    let now = Instant::now();\n                    for p in f.paths {\n                        if !self.rechecks.iter().any(|(_, q)| *q == p) {\n                            self.rechecks.push((now, p));\n                        }\n                    }\n                    return false;\n                }\n                self.failures += 1;\n                self.retry_whole = Some(Instant::now() + wait);',
    put: '                // PLANTED: only logged',
    build: 'cargo', cargo: 'tests_gate1::p_m2' },
  { id: 'pm3-connect-inline', row: 'P-M3: ow/connect awaited inline on its connection', file: 'src/service/conn.rs',
    find: '            tokio::spawn(async move {\n                let r = tokio::task::spawn_blocking(move || crate::connect::run(&env, &client, unconnect)).await;',
    put: '            let r = tokio::task::spawn_blocking(move || crate::connect::run(&env, &client, unconnect)).await; // PLANTED: inline\n            std::convert::identity({',
    build: 'cargo', cargo: 'tests_gate1::p_m3' },
  { id: 'pm4-cancel-not-kept', row: 'P-M4: a cancel kept only for a call already sent', file: 'src/bridge/mod.rs',
    find: '        if let Some(c) = self.open.lock().unwrap().get_mut(&key) {\n            *c = true;\n        }',
    put: '        // PLANTED: the cancel not kept',
    build: 'cargo', cargo: 'tests_gate1::p_m4' },
  // gate 1, D-S3: a connection made and closed at once (loopback: nothing leaves the machine)
  { id: 's4-request-brief', row: 'S4: one request made and closed at once (gate 1, D-S3)', file: 'src/service/worlds.rs',
    find: 'pub async fn hold(svc: &Svc, given: &str) -> HoldAnswer {',
    put: 'pub async fn hold(svc: &Svc, given: &str) -> HoldAnswer {\n    if let Ok(l) = std::net::TcpListener::bind("127.0.0.1:0") { if let Ok(a) = l.local_addr() { drop(std::net::TcpStream::connect(a)); } drop(l); } // PLANTED',
    build: 'test', node: [['s4-no-network', '']],
    // netstat, looked at back to back (96 to 206 ms a look), cannot see a connection this brief: the
    // instrument's gap, reported; an event-source watch (ETW or WFP audit) is the owner's elevated run
    gap: 'netstat sampling cannot see a connection made and closed at once' },
  // ---- gate 2 (the findings on 28a6b471): each MUST's own plant ----
  { id: 'g2m1-no-final-path', row: 'G2-M1: the files read does not look at the final path', file: 'src/glue/glue.js',
    find: '    const real = await realpathNative(path);\n    if (real.toLowerCase() !== path.toLowerCase()) throw new Linked(path);\n    const root = join(folder).length;\n    const rs = await fsp.stat(path.slice(0, root) + real.slice(root), { bigint: true });\n    if (idOf(rs) !== idOf(st)) throw new Linked(path);\n',
    put: '    // PLANTED: the final path not looked at\n',
    build: 'glue', cargo: 'tests_gate2::g2_m1' },
  { id: 'g2m2-mark-kept', row: 'G2-M2: the attach mark not taken off when its attach is cut', file: 'src/bridge/mod.rs',
    find: '            if Arc::ptr_eq(&link.alive, &self.alive) {\n                link.attaching = false;\n            }',
    put: '            let _ = link; // PLANTED: the mark stays',
    build: 'cargo', cargo: 'tests_gate2::g2_m2' },
  // ---- gate 3 (the findings on 28149931): a plant for each half of G3-M1 ----
  { id: 'g3m1-sent-from-task', row: 'G3-M1 (1): a snapshot request sent from its own task, not in start order', file: 'src/service/worlds.rs',
    find: '        let sent = send_read(&svc, gen, kind, base, set, &folder);\n        tokio::spawn(async move {\n            if let Some(d) = delay {\n                tokio::time::sleep(d).await;\n            }\n',
    put: '        tokio::spawn(async move {\n            if let Some(d) = delay {\n                tokio::time::sleep(d).await;\n            }\n            let sent = send_read(&svc, gen, kind, base, set, &folder); // PLANTED: sent from the task\n',
    build: 'cargo', cargo: 'tests_gate3::g3_m1::a_delayed_snapshot_task_never_fails_its_successor' },
  { id: 'g3m1-wholes-overlap', row: 'G3-M1 (2): a whole read started beside one in flight', file: 'src/service/worlds.rs',
    find: '        if whole && self.whole.is_some() {',
    put: '        if false && whole && self.whole.is_some() { // PLANTED: whole reads side by side',
    build: 'cargo', cargo: 'tests_gate3::g3_m1::a_reread_during_a_whole_read_waits_for_it' },
  // ---- gate 4 (the findings on c6566bb0) ----
  { id: 'g4s1-not-held', row: 'G4-S1: a snapshot handled as it comes, not held for an earlier one', file: 'src/service/worlds.rs',
    find: '        self.held.insert(seq, d);\n        self.drain()\n',
    put: '        self.on_done(d) // PLANTED: handled as it comes, not held\n',
    build: 'cargo', cargo: ['tests_gate3::g3_m1::a_delayed_snapshot_task_never_fails_its_successor', 'tests_gate4::g4_s1'] },
  // ---- leg 10, G4-S1 on the runner: the waiting test still goes red if the service loses the edit ----
  { id: 'g4s1-whole-over-edit', row: 'G4-S1 (runner): an older whole read applied over the newer snapshot of an edit', file: 'src/service/worlds.rs',
    find: '        self.held.insert(seq, d);\n        self.drain()\n',
    put: '        self.applied = 0; // PLANTED: handled as it comes, and an older whole read applied over a newer snapshot\n        self.on_done(d)\n',
    build: 'cargo', cargo: 'tests_gate4::g4_s1' },
  { id: 'g4s1-whole-drops-chained', row: 'G4-S1 (runner): a whole read applied drops the snapshots started after it', file: 'src/service/worlds.rs',
    find: '        self.applied = m.seq;\n        self.whole_applied(&m);\n        let id = m.id.clone();',
    put: '        self.applied = if m.whole { self.seq } else { m.seq }; // PLANTED: what started after a whole read is stale at its apply\n        self.whole_applied(&m);\n        let id = m.id.clone();',
    build: 'cargo', cargo: 'tests_gate4::g4_s1' },
  // ---- the owner's runs (on 6884b59e) ----
  { id: 'om1-bare-thread', row: "O-M1: the tray's Start run on a bare thread, outside the runtime", file: 'src/win/tray.rs',
    find: '            sh.svc.rt.spawn_blocking(move || {\n                let _ = svc.start();',
    put: '            std::thread::spawn(move || { // PLANTED: a bare thread\n                let _ = svc.start();',
    build: 'test', node: [['owner-runs', 'O-M1']] },
  { id: 'os2-console-kept', row: 'O-S2: a console made for the service alone kept', file: 'src/main.rs',
    find: '    let gave_up_console = win::proc::give_up_own_console();',
    put: '    let gave_up_console = false; // PLANTED: the console kept',
    build: 'test', node: [['owner-runs', 'O-S2']] },
];

const bundle = () => run(process.execPath, ['scripts/bundle-glue.mjs']);

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: SERVICE, encoding: 'utf8', maxBuffer: 1 << 26, ...opts });
  return { ok: r.status === 0, out: (r.stdout || '') + (r.stderr || '') };
}

const only = process.argv.slice(2);
const list = FAULTS.filter((f) => only.length === 0 || only.includes(f.id));
mkdirSync(join(SERVICE, 'measurements'), { recursive: true });
let allRed = true;
for (const f of list) {
  const path = join(SERVICE, f.file);
  const orig = readFileSync(path, 'utf8');
  const count = orig.split(f.find).length - 1;
  if (count !== 1) {
    console.log(`${f.id}: the text to replace is found ${count} times; not planted`);
    allRed = false;
    appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), id: f.id, row: f.row, result: 'not planted' }) + '\n');
    continue;
  }
  writeFileSync(path, orig.replace(f.find, f.put));
  let red;
  let detail = '';
  try {
    if (f.build === 'glue' && !bundle().ok) throw new Error('the glue did not bundle');
    if (f.build === 'test') {
      const b = run(process.execPath, ['scripts/build.mjs', 'test']);
      if (!b.ok) throw new Error('build failed:\n' + b.out.slice(-2000));
    }
    if (f.cargo) {
      // several filters go to the test binary (libtest takes more than one)
      const filters = Array.isArray(f.cargo) ? ['--', ...f.cargo] : [f.cargo];
      const t = run('cargo', ['test', '--features', 'test-build', ...filters]);
      red = !t.ok;
      detail = (t.out.match(/test result: .*/g) || []).join(' | ');
    } else {
      const results = f.node.map(([file, pattern]) => {
        const dir = f.anywhere ? 'anywhere' : 'windows';
        const args = ['--test', '--test-concurrency=1', '--test-timeout=600000'];
        if (pattern) args.push(`--test-name-pattern=${pattern}`);
        args.push(join('test', dir, `${file}.test.mjs`));
        const t = run(process.execPath, args, { timeout: 1500000 });
        return { ok: t.ok, out: (t.out.match(/^(not ok|ok) .*/gm) || []).join(' | ') };
      });
      red = results.some((r) => !r.ok);
      detail = results.map((r) => r.out).join(' || ');
    }
  } catch (e) {
    red = false;
    detail = String(e.message || e);
  } finally {
    writeFileSync(path, orig);
    if (f.build === 'glue') bundle();
  }
  allRed &&= red || Boolean(f.gap);
  const said = red ? 'RED (as it must be)' : f.gap ? `NOT RED: a known gap of the instrument (${f.gap})` : 'NOT RED';
  console.log(`${f.id}: ${said}  ${detail}`);
  appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), id: f.id, row: f.row, result: red ? 'red' : f.gap ? 'not red (known gap)' : 'not red', detail }) + '\n');
}
console.log('rebuilding the clean test build');
const clean = run(process.execPath, ['scripts/build.mjs', 'test']);
console.log(clean.ok ? 'clean test build made' : 'clean build FAILED');
process.exit(allRed && clean.ok ? 0 : 1);
