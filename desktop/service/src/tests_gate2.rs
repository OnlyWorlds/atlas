//! The checks for gate 2's findings (G2-…, and the partly open D-S1 and P-S3) that run over the
//! stand-in pipe with the real Node child, as `tests_gate1` does. Each is named after its finding.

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

// ---- G2-M1: a junction to a volume GUID path, and a mount point, are never read through ----------

#[cfg(windows)]
mod g2_m1 {
    use super::*;

    const REL: &str = "elements/character/admiral-fluffington--61946b54.json";
    const OUTSIDE: &str = "OUTSIDE-THE-HELD-FOLDER";

    fn win(p: &Path) -> String {
        p.display().to_string()
    }

    /// The volume GUID path of the volume `p` is on (`\\?\Volume{…}\`), as `mountvol` gives it.
    fn volume_of(p: &Path) -> String {
        let s = win(p);
        let root = format!("{}\\", &s[..2]);
        let o = std::process::Command::new("mountvol").args([&root, "/L"]).output().unwrap();
        let v = String::from_utf8_lossy(&o.stdout).trim().to_string();
        assert!(v.starts_with(r"\\?\Volume{") && v.ends_with('\\'), "mountvol {root} /L: {v}");
        v
    }

    /// `p` spelled through its volume's GUID path (`\\?\Volume{…}\rest`).
    fn by_volume(p: &Path) -> String {
        let s = win(p);
        format!("{}{}", volume_of(p), &s[3..])
    }

    fn junction(link: &Path, target: &str) {
        let s = std::process::Command::new("cmd").args(["/d", "/c", "mklink", "/J", &win(link), target]).output().unwrap();
        assert!(s.status.success(), "mklink /J: {}", String::from_utf8_lossy(&s.stdout));
    }

    /// The junctions a test made, removed when it is dropped: on every way out, a failure and a panic
    /// included (the owner's rulings after the runner's first run, 1). Each is removed as the link
    /// alone (`remove_dir`, RemoveDirectoryW on the junction), never by walking it: one is a junction
    /// to a volume's root.
    struct Links(Vec<PathBuf>);

    impl Links {
        fn make(&mut self, link: &Path, target: &str) {
            junction(link, target);
            self.0.push(link.to_path_buf());
        }
        /// One taken away before the end (the test puts the folder back in its place).
        fn remove(&mut self, link: &Path) {
            std::fs::remove_dir(link).unwrap();
            self.0.retain(|l| l != link);
        }
        /// Every link still held, each removed as the link alone; a line for each that would not go
        /// (code gate 3, note 1), which is left in place, a link.
        fn remove_all(&mut self) -> Vec<String> {
            let mut said = vec![];
            for l in self.0.drain(..) {
                if let Err(e) = std::fs::remove_dir(&l) {
                    said.push(format!(
                        "g2_m1: the junction {} could not be removed as a link ({e}); it is left in place: remove it alone (rmdir on the link), never by walking it",
                        l.display()
                    ));
                }
            }
            said
        }
    }

    impl Drop for Links {
        fn drop(&mut self) {
            // on standard error, where cargo shows it beside the test's own failure (code gate 3, note 1)
            for line in self.remove_all() {
                eprintln!("{line}");
            }
        }
    }

    /// Code gate 3, note 1: a link the guard could not remove is said, by name, never passed over.
    #[test]
    fn g3_n1_a_link_the_guard_could_not_remove_is_said() {
        let gone = crate::tests_anywhere::temp("g3n1").join("no-link-here");
        let mut links = Links(vec![gone.clone()]);
        let said = links.remove_all();
        assert_eq!(said.len(), 1, "{said:?}");
        assert!(said[0].contains(&gone.display().to_string()), "{said:?}");
    }

    fn outside_body(world: &Path) -> String {
        let orig = std::fs::read_to_string(world.join(REL.replace('/', "\\"))).unwrap();
        let mut v: Value = serde_json::from_str(&orig).unwrap();
        v["name"] = json!(OUTSIDE);
        v["description"] = json!(format!("{OUTSIDE} body"));
        serde_json::to_string_pretty(&v).unwrap()
    }

