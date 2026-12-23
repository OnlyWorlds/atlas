//! The checks for gate 1's findings that run over the stand-in pipe, with the real Node child and
//! the SDK, as `tests_anywhere` does. Each is named after its finding (D-M1, P-M1, ...).

use crate::door::stand_in::StandIn;
use crate::door::{read_line, Sender};
use crate::switches::Ask;
use crate::tests_anywhere::{Control, Rig, TOKEN};
use serde_json::{json, Value};
use std::path::Path;
use std::time::Duration;
use tokio::io::BufReader;
use tokio::sync::mpsc;

pub fn deadline_in(ms: u64) -> String {
    crate::util::iso(std::time::SystemTime::now() + Duration::from_millis(ms))
}

/// A bridge-side door client: a call can be given any deadline, and its connection kept or closed.
pub struct Door {
    sender: Sender,
    rx: mpsc::UnboundedReceiver<Value>,
    id: u64,
    early: Vec<Value>,
    pub attachment: String,
}

impl Door {
    pub async fn hello(stand: &StandIn) -> Door {
        let conn = (stand.connector())().await.ok().unwrap();
        let (r, w) = tokio::io::split(conn);
        let (sender, _t) = Sender::spawn(w);
        let (tx, rx) = mpsc::unbounded_channel();
        tokio::spawn(async move {
            let mut reader = BufReader::new(r);
            let mut buf = Vec::new();
            while read_line(&mut reader, &mut buf).await.is_ok() {
                let _ = tx.send(serde_json::from_slice::<Value>(&buf).unwrap());
            }
        });
        let mut d = Door { sender, rx, id: 0, early: vec![], attachment: String::new() };
        let h = d.req("ow/hello", json!({"token": TOKEN, "role": "bridge", "pid": 7})).await;
        assert!(h.get("result").is_some(), "hello: {h}");
        d
    }
    pub async fn open(stand: &StandIn, name: Option<&str>) -> Door {
        let mut d = Door::hello(stand).await;
        d.attach(name).await;
        d
    }
    pub async fn attach(&mut self, name: Option<&str>) {
        let r = self.req("ow/attach", json!({"client": {"name": name, "title": null, "version": "1"}})).await;
        self.attachment = r["result"]["attachment"].as_str().unwrap().to_string();
    }
    pub fn send(&mut self, method: &str, params: Value) -> u64 {
        self.id += 1;
        self.sender.send(json!({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params}).to_string());
        self.id
    }
    pub async fn wait_for(&mut self, id: u64, ms: u64) -> Option<Value> {
        if let Some(i) = self.early.iter().position(|v| v["id"] == json!(id)) {
            return Some(self.early.remove(i));
        }
        let end = tokio::time::Instant::now() + Duration::from_millis(ms);
        loop {
            match tokio::time::timeout_at(end, self.rx.recv()).await {
                Ok(Some(v)) if v["id"] == json!(id) => return Some(v),
                Ok(Some(v)) => self.early.push(v),
                _ => return None,
            }
        }
    }
    pub async fn wait(&mut self, id: u64) -> Value {
        self.wait_for(id, 60_000).await.expect("an answer in time")
    }
    pub async fn req(&mut self, method: &str, params: Value) -> Value {
        let id = self.send(method, params);
        self.wait(id).await
    }
    pub fn call(&mut self, tool: &str, args: Value, ms: u64) -> u64 {
        self.send("ow/call", json!({"tool": tool, "arguments": args, "deadline": deadline_in(ms)}))
    }
    pub fn close(self) {
        self.sender.close();
    }
}

pub fn text(v: &Value) -> String {
    v["result"]["content"][0]["text"].as_str().unwrap_or("").to_string()
}

async fn record_text(c: &mut Control, world: &str) -> String {
    c.call("ow/record", json!({"world": world, "limit": 500})).await.to_string()
}

// ---- D-M1: a link inside a held world is never read through --------------------------------------

#[cfg(windows)]
mod d_m1 {
    use super::*;

    const REL: &str = "elements/character/admiral-fluffington--61946b54.json";
    const ID: &str = "01a19e63-0a34-7473-920d-fb1661946b54";
    const OUTSIDE: &str = "OUTSIDE-THE-HELD-FOLDER";

    fn win(p: &Path) -> String {
        p.display().to_string()
    }

    /// The element's file with its name and description replaced by text that must never be served.
    fn outside_body(world: &Path) -> String {
        let orig = std::fs::read_to_string(world.join(REL.replace('/', "\\"))).unwrap();
        let mut v: Value = serde_json::from_str(&orig).unwrap();
        v["name"] = json!(OUTSIDE);
        v["description"] = json!(format!("{OUTSIDE} body"));
        serde_json::to_string_pretty(&v).unwrap()
    }

