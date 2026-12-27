//! The shell as the panel's hand (job 2's §2c, §2d, §8.3): a control client of the service. The
//! shell holds the connection to the door and the token; no page ever holds the token. It keeps the
//! state the service answers with and every event after it, and gives the `chrome` view that state
//! (`panel_state`, `panel:state`) and those events (`panel:event`), each with the run's `started`
//! and a `rev` that grows.
//!
//! The service's door (its named pipe, its verbs) is Windows-only: off Windows the panel never finds
//! a service, and the door's half of this file is not built.

// Off Windows the AI part has one look, `no_service` (the page folds it to one line at the window's
// foot), and the door's helpers are left unused here until the service is ported (rung two there).
#![cfg_attr(not(windows), allow(dead_code))]

use crate::shell::boot;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, EventTarget, Manager, Webview};
#[cfg(windows)]
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot, Notify};

pub const CHROME: &str = "chrome";
pub const ATLAS: &str = "atlas";

/// Only the `chrome` view, on its own origin, reaches the panel's commands (§2b).
pub fn chrome_only(w: &Webview) -> Result<(), Value> {
    if w.label() != CHROME {
        return Err(err("not_allowed", "This view has no access to the panel's commands."));
    }
    match w.url() {
        Ok(u) if crate::shell::is_window_origin(&u) => Ok(()),
        _ => Err(err("not_allowed", "This page has no access to the panel's commands.")),
    }
}

fn err(code: &str, message: &str) -> Value {
    json!({"code": code, "message": message})
}

/// Off Windows there is no service to start: Start is refused and the look stays `no_service`
/// (else it would move to `starting`, then `missing`, and the page would draw the Windows panel).
fn service_here() -> Result<(), Value> {
    if cfg!(windows) {
        Ok(())
    } else {
        Err(err("not_allowed", "Connecting an AI app works only on Windows."))
    }
}

// ---- the test build's switch for `drawn` (the owner's run 1, M1) ----

/// 0 drawn no, 1 drawn yes, 2 no switch: the window's own state decides.
static TEST_DRAWN: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(2);

/// The test build's stand-in for "shown and not minimized", set by the file `OW_DESKTOP_TEST_DRAWN`
/// names; None in the shipped build, and in a test build without the switch.
pub fn test_drawn() -> Option<bool> {
    match TEST_DRAWN.load(Ordering::SeqCst) {
        0 => Some(false),
        1 => Some(true),
        _ => None,
    }
}

/// The test build: a hidden window minimized and restored with no window shown. The file
/// `OW_DESKTOP_TEST_DRAWN` names holds `0` or `1`; each change is a change of `drawn`, taken by
/// the same road a minimize or a restore takes (`set_drawn`).
#[cfg(feature = "test-build")]
pub fn watch_test_drawn(p: Arc<Panel>) {
    let Some(file) = std::env::var_os("OW_DESKTOP_TEST_DRAWN").filter(|s| !s.is_empty()).map(PathBuf::from) else { return };
    std::thread::spawn(move || loop {
        let v = match std::fs::read_to_string(&file).map(|s| s.trim().to_string()).as_deref() {
            Ok("0") => 0,
            Ok("1") => 1,
            _ => 2,
        };
        if TEST_DRAWN.swap(v, Ordering::SeqCst) != v && v != 2 {
            // by the road a minimize or a restore takes, and logged by it
            crate::shell::place(&p.app);
        }
        std::thread::sleep(Duration::from_millis(40));
    });
}

/// The test build: the number held by the file a switch names, read at each use; None when the
/// switch is unset, the file absent or not a number.
#[cfg(feature = "test-build")]
pub fn test_file_n(var: &str) -> Option<u64> {
    let f = std::env::var_os(var).filter(|s| !s.is_empty())?;
    std::fs::read_to_string(f).ok()?.trim().parse().ok()
}

// ---- where the service lives (§8.2) ----

/// The service's program, beside the app's (the test build: `OW_DESKTOP_SERVICE_EXE` when set).
pub fn service_exe() -> PathBuf {
    #[cfg(feature = "test-build")]
    if let Some(p) = std::env::var_os("OW_DESKTOP_SERVICE_EXE").filter(|s| !s.is_empty()) {
        return PathBuf::from(p);
    }
    boot().install_dir.join("onlyworlds-service.exe")
}

/// The service's data folder, where its token is: the test build keeps it inside the app's data
/// folder (`service`) unless `OW_SERVICE_DATA_DIR` is set; the shipped build, the service's own.
pub fn service_data_dir() -> PathBuf {
    #[cfg(feature = "test-build")]
    {
        if let Some(p) = std::env::var_os("OW_SERVICE_DATA_DIR").filter(|s| !s.is_empty()) {
            return PathBuf::from(p);
        }
        return boot().data_dir.join("service");
    }
    #[allow(unreachable_code)]
    dirs::data_local_dir().unwrap_or_default().join("OnlyWorlds").join("service")
}

/// The test build's pipe suffix: `OW_SERVICE_PIPE`, else `desktop-test`; the shipped build none.
fn pipe_suffix() -> Option<String> {
    #[cfg(feature = "test-build")]
    {
        return Some(std::env::var("OW_SERVICE_PIPE").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "desktop-test".into()));
    }
    #[allow(unreachable_code)]
    None
}

#[cfg(windows)]
fn pipe_name() -> Option<String> {
    let sid = crate::winsys::user_sid().ok()?;
    Some(match pipe_suffix() {
        Some(s) => format!(r"\\.\pipe\onlyworlds.service.{sid}.{s}"),
        None => format!(r"\\.\pipe\onlyworlds.service.{sid}"),
    })
}

/// The environment the shell gives every verb it runs: the test build's two defaults (§8.2).
fn verb_env() -> Vec<(String, String)> {
    #[allow(unused_mut)]
    let mut env = vec![];
    #[cfg(feature = "test-build")]
    {
        env.push(("OW_SERVICE_DATA_DIR".to_string(), service_data_dir().to_string_lossy().into_owned()));
        env.push(("OW_SERVICE_PIPE".to_string(), pipe_suffix().unwrap_or_default()));
    }
    env
}

// ---- the verbs (§2c): no console window, output read from a pipe ----

pub enum VerbOut {
    /// The verb's one line of JSON.
    Json(Value),
    /// The program could not be started: the system's own reason.
    NotStarted(String),
}

#[cfg(windows)]
pub fn run_verb(args: &[&str], wait: Duration) -> VerbOut {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let exe = service_exe();
    let mut cmd = std::process::Command::new(&exe);
    cmd.args(args).creation_flags(CREATE_NO_WINDOW).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null());
    for (k, v) in verb_env() {
        cmd.env(k, v);
    }
    let child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return VerbOut::NotStarted(os_reason(&e)),
    };
    // a handle of the shell's own to the verb's process, taken before the waiting thread owns the
    // child: while it is held the process cannot go and its pid be taken by another (gate 2, A2-N2)
    let held = {
        use std::os::windows::io::AsHandle;
        child.as_handle().try_clone_to_owned().ok()
    };
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });
    match rx.recv_timeout(wait) {
        Ok(Ok(out)) => {
            let text = String::from_utf8_lossy(&out.stdout);
            let line = text.lines().rev().find(|l| l.trim_start().starts_with('{')).unwrap_or("");
            VerbOut::Json(serde_json::from_str(line).unwrap_or(json!({"error": {"code": "bad_answer", "message": ""}})))
        }
        _ => {
            // a verb past its wait is stopped by the handle held from its start, never by a pid looked
            // up again (gate 1, A-N7; gate 2, A2-N2), and the thread waiting on it ends with it
            if let Some(h) = held.as_ref() {
                stop_held(h);
            }
            VerbOut::Json(json!({"error": {"code": "not_running", "message": "no answer in time"}}))
        }
    }
}

// Rung two off Windows: the service's verbs run with no console once the service is ported there.
// Until then no verb runs, and each answers as a program that did not start.
#[cfg(not(windows))]
pub fn run_verb(_args: &[&str], _wait: Duration) -> VerbOut {
    VerbOut::NotStarted("The service is not on this system yet.".into())
}

/// Ends the process behind a handle the shell holds (a process that has ended already is left as it is).
#[cfg(windows)]
fn stop_held(h: &std::os::windows::io::OwnedHandle) {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::System::Threading::TerminateProcess;
    unsafe {
        TerminateProcess(h.as_raw_handle() as _, 1);
    }
}

/// The system's reason as the system gave it (its own words, from FormatMessage).
fn os_reason(e: &std::io::Error) -> String {
    let s = e.to_string();
    // "The system cannot find the file specified. (os error 2)": the system's words, without Rust's tail
    match s.rfind(" (os error") {
        Some(i) => s[..i].trim().to_string(),
        None => s,
    }
}

// ---- the state ----

