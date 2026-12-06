//! The service (spec §2b, §2d–§2k): one per Windows user, without a window.
//!
//! All shared state is in `Core`, behind one std mutex that is never held across an await. Each
//! held world has a task of its own (`worlds.rs`) that watches its folder and makes its snapshots
//! through the Node child (`node.rs`); each connection on the door has a task (`conn.rs`); each tool
//! call or resource read has a task (`calls.rs`).

pub mod calls;
pub mod conn;
pub mod node;
pub mod record;
pub mod worlds;

use crate::door::Sender;
use crate::kept::{self, AllowList, AlwaysEntry, HeldEntry, HeldList, Kept, Loaded, StoppedState};
use crate::paths;
use crate::switches::{Ask, Switches};
use crate::util::{now_iso, shown_text};
use node::NodeChild;
use record::Record;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, watch};

pub type Svc = Arc<Service>;
pub type WKey = u64;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WState {
    Ready,
    Reading,
    Missing,
    Unreadable,
    Stopped,
}
impl WState {
    pub fn as_str(self) -> &'static str {
        match self {
            WState::Ready => "ready",
            WState::Reading => "reading",
            WState::Missing => "missing",
            WState::Unreadable => "unreadable",
            WState::Stopped => "stopped",
        }
    }
}

pub struct World {
    pub key: WKey,
    pub id: Option<String>,
    pub name: Option<String>,
    /// The path as given, kept for showing.
    pub folder: String,
    /// The folder's final path: what the reader and the watch are given.
    pub final_path: PathBuf,
    pub state: WState,
    pub elements: Option<usize>,
    pub snapshot_at: Option<String>,
    /// The client in the current Node child, while ready.
    pub client: Option<u64>,
    pub worker: Option<mpsc::UnboundedSender<worlds::Cmd>>,
    /// Being held for the first time: not listed until its first snapshot is whole (§2d).
    pub probing: bool,
}