    fn junction(link: &Path, target: &Path) {
        let s = std::process::Command::new("cmd").args(["/d", "/c", "mklink", "/J", &win(link), &win(target)]).output().unwrap();
        assert!(s.status.success(), "mklink /J: {}", String::from_utf8_lossy(&s.stdout));
    }

    /// The glue's own read of files already among a world's entries (`files`) follows no link: a
    /// symlink in a counted file's place, and a junction in place of a folder on its path, each
    /// make the entry `gone`, as a whole read would serve it, and the outside text is in no set.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_files_read_follows_no_link() {
        crate::tests_anywhere::child_paths();
        // by its final path, as the service names a held folder (a temporary folder may be spelled `RUNNER~1`)
        let dir = crate::paths::plain(&std::fs::canonicalize(crate::tests_anywhere::temp("dm1-glue")).unwrap());
        let world = dir.join("world");
        crate::tests_anywhere::copy_dir(&crate::tests_anywhere::fixtures().join("practice-world"), &world);
        let outside = dir.join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.json"), outside_body(&world)).unwrap();
        let child = crate::service::node::NodeChild::start(
            crate::service::node::Spec {
                node: crate::paths::node_exe(),
                glue: crate::paths::glue_js(),
                grants: vec![world.clone()],
                spelled: vec![(world.clone(), world.clone())],
                write_grant: None,
                init: json!({}),
            },
            |_| {},
        )
        .unwrap();
        let folder = win(&world);
        let r = child.ask("whole", json!({"set": 1, "folder": folder})).await.unwrap();
        assert!(r["paths"].as_array().unwrap().iter().any(|p| p == REL));

        // a symlink to a file outside, in place of a counted file (del, then mklink)
        let file = world.join(REL.replace('/', "\\"));
        std::fs::remove_file(&file).unwrap();
        std::os::windows::fs::symlink_file(outside.join("secret.json"), &file).unwrap();
        let r = child.ask("files", json!({"set": 2, "base": 1, "folder": folder, "paths": [REL]})).await.unwrap();
        assert_eq!(r["results"][REL], "gone", "a symlinked file is not read: {r}");
        let c = child.ask("client", json!({"set": 2, "client": 2})).await.unwrap();
        assert!(!c.to_string().contains(OUTSIDE), "the outside text reached the report: {c}");

        // a junction in place of a folder on the file's path
        std::fs::remove_file(&file).unwrap();
        let chars = world.join("elements").join("character");
        std::fs::rename(&chars, world.join("elements").join("character-moved")).unwrap();
        let outchars = outside.join("character");
        std::fs::create_dir_all(&outchars).unwrap();
        std::fs::write(outchars.join("admiral-fluffington--61946b54.json"), std::fs::read(outside.join("secret.json")).unwrap()).unwrap();
        junction(&chars, &outchars);
        let r = child.ask("files", json!({"set": 3, "base": 1, "folder": folder, "paths": [REL]})).await.unwrap();
        assert_eq!(r["results"][REL], "gone", "a file under a junction is not read: {r}");
        let c = child.ask("client", json!({"set": 3, "client": 3})).await.unwrap();
        assert!(!c.to_string().contains(OUTSIDE), "the outside text reached the report: {c}");
        child.end();
        let _ = std::fs::remove_dir(&chars);
    }

    /// End to end: a symlink swapped in for a counted file, then a junction swapped in for a folder
    /// on a changed file's path; the outside text never reaches an answer or a record line.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_link_swapped_in_is_never_read_through() {
        let rig = Rig::new("dm1", Some(Ask::Always));
        let world = rig.world("world");
        let outside = rig.dir.join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        let body = outside_body(&world);
        std::fs::write(outside.join("secret.json"), &body).unwrap();
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let wid = w["id"].as_str().unwrap().to_string();
        let mut a = Door::open(&rig.stand, Some("dm1")).await;
        let r = a.call("get_element", json!({"type": "character", "id": ID}), 20_000);
        assert!(text(&a.wait(r).await).contains("Admiral Fluffington"));

        // 1. the file replaced by a symlink to the outside file (as a checkout with core.symlinks does)
        let whole_before = c.call("ow/status", json!({})).await["test"]["whole_reads"].as_u64().unwrap();
        let file = world.join(REL.replace('/', "\\"));
        std::fs::remove_file(&file).unwrap();
        std::os::windows::fs::symlink_file(outside.join("secret.json"), &file).unwrap();
        for _ in 0..30 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let r = a.call("get_element", json!({"type": "character", "id": ID}), 20_000);
            let v = a.wait(r).await;
            assert!(!v.to_string().contains(OUTSIDE), "read through a symlink: {v}");
        }
        let rec = record_text(&mut c, &wid).await;
        assert!(!rec.contains(OUTSIDE), "a record line holds the outside text");
        // the link's notice sent the world to a whole read
        let whole_after = c.call("ow/status", json!({})).await["test"]["whole_reads"].as_u64().unwrap();
        assert!(whole_after > whole_before, "a reparse point's notice reads the world whole ({whole_before} -> {whole_after})");
        // what a whole read serves: the element is gone, a `removed` line says so
        let r = a.call("get_element", json!({"type": "character", "id": ID}), 20_000);
        let v = a.wait(r).await;
        assert_eq!(v["result"]["isError"], json!(true), "{v}");
        assert!(rec.contains("\"what\":\"removed\""), "{rec}");

        // 2. a file written in place, and a moment later its folder swapped for a junction
        std::fs::remove_file(&file).unwrap();
        let other = world.join("elements").join("character").join("captain-snoot--aa57f1b4.json");
        let snoot = std::fs::read_to_string(&other).unwrap();
        let outchars = outside.join("character");
        std::fs::create_dir_all(&outchars).unwrap();
        std::fs::write(outchars.join("captain-snoot--aa57f1b4.json"), snoot.replace("Captain Snoot", OUTSIDE)).unwrap();
        tokio::time::sleep(Duration::from_millis(1500)).await;
        std::fs::write(&other, snoot.replace("Captain Snoot", "Captain Snoot Again")).unwrap();
        tokio::time::sleep(Duration::from_millis(120)).await;
        let chars = world.join("elements").join("character");
        std::fs::rename(&chars, world.join("elements").join("moved")).unwrap();
        junction(&chars, &outchars);
        for _ in 0..30 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let r = a.call("search_elements", json!({"query": "Snoot"}), 20_000);
            let v = a.wait(r).await;
            assert!(!v.to_string().contains(OUTSIDE), "read through a junction: {v}");
        }
        let rec = record_text(&mut c, &wid).await;
        assert!(!rec.contains(OUTSIDE), "a record line holds the outside text");
        let _ = std::fs::remove_dir(&chars);
        a.close();
        c.close();
    }
}