#[derive(Clone, Default)]
pub struct Open {
    pub entry: Option<String>,
    pub name: Option<String>,
    pub browser: bool,
    pub folder: Option<String>,
    pub world: Option<Value>,
    pub hold_error: Option<String>,
    /// A token of the shell's own vault, as Atlas keeps it (never a path).
    pub vault: Option<String>,
    /// Its folder is being looked up: `folder` is not known yet, which is not "no folder".
    pub looking: bool,
}

impl Open {
    /// Whether the service is still to be asked to hold it, or to be told why it cannot be.
    fn to_hold(&self) -> bool {
        !self.browser && !self.looking && self.world.is_none()
    }
}

#[derive(Clone, Copy, Default)]
pub struct Rect {
    pub x: i64,
    pub y: i64,
    pub width: i64,
    pub height: i64,
    pub panel_width: i64,
    pub scale: f64,
}

struct Core {
    rev: u64,
    look: &'static str,
    reason: Option<Value>,
    open: Option<Open>,
    rect: Rect,
    door: Option<Value>,
    /// requests waiting for their answer, by id, each with the connection it was sent on
    waiting: HashMap<u64, (u64, oneshot::Sender<Value>)>,
    sender: Option<mpsc::UnboundedSender<String>>,
    /// the live connection's number, growing; `sender` writes to it
    conn: u64,
    /// a new connection is being made at once (a change of `drawn`, or a drop made again): a press
    /// waits for it rather than being refused (the owner's run 1, M1)
    handing: bool,
    /// the connections handed over and still read for their presses' answers (`drain`): the
    /// presses sent on them are theirs to answer or drop, never the door-gone road's (gate of leg 8, S-3)
    draining: HashSet<u64>,
    /// whether the subscription shows questions (the page drawn)
    asks: bool,
    /// a hold in flight, for the open entry
    holding: Option<String>,
    /// the hold's next try (an error other than the two that promise no retry)
    retry_hold: bool,
    /// the hold's retry loop that may run: each new one ends the one before (gate 2, A2-N4)
    retry_gen: u64,
    /// the entry whose folder the service could not read, and how often in a row (`retry_after`)
    unread: Option<(String, u32)>,
    sights: Sights,
    /// the open entry whose vault value is being resolved again on the 5 s clock (B-S7), and the
    /// loop that does it: one per world; the same world observed again joins it (gate 2, A2-N4)
    resolving: Option<(String, u64)>,
    resolve_gen: u64,
    /// Each new subscription's mark, growing (gate 2, B2-M1): on a new mark the page reads the
    /// record and the problems again, so what came while the subscription was down is not lost.
    sub: u64,
    /// The tab that is on (`atlas`, or a tool's id); whether that tool has drawn nothing yet; and how
    /// often a tool read the open world again, growing (each runs the thin line under the row once).
    tab: String,
    /// The press that word is of.
    tab_press: u64,
    opening: bool,
    reads: u64,
    /// What the row says beside the tabs until the next press: the tool that did not open, or stopped;
    /// and that Atlas's last save, asked for at the press, has not landed.
    lost: Option<String>,
    unsaved: bool,
}

/// How long until a refused hold is asked for again: 5 s. A folder that could not be read, `before` times in a
/// row until now, is asked for less and less often, once a minute, and after an hour of that every ten: for each
/// try the service starts its reader anew, and every other world an AI reads is read again with it.
fn retry_after(code: &str, before: u32) -> Duration {
    Duration::from_secs(match (code, before) {
        ("unreadable", 0..=3) => 5 << before,
        ("unreadable", 4..=63) => 60,
        ("unreadable", _) => 600,
        _ => 5,
    })
}

impl Core {
    fn new() -> Core {
        Core { rev: 1, look: FIRST_LOOK, reason: None, open: None, rect: Rect::default(), door: None, waiting: HashMap::new(), sender: None, conn: 0, handing: false, draining: HashSet::new(), asks: true, holding: None, retry_hold: false, retry_gen: 0, unread: None, sights: Sights::default(), resolving: None, resolve_gen: 0, sub: 0, tab: ATLAS.into(), tab_press: 0, opening: false, reads: 0, lost: None, unsaved: false }
    }

    /// The open world as a sighting has it; false when a later one is here already.
    fn observe(&mut self, o: Option<Open>, sight: u64) -> bool {
        if !self.sights.is_newest(sight) {
            return false;
        }
        // the same world observed again joins the resolve loop that runs for it; another ends it
        let same = self.resolving.as_ref().is_some_and(|r| o.as_ref().and_then(|x| x.entry.as_deref()) == Some(r.0.as_str()));
        if !same {
            self.resolving = None;
        }
        self.open = o;
        self.holding = None;
        self.retry_hold = false;
        true
    }
}

/// How a connection's serving ended: it ended (or failed), or it was handed over (M1).
#[cfg(windows)]
enum Served {
    Ended,
    Handed(Handover),
}

/// What came first of a connection's three waits.
enum Next {
    Line(std::io::Result<Option<String>>),
    WriterGone,
    Other,
}

/// The first of: the next line (cancel safe: a line not yet whole stays in the reader's buffer), the
/// writer's end, and one other wait. Written by hand, as the shell's tokio has no `select!`.
async fn first_of(line: impl std::future::Future<Output = std::io::Result<Option<String>>>, wdone: &mut oneshot::Receiver<()>, other: impl std::future::Future) -> Next {
    use std::future::Future;
    use std::task::Poll;
    let mut line = std::pin::pin!(line);
    let mut other = std::pin::pin!(other);
    std::future::poll_fn(|cx| {
        if let Poll::Ready(l) = line.as_mut().poll(cx) {
            return Poll::Ready(Next::Line(l));
        }
        if std::pin::Pin::new(&mut *wdone).poll(cx).is_ready() {
            return Poll::Ready(Next::WriterGone);
        }
        if other.as_mut().poll(cx).is_ready() {
            return Poll::Ready(Next::Other);
        }
        Poll::Pending
    })
    .await
}

/// A connection handed over: read until the presses sent on it are answered, then closed.
#[cfg(windows)]
struct Handover {
    conn: u64,
    lines: tokio::io::Lines<BufReader<tokio::io::ReadHalf<tokio::net::windows::named_pipe::NamedPipeClient>>>,
    tx: mpsc::UnboundedSender<String>,
    writer: tauri::async_runtime::JoinHandle<()>,
    wdone: oneshot::Receiver<()>,
}

/// The look before the shell has looked for the service. Off Windows it is the look that stays:
/// this system has no service (rung one there), and the page folds the AI part to one line at the
/// window's foot.
#[cfg(windows)]
const FIRST_LOOK: &str = "starting";
#[cfg(not(windows))]
const FIRST_LOOK: &str = "no_service";

pub struct Panel {
    app: AppHandle,
    core: Mutex<Core>,
    next_id: AtomicU64,
    /// wakes the door's loop to look again at once
    wake: Notify,
    /// `drawn` changed: the live connection is handed over to a new one with the new `asks`
    resub: Notify,
    starting: AtomicBool,
    /// the window is drawn: shown and not minimized (a hidden test build counts as drawn)
    drawn: AtomicBool,
    /// The window's title the shell last set (never read back from the window), and the one a new
    /// state asks for: set, with the taskbar's flash, only after `core` is released (gate 1, A-M1).
    title_set: Mutex<String>,
    title_due: Mutex<Option<String>>,
    flash_due: AtomicBool,
}

impl Panel {
    pub fn new(app: AppHandle) -> Arc<Panel> {
        Arc::new(Panel {
            app,
            core: Mutex::new(Core::new()),
            next_id: AtomicU64::new(10),
            wake: Notify::new(),
            resub: Notify::new(),
            starting: AtomicBool::new(false),
            drawn: AtomicBool::new(true),
            title_set: Mutex::new(String::new()),
            title_due: Mutex::new(None),
            flash_due: AtomicBool::new(false),
        })
    }

    fn state_of(c: &Core) -> Value {
        let open = c.open.as_ref().map(|o| {
            json!({
                "entry": o.entry, "name": o.name,
                "kind": if o.browser { "browser" } else { "folder" },
                "folder": o.folder, "world": o.world, "hold_error": o.hold_error,
            })
        });
        json!({
            "rev": c.rev,
            "service": {"look": c.look, "reason": c.reason},
            "open": open,
            "rect": {"x": c.rect.x, "y": c.rect.y, "width": c.rect.width, "height": c.rect.height, "panel_width": c.rect.panel_width, "scale": c.rect.scale},
            "door": c.door,
            "sub": c.sub,
            "tab": c.tab,
            "opening": c.opening,
            "reads": c.reads,
            "lost": c.lost,
            "unsaved": c.unsaved,
            "tools": crate::tools::tools().iter().map(|t| json!({"id": t.id, "title": t.title, "line": t.line})).collect::<Vec<_>>(),
        })
    }

    pub fn state(&self) -> Value {
        Self::state_of(&self.core.lock().unwrap())
    }