    /// The glue's files read alone, under Node's permission switches with only the world granted
    /// (as gate 2 ran it): a junction to `\\?\Volume{…}\…\outside` in place of `elements/character`,
    /// and a mount point (a junction to the volume's root) inside `elements`, each `gone`, the outside
    /// text in no set and no report.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_files_read_follows_no_volume_junction_or_mount_point() {
        crate::tests_anywhere::child_paths();
        // the folders by their final paths, as the service gives them to the child (the runner's first
        // run, R3: there TEMP is spelled with 8.3 short names, and a folder given so made every file
        // read `gone`, the plants below included, for that reason alone)
        let final_of = |p: &Path| crate::paths::plain(&std::fs::canonicalize(p).unwrap());
        let dir = final_of(&crate::tests_anywhere::temp("g2m1-glue"));
        let world = dir.join("world");
        crate::tests_anywhere::copy_dir(&crate::tests_anywhere::fixtures().join("practice-world"), &world);
        let outside = dir.join("outside");
        let outchars = outside.join("character");
        std::fs::create_dir_all(&outchars).unwrap();
        let body = outside_body(&world);
        std::fs::write(outchars.join("admiral-fluffington--61946b54.json"), &body).unwrap();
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
        // every junction this test makes, removed on every way out: declared after `dir` and `child`,
        // so dropped before them (Rust drops locals in reverse order), and each junction goes before
        // the child is ended
        let mut links = Links(vec![]);
        let folder = win(&world);
        let r = child.ask("whole", json!({"set": 1, "folder": folder})).await.unwrap();
        assert!(r["paths"].as_array().unwrap().iter().any(|p| p == REL));

        // 1. a junction to a volume GUID path in place of a folder on the file's path
        let chars = world.join("elements").join("character");
        std::fs::rename(&chars, world.join("elements").join("character-moved")).unwrap();
        links.make(&chars, &by_volume(&outchars));
        // the plant is made: read through the junction by this process, the outside text is there
        // (else the machine cannot make it, and the check says so and skips: never green on a plant
        // it did not make)
        if !std::fs::read_to_string(world.join(REL.replace('/', "\\"))).map(|t| t.contains(OUTSIDE)).unwrap_or(false) {
            eprintln!("skipped: a junction to a volume GUID path cannot be read through on this machine, so the plant is not made");
            child.end();
            return;
        }
        let r = child.ask("files", json!({"set": 2, "base": 1, "folder": folder, "paths": [REL]})).await.unwrap();
        let c = child.ask("client", json!({"set": 2, "client": 2})).await.unwrap();
        assert_eq!(r["results"][REL], "gone", "a file under a volume GUID junction is not read: {}", r["results"]);
        assert!(!c.to_string().contains(OUTSIDE), "the outside text reached the report: {c}");
        links.remove(&chars);
        std::fs::rename(world.join("elements").join("character-moved"), &chars).unwrap();

