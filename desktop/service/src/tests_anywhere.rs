//! The checks that run anywhere (spec §6): the bridge and the service talking over the stand-in
//! for the pipe, with the real Node child and the SDK. S1, S9, S10.
//!
//! The Node child is `OW_TEST_NODE` (default: the build's fetched node.exe, else `node` on the
//! path) and the glue `OW_TEST_GLUE` (default: out/glue/onlyworlds-service.mjs).

use crate::bridge;
use crate::door::stand_in::{self, StandIn};
use crate::door::{read_line, Sender};
use crate::kept::Kept;
use crate::service::{conn, Boot, Service, Svc};
use crate::switches::{Ask, Switches};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncWriteExt, BufReader, DuplexStream};
use tokio::sync::mpsc;

fn service_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

pub fn fixtures() -> PathBuf {
    service_dir().join("test").join("fixtures")
}

pub fn child_paths() {
    let node = std::env::var_os("OW_TEST_NODE").map(PathBuf::from).unwrap_or_else(|| {
        let p = service_dir().join("out").join("node-cache").join("v26.14.0").join("node.exe");
        if p.exists() {
            p
        } else {
            PathBuf::from("node")
        }
    });
    let glue = std::env::var_os("OW_TEST_GLUE").map(PathBuf::from).unwrap_or_else(|| service_dir().join("out").join("glue").join("onlyworlds-service.mjs"));
    assert!(glue.exists(), "the glue is not built: run `node scripts/bundle-glue.mjs` (npm test does)");
    crate::paths::set_child_paths(node, glue);
}

static N: AtomicU64 = AtomicU64::new(0);