    /// A new state: its rev moved on, sent to `chrome` alone; the window's title it asks for (§2b) is
    /// set by `after`, once `core` is released. Sending the event waits on nothing: it posts the script
    /// to the main thread and returns (tauri-runtime-wry's `eval_script`, built without `tracing`).
    fn changed(&self, c: &mut Core) {
        c.rev += 1;
        let s = Self::state_of(c);
        let _ = self.app.emit_to(EventTarget::webview(CHROME), "panel:state", s);
        *self.title_due.lock().unwrap() = Some(title_of(c));
    }

    /// What a new state asks of the window, done with `core` released (gate 1, A-M1): the main thread
    /// takes `core` in `shell::place`, so nothing that waits on the main thread is ever called under
    /// it. The title is compared with the one the shell last set, never read back from the window.
    fn after(&self) {
        {
            let mut last = self.title_set.lock().unwrap();
            let due = self.title_due.lock().unwrap().take();
            if let Some(t) = due {
                if *last != t {
                    // a setter: it posts to the main thread and does not wait
                    crate::shell::set_title(&self.app, &t);
                    *last = t;
                }
            }
        }
        if self.flash_due.swap(false, Ordering::SeqCst) {
            crate::shell::flash_for_question();
        }
    }

    fn set_look(&self, look: &'static str, reason: Option<Value>) {
        {
            let mut c = self.core.lock().unwrap();
            if c.look == look && c.reason == reason {
                return;
            }
            c.look = look;
            c.reason = reason;
            self.changed(&mut c);
        }
        self.after();
    }

    pub fn set_rect(&self, r: Rect) {
        {
            let mut c = self.core.lock().unwrap();
            let same = c.rect.x == r.x && c.rect.y == r.y && c.rect.width == r.width && c.rect.height == r.height && c.rect.panel_width == r.panel_width && c.rect.scale == r.scale;
            if same {
                return;
            }
            c.rect = r;
            self.changed(&mut c);
        }
        self.after();
    }

    pub fn rect(&self) -> Rect {
        self.core.lock().unwrap().rect
    }

    /// Which tab is on, for the row above Atlas (`tools.rs` turns them), as `press` left it: the word of
    /// an earlier press that comes late changes nothing. `lost`: the tool that is gone from the row by it.
    pub fn set_tab(&self, press: u64, tab: &str, opening: bool, lost: Option<&str>) {
        {
            let mut c = self.core.lock().unwrap();
            if press < c.tab_press {
                return;
            }
            if press > c.tab_press {
                c.unsaved = false;
            }
            c.lost = lost.map(Into::into);
            c.tab_press = press;
            c.tab = tab.into();
            c.opening = opening;
            self.changed(&mut c);
        }
        self.after();
    }

    /// Whether the save `press` asked Atlas for is still to land; the word of an earlier press changes nothing.
    pub fn set_unsaved(&self, press: u64, unsaved: bool) {
        {
            let mut c = self.core.lock().unwrap();
            if press != c.tab_press || c.unsaved == unsaved {
                return;
            }
            c.unsaved = unsaved;
            self.changed(&mut c);
        }
        self.after();
    }

    /// The tool that is on reads the open world again.
    pub fn read_again(&self) {
        {
            let mut c = self.core.lock().unwrap();
            c.reads += 1;
            self.changed(&mut c);
        }
        self.after();
    }

    /// The folder world Atlas has open, as it was last observed: its entry, its name and the value of the
    /// shell's vault that names its folder. None for no world, or one kept inside the app.
    pub fn folder_world(&self) -> Option<(String, String, Option<String>)> {
        let c = self.core.lock().unwrap();
        let o = c.open.as_ref().filter(|o| !o.browser)?;
        Some((o.entry.clone()?, o.name.clone().unwrap_or_default(), o.vault.clone()))
    }
    pub fn folder_world_open(&self) -> bool {
        self.folder_world().is_some()
    }

    /// Whether the window is drawn; a change makes the subscription again with `asks` to match (§2c).
    ///
    /// The owner's run 1, M1: this sent the writer its empty line and counted on the connection
    /// closing. It did not: the writer ended, but a named pipe's `shutdown` is only a flush (tokio's
    /// `NamedPipeClient::poll_shutdown`), and the read half kept the pipe open. The service saw no
    /// end, its events kept coming on the old subscription, `run` never made a new one, and `sender`
    /// was left writing to a writer that had gone: every press `not_running`, the look `Running`.
    /// Now the serving loop hands the connection over: a new one is made and subscribed, presses
    /// sent meanwhile wait for it, and the old one is closed once the presses sent on it are answered.
    /// Whether it changed.
    pub fn set_drawn(&self, drawn: bool) -> bool {
        if self.drawn.swap(drawn, Ordering::SeqCst) == drawn {
            return false;
        }
        self.resub.notify_one();
        true
    }

    /// The presses still waiting on a connection that has ended: answered `not_running` at once.
    fn drop_waiting(&self, conn: u64) {
        let mut c = self.core.lock().unwrap();
        let gone: Vec<u64> = c.waiting.iter().filter(|(_, (n, _))| *n == conn).map(|(k, _)| *k).collect();
        for k in gone {
            c.waiting.remove(&k);
        }
    }

    // ---- requests through the door ----