        // 2. a mount point (a junction to the volume's root) inside the world, and a path through it
        //    to the outside file (the files read takes the paths it is given)
        let mnt = world.join("elements").join("mnt");
        links.make(&mnt, &volume_of(&world));
        let through = format!("elements/mnt/{}", win(&outchars.join("admiral-fluffington--61946b54.json"))[3..].replace('\\', "/"));
        // the plant is made: the outside file read through the mount point by this process
        if !std::fs::read_to_string(world.join(through.replace('/', "\\"))).map(|t| t.contains(OUTSIDE)).unwrap_or(false) {
            eprintln!("skipped: the volume's root cannot be read through a junction on this machine, so the mount point plant is not made");
            child.end();
            return;
        }
        // a failure planted here by the bundle's check (b00-junction-guard): with the mount point made,
        // the test fails, and nothing of it may be left a link (the owner's rulings after the runner's
        // first run, 1)
        if std::env::var_os("OW_TEST_G2M1_FAIL").is_some() {
            panic!("planted failure (OW_TEST_G2M1_FAIL), with the mount point made");
        }
        let r = child.ask("files", json!({"set": 3, "base": 1, "folder": folder, "paths": [through]})).await.unwrap();
        assert_eq!(r["results"][&through], "gone", "a file through a mount point is not read: {}", r["results"]);
        let c = child.ask("client", json!({"set": 3, "client": 3})).await.unwrap();
        assert!(!c.to_string().contains(OUTSIDE), "the outside text reached the report: {c}");
        // the files read still reads a plain file
        let r = child.ask("files", json!({"set": 4, "base": 1, "folder": folder, "paths": [REL]})).await.unwrap();
        assert_eq!(r["results"][REL], "read", "{}", r["results"]);
        child.end();
        links.remove(&mnt);
    }

    /// End to end, as gate 2 ran it: a file written in place, and 120 ms later its folder swapped for
    /// a junction to the outside folder spelled by its volume GUID path; the outside text never
    /// reaches an answer or a record line.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_volume_junction_swapped_in_is_never_read_through() {
        let rig = Rig::new("g2m1", Some(Ask::Always));
        let world = rig.world("world");
        let outside = rig.dir.join("outside");
        let outchars = outside.join("character");
        std::fs::create_dir_all(&outchars).unwrap();
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let wid = w["id"].as_str().unwrap().to_string();
        let mut a = Door::open(&rig.stand, Some("g2m1")).await;
        let r = a.call("search_elements", json!({"query": "Snoot"}), 20_000);
        assert!(text(&a.wait(r).await).contains("Captain Snoot"));

        let other = world.join("elements").join("character").join("captain-snoot--aa57f1b4.json");
        let snoot = std::fs::read_to_string(&other).unwrap();
        // every file of the folder, outside, with the outside text in Snoot's
        for e in std::fs::read_dir(world.join("elements").join("character")).unwrap() {
            let e = e.unwrap();
            std::fs::copy(e.path(), outchars.join(e.file_name())).unwrap();
        }
        std::fs::write(outchars.join("captain-snoot--aa57f1b4.json"), snoot.replace("Captain Snoot", OUTSIDE)).unwrap();
        std::fs::write(&other, snoot.replace("Captain Snoot", "Captain Snoot Again")).unwrap();
        tokio::time::sleep(Duration::from_millis(120)).await;
        let chars = world.join("elements").join("character");
        std::fs::rename(&chars, world.join("elements").join("moved")).unwrap();
        let mut links = Links(vec![]);
        links.make(&chars, &by_volume(&outchars));
        for _ in 0..30 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let r = a.call("search_elements", json!({"query": "Snoot"}), 20_000);
            let v = a.wait(r).await;
            assert!(!v.to_string().contains(OUTSIDE), "read through a volume junction: {v}");
        }
        let rec = c.call("ow/record", json!({"world": wid, "limit": 500})).await.to_string();
        assert!(!rec.contains(OUTSIDE), "a record line holds the outside text");
        links.remove(&chars);
        a.close();
        c.close();
    }
}

// ---- G2-M2: a link attempt cut at its outer bound leaves no attach mark behind ------------------