impl World {
    /// The world's name, or its folder's own name when it has none (§2d).
    pub fn shown_name(&self) -> String {
        match &self.name {
            Some(n) if !n.is_empty() => n.clone(),
            _ => self
                .final_path
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| self.folder.clone()),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Session {
    Once,
    NotNow,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum NameKey {
    Named(String),
    /// An app that sent no name, or an empty one: each attachment is its own name (§2j).
    Unnamed(String),
}

pub struct Attachment {
    pub id: String,
    pub conn: u64,
    pub name: Option<String>,
    pub title: Option<String>,
    pub version: Option<String>,
    pub pid: Value,
    pub since: String,
    pub session: HashMap<WKey, Session>,
    /// Worlds asked for or answered for, in the order first met.
    pub worlds: Vec<WKey>,
    pub reading: HashMap<WKey, usize>,
    pub last_read: HashMap<WKey, u64>,
}

impl Attachment {
    pub fn key(&self) -> NameKey {
        match &self.name {
            Some(n) if !n.is_empty() => NameKey::Named(n.clone()),
            _ => NameKey::Unnamed(self.id.clone()),
        }
    }
    /// The shown name (§2j, §8.10).
    pub fn shown(&self) -> String {
        shown_name(self.name.as_deref(), self.title.as_deref())
    }
}

pub fn shown_name(name: Option<&str>, title: Option<&str>) -> String {
    let name = match name {
        Some(n) if !n.is_empty() => n,
        _ => return "An unnamed program".into(),
    };
    if let Some(t) = title {
        if !t.is_empty() {
            return shown_text(t);
        }
    }
    match name {
        "claude-code" => "Claude Code".into(),
        "claude-ai" => "Claude".into(),
        "codex-mcp-client" => "Codex".into(),
        // Claude Desktop's second connection, its local agent mode: exactly this name, no pattern
        // (the owner's runs, O-N3, adding a fourth name to §8.10's list)
        "local-agent-mode-onlyworlds-local" => "Claude (agent mode)".into(),
        n => shown_text(n),
    }
}

pub struct Question {
    pub id: String,
    pub key: NameKey,
    pub name: Option<String>,
    pub title: Option<String>,
    pub version: Option<String>,
    pub world: WKey,
    pub since: String,
    pub attachments: Vec<String>,
    pub dialog: bool,
}

pub struct ConnInfo {
    pub sender: Sender,
    pub kill: watch::Sender<bool>,
    pub bridge: bool,
    pub attachment: Option<String>,
    pub subscribed: Option<bool>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Stage {
    Waiting,
    Passed,
}

pub struct CallEntry {
    pub conn: u64,
    pub req: Value,
    pub att: String,
    pub wkey: Option<WKey>,
    pub decided: Option<WKey>,
    pub line: u64,
    pub is_read: bool,
    pub stage: Stage,
    /// The world this call may read whatever its attachment's name: a call moved to a new
    /// attachment at a name change keeps the old one's decision (gate 1, P-M1).
    pub granted: Option<WKey>,
    /// The name `granted` came from (the old attachment's): a reset or a Not now that touches it
    /// and that world takes the grant back (gate 2, G2-S2).
    pub granted_from: Option<NameKey>,
    pub abort: Option<tokio::task::AbortHandle>,
    pub tool: Option<String>,
    pub uri: Option<String>,
}

pub struct Problem {
    pub wkey: Option<WKey>,
    pub n: u64,
    pub path: Option<String>,
    pub reason: String,
    /// Raised with no detail: a later one with a detail takes its place (gate 3, G3-N1).
    pub no_detail: bool,
}

pub struct Core {
    pub on: bool,
    pub since: String,
    pub worlds: Vec<World>,
    pub attachments: Vec<Attachment>,
    pub questions: Vec<Question>,
    pub always: Vec<AlwaysEntry>,
    pub record: Record,
    pub problems: Vec<Problem>,
    pub conns: HashMap<u64, ConnInfo>,
    pub calls: HashMap<u64, CallEntry>,
    pub node: Option<Arc<NodeChild>>,
    pub node_gen: u64,
    pub node_ends: Vec<Instant>,
    pub node_last_start: Option<Instant>,
    pub node_restart_pending: bool,
    pub node_failed: bool,
    pub set_aside: Vec<String>,
    pub whole_reads: u64,
    pub file_reads: u64,
    pub open_reads: i64,
    pub watches: i64,
    pub next_world: u64,
    pub next_att: u64,
    pub next_q: u64,
}

/// The service's side of the window and the dialogs (the tray, §2i, §2j). Nothing with no tray.
pub trait Ui: Send + Sync {
    fn state(&self, _on: bool) {}
    fn ask(&self, _q: UiQuestion) {}
    fn close_question(&self, _id: &str) {}
    fn quit(&self) {}
}
pub struct NoUi;
impl Ui for NoUi {}

pub struct UiQuestion {
    pub id: String,
    pub main: String,
    pub content: String,
    pub allow_always: Option<String>,
}

pub struct Service {
    pub core: Mutex<Core>,
    pub kept: Kept,
    pub sw: Switches,
    pub token: Vec<u8>,
    pub started: String,
    pub data_dir: PathBuf,
    pub changed: watch::Sender<u64>,
    pub ui: Mutex<Arc<dyn Ui>>,
    pub ids: AtomicU64,
    pub version: &'static str,
    /// Asked to quit: the program ends.
    pub quit_tx: mpsc::UnboundedSender<()>,
    /// The runtime, taken when the service is made (inside it). Every call into the service from a
    /// thread the runtime does not own (the tray's window procedure, the dialog threads) goes
    /// through it: a bare call that reaches `tokio::spawn` there aborts the program (the owner's
    /// runs, O-M1).
    pub rt: tokio::runtime::Handle,
}

impl Service {
    pub fn lock(&self) -> MutexGuard<'_, Core> {
        self.core.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Something a waiting call may care about changed.
    pub fn poke(&self) {
        self.changed.send_modify(|v| *v += 1);
    }

    pub fn next_id(&self) -> u64 {
        self.ids.fetch_add(1, Ordering::SeqCst)
    }

    pub fn ui(&self) -> Arc<dyn Ui> {
        self.ui.lock().unwrap().clone()
    }

    /// Runs `f` inside the runtime from a thread the runtime does not own, and waits for it (the
    /// owner's runs, O-M1). From a thread of the runtime it is a plain call.
    pub fn on_runtime<R>(&self, f: impl FnOnce() -> R) -> R {
        if tokio::runtime::Handle::try_current().is_ok() {
            return f();
        }
        self.rt.block_on(async move { f() })
    }

    pub fn test_build(&self) -> bool {
        crate::switches::TEST_BUILD
    }
}

// ---- views (§8.5) --------------------------------------------------------------------------

impl Core {
    pub fn world(&self, k: WKey) -> Option<&World> {
        self.worlds.iter().find(|w| w.key == k)
    }
    pub fn world_mut(&mut self, k: WKey) -> Option<&mut World> {
        self.worlds.iter_mut().find(|w| w.key == k)
    }
    pub fn listed(&self) -> impl Iterator<Item = &World> {
        self.worlds.iter().filter(|w| !w.probing)
    }
    pub fn by_id(&self, id: &str) -> Option<&World> {
        self.listed().find(|w| w.id.as_deref().map(|x| x.eq_ignore_ascii_case(id)).unwrap_or(false))
    }
    pub fn att(&self, id: &str) -> Option<&Attachment> {
        self.attachments.iter().find(|a| a.id == id)
    }
    pub fn att_mut(&mut self, id: &str) -> Option<&mut Attachment> {
        self.attachments.iter_mut().find(|a| a.id == id)
    }
    pub fn world_id(&self, k: WKey) -> Option<String> {
        self.world(k).and_then(|w| w.id.clone())
    }

    pub fn w_json(&self, w: &World) -> Value {
        let problems = self.problems.iter().filter(|p| p.wkey == Some(w.key)).count();
        json!({
            "id": w.id, "name": w.shown_name(), "folder": w.folder, "state": w.state.as_str(),
            "elements": w.elements, "problems": problems, "snapshot_at": w.snapshot_at,
        })
    }

    pub fn always_has(&self, name: &str, world_id: &str) -> bool {
        self.always.iter().any(|e| e.name == name && e.world.eq_ignore_ascii_case(world_id))
    }

    pub fn a_json(&self, a: &Attachment) -> Value {
        let worlds: Vec<Value> = a
            .worlds
            .iter()
            .filter_map(|k| {
                let w = self.world(*k)?;
                let id = w.id.clone()?;
                let always = matches!(a.key(), NameKey::Named(ref n) if self.always_has(n, &id));
                let allowed = if always {
                    "always"
                } else {
                    match a.session.get(k) {
                        Some(Session::Once) => "once",
                        Some(Session::NotNow) => "not_now",
                        None => {
                            if self.questions.iter().any(|q| q.world == *k && q.attachments.contains(&a.id)) {
                                "asking"
                            } else {
                                return None;
                            }
                        }
                    }
                };
                let last = a.last_read.get(k).and_then(|n| self.record.get(Some(*k), *n)).map(|l| Value::Object(l.clone()));
                Some(json!({
                    "world": id, "allowed": allowed,
                    "reading": a.reading.get(k).copied().unwrap_or(0) > 0,
                    "last_read": last.unwrap_or(Value::Null),
                }))
            })
            .collect();
        json!({
            "id": a.id, "name": a.name, "title": a.title, "version": a.version, "shown": a.shown(),
            "pid": a.pid, "since": a.since, "worlds": worlds,
        })
    }

    pub fn q_json(&self, q: &Question) -> Value {
        json!({
            "id": q.id, "name": q.name, "title": q.title, "version": q.version,
            "shown": shown_name(q.name.as_deref(), q.title.as_deref()),
            "world": self.world_id(q.world), "since": q.since, "attachments": q.attachments, "dialog": q.dialog,
        })
    }

    pub fn always_json(&self) -> Value {
        json!(self.always.iter().map(|e| json!({"name": e.name, "world": e.world})).collect::<Vec<_>>())
    }

    pub fn state_str(&self) -> &'static str {
        if self.on {
            "on"
        } else {
            "stopped"
        }
    }

    // ---- events -------------------------------------------------------------------------

    pub fn emit(&mut self, ev: Value) {
        let msg = json!({"jsonrpc": "2.0", "method": "ow/event", "params": ev}).to_string();
        let mut behind = Vec::new();
        for (id, c) in &self.conns {
            if c.subscribed.is_some() && !c.sender.send_event(msg.clone()) {
                behind.push(*id);
            }
        }
        for id in behind {
            if let Some(c) = self.conns.get(&id) {
                // a subscriber that fell behind is disconnected, and reads the state again when it comes back
                c.sender.close();
                let _ = c.kill.send(true);
            }
        }
    }
    pub fn emit_line(&mut self, l: &Map<String, Value>) {
        self.emit(json!({"kind": "record", "line": l}));
    }
    pub fn emit_world(&mut self, k: WKey) {
        if let Some(w) = self.world(k) {
            if w.probing {
                return;
            }
            let v = self.w_json(w);
            self.emit(json!({"kind": "world", "world": v}));
        }
    }
    pub fn emit_att(&mut self, id: &str) {
        if let Some(a) = self.att(id) {
            let v = self.a_json(a);
            self.emit(json!({"kind": "attachment", "attachment": v}));
        }
    }
    pub fn emit_question(&mut self, qid: &str) {
        if let Some(q) = self.questions.iter().find(|q| q.id == qid) {
            let v = self.q_json(q);
            self.emit(json!({"kind": "question", "question": v}));
        }
    }

    /// Adds a record line and sends it to subscribers.
    pub fn line(&mut self, wkey: Option<WKey>, kind: &str, fields: Value) -> u64 {
        let wid = wkey.and_then(|k| self.world_id(k));
        let l = self.record.add(wkey, wid.as_deref(), kind, fields);
        let n = l.get("n").and_then(Value::as_u64).unwrap_or(0);
        self.emit_line(&l);
        n
    }
    pub fn update_line(&mut self, wkey: Option<WKey>, n: u64, f: impl FnOnce(&mut Map<String, Value>)) {
        if let Some(l) = self.record.update(wkey, n, f) {
            self.emit_line(&l);
        }
    }

    pub fn connection_line(&mut self, wkey: Option<WKey>, att: &str, what: &str, by: Option<&str>, question: Option<&str>) {
        let (name, shown) = match self.att(att) {
            Some(a) => (a.name.clone(), a.shown()),
            None => (None, "An unnamed program".into()),
        };
        self.line(
            wkey,
            "connection",
            json!({"attachment": att, "name": name, "shown": shown, "what": what, "by": by, "question": question}),
        );
    }

    // ---- problems -----------------------------------------------------------------------

    pub fn problem(&mut self, wkey: Option<WKey>, path: Option<&str>, reason: &str, detail: Value) {
        let same = |p: &Problem| p.wkey == wkey && p.path.as_deref() == path && p.reason == reason;
        // a standing one without a detail gives way to the same with a detail, so the record says
        // why (G2-S3's null `world_unreadable`, then the folder truly not a world: gate 3, G3-N1)
        if !detail.is_null() && self.problems.iter().any(|p| same(p) && p.no_detail) {
            self.clear_problems(|p| same(p) && p.no_detail);
        }
        if self.problems.iter().any(same) {
            return;
        }
        let no_detail = detail.is_null();
        let n = self.line(wkey, "problem", json!({"path": path, "reason": reason, "detail": detail, "cleared_at": null}));
        self.problems.push(Problem { wkey, n, path: path.map(str::to_string), reason: reason.to_string(), no_detail });
        if let Some(k) = wkey {
            self.emit_world(k);
        }
    }

    pub fn clear_problems(&mut self, f: impl Fn(&Problem) -> bool) {
        let (gone, keep): (Vec<Problem>, Vec<Problem>) = std::mem::take(&mut self.problems).into_iter().partition(|p| f(p));
        self.problems = keep;
        let at = now_iso();
        let mut touched = HashSet::new();
        for p in gone {
            self.update_line(p.wkey, p.n, |l| {
                l.insert("cleared_at".into(), json!(at));
            });
            if let Some(k) = p.wkey {
                touched.insert(k);
            }
        }
        for k in touched {
            self.emit_world(k);
        }
    }

    pub fn problem_lines(&self, wkey: Option<WKey>) -> Vec<Value> {
        self.problems
            .iter()
            .filter(|p| p.wkey.is_none() || (wkey.is_some() && p.wkey == wkey))
            .filter_map(|p| self.record.get(p.wkey, p.n).map(|l| Value::Object(l.clone())))
            .collect()
    }
}

// ---- starting the service --------------------------------------------------------------------

pub struct Boot {
    pub kept: Kept,
    pub sw: Switches,
    pub token: Vec<u8>,
    pub data_dir: PathBuf,
}

impl Service {
    pub fn new(boot: Boot, quit_tx: mpsc::UnboundedSender<()>) -> Svc {
        let mut set_aside = Vec::new();
        let held = match boot.kept.load::<HeldList>(paths::HELD) {
            Loaded::Read(h) => h,
            Loaded::Absent => HeldList::default(),
            Loaded::SetAside(n) => {
                set_aside.push(n);
                HeldList::default()
            }
        };
        let always = match boot.kept.load::<AllowList>(paths::ALLOW) {
            Loaded::Read(a) => a.always,
            Loaded::Absent => vec![],
            Loaded::SetAside(n) => {
                set_aside.push(n);
                vec![]
            }
        };
        let mut stopped_aside = false;
        let on = match boot.kept.load::<StoppedState>(paths::STOPPED) {
            Loaded::Read(s) => !s.stopped,
            Loaded::Absent => true,
            Loaded::SetAside(n) => {
                set_aside.push(n);
                stopped_aside = true;
                false
            }
        };
        let now = now_iso();
        let mut core = Core {
            on,
            since: now.clone(),
            worlds: vec![],
            attachments: vec![],
            questions: vec![],
            always,
            record: Record::default(),
            problems: vec![],
            conns: HashMap::new(),
            calls: HashMap::new(),
            node: None,
            node_gen: 0,
            node_ends: vec![],
            node_last_start: None,
            node_restart_pending: false,
            node_failed: false,
            set_aside: set_aside.clone(),
            whole_reads: 0,
            file_reads: 0,
            open_reads: 0,
            watches: 0,
            next_world: 1,
            next_att: 1,
            next_q: 1,
        };
        for h in held.worlds {
            let k = core.next_world;
            core.next_world += 1;
            let final_path = std::fs::canonicalize(&h.folder).map(|p| paths::plain(&p)).unwrap_or_else(|_| PathBuf::from(&h.folder));
            core.worlds.push(World {
                key: k,
                id: h.id,
                name: h.name,
                folder: h.folder,
                final_path,
                state: if on { WState::Reading } else { WState::Stopped },
                elements: None,
                snapshot_at: None,
                client: None,
                worker: None,
                probing: false,
            });
        }
        let (changed, _) = watch::channel(0u64);
        let svc = Arc::new(Service {
            core: Mutex::new(core),
            kept: boot.kept,
            sw: boot.sw,
            token: boot.token,
            started: now,
            data_dir: boot.data_dir,
            changed,
            ui: Mutex::new(Arc::new(NoUi)),
            ids: AtomicU64::new(1),
            version: crate::VERSION,
            quit_tx,
            rt: tokio::runtime::Handle::current(),
        });
        for n in &set_aside {
            crate::logln!("kept file set aside: {n}");
        }
        if stopped_aside {
            // a service that set a state aside and started stopped writes `stopped` at once (§8.2)
            if svc.kept.save(paths::STOPPED, &StoppedState { stopped: true }).is_err() {
                crate::logln!("the stopped state could not be written at the start");
            }
        }
        svc
    }

    /// Starts every held world's task (at the program's start, and at Start).
    pub fn start_worlds(self: &Arc<Self>) {
        let keys: Vec<WKey> = {
            let c = self.lock();
            if !c.on {
                return;
            }
            c.listed().map(|w| w.key).collect()
        };
        if keys.is_empty() {
            return;
        }
        {
            let mut c = self.lock();
            self.ensure_node(&mut c);
        }
        for k in keys {
            worlds::spawn(self.clone(), k, None);
        }
    }

    // ---- the Node child ------------------------------------------------------------------

    /// The folders the child may read: every held folder (a `missing` one's path too: it is still
    /// held, and comes back there) and the one being held for the first time.
    pub fn grants(c: &Core) -> Vec<PathBuf> {
        let mut g: Vec<PathBuf> = c.worlds.iter().map(|w| w.final_path.clone()).collect();
        g.sort();
        g.dedup();
        g
    }

    /// Node's spelling of each grant, each checked to name its own folder (gate 1, D-S2); a grant
    /// with no such spelling is left out (its world's reads then fail, and are tried again).
    fn spelled(grants: &[PathBuf]) -> (Vec<PathBuf>, Vec<(PathBuf, PathBuf)>) {
        let mut g = grants.to_vec();
        loop {
            match node::spellings(&g, &node::same_folder) {
                Ok(s) => return (g, s),
                Err((bad, _)) => {
                    crate::logln!("no spelling of a held folder names it alone; not granted: {}", bad.display());
                    g.retain(|x| x != &bad);
                }
            }
        }
    }

    /// The current child, started when it is first needed (and not while stopped).
    pub fn ensure_node(self: &Arc<Self>, c: &mut Core) -> Option<Arc<NodeChild>> {
        if !c.on {
            return None;
        }
        if let Some(n) = &c.node {
            return Some(n.clone());
        }
        if c.node_restart_pending {
            return None;
        }
        self.start_node(c)
    }

    fn start_node(self: &Arc<Self>, c: &mut Core) -> Option<Arc<NodeChild>> {
        let (grants, spelled) = Self::spelled(&Self::grants(c));
        let gen = c.node_gen + 1;
        let me = Arc::downgrade(self);
        let reads_log = self.sw.hold_open_ms.map(|_| self.data_dir.join(paths::READS_LOG));
        let spec = node::Spec {
            node: paths::node_exe(),
            glue: paths::glue_js(),
            grants,
            spelled,
            write_grant: reads_log.clone(),
            init: json!({
                "holdOpenMs": self.sw.hold_open_ms.unwrap_or(0),
                "readsLog": reads_log.map(|p| p.display().to_string()),
                "slowSnapshotMs": self.sw.slow_snapshot_ms.unwrap_or(0),
            }),
        };
        match NodeChild::start(spec, move |meant| {
            if let Some(svc) = me.upgrade() {
                svc.node_exited(gen, meant);
            }
        }) {
            Ok(child) => {
                crate::logln!("node child started, pid {}", child.pid);
                c.node_gen = gen;
                c.node = Some(child.clone());
                c.node_last_start = Some(Instant::now());
                // the tools over the worlds that are ready in this child: none yet
                for w in c.worlds.iter_mut() {
                    w.client = None;
                }
                Some(child)
            }
            Err(e) => {
                crate::logln!("node child could not start: {e}");
                c.node_ends.push(Instant::now());
                None
            }
        }
    }

    /// Every world that has a folder to read is read again, from `reading`, with no change lines.
    fn reread_all(self: &Arc<Self>, c: &mut Core) {
        let keys: Vec<WKey> = c.worlds.iter().map(|w| w.key).collect();
        for k in keys {
            let mut emit = false;
            if let Some(w) = c.world_mut(k) {
                w.client = None;
                if matches!(w.state, WState::Ready | WState::Unreadable | WState::Reading) {
                    if w.state != WState::Reading {
                        w.state = WState::Reading;
                        emit = true;
                    }
                }
                if let Some(t) = &w.worker {
                    let _ = t.send(worlds::Cmd::NodeRestarted);
                }
            }
            if emit {
                c.emit_world(k);
            }
        }
        self.poke();
    }

    /// A hold that adds a folder ends the child and starts it again with the new list (§2f): the
    /// service's own choice, not counted toward `node_failed`. So does any other change of the held
    /// set, either way: a folder refused or dropped keeps no grant (gate 1, D-S1).
    pub fn ensure_grant(self: &Arc<Self>, c: &mut Core) {
        let need = Self::spelled(&Self::grants(c)).0;
        if let Some(n) = &c.node {
            if need == n.grants {
                return;
            }
            n.end();
            c.node = None;
        }
        if self.start_node(c).is_some() {
            self.reread_all(c);
        }
    }

    /// After the held set shrank: a running child is started again without the folder's grant.
    pub fn regrant(self: &Arc<Self>, c: &mut Core) {
        if c.on && c.node.is_some() {
            self.ensure_grant(c);
        }
    }

    fn node_exited(self: &Arc<Self>, gen: u64, meant: bool) {
        let mut c = self.lock();
        if c.node_gen != gen || meant {
            return;
        }
        crate::logln!("node child ended by itself");
        c.node = None;
        let now = Instant::now();
        c.node_ends.retain(|t| now.duration_since(*t) < Duration::from_secs(60));
        c.node_ends.push(now);
        for w in c.worlds.iter_mut() {
            w.client = None;
        }
        // every world is `reading` until the child is back
        let keys: Vec<WKey> = c.worlds.iter().filter(|w| matches!(w.state, WState::Ready | WState::Unreadable)).map(|w| w.key).collect();
        for k in keys {
            if let Some(w) = c.world_mut(k) {
                w.state = WState::Reading;
            }
            c.emit_world(k);
        }
        self.poke();
        if !c.on {
            return;
        }
        if c.node_ends.len() >= 3 {
            c.node_failed = true;
            c.problem(None, None, "node_failed", Value::Null);
            return;
        }
        let wait = c.node_last_start.map(|t| (t + Duration::from_secs(5)).saturating_duration_since(now)).unwrap_or(Duration::ZERO);
        c.node_restart_pending = true;
        let me = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(wait).await;
            let mut c = me.lock();
            c.node_restart_pending = false;
            if !c.on || c.node.is_some() {
                return;
            }
            if me.start_node(&mut c).is_some() {
                me.reread_all(&mut c);
            }
        });
    }

    /// A call needs the child: after `node_failed`, the next call starts it again (§2f).
    pub fn node_for_call(self: &Arc<Self>, c: &mut Core) -> Option<Arc<NodeChild>> {
        if !c.on {
            return None;
        }
        if c.node.is_none() && !c.node_restart_pending {
            if c.node_failed {
                c.node_ends.clear();
            }
            if self.start_node(c).is_some() {
                self.reread_all(c);
            }
        }
        c.node.clone()
    }

    /// `node_failed` clears when a child next starts and answers.
    pub fn node_answered(&self, c: &mut Core) {
        if c.node_failed {
            c.node_failed = false;
            c.clear_problems(|p| p.reason == "node_failed");
        }
    }

    /// The tools over the ready worlds' clients, sent to the child now (under the lock, so in order).
    pub fn update_tools(&self, c: &mut Core) {
        let clients: Vec<u64> = c.worlds.iter().filter(|w| !w.probing && w.state == WState::Ready).filter_map(|w| w.client).collect();
        if let Some(n) = &c.node {
            let _ = n.send("tools", json!({ "clients": clients }));
        }
    }

    // ---- kept files ------------------------------------------------------------------------

    pub fn save_held(&self, c: &Core) -> std::io::Result<()> {
        let list = HeldList {
            worlds: c.listed().map(|w| HeldEntry { folder: w.folder.clone(), id: w.id.clone(), name: w.name.clone() }).collect(),
        };
        self.kept.save(paths::HELD, &list)
    }
    pub fn save_allow(&self, c: &Core) -> std::io::Result<()> {
        self.kept.save(paths::ALLOW, &AllowList { always: c.always.clone() })
    }

    /// The allow list on disk is not the one in memory (a put-back failed): it is written from
    /// memory once a second until a write succeeds (gate 2, P-S3 partly). Memory is the list in
    /// force; a write made meanwhile by any other change writes the same list.
    pub fn save_allow_later(self: &Arc<Self>) {
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(1)).await;
                let Some(svc) = me.upgrade() else { return };
                let c = svc.lock();
                if svc.save_allow(&c).is_ok() {
                    crate::logln!("the allow list was written again");
                    return;
                }
            }
        });
    }

    // ---- questions (§2j) -----------------------------------------------------------------

    /// Who an answer to a question of this name would reach: every attachment of that name connected now.
    pub fn reach(c: &Core, key: &NameKey) -> Vec<String> {
        c.attachments.iter().filter(|a| &a.key() == key).map(|a| a.id.clone()).collect()
    }

    pub fn shows_asks(c: &Core) -> bool {
        c.conns.values().any(|x| x.subscribed == Some(true))
    }

    /// Opens the question for (name, world), or joins the open one. Returns its id; None when the
    /// attachment is gone (its call then ends with a sentence, never the process: gate 1, P-M1).
    pub fn ask(self: &Arc<Self>, c: &mut Core, att: &str, wkey: WKey) -> Option<String> {
        let a = c.att(att)?;
        let key = a.key();
        let (name, title, version) = (a.name.clone(), a.title.clone(), a.version.clone());
        if let Some(q) = c.questions.iter_mut().find(|q| q.key == key && q.world == wkey) {
            let qid = q.id.clone();
            if !q.attachments.iter().any(|x| x == att) {
                q.attachments.push(att.to_string());
                c.connection_line(Some(wkey), att, "asked", None, Some(&qid));
                c.emit_question(&qid);
            }
            return Some(qid);
        }
        let qid = format!("q{}", c.next_q);
        c.next_q += 1;
        let reach = Self::reach(c, &key);
        c.questions.push(Question {
            id: qid.clone(),
            key: key.clone(),
            name: name.clone(),
            title: title.clone(),
            version: version.clone(),
            world: wkey,
            since: now_iso(),
            attachments: reach.clone(),
            dialog: false,
        });
        for r in &reach {
            if let Some(a) = c.att_mut(r) {
                if !a.worlds.contains(&wkey) {
                    a.worlds.push(wkey);
                }
            }
            c.connection_line(Some(wkey), r, "asked", None, Some(&qid));
        }
        c.emit_question(&qid);
        for r in &reach {
            c.emit_att(r);
        }
        if !Self::shows_asks(c) {
            self.ask_without_window(c, &qid);
        }
        Some(qid)
    }

    /// With no control client showing questions: the test switch answers, or the service's own dialog asks.
    fn ask_without_window(self: &Arc<Self>, c: &mut Core, qid: &str) {
        match self.sw.ask_default() {
            Some(Ask::Wait) => {}
            Some(a) => {
                let unnamed = matches!(c.questions.iter().find(|q| q.id == qid).map(|q| &q.key), Some(NameKey::Unnamed(_)));
                let ans = match a {
                    Ask::Allow => "allow",
                    Ask::Always if unnamed => "allow",
                    Ask::Always => "always",
                    _ => "not_now",
                };
                let _ = self.answer(c, qid, ans, "service");
            }
            None => self.show_dialog(c, qid),
        }
    }

    fn show_dialog(&self, c: &mut Core, qid: &str) {
        let Some(q) = c.questions.iter().find(|q| q.id == qid) else { return };
        self.ui().ask(question_words(c, q));
    }
}