// ---- P-M1: a name change while an allowed call waits -------------------------------------------

mod p_m1 {
    use super::*;

    /// Name `alpha` allowed always; Stop and Start with the world kept `reading` (a slow snapshot);
    /// a call from `alpha` waits; a request names `beta` on the same connection. The waiting call is
    /// moved to the new attachment with its old decision and answered from the world; the service
    /// lives on and answers the next request.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_name_change_while_an_allowed_call_waits() {
        let rig = Rig::with("pm1", Some(Ask::Wait), |sw, _| sw.slow_snapshot_ms = Some(3000));
        let world = rig.world("world");
        let mut c = rig.control().await;
        c.hold(&world).await;
        c.call("ow/subscribe", json!({"asks": true})).await;
        let mut a = Door::open(&rig.stand, Some("alpha")).await;
        let r = a.call("count_elements", json!({}), 20_000);
        let q = c.event(|e| e["kind"] == "question" && e.get("question").is_some()).await;
        c.call("ow/answer", json!({"question": q["question"]["id"], "answer": "always"})).await;
        assert_eq!(a.wait(r).await["result"]["isError"], json!(false));
        c.call("ow/stop", json!({})).await;
        c.call("ow/start", json!({})).await;
        // the door closed the bridge's connection at Stop: a new one, as the bridge makes
        a = Door::open(&rig.stand, Some("alpha")).await;
        let w = c.call("ow/worlds", json!({})).await;
        assert_eq!(w["worlds"][0]["state"], "reading", "{w}");
        let waiting = a.call("count_elements", json!({}), 20_000);
        tokio::time::sleep(Duration::from_millis(300)).await;
        a.attach(Some("beta")).await;
        let v = a.wait_for(waiting, 20_000).await.expect("the waiting call is answered (the service lived)");
        assert_eq!(v["result"]["isError"], json!(false), "answered from the world under alpha's decision: {v}");
        // the service still answers
        let s = c.call("ow/status", json!({})).await;
        assert_eq!(s["state"], "on");
        a.close();
        c.close();
    }
}

// ---- P-M2: one failed whole read leaves the world stale --------------------------------------

#[cfg(windows)]
mod p_m2 {
    use super::*;

    fn sid() -> String {
        let o = std::process::Command::new("whoami").args(["/user", "/fo", "csv", "/nh"]).output().unwrap();
        let s = String::from_utf8_lossy(&o.stdout).to_string();
        s.trim().rsplit(',').next().unwrap().trim_matches('"').to_string()
    }
    fn icacls(dir: &Path, args: &[&str]) {
        let o = std::process::Command::new("icacls").arg(dir).args(args).output().unwrap();
        assert!(o.status.success(), "icacls: {}", String::from_utf8_lossy(&o.stdout));
    }