mod g2_m2 {
    use super::*;
    use crate::bridge;
    use crate::door::{read_line, BoxConn, ConnectError, Connector};
    use crate::tests_anywhere::TOKEN;
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncWriteExt, BufReader};
    use tokio::sync::mpsc;

    /// The real service's door, behind a proxy that holds back the answers to the first link's
    /// `ow/hello` by `hello` and its first `ow/attach` by `attach`, and refuses every connection
    /// until `open` is set.
    pub fn slow_door(inner: Connector, open: Arc<AtomicBool>, hello: Duration, attach: Duration) -> Connector {
        let links = Arc::new(AtomicU32::new(0));
        Arc::new(move || {
            let (inner, open, links) = (inner.clone(), open.clone(), links.clone());
            Box::pin(async move {
                if !open.load(Ordering::SeqCst) {
                    return Err(ConnectError::NotRunning);
                }
                let first = links.fetch_add(1, Ordering::SeqCst) == 0;
                let svc = inner().await?;
                let (mine, theirs) = tokio::io::duplex(1 << 20);
                let (br, mut bw) = tokio::io::split(theirs);
                let (sr, mut sw) = tokio::io::split(svc);
                let methods: Arc<Mutex<HashMap<String, String>>> = Arc::default();
                let m2 = methods.clone();
                tokio::spawn(async move {
                    let mut reader = BufReader::new(br);
                    let mut buf = Vec::new();
                    while read_line(&mut reader, &mut buf).await.is_ok() {
                        if let Ok(v) = serde_json::from_slice::<Value>(&buf) {
                            if let Some(m) = v["method"].as_str() {
                                m2.lock().unwrap().insert(v["id"].to_string(), m.to_string());
                            }
                        }
                        buf.push(b'\n');
                        if sw.write_all(&buf).await.is_err() {
                            break;
                        }
                    }
                });
                let (tx, mut rx) = mpsc::unbounded_channel::<Vec<u8>>();
                tokio::spawn(async move {
                    while let Some(l) = rx.recv().await {
                        if bw.write_all(&l).await.is_err() {
                            break;
                        }
                    }
                });
                tokio::spawn(async move {
                    let mut reader = BufReader::new(sr);
                    let mut buf = Vec::new();
                    let (mut hello_held, mut attach_held) = (false, false);
                    while read_line(&mut reader, &mut buf).await.is_ok() {
                        let v: Value = serde_json::from_slice(&buf).unwrap_or(Value::Null);
                        let m = methods.lock().unwrap().get(&v["id"].to_string()).cloned();
                        let mut line = buf.clone();
                        line.push(b'\n');
                        // held in order: a later answer waits behind a held one
                        if first && !hello_held && m.as_deref() == Some("ow/hello") {
                            hello_held = true;
                            tokio::time::sleep(hello).await;
                        }
                        if first && !attach_held && m.as_deref() == Some("ow/attach") {
                            attach_held = true;
                            tokio::time::sleep(attach).await;
                        }
                        let _ = tx.send(line);
                    }
                });
                Ok(Box::new(mine) as BoxConn)
            })
        })
    }

    /// The background look for the door (`try_link`, 5 s at most) meets a hello and an attach
    /// each answered 3 s late: together past the look's bound. A call after it is answered from
    /// the world, not `lost` (the attach mark left set kept every later attach from being sent).
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_link_cut_in_its_attach_does_not_block_every_later_call() {
        let rig = Rig::new("g2m2", Some(Ask::Always));
        let world = rig.world("world");
        let mut c = rig.control().await;
        c.hold(&world).await;
        let open = Arc::new(AtomicBool::new(false));
        let (mut input, bin) = tokio::io::duplex(1 << 20);
        let (bout, output) = tokio::io::duplex(1 << 20);
        let opts = bridge::Opts {
            connect: slow_door(rig.stand.connector(), open.clone(), Duration::from_millis(3000), Duration::from_millis(3000)),
            token: Arc::new(|| Some(TOKEN.to_string())),
            kept_stopped: Arc::new(|| false),
            launch: Arc::new(|| false),
            version: crate::VERSION.into(),
            look_every: Duration::from_millis(200),
            deadline: Duration::from_secs(12),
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
        let init = json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "g2m2", "version": "1"}}}).to_string() + "\n";
        input.write_all(init.as_bytes()).await.unwrap();
        // the first looks find no door; then the background look links, slowly
        tokio::time::sleep(Duration::from_millis(1000)).await;
        open.store(true, Ordering::SeqCst);
        // past the look's 5 s bound and the late attach answer
        tokio::time::sleep(Duration::from_millis(7000)).await;
        let call = json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "list_worlds", "arguments": {}}}).to_string() + "\n";
        input.write_all(call.as_bytes()).await.unwrap();
        let v = loop {
            let v = tokio::time::timeout(Duration::from_secs(30), rx.recv()).await.expect("an answer").expect("open");
            if v["id"] == json!(2) {
                break v;
            }
        };
        assert_ne!(v["result"]["isError"], json!(true), "the call after a cut link: {v}");
        c.close();
    }
}

// ---- G2-S1: a cancel that comes in the same write as its call ----------------------------------

mod g2_s1 {
    use super::*;

    /// 40 pairs of a call and its cancel in one write, to a stopped service (each call would be
    /// answered `stopped` at once): no cancelled call is answered.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_cancel_in_the_same_write_as_its_call_is_never_lost() {
        let rig = Rig::new("g2s1", Some(Ask::Always));
        let mut c = rig.control().await;
        c.call("ow/stop", json!({})).await;
        let mut mcp = rig.bridge();
        mcp.init("g2s1").await;
        let first = mcp.tool("list_worlds", json!({})).await;
        assert!(first.to_string().contains("stopped") || first["result"]["isError"] == json!(true), "{first}");
        let mut blob = String::new();
        let mut ids = vec![];
        for _ in 0..40 {
            let id = mcp.next_id();
            ids.push(id);
            blob += &json!({"jsonrpc": "2.0", "id": id, "method": "tools/call", "params": {"name": "list_worlds", "arguments": {}}}).to_string();
            blob += "\n";
            blob += &json!({"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": id}}).to_string();
            blob += "\n";
        }
        mcp.send_bytes(blob.trim_end().as_bytes()).await;
        let p = mcp.request("ping", json!({})).await;
        assert!(p.get("result").is_some());
        tokio::time::sleep(Duration::from_millis(2000)).await;
        let out = mcp.raw_out.lock().unwrap().clone();
        let answered: Vec<u64> = out
            .iter()
            .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            .filter_map(|v| v["id"].as_u64())
            .filter(|i| ids.contains(i))
            .collect();
        assert!(answered.is_empty(), "cancelled calls answered: {answered:?}");
        c.close();
    }
}