/// The first-connect question's words, as its dialog shows them (§2j).
pub fn question_words(c: &Core, q: &Question) -> UiQuestion {
    {
        let qid = q.id.as_str();
        let wname = c.world(q.world).map(|w| w.shown_name()).unwrap_or_default();
        let shown = shown_name(q.name.as_deref(), q.title.as_deref());
        let main = format!("{shown} wants to read {}. Nothing has been read yet.", shown_text(&wname));
        let (content, always) = match &q.key {
            NameKey::Named(n) => {
                let as_sent = match &q.version {
                    Some(v) => format!("{} {}", shown_text(n), shown_text(v)),
                    None => shown_text(n),
                };
                (
                    format!("It named itself “{as_sent}” when it connected; a name proves nothing. This question is a courtesy: the token locks the door, and any program can give itself a name."),
                    Some(format!("Allow always for {shown}")),
                )
            }
            NameKey::Unnamed(_) => ("This question is a courtesy: the token locks the door, and any program can give itself a name.".to_string(), None),
        };
        UiQuestion { id: qid.to_string(), main, content, allow_always: always }
    }
}

impl Service {

    /// The service's dialog for a question opened or closed (the tray tells).
    pub fn dialog_shown(&self, qid: &str, open: bool) {
        let mut c = self.lock();
        if let Some(q) = c.questions.iter_mut().find(|q| q.id == qid) {
            if q.dialog != open {
                q.dialog = open;
                let id = q.id.clone();
                c.emit_question(&id);
            }
        }
    }

