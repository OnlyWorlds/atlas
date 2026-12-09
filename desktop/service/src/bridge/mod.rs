//! The bridge (spec §2c): an AI app speaks MCP to it over standard input and output; it speaks the
//! door's own methods to the service. Written by hand, with no MCP library.
//!
//! It reads its input from its first moment; `initialize`, `server/discover`, `ping` and the lists
//! are answered from what the program carries, without the service. Only a tool call and a resource
//! read go through the door. Both forms of MCP are served side by side.

pub mod surrogate;

use crate::door::{read_line, BoxConn, ConnectError, Connector, Sender, MAX_LINE};
use crate::sentences::{self, S};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};
use tokio::io::{AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

pub const CURRENT: &str = "2026-07-28";
pub const OLDER: &[&str] = &["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/// One deadline for a call (§2c): 45 s from its arrival.
/// The methods whose current-form results the revision's schema makes cacheable (`CacheableResult`)
/// and the bridge answers or passes on; `server/discover` keeps its own values (the owner's answer
/// on O-S3, 2026-12-06).
pub const CACHEABLE: &[&str] = &["tools/list", "resources/list", "resources/templates/list", "resources/read"];
pub const CALL_DEADLINE: Duration = Duration::from_secs(45);
/// The bridge's own answer comes this long before the deadline, so it is in the app's hands by
/// then (gate 1, P-S1); the service answers 250 ms before it.
const ANSWER_MARGIN: Duration = Duration::from_millis(100);
const HELLO_WAIT: Duration = Duration::from_secs(5);
const ATTACH_WAIT: Duration = Duration::from_secs(10);
/// Less time left than this is none: a hello or an attach is not sent with it, since the service
/// would act on a request whose answer nobody waits for (gate 3, G3-N2).
const NO_TIME: Duration = Duration::from_millis(10);

#[derive(Clone, Debug, PartialEq)]
pub struct ClientInfo {
    pub name: Option<String>,
    pub title: Option<String>,
    pub version: Option<String>,
}

/// How the bridge finds and starts the service: the real door, or the tests' stand-in.
pub struct Opts {
    pub connect: Connector,
    /// Reads the token (None: not there yet).
    pub token: Arc<dyn Fn() -> Option<String> + Send + Sync>,
    /// Whether the kept state says stopped.
    pub kept_stopped: Arc<dyn Fn() -> bool + Send + Sync>,
    /// Starts the service (through `launch`); false when it would not (an elevated bridge).
    pub launch: Arc<dyn Fn() -> bool + Send + Sync>,
    pub version: String,
    pub look_every: Duration,
    /// A call's deadline from its arrival: `CALL_DEADLINE`, shorter only in a check.
    pub deadline: Duration,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Door {
    /// Not looked for yet, or the first look is under way.
    Looking,
    /// The service this bridge started has not opened its door yet.
    Starting(Instant),
    Linked,
    Stopped,
    NotRunning,
    NotOurs,
    /// Bundle job §2c: the service answered the hello with another version than this bridge's own.
    /// Nothing more is sent on that connection; every call gets the `updated` sentence until a look
    /// finds a service of this bridge's own version.
    Updated,
}

struct Link {
    sender: Sender,
    pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>,
    attached: Option<ClientInfo>,
    attaching: bool,
    alive: Arc<AtomicBool>,
}

pub struct Bridge {
    opts: Opts,
    out: mpsc::UnboundedSender<String>,
    door: Mutex<Door>,
    link: Mutex<Option<Link>>,
    /// The older form's name: `clientInfo` of `initialize`.
    legacy_name: Mutex<Option<ClientInfo>>,
    /// The name the attachment should carry: the last request that named somebody.
    want: Mutex<Option<ClientInfo>>,
    ids: AtomicU64,
    /// Door ids of MCP requests in flight, for a cancel.
    inflight: Mutex<HashMap<String, u64>>,
    /// Every tool call and resource read not yet answered, by its MCP id, and whether the app
    /// cancelled it: a cancel is kept from its arrival, wherever the call waits, and nothing more is
    /// sent for it (§2c; gate 1, P-M4).
    open: Mutex<HashMap<String, bool>>,
    link_lock: tokio::sync::Mutex<()>,
    /// Held across an attach and the `ow/call` sent under it, so no attach under another name
    /// comes between them (gate 1, P-S6).
    turn: tokio::sync::Mutex<()>,
    /// Whether the bridge has said, once, on its own standard error, that it refuses (§2c).
    refusing: AtomicBool,
}

type B = Arc<Bridge>;

/// Runs the bridge over `input` and `output` until the input closes.
pub async fn run<R, W>(input: R, output: W, opts: Opts)
where
    R: AsyncRead + Unpin + Send + 'static,
    W: AsyncWrite + Unpin + Send + 'static,
{
    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<String>();
    let mut output = output;
    let writer = tokio::spawn(async move {
        while let Some(m) = out_rx.recv().await {
            if output.write_all(m.as_bytes()).await.is_err() || output.write_all(b"\n").await.is_err() {
                break;
            }
            let _ = output.flush().await;
        }
    });
    let b: B = Arc::new(Bridge {
        opts,
        out: out_tx,
        door: Mutex::new(Door::Looking),
        link: Mutex::new(None),
        legacy_name: Mutex::new(None),
        want: Mutex::new(None),
        ids: AtomicU64::new(1),
        inflight: Mutex::new(HashMap::new()),
        open: Mutex::new(HashMap::new()),
        link_lock: tokio::sync::Mutex::new(()),
        turn: tokio::sync::Mutex::new(()),
        refusing: AtomicBool::new(false),
    });
    // beside the reading: look for the service, and start it when none runs (§2c)
    let b2 = b.clone();
    tokio::spawn(async move { b2.first_look().await });
    let b3 = b.clone();
    tokio::spawn(async move {
        let mut t = tokio::time::interval(b3.opts.look_every);
        t.tick().await;
        loop {
            t.tick().await;
            if !b3.linked() {
                b3.try_link(HELLO_WAIT).await;
            }
        }
    });
    let mut reader = BufReader::with_capacity(64 * 1024, input);
    let mut buf = Vec::new();
    loop {
        match read_line(&mut reader, &mut buf).await {
            Ok(()) => {}
            Err(crate::door::ReadError::TooLong) => {
                // a line this long from the app: answered as too large, and the rest of it skipped
                continue;
            }
            Err(_) => break,
        }
        if buf.iter().all(|c| c.is_ascii_whitespace()) {
            continue;
        }
        // a line that is not UTF-8 is not mended into one that is: it is a parse error, and
        // goes nowhere (gate 1, P-S5)
        let raw = match String::from_utf8(buf.clone()) {
            Ok(s) => s,
            Err(_) => {
                b.send(rpc_err(&Value::Null, -32700, "Parse error: the line is not UTF-8", None));
                continue;
            }
        };
        // in the reading's own order, before any task is spawned: a call's place among the open
        // ones, and a cancel; so a cancel never finds its call not yet there (gate 2, G2-S1)
        let mut opened = None;
        if let Ok(v) = serde_json::from_str::<Value>(&raw) {
            let method = v.get("method").and_then(Value::as_str).unwrap_or("");
            match v.get("id") {
                None if method == "notifications/cancelled" => {
                    let rid = v.pointer("/params/requestId").cloned().unwrap_or(Value::Null);
                    b.cancel(&rid);
                    continue;
                }
                Some(id) if method == "tools/call" || method == "resources/read" => {
                    let key = id.to_string();
                    b.open.lock().unwrap().entry(key.clone()).or_insert(false);
                    opened = Some(key);
                }
                _ => {}
            }
        }
        let b = b.clone();
        tokio::spawn(async move {
            b.clone().message(raw).await;
            // a call refused before it was passed on leaves no place behind
            if let Some(k) = opened {
                b.open.lock().unwrap().remove(&k);
            }
        });
    }
    // the input closed: gone inside 300 ms
    drop(writer);
}

fn rpc_ok(id: &Value, result: Value) -> String {
    json!({"jsonrpc": "2.0", "id": id, "result": result}).to_string()
}
fn rpc_err(id: &Value, code: i64, message: &str, data: Option<Value>) -> String {
    let mut e = json!({"code": code, "message": message});
    if let Some(d) = data {
        e["data"] = d;
    }
    json!({"jsonrpc": "2.0", "id": id, "error": e}).to_string()
}

fn client_info(v: &Value) -> Option<ClientInfo> {
    if !v.is_object() {
        return None;
    }
    let s = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
    Some(ClientInfo { name: s("name"), title: s("title"), version: s("version") })
}

impl Bridge {
    fn send(&self, m: String) {
        let _ = self.out.send(m);
    }

    fn linked(&self) -> bool {
        self.link.lock().unwrap().as_ref().map(|l| l.alive.load(Ordering::SeqCst)).unwrap_or(false)
    }

    async fn message(self: Arc<Self>, raw: String) {
        // a string the Rust side cannot carry as sent is refused (§2c)
        if let Some(path) = surrogate::find(&raw) {
            let mended = surrogate::mend(&raw);
            let v: Value = serde_json::from_str(&mended).unwrap_or(Value::Null);
            if let Some(id) = v.get("id").filter(|_| v.get("method").is_some()) {
                let what = surrogate::what(&path);
                self.send(rpc_err(id, -32602, &sentences::surrogate(&what), None));
            }
            return;
        }
        let v: Value = match serde_json::from_str(&raw) {
            Ok(v) => v,
            Err(_) => {
                self.send(rpc_err(&Value::Null, -32700, "Parse error", None));
                return;
            }
        };
        let Some(method) = v.get("method").and_then(Value::as_str) else { return };
        let method = method.to_string();
        let params = v.get("params").cloned().unwrap_or(json!({}));
        let Some(id) = v.get("id").cloned() else {
            // a notification
            if method == "notifications/cancelled" {
                let rid = params.get("requestId").cloned().unwrap_or(Value::Null);
                self.cancel(&rid);
            }
            return;
        };
        let meta = params.get("_meta").cloned().unwrap_or(Value::Null);
        let current = method != "initialize" && meta.get("io.modelcontextprotocol/protocolVersion").is_some();
        if current {
            let ver = meta["io.modelcontextprotocol/protocolVersion"].as_str().unwrap_or("");
            if ver != CURRENT {
                let mut supported = vec![CURRENT];
                supported.extend_from_slice(OLDER);
                self.send(rpc_err(&id, -32022, "Unsupported protocol version", Some(json!({"supported": supported, "requested": meta["io.modelcontextprotocol/protocolVersion"]}))));
                return;
            }
            if meta.get("io.modelcontextprotocol/clientCapabilities").map(|c| !c.is_object()).unwrap_or(true) {
                self.send(rpc_err(&id, -32602, "Invalid params: io.modelcontextprotocol/clientCapabilities is required in _meta", None));
                return;
            }
        }
        let done = |r: Value| -> String {
            let mut r = r;
            if current {
                if let Value::Object(m) = &mut r {
                    m.insert("resultType".into(), json!("complete"));
                    // the envelope only, as with resultType (the owner's answer on O-S3: a server that
                    // does not cache; the older form carries neither)
                    if CACHEABLE.contains(&method.as_str()) {
                        m.insert("ttlMs".into(), json!(0));
                        m.insert("cacheScope".into(), json!("private"));
                    }
                }
            }
            rpc_ok(&id, r)
        };
        let lists = crate::service::calls::lists();
        match method.as_str() {
            "initialize" => {
                let asked = params.get("protocolVersion").and_then(Value::as_str).unwrap_or("");
                let ver = if OLDER.contains(&asked) { asked } else { OLDER[0] };
                if let Some(ci) = client_info(&params["clientInfo"]) {
                    *self.legacy_name.lock().unwrap() = Some(ci.clone());
                    self.name_seen(Some(ci));
                } else {
                    self.name_seen(Some(ClientInfo { name: None, title: None, version: None }));
                }
                self.send(rpc_ok(
                    &id,
                    json!({
                        "protocolVersion": ver,
                        "capabilities": {"tools": {}, "resources": {}},
                        "serverInfo": {"name": "onlyworlds-local", "version": self.opts.version},
                    }),
                ));
            }
            "server/discover" => {
                // `serverInfo` goes in the result's `_meta` under `io.modelcontextprotocol/serverInfo`:
                // the 2026-07-28 revision's `server/discover` section puts it there (its
                // `DiscoverResult`). §4's line leaving that key out is about tool and resource
                // results, S1's two differences (gate 1, guess 1: kept as built).
                let mut supported = vec![CURRENT];
                supported.extend_from_slice(OLDER);
                self.send(rpc_ok(
                    &id,
                    json!({
                        "resultType": "complete",
                        "supportedVersions": supported,
                        "capabilities": {"tools": {}, "resources": {}},
                        "_meta": {"io.modelcontextprotocol/serverInfo": {"name": "onlyworlds-local", "version": self.opts.version}},
                        "ttlMs": 3_600_000,
                        "cacheScope": "public",
                    }),
                ));
            }
            "ping" => self.send(done(json!({}))),
            "tools/list" => self.send(done(json!({"tools": lists["tools"]}))),
            "resources/list" => self.send(done(json!({"resources": lists["resources"]}))),
            "resources/templates/list" => self.send(done(json!({"resourceTemplates": lists["resourceTemplates"]}))),
            "tools/call" | "resources/read" => {
                let named = if current {
                    meta.get("io.modelcontextprotocol/clientInfo").and_then(client_info)
                } else {
                    self.legacy_name.lock().unwrap().clone()
                };
                if let Some(n) = &named {
                    self.name_seen(Some(n.clone()));
                }
                let is_call = method == "tools/call";
                // the reading loop put it there already (a cancel since then is kept)
                self.open.lock().unwrap().entry(id.to_string()).or_insert(false);
                let out = self.clone().call(&id, is_call, &params, named).await;
                // cancelled while it waited, wherever it waited: nothing more is sent for it
                if self.open.lock().unwrap().remove(&id.to_string()) == Some(true) {
                    return;
                }
                match out {
                    Answer::Result(r) => self.send(done(r)),
                    Answer::Error(mut e) => {
                        if current && e.get("code").and_then(Value::as_i64) == Some(-32002) {
                            e["code"] = json!(-32602);
                        }
                        self.send(json!({"jsonrpc": "2.0", "id": id, "error": e}).to_string());
                    }
                    Answer::None => {}
                }
            }
            _ => self.send(rpc_err(&id, -32601, "Method not found", None)),
        }
    }

    /// A request named somebody: the attachment should carry that name (§2c).
    fn name_seen(self: &Arc<Self>, ci: Option<ClientInfo>) {
        let changed = {
            let mut w = self.want.lock().unwrap();
            let changed = w.as_ref().map(|x| x.name.clone()) != ci.as_ref().map(|x| x.name.clone()) || w.is_none();
            *w = ci;
            changed
        };
        if changed {
            let b = self.clone();
            tokio::spawn(async move {
                if b.linked() {
                    b.ensure_attached(ATTACH_WAIT).await;
                } else {
                    b.try_link(HELLO_WAIT).await;
                }
            });
        }
    }

    fn cancelled(&self, mcp_id: &Value) -> bool {
        self.open.lock().unwrap().get(&mcp_id.to_string()).copied().unwrap_or(false)
    }

    fn cancel(&self, rid: &Value) {
        let key = rid.to_string();
        if let Some(c) = self.open.lock().unwrap().get_mut(&key) {
            *c = true;
        }
        let did = self.inflight.lock().unwrap().remove(&key);
        if let Some(did) = did {
            let link = self.link.lock().unwrap();
            if let Some(l) = link.as_ref() {
                l.pending.lock().unwrap().remove(&did);
                l.sender.send(json!({"jsonrpc": "2.0", "method": "ow/cancel", "params": {"id": did}}).to_string());
            }
        }
    }

    // ---- the door --------------------------------------------------------------------------

    async fn first_look(self: Arc<Self>) {
        match self.connect_once(HELLO_WAIT).await {
            Ok(()) => {}
            Err(Door::NotRunning) => {
                if (self.opts.kept_stopped)() {
                    *self.door.lock().unwrap() = Door::Stopped;
                } else if (self.opts.launch)() {
                    *self.door.lock().unwrap() = Door::Starting(Instant::now());
                    // look until the door opens: a service the bridge started and that has not opened
                    // its door is still starting (two minutes, well past any call's 45 s)
                    for _ in 0..1200 {
                        tokio::time::sleep(Duration::from_millis(100)).await;
                        if self.linked() {
                            return;
                        }
                        match self.connect_once(HELLO_WAIT).await {
                            Ok(()) => return,
                            Err(Door::NotRunning) => continue,
                            Err(d) => {
                                *self.door.lock().unwrap() = d;
                                return;
                            }
                        }
                    }
                    *self.door.lock().unwrap() = Door::NotRunning;
                } else {
                    *self.door.lock().unwrap() = Door::NotRunning;
                }
            }
            Err(d) => *self.door.lock().unwrap() = d,
        }
    }

    /// One look for the door, given at most `within` (a call's time left, or the usual waits).
    /// The outer timeout stays (gate 2, G2-M2): the wait for `link_lock`, held by another look for
    /// up to its own hello, and the open of the door are not bounded by `within` inside. A look cut
    /// by it leaves no attach mark (`AttachMark`), and the hello and attach inside share `within`,
    /// so it is reached only when those other waits ran long.
    async fn try_link(self: &Arc<Self>, within: Duration) {
        if self.linked() {
            return;
        }
        let Ok(r) = tokio::time::timeout(within, self.connect_once(within)).await else { return };
        if let Err(d) = r {
            let mut door = self.door.lock().unwrap();
            // while the started service has not opened its door, it is still starting
            if !(matches!(*door, Door::Starting(_) | Door::Looking) && d == Door::NotRunning) {
                *door = d;
            }
        }
    }

    /// One look for the door: open it, check its holder, say hello, attach.
    async fn connect_once(self: &Arc<Self>, within: Duration) -> Result<(), Door> {
        // the hello and the attach share `within`: the attach gets what the hello left (gate 2, G2-M2)
        let end = Instant::now() + within;
        let _g = self.link_lock.lock().await;
        if self.linked() {
            return Ok(());
        }
        let conn = match (self.opts.connect)().await {
            Ok(c) => c,
            Err(ConnectError::NotOurs) => return Err(Door::NotOurs),
            Err(ConnectError::NotRunning) => return Err(Door::NotRunning),
            Err(ConnectError::Other(_)) => return Err(Door::NotRunning),
        };
        let Some(token) = (self.opts.token)() else { return Err(Door::NotRunning) };
        // the hello too is given only the time left, and none is said with none left; the door's
        // state stays as it was (gate 3, G3-N2)
        let left = end.saturating_duration_since(Instant::now());
        if left < NO_TIME {
            drop(conn);
            return Err(self.door_state());
        }
        let link = self.open_link(conn);
        let hello = json!({"token": token, "role": "bridge", "pid": std::process::id()});
        let r = self.request(&link, "ow/hello", hello, HELLO_WAIT.min(left)).await;
        match r {
            // bundle job §2c: the service's version is read in the hello's answer, before anything
            // else is sent; another version than this bridge's own closes the connection
            Some(v) if v.get("result").is_some() && v.pointer("/result/version").and_then(Value::as_str) != Some(self.opts.version.as_str()) => {
                link.sender.close();
                link.alive.store(false, Ordering::SeqCst);
                if !self.refusing.swap(true, Ordering::SeqCst) {
                    let theirs = v.pointer("/result/version").and_then(Value::as_str).unwrap_or("none");
                    eprintln!("onlyworlds-service {} (bridge): the service answers version {theirs}; every call is answered `updated` until this AI app is opened again", self.opts.version);
                }
                return Err(Door::Updated);
            }
            Some(v) if v.get("result").is_some() => {
                *self.link.lock().unwrap() = Some(link);
                *self.door.lock().unwrap() = Door::Linked;
                crate::logln!("bridge: attached to the door");
            }
            Some(v) if v.pointer("/error/data/code").and_then(Value::as_str) == Some("stopped") => {
                link.sender.close();
                return Err(Door::Stopped);
            }
            _ => {
                link.sender.close();
                return Err(Door::NotRunning);
            }
        }
        drop(_g);
        self.ensure_attached(ATTACH_WAIT.min(end.saturating_duration_since(Instant::now()))).await;
        Ok(())
    }

    fn open_link(self: &Arc<Self>, conn: BoxConn) -> Link {
        let (r, w) = tokio::io::split(conn);
        let (sender, _task) = Sender::spawn(w);
        let pending: Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>> = Arc::default();
        let alive = Arc::new(AtomicBool::new(true));
        let (p2, a2) = (pending.clone(), alive.clone());
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut reader = BufReader::new(r);
            let mut buf = Vec::new();
            while read_line(&mut reader, &mut buf).await.is_ok() {
                let Ok(v) = serde_json::from_slice::<Value>(&buf) else { continue };
                if let Some(id) = v.get("id").and_then(Value::as_u64) {
                    if let Some(w) = p2.lock().unwrap().remove(&id) {
                        let _ = w.send(v);
                    }
                }
            }
            // the door closed: every call in flight is answered `lost` by its waiter
            a2.store(false, Ordering::SeqCst);
            p2.lock().unwrap().clear();
            if let Some(b) = me.upgrade() {
                let mut l = b.link.lock().unwrap();
                if l.as_ref().map(|x| Arc::ptr_eq(&x.alive, &a2)).unwrap_or(false) {
                    *l = None;
                }
                let mut d = b.door.lock().unwrap();
                if *d == Door::Linked {
                    *d = Door::NotRunning;
                }
            }
        });
        Link { sender, pending, attached: None, attaching: false, alive }
    }

    /// Sends a request on a link; the answer, or None when the link closed or the time ran out.
    async fn request(&self, link: &Link, method: &str, params: Value, wait: Duration) -> Option<Value> {
        let id = self.ids.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        link.pending.lock().unwrap().insert(id, tx);
        link.sender.send(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}).to_string());
        match tokio::time::timeout(wait, rx).await {
            Ok(Ok(v)) => Some(v),
            _ => {
                link.pending.lock().unwrap().remove(&id);
                None
            }
        }
    }

    /// Attaches under the name wanted, again whenever it changed (§2c).
    async fn ensure_attached(self: &Arc<Self>, within: Duration) {
        let end = Instant::now() + within;
        let left = || end.saturating_duration_since(Instant::now());
        let Some(want) = self.want.lock().unwrap().clone() else { return };
        let again = {
            let Ok(_turn) = tokio::time::timeout(within, self.turn.lock()).await else { return };
            // the wait for the turn and the attach share `within` (gate 2, G2-M2)
            self.attach_as(&want, left()).await;
            let l = self.link.lock().unwrap();
            l.is_some() && self.want.lock().unwrap().as_ref().map(|w| w.name != want.name).unwrap_or(false)
        };
        if again && !left().is_zero() {
            Box::pin(self.ensure_attached(left())).await;
        }
    }

    /// Attaches under `want` unless the link's attachment has that name already. The caller holds
    /// `turn`.
    async fn attach_as(self: &Arc<Self>, want: &ClientInfo, within: Duration) {
        // no attach with no time left: the service would attach it, the bridge would not count it,
        // and the next attach of the same name would end that attachment (gate 3, G3-N2)
        if within < NO_TIME {
            return;
        }
        let (sender, pending, alive) = {
            let mut l = self.link.lock().unwrap();
            let Some(link) = l.as_mut() else { return };
            if link.attaching || link.attached.as_ref().map(|a| a.name == want.name).unwrap_or(false) {
                return;
            }
            link.attaching = true;
            (link.sender.clone(), link.pending.clone(), link.alive.clone())
        };
        // the mark is taken off however this ends, a future dropped mid-attach included (an outer
        // timeout): a mark left set would keep every later attach from being sent (gate 2, G2-M2)
        let mark = AttachMark { bridge: self, alive: alive.clone() };
        let tmp = Link { sender, pending, attached: None, attaching: false, alive: alive.clone() };
        let r = self.request(&tmp, "ow/attach", json!({"client": {"name": want.name, "title": want.title, "version": want.version}}), within).await;
        let mut l = self.link.lock().unwrap();
        if let Some(link) = l.as_mut() {
            if Arc::ptr_eq(&link.alive, &alive) && r.as_ref().and_then(|v| v.get("result")).is_some() {
                link.attached = Some(want.clone());
            }
        }
        drop(l);
        drop(mark);
    }

    fn door_state(&self) -> Door {
        *self.door.lock().unwrap()
    }

    /// The sentence for a call whose time ran out before it could be sent, by the state then (gate
    /// 2, G2-N4): `starting` while a link is attaching; with no link, the door's own sentence; a
    /// link that is there and not attaching (its attach went unanswered) is `lost`.
    fn cut_sentence(&self) -> S {
        let attaching = self.link.lock().unwrap().as_ref().map(|l| l.alive.load(Ordering::SeqCst).then_some(l.attaching));
        match attaching {
            Some(Some(true)) => S::Starting,
            Some(Some(false)) => S::Lost,
            _ => match self.door_state() {
                Door::Stopped => S::Stopped,
                Door::NotOurs => S::NotOurs,
                Door::Updated => S::Updated,
                Door::NotRunning if (self.opts.kept_stopped)() => S::Stopped,
                Door::NotRunning => S::NotRunning,
                Door::Looking | Door::Starting(_) | Door::Linked => S::Starting,
            },
        }
    }

    // ---- a call ------------------------------------------------------------------------------

    /// `own`: the name this request gave (the older form's `clientInfo`, or the current form's in its
    /// `_meta`); None for a request that names nobody, which goes under whatever attachment there is.
    async fn call(self: Arc<Self>, mcp_id: &Value, is_call: bool, params: &Value, own: Option<ClientInfo>) -> Answer {
        let arrived = SystemTime::now();
        let deadline = arrived + self.opts.deadline;
        // every wait inside the call ends by this instant, the bridge's own answer included (P-S1, P-S2)
        let answer_by = deadline.checked_sub(ANSWER_MARGIN).unwrap_or(deadline);
        let until = |d: SystemTime| d.duration_since(SystemTime::now()).unwrap_or(Duration::ZERO);
        let sentence = |s: S| -> Answer {
            let text = s.text("", "");
            if is_call {
                Answer::Result(sentences::tool_error(&text))
            } else {
                Answer::Error(sentences::read_error(s, &text))
            }
        };
        // a request that names nobody, with no name yet: an unnamed attachment
        if self.want.lock().unwrap().is_none() {
            self.name_seen(Some(ClientInfo { name: None, title: None, version: None }));
        }
        loop {
            if self.cancelled(mcp_id) {
                return Answer::None;
            }
            if !self.linked() {
                self.try_link(until(answer_by)).await;
            }
            if self.cancelled(mcp_id) {
                return Answer::None;
            }
            if self.linked() {
                // the attach and the send under one turn: the call goes only under its own name's
                // attachment (gate 1, P-S6)
                let turn = match tokio::time::timeout(until(answer_by), self.turn.lock()).await {
                    Ok(t) => t,
                    // the sentence follows the state then (gate 2, G2-N4)
                    Err(_) => return sentence(self.cut_sentence()),
                };
                let target = own.clone().or_else(|| self.want.lock().unwrap().clone());
                if let Some(t) = &target {
                    self.attach_as(t, ATTACH_WAIT.min(until(answer_by))).await;
                }
                let (sender, pending, alive, attached) = {
                    let l = self.link.lock().unwrap();
                    match l.as_ref() {
                        Some(l) => {
                            let ok = match (&own, &l.attached) {
                                (Some(o), Some(a)) => a.name == o.name,
                                (None, a) => a.is_some(),
                                _ => false,
                            };
                            (l.sender.clone(), l.pending.clone(), l.alive.clone(), ok)
                        }
                        None => continue,
                    }
                };
                if !attached {
                    drop(turn);
                    if until(answer_by).is_zero() {
                        return sentence(self.cut_sentence());
                    }
                    tokio::time::sleep(Duration::from_millis(50)).await;
                    continue;
                }
                let did = self.ids.fetch_add(1, Ordering::SeqCst);
                let dl = crate::util::iso(deadline);
                let body = if is_call {
                    json!({"tool": params.get("name").cloned().unwrap_or(Value::Null), "arguments": params.get("arguments").cloned().unwrap_or(Value::Null), "deadline": dl})
                } else {
                    json!({"uri": params.get("uri").cloned().unwrap_or(Value::Null), "deadline": dl})
                };
                let line = json!({"jsonrpc": "2.0", "id": did, "method": if is_call { "ow/call" } else { "ow/read" }, "params": body}).to_string();
                if line.len() > MAX_LINE {
                    return sentence(S::TooLarge);
                }
                let (tx, rx) = oneshot::channel();
                pending.lock().unwrap().insert(did, tx);
                {
                    // the cancel and this send under one lock: a cancel that came first stops it,
                    // one that comes after finds it in flight and is passed on as `ow/cancel`
                    let open = self.open.lock().unwrap();
                    if open.get(&mcp_id.to_string()).copied().unwrap_or(false) {
                        pending.lock().unwrap().remove(&did);
                        return Answer::None;
                    }
                    self.inflight.lock().unwrap().insert(mcp_id.to_string(), did);
                    sender.send(line);
                }
                drop(turn);
                // the service answers 250 ms before the deadline; the bridge waits for it until its own answer is due
                let r = tokio::time::timeout(until(answer_by), rx).await;
                let cancelled = self.inflight.lock().unwrap().remove(&mcp_id.to_string()).is_none();
                if cancelled {
                    return Answer::None;
                }
                return match r {
                    Ok(Ok(v)) => {
                        if let Some(res) = v.get("result") {
                            Answer::Result(res.clone())
                        } else {
                            let e = v.get("error").cloned().unwrap_or(json!({"code": -32603, "message": "error"}));
                            Answer::Error(e)
                        }
                    }
                    _ => {
                        pending.lock().unwrap().remove(&did);
                        let _ = alive;
                        sentence(S::Lost)
                    }
                };
            }
            match self.door_state() {
                Door::Stopped => return sentence(S::Stopped),
                Door::NotOurs => return sentence(S::NotOurs),
                Door::Updated => return sentence(S::Updated),
                Door::NotRunning => {
                    if (self.opts.kept_stopped)() {
                        return sentence(S::Stopped);
                    }
                    return sentence(S::NotRunning);
                }
                Door::Looking | Door::Starting(_) | Door::Linked => {
                    if until(answer_by).is_zero() {
                        return sentence(S::Starting);
                    }
                    tokio::time::sleep(Duration::from_millis(100).min(until(answer_by))).await;
                }
            }
        }
    }
}

/// The link's attach mark, taken off when this is dropped (gate 2, G2-M2).
struct AttachMark<'a> {
    bridge: &'a Bridge,
    alive: Arc<AtomicBool>,
}

impl Drop for AttachMark<'_> {
    fn drop(&mut self) {
        let mut l = self.bridge.link.lock().unwrap();
        if let Some(link) = l.as_mut() {
            if Arc::ptr_eq(&link.alive, &self.alive) {
                link.attaching = false;
            }
        }
    }
}

enum Answer {
    Result(Value),
    Error(Value),
    None,
}

#[allow(dead_code)]
fn _unused(_: Map<String, Value>) {}