// ---- G2-S2: a moved call and a later allow reset ------------------------------------------------

mod g2_s2 {
    use super::*;

    /// As P-M1's check: `alpha` allowed always, the world kept `reading`, a call from `alpha` waits,
    /// a request names `beta` (the call moves with alpha's decision). Then alpha's Allow always is
    /// reset: the moved call no longer carries it, and asks (as `beta`) before it reads.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_reset_reaches_a_moved_call() {
        let rig = Rig::with("g2s2", Some(Ask::Wait), |sw, _| sw.slow_snapshot_ms = Some(3000));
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
        a = Door::open(&rig.stand, Some("alpha")).await;
        let waiting = a.call("count_elements", json!({}), 20_000);
        tokio::time::sleep(Duration::from_millis(300)).await;
        a.attach(Some("beta")).await;
        let reset = c.call("ow/allow/reset", json!({"name": "alpha"})).await;
        assert!(reset.get("error").is_none(), "{reset}");
        // the world becomes ready; the moved call asks rather than reading under the reset decision
        let q = c.event(|e| e["kind"] == "question" && e.get("question").is_some()).await;
        assert_eq!(q["question"]["name"], "beta", "{q}");
        assert!(a.wait_for(waiting, 300).await.is_none(), "the moved call read before it was asked");
        c.call("ow/answer", json!({"question": q["question"]["id"], "answer": "not_now"})).await;
        let v = a.wait(waiting).await;
        assert_eq!(v["result"]["isError"], json!(true), "Not now: {v}");
        a.close();
        c.close();
    }
}

// ---- G2-S3: a whole read that keeps failing is said --------------------------------------------

#[cfg(windows)]
mod g2_s3 {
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
    async fn unreadable(c: &mut Control, wid: &str) -> Option<Value> {
        let p = c.call("ow/problems", json!({"world": wid})).await;
        p["problems"].as_array().unwrap().iter().find(|l| l["reason"] == "world_unreadable" && l["cleared_at"].is_null()).cloned()
    }

    /// `elements/zone` denied across a reread and the tries after it (1 s, then 2 s, 4 s apart):
    /// after the third failure in a row `world_unreadable` is raised, detail null, the world still
    /// `ready`; the folder given back, the next whole read that succeeds clears it.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn three_failed_whole_reads_in_a_row_raise_world_unreadable() {
        let rig = Rig::new("g2s3", Some(Ask::Always));
        let world = rig.world("world");
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let wid = w["id"].as_str().unwrap().to_string();
        let zone = world.join("elements").join("zone");
        let who = format!("*{}", sid());
        icacls(&zone, &["/deny", &format!("{who}:(OI)(CI)(RX)")]);
        c.call("ow/reread", json!({"world": wid})).await;
        // failures at about 0, 1 and 3 s
        let mut raised = None;
        for _ in 0..80 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if let Some(p) = unreadable(&mut c, &wid).await {
                raised = Some(p);
                break;
            }
        }
        let give_back = |z: &Path| icacls(z, &["/remove:d", &who]);
        let Some(p) = raised else {
            give_back(&zone);
            panic!("no world_unreadable after three failed whole reads in a row");
        };
        assert!(p["detail"].is_null(), "{p}");
        let s = c.call("ow/worlds", json!({})).await;
        assert_eq!(s["worlds"][0]["state"], "ready", "{s}");
        give_back(&zone);
        // the next try (4 s, then 8 s apart at most) succeeds and clears it
        let mut cleared = false;
        for _ in 0..200 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if unreadable(&mut c, &wid).await.is_none() {
                cleared = true;
                break;
            }
        }
        assert!(cleared, "world_unreadable cleared by the next whole read that succeeds");
        c.close();
    }
}

// ---- D-S1 (partly): a hold that takes a missing world's place drops the old path's grant ---------