    /// One request on the live connection; Err is the error to answer the page with.
    pub async fn request(&self, method: &str, params: Value) -> Result<Value, Value> {
        let (tx, rx) = oneshot::channel();
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let line = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}).to_string();
        // while a new connection is being made at once (a minimize, a restore, a drop made again),
        // the press waits for it, up to 10 s, rather than being refused (the owner's run 1, M1)
        let until = std::time::Instant::now() + Duration::from_secs(10);
        let mut tx = Some(tx);
        loop {
            {
                let mut c = self.core.lock().unwrap();
                if let Some(s) = c.sender.clone() {
                    let conn = c.conn;
                    c.waiting.insert(id, (conn, tx.take().expect("sent once")));
                    if s.send(line.clone()).is_err() {
                        c.waiting.remove(&id);
                        return Err(err("not_running", "There is no service."));
                    }
                    break;
                }
                if !c.handing || std::time::Instant::now() >= until {
                    return Err(err("not_running", "There is no service."));
                }
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let wait = if method == "ow/hold" { 600 } else { 120 };
        let answered = tokio::time::timeout(Duration::from_secs(wait), rx).await;
        if answered.is_err() {
            self.core.lock().unwrap().waiting.remove(&id);
        }
        match answered {
            Ok(Ok(v)) => {
                if let Some(r) = v.get("result") {
                    Ok(r.clone())
                } else {
                    let e = &v["error"];
                    let code = e.pointer("/data/code").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| if e["code"] == -32601 { "method_not_found".into() } else { "bad_request".into() });
                    let mut out = json!({"code": code, "message": e["message"]});
                    if let Some(w) = e.pointer("/data/where") {
                        out["where"] = w.clone();
                    }
                    Err(out)
                }
            }
            // the door went away mid-call
            _ => Err(err("not_running", "The service went away.")),
        }
    }

    pub fn started(&self) -> Value {
        self.core.lock().unwrap().door.as_ref().and_then(|d| d.get("started").cloned()).unwrap_or(Value::Null)
    }
    pub fn has_door(&self) -> bool {
        self.core.lock().unwrap().door.is_some()
    }
    pub fn look(&self) -> &'static str {
        self.core.lock().unwrap().look
    }

    /// The method's own JSON, with the run's `started` beside it (§8.3).
    pub async fn door_call(&self, method: &str, params: Value) -> Result<Value, Value> {
        let mut r = self.request(method, params).await?;
        // read after the answer: a press that waited out a hand-over may be answered by a new run,
        // whose subscription came before the answer on that connection (the gate of leg 8, N1)
        let started = self.started();
        if let Some(o) = r.as_object_mut() {
            o.insert("started".into(), started);
        } else {
            r = json!({"result": r, "started": started});
        }
        Ok(r)
    }

    // ---- the door's loop ----

    pub fn spawn(self: &Arc<Self>) {
        let me = self.clone();
        tauri::async_runtime::spawn(async move { me.run().await });
    }

    #[cfg(windows)]
    async fn run(self: Arc<Self>) {
        // §2c: Atlas is shown first; then the shell looks for the service
        let mut first = true;
        let mut had_door = false;
        loop {
            match self.connect().await {
                Ok(conn) => {
                    had_door = true;
                    let mut next = Some(conn);
                    let mut again = 0;
                    while let Some(conn) = next.take() {
                        let began = std::time::Instant::now();
                        if let Served::Handed(old) = self.serve(conn).await {
                            // a change of `drawn`: no drop, so not counted; the old connection is
                            // closed once the presses sent on it are answered
                            self.core.lock().unwrap().draining.insert(old.conn);
                            let me = self.clone();
                            tauri::async_runtime::spawn(async move { me.drain(old).await });
                            if let Ok(c) = self.connect().await {
                                next = Some(c);
                                continue;
                            }
                            // its new connection refused: made again as a drop's is, below, before
                            // the road of a door gone for good (the gate of leg 8, S-3)
                        }
                        if began.elapsed() > Duration::from_secs(5) {
                            again = 0;
                        }
                        // a dropped subscription (or one made again for `asks`) is made again at once
                        // (§2c); the door gone for good falls through to the not-running look
                        again += 1;
                        if again <= 3 {
                            if let Ok(c) = self.connect().await {
                                next = Some(c);
                            }
                        }
                    }
                    // the door went away without a Stop (quit, killed, replaced): the not-running look
                    let mut c = self.core.lock().unwrap();
                    c.door = None;
                    c.sender = None;
                    c.handing = false;
                    // the presses still waiting, bar those on a connection being drained: `drain`
                    // answers those, or drops them when it ends (the gate of leg 8, S-3)
                    let Core { waiting, draining, .. } = &mut *c;
                    waiting.retain(|_, (n, _)| draining.contains(n));
                    if let Some(o) = c.open.as_mut() {
                        o.world = None;
                        o.hold_error = None;
                    }
                    c.holding = None;
                    c.look = "not_running";
                    c.reason = None;
                    self.changed(&mut c);
                    drop(c);
                    self.after();
                }
                Err(Reach::NotOurs) => {
                    self.set_look("failed", Some(json!({"code": "not_ours", "text": null})));
                }
                Err(Reach::NotRunning) => {
                    if first {
                        self.first_look().await;
                        first = false;
                        continue;
                    }
                    if had_door && self.look() != "not_running" && !self.starting.load(Ordering::SeqCst) {
                        self.set_look("not_running", None);
                    }
                }
            }
            first = false;
            let _ = tokio::time::timeout(Duration::from_secs(2), self.wake.notified()).await;
        }
    }

    // Off Windows the shell looks for no service: the look stays `no_service` (`FIRST_LOOK`).
    #[cfg(not(windows))]
    async fn run(self: Arc<Self>) {}

    /// No door at the start: the kept state says whether the person had stopped it; if not, start it.
    async fn first_look(&self) {
        let exe = service_exe();
        if !exe.is_file() {
            let reason = match std::fs::metadata(&exe) {
                Err(e) => os_reason(&e),
                Ok(_) => "The service's program is not a file.".into(),
            };
            self.set_look("missing", Some(json!({"code": "system", "text": reason})));
            return;
        }
        let status = tauri::async_runtime::spawn_blocking(|| run_verb(&["status"], Duration::from_secs(15))).await.ok();
        match status {
            Some(VerbOut::Json(v)) if v["state"] == "not_running" && v["stopped"] == true => {
                self.set_look("stopped", None);
            }
            Some(VerbOut::Json(v)) if v["state"] == "not_ours" => {
                self.set_look("failed", Some(json!({"code": "not_ours", "text": null})));
            }
            Some(VerbOut::NotStarted(text)) => {
                self.set_look("missing", Some(json!({"code": "system", "text": text})));
            }
            _ => {
                let _ = self.start_by_verb().await;
            }
        }
    }

    /// The `start` verb (§2c): only when there is no door. Answers the look it leaves.
    pub async fn start_by_verb(&self) -> &'static str {
        #[cfg(windows)]
        if crate::winsys::is_elevated() {
            // the shell reads its own elevation and does not run `start`
            self.set_look("failed", Some(json!({"code": "elevated", "text": null})));
            return "failed";
        }
        if self.starting.swap(true, Ordering::SeqCst) {
            return "starting";
        }
        let before = self.look();
        self.set_look("starting", None);
        let out = tauri::async_runtime::spawn_blocking(|| run_verb(&["start"], Duration::from_secs(20))).await.ok();
        let look = match out {
            Some(VerbOut::Json(v)) => {
                if let Some(code) = v.pointer("/error/code").and_then(Value::as_str) {
                    match code {
                        "not_ours" => {
                            self.set_look("failed", Some(json!({"code": "not_ours", "text": null})));
                            "failed"
                        }
                        _ => {
                            self.set_look("failed", Some(json!({"code": "not_running", "text": null})));
                            "failed"
                        }
                    }
                } else if v["state"] == "stopped" {
                    // a `start` whose answer reads stopped: the page says it did not start (§2g.1)
                    self.set_look("stopped", None);
                    "stopped"
                } else {
                    // on: the door is looked for at once, and the panel fills from it
                    self.set_look(if before == "stopped" { "stopped" } else { "not_running" }, None);
                    "on"
                }
            }
            Some(VerbOut::NotStarted(text)) => {
                self.set_look("missing", Some(json!({"code": "system", "text": text})));
                "missing"
            }
            None => {
                self.set_look("failed", Some(json!({"code": "not_running", "text": null})));
                "failed"
            }
        };
        self.starting.store(false, Ordering::SeqCst);
        self.wake.notify_one();
        look
    }

    #[cfg(windows)]
    async fn connect(&self) -> Result<tokio::net::windows::named_pipe::NamedPipeClient, Reach> {
        use std::os::windows::io::AsRawHandle;
        use tokio::net::windows::named_pipe::ClientOptions;
        let Some(name) = pipe_name() else { return Err(Reach::NotRunning) };
        // the test build: `OW_DESKTOP_TEST_REFUSE_CONNECT` names a file; while it holds a count above
        // 0, each connect takes one off and fails as a pipe that cannot be opened (the gate of leg 8,
        // S-3: the service refusing the first connect after a flip)
        #[cfg(feature = "test-build")]
        if let Some(n) = test_file_n("OW_DESKTOP_TEST_REFUSE_CONNECT").filter(|n| *n > 0) {
            if let Some(f) = std::env::var_os("OW_DESKTOP_TEST_REFUSE_CONNECT") {
                let _ = std::fs::write(f, (n - 1).to_string());
            }
            return Err(Reach::NotRunning);
        }
        // the test build: `OW_DESKTOP_TEST_HOLD_CONNECT` names a file; while it holds a number of ms,
        // each connect waits that long before it opens the pipe (the gate of leg 8, N1: a press that
        // waits out a hand-over answered by a run started meanwhile)
        #[cfg(feature = "test-build")]
        if let Some(ms) = test_file_n("OW_DESKTOP_TEST_HOLD_CONNECT") {
            tokio::time::sleep(Duration::from_millis(ms)).await;
        }
        let end = std::time::Instant::now() + Duration::from_secs(3);
        let client = loop {
            let mut o = ClientOptions::new();
            o.security_qos_flags(crate::winsys::SQOS_IDENTIFICATION);
            match o.open(&name) {
                Ok(c) => break c,
                Err(e) if e.raw_os_error() == Some(231) && std::time::Instant::now() < end => tokio::time::sleep(Duration::from_millis(30)).await,
                Err(e) if e.raw_os_error() == Some(5) => return Err(Reach::NotOurs),
                Err(_) => return Err(Reach::NotRunning),
            }
        };
        // D3: the token goes only to a pipe whose server is the very program beside the app
        if !crate::winsys::server_is(client.as_raw_handle() as _, &service_exe()) {
            return Err(Reach::NotOurs);
        }
        Ok(client)
    }

    /// One connection: hello, subscribe, then every answer and event until it ends, or until
    /// `drawn` changes and it is handed over (M1).
    #[cfg(windows)]
    async fn serve(self: &Arc<Self>, conn: tokio::net::windows::named_pipe::NamedPipeClient) -> Served {
        let Some(token) = read_token(&service_data_dir()) else { return Served::Ended };
        let (r, mut w) = tokio::io::split(conn);
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        let (wdone_tx, mut wdone) = oneshot::channel::<()>();
        // the writer: one line at a time; an empty line ends it. Its end does not close the pipe (a
        // named pipe's `shutdown` is only a flush, and the read half holds it open): it says so on
        // `wdone`, and the reader below then ends too, which closes the pipe (M1)
        let writer = tauri::async_runtime::spawn(async move {
            while let Some(line) = rx.recv().await {
                if line.is_empty() {
                    break;
                }
                if w.write_all(line.as_bytes()).await.is_err() || w.write_all(b"\n").await.is_err() {
                    break;
                }
                let _ = w.flush().await;
            }
            let _ = w.shutdown().await;
            drop(w);
            let _ = wdone_tx.send(());
        });
        let asks = self.drawn.load(Ordering::SeqCst);
        // the test build: `OW_DESKTOP_TEST_HOLD_HELLO` names a file; while it holds a number of ms,
        // each new connection waits that long here, before its hello is queued, so that a press can
        // be pressed into a hand-over's gap (the gate of leg 8, S-1)
        #[cfg(feature = "test-build")]
        if let Some(ms) = test_file_n("OW_DESKTOP_TEST_HOLD_HELLO") {
            tokio::time::sleep(Duration::from_millis(ms)).await;
        }
        // the hello is the shell's own: it never reaches a page (W4). It and the subscribe are queued
        // before `sender` is published, so a press waiting out a hand-over goes after them: the
        // service closes a connection whose first line is not its hello (the gate of leg 8, S-1)
        let _ = tx.send(json!({"jsonrpc": "2.0", "id": 1, "method": "ow/hello", "params": {"token": token, "role": "control", "pid": std::process::id()}}).to_string());
        drop(token);
        let _ = tx.send(json!({"jsonrpc": "2.0", "id": 2, "method": "ow/subscribe", "params": {"asks": asks}}).to_string());
        let me = {
            let mut c = self.core.lock().unwrap();
            c.conn += 1;
            c.sender = Some(tx.clone());
            c.handing = false;
            c.asks = asks;
            c.conn
        };
        let mut lines = BufReader::new(r).lines();
        let handed = loop {
            let next = match first_of(lines.next_line(), &mut wdone, self.resub.notified()).await {
                Next::Line(l) => l,
                Next::WriterGone => break false,
                Next::Other => {
                    // a change of `drawn` since this subscription was made (a change and its undoing
                    // before this loop looked leave nothing to do)
                    if self.drawn.load(Ordering::SeqCst) != asks {
                        break true;
                    }
                    continue;
                }
            };
            let line = match next {
                Ok(Some(l)) => l,
                _ => break false,
            };
            let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
            if v.get("method").and_then(Value::as_str) == Some("ow/event") {
                self.event(v["params"].clone());
                continue;
            }
            match v.get("id").and_then(Value::as_u64) {
                Some(1) => {
                    if v.get("error").is_some() {
                        break false;
                    }
                }
                Some(2) => {
                    let Some(door) = v.get("result").cloned() else { break false };
                    self.subscribed(door);
                }
                Some(id) => {
                    let w = self.core.lock().unwrap().waiting.remove(&id);
                    if let Some((_, w)) = w {
                        let _ = w.send(v);
                    }
                }
                None => {}
            }
        };
        if handed {
            // no new press goes on this connection; presses sent from now wait for the next one
            let mut c = self.core.lock().unwrap();
            if c.conn == me {
                c.sender = None;
                c.handing = true;
            }
            drop(c);
            return Served::Handed(Handover { conn: me, lines, tx, writer, wdone });
        }
        let _ = tx.send(String::new());
        let _ = writer.await;
        drop(lines);
        // the presses sent on it are answered at once; one sent from now waits while `run` makes
        // the connection again, and is refused if it cannot
        self.drop_waiting(me);
        let mut c = self.core.lock().unwrap();
        if c.conn == me {
            c.sender = None;
            c.handing = true;
        }
        Served::Ended
    }

    /// A connection handed over (M1): its answers still reach the presses sent on it; its events are
    /// the new subscription's to give. Closed once none of its presses waits, or when it ends.
    #[cfg(windows)]
    async fn drain(self: Arc<Self>, h: Handover) {
        let Handover { conn, mut lines, tx, writer, mut wdone } = h;
        loop {
            if !self.core.lock().unwrap().waiting.values().any(|(n, _)| *n == conn) {
                break;
            }
            let l = match first_of(lines.next_line(), &mut wdone, tokio::time::sleep(Duration::from_millis(100))).await {
                Next::Line(l) => l,
                Next::WriterGone => break,
                // look again whether a press still waits on it (one may have timed out)
                Next::Other => continue,
            };
            let Ok(Some(line)) = l else { break };
            let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
            if v.get("method").is_some() {
                continue;
            }
            if let Some(id) = v.get("id").and_then(Value::as_u64) {
                let w = {
                    let mut c = self.core.lock().unwrap();
                    match c.waiting.get(&id) {
                        Some((n, _)) if *n == conn => c.waiting.remove(&id),
                        _ => None,
                    }
                };
                if let Some((_, w)) = w {
                    let _ = w.send(v);
                }
            }
        }
        let _ = tx.send(String::new());
        let _ = writer.await;
        drop(lines);
        self.drop_waiting(conn);
        self.core.lock().unwrap().draining.remove(&conn);
    }

    /// A new subscription: its answer is the door; the page gets a new state (§2c).
    fn subscribed(self: &Arc<Self>, door: Value) {
        let mut c = self.core.lock().unwrap();
        c.look = if door["state"] == "stopped" { "stopped" } else { "on" };
        c.reason = None;
        // the open world: kept, as the new door gives it, while the door still holds it; else held
        // again (the service answers a held folder's world). A subscription made again (a drop, a
        // minimize and restore) never takes the open world away from the page (gate 1, B-M5).
        let still = c.open.as_ref().and_then(|o| o.world.as_ref()).and_then(|w| door["worlds"].as_array()?.iter().find(|x| x["id"] == w["id"]).cloned());
        c.door = Some(door);
        if let Some(o) = c.open.as_mut() {
            o.world = still;
            o.hold_error = None;
        }
        c.holding = None;
        c.sub += 1;
        self.changed(&mut c);
        drop(c);
        self.after();
        self.hold_open();
    }

    /// An event of the door: folded into the state, then sent to `chrome` with its rev (§8.3).
    fn event(self: &Arc<Self>, ev: Value) {
        let mut c = self.core.lock().unwrap();
        let Some(door) = c.door.as_mut() else { return };
        fold(door, &ev);
        let started = door["started"].clone();
        let mut look_changed = false;
        let mut came_on = false;
        if ev["kind"] == "service" {
            match ev["state"].as_str() {
                Some("on") => {
                    look_changed = c.look != "on";
                    came_on = true;
                    c.look = "on";
                }
                Some("stopped") => {
                    look_changed = c.look != "stopped";
                    c.look = "stopped";
                }
                _ => {}
            }
        }
        // the open world follows its world events
        if ev["kind"] == "world" {
            if let (Some(o), Some(w)) = (c.open.as_mut(), ev.get("world")) {
                if o.world.as_ref().map(|x| x["id"] == w["id"]).unwrap_or(false) {
                    o.world = Some(w.clone());
                }
            }
            if let (Some(o), Some(g)) = (c.open.as_mut(), ev.get("gone")) {
                if o.world.as_ref().map(|x| &x["id"] == g).unwrap_or(false) {
                    o.world = None;
                }
            }
        }
        c.rev += 1;
        let rev = c.rev;
        let _ = self.app.emit_to(EventTarget::webview(CHROME), "panel:event", json!({"started": started, "rev": rev, "event": ev}));
        if ev["kind"] == "question" && ev.get("question").is_some() {
            // flashed once `core` is released
            self.flash_due.store(true, Ordering::SeqCst);
        }
        if look_changed {
            self.changed(&mut c);
        }
        drop(c);
        self.after();
        if came_on {
            // a folder opened while the service was stopped is held when it is next on (§2d)
            self.hold_open();
        }
    }

    // ---- the open world (§2d, §8.4) ----

    /// What the `atlas` view observed: the open world changed.
    /// False when a later sighting is here already: this one changes nothing.
    pub fn observed(self: &Arc<Self>, o: Option<Open>, sight: u64) -> bool {
        let mut c = self.core.lock().unwrap();
        if !c.observe(o, sight) {
            return false;
        }
        self.changed(&mut c);
        drop(c);
        self.after();
        self.hold_open();
        true
    }

    /// Asks the service to hold the open world's folder; its answer counts only while that world is
    /// still the open one.
    pub fn hold_open(self: &Arc<Self>) {
        // compared on disk, which may wait (a share that does not answer): never on the loop that
        // reads the door's messages, which calls this (gate 2, A2-N5)
        if self.core.lock().unwrap().look == "stopped" {
            let me = self.clone();
            tauri::async_runtime::spawn_blocking(move || me.match_while_stopped());
        }
        let (entry, folder) = {
            let mut c = self.core.lock().unwrap();
            if c.door.is_none() || c.look != "on" {
                return;
            }
            let Some(o) = c.open.as_ref().filter(|o| o.to_hold()) else { return };
            let Some(entry) = o.entry.clone() else { return };
            let Some(folder) = o.folder.clone() else {
                // a vault value the shell cannot resolve: no hold can be asked. Its sentence promises
                // another try, so it is tried again every 5 s while that world is the open one,
                // resolving the vault value again (§2d; gate 1, B-S7)
                let said = o.hold_error.is_some();
                if !said {
                    if let Some(o) = c.open.as_mut() {
                        o.hold_error = Some("no_folder".into());
                    }
                    self.changed(&mut c);
                }
                let again = c.resolving.as_ref().map(|r| r.0.as_str()) != Some(entry.as_str());
                let gen = if again {
                    c.resolve_gen += 1;
                    c.resolving = Some((entry.clone(), c.resolve_gen));
                    c.resolve_gen
                } else {
                    0
                };
                drop(c);
                self.after();
                if again {
                    self.resolve_again(entry, gen);
                }
                return;
            };
            if c.holding.as_deref() == Some(entry.as_str()) {
                return;
            }
            c.holding = Some(entry.clone());
            (entry, folder)
        };
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            let r = me.request("ow/hold", json!({"folder": folder})).await;
            let mut retry = false;
            let mut wait = retry_after("", 0);
            let gen;
            {
                let mut c = me.core.lock().unwrap();
                if c.holding.as_deref() == Some(entry.as_str()) {
                    c.holding = None;
                }
                let still = c.open.as_ref().and_then(|o| o.entry.clone()) == Some(entry.clone());
                if !still {
                    // an answer for a world no longer open changes nothing on screen
                    return;
                }
                match r {
                    Ok(v) => {
                        c.unread = None;
                        if let Some(o) = c.open.as_mut() {
                            o.world = v.get("world").cloned();
                            o.hold_error = None;
                        }
                    }
                    Err(e) => {
                        let code = e["code"].as_str().unwrap_or("unknown").to_string();
                        if code == "stopped" {
                            // held when the service is next on
                        } else {
                            retry = code != "not_a_world" && code != "same_world_held";
                            let before = c.unread.take().filter(|u| u.0 == entry).map_or(0, |u| u.1);
                            wait = retry_after(&code, before);
                            if code == "unreadable" {
                                c.unread = Some((entry.clone(), before + 1));
                            }
                            if let Some(o) = c.open.as_mut() {
                                o.hold_error = Some(code);
                            }
                        }
                    }
                }
                c.retry_hold = retry;
                c.retry_gen += 1;
                gen = c.retry_gen;
                me.changed(&mut c);
            }
            me.after();
            if retry {
                // tried again while that world is the open one; its refusal stays drawn till then. A
                // later hold's own loop ends this one: one loop at a time (gate 2, A2-N4)
                tokio::time::sleep(wait).await;
                let again = {
                    let c = me.core.lock().unwrap();
                    c.retry_hold && c.retry_gen == gen && c.open.as_ref().and_then(|o| o.entry.clone()) == Some(entry.clone())
                };
                if again {
                    me.hold_open();
                }
            }
        });
    }

    /// Every 5 s, while `entry` is still the open world with no folder, its vault value (as the open
    /// world now has it) resolved again: a folder found is held (B-S7). One loop per world: it runs
    /// while it is the one `resolving` names (gate 2, A2-N4).
    fn resolve_again(self: &Arc<Self>, entry: String, gen: u64) {
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            let mine = |c: &Core| c.resolving.as_ref().is_some_and(|r| r.1 == gen);
            let still = |c: &Core| c.open.as_ref().is_some_and(|o| o.entry.as_deref() == Some(entry.as_str()) && o.folder.is_none() && !o.browser);
            loop {
                tokio::time::sleep(Duration::from_secs(5)).await;
                let vault = {
                    let mut c = me.core.lock().unwrap();
                    if !mine(&c) {
                        return;
                    }
                    if !still(&c) {
                        c.resolving = None;
                        return;
                    }
                    c.open.as_ref().and_then(|o| o.vault.clone())
                };
                let Some(f) = folder_of(me.app.clone(), vault).await else { continue };
                {
                    let mut c = me.core.lock().unwrap();
                    if !mine(&c) {
                        return;
                    }
                    c.resolving = None;
                    if !still(&c) {
                        return;
                    }
                    if let Some(o) = c.open.as_mut() {
                        o.folder = Some(f);
                        o.hold_error = None;
                    }
                    me.changed(&mut c);
                }
                me.after();
                me.hold_open();
                return;
            }
        });
    }

    /// While the service is stopped nothing is held; an open folder the door already holds is that
    /// world, as the door gives it, so the stopped look has its world's rows, lines and foot (gate 1,
    /// B-S3). The folders are compared on disk, with `core` released.
    fn match_while_stopped(&self) {
        let (entry, folder, worlds) = {
            let c = self.core.lock().unwrap();
            if c.look != "stopped" {
                return;
            }
            let Some(door) = c.door.as_ref() else { return };
            let Some(o) = c.open.as_ref() else { return };
            if o.browser || o.world.is_some() {
                return;
            }
            let (Some(entry), Some(folder)) = (o.entry.clone(), o.folder.clone()) else { return };
            (entry, folder, door["worlds"].as_array().cloned().unwrap_or_default())
        };
        let found = worlds.into_iter().find(|w| w["folder"].as_str().is_some_and(|f| same_folder(f, &folder)));
        let Some(w) = found else { return };
        {
            let mut c = self.core.lock().unwrap();
            let still = c.look == "stopped" && c.open.as_ref().is_some_and(|o| o.entry.as_deref() == Some(entry.as_str()) && o.world.is_none());
            if !still {
                return;
            }
            if let Some(o) = c.open.as_mut() {
                o.world = Some(w);
                o.hold_error = None;
            }
            self.changed(&mut c);
        }
        self.after();
    }

    /// Whether `path` lies, by its identity on disk after links, inside a held world's folder (§2b).
    pub fn in_held_world(&self, path: &Path) -> Option<PathBuf> {
        let c = self.core.lock().unwrap();
        let worlds = c.door.as_ref()?.get("worlds")?.as_array()?.clone();
        drop(c);
        file_of(&worlds.iter().filter_map(|w| w["folder"].as_str()).map(Path::new).collect::<Vec<_>>(), path)
    }
}