    /// The last control client showing questions has gone: the service asks the open ones itself.
    pub fn asks_handed_back(self: &Arc<Self>, c: &mut Core) {
        let open: Vec<String> = c.questions.iter().filter(|q| !q.dialog).map(|q| q.id.clone()).collect();
        for q in open {
            self.ask_without_window(c, &q);
        }
    }

    /// An answer: `by` is "person" or "service". Errors are door error codes.
    pub fn answer(self: &Arc<Self>, c: &mut Core, qid: &str, answer: &str, by: &str) -> Result<(), &'static str> {
        let Some(i) = c.questions.iter().position(|q| q.id == qid) else { return Err("unknown_question") };
        if !matches!(answer, "allow" | "always" | "not_now") {
            return Err("bad_request");
        }
        if answer == "always" && matches!(c.questions[i].key, NameKey::Unnamed(_)) {
            return Err("bad_request");
        }
        // Allow always is written before it is answered; a write that fails changes nothing (gate 1, P-S3)
        if answer == "always" {
            if let (NameKey::Named(n), Some(w)) = (&c.questions[i].key, c.world_id(c.questions[i].world)) {
                if !c.always_has(n, &w) {
                    let mut always = c.always.clone();
                    always.push(AlwaysEntry { name: n.clone(), world: w });
                    if self.kept.save(paths::ALLOW, &AllowList { always }).is_err() {
                        return Err("write_failed");
                    }
                }
            }
        }
        let q = c.questions.remove(i);
        let reach = Self::reach(c, &q.key);
        let wid = c.world_id(q.world);
        if answer == "always" {
            if let (NameKey::Named(n), Some(w)) = (&q.key, &wid) {
                if !c.always_has(n, w) {
                    c.always.push(AlwaysEntry { name: n.clone(), world: w.clone() });
                }
                let v = c.always_json();
                c.emit(json!({"kind": "allow", "always": v}));
            }
        }
        let what = match answer {
            "allow" => "allowed",
            "always" => "allowed_always",
            _ => "not_now",
        };
        for r in &reach {
            if let Some(a) = c.att_mut(r) {
                match answer {
                    "allow" => {
                        a.session.insert(q.world, Session::Once);
                    }
                    "not_now" => {
                        a.session.insert(q.world, Session::NotNow);
                    }
                    _ => {}
                }
                if !a.worlds.contains(&q.world) {
                    a.worlds.push(q.world);
                }
            }
            c.connection_line(Some(q.world), r, what, Some(by), Some(&q.id));
        }
        if answer == "not_now" {
            let (k, w) = (q.key.clone(), q.world);
            self.take_back_grants(c, |n, gw| *n == k && gw == w);
        }
        c.emit(json!({"kind": "question", "closed": q.id, "answer": answer}));
        for r in &reach {
            c.emit_att(r);
        }
        if q.dialog || self.sw.ask_default().is_none() {
            self.ui().close_question(&q.id);
        }
        self.poke();
        Ok(())
    }

    /// Closes questions unanswered (a world dropped, Stop, every attachment of the name gone).
    pub fn close_questions(&self, c: &mut Core, f: impl Fn(&Question) -> bool) {
        let (gone, keep): (Vec<Question>, Vec<Question>) = std::mem::take(&mut c.questions).into_iter().partition(|q| f(q));
        c.questions = keep;
        for q in gone {
            c.emit(json!({"kind": "question", "closed": q.id, "answer": null}));
            self.ui().close_question(&q.id);
            for a in &q.attachments {
                c.emit_att(a);
            }
        }
        self.poke();
    }

    // ---- attachments ---------------------------------------------------------------------

    pub fn attach(self: &Arc<Self>, c: &mut Core, conn: u64, name: Option<String>, title: Option<String>, version: Option<String>, pid: Value) -> String {
        let id = format!("a{}", c.next_att);
        c.next_att += 1;
        c.attachments.push(Attachment {
            id: id.clone(),
            conn,
            name,
            title,
            version,
            pid,
            since: now_iso(),
            session: HashMap::new(),
            worlds: vec![],
            reading: HashMap::new(),
            last_read: HashMap::new(),
        });
        if let Some(ci) = c.conns.get_mut(&conn) {
            ci.attachment = Some(id.clone());
        }
        c.connection_line(None, &id, "connected", None, None);
        // an open question of this name reaches it too
        let key = match c.att(&id) {
            Some(a) => a.key(),
            None => return id,
        };
        let open: Vec<(String, WKey)> = c.questions.iter().filter(|q| q.key == key).map(|q| (q.id.clone(), q.world)).collect();
        for (qid, w) in open {
            if let Some(q) = c.questions.iter_mut().find(|q| q.id == qid) {
                q.attachments.push(id.clone());
            }
            if let Some(a) = c.att_mut(&id) {
                a.worlds.push(w);
            }
            c.connection_line(Some(w), &id, "asked", None, Some(&qid));
            c.emit_question(&qid);
        }
        c.emit_att(&id);
        self.poke();
        id
    }

    /// Ends an attachment. `by`: "itself", "person" or "service". Its calls in flight are answered
    /// as §2c and §8.6 say.
    pub fn detach(self: &Arc<Self>, c: &mut Core, att: &str, by: &str) {
        let Some(i) = c.attachments.iter().position(|a| a.id == att) else { return };
        let calls: Vec<u64> = c.calls.iter().filter(|(_, e)| e.att == att).map(|(k, _)| *k).collect();
        for k in calls {
            let Some(e) = c.calls.get(&k) else { continue };
            let (stage, decided, granted) = (e.stage, e.decided, e.granted);
            match by {
                "person" => calls::finish_sentence(self, c, k, crate::sentences::S::Disconnected),
                "service" => calls::finish_sentence(self, c, k, crate::sentences::S::Stopped),
                _ => {
                    // one waiting on a question ends `asking`; one allowed already, or one that
                    // means no world (it waits on nothing the person decides), is kept (§2c)
                    if stage == Stage::Waiting {
                        let allowed = match decided {
                            Some(w) => granted == Some(w) || calls::allowed(c, att, w) == Some(true),
                            None => true,
                        };
                        if !allowed {
                            calls::finish_sentence(self, c, k, crate::sentences::S::Asking);
                        }
                    }
                }
            }
        }
        c.connection_line(None, att, "disconnected", Some(by), None);
        let a = c.attachments.remove(i);
        if let Some(ci) = c.conns.get_mut(&a.conn) {
            if ci.attachment.as_deref() == Some(att) {
                ci.attachment = None;
            }
        }
        c.emit(json!({"kind": "attachment", "gone": att}));
        // questions: this attachment no longer reached; a question whose attachments have all gone closes
        let key = a.key();
        let mut touched = vec![];
        for q in c.questions.iter_mut() {
            if q.attachments.iter().any(|x| x == att) {
                q.attachments.retain(|x| x != att);
                touched.push(q.id.clone());
            }
        }
        let remaining = Self::reach(c, &key);
        if remaining.is_empty() {
            self.close_questions(c, |q| q.key == key);
        } else {
            for q in touched {
                c.emit_question(&q);
            }
        }
        self.poke();
    }

    /// A name change on a bridge's connection (§2c, §8.5): the old attachment ends (by `itself`) and
    /// a new one is made; the old one's calls still in flight (passed to the tool layer, or allowed
    /// and waiting) move to the new one with the old decision (gate 1, P-M1).
    pub fn reattach(self: &Arc<Self>, c: &mut Core, conn: u64, old: &str, name: Option<String>, title: Option<String>, version: Option<String>, pid: Value) -> String {
        let old_key = c.att(old).map(|a| a.key());
        self.detach(c, old, "itself");
        let kept: Vec<u64> = c.calls.iter().filter(|(_, e)| e.att == old).map(|(k, _)| *k).collect();
        let id = self.attach(c, conn, name, title, version, pid);
        for k in kept {
            if let Some(e) = c.calls.get_mut(&k) {
                e.att = id.clone();
                e.granted = e.decided;
                if e.granted.is_some() {
                    // a call moved twice keeps the name its grant first came from
                    if e.granted_from.is_none() {
                        e.granted_from = old_key.clone();
                    }
                } else {
                    e.granted_from = None;
                }
            }
        }
        self.poke();
        id
    }

    /// Takes back the grant a moved call carries (gate 2, G2-S2) where `touches` says a reset or a
    /// Not now reached it: by the name the grant came from, or the call's own attachment's name, and
    /// the grant's world. The call then looks again, and asks if it must.
    pub fn take_back_grants(&self, c: &mut Core, touches: impl Fn(&NameKey, WKey) -> bool) {
        let keys: HashMap<String, NameKey> = c.attachments.iter().map(|a| (a.id.clone(), a.key())).collect();
        let mut any = false;
        for e in c.calls.values_mut() {
            let Some(w) = e.granted else { continue };
            let from = e.granted_from.as_ref().map(|n| touches(n, w)).unwrap_or(false);
            let own = keys.get(&e.att).map(|n| touches(n, w)).unwrap_or(false);
            if from || own {
                e.granted = None;
                e.granted_from = None;
                any = true;
            }
        }
        if any {
            self.poke();
        }
    }

    // ---- stop, start, quit (§2h) ---------------------------------------------------------

    /// Stop (§2h). Err when the stopped state could not be written: nothing is stopped (gate 1, P-S3).
    pub fn stop(self: &Arc<Self>) -> Result<(), &'static str> {
        let mut c = self.lock();
        if !c.on {
            return Ok(());
        }
        // stopped is written before anything is closed
        if self.kept.save(paths::STOPPED, &StoppedState { stopped: true }).is_err() {
            crate::logln!("stop: the stopped state could not be written; still on");
            return Err("write_failed");
        }
        c.on = false;
        c.since = now_iso();
        self.close_questions(&mut c, |_| true);
        let atts: Vec<String> = c.attachments.iter().map(|a| a.id.clone()).collect();
        for a in atts {
            let conn = c.att(&a).map(|x| x.conn);
            self.detach(&mut c, &a, "service");
            if let Some(conn) = conn {
                if let Some(ci) = c.conns.get(&conn) {
                    ci.sender.close();
                    let _ = ci.kill.send(true);
                }
            }
        }
        // bridges with no attachment yet are closed too
        let bridges: Vec<u64> = c.conns.iter().filter(|(_, x)| x.bridge).map(|(k, _)| *k).collect();
        for b in bridges {
            if let Some(ci) = c.conns.get(&b) {
                ci.sender.close();
                let _ = ci.kill.send(true);
            }
        }
        let keys: Vec<WKey> = c.worlds.iter().map(|w| w.key).collect();
        for k in keys {
            if let Some(w) = c.world_mut(k) {
                if let Some(t) = w.worker.take() {
                    let _ = t.send(worlds::Cmd::Stop);
                }
                w.state = WState::Stopped;
                w.client = None;
                w.elements = None;
                w.snapshot_at = None;
            }
        }
        c.worlds.retain(|w| !w.probing);
        c.clear_problems(|p| p.wkey.is_some());
        let keys: Vec<WKey> = c.worlds.iter().map(|w| w.key).collect();
        for k in keys {
            c.emit_world(k);
        }
        if let Some(n) = c.node.take() {
            n.end();
        }
        c.node_restart_pending = false;
        c.emit(json!({"kind": "service", "state": "stopped"}));
        crate::logln!("stopped");
        self.ui().state(false);
        self.poke();
        Ok(())
    }

    /// Start (§2h). Err when the state could not be written: still stopped (gate 1, P-S3).
    pub fn start(self: &Arc<Self>) -> Result<(), &'static str> {
        {
            let mut c = self.lock();
            if c.on {
                return Ok(());
            }
            if self.kept.save(paths::STOPPED, &StoppedState { stopped: false }).is_err() {
                crate::logln!("start: the state could not be written; still stopped");
                return Err("write_failed");
            }
            c.on = true;
            c.since = now_iso();
            c.node_ends.clear();
            c.emit(json!({"kind": "service", "state": "on"}));
            let keys: Vec<WKey> = c.worlds.iter().map(|w| w.key).collect();
            for k in keys {
                if let Some(w) = c.world_mut(k) {
                    w.state = WState::Reading;
                }
                c.emit_world(k);
            }
        }
        crate::logln!("started");
        self.ui().state(true);
        self.start_worlds();
        self.poke();
        Ok(())
    }

    pub fn quit(self: &Arc<Self>) {
        {
            let mut c = self.lock();
            c.emit(json!({"kind": "service", "state": "quitting"}));
            if let Some(n) = c.node.take() {
                n.end();
            }
        }
        crate::logln!("quit");
        let _ = self.quit_tx.send(());
    }

    pub fn is_on(&self) -> bool {
        self.lock().on
    }
}