#[cfg(windows)]
mod d_s1_partly {
    use super::*;

    fn grants(rig: &Rig) -> Vec<String> {
        let c = rig.svc.lock();
        c.node.as_ref().map(|n| n.grants.iter().map(|g| g.display().to_string().to_lowercase()).collect()).unwrap_or_default()
    }
    fn final_of(p: &Path) -> String {
        crate::paths::plain(&std::fs::canonicalize(p).unwrap()).display().to_string().to_lowercase()
    }
    pub async fn state(c: &mut Control) -> String {
        c.call("ow/worlds", json!({})).await["worlds"][0]["state"].as_str().unwrap_or("").to_string()
    }

    /// A held world's folder goes away (`missing`); the same world held from another folder takes
    /// its place; the child keeps no grant for the old path.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_hold_in_a_missing_worlds_place_drops_the_old_grant() {
        let rig = Rig::new("g2ds1", Some(Ask::Always));
        let world = rig.world("world");
        let old = final_of(&world);
        let mut c = rig.control().await;
        c.hold(&world).await;
        c.all_ready().await;
        assert!(grants(&rig).contains(&old));
        std::fs::rename(&world, rig.dir.join("away")).unwrap();
        let mut missing = false;
        for _ in 0..100 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if state(&mut c).await == "missing" {
                missing = true;
                break;
            }
        }
        assert!(missing, "the world is missing once its folder is gone");
        let again = rig.world("again");
        let w = c.hold(&again).await;
        assert!(w.get("id").is_some(), "{w}");
        let worlds = c.call("ow/worlds", json!({})).await;
        assert_eq!(worlds["worlds"].as_array().unwrap().len(), 1, "it took the missing world's place: {worlds}");
        let g = grants(&rig);
        assert!(!g.contains(&old), "the missing world's old path is still granted: {g:?}");
        assert!(g.contains(&final_of(&again)), "{g:?}");
        // read again under the new child, and ready
        c.all_ready().await;
        c.close();
    }
}

// ---- P-S3 (partly): drop's write-back of the allow list ----------------------------------------

mod p_s3_partly {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    /// On any exit (a panic included), releases every pause for good (`go-all`, kept.rs): a save
    /// held at a pause would otherwise keep a runtime worker in its loop and the test's shutdown
    /// waiting on it forever (50 minutes on the runner on 2026-12-09, no message).
    struct ReleaseAll(PathBuf);
    impl Drop for ReleaseAll {
        fn drop(&mut self) {
            let _ = std::fs::write(self.0.join("go-all"), b"");
        }
    }

    /// The test's bound, on a thread of its own (a hang can hold every runtime worker, and with them
    /// tokio's timers): at 90 s it releases every pause and says the stage; at 150 s it ends the test
    /// run with the stage named. The runner hung here twice more on 2026-12-10 after the first fix.
    struct Watchdog {
        done: Arc<AtomicBool>,
        stage: Arc<std::sync::Mutex<&'static str>>,
    }
    impl Watchdog {
        fn new(data: PathBuf) -> Self {
            let done = Arc::new(AtomicBool::new(false));
            let stage = Arc::new(std::sync::Mutex::new("start"));
            let (d, s) = (done.clone(), stage.clone());
            std::thread::spawn(move || {
                for tick in 1..=150u32 {
                    std::thread::sleep(Duration::from_secs(1));
                    if d.load(Ordering::SeqCst) {
                        return;
                    }
                    if tick == 90 {
                        eprintln!("p_s3_partly: 90 s at stage '{}': every pause released (go-all)", s.lock().unwrap());
                        let _ = std::fs::write(data.join("go-all"), b"");
                    }
                }
                eprintln!("p_s3_partly: 150 s at stage '{}': the test run ends here", s.lock().unwrap());
                std::process::exit(101);
            });
            Watchdog { done, stage }
        }
        fn at(&self, stage: &'static str) {
            *self.stage.lock().unwrap() = stage;
        }
    }
    impl Drop for Watchdog {
        fn drop(&mut self) {
            self.done.store(true, Ordering::SeqCst);
        }
    }