    /// `elements/zone` denied for 3 s during a reread, then given back; a file changed after that
    /// is in the answers within 5 s.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_failed_whole_read_does_not_leave_the_world_stale() {
        let rig = Rig::new("pm2", Some(Ask::Always));
        let world = rig.world("world");
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let wid = w["id"].as_str().unwrap().to_string();
        let mut a = Door::open(&rig.stand, Some("pm2")).await;
        let zone = world.join("elements").join("zone");
        let who = format!("*{}", sid());
        icacls(&zone, &["/deny", &format!("{who}:(OI)(CI)(RX)")]);
        c.call("ow/reread", json!({"world": wid})).await;
        tokio::time::sleep(Duration::from_millis(3000)).await;
        icacls(&zone, &["/remove:d", &who]);
        tokio::time::sleep(Duration::from_millis(500)).await;
        let file = world.join("elements").join("character").join("captain-snoot--aa57f1b4.json");
        let body = std::fs::read_to_string(&file).unwrap();
        std::fs::write(&file, body.replace("\"Captain Snoot\"", "\"Captain Snoot After The Fault\"")).unwrap();
        let mut seen = false;
        for _ in 0..50 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let r = a.call("search_elements", json!({"query": "After The Fault"}), 20_000);
            if a.wait(r).await.to_string().contains("Captain Snoot After The Fault") {
                seen = true;
                break;
            }
        }
        assert!(seen, "a file changed after a failed whole read is in the answers within 5 s");
        a.close();
        c.close();
    }
}

// ---- P-M3: Stop and Quit never wait behind an AI app's command ---------------------------------

#[cfg(windows)]
mod p_m3 {
    use super::*;

    /// A stand-in `claude` that takes 6 s; `ow/stop` sent 0.5 s after `ow/connect` on the same
    /// connection is answered inside 1 s.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn stop_does_not_wait_behind_connect() {
        crate::tests_anywhere::child_paths();
        let node = crate::paths::node_exe();
        assert!(node.is_file(), "the stand-in runs {}", node.display());
        let rig = Rig::with("pm3", Some(Ask::Always), |sw, dir| {
            let home = dir.join("client");
            for d in ["home", "roaming", "local"] {
                std::fs::create_dir_all(home.join(d)).unwrap();
            }
            let path = dir.join("path");
            std::fs::create_dir_all(&path).unwrap();
            std::fs::write(path.join("claude.cmd"), format!("@echo off\r\n\"{}\" -e \"setTimeout(()=>{{}},6000)\"\r\nexit /b 0\r\n", node.display())).unwrap();
            sw.client_home = Some(home);
            sw.client_path = Some(path);
        });
        let mut c = rig.control().await;
        let connect = c.send("ow/connect", json!({"client": "claude-code"}));
        tokio::time::sleep(Duration::from_millis(500)).await;
        let t = std::time::Instant::now();
        let stop = c.send("ow/stop", json!({}));
        let v = c.wait_id(stop).await;
        let took = t.elapsed();
        assert!(v.get("result").is_some(), "{v}");
        assert!(took < Duration::from_secs(1), "Stop answered in {took:?}, behind the command");
        let v = c.wait_id(connect).await;
        assert_eq!(v["result"]["connected"], json!(true), "{v}");
        c.close();
    }
}

// ---- P-M4: a cancelled call is answered nothing more ---------------------------------------------

mod p_m4 {
    use super::*;
    use crate::bridge;
    use std::sync::Arc;
    use tokio::io::AsyncWriteExt;

