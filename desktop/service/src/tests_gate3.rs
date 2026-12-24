//! The checks for gate 3's findings (G3-…) that run over the stand-in pipe with the real Node
//! child, as `tests_gate1` and `tests_gate2` do. Each is named after its finding.

#[allow(unused_imports)]
use crate::switches::Ask;
#[allow(unused_imports)]
use crate::tests_anywhere::{Control, Rig};
#[allow(unused_imports)]
use crate::tests_gate1::{text, Door};
#[allow(unused_imports)]
use serde_json::{json, Value};
#[allow(unused_imports)]
use std::path::{Path, PathBuf};
#[allow(unused_imports)]
use std::time::Duration;

#[allow(dead_code)]
pub(crate) async fn whole_reads(c: &mut Control) -> u64 {
    c.call("ow/status", json!({})).await["test"]["whole_reads"].as_u64().unwrap()
}

#[allow(dead_code)]
pub(crate) async fn record_text(c: &mut Control, world: &str) -> String {
    c.call("ow/record", json!({"world": world, "limit": 500})).await.to_string()
}

#[allow(dead_code)]
pub(crate) fn edit(file: &Path, from: &str, to: &str) {
    let s = std::fs::read_to_string(file).unwrap();
    assert!(s.contains(from), "{} holds {from}", file.display());
    std::fs::write(file, s.replace(from, to)).unwrap();
}

// ---- G3-M1: snapshot requests in start order, and one whole read at a time ---------------------

#[cfg(windows)]
pub(crate) mod g3_m1 {
    use super::*;

    /// Half 1. Two files snapshots 100 ms apart, the first one's task held 150 ms when it starts
    /// (the test switch): the second, which starts from the first's set, still finds that set. No
    /// snapshot fails, so no whole read is sent for one, and the second change reaches the record.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_delayed_snapshot_task_never_fails_its_successor() {
        let rig = Rig::with("g3m1a", Some(Ask::Always), |sw, _| sw.snapshot_delay_ms = Some(150));
        let world = rig.world("world");
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let wid = w["id"].as_str().unwrap().to_string();
        let chars = world.join("elements").join("character");
        let before = whole_reads(&mut c).await;
        edit(&chars.join("admiral-fluffington--61946b54.json"), "Admiral Fluffington", "Admiral Fluffington Again");
        tokio::time::sleep(Duration::from_millis(100)).await;
        edit(&chars.join("admiral-splashworth--4265e24c.json"), "Admiral Splashworth", "Admiral Splashworth Again");
        // both settle (300 ms) and are read; a failed snapshot's whole read would come 1 s after it
        tokio::time::sleep(Duration::from_millis(3000)).await;
        let after = whole_reads(&mut c).await;
        let rec = record_text(&mut c, &wid).await;
        assert!(rec.contains("Admiral Splashworth Again"), "the second change has its line: {rec}");
        // snapshots apply in the order they started, so the first change has its line too (gate 4,
        // G4-S1: the second's answer, applied first, used to make the first stale)
        assert!(rec.contains("Admiral Fluffington Again"), "the first change has its line: {rec}");
        assert_eq!(after, before, "no snapshot failed, so no whole read was sent ({before} -> {after})");
        let mut a = Door::open(&rig.stand, Some("g3m1a")).await;
        for (id, name) in [("61946b54", "Admiral Fluffington Again"), ("4265e24c", "Admiral Splashworth Again")] {
            let list = a.call("search_elements", json!({"query": name}), 20_000);
            let v = a.wait(list).await;
            assert!(text(&v).contains(id), "{name} served: {v}");
        }
        a.close();
        c.close();
    }

    /// The reads log from `from` on: (the most files open at once, the most times one file was opened).
    pub fn opens(log: &Path, from: usize) -> (usize, usize) {
        let all = std::fs::read_to_string(log).unwrap_or_default();
        let mut open = std::collections::HashSet::new();
        let mut times = std::collections::HashMap::<String, usize>::new();
        let mut most = 0;
        for l in all[from.min(all.len())..].lines() {
            let Some((head, _stamp)) = l.rsplit_once(' ') else { continue };
            if let Some(p) = head.strip_prefix("open ") {
                open.insert(p.to_string());
                *times.entry(p.to_string()).or_default() += 1;
                most = most.max(open.len());
            } else if let Some(p) = head.strip_prefix("closed ") {
                open.remove(p);
            }
        }
        (most, times.values().copied().max().unwrap_or(0))
    }

    /// Half 2. Reread pressed three times while the first of them reads (each file held open a
    /// moment, the reads logged): one whole read after the running one, none beside it, and no file
    /// open twice at once.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_reread_during_a_whole_read_waits_for_it() {
        let rig = Rig::with("g3m1b", Some(Ask::Always), |sw, _| sw.hold_open_ms = Some(2));
        let world = rig.world("world");
        let log = rig.dir.join("data").join(crate::paths::READS_LOG);
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let wid = w["id"].as_str().unwrap().to_string();
        let before = whole_reads(&mut c).await;
        let from = std::fs::read_to_string(&log).map(|s| s.len()).unwrap_or(0);
        for _ in 0..3 {
            c.call("ow/reread", json!({"world": wid})).await;
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
        // until nothing has been read for 2 s
        let mut last = (0, Duration::ZERO);
        for _ in 0..600 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let len = std::fs::read_to_string(&log).map(|s| s.len()).unwrap_or(0);
            if len == last.0 {
                last.1 += Duration::from_millis(100);
                if last.1 >= Duration::from_secs(2) {
                    break;
                }
            } else {
                last = (len, Duration::ZERO);
            }
        }
        let after = whole_reads(&mut c).await;
        let (most_open, most_times) = opens(&log, from);
        assert_eq!(most_open, 1, "files open at once (two whole reads side by side open two)");
        assert_eq!(after - before, 2, "the reread, then one more for the presses while it ran ({before} -> {after})");
        assert_eq!(most_times, 2, "each file read once by each of the two whole reads");
        c.close();
    }
}