    /// A drop whose allow list is written (this world's Allow always taken out) and whose held list
    /// then cannot be written, nor the allow list put back (each file's copy cannot be made: a
    /// folder stands where it goes). The drop answers `write_failed`, the world stays held with its
    /// Allow always; and once the data folder takes it, the allow list on disk holds it again.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_failed_write_back_is_written_again() {
        let rig = Rig::with("ps3p", Some(Ask::Always), |sw, _| sw.pause = vec!["state-swapped".into()]);
        let data = rig.dir.join("data");
        let _release_all = ReleaseAll(data.clone());
        let dog = Watchdog::new(data.clone());
        let go = data.join("go-state-swapped");
        // every save goes on at once until the check holds one
        let release = Arc::new(AtomicBool::new(true));
        // each write of the release file after the first is a save that went through a pause
        let written = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        // on a thread of its own, never a runtime task: a save held at a pause blocks the runtime
        // worker it runs on (kept.rs sleeps there), and a releaser that needed a free worker, as
        // tokio's timers do, could wait on the very saves it should release (the runner, 2026-12-10)
        let stop = Arc::new(AtomicBool::new(false));
        let (r2, g2, w2, s2) = (release.clone(), go.clone(), written.clone(), stop.clone());
        let releaser = std::thread::spawn(move || {
            while !s2.load(Ordering::SeqCst) {
                if r2.load(Ordering::SeqCst) && !g2.exists() {
                    let _ = std::fs::write(&g2, b"");
                    w2.fetch_add(1, Ordering::SeqCst);
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        });
        struct Stop(Arc<AtomicBool>);
        impl Drop for Stop {
            fn drop(&mut self) {
                self.0.store(true, Ordering::SeqCst);
            }
        }
        let _stop = Stop(stop);
        let world = rig.world("world");
        dog.at("hold");
        let mut c = rig.control().await;
        let w = c.hold(&world).await;
        let wid = w["id"].as_str().unwrap().to_string();
        dog.at("the first read");
        let mut a = Door::open(&rig.stand, Some("ps3p")).await;
        let r = a.call("count_elements", json!({}), 20_000);
        assert_eq!(a.wait(r).await["result"]["isError"], json!(false));
        let allow = || std::fs::read_to_string(data.join(crate::paths::ALLOW)).unwrap_or_default();
        assert!(allow().contains("ps3p"), "{}", allow());
        // hold the next save after its swap, once the saves the read set off are done: the release
        // file stands unconsumed for half a second (a save still coming would hold the state lock at
        // its pause, and the drop would wait on it; 2026-12-09)
        dog.at("waiting for the saves to go quiet");
        let (mut quiet, mut seen) = (0, written.load(Ordering::SeqCst));
        for _ in 0..500 {
            tokio::time::sleep(Duration::from_millis(20)).await;
            let now = written.load(Ordering::SeqCst);
            quiet = if now == seen && go.exists() { quiet + 1 } else { 0 };
            seen = now;
            if quiet >= 25 {
                break;
            }
        }
        assert!(quiet >= 25, "the saves after the read never went quiet");
        release.store(false, Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(100));
        let _ = std::fs::remove_file(&go);
        let mut c2 = rig.control().await;
        let wid2 = wid.clone();
        let dropping = tokio::spawn(async move {
            let v = c2.raw("ow/drop", json!({"world": wid2})).await;
            (v, c2)
        });
        // the drop's allow list (without the entry) is swapped in, and the save waits there
        dog.at("the drop's allow list");
        let mut held = false;
        for _ in 0..200 {
            // the test's own thread sleeps: a held save may hold the worker tokio's timer needs
            std::thread::sleep(Duration::from_millis(20));
            if !allow().contains("ps3p") {
                held = true;
                break;
            }
        }
        assert!(held, "the drop's allow list was written");
        let held_tmp = data.join(format!("{}.{}.tmp", crate::paths::HELD, std::process::id())); // the temporary file is this process's own (gate 1, B-S3)
        let allow_tmp = data.join(format!("{}.{}.tmp", crate::paths::ALLOW, std::process::id())); // the temporary file is this process's own (gate 1, B-S3)
        std::fs::create_dir_all(&held_tmp).unwrap();
        std::fs::create_dir_all(&allow_tmp).unwrap();
        // every pause goes on from here, not one: a single release file could free another save
        // waiting at the same point and leave the drop's held for good (the runner, 2026-12-10).
        // With the two folders standing, each later save of either list fails before its pause.
        release.store(true, Ordering::SeqCst);
        dog.at("the drop's answer");
        let (v, mut c2) = dropping.await.unwrap();
        assert_eq!(v["error"]["data"]["code"], "write_failed", "{v}");
        assert_eq!(c.call("ow/worlds", json!({})).await["worlds"].as_array().map(Vec::len), Some(1));
        assert!(c.call("ow/allow/list", json!({})).await.to_string().contains("ps3p"));
        // the data folder takes the allow list again: it is written back
        dog.at("the write-back");
        std::fs::remove_dir(&allow_tmp).unwrap();
        std::fs::remove_dir(&held_tmp).unwrap();
        let mut back = false;
        for _ in 0..100 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if allow().contains("ps3p") {
                back = true;
                break;
            }
        }
        drop(_stop);
        let _ = releaser.join();
        assert!(back, "the allow list on disk holds the world's Allow always again: {}", allow());
        a.close();
        c2.close();
        c.close();
    }
}