/// The file `path` names inside one of these folders, by its place on disk.
/// First by its words alone: a path not spelled inside one of them (case aside) is refused before anything on disk is
/// opened, so a UNC path or a pipe's name is never reached (gate 1, A-N1); nor is another computer that a link in the
/// folder names, or that a link put in the folder's place does (`links`). Explorer is given the path, so one it would read as another's is refused.
pub(crate) fn file_of(folders: &[&Path], path: &Path) -> Option<PathBuf> {
    let spelled_in = folders.iter().find(|f| crate::grants::within(f, path) && !crate::grants::same_path(f, path))?;
    let names: Vec<_> = path.components().skip(spelled_in.components().count()).collect();
    if !names.iter().all(|n| matches!(n, std::path::Component::Normal(_))) {
        return None;
    }
    let folder = crate::links::chosen(spelled_in).ok()?;
    let file = crate::links::road(&folder, &folder.join(names.iter().collect::<PathBuf>())).ok()?;
    let held = |f: &&Path| crate::links::chosen(f).is_ok_and(|f| file.starts_with(&f) && file != f);
    (file.is_file() && crate::names::read_alike(&file) && folders.iter().any(held)).then_some(file)
}

enum Reach {
    NotRunning,
    NotOurs,
}

/// One folder, spelled two ways: the same on disk, or (where either cannot be read) the same path, case aside.
pub(crate) fn same_folder(a: &str, b: &str) -> bool {
    match (crate::links::chosen(Path::new(a)), crate::links::chosen(Path::new(b))) {
        (Ok(x), Ok(y)) => x == y,
        _ => crate::grants::same_path(Path::new(a), Path::new(b)),
    }
}