// ---- G3-S1 and G3-S2: what counts toward G2-S3's world_unreadable, and what clears it -----------

#[cfg(windows)]
pub(crate) mod g3_s {
    use super::*;

    fn sid() -> String {
        let o = std::process::Command::new("whoami").args(["/user", "/fo", "csv", "/nh"]).output().unwrap();
        let s = String::from_utf8_lossy(&o.stdout).to_string();
        s.trim().rsplit(',').next().unwrap().trim_matches('"').to_string()
    }

    /// `elements/zone` denied to this user (reading it fails a whole read) until dropped.
    pub struct Denied {
        dir: PathBuf,
        who: String,
        on: bool,
    }
    impl Denied {
        pub fn new(dir: &Path) -> Denied {
            let who = format!("*{}", sid());
            let inherit = if dir.is_dir() { "(OI)(CI)" } else { "" };
            let o = std::process::Command::new("icacls").arg(dir).args(["/deny", &format!("{who}:{inherit}(RX)")]).output().unwrap();
            assert!(o.status.success(), "icacls: {}", String::from_utf8_lossy(&o.stdout));
            Denied { dir: dir.to_path_buf(), who, on: true }
        }
        pub fn give_back(&mut self) {
            if std::mem::take(&mut self.on) {
                let _ = std::process::Command::new("icacls").arg(&self.dir).args(["/remove:d", &self.who]).output();
            }
        }
    }
    /// The last file a whole read comes to. Denied, the read fails late: a denied folder fails it at once,
    /// at the listing, and nothing can wait on it.
    pub fn read_last(world: &Path) -> PathBuf {
        let zones = world.join("elements").join("zone");
        std::fs::read_dir(zones).unwrap().map(|e| e.unwrap().path()).max().unwrap()
    }
    impl Drop for Denied {
        fn drop(&mut self) {
            self.give_back();
        }
    }

    pub async fn unreadable(c: &mut Control, wid: &str) -> Option<Value> {
        let p = c.call("ow/problems", json!({"world": wid})).await;
        p["problems"].as_array().unwrap().iter().find(|l| l["reason"] == "world_unreadable" && l["cleared_at"].is_null()).cloned()
    }