pub fn temp(name: &str) -> PathBuf {
    let base = std::env::var_os("TEMP").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    let d = base.join("ow-anywhere").join(format!("{name}-{}-{}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

pub fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for e in std::fs::read_dir(from).unwrap() {
        let e = e.unwrap();
        let t = to.join(e.file_name());
        if e.file_type().unwrap().is_dir() {
            copy_dir(&e.path(), &t);
        } else {
            std::fs::copy(e.path(), t).unwrap();
        }
    }
}

pub const TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

pub struct Rig {
    pub svc: Svc,
    pub stand: StandIn,
    pub dir: PathBuf,
}

impl Rig {
    pub fn new(name: &str, ask: Option<Ask>) -> Rig {
        Rig::with(name, ask, |_, _| {})
    }

    /// A rig whose switches a check sets further (`f` is given them and the rig's folder).
    pub fn with(name: &str, ask: Option<Ask>, f: impl FnOnce(&mut Switches, &Path)) -> Rig {
        child_paths();
        let dir = temp(name);
        let data = dir.join("data");
        std::fs::create_dir_all(&data).unwrap();
        let mut sw = Switches { no_tray: true, ask: Some(ask.unwrap_or(Ask::Wait)), data_dir: Some(data.clone()), ..Default::default() };
        f(&mut sw, &dir);
        let kept = Kept::new(data.clone(), &sw);
        let (qtx, _qrx) = mpsc::unbounded_channel();
        std::mem::forget(_qrx);
        let svc = Service::new(Boot { kept, sw, token: TOKEN.as_bytes().to_vec(), data_dir: data }, qtx);
        let (stand, mut rx) = stand_in::new();
        let s2 = svc.clone();
        tokio::spawn(async move {
            while let Some(c) = rx.recv().await {
                tokio::spawn(conn::handle(s2.clone(), c));
            }
        });
        svc.start_worlds();
        Rig { svc, stand, dir }
    }

    pub fn world(&self, name: &str) -> PathBuf {
        let w = self.dir.join(name);
        copy_dir(&fixtures().join("practice-world"), &w);
        w
    }

    pub async fn control(&self) -> Control {
        Control::open(&self.stand).await
    }

    pub fn bridge(&self) -> Mcp {
        Mcp::start(&self.stand)
    }
}

/// A control client on the door.
pub struct Control {
    sender: Sender,
    rx: mpsc::UnboundedReceiver<Value>,
    pub events: mpsc::UnboundedReceiver<Value>,
    id: u64,
}

impl Control {
    pub async fn open(stand: &StandIn) -> Control {
        let conn = (stand.connector())().await.ok().unwrap();
        let (r, w) = tokio::io::split(conn);
        let (sender, _t) = Sender::spawn(w);
        let (tx, rx) = mpsc::unbounded_channel();
        let (etx, events) = mpsc::unbounded_channel();
        tokio::spawn(async move {
            let mut reader = BufReader::new(r);
            let mut buf = Vec::new();
            while read_line(&mut reader, &mut buf).await.is_ok() {
                let v: Value = serde_json::from_slice(&buf).unwrap();
                if v.get("method") == Some(&json!("ow/event")) {
                    let _ = etx.send(v["params"].clone());
                } else {
                    let _ = tx.send(v);
                }
            }
        });
        let mut c = Control { sender, rx, events, id: 0 };
        let h = c.raw("ow/hello", json!({"token": TOKEN, "role": "control", "pid": 1})).await;
        assert!(h.get("result").is_some(), "hello: {h}");
        c
    }
    /// Sends a request and returns its id; `wait_id` waits for its answer.
    pub fn send(&mut self, method: &str, params: Value) -> u64 {
        self.id += 1;
        self.sender.send(json!({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params}).to_string());
        self.id
    }
    pub async fn wait_id(&mut self, id: u64) -> Value {
        loop {
            let v = tokio::time::timeout(Duration::from_secs(60), self.rx.recv()).await.expect("answer in time").expect("open");
            if v["id"] == json!(id) {
                return v;
            }
        }
    }
    pub async fn raw(&mut self, method: &str, params: Value) -> Value {
        self.id += 1;
        let id = self.id;
        self.sender.send(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}).to_string());
        loop {
            let v = tokio::time::timeout(Duration::from_secs(60), self.rx.recv()).await.expect("answer in time").expect("open");
            if v["id"] == json!(id) {
                return v;
            }
        }
    }
    pub async fn call(&mut self, method: &str, params: Value) -> Value {
        let v = self.raw(method, params).await;
        assert!(v.get("result").is_some(), "{method}: {v}");
        v["result"].clone()
    }
    pub async fn hold(&mut self, folder: &Path) -> Value {
        self.call("ow/hold", json!({"folder": folder.display().to_string()})).await["world"].clone()
    }
    /// Waits for an event the predicate takes.
    pub async fn event(&mut self, f: impl Fn(&Value) -> bool) -> Value {
        loop {
            let v = tokio::time::timeout(Duration::from_secs(30), self.events.recv()).await.expect("event in time").expect("open");
            if f(&v) {
                return v;
            }
        }
    }
    pub fn close(self) {
        self.sender.close();
    }
    /// Waits until every held world is ready (a hold that adds a folder reads every world again).
    pub async fn all_ready(&mut self) {
        for _ in 0..600 {
            let w = self.call("ow/worlds", json!({})).await;
            if w["worlds"].as_array().unwrap().iter().all(|w| w["state"] == "ready") {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("worlds not ready");
    }
}

/// An AI app's side of the bridge: MCP over the bridge's standard input and output.
pub struct Mcp {
    input: DuplexStream,
    rx: mpsc::UnboundedReceiver<Value>,
    pub raw_out: Arc<std::sync::Mutex<Vec<String>>>,
    id: u64,
    /// Answers that came before they were waited for.
    early: std::collections::HashMap<String, Value>,
}

impl Mcp {
    pub fn start(stand: &StandIn) -> Mcp {
        Mcp::start_as(stand, crate::VERSION)
    }
    /// A bridge of the given version (the bundle job's B5: an old bridge is one of another version).
    pub fn start_as(stand: &StandIn, version: &str) -> Mcp {
        let (input, bin) = tokio::io::duplex(1 << 22);
        let (bout, output) = tokio::io::duplex(1 << 22);
        let opts = bridge::Opts {
            connect: stand.connector(),
            token: Arc::new(|| Some(TOKEN.to_string())),
            kept_stopped: Arc::new(|| false),
            launch: Arc::new(|| false),
            version: version.into(),
            look_every: Duration::from_millis(500),
            deadline: bridge::CALL_DEADLINE,
        };
        tokio::spawn(bridge::run(bin, bout, opts));
        let (tx, rx) = mpsc::unbounded_channel();
        let raw_out = Arc::new(std::sync::Mutex::new(vec![]));
        let r2 = raw_out.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(output);
            let mut buf = Vec::new();
            while read_line(&mut reader, &mut buf).await.is_ok() {
                let s = String::from_utf8_lossy(&buf).into_owned();
                r2.lock().unwrap().push(s.clone());
                if let Ok(v) = serde_json::from_str::<Value>(&s) {
                    let _ = tx.send(v);
                }
            }
        });
        Mcp { input, rx, raw_out, id: 0, early: Default::default() }
    }
    pub async fn send_bytes(&mut self, line: &[u8]) {
        self.input.write_all(line).await.unwrap();
        self.input.write_all(b"\n").await.unwrap();
    }
    /// An answer that came before it was waited for, by its id as JSON text (`"null"` included).
    pub fn early(&self, id: &str) -> Option<&Value> {
        self.early.get(id)
    }
    pub async fn send_raw(&mut self, line: &str) {
        self.input.write_all(line.as_bytes()).await.unwrap();
        self.input.write_all(b"\n").await.unwrap();
    }
    pub async fn request(&mut self, method: &str, params: Value) -> Value {
        self.id += 1;
        let id = self.id;
        let line = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}).to_string();
        self.send_raw(&line).await;
        self.answer(id).await
    }
    pub async fn answer(&mut self, id: u64) -> Value {
        if let Some(v) = self.early.remove(&json!(id).to_string()) {
            return v;
        }
        loop {
            let Ok(v) = tokio::time::timeout(Duration::from_secs(60), self.rx.recv()).await else {
                let out = self.raw_out.lock().unwrap();
                let tail: Vec<String> = out.iter().rev().take(5).map(|s| s.chars().take(200).collect()).collect();
                panic!("no answer to {id} in time; {} lines out, the last: {tail:#?}", out.len());
            };
            let v = v.expect("open");
            if v["id"] == json!(id) {
                return v;
            }
            self.early.insert(v["id"].to_string(), v);

        }
    }
    pub fn next_id(&mut self) -> u64 {
        self.id += 1;
        self.id
    }
    pub async fn init(&mut self, name: &str) {
        let r = self.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": name, "version": "1.0"}})).await;
        assert_eq!(r["result"]["serverInfo"]["name"], "onlyworlds-local");
    }
    pub async fn tool(&mut self, name: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": name, "arguments": args})).await
    }
}