// ---- G2-N1: a missing held world blocks no unrelated hold --------------------------------------

#[cfg(windows)]
mod g2_n1 {
    use super::*;

    /// `…\world` held, then its folder renamed away (`missing`); another world at `…\world2` (its
    /// name begun by the missing one's) is held, not refused naming a folder that is not there.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_missing_world_is_left_out_of_the_spelling_check() {
        let rig = Rig::new("g2n1", Some(Ask::Always));
        let world = rig.world("world");
        let mut c = rig.control().await;
        c.hold(&world).await;
        c.all_ready().await;
        std::fs::rename(&world, rig.dir.join("away")).unwrap();
        let mut missing = false;
        for _ in 0..100 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            if super::d_s1_partly::state(&mut c).await == "missing" {
                missing = true;
                break;
            }
        }
        assert!(missing);
        let two = rig.world("world2");
        let wj = two.join("world.json");
        let mut v: Value = serde_json::from_str(&std::fs::read_to_string(&wj).unwrap()).unwrap();
        v["id"] = json!("cccccccc-0000-4000-8000-000000000002");
        std::fs::write(&wj, serde_json::to_string_pretty(&v).unwrap()).unwrap();
        let r = c.raw("ow/hold", json!({"folder": two.display().to_string()})).await;
        assert!(r.get("result").is_some(), "held beside a missing world: {r}");
        c.close();
    }
}

// ---- G2-N4: a call that times out on the turn lock while a link attaches ------------------------

mod g2_n4 {
    use super::*;
    use crate::bridge;
    use crate::door::read_line;
    use crate::tests_anywhere::TOKEN;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use tokio::io::{AsyncWriteExt, BufReader};
    use tokio::sync::mpsc;

    /// The link's first attach is answered 8 s late (the background look holds the turn for the
    /// 5 s it may wait); a call with a 3 s deadline waits on the turn and is told `starting`, not
    /// `lost`: the service is there, and the link is attaching.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_call_cut_on_the_turn_while_attaching_is_told_starting() {
        let rig = Rig::new("g2n4", Some(Ask::Always));
        let open = Arc::new(AtomicBool::new(false));
        let (mut input, bin) = tokio::io::duplex(1 << 20);
        let (bout, output) = tokio::io::duplex(1 << 20);
        let opts = bridge::Opts {
            connect: super::g2_m2::slow_door(rig.stand.connector(), open.clone(), Duration::ZERO, Duration::from_millis(8000)),
            token: Arc::new(|| Some(TOKEN.to_string())),
            kept_stopped: Arc::new(|| false),
            launch: Arc::new(|| false),
            version: crate::VERSION.into(),
            look_every: Duration::from_millis(200),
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
        let init = json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "g2n4", "version": "1"}}}).to_string() + "\n";
        input.write_all(init.as_bytes()).await.unwrap();
        tokio::time::sleep(Duration::from_millis(500)).await;
        open.store(true, Ordering::SeqCst);
        tokio::time::sleep(Duration::from_millis(600)).await;
        let call = json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "list_worlds", "arguments": {}}}).to_string() + "\n";
        input.write_all(call.as_bytes()).await.unwrap();
        let v = loop {
            let v = tokio::time::timeout(Duration::from_secs(20), rx.recv()).await.expect("an answer").expect("open");
            if v["id"] == json!(2) {
                break v;
            }
        };
        let starting = crate::sentences::S::Starting.text("", "");
        assert_eq!(v["result"]["content"][0]["text"], json!(starting), "{v}");
    }
}