/// Kept for the verbs and the door: the set-aside names (`status`).
pub fn status_json(svc: &Service, c: &Core) -> Value {
    let mut v = json!({
        "version": svc.version, "state": c.state_str(), "since": c.since, "started": svc.started,
        "worlds": c.listed().count(), "attachments": c.attachments.len(), "problems": c.problems.len(),
        "set_aside": c.set_aside,
    });
    if svc.test_build() {
        v["test"] = json!({
            "watches": c.watches, "open_files": c.open_reads.max(0),
            "node_child": c.node.as_ref().map(|n| n.pid),
            "whole_reads": c.whole_reads, "file_reads": c.file_reads,
        });
    }
    v
}

pub fn kept_token_ok(t: &[u8]) -> bool {
    kept::token_ok(t)
}

/// The tray's stop question (§2i): every attached AI app's shown name, each once, in the order they
/// attached; unnamed programs, however many, count as one name.
pub fn stop_text(c: &Core) -> String {
    let mut names: Vec<Option<String>> = vec![];
    for a in &c.attachments {
        let n = match &a.name {
            Some(n) if !n.is_empty() => Some(a.shown()),
            _ => None,
        };
        if !names.contains(&n) {
            names.push(n);
        }
    }
    stop_sentence(&names)
}

pub fn stop_sentence(names: &[Option<String>]) -> String {
    if names.is_empty() {
        return "Stop the service? No AI can attach until you start it again. Your folder stays as it is.".into();
    }
    let word = |i: usize, n: &Option<String>| match n {
        Some(s) => s.clone(),
        None if i == 0 => "An unnamed program".into(),
        None => "an unnamed program".into(),
    };
    let parts: Vec<String> = names.iter().enumerate().map(|(i, n)| word(i, n)).collect();
    let joined = match parts.len() {
        1 => parts[0].clone(),
        n => format!("{} and {}", parts[..n - 1].join(", "), parts[n - 1]),
    };
    let its = if names.len() > 1 { "their" } else { "its" };
    format!("Stop the service? {joined} will lose {its} OnlyWorlds tools until you start it again. Your folder stays as it is.")
}