    /// A bridge whose service has been started and has not opened its door: a call waits on it.
    /// Cancelled at 1 s (a 3 s deadline), it is answered nothing; a later request is answered.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_call_cancelled_while_it_waits_gets_no_answer() {
        let (mut input, bin) = tokio::io::duplex(1 << 20);
        let (bout, output) = tokio::io::duplex(1 << 20);
        let opts = bridge::Opts {
            connect: Arc::new(|| Box::pin(async { Err(crate::door::ConnectError::NotRunning) })),
            token: Arc::new(|| None),
            kept_stopped: Arc::new(|| false),
            launch: Arc::new(|| true),
            version: crate::VERSION.into(),
            look_every: Duration::from_millis(500),
            deadline: Duration::from_secs(3),
        };
        tokio::spawn(bridge::run(bin, bout, opts));
        let (tx, mut rx) = mpsc::unbounded_channel::<Value>();
        tokio::spawn(async move {
            let mut reader = BufReader::new(output);
            let mut buf = Vec::new();
            while read_line(&mut reader, &mut buf).await.is_ok() {
                if let Ok(v) = serde_json::from_slice::<Value>(&buf) {
                    let _ = tx.send(v);
                }
            }
        });
        let mut send = |v: Value| {
            let line = v.to_string() + "\n";
            async move { line }
        };
        let l = send(json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "pm4", "version": "1"}}})).await;
        input.write_all(l.as_bytes()).await.unwrap();
        let l = send(json!({"jsonrpc": "2.0", "id": 11, "method": "tools/call", "params": {"name": "list_worlds", "arguments": {}}})).await;
        input.write_all(l.as_bytes()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(1000)).await;
        let l = send(json!({"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": 11}})).await;
        input.write_all(l.as_bytes()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(3500)).await;
        let l = send(json!({"jsonrpc": "2.0", "id": 12, "method": "ping", "params": {}})).await;
        input.write_all(l.as_bytes()).await.unwrap();
        let mut got = vec![];
        let end = tokio::time::Instant::now() + Duration::from_secs(2);
        while let Ok(Some(v)) = tokio::time::timeout_at(end, rx.recv()).await {
            got.push(v);
        }
        assert!(got.iter().any(|v| v["id"] == json!(12)), "the bridge answers later requests: {got:?}");
        assert!(!got.iter().any(|v| v["id"] == json!(11)), "a cancelled call was answered: {got:?}");
    }
}

// ---- D-S1: Node keeps no grant for a folder no longer held -----------------------------------

mod d_s1 {
    use super::*;

    fn grants(rig: &Rig) -> Vec<String> {
        let c = rig.svc.lock();
        c.node.as_ref().map(|n| n.grants.iter().map(|g| g.display().to_string().to_lowercase()).collect()).unwrap_or_default()
    }
    fn final_of(p: &Path) -> String {
        crate::paths::plain(&std::fs::canonicalize(p).unwrap()).display().to_string().to_lowercase()
    }

    /// A hold that answered `not_a_world` leaves no grant on the child's command line; a drop
    /// takes its folder's grant away too.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn grants_follow_the_held_set_either_way() {
        let rig = Rig::new("ds1", Some(Ask::Always));
        let world = rig.world("world");
        let empty = rig.dir.join("empty");
        std::fs::create_dir_all(&empty).unwrap();
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let r = c.raw("ow/hold", json!({"folder": empty.display().to_string()})).await;
        assert_eq!(r["error"]["data"]["code"], "not_a_world", "{r}");
        let g = grants(&rig);
        assert!(!g.contains(&final_of(&empty)), "a folder refused is still granted: {g:?}");
        assert!(g.contains(&final_of(&world)), "{g:?}");
        c.all_ready().await;
        c.call("ow/drop", json!({"world": w["id"]})).await;
        let g = grants(&rig);
        assert!(!g.contains(&final_of(&world)), "a folder dropped is still granted: {g:?}");
        c.close();
    }
}

// ---- D-S2: a re-spelled grant names the same folder, or the hold is refused ---------------------

#[cfg(windows)]
mod d_s2 {
    use super::*;

    fn world_with_id(rig: &Rig, at: &Path, id: &str, name: &str) {
        crate::tests_anywhere::copy_dir(&crate::tests_anywhere::fixtures().join("practice-world"), at);
        let wj = at.join("world.json");
        let mut v: Value = serde_json::from_str(&std::fs::read_to_string(&wj).unwrap()).unwrap();
        v["id"] = json!(id);
        v["name"] = json!(name);
        std::fs::write(&wj, serde_json::to_string_pretty(&v).unwrap()).unwrap();
        let _ = rig;
    }

    /// In a case-sensitive folder holding `world`, `World` (another folder), `world2` and
    /// `world22`: with the last two held, `world` has no spelling that both avoids their prefix and
    /// names the same folder. The hold is refused with a sentence naming the folder; the decoy's
    /// world is never answered.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_spelling_that_names_another_folder_is_never_granted() {
        let rig = Rig::new("ds2", Some(Ask::Always));
        let cs = rig.dir.join("cs");
        std::fs::create_dir_all(&cs).unwrap();
        let o = std::process::Command::new("fsutil").args(["file", "setCaseSensitiveInfo"]).arg(&cs).arg("enable").output().unwrap();
        assert!(o.status.success(), "fsutil: {}", String::from_utf8_lossy(&o.stdout));
        world_with_id(&rig, &cs.join("world22"), "aaaaaaaa-0000-4000-8000-000000000022", "Twenty-two");
        world_with_id(&rig, &cs.join("world2"), "aaaaaaaa-0000-4000-8000-000000000002", "Two");
        world_with_id(&rig, &cs.join("world"), "aaaaaaaa-0000-4000-8000-000000000001", "The real one");
        world_with_id(&rig, &cs.join("World"), "aaaaaaaa-0000-4000-8000-00000000dec0", "The decoy");
        let mut c = rig.control().await;
        c.hold(&cs.join("world22")).await;
        c.hold(&cs.join("world2")).await;
        let r = c.raw("ow/hold", json!({"folder": cs.join("world").display().to_string()})).await;
        assert!(!r.to_string().contains("decoy"), "another folder was granted and read: {r}");
        let msg = r["error"]["message"].as_str().unwrap_or("");
        assert!(r.get("error").is_some() && msg.contains("world2"), "refused, naming the folder: {r}");
        let ws = c.call("ow/worlds", json!({})).await;
        assert!(!ws.to_string().contains("decoy"), "{ws}");
        c.close();
    }
}