fn read_token(dir: &Path) -> Option<String> {
    let t = std::fs::read_to_string(dir.join("token")).ok()?;
    let t = t.trim().to_string();
    (t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit())).then_some(t)
}

/// The window's title (§2b): `<the open world's name> · OnlyWorlds`, or `OnlyWorlds` alone; the name
/// is the bar's, Atlas's until the hold answers, the service's after.
fn title_of(c: &Core) -> String {
    let Some(o) = c.open.as_ref() else { return "OnlyWorlds".into() };
    if o.entry.is_none() || o.name.is_none() {
        return "OnlyWorlds".into();
    }
    let name = if o.browser { o.name.clone() } else { o.world.as_ref().and_then(|w| w["name"].as_str().map(str::to_string)).or_else(|| o.name.clone()) };
    match name {
        Some(n) if !n.is_empty() => format!("{n} · OnlyWorlds"),
        _ => "OnlyWorlds".into(),
    }
}

/// An event folded into the subscribe answer, its `last` moved to match (§8.3).
pub fn fold(door: &mut Value, ev: &Value) {
    let list = |door: &mut Value, k: &str| -> Vec<Value> { door.get(k).and_then(Value::as_array).cloned().unwrap_or_default() };
    let put = |items: &mut Vec<Value>, v: &Value| {
        if let Some(i) = items.iter().position(|x| x["id"] == v["id"]) {
            items[i] = v.clone();
        } else {
            items.push(v.clone());
        }
    };
    match ev["kind"].as_str() {
        Some("record") => {
            let n = ev["line"]["n"].as_u64().unwrap_or(0);
            if n > door["last"].as_u64().unwrap_or(0) {
                door["last"] = json!(n);
            }
        }
        Some("attachment") => {
            let mut items = list(door, "attachments");
            if let Some(g) = ev.get("gone") {
                items.retain(|x| &x["id"] != g);
            } else if let Some(a) = ev.get("attachment") {
                put(&mut items, a);
            }
            door["attachments"] = json!(items);
        }
        Some("world") => {
            let mut items = list(door, "worlds");
            if let Some(g) = ev.get("gone") {
                items.retain(|x| &x["id"] != g);
            } else if let Some(w) = ev.get("world") {
                put(&mut items, w);
            }
            door["worlds"] = json!(items);
        }
        Some("question") => {
            let mut items = list(door, "questions");
            if let Some(g) = ev.get("closed") {
                items.retain(|x| &x["id"] != g);
            } else if let Some(q) = ev.get("question") {
                put(&mut items, q);
            }
            door["questions"] = json!(items);
        }
        Some("allow") => door["always"] = ev["always"].clone(),
        Some("service") => {
            if let Some(s) = ev["state"].as_str() {
                door["state"] = json!(s);
            }
        }
        _ => {}
    }
}