    /// A first hold whose whole read fails says the folder could not be read, never that there is no world in
    /// it: the window tries it again by itself, and it is held once it reads.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_first_hold_that_cannot_be_read_is_no_folder_without_a_world() {
        let rig = Rig::with("g3s0", Some(Ask::Always), |_, _| {});
        let world = rig.world("world");
        let mut c = rig.control().await;
        let mut denied = Denied::new(&world.join("elements").join("zone"));
        let r = c.raw("ow/hold", json!({"folder": world.display().to_string()})).await;
        assert_eq!(r["error"]["data"]["code"], "unreadable", "{r}");
        denied.give_back();
        let w = c.hold(&world).await;
        assert!(w["id"].is_string(), "{w}");
        c.close();
    }

    /// G3-S1. A whole read that fails with two files snapshots waiting on it (each file held open a
    /// moment, so the read lasts while two edits settle): one failure, not three. The problem is not
    /// raised before the third whole read, and is raised once three have failed in a row.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn files_snapshots_failing_with_their_whole_read_are_not_counted() {
        let rig = Rig::with("g3s1", Some(Ask::Always), |sw, _| sw.hold_open_ms = Some(3));
        let world = rig.world("world");
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let wid = w["id"].as_str().unwrap().to_string();
        let chars = world.join("elements").join("character");
        let mut denied = Denied::new(&read_last(&world));
        let before = whole_reads(&mut c).await;
        c.call("ow/reread", json!({"world": wid})).await;
        tokio::time::sleep(Duration::from_millis(300)).await;
        edit(&chars.join("admiral-fluffington--61946b54.json"), "Admiral Fluffington", "Admiral Fluffington Again");
        tokio::time::sleep(Duration::from_millis(150)).await;
        edit(&chars.join("admiral-splashworth--4265e24c.json"), "Admiral Splashworth", "Admiral Splashworth Again");
        let mut raised = None;
        for _ in 0..900 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let n = whole_reads(&mut c).await - before;
            if let Some(p) = unreadable(&mut c, &wid).await {
                assert!(n >= 3, "world_unreadable raised after {n} whole read(s), not three failed in a row");
                raised = Some(p);
                break;
            }
        }
        assert!(raised.is_some(), "world_unreadable after three failed whole reads");
        denied.give_back();
        c.close();
    }

    /// G3-S2. With `elements/zone` denied for good and the problem raised, an edit to another file is
    /// read and served (a files snapshot succeeds), and the problem stays; the folder given back, the
    /// next whole read that succeeds clears it.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn only_a_whole_read_clears_world_unreadable() {
        let rig = Rig::new("g3s2", Some(Ask::Always));
        let world = rig.world("world");
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let wid = w["id"].as_str().unwrap().to_string();
        let mut denied = Denied::new(&world.join("elements").join("zone"));
        c.call("ow/reread", json!({"world": wid})).await;
        let mut raised = false;
        for _ in 0..100 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if unreadable(&mut c, &wid).await.is_some() {
                raised = true;
                break;
            }
        }
        assert!(raised, "world_unreadable after three failed whole reads");
        // the next try is 4 s after the third failure: the edit's files snapshot runs alone
        edit(&world.join("elements").join("character").join("admiral-fluffington--61946b54.json"), "Admiral Fluffington", "Admiral Fluffington Again");
        tokio::time::sleep(Duration::from_millis(1500)).await;
        let rec = record_text(&mut c, &wid).await;
        assert!(rec.contains("Admiral Fluffington Again"), "the edit was read: {rec}");
        assert!(unreadable(&mut c, &wid).await.is_some(), "a files snapshot that succeeds leaves world_unreadable standing");
        denied.give_back();
        let mut cleared = false;
        for _ in 0..200 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if unreadable(&mut c, &wid).await.is_none() {
                cleared = true;
                break;
            }
        }
        assert!(cleared, "the next whole read that succeeds clears it");
        c.close();
    }
}

// ---- G3-N1: a later world_unreadable with a detail replaces one without --------------------------

#[cfg(windows)]
mod g3_n1 {
    use super::g3_s::{unreadable, Denied};
    use super::*;

    /// G2-S3's problem raised (detail null, `elements/zone` denied); then the folder stops being a
    /// world (`world.json` no longer JSON) and is read again: the standing problem now says why
    /// (`worldFault`), on a line of its own.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_detail_replaces_a_null_world_unreadable() {
        let rig = Rig::new("g3n1", Some(Ask::Always));
        let world = rig.world("world");
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let wid = w["id"].as_str().unwrap().to_string();
        let mut denied = Denied::new(&world.join("elements").join("zone"));
        c.call("ow/reread", json!({"world": wid})).await;
        let mut raised = None;
        for _ in 0..100 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if let Some(p) = unreadable(&mut c, &wid).await {
                raised = Some(p);
                break;
            }
        }
        let p = raised.expect("world_unreadable after three failed whole reads");
        assert!(p["detail"].is_null(), "{p}");
        std::fs::write(world.join("world.json"), b"{ not json").unwrap();
        denied.give_back();
        tokio::time::sleep(Duration::from_millis(800)).await;
        c.call("ow/reread", json!({"world": wid})).await;
        let mut found = None;
        for _ in 0..100 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let s = c.call("ow/worlds", json!({})).await;
            if s["worlds"][0]["state"] == "unreadable" {
                if let Some(p) = unreadable(&mut c, &wid).await {
                    if !p["detail"].is_null() {
                        found = Some(p);
                        break;
                    }
                }
            }
        }
        if found.is_none() {
            let s = c.call("ow/worlds", json!({})).await;
            let pr = c.call("ow/problems", json!({"world": wid})).await;
            panic!("a standing world_unreadable with a detail; standing: {:?}; worlds {s}; problems {pr}", standing(&rig));
        }
        let p = found.unwrap();
        assert_eq!(p["detail"], json!({"worldFault": "not_json"}), "{p}");
        c.close();
    }

    fn standing(rig: &Rig) -> Vec<String> {
        rig.svc.lock().problems.iter().map(|p| format!("{} {:?}", p.reason, p.path)).collect()
    }
}