// ---- P-S2: waits inside a call are bounded by its deadline ----------------------------------------

mod p_s2 {
    use super::*;
    use crate::bridge;
    use std::sync::Arc;
    use tokio::io::AsyncWriteExt;

    /// A door that takes the connection and then answers nothing (`hello: false`), or answers the
    /// hello and never the attach (`hello: true`).
    fn silent_door(hello: bool) -> crate::door::Connector {
        Arc::new(move || {
            Box::pin(async move {
                let (mine, theirs) = tokio::io::duplex(1 << 16);
                tokio::spawn(async move {
                    let (r, mut w) = tokio::io::split(theirs);
                    let mut reader = BufReader::new(r);
                    let mut buf = Vec::new();
                    while read_line(&mut reader, &mut buf).await.is_ok() {
                        let v: Value = serde_json::from_slice(&buf).unwrap_or(Value::Null);
                        if hello && v["method"] == "ow/hello" {
                            let a = json!({"jsonrpc": "2.0", "id": v["id"], "result": {"version": "0", "state": "on", "started": "x"}}).to_string() + "\n";
                            let _ = w.write_all(a.as_bytes()).await;
                        }
                    }
                });
                Ok(Box::new(mine) as crate::door::BoxConn)
            })
        })
    }

    async fn call_time(hello: bool) -> (Duration, Value) {
        let (mut input, bin) = tokio::io::duplex(1 << 20);
        let (bout, output) = tokio::io::duplex(1 << 20);
        let opts = bridge::Opts {
            connect: silent_door(hello),
            token: Arc::new(|| Some(TOKEN.to_string())),
            kept_stopped: Arc::new(|| false),
            launch: Arc::new(|| false),
            version: crate::VERSION.into(),
            look_every: Duration::from_millis(500),
            deadline: Duration::from_secs(3),
        };
        tokio::spawn(bridge::run(bin, bout, opts));
        let (tx, mut rx) = mpsc::unbounded_channel::<Value>();
        tokio::spawn(async move {
            let mut reader = BufReader::new(output);
            let mut buf = Vec::new();
            while read_line(&mut reader, &mut buf).await.is_ok() {
                if let Ok(v) = serde_json::from_slice::<Value>(&buf) {
                    let _ = tx.send(v);
                }
            }
        });
        let init = json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "ps2", "version": "1"}}}).to_string() + "\n";
        input.write_all(init.as_bytes()).await.unwrap();
        let t = std::time::Instant::now();
        let call = json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "list_worlds", "arguments": {}}}).to_string() + "\n";
        input.write_all(call.as_bytes()).await.unwrap();
        loop {
            let v = tokio::time::timeout(Duration::from_secs(20), rx.recv()).await.expect("an answer").expect("open");
            if v["id"] == json!(2) {
                return (t.elapsed(), v);
            }
        }
    }

    /// A door whose hello never comes back (the 5 s link wait), and one whose attach never comes
    /// back (the 10 s attach wait): a call with a 3 s deadline is answered inside it.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn the_link_and_attach_waits_end_at_the_deadline() {
        for hello in [false, true] {
            let (took, v) = call_time(hello).await;
            assert!(took < Duration::from_secs(3), "hello answered: {hello}; the call took {took:?}: {v}");
        }
    }
}

// ---- P-S3: a kept file that cannot be written answers write_failed --------------------------------

#[cfg(windows)]
mod p_s3 {
    use super::*;

    fn icacls(dir: &Path, args: &[&str]) {
        let o = std::process::Command::new("icacls").arg(dir).args(args).output().unwrap();
        assert!(o.status.success(), "icacls: {}", String::from_utf8_lossy(&o.stdout));
    }
    fn sid() -> String {
        let o = std::process::Command::new("whoami").args(["/user", "/fo", "csv", "/nh"]).output().unwrap();
        String::from_utf8_lossy(&o.stdout).trim().rsplit(',').next().unwrap().trim_matches('"').to_string()
    }
    fn code(v: &Value) -> String {
        v["error"]["data"]["code"].as_str().unwrap_or("").to_string()
    }