// ---- the panel's commands (§8.3): `chrome` only ----

type Res = Result<Value, Value>;

fn panel(app: &AppHandle) -> Arc<Panel> {
    app.state::<Arc<Panel>>().inner().clone()
}

#[tauri::command(async)]
pub fn panel_state(app: AppHandle, webview: Webview) -> Res {
    chrome_only(&webview)?;
    Ok(panel(&app).state())
}

macro_rules! door_command {
    ($name:ident, $method:expr, $($arg:ident : $ty:ty => $key:expr),*) => {
        #[tauri::command]
        pub async fn $name(app: AppHandle, webview: Webview, $($arg: $ty),*) -> Res {
            chrome_only(&webview)?;
            #[allow(unused_mut)]
            let mut p = serde_json::Map::new();
            $( if let Some(v) = serde_json::to_value(&$arg).ok().filter(|v| !v.is_null()) { p.insert($key.to_string(), v); } )*
            panel(&app).door_call($method, Value::Object(p)).await
        }
    };
}

door_command!(panel_record, "ow/record", world: Option<String> => "world", before: Option<u64> => "before", limit: Option<u64> => "limit");
door_command!(panel_problems, "ow/problems", world: Option<String> => "world");
door_command!(panel_disconnect, "ow/disconnect", attachment: String => "attachment");
door_command!(panel_answer, "ow/answer", question: String => "question", answer: String => "answer");
// a name and a world, always: the panel has no press that takes a name back in every world (gate 1, A-S3)
door_command!(panel_allow_reset, "ow/allow/reset", name: String => "name", world: String => "world");
door_command!(panel_reread, "ow/reread", world: String => "world");
door_command!(panel_stop, "ow/stop",);

/// Connect, Remove, the status and the setup: through the door, or with no door by the verbs of the
/// same names, in the same JSON, with `started` null (§2h).
async fn connect_road(app: &AppHandle, method: &str, params: Value, verb: Vec<String>) -> Res {
    let p = panel(app);
    if p.has_door() {
        return p.door_call(method, params).await;
    }
    let wait = Duration::from_secs(if verb[0] == "setup" || (verb.len() > 1 && verb[1] == "status") { 30 } else { 90 });
    let out = tauri::async_runtime::spawn_blocking(move || {
        let a: Vec<&str> = verb.iter().map(String::as_str).collect();
        run_verb(&a, wait)
    })
    .await
    .map_err(|_| err("unknown", ""))?;
    match out {
        VerbOut::NotStarted(_) => Err(err("missing", "The service's program is missing.")),
        VerbOut::Json(v) => {
            if let Some(e) = v.get("error") {
                return Err(json!({"code": e["code"], "message": e["message"]}));
            }
            let mut v = v;
            if let Some(o) = v.as_object_mut() {
                o.insert("started".into(), Value::Null);
            }
            Ok(v)
        }
    }
}

#[tauri::command]
pub async fn panel_connect(app: AppHandle, webview: Webview, client: String) -> Res {
    chrome_only(&webview)?;
    connect_road(&app, "ow/connect", json!({"client": client}), vec!["connect".into(), client]).await
}
#[tauri::command]
pub async fn panel_unconnect(app: AppHandle, webview: Webview, client: String) -> Res {
    chrome_only(&webview)?;
    connect_road(&app, "ow/unconnect", json!({"client": client}), vec!["unconnect".into(), client]).await
}
#[tauri::command]
pub async fn panel_connect_status(app: AppHandle, webview: Webview) -> Res {
    chrome_only(&webview)?;
    connect_road(&app, "ow/connect/status", json!({}), vec!["connect".into(), "status".into()]).await
}
#[tauri::command]
pub async fn panel_setup(app: AppHandle, webview: Webview) -> Res {
    chrome_only(&webview)?;
    connect_road(&app, "ow/setup", json!({}), vec!["setup".into()]).await
}

/// Start (§2c): with a door, `ow/start`, answered as `panel_stop` answers; with none, the `start` verb,
/// answered with the new state and `"verb"`, the verb's own answer: `on` or `stopped` (null when it
/// answered neither: the look then says why). The look alone cannot tell: after a `start` that
/// worked it stays as it was until the door is found (gate 1, B-M4).
#[tauri::command]
pub async fn panel_start(app: AppHandle, webview: Webview) -> Res {
    chrome_only(&webview)?;
    service_here()?;
    let p = panel(&app);
    if p.has_door() {
        return p.door_call("ow/start", json!({})).await;
    }
    let verb = match p.start_by_verb().await {
        "on" => json!("on"),
        "stopped" => json!("stopped"),
        _ => Value::Null,
    };
    let mut s = p.state();
    s["verb"] = verb;
    Ok(s)
}

/// Show the file (§2b over the port): a path a page gives, allowed only inside a held world's folder.
#[tauri::command(async)]
pub fn panel_show_file(app: AppHandle, webview: Webview, path: String) -> Res {
    chrome_only(&webview)?;
    let p = panel(&app);
    let Some(file) = p.in_held_world(Path::new(&path)) else {
        return Err(err("not_held", "That file is not in a world OnlyWorlds holds."));
    };
    crate::shell::show_in_explorer(&file).map_err(|e| err("not_shown", &e))?;
    Ok(json!({}))
}

/// `F6` from the `chrome` view: focus to the view whose tab is on, Atlas's or a tool's, where it last was.
#[tauri::command(async)]
pub fn panel_focus_atlas(app: AppHandle, webview: Webview) -> Res {
    chrome_only(&webview)?;
    if let Some(on) = crate::tools::view_on(&app) {
        crate::shell::focus_view(&app, &on);
    }
    Ok(json!({}))
}

// ---- the open world, from the `atlas` view (§8.4) ----

/// The `atlas` view's script says which world Atlas has open: one JSON body,
/// `{"entry", "name", "browser", "vault"}` (§8.4). None of it is a path: the shell takes from `vault`
/// only which of its own vault entries to load, and the folder from that entry.
#[tauri::command]
pub async fn window_observed(app: AppHandle, webview: Webview, request: tauri::ipc::Request<'_>) -> Result<(), crate::errors::FsError> {
    use crate::errors::FsError;
    crate::fsops::atlas_only(&webview)?;
    let v: Value = match request.body() {
        tauri::ipc::InvokeBody::Json(v) => v.clone(),
        tauri::ipc::InvokeBody::Raw(b) => serde_json::from_slice(b).map_err(|_| FsError::new("TypeError", "not an observation"))?,
    };
    let opt_str = |k: &str| -> Result<Option<String>, FsError> {
        match v.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) if s.len() <= 4096 => Ok(Some(s.clone())),
            _ => Err(FsError::new("TypeError", "not an observation")),
        }
    };
    let entry = opt_str("entry")?;
    let name = opt_str("name")?;
    let vault = opt_str("vault")?;
    let browser = match v.get("browser") {
        Some(Value::Bool(b)) => *b,
        None | Some(Value::Null) => false,
        _ => return Err(FsError::new("TypeError", "not an observation")),
    };
    // which of the page's own sightings this is: they may reach the shell in another order
    let turn = v.get("page").and_then(Value::as_f64).zip(v.get("turn").and_then(Value::as_u64));
    let p = panel(&app);
    let entry = entry.filter(|e| !e.is_empty());
    let (sight, another) = {
        let mut c = p.core.lock().unwrap();
        let Some(sight) = c.sights.begin(turn) else { return Ok(()) };
        (sight, c.open.as_ref().and_then(|o| o.entry.as_ref()) != entry.as_ref())
    };
    let open = entry.map(|entry| Open { entry: Some(entry), name, browser, vault, ..Open::default() });
    let set = |o: Option<Open>| {
        let filled_in = another && o.as_ref().is_some_and(|o| !o.browser && o.vault.is_some() && !o.looking);
        let set = p.observed(o, sight);
        // a tool that is on follows the open world; it finds the folder by itself, so it is told once
        if set && !filled_in {
            crate::tools::look_again(&app);
        }
        set
    };
    follow(open, another, set, |vault| folder_of(app.clone(), Some(vault))).await;
    Ok(())
}

/// The window follows a sighting: `set` makes it the open world, and says false once a later one is here. The
/// drive of its folder may answer late or never. Another world than the one before is open at once, its folder
/// still to come: until then the window would show, and hold for the AI apps, a world the page has left.
async fn follow<F: std::future::Future<Output = Option<String>>>(open: Option<Open>, another: bool, set: impl Fn(Option<Open>) -> bool, look: impl FnOnce(String) -> F) {
    let vault = open.as_ref().filter(|o| !o.browser).and_then(|o| o.vault.clone());
    let (Some(mut open), Some(vault)) = (open.clone(), vault) else {
        set(open);
        return;
    };
    if another && !set(Some(Open { looking: true, ..open.clone() })) {
        return;
    }
    open.folder = look(vault).await;
    set(Some(open));
}