#[cfg(test)]
mod stop_tests {
    use super::stop_sentence;
    #[test]
    fn names() {
        let s = |v: &[Option<&str>]| stop_sentence(&v.iter().map(|x| x.map(str::to_string)).collect::<Vec<_>>());
        assert_eq!(s(&[Some("Claude Code")]), "Stop the service? Claude Code will lose its OnlyWorlds tools until you start it again. Your folder stays as it is.");
        assert_eq!(s(&[Some("Claude Code"), Some("Codex")]), "Stop the service? Claude Code and Codex will lose their OnlyWorlds tools until you start it again. Your folder stays as it is.");
        assert_eq!(s(&[Some("Claude Code"), Some("Codex"), Some("Claude")]), "Stop the service? Claude Code, Codex and Claude will lose their OnlyWorlds tools until you start it again. Your folder stays as it is.");
        assert_eq!(s(&[None]), "Stop the service? An unnamed program will lose its OnlyWorlds tools until you start it again. Your folder stays as it is.");
        assert_eq!(s(&[Some("Codex"), None]), "Stop the service? Codex and an unnamed program will lose their OnlyWorlds tools until you start it again. Your folder stays as it is.");
        assert_eq!(s(&[]), "Stop the service? No AI can attach until you start it again. Your folder stays as it is.");
    }
}