    /// The data folder closed to writing: Stop, an Allow always, a reset, a drop and a hold each
    /// answer `write_failed` and change nothing in memory; given back, Stop works.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_kept_file_that_cannot_be_written_answers_write_failed() {
        let rig = Rig::new("ps3", Some(Ask::Wait));
        let world = rig.world("world");
        let other = rig.dir.join("other");
        crate::tests_anywhere::copy_dir(&crate::tests_anywhere::fixtures().join("practice-world"), &other);
        let wj = other.join("world.json");
        let mut v: Value = serde_json::from_str(&std::fs::read_to_string(&wj).unwrap()).unwrap();
        v["id"] = json!("bbbbbbbb-0000-4000-8000-000000000001");
        std::fs::write(&wj, serde_json::to_string(&v).unwrap()).unwrap();
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let wid = w["id"].as_str().unwrap().to_string();
        c.call("ow/subscribe", json!({"asks": true})).await;
        let mut a = Door::open(&rig.stand, Some("ps3")).await;
        let r = a.call("count_elements", json!({}), 4_000);
        let q = c.event(|e| e["kind"] == "question" && e.get("question").is_some()).await;
        let data = rig.dir.join("data");
        let who = format!("*{}", sid());
        icacls(&data, &["/deny", &format!("{who}:(OI)(CI)(W,D)")]);
        let res = async move {
            let v = c.raw("ow/answer", json!({"question": q["question"]["id"], "answer": "always"})).await;
            assert_eq!(code(&v), "write_failed", "always: {v}");
            assert_eq!(c.call("ow/allow/list", json!({})).await["always"], json!([]));
            let s = c.call("ow/subscribe", json!({"asks": true})).await;
            assert_eq!(s["questions"].as_array().map(Vec::len), Some(1), "the question stays open: {s}");
            let v = c.raw("ow/allow/reset", json!({})).await;
            assert_eq!(code(&v), "write_failed", "reset: {v}");
            let v = c.raw("ow/stop", json!({})).await;
            assert_eq!(code(&v), "write_failed", "stop: {v}");
            assert_eq!(c.call("ow/status", json!({})).await["state"], "on");
            let v = c.raw("ow/drop", json!({"world": wid})).await;
            assert_eq!(code(&v), "write_failed", "drop: {v}");
            assert_eq!(c.call("ow/worlds", json!({})).await["worlds"].as_array().map(Vec::len), Some(1));
            let v = c.raw("ow/hold", json!({"folder": other.display().to_string()})).await;
            assert_eq!(code(&v), "write_failed", "hold: {v}");
            assert_eq!(c.call("ow/worlds", json!({})).await["worlds"].as_array().map(Vec::len), Some(1));
            c
        };
        let out = tokio::spawn(res).await;
        icacls(&data, &["/remove:d", &who]);
        let mut c = out.expect("the checks while the folder was closed");
        let _ = a.wait(r).await;
        let v = c.raw("ow/stop", json!({})).await;
        assert!(v.get("result").is_some(), "{v}");
        a.close();
        c.close();
    }
}

// ---- P-S5: bytes that are not UTF-8 are not rewritten ---------------------------------------------

mod p_s5 {
    use super::*;

    /// A request holding the bytes 0xFF 0xFE in a query is answered -32700 and passed on nowhere:
    /// no read line, no U+FFFD anywhere in the record.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn bytes_that_are_not_utf8_are_refused_not_mended() {
        let rig = Rig::new("ps5", Some(Ask::Always));
        let world = rig.world("world");
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let mut m = rig.bridge();
        m.init("ps5").await;
        let mut line = br#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"search_elements","arguments":{"query":"a"#.to_vec();
        line.extend_from_slice(&[0xFF, 0xFE]);
        line.extend_from_slice(br#"b"}}}"#);
        m.send_bytes(&line).await;
        let p = m.request("ping", json!({})).await;
        assert!(p.get("result").is_some());
        tokio::time::sleep(Duration::from_millis(500)).await;
        let _ = m.request("ping", json!({})).await;
        assert!(m.early("5").is_none(), "the request was passed on and answered: {:?}", m.early("5"));
        let e = m.early("null").cloned().unwrap_or(Value::Null);
        assert_eq!(e["error"]["code"], json!(-32700), "{e}");
        let rec = c.call("ow/record", json!({"world": w["id"], "limit": 500})).await.to_string();
        assert!(!rec.contains('\u{fffd}') && !rec.contains("search_elements"), "{rec}");
        c.close();
    }
}

// ---- P-S6: a call runs under its own name's attachment ---------------------------------------------

mod p_s6 {
    use super::*;