/// The page's sightings of its open world, numbered: one whose folder took long to look up must not come
/// over a later one.
#[derive(Default)]
pub struct Sights {
    /// The page whose sightings come now, by its number, and the last of them.
    page: Option<(f64, u64)>,
    /// The pages it replaced: what is still on its way from one of them is old.
    past: VecDeque<f64>,
    newest: u64,
}

/// How many pages back a late sighting is known as one.
const PAST_PAGES: usize = 16;

impl Sights {
    /// A sighting's number; None for one made before another that is already here. A page's own count says so
    /// within that page alone. Its number is when it was loaded, by a clock that may be set back: two pages
    /// are never compared by it, and one not seen before is the newer.
    fn begin(&mut self, turn: Option<(f64, u64)>) -> Option<u64> {
        if let Some((page, n)) = turn {
            match self.page {
                Some((on, last)) if on == page => {
                    if n < last {
                        return None;
                    }
                }
                _ if self.past.contains(&page) => return None,
                on => {
                    self.past.extend(on.map(|(was, _)| was));
                    if self.past.len() > PAST_PAGES {
                        self.past.pop_front();
                    }
                }
            }
            self.page = turn;
        }
        self.newest += 1;
        Some(self.newest)
    }
    fn is_newest(&self, sight: u64) -> bool {
        sight == self.newest
    }
}

/// The folder a vault value of the shell's own names, as the port's own refusals allow it; none for a
/// value the vault does not hold or a folder it may not reach. Asked in that folder's share.
async fn folder_of(app: AppHandle, vault: Option<String>) -> Option<String> {
    let vault = vault?;
    let share = app.state::<crate::fsops::Fs>().share_of(&vault);
    let found = crate::fsops::apart_in(share, move || {
        let asked = app.state::<crate::fsops::Fs>().asked_of_vault(&vault).ok_or_else(crate::errors::FsError::unknown_token)?;
        let folder = asked.on_disk()?.0;
        // spelled plainly, one that another program would read as its neighbour's is no folder to name
        if !crate::names::read_alike(&folder) {
            return Err(crate::errors::FsError::outside());
        }
        Ok(crate::shell::plain_path(&folder.to_string_lossy()))
    });
    found.await.ok()
}

/// `F6` from the `atlas` view: focus to the `chrome` view, where it last was.
#[tauri::command(async)]
pub fn window_focus_other(app: AppHandle, webview: Webview) -> Result<(), crate::errors::FsError> {
    crate::fsops::atlas_only(&webview)?;
    crate::shell::focus_view(&app, CHROME);
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_world_whose_folder_was_looked_up_late_never_comes_over_a_later_one() {
        let mut s = super::Sights::default();
        let a = s.begin(Some((1.0, 1))).unwrap(); // on a drive that does not answer
        let b = s.begin(Some((1.0, 2))).unwrap();
        assert!(s.is_newest(b) && !s.is_newest(a));
        // sent before b and here after it
        assert_eq!(s.begin(Some((1.0, 1))), None);
        assert!(s.is_newest(b));
        // the page loaded again counts from one, and is later than all of the page before
        let c = s.begin(Some((2.0, 1))).unwrap();
        assert!(s.is_newest(c));
        assert_eq!(s.begin(Some((1.0, 9))), None);
        // one that says no turn is taken as it comes
        let d = s.begin(None).unwrap();
        assert!(s.is_newest(d) && !s.is_newest(c));
    }

    /// Another world is open at once, by its name, while its folder's drive has not answered: no folder, nothing
    /// said of one, and no hold asked. The one before is gone from the window.
    #[test]
    fn a_world_on_a_silent_drive_is_the_open_one_while_its_folder_is_looked_up() {
        use super::{follow, Core, Open, Panel};
        use std::sync::{Arc, Mutex};
        let core = Arc::new(Mutex::new(Core::new()));
        let sighting = |entry: &str, turn: u64, found: tokio::sync::oneshot::Receiver<Option<String>>| {
            let core = core.clone();
            let open = Open { entry: Some(entry.into()), name: Some(entry.to_uppercase()), vault: Some(format!("v.{entry}")), ..Open::default() };
            let (sight, another) = {
                let mut c = core.lock().unwrap();
                (c.sights.begin(Some((1.0, turn))).unwrap(), c.open.as_ref().and_then(|o| o.entry.clone()) != open.entry)
            };
            tauri::async_runtime::spawn(async move {
                let at = core.clone();
                follow(Some(open), another, move |o| at.lock().unwrap().observe(o, sight), |v| async move { found.await.unwrap().map(|f| format!("{f} by {v}")) }).await
            })
        };
        let shown = || {
            let c = core.lock().unwrap();
            let o = Panel::state_of(&c)["open"].clone();
            (o["entry"].as_str().unwrap_or("").to_string(), o["folder"].as_str().map(str::to_string), super::title_of(&c), c.open.as_ref().is_some_and(Open::to_hold))
        };
        let until = |entry: &str| {
            for _ in 0..2000 {
                if shown().0 == entry {
                    return;
                }
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            panic!("{entry} was never the open one: {:?}", shown());
        };
        let wait = |t: tauri::async_runtime::JoinHandle<()>| tauri::async_runtime::block_on(t).unwrap();

        let (b, found) = tokio::sync::oneshot::channel();
        b.send(Some("C:/B".into())).unwrap();
        wait(sighting("b", 1, found));
        assert_eq!(shown(), ("b".into(), Some("C:/B by v.b".into()), "B · OnlyWorlds".into(), true));
        core.lock().unwrap().open.as_mut().unwrap().world = Some(serde_json::json!({"id": "w", "name": "World B"}));

        // a is on the drive that does not answer
        let (a, found) = tokio::sync::oneshot::channel();
        let first = sighting("a", 2, found);
        until("a");
        assert_eq!(shown(), ("a".into(), None, "A · OnlyWorlds".into(), false));
        assert!(core.lock().unwrap().open.as_ref().unwrap().hold_error.is_none());
        // seen again meanwhile (its name was changed), it is looked up again and stays as it is
        let (again, found) = tokio::sync::oneshot::channel();
        let second = sighting("a", 3, found);
        a.send(Some("late".into())).unwrap();
        wait(first);
        assert_eq!(shown().1, None, "the first look-up is an old one's");
        again.send(Some("C:/A".into())).unwrap();
        wait(second);
        assert_eq!(shown(), ("a".into(), Some("C:/A by v.a".into()), "A · OnlyWorlds".into(), true));

        // one with no folder to be found is held to be so only once that is known; then another is opened
        let (none, found) = tokio::sync::oneshot::channel();
        let third = sighting("c", 4, found);
        until("c");
        assert!(!shown().3);
        none.send(None).unwrap();
        wait(third);
        assert_eq!((shown().1, shown().3), (None, true));
    }

    #[test]
    fn a_page_loaded_after_the_clock_was_set_back_is_the_newer_one() {
        let mut s = super::Sights::default();
        s.begin(Some((5000.0, 40))).unwrap();
        for turn in 1..4 {
            let now = s.begin(Some((1000.0, turn))).expect("the page there is now");
            assert!(s.is_newest(now));
        }
        // the one it replaced stays replaced, and so does it once a third is there
        assert_eq!(s.begin(Some((5000.0, 41))), None);
        s.begin(Some((900.0, 1))).unwrap();
        assert_eq!(s.begin(Some((1000.0, 9))), None);
        assert_eq!(s.begin(Some((5000.0, 42))), None);
        // however many there were, no more are kept than a late word can come from
        for page in 0..100 {
            s.begin(Some((page as f64, 1))).unwrap();
        }
        assert_eq!(s.past.len(), super::PAST_PAGES);
    }

    #[test]
    fn a_folder_that_cannot_be_read_is_tried_again_less_and_less_often() {
        let waits = |code: &str| (0..7).map(|n| super::retry_after(code, n).as_secs()).collect::<Vec<_>>();
        assert_eq!(waits("unreadable"), [5, 10, 20, 40, 60, 60, 60]);
        let first_hour = (0..64).map(|n| super::retry_after("unreadable", n).as_secs()).sum::<u64>();
        assert!((3600..3700).contains(&first_hour), "{first_hour}");
        assert_eq!([64, 65, 5000].map(|n| super::retry_after("unreadable", n).as_secs()), [600; 3]);
        assert_eq!(waits("timeout"), [5; 7]);
    }

    #[test]
    fn start_is_refused_where_there_is_no_service() {
        let r = super::service_here();
        #[cfg(windows)]
        assert!(r.is_ok());
        #[cfg(not(windows))]
        assert_eq!(r.unwrap_err()["code"], "not_allowed");
    }
}