pub fn current_meta(name: Option<&str>) -> Value {
    let mut m = json!({"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {}});
    if let Some(n) = name {
        m["io.modelcontextprotocol/clientInfo"] = json!({"name": n, "version": "2.0"});
    }
    m
}

/// Equal as JSON values; a text that is itself JSON is compared as the value it holds (S1).
pub fn json_eq(a: &Value, b: &Value, path: &str) -> Result<(), String> {
    match (a, b) {
        (Value::String(x), Value::String(y)) => {
            if x == y {
                return Ok(());
            }
            match (serde_json::from_str::<Value>(x), serde_json::from_str::<Value>(y)) {
                (Ok(px), Ok(py)) => json_eq(&px, &py, &format!("{path}<json>")),
                _ => Err(format!("{path}: {:.120} != {:.120}", x, y)),
            }
        }
        (Value::Array(x), Value::Array(y)) => {
            if x.len() != y.len() {
                return Err(format!("{path}: length {} != {}", x.len(), y.len()));
            }
            for (i, (p, q)) in x.iter().zip(y).enumerate() {
                json_eq(p, q, &format!("{path}[{i}]"))?;
            }
            Ok(())
        }
        (Value::Object(x), Value::Object(y)) => {
            let mut kx: Vec<&String> = x.keys().collect();
            let mut ky: Vec<&String> = y.keys().collect();
            kx.sort();
            ky.sort();
            if kx != ky {
                return Err(format!("{path}: keys {kx:?} != {ky:?}"));
            }
            for k in kx {
                json_eq(&x[k], &y[k], &format!("{path}.{k}"))?;
            }
            Ok(())
        }
        (Value::Number(x), Value::Number(y)) => {
            if x == y || x.as_f64() == y.as_f64() {
                Ok(())
            } else {
                Err(format!("{path}: {x} != {y}"))
            }
        }
        _ => {
            if a == b {
                Ok(())
            } else {
                Err(format!("{path}: {a} != {b}"))
            }
        }
    }
}

/// Runs every call of s1-calls.json through the bridge in one form; the differences, by label.
pub async fn run_s1(mcp: &mut Mcp, current: bool) -> Vec<String> {
    run_s1_with(mcp, current, "s1-calls.json").await
}

/// The same against another key in the fixtures (the bundle job's B11: the 4.227.1 control).
pub async fn run_s1_with(mcp: &mut Mcp, current: bool, key: &str) -> Vec<String> {
    let file: Value = serde_json::from_str(&std::fs::read_to_string(fixtures().join(key)).unwrap()).unwrap();
    let mut bad = vec![];
    for call in file["calls"].as_array().unwrap() {
        let label = call["label"].as_str().unwrap();
        let method = call["method"].as_str().unwrap();
        let mut params = call["params"].clone();
        if current {
            params["_meta"] = current_meta(Some("s1"));
        }
        let got = mcp.request(method, params).await;
        let want = if let Some(e) = call.get("error") {
            let mut code = e["code"].as_i64().unwrap();
            if code == 0 {
                code = -32603;
            }
            if current && code == -32002 {
                code = -32602;
            }
            json!({"error": {"code": code, "message": e["message"]}})
        } else {
            let mut a = call["answer"].clone();
            if current {
                a["resultType"] = json!("complete");
                // the owner's answer on O-S3: the revision's cacheable results carry these two
                if crate::bridge::CACHEABLE.contains(&method) {
                    a["ttlMs"] = json!(0);
                    a["cacheScope"] = json!("private");
                }
            }
            json!({"result": a})
        };
        let got = if let Some(e) = got.get("error") {
            json!({"error": {"code": e["code"], "message": e["message"]}})
        } else {
            json!({"result": got["result"]})
        };
        if let Err(d) = json_eq(&got, &want, "$") {
            bad.push(format!("{label}: {d}"));
        }
    }
    bad
}

#[cfg(test)]
mod s1 {
    use super::*;

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn s1_both_forms_through_the_bridge() {
        let rig = Rig::new("s1", Some(Ask::Always));
        let w = rig.world("practice");
        let mut c = rig.control().await;
        let world = c.hold(&w).await;
        assert_eq!(world["state"], "ready", "{world}");
        let mut older = rig.bridge();
        older.init("s1").await;
        let bad = run_s1(&mut older, false).await;
        assert!(bad.is_empty(), "older form: {} calls differ:\n{}", bad.len(), bad.join("\n"));
        let mut current = rig.bridge();
        let bad = run_s1(&mut current, true).await;
        assert!(bad.is_empty(), "current form: {} calls differ:\n{}", bad.len(), bad.join("\n"));
        // standard output held only MCP messages, in both forms
        for m in [&older, &current] {
            for l in m.raw_out.lock().unwrap().iter() {
                let v: Value = serde_json::from_str(l).expect("every line is JSON");
                assert_eq!(v["jsonrpc"], "2.0");
            }
        }
    }
}

#[cfg(test)]
mod s9 {
    //! The question is asked, kept and reset as written (§2j).
    use super::*;

    async fn setup(name: &str) -> (Rig, Control, String) {
        let rig = Rig::new(name, Some(Ask::Wait));
        let w = rig.world("world");
        let mut c = rig.control().await;
        let world = c.hold(&w).await;
        let id = world["id"].as_str().unwrap().to_string();
        c.call("ow/subscribe", json!({"asks": true})).await;
        (rig, c, id)
    }

    fn deadline_in(ms: u64) -> String {
        crate::util::iso(std::time::SystemTime::now() + Duration::from_millis(ms))
    }

    /// A bridge-side door client, so a test can give a call a short deadline.
    struct Att {
        sender: Sender,
        rx: mpsc::UnboundedReceiver<Value>,
        id: u64,
        pub attachment: String,
    }
    impl Att {
        async fn open(stand: &StandIn, name: Option<&str>) -> Att {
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
            let mut a = Att { sender, rx, id: 0, attachment: String::new() };
            a.req("ow/hello", json!({"token": TOKEN, "role": "bridge", "pid": 7})).await;
            let r = a.req("ow/attach", json!({"client": {"name": name, "title": null, "version": "1"}})).await;
            a.attachment = r["result"]["attachment"].as_str().unwrap().to_string();
            a
        }
        fn send(&mut self, method: &str, params: Value) -> u64 {
            self.id += 1;
            self.sender.send(json!({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params}).to_string());
            self.id
        }
        async fn wait(&mut self, id: u64) -> Value {
            loop {
                let v = tokio::time::timeout(Duration::from_secs(60), self.rx.recv()).await.expect("in time").expect("open");
                if v["id"] == json!(id) {
                    return v;
                }
            }
        }
        async fn req(&mut self, method: &str, params: Value) -> Value {
            let id = self.send(method, params);
            self.wait(id).await
        }
        fn call(&mut self, tool: &str, args: Value, ms: u64) -> u64 {
            self.send("ow/call", json!({"tool": tool, "arguments": args, "deadline": deadline_in(ms)}))
        }
        fn close(self) {
            self.sender.close();
        }
    }

    fn text(v: &Value) -> String {
        v["result"]["content"][0]["text"].as_str().unwrap_or("").to_string()
    }
    fn is_answer(v: &Value) -> bool {
        v["result"]["isError"] == json!(false)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn an_unasked_name_is_asked_and_allow_reaches_only_those_connected() {
        let (rig, mut c, id) = setup("s9-allow").await;
        let mut a1 = Att::open(&rig.stand, Some("app")).await;
        let q1 = a1.call("count_elements", json!({}), 20_000);
        let q = c.event(|e| e["kind"] == "question" && e.get("question").is_some()).await;
        let qid = q["question"]["id"].as_str().unwrap().to_string();
        assert_eq!(q["question"]["name"], "app");
        assert_eq!(q["question"]["world"], json!(id));
        // a second attachment of that name joins before the answer: the answer reaches it
        let mut a2 = Att::open(&rig.stand, Some("app")).await;
        c.call("ow/answer", json!({"question": qid, "answer": "allow"})).await;
        assert!(is_answer(&a1.wait(q1).await));
        let r = a2.call("count_elements", json!({}), 5_000);
        assert!(is_answer(&a2.wait(r).await), "connected at the answer: allowed");
        // one that connects after it is asked again (planted fault: an Allow that reaches a later attachment)
        let mut a3 = Att::open(&rig.stand, Some("app")).await;
        let r = a3.call("count_elements", json!({}), 1_500);
        let v = a3.wait(r).await;
        assert!(text(&v).starts_with("OnlyWorlds is asking the person"), "{v}");
        // a name compared exactly: "App" is another name
        let mut a4 = Att::open(&rig.stand, Some("App")).await;
        let r = a4.call("count_elements", json!({}), 1_500);
        assert!(text(&a4.wait(r).await).starts_with("OnlyWorlds is asking"));
        a1.close();
        a2.close();
        a3.close();
        a4.close();
        c.close();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn not_now_and_a_late_allow_read_nothing() {
        let (rig, mut c, _id) = setup("s9-notnow").await;
        let mut a = Att::open(&rig.stand, Some("x")).await;
        // still waiting at its deadline: the asking sentence
        let r = a.call("count_elements", json!({}), 1_200);
        let v = a.wait(r).await;
        assert!(text(&v).starts_with("OnlyWorlds is asking the person at this computer whether x may read Practice."), "{v}");
        // an Allow that comes after reads nothing for it: the line stays refused
        let qs = c.call("ow/subscribe", json!({"asks": true})).await;
        let qid = qs["questions"][0]["id"].as_str().unwrap().to_string();
        c.call("ow/answer", json!({"question": qid, "answer": "not_now"})).await;
        let r = a.call("count_elements", json!({}), 5_000);
        let v = a.wait(r).await;
        assert_eq!(text(&v), "The person answered Not now: x may not read Practice in this session. Nothing was read.");
        // reconnecting asks again
        a.close();
        let mut b = Att::open(&rig.stand, Some("x")).await;
        let r = b.call("count_elements", json!({}), 1_200);
        assert!(text(&b.wait(r).await).starts_with("OnlyWorlds is asking"));
        let rec = c.call("ow/record", json!({"limit": 500, "world": _id})).await;
        let reads: Vec<&Value> = rec["lines"].as_array().unwrap().iter().filter(|l| l["kind"] == "read").collect();
        assert!(reads.iter().all(|l| l["answered"]["refused"] == json!(true)), "nothing was read");
        b.close();
        c.close();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn always_holds_across_a_restart_and_a_reset_asks_again() {
        let (rig, mut c, id) = setup("s9-always").await;
        let mut a = Att::open(&rig.stand, Some("keeper")).await;
        let r = a.call("count_elements", json!({}), 20_000);
        let q = c.event(|e| e["kind"] == "question" && e.get("question").is_some()).await;
        c.call("ow/answer", json!({"question": q["question"]["id"], "answer": "always"})).await;
        assert!(is_answer(&a.wait(r).await));
        let list = c.call("ow/allow/list", json!({})).await;
        assert_eq!(list["always"], json!([{"name": "keeper", "world": id}]));
        // written before it was answered: a new service on the same data folder has it
        let kept: Value = serde_json::from_slice(&std::fs::read(rig.dir.join("data").join(crate::paths::ALLOW)).unwrap()).unwrap();
        assert_eq!(kept["always"][0]["name"], "keeper");
        // reset: a reading attachment is asked again at its next call
        c.call("ow/allow/reset", json!({"name": "keeper"})).await;
        let r = a.call("count_elements", json!({}), 1_200);
        assert!(text(&a.wait(r).await).starts_with("OnlyWorlds is asking"));
        a.close();
        c.close();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn schema_tools_and_list_worlds_never_ask() {
        let (rig, mut c, id) = setup("s9-schema").await;
        let mut a = Att::open(&rig.stand, Some("y")).await;
        for (tool, args) in [
            ("list_element_types", json!({})),
            ("get_element_schema", json!({"type": "character"})),
            ("search_schema", json!({"query": "loc"})),
            ("list_worlds", json!({})),
            ("list_worlds", json!({"world": id})),
            ("get_element_schema", json!({"type": "pin", "world": id})),
        ] {
            let r = a.call(tool, args, 5_000);
            let v = a.wait(r).await;
            // the tool layer's answer or its own refusal; never the asking sentence
            assert!(v.get("result").is_some() && !text(&v).starts_with("OnlyWorlds is asking"), "{tool}: {v}");
        }
        let s = c.call("ow/subscribe", json!({"asks": true})).await;
        assert_eq!(s["questions"], json!([]));
        a.close();
        c.close();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn no_world_with_two_held_is_the_tool_layers_or_the_services_own() {
        let (rig, mut c, _id) = setup("s9-two").await;
        // a second world: the practice world with another id
        let w2 = rig.dir.join("world2");
        copy_dir(&fixtures().join("practice-world"), &w2);
        let wj = w2.join("world.json");
        let t = std::fs::read_to_string(&wj).unwrap().replace("a3eae04c-a454-45e0-8243-905466cde460", "b3eae04c-a454-45e0-8243-905466cde461");
        std::fs::write(&wj, t).unwrap();
        let second = c.hold(&w2).await;
        assert_eq!(second["state"], "ready", "{second}");
        c.all_ready().await;
        let mut a = Att::open(&rig.stand, Some("z")).await;
        let r = a.call("count_elements", json!({}), 5_000);
        let v = a.wait(r).await;
        assert!(text(&v).contains("More than one world is served here"), "the tool layer's refusal: {v}");
        let s = c.call("ow/subscribe", json!({"asks": true})).await;
        assert_eq!(s["questions"], json!([]), "nobody is asked");
        // one of them unreadable: the service's own sentence, and nothing read
        std::fs::write(&wj, "{ not json").unwrap();
        c.event(|e| e["kind"] == "world" && e["world"]["state"] == "unreadable").await;
        let r = a.call("count_elements", json!({}), 5_000);
        let v = a.wait(r).await;
        assert!(text(&v).starts_with("OnlyWorlds holds more than one world on this computer"), "{v}");
        a.close();
        c.close();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn an_answer_for_one_world_is_not_for_another_and_questions_close() {
        let (rig, mut c, id) = setup("s9-other").await;
        let w2 = rig.dir.join("world2");
        copy_dir(&fixtures().join("practice-world"), &w2);
        let wj = w2.join("world.json");
        let id2 = "c3eae04c-a454-45e0-8243-905466cde462";
        std::fs::write(&wj, std::fs::read_to_string(&wj).unwrap().replace("a3eae04c-a454-45e0-8243-905466cde460", id2)).unwrap();
        c.hold(&w2).await;
        c.all_ready().await;
        let mut a = Att::open(&rig.stand, Some("w")).await;
        let r = a.call("count_elements", json!({"world": id}), 20_000);
        let q = c.event(|e| e["kind"] == "question" && e.get("question").is_some()).await;
        c.call("ow/answer", json!({"question": q["question"]["id"], "answer": "allow"})).await;
        assert!(is_answer(&a.wait(r).await));
        let r = a.call("count_elements", json!({"world": id2}), 1_200);
        assert!(text(&a.wait(r).await).starts_with("OnlyWorlds is asking"), "the other world is asked for");
        // the question's attachments all gone: it closes
        let qid = c.call("ow/subscribe", json!({"asks": true})).await["questions"][0]["id"].clone();
        a.close();
        let closed = c.event(|e| e["kind"] == "question" && e.get("closed") == Some(&qid)).await;
        assert_eq!(closed["closed"], qid);
        assert_eq!(closed["answer"], Value::Null);
        c.close();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_late_subscriber_is_told_and_a_leaving_one_hands_asking_back() {
        let rig = Rig::new("s9-hand", Some(Ask::Allow));
        let w = rig.world("world");
        let mut c = rig.control().await;
        c.hold(&w).await;
        c.call("ow/subscribe", json!({"asks": true})).await;
        let mut a = Att::open(&rig.stand, Some("v")).await;
        let r = a.call("count_elements", json!({}), 30_000);
        c.event(|e| e["kind"] == "question" && e.get("question").is_some()).await;
        // a control client that subscribes while it is open is told of it
        let mut d = rig.control().await;
        let s = d.call("ow/subscribe", json!({"asks": false})).await;
        assert_eq!(s["questions"].as_array().unwrap().len(), 1);
        // the one showing questions leaves: the service asks itself (here, the test switch answers)
        c.close();
        let v = a.wait(r).await;
        assert!(is_answer(&v), "{v}");
        let ev = d.event(|e| e["kind"] == "question" && e.get("closed").is_some()).await;
        assert_eq!(ev["answer"], "allow");
        a.close();
        d.close();
    }

    /// The owner's runs, O-N3: Claude Desktop's second connection, its local agent mode, is shown
    /// `Claude (agent mode)`, and stays its own name for the allow list.
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn claude_desktops_agent_mode_is_shown_by_its_own_name() {
        let (rig, mut c, id) = setup("o-n3-agent").await;
        // Claude itself allowed always: that does not reach the agent mode
        let mut a = Att::open(&rig.stand, Some("claude-ai")).await;
        let r = a.call("count_elements", json!({}), 20_000);
        let q = c.event(|e| e["kind"] == "question" && e.get("question").is_some()).await;
        assert_eq!(q["question"]["shown"], "Claude");
        c.call("ow/answer", json!({"question": q["question"]["id"], "answer": "always"})).await;
        assert!(is_answer(&a.wait(r).await));
        let mut b = Att::open(&rig.stand, Some("local-agent-mode-onlyworlds-local")).await;
        let r = b.call("count_elements", json!({}), 20_000);
        let q = c.event(|e| e["kind"] == "question" && e.get("question").is_some()).await;
        assert_eq!(q["question"]["shown"], "Claude (agent mode)");
        assert_eq!(q["question"]["name"], "local-agent-mode-onlyworlds-local");
        let qid = q["question"]["id"].as_str().unwrap().to_string();
        {
            let core = rig.svc.lock();
            let qq = core.questions.iter().find(|x| x.id == qid).unwrap();
            let words = crate::service::question_words(&core, qq);
            assert_eq!(words.main, "Claude (agent mode) wants to read Practice. Nothing has been read yet.");
            assert!(words.content.starts_with("It named itself “local-agent-mode-onlyworlds-local 1” when it connected"), "{}", words.content);
            assert_eq!(words.allow_always.as_deref(), Some("Allow always for Claude (agent mode)"));
        }
        // a call that meets the open question is told by the shown name
        let r2 = b.call("count_elements", json!({}), 1_200);
        assert!(text(&b.wait(r2).await).starts_with("OnlyWorlds is asking the person at this computer whether Claude (agent mode)"));
        c.call("ow/answer", json!({"question": qid, "answer": "allow"})).await;
        assert!(is_answer(&b.wait(r).await));
        let list = c.call("ow/allow/list", json!({})).await;
        assert_eq!(list["always"], json!([{"name": "claude-ai", "world": id}]));
        let rec = c.call("ow/record", json!({"limit": 500})).await;
        let conn: Vec<&Value> = rec["lines"].as_array().unwrap().iter().filter(|l| l["kind"] == "connection" && l["name"] == "local-agent-mode-onlyworlds-local").collect();
        assert!(!conn.is_empty(), "{rec}");
        assert!(conn.iter().all(|l| l["shown"] == "Claude (agent mode)"), "{conn:?}");
        a.close();
        b.close();
        c.close();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn unnamed_is_its_own_name_and_never_always() {
        let (rig, mut c, _id) = setup("s9-unnamed").await;
        let mut a = Att::open(&rig.stand, None).await;
        let r = a.call("count_elements", json!({}), 20_000);
        let q = c.event(|e| e["kind"] == "question" && e.get("question").is_some()).await;
        assert_eq!(q["question"]["shown"], "An unnamed program");
        let bad = c.raw("ow/answer", json!({"question": q["question"]["id"], "answer": "always"})).await;
        assert_eq!(bad["error"]["data"]["code"], "bad_request");
        c.call("ow/answer", json!({"question": q["question"]["id"], "answer": "allow"})).await;
        assert!(is_answer(&a.wait(r).await));
        // another unnamed attachment is asked for itself
        let mut b = Att::open(&rig.stand, None).await;
        let r = b.call("count_elements", json!({}), 1_200);
        assert!(text(&b.wait(r).await).starts_with("OnlyWorlds is asking the person at this computer whether An unnamed program"));
        a.close();
        b.close();
        c.close();
    }
}

#[cfg(test)]
mod s10 {
    //! The record says what happened (§2k).
    use super::*;

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn every_call_is_one_line_completed_under_its_number_and_subscribers_add_up() {
        let rig = Rig::new("s10", Some(Ask::Always));
        let w = rig.world("world");
        let mut c = rig.control().await;
        let id = c.hold(&w).await["id"].as_str().unwrap().to_string();
        let sub = c.call("ow/subscribe", json!({"asks": false})).await;
        let last = sub["last"].as_u64().unwrap();
        let mut m = rig.bridge();
        m.init("recorder").await;
        // many calls arriving together lose no line
        let mut ids = vec![];
        for i in 0..40 {
            let id = m.next_id();
            let tool = if i % 2 == 0 { "list_elements" } else { "get_element" };
            let args = if i % 2 == 0 { json!({"type": "event", "limit": 3}) } else { json!({"type": "event", "id": "01a19e63-0a34-7473-920d-fb8cc3b6bd6f"}) };
            m.send_raw(&json!({"jsonrpc": "2.0", "id": id, "method": "tools/call", "params": {"name": tool, "arguments": args}}).to_string()).await;
            ids.push(id);
        }
        for id in &ids {
            let v = m.answer(*id).await;
            assert_eq!(v["result"]["isError"], json!(false), "{v}");
        }
        // reading back
        let rec = c.call("ow/record", json!({"world": id, "limit": 500})).await;
        let lines = rec["lines"].as_array().unwrap();
        let reads: Vec<&Value> = lines.iter().filter(|l| l["kind"] == "read").collect();
        assert_eq!(reads.len(), 40, "every call is one line");
        for l in &reads {
            let a = &l["answered"];
            assert!(a.is_object(), "completed: {l}");
            assert_eq!(l["world"], json!(id));
            if l["tool"] == "list_elements" {
                assert_eq!(a["elements"], 3);
                assert_eq!(a["names"].as_array().unwrap().len(), 3);
            } else {
                assert_eq!(a["elements"], 1);
                assert_eq!(a["names"].as_array().unwrap().len(), 1);
            }
        }
        // a subscriber's lines and updates, in order, add up to what reading back gives
        let mut seen: std::collections::BTreeMap<u64, Value> = Default::default();
        let mut order_ok = true;
        let mut updated: std::collections::HashSet<u64> = Default::default();
        let want: std::collections::BTreeMap<u64, Value> = lines.iter().filter(|l| l["n"].as_u64().unwrap() > last).map(|l| (l["n"].as_u64().unwrap(), l.clone())).collect();
        while seen.len() < want.len() || updated.len() < reads.len() {
            let e = tokio::time::timeout(Duration::from_secs(10), c.events.recv()).await.expect("events").unwrap();
            if e["kind"] != "record" {
                continue;
            }
            let n = e["line"]["n"].as_u64().unwrap();
            if seen.contains_key(&n) {
                updated.insert(n);
            } else if seen.keys().next_back().map(|k| *k > n).unwrap_or(false) {
                order_ok = false;
            }
            seen.insert(n, e["line"].clone());
        }
        assert!(order_ok, "new lines come in their order");
        for (n, l) in &want {
            json_eq(&seen[n], l, &format!("line {n}")).unwrap();
        }
        c.close();
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_call_in_flight_is_unanswered_and_a_changed_file_is_one_line() {
        let rig = Rig::new("s10b", Some(Ask::Wait));
        let w = rig.world("world");
        let mut c = rig.control().await;
        let id = c.hold(&w).await["id"].as_str().unwrap().to_string();
        c.call("ow/subscribe", json!({"asks": true})).await;
        let mut m = rig.bridge();
        m.init("slow").await;
        let call = m.next_id();
        m.send_raw(&json!({"jsonrpc": "2.0", "id": call, "method": "tools/call", "params": {"name": "count_elements", "arguments": {}}}).to_string()).await;
        c.event(|e| e["kind"] == "question" && e.get("question").is_some()).await;
        let rec = c.call("ow/record", json!({"world": id})).await;
        let read = rec["lines"].as_array().unwrap().iter().find(|l| l["kind"] == "read").unwrap().clone();
        assert_eq!(read["answered"], Value::Null, "in flight: unanswered");
        // a changed file is one line, naming no writer
        #[cfg(windows)]
        {
            let f = w.join("elements").join("event");
            let file = std::fs::read_dir(&f).unwrap().next().unwrap().unwrap().path();
            let t = std::fs::read_to_string(&file).unwrap();
            std::fs::write(&file, t.replacen("\"name\": \"", "\"name\": \"Renamed ", 1)).unwrap();
            let ev = c.event(|e| e["kind"] == "record" && e["line"]["kind"] == "change").await;
            let l = &ev["line"];
            assert_eq!(l["what"], "changed");
            assert!(l["element"]["name"].as_str().unwrap().starts_with("Renamed "));
            let keys: Vec<&String> = l.as_object().unwrap().keys().collect();
            assert_eq!(keys, vec!["n", "at", "world", "kind", "path", "what", "element"], "no writer named");
            tokio::time::sleep(Duration::from_millis(1500)).await;
            let rec = c.call("ow/record", json!({"world": id, "limit": 500})).await;
            let changes = rec["lines"].as_array().unwrap().iter().filter(|l| l["kind"] == "change").count();
            assert_eq!(changes, 1, "one file changed: one line");
        }
        c.close();
    }
}