// ---- G3-N2: no attach is sent with no time left -------------------------------------------------

mod g3_n2 {
    use super::*;
    use crate::bridge;
    use crate::door::{read_line, BoxConn, Connector};
    use crate::tests_anywhere::TOKEN;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::Arc;
    use tokio::io::{AsyncWriteExt, BufReader};
    use tokio::sync::mpsc;

    /// The real door, behind a proxy whose first open takes `first` and which counts every
    /// `ow/attach` the bridge sends, on every link.
    fn counting_door(inner: Connector, first: Duration, attaches: Arc<AtomicU32>) -> Connector {
        let opens = Arc::new(AtomicU32::new(0));
        Arc::new(move || {
            let (inner, attaches, opens) = (inner.clone(), attaches.clone(), opens.clone());
            Box::pin(async move {
                if opens.fetch_add(1, Ordering::SeqCst) == 0 {
                    tokio::time::sleep(first).await;
                }
                let svc = inner().await?;
                let (mine, theirs) = tokio::io::duplex(1 << 20);
                let (br, mut bw) = tokio::io::split(theirs);
                let (mut sr, mut sw) = tokio::io::split(svc);
                tokio::spawn(async move {
                    let mut reader = BufReader::new(br);
                    let mut buf = Vec::new();
                    while read_line(&mut reader, &mut buf).await.is_ok() {
                        if let Ok(v) = serde_json::from_slice::<Value>(&buf) {
                            if v["method"] == "ow/attach" {
                                attaches.fetch_add(1, Ordering::SeqCst);
                            }
                        }
                        buf.push(b'\n');
                        if sw.write_all(&buf).await.is_err() {
                            break;
                        }
                    }
                });
                // every answer 20 ms late (tokio's timer is coarser than a zero wait, and the
                // stand-in answers within it)
                tokio::spawn(async move {
                    let mut reader = BufReader::new(&mut sr);
                    let mut buf = Vec::new();
                    while read_line(&mut reader, &mut buf).await.is_ok() {
                        tokio::time::sleep(Duration::from_millis(20)).await;
                        buf.push(b'\n');
                        if bw.write_all(&buf).await.is_err() {
                            break;
                        }
                    }
                });
                Ok(Box::new(mine) as BoxConn)
            })
        })
    }

    /// The bridge's first look opens the door only after its 5 s are spent (the proxy holds the
    /// open 5.3 s). Before the fix it still said hello with a fresh 5 s and then sent an attach with
    /// no time left, which the service took and the bridge did not count, so the next call attached
    /// again on the same link. After it, no attach goes without time left, and one attach serves.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn no_attach_is_sent_with_no_time_left() {
        let rig = Rig::new("g3n2", Some(Ask::Always));
        let world = rig.world("world");
        let mut c = rig.control().await;
        c.hold(&world).await;
        let attaches = Arc::new(AtomicU32::new(0));
        let (mut input, bin) = tokio::io::duplex(1 << 20);
        let (bout, output) = tokio::io::duplex(1 << 20);
        let opts = bridge::Opts {
            connect: counting_door(rig.stand.connector(), Duration::from_millis(5300), attaches.clone()),
            token: Arc::new(|| Some(TOKEN.to_string())),
            kept_stopped: Arc::new(|| false),
            launch: Arc::new(|| false),
            version: crate::VERSION.into(),
            look_every: Duration::from_millis(200),
            deadline: Duration::from_secs(20),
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
        // the first look has the slow open; the name comes while it waits
        tokio::time::sleep(Duration::from_millis(300)).await;
        let init = json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "g3n2", "version": "1"}}}).to_string() + "\n";
        input.write_all(init.as_bytes()).await.unwrap();
        // past the slow first open, and the looks after it
        tokio::time::sleep(Duration::from_millis(7000)).await;
        let call = json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "list_worlds", "arguments": {}}}).to_string() + "\n";
        input.write_all(call.as_bytes()).await.unwrap();
        let v = loop {
            let v = tokio::time::timeout(Duration::from_secs(30), rx.recv()).await.expect("an answer").expect("open");
            if v["id"] == json!(2) {
                break v;
            }
        };
        assert_ne!(v["result"]["isError"], json!(true), "the call: {v}");
        let rec = c.call("ow/record", json!({"limit": 500})).await.to_string();
        assert_eq!(attaches.load(Ordering::SeqCst), 1, "one attach, none sent with no time left; record: {rec}");
        c.close();
    }
}