    /// Current-form calls under two names, sent together on one bridge: each read line in the
    /// record carries the name its request gave (the query says which).
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn each_call_runs_under_its_own_name() {
        let rig = Rig::new("ps6", Some(Ask::Always));
        let world = rig.world("world");
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let mut m = rig.bridge();
        let mut ids = vec![];
        for i in 0..40 {
            let name = if i % 2 == 0 { "name-one" } else { "name-two" };
            let id = m.next_id();
            let line = json!({"jsonrpc": "2.0", "id": id, "method": "tools/call", "params": {
                "name": "search_elements", "arguments": {"query": name}, "_meta": crate::tests_anywhere::current_meta(Some(name))}});
            m.send_raw(&line.to_string()).await;
            ids.push(id);
        }
        for id in ids {
            m.answer(id).await;
        }
        let rec = c.call("ow/record", json!({"world": w["id"], "limit": 500})).await;
        let mut wrong = vec![];
        for l in rec["lines"].as_array().unwrap().iter().filter(|l| l["kind"] == "read") {
            if l["arguments"]["query"] != l["name"] {
                wrong.push(format!("{} under {}", l["arguments"]["query"], l["name"]));
            }
        }
        assert!(wrong.is_empty(), "calls ran under the other name's attachment: {wrong:?}");
        c.close();
    }
}

// ---- D-N1: the kept files and the log are made closed to everyone but this user -------------------

#[cfg(windows)]
mod d_n1 {
    use super::*;

    /// A data folder that was there already, with the access list it inherited: the kept files and
    /// `service.log` made in it carry this user's protected access list, as the token does.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn kept_files_and_the_log_carry_their_own_access_list() {
        let rig = Rig::new("dn1", Some(Ask::Always));
        let data = rig.dir.join("data");
        let sid = crate::win::sec::user_sid().unwrap();
        let want = crate::win::sec::file_sddl(&sid);
        rig.svc.kept.save(crate::paths::HELD, &crate::kept::HeldList::default()).unwrap();
        let got = crate::win::sec::dacl_sddl_of_path(&data.join(crate::paths::HELD)).unwrap();
        // compared by value: the runner's built-in administrator is written `LA` (the runner's first run, R2)
        assert!(crate::tests_bundle::same_dacl(&got, &want), "held.json: {got} is not {want}");
        let log = data.join("dn1-service.log");
        crate::log::create_protected(&log);
        let got = crate::win::sec::dacl_sddl_of_path(&log).unwrap();
        assert!(crate::tests_bundle::same_dacl(&got, &want), "the log: {got} is not {want}");
    }
}

// ---- D-N2: a squatter that refuses this user reads as not_ours --------------------------------

#[cfg(windows)]
mod d_n2 {
    use super::*;

    /// A pipe of the door's name made with an access list that lets nobody in: a client's look at
    /// it answers `not_ours`, not `not_running`.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_squatter_refusing_this_user_is_not_ours() {
        let name = format!(r"\\.\pipe\onlyworlds.service.gate1-dn2-{}", std::process::id());
        let sd = crate::win::sec::SecDesc::from_sddl("D:P").unwrap();
        let mut opts = tokio::net::windows::named_pipe::ServerOptions::new();
        opts.first_pipe_instance(true);
        let _squatter = unsafe { opts.create_with_security_attributes_raw(&name, &sd.attrs as *const _ as *mut std::ffi::c_void) }.unwrap();
        let r = crate::win::pipe::connect_checked(&name, &crate::paths::own_exe(), Duration::from_millis(500)).await;
        assert!(matches!(r, Err(crate::door::ConnectError::NotOurs)), "{:?}", r.err());
    }
}

// ---- P-N1: a request to an ended child is answered at once ------------------------------------

mod p_n1 {
    use super::*;

    /// The child ended (and its waiting requests drained): a request sent after is answered at once.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_send_to_an_ended_child_is_answered() {
        crate::tests_anywhere::child_paths();
        let (tx, rx) = tokio::sync::oneshot::channel();
        let child = crate::service::node::NodeChild::start(
            crate::service::node::Spec { node: crate::paths::node_exe(), glue: crate::paths::glue_js(), grants: vec![], spelled: vec![], write_grant: None, init: json!({}) },
            move |_| {
                let _ = tx.send(());
            },
        )
        .unwrap();
        child.ask("counts", json!({"paths": ["world.json"]})).await.unwrap();
        child.end();
        tokio::time::timeout(Duration::from_secs(10), rx).await.unwrap().unwrap();
        let r = tokio::time::timeout(Duration::from_secs(2), child.ask("counts", json!({"paths": ["world.json"]}))).await;
        assert!(matches!(r, Ok(Err(_))), "answered at once with an error, not left waiting: {r:?}");
    }
}
