//! The tools in tabs: another OnlyWorlds tool beside Atlas, on the folder world Atlas has open. Each
//! is a web view of its own (`tool-<id>`), at an origin of its own, its built page carried in the
//! program (`tools.json`, scripts/tools.mjs), laid on Atlas's rectangle. It is made at the first press
//! of its tab, hidden while another tab is on, and kept until the app closes. It reaches three
//! commands, none with an argument, and its policy lets no request out. The tools share a browser of
//! their own, apart from Atlas's and the app's page's, and it looks up no name.
//!
//! One tool is let do more, the mapper (`shows_pictures`): it shows a Map's picture. One on the web it asks
//! for itself, at the `https:` address the Map names, as Atlas does; one in the folder it is handed by a
//! fourth command, by the Map's id (`map_picture.rs`). So its policy is its own, and its browser too.
//!
//! And one has a policy of its own and a fourth command, Tangle (`is_a_game`): a game, with sounds of its own and
//! measures written into its page, which may hand Atlas one battle to write into the folder (`record.rs`).
//!
//! Windows only: Linux's overlay holds exactly two views, and a link's "did the person press it" is
//! WebView2's. Elsewhere `tools()` is empty: no scheme, no view, and the row is drawn as it was.
#![cfg_attr(not(windows), allow(dead_code))]

use crate::errors::{FsError, FsResult};
use crate::folder_world::{answer, stamp_of, Place, World};
use crate::map_picture::picture;
use crate::panel::{chrome_only, Panel, ATLAS, CHROME};
use crate::shell::{self, boot, served_origin, WINDOW};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::webview::{NewWindowResponse, PageLoadEvent, PermissionResponse};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, Url, Webview, WebviewUrl, Wry};
use tokio::sync::oneshot;

include!(concat!(env!("OUT_DIR"), "/tool_assets.rs"));

/// One of `tools.json`'s rows, as the app draws and serves it.
#[derive(Deserialize)]
pub struct Tool {
    pub id: String,
    pub title: String,
    /// The hover's line.
    pub line: String,
}

/// The tools this build carries, in the order of their tabs: a row of `tools.json` whose page is not in
/// the program is no tool here, so no tab ever opens on nothing.
pub fn tools() -> &'static [Tool] {
    static T: OnceLock<Vec<Tool>> = OnceLock::new();
    T.get_or_init(|| {
        #[allow(unused_mut)]
        let mut all: Vec<Tool> = serde_json::from_str(include_str!("../../tools.json")).expect("tools.json");
        #[cfg(feature = "test-build")]
        match shell::test_env("OW_DESKTOP_TEST_PLANTED").as_deref() {
            Some("1") => all.push(planted()),
            Some("game") => all.push(planted_game()),
            _ => {}
        }
        all.into_iter().filter(|t| cfg!(windows) && t.file("/").is_some()).collect()
    })
}

/// The tool that shows a Map's picture, by its id.
const MAPPER: &str = "mapper";
/// The battle game, by its id.
const TANGLE: &str = "tangle";

/// The test build alone, and there only when it is asked for (`OW_DESKTOP_TEST_PLANTED=1`): a tool of the suite's
/// own, let do what the mapper is let do and nothing more. The suite tries that from its small page.
#[cfg(feature = "test-build")]
const OF_THE_SUITE: &str = "planted";
/// And another (`OW_DESKTOP_TEST_PLANTED=game`), with Tangle's policy: a page that counts its frames and its timers,
/// and keeps each word of its tab.
#[cfg(feature = "test-build")]
const GAME_OF_THE_SUITE: &str = "planted-game";
#[cfg(feature = "test-build")]
fn planted_game() -> Tool {
    Tool { id: GAME_OF_THE_SUITE.into(), title: "Planted game".into(), line: "The suite's own game".into() }
}
#[cfg(feature = "test-build")]
fn planted() -> Tool {
    Tool { id: OF_THE_SUITE.into(), title: "Planted".into(), line: "The suite's own page".into() }
}
#[cfg(feature = "test-build")]
const PLANTED: &[(&str, &[u8])] = &[
    ("planted/index.html", include_bytes!("../../suite/planted/tool/index.html")),
    ("planted/page.js", include_bytes!("../../suite/planted/tool/page.js")),
    ("planted/worker.js", include_bytes!("../../suite/planted/tool/worker.js")),
    ("planted-game/index.html", include_bytes!("../../suite/planted/game/index.html")),
    ("planted-game/page.js", include_bytes!("../../suite/planted/game/page.js")),
    ("planted-game/worker.js", include_bytes!("../../suite/planted/tool/worker.js")),
    ("planted-game/horn.wav", include_bytes!("../../suite/planted/game/horn.wav")),
];
#[cfg(not(feature = "test-build"))]
const PLANTED: &[(&str, &[u8])] = &[];

/// A tool's page's policy, whole: its own files and the shell's own channel, and no other address.
const TOOL_CSP: &str = "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src ipc: http://ipc.localhost; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";

/// The mapper's: the same, and a picture at an `https:` address.
const MAPPER_CSP: &str = "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' https:; connect-src ipc: http://ipc.localhost; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";

/// Tangle's: the first, and its own sounds, and styles written into its page. No address more.
const TANGLE_CSP: &str = "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; media-src 'self'; connect-src ipc: http://ipc.localhost; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";

/// What a tool's page may not even ask the browser for: these bring a window or a chooser of the browser's or
/// of Windows' own, and not each passes the view's permission handler.
const TOOL_PERMISSIONS: &str = "display-capture=(), publickey-credentials-get=(), publickey-credentials-create=(), usb=(), serial=(), hid=(), bluetooth=(), payment=(), camera=(), microphone=(), geolocation=()";

/// The shell's script in a tool's view: `window.owHost`, and `F6`.
const TOOL_JS: &str = include_str!("../../bridge/tool.js");
/// And in every frame of it: no WebRTC, no navigation off the tool's page, no closing of its own window.
const SHUT_JS: &str = include_str!("../../bridge/shut.js");
const TOOL_ORIGIN_MARK: &str = "__OW_TOOL_ORIGIN__";
/// `yes` where the tool has `owHost.picture`.
const TOOL_PICTURES_MARK: &str = "__OW_TOOL_PICTURES__";
/// And `owHost.record`.
const TOOL_RECORDS_MARK: &str = "__OW_TOOL_RECORDS__";

impl Tool {
    pub fn label(&self) -> String {
        format!("tool-{}", self.id)
    }
    /// Whether this is the tool that shows a Map's picture: from the web by its page's own asking, and from the
    /// folder by `tool_picture`. Everything it is let do beyond the others hangs on this.
    fn shows_pictures(&self) -> bool {
        #[cfg(feature = "test-build")]
        if self.id == OF_THE_SUITE {
            return true;
        }
        self.id == MAPPER
    }
    /// Whether this is Tangle: its policy hangs on this, and that it may hand a battle's record on; nothing else does.
    fn is_a_game(&self) -> bool {
        #[cfg(feature = "test-build")]
        if self.id == GAME_OF_THE_SUITE {
            return true;
        }
        self.id == TANGLE
    }
    fn policy(&self) -> &'static str {
        if self.shows_pictures() {
            MAPPER_CSP
        } else if self.is_a_game() {
            TANGLE_CSP
        } else {
            TOOL_CSP
        }
    }
    /// The data folder of its browser, in the app's: the tools share one that looks up no name, and the mapper,
    /// whose pictures are on the web, has one of its own.
    fn browser(&self) -> &'static str {
        if self.shows_pictures() { "tools-mapper" } else { "tools" }
    }
    /// The shell's script in its view.
    fn script(&self) -> String {
        let word = |yes: bool| if yes { "yes" } else { "no" };
        TOOL_JS.replace(TOOL_ORIGIN_MARK, &self.origin()).replace(TOOL_PICTURES_MARK, word(self.shows_pictures())).replace(TOOL_RECORDS_MARK, word(self.is_a_game()))
    }
    fn scheme(&self) -> String {
        format!("owtool-{}", self.id)
    }
    /// `http://owtool-<id>.localhost` on Windows.
    fn origin(&self) -> String {
        served_origin(&self.scheme(), cfg!(windows))
    }
    fn page(&self) -> Url {
        Url::parse(&format!("{}/", self.origin())).expect("a tool's address")
    }
    /// The tool's own page: its one document, whatever follows a `#`.
    fn is_page(&self, u: &Url) -> bool {
        u.origin() == self.page().origin() && matches!(u.path(), "/" | "/index.html")
    }
    /// A request the tool's view may make: its own files, the shell's channel, or bytes the page holds
    /// itself; and the mapper's, an `https:` address that is asked for a `picture`. Every other that
    /// WebView2 asks about is refused by the shell (`own_rules`).
    fn may_ask(&self, address: &str, picture: bool) -> bool {
        let Ok(u) = Url::parse(address) else { return false };
        match u.scheme() {
            "data" | "blob" | "about" => true,
            "https" if picture && self.shows_pictures() => true,
            _ => u.origin() == self.page().origin() || (u.scheme() == "http" && u.host_str() == Some("ipc.localhost") && u.port().is_none()),
        }
    }
    fn file(&self, path: &str) -> Option<(&'static str, &'static [u8])> {
        let rel = if path == "/" { "index.html" } else { path.strip_prefix('/')? };
        TOOL_ASSETS.iter().chain(PLANTED).find(|(p, _)| p.strip_prefix(self.id.as_str()).and_then(|p| p.strip_prefix('/')) == Some(rel)).copied()
    }
    /// What a request to the tool's origin gets. A service worker's script is not found, so none is ever
    /// installed: it would outlive this version of the app, and could answer for the page with no policy.
    fn served(&self, path: &str, headers: &tauri::http::HeaderMap) -> tauri::http::Response<Vec<u8>> {
        self.asset(if headers.contains_key("Service-Worker") { "" } else { path })
    }
    /// One of the tool's carried files with its policy; any other path is not found.
    fn asset(&self, path: &str) -> tauri::http::Response<Vec<u8>> {
        let found = self.file(path);
        let mut r = tauri::http::Response::builder()
            .status(if found.is_some() { 200 } else { 404 })
            .header("Content-Security-Policy", self.policy())
            .header("Permissions-Policy", TOOL_PERMISSIONS)
            .header("X-Content-Type-Options", "nosniff")
            .header("Cache-Control", "no-store")
            // no look-up of a link's host before it is pressed
            .header("X-DNS-Prefetch-Control", "off");
        if self.shows_pictures() {
            // whoever keeps the picture hears that somebody asked, and not from which page
            r = r.header("Referrer-Policy", "no-referrer");
        }
        if let Some((p, _)) = found {
            r = r.header("Content-Type", crate::mime_of(p));
        }
        r.body(found.map(|(_, b)| b.to_vec()).unwrap_or_default()).unwrap()
    }
}

/// Each tool's own scheme, registered before the app is built.
pub fn serve(mut b: tauri::Builder<Wry>) -> tauri::Builder<Wry> {
    for t in tools() {
        b = b.register_uri_scheme_protocol(t.scheme(), move |_ctx, req| {
            #[cfg(feature = "test-build")]
            said(t, req.uri());
            t.served(req.uri().path(), req.headers())
        });
    }
    b
}

/// The test build: what the suite's game says of itself, written to `said.log` in the data folder, each line with
/// the time it came. The page asks for a picture of its own at `/said`, so its numbers come out with no debugging
/// port open, which would change what is measured.
#[cfg(feature = "test-build")]
fn said(t: &Tool, asked: &tauri::http::Uri) {
    if t.id != GAME_OF_THE_SUITE || asked.path() != "/said" {
        return;
    }
    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    test_line("said.log", &format!("{ms} {}", asked.query().unwrap_or("")));
}
/// The test build: a line more in a log of the data folder.
#[cfg(feature = "test-build")]
fn test_line(log: &str, line: &str) {
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(boot().data_dir.join(log)) {
        let _ = writeln!(f, "{line}");
    }
}

/// The test build: `OW_DESKTOP_TEST_PRESS` names a file; each change of its words is a press on the tab its last word
/// names, made in the app's page as a person's click is, so a tab can be turned with no debugging port open.
#[cfg(feature = "test-build")]
pub fn watch_test_press(app: &AppHandle) {
    let Some(file) = shell::test_env("OW_DESKTOP_TEST_PRESS") else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        let mut had = String::new();
        loop {
            let now = std::fs::read_to_string(&file).unwrap_or_default();
            if now != had {
                if let (Some(tab), Some(v)) = (now.split_whitespace().last(), app.get_webview(CHROME)) {
                    let _ = v.eval(format!("document.querySelector('#row [role=\"tab\"][data-v={}]')?.click()", json!(tab)));
                }
                had = now;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    });
}

// ---- which tab is on ----

/// How long a press waits for Atlas's save before the tool is told to read.
const SAVE_WAIT: Duration = Duration::from_secs(1);
/// How long Atlas, shown again, is waited for before the tool over it goes: two frames or so, since the
/// whole turn has 100 ms.
const ATLAS_FRAME_WAIT: Duration = Duration::from_millis(32);
/// How long a tool's page is waited for once its view is there. One that has drawn nothing by then is lost.
const DRAW_LIMIT: Duration = Duration::from_secs(120);
/// How long the window, come to the front, is given to hand the keyboard to the view that had it.
const FOCUS_WAIT: Duration = Duration::from_millis(150);
/// How long after a save that failed Atlas is asked to save again.
const SAVE_AGAIN: Duration = Duration::from_secs(5);

/// How long the shell waits, at a press, for the tool that is left to have heard that its tab goes off, before Atlas
/// is asked to save and before another tool's view is made. A page that answers has heard within a few ms.
const HEARD_AT_A_PRESS: Duration = Duration::from_millis(100);
/// And before the app ends: what the tool then writes into its own store is written once it has heard.
const HEARD_AT_THE_CLOSE: Duration = Duration::from_secs(1);

/// Whether a tool's page has heard a word: its own callback has run and come back.
#[derive(Clone, Default)]
struct Heard(Arc<AtomicBool>);
impl Heard {
    fn yes(&self) {
        self.0.store(true, Ordering::SeqCst);
    }
    fn is(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
    async fn within(&self, wait: Duration) {
        let from = Instant::now();
        while !self.is() && from.elapsed() < wait {
            tokio::time::sleep(Duration::from_millis(4)).await;
        }
    }
}

struct Save {
    press: u64,
    until: Instant,
    done: bool,
}

#[derive(Default)]
struct Core {
    /// The tool whose tab is on; none: Atlas's is.
    on: Option<&'static Tool>,
    /// The newest press's number: what an earlier press still has to do is dropped.
    press: u64,
    /// The last number given, and the presses that have one and are not begun yet, each with its tab.
    given: u64,
    waiting: VecDeque<(String, u64)>,
    /// The page's own count of the newest press that came: which page (when it was loaded), and its place there.
    turn: Option<(f64, u64)>,
    /// The tool that is on has drawn nothing yet: the rectangle is the app's page's, for its own line,
    /// and Atlas stands outside the window, not hidden.
    opening: bool,
    /// The tools' views, by id: the number of its making, and false while one is being made or closed.
    made: HashMap<&'static str, (u64, bool)>,
    /// How many were made: a late word of a view that is gone is never taken for the next one's.
    makings: u64,
    /// The makings that ended, or are ending: each is ended once, whoever finds it first.
    given_up: HashSet<u64>,
    /// The tools that have drawn a frame. One that has not stands outside the window.
    drawn: HashSet<&'static str>,
    save: Option<Save>,
    /// The tool that is on was left before, and its view has not drawn since: its page has not heard that it is on.
    returning: bool,
    /// The number of the close gate that runs, while the app may be about to end, and whether the tool that was on
    /// when it began has heard of it.
    leaving: Option<u32>,
    told: Option<Heard>,
    /// The shell's own name for each of Atlas's entries that was open.
    worlds: HashMap<String, String>,
    /// Atlas's writes while a tool is on, and the looks they lead to.
    writes: Writes,
    /// The tools that have been handed a world: the next is a reading again.
    handed: HashSet<&'static str>,
    /// The tool that stopped while the window was not in front: its tab gets the keyboard when it is, unless a
    /// tab was pressed before.
    owed: Option<&'static Tool>,
}

/// Nothing that waits on the main thread is ever called while this is locked.
#[derive(Default)]
pub struct Tabs(Mutex<Core>);

fn core(app: &AppHandle) -> std::sync::MutexGuard<'_, Core> {
    app.state::<Tabs>().inner().0.lock().unwrap()
}
fn panel(app: &AppHandle) -> Arc<Panel> {
    app.state::<Arc<Panel>>().inner().clone()
}
fn on(app: &AppHandle) -> Option<&'static Tool> {
    core(app).on
}
fn still(app: &AppHandle, press: u64) -> bool {
    core(app).press == press
}

/// Tells a tool's page whether its tab is on (`owHost.onTab`). The word is the one that holds when the main thread
/// comes to it, so of two the later is the true one, whoever sent them; and the page passes on none that is the same
/// as the last (`bridge/tool.js`), so one too many does no harm. The answer: whether it was heard.
fn tell(app: &AppHandle, t: &'static Tool) -> Heard {
    let heard = Heard::default();
    let (a, h) = (app.clone(), heard.clone());
    let _ = app.run_on_main_thread(move || {
        let on = core(&a).is_on(t);
        let Some(v) = a.get_webview(&t.label()) else { return h.yes() };
        let back = h.clone();
        if v.eval_with_callback(format!("window.__owToolTab && window.__owToolTab({on})"), move |_| back.yes()).is_err() {
            h.yes();
        }
    });
    heard
}
/// The same of the tool that is left at a press; with none, there is nobody to wait for.
fn tell_left(app: &AppHandle, was: Option<&'static Tool>) -> Heard {
    was.map(|t| tell(app, t)).unwrap_or_else(|| {
        let nobody = Heard::default();
        nobody.yes();
        nobody
    })
}

/// A close gate begins (`gen`, its number): the app may be about to end, so a tool that is on is told that its tab
/// goes off, before Atlas is asked to save.
pub fn leaving(app: &AppHandle, gen: u32) {
    let on = {
        let mut c = core(app);
        c.leaving = Some(gen);
        c.on
    };
    let heard = tell_left(app, on);
    core(app).told = Some(heard);
}
/// The app ends now: not before the tool has heard so, or its wait is over. Never called where the main thread is
/// needed to hear it, but for a gate Atlas's page could not be asked, which then waits the whole second.
pub fn left(app: &AppHandle) {
    let told = core(app).told.clone();
    let from = Instant::now();
    while told.as_ref().is_some_and(|h| !h.is()) && from.elapsed() < HEARD_AT_THE_CLOSE {
        std::thread::sleep(Duration::from_millis(4));
    }
}
/// The gate of that number is over and the app goes on: the tool whose tab is on is on again. A gate that began
/// since says so itself.
pub fn stays(app: &AppHandle, gen: u32) {
    let on = {
        let mut c = core(app);
        if c.leaving != Some(gen) {
            return;
        }
        c.leaving = None;
        c.on
    };
    if let Some(t) = on {
        tell(app, t);
    }
}

/// The view `F6` goes to from the app's page: the one that is on; none while it has nothing to show.
pub fn view_on(app: &AppHandle) -> Option<String> {
    let c = core(app);
    (!c.opening).then(|| c.on.map(Tool::label).unwrap_or_else(|| ATLAS.into()))
}

/// Whether Atlas stands outside the window now.
pub fn atlas_out(app: &AppHandle) -> bool {
    core(app).opening
}
/// The tools' views, each with whether it stands outside the window, for the shell to place.
pub fn views(app: &AppHandle) -> Vec<(Webview, bool)> {
    let out: Vec<(String, bool)> = {
        let c = core(app);
        tools().iter().filter(|t| c.made.contains_key(t.id.as_str())).map(|t| (t.label(), !c.drawn.contains(t.id.as_str()))).collect()
    };
    out.into_iter().filter_map(|(l, o)| app.get_webview(&l).map(|v| (v, o))).collect()
}

/// Runs on the main thread, in one turn with the placing, and only if `press` is still the newest.
fn on_main(app: &AppHandle, press: u64, f: impl FnOnce(&AppHandle) + Send + 'static) {
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        if still(&a, press) {
            shell::place(&a);
            f(&a);
        }
    });
}

/// Every tool's view but one, the one that has drawn nothing yet included: outside the window it is seen by
/// no one, and a screen reader could still walk into it.
fn hide_tools(app: &AppHandle, but: Option<&'static Tool>) {
    for (v, _) in views(app) {
        if but.map(Tool::label).as_deref() != Some(v.label()) {
            // told as well: its page can't see that it is hidden, and would go on looking at the folder by itself
            let _ = v.eval("window.__owToolOff && window.__owToolOff()");
            let _ = v.hide();
        }
    }
}
fn show_tool(app: &AppHandle, t: &Tool) {
    if let Some(v) = app.get_webview(&t.label()) {
        let _ = v.show();
    }
}

/// A script asked of a view, its answer as JSON; none when the view does not answer.
pub(crate) async fn ask(app: &AppHandle, label: &str, js: String) -> Option<String> {
    let (tx, rx) = oneshot::channel();
    let tx = Mutex::new(Some(tx));
    let sent = app.get_webview(label)?.eval_with_callback(js, move |s| {
        if let Some(tx) = tx.lock().unwrap().take() {
            let _ = tx.send(s);
        }
    });
    sent.ok()?;
    tokio::time::timeout(Duration::from_millis(500), rx).await.ok()?.ok()
}

#[derive(PartialEq)]
enum Drawn {
    Yes,
    /// Not within the wait.
    NotYet,
    /// A later press came first.
    Dropped,
}

/// Waits until the view has drawn a frame since `press` (its document read, then two animation
/// frames), up to `wait`; with `ever`, a frame an earlier press waited for is enough.
async fn drawn(app: &AppHandle, label: &str, press: u64, ever: bool, wait: Duration) -> Drawn {
    let from = Instant::now();
    loop {
        let js = format!(
            "(() => {{ const w = window; if (!w.__owFrame) Object.defineProperty(w, '__owFrame', {{ value: {{ asked: 0, drawn: 0 }} }}); const f = w.__owFrame; \
             if (f.asked !== {press}) {{ f.asked = {press}; const go = () => requestAnimationFrame(() => requestAnimationFrame(() => {{ f.drawn = {press}; }})); \
             if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go, {{ once: true }}); else go(); }} return ({ever} ? f.drawn > 0 : f.drawn === {press}) && location.protocol !== 'about:'; }})()"
        );
        let seen = ask(app, label, js).await.as_deref() == Some("true");
        if !still(app, press) {
            return Drawn::Dropped;
        }
        if seen {
            return Drawn::Yes;
        }
        if from.elapsed() >= wait {
            return Drawn::NotYet;
        }
        tokio::time::sleep(Duration::from_millis(if from.elapsed() < Duration::from_secs(2) { 8 } else { 100 })).await;
    }
}

// ---- Atlas's save before a tool reads ----

/// Asks Atlas to save what waits (`nth`: which asking of this press's), and follows it to its end: whether
/// it wrote; none when a later press came first. Past `until`, one still going is said beside the tabs.
async fn wrote(app: &AppHandle, press: u64, nth: u32, until: Instant) -> Option<bool> {
    let js = format!("window.__owShell && window.__owShell.__saveWaiting ? window.__owShell.__saveWaiting('{press}.{nth}') : 'done'");
    loop {
        let said = ask(app, ATLAS, js.clone()).await;
        if !still(app, press) {
            return None;
        }
        match said.as_deref() {
            Some("\"done\"") => return Some(true),
            Some("\"failed\"") => return Some(false),
            Some("\"waiting\"") if Instant::now() >= until => {
                panel(app).set_unsaved(press, true);
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
            _ => tokio::time::sleep(Duration::from_millis(if Instant::now() < until { 8 } else { 200 })).await,
        }
    }
}

/// Atlas's save at a press, asked for once the tool that was left has heard so (`left`). One that goes on past
/// the wait is said beside the tabs until it ends, and followed by a second look. One that fails is said there
/// too, and asked for again until it lands or another press comes; the tool then looks.
async fn save(app: AppHandle, t: &'static Tool, press: u64, until: Instant, left: Heard) {
    #[cfg(feature = "test-build")]
    let from = Instant::now();
    left.within(HEARD_AT_A_PRESS).await;
    #[cfg(feature = "test-build")]
    test_line("heard.log", &format!("{} ms, {}", from.elapsed().as_millis(), if left.is() { "heard" } else { "not heard" }));
    let Some(mut landed) = wrote(&app, press, 0, until).await else { return };
    let late = Instant::now() > until;
    if let Some(s) = core(&app).save.as_mut().filter(|s| s.press == press) {
        s.done = true;
    }
    panel(&app).set_unsaved(press, !landed);
    if late {
        look(&app, t);
    }
    for nth in 1.. {
        if landed {
            return;
        }
        tokio::time::sleep(SAVE_AGAIN).await;
        if !still(&app, press) {
            return;
        }
        landed = match wrote(&app, press, nth, Instant::now()).await {
            Some(l) => l,
            None => return,
        };
        if landed {
            panel(&app).set_unsaved(press, false);
            look(&app, t);
        }
    }
}

/// Until the save the last press asked for has ended, or its wait has.
async fn saved(app: &AppHandle) {
    while core(app).save.as_ref().is_some_and(|s| !s.done && Instant::now() < s.until) {
        tokio::time::sleep(Duration::from_millis(8)).await;
    }
}

/// The tool looks whether the open world is still the one it was given. A script sent, never waited on.
fn look(app: &AppHandle, t: &Tool) {
    if let Some(v) = app.get_webview(&t.label()) {
        let _ = v.eval("window.__owToolLook && window.__owToolLook()");
    }
}
/// The open world the shell knows changed, or the window came to the front: a tool that is on looks.
pub fn look_again(app: &AppHandle) {
    if let Some(t) = on(app) {
        look(app, t);
    }
}
/// How long Atlas's writes are let come to rest before a tool looks, and for how long at most while they go on.
/// Each look of one run of writes doubles both, up to here: a world of thousands of files that is brought in is read
/// a handful of times, and not once a second.
const WRITES_REST: Duration = Duration::from_millis(100);
const WRITES_REST_LONGEST: Duration = Duration::from_secs(1);
const WRITES_MOST: Duration = Duration::from_secs(1);
const WRITES_MOST_LONGEST: Duration = Duration::from_secs(32);
/// A write this long after the last look they led to begins another run.
const WRITES_OVER: Duration = Duration::from_secs(3);

#[derive(Default)]
struct Writes {
    /// Since the last look they led to; none: no look is on its way.
    n: u64,
    /// The looks this run of writes has led to so far, and when the last was.
    looks: u32,
    looked: Option<Instant>,
}
impl Writes {
    /// One write more; whether a look is to be sent for it, and with what waits. None when one is on its way.
    fn one_more(&mut self, now: Instant) -> Option<(Duration, Duration)> {
        self.n += 1;
        if self.n > 1 {
            return None;
        }
        if self.looked.is_none_or(|at| now.duration_since(at) > WRITES_OVER) {
            self.looks = 0;
        }
        let by = 1u32 << self.looks.min(8);
        Some(((WRITES_REST * by).min(WRITES_REST_LONGEST), (WRITES_MOST * by).min(WRITES_MOST_LONGEST)))
    }
    /// A look goes out: a write that lands during it leads to the next.
    fn looking(&mut self, now: Instant) {
        self.n = 0;
        self.looks += 1;
        self.looked = Some(now);
    }
}

/// Whether a file Atlas wrote or removed is one a tool may be given: a `.json` file, and none of Atlas's own notes
/// beside the world, which it writes all the time.
fn is_of_the_world(p: &std::path::Path) -> bool {
    let own = |n: &std::ffi::OsStr| n.to_string_lossy().starts_with('.');
    p.extension().is_some_and(|x| x == "json") && !p.file_name().is_some_and(own) && !p.parent().and_then(|d| d.file_name()).is_some_and(own)
}

/// Atlas wrote a file, or removed one, while a tool is on: the tool looks, once the writes have come to rest. One
/// that is not on is told nothing: it looks at its tab's next press. The
/// press waits for the text that Atlas was holding back, and not for a write that was on its way already: a Pin let
/// go a moment before the press reaches the disk after the tool has looked.
pub fn atlas_wrote(app: &AppHandle, what: &std::path::Path) {
    let (rest, most) = {
        let mut c = core(app);
        if c.on.is_none() || !is_of_the_world(what) {
            return;
        }
        let Some(waits) = c.writes.one_more(Instant::now()) else { return };
        waits
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let from = Instant::now();
        let mut known = 1;
        loop {
            tokio::time::sleep(rest).await;
            let now = core(&app).writes.n;
            if now == known || from.elapsed() >= most {
                break;
            }
            known = now;
        }
        core(&app).writes.looking(Instant::now());
        look_again(&app);
    });
}

/// The window came to the front: a tool that is on looks, and one that stopped meanwhile has its tab focused.
pub fn came_to_front(app: &AppHandle) {
    look_again(app);
    if core(app).owed.is_none() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FOCUS_WAIT).await;
        let Some(t) = core(&app).owed else { return };
        if shell::focus_tab(&app, &t.id) {
            core(&app).owed = None;
        }
    });
}

// ---- the press ----

/// Each press is numbered as it reaches the shell: the async commands themselves begin in any order when
/// several come at once (they do while the first press makes a view), and the last press is the one that
/// holds. Presses sent close together may reach the shell in another order too, so the page says which of
/// its own each is (`turn`).
///
/// And a command is the shell's to answer only when the page of the view it arrived by sent it
/// (`from_its_own_page`): every command of the app's own passes here first.
pub fn in_order(all: impl Fn(tauri::ipc::Invoke<Wry>) -> bool + Send + Sync + 'static) -> impl Fn(tauri::ipc::Invoke<Wry>) -> bool + Send + Sync + 'static {
    move |invoke| {
        let m = &invoke.message;
        if !from_its_own_page(m.webview_ref().label(), m.headers().get("Origin")) {
            invoke.resolver.reject(no("not_allowed", "This command is not allowed from another page."));
            return true;
        }
        if let ("panel_tab", tauri::ipc::InvokeBody::Json(v)) = (m.command(), m.payload()) {
            if let Some(id) = v.get("id").and_then(Value::as_str) {
                let turn = v.get("page").and_then(Value::as_f64).zip(v.get("turn").and_then(Value::as_u64));
                core(m.webview_ref().app_handle()).number(id, turn);
            }
        }
        all(invoke)
    }
}

/// Whether the page that sent a command is its view's own. Tauri names the sender by the view a request
/// was raised on, and WebView2 may raise a worker's on another view of the same profile, so the request's
/// own origin is read too. A message with none came by the view's own channel (`window.ipc`), which no
/// worker has.
fn from_its_own_page(label: &str, origin: Option<&tauri::http::HeaderValue>) -> bool {
    let Some(origin) = origin else { return true };
    let Some(u) = origin.to_str().ok().and_then(|o| Url::parse(o).ok()) else { return false };
    match label {
        ATLAS => shell::is_app_origin(&u),
        CHROME => shell::is_window_origin(&u),
        _ => tools().iter().any(|t| t.label() == label && shell::of_origin(&u, &t.origin())),
    }
}

impl Core {
    /// The tab turns to this tool, or to Atlas; answers the tool that is left by it.
    fn turn(&mut self, to: Option<&'static Tool>) -> Option<&'static Tool> {
        let same = |o: &&'static Tool| to.is_some_and(|t| t.id == o.id);
        if let Some(t) = to.filter(|_| !self.on.as_ref().is_some_and(same)) {
            self.returning = self.made.contains_key(t.id.as_str());
        }
        let was = self.on.filter(|o| !same(o));
        self.on = to;
        was
    }
    /// What a tool's page is told of its tab: on from its first opening, off from the press on another tab until its
    /// view has drawn again, and off while the app may be about to end.
    fn is_on(&self, t: &Tool) -> bool {
        self.on.is_some_and(|o| o.id == t.id) && !self.returning && self.leaving.is_none()
    }
    /// A press that comes after a later one of the same page gets no number of its own: it is older than all.
    fn number(&mut self, id: &str, turn: Option<(f64, u64)>) {
        let late = turn.zip(self.turn).is_some_and(|((page, n), (newest_page, newest))| page == newest_page && n < newest);
        if !late {
            self.given += 1;
            self.turn = turn.or(self.turn);
        }
        self.waiting.push_back((id.into(), if late { 0 } else { self.given }));
    }
    /// The number of the oldest press on this tab that is not begun; two on one tab are the same press.
    fn begin(&mut self, id: &str) -> u64 {
        self.owed = None;
        match self.waiting.iter().position(|(i, _)| i == id).and_then(|at| self.waiting.remove(at)) {
            Some((_, n)) => n,
            None => {
                self.given += 1;
                self.given
            }
        }
    }
    /// A tool's view is gone, or going: the next press makes another, which has drawn and read nothing.
    /// Answers the number of a turn back to Atlas when that tool is on and no press is on its way.
    fn forget(&mut self, t: &'static Tool, making: u64) -> Option<u64> {
        self.made.insert(&t.id, (making, false));
        self.drawn.remove(t.id.as_str());
        self.handed.remove(t.id.as_str());
        if self.on.is_none_or(|o| o.id != t.id) || !self.waiting.is_empty() {
            return None;
        }
        self.given += 1;
        Some(self.given)
    }
    /// The end of one making, taken up: whether its view is there to be closed (one still being made is
    /// closed by its maker, `made`), and `forget`'s answer. None when it was taken up before, or that view
    /// is another making's by now.
    fn give_up(&mut self, t: &'static Tool, making: u64) -> Option<(bool, Option<u64>)> {
        let &(n, there) = self.made.get(t.id.as_str())?;
        (n == making && self.given_up.insert(making)).then(|| (there, self.forget(t, making)))
    }
    /// A making's end is done: its entry goes, and never one another press has put there since.
    fn ended(&mut self, t: &'static Tool, making: u64) {
        if self.made.get(t.id.as_str()).is_some_and(|m| m.0 == making) {
            self.made.remove(t.id.as_str());
        }
    }
    /// The view of this making is there. False when it was given up meanwhile: it is its maker's to close.
    fn stands(&mut self, t: &'static Tool, making: u64) -> bool {
        let ours = self.made.get(t.id.as_str()).is_some_and(|m| m.0 == making) && !self.given_up.contains(&making);
        if ours {
            self.made.insert(&t.id, (making, true));
        }
        ours
    }
    /// False when a later press has begun already: this one does nothing.
    fn newest(&mut self, press: u64) -> bool {
        if press < self.press {
            return false;
        }
        self.press = press;
        true
    }
}

fn no(code: &str, message: &str) -> Value {
    json!({ "code": code, "message": message })
}

/// A press on a tab: `atlas`, or a tool this build carries. Answered once the view is there to be used,
/// or a later press came. Async, since a view made from a plain command deadlocks on Windows.
#[tauri::command]
pub async fn panel_tab(app: AppHandle, webview: Webview, id: String) -> Result<Value, Value> {
    if let Some(t) = tools().iter().find(|t| t.id == id && webview.label() == CHROME && panel(&app).folder_world_open()) {
        give_up_closed(&app, t).await;
    }
    let press = core(&app).begin(&id);
    chrome_only(&webview)?;
    if id == ATLAS {
        to_atlas(&app, press, None).await;
    } else {
        let t = tools().iter().find(|t| t.id == id).ok_or_else(|| no("unknown_tool", "This app has no such tool."))?;
        if !panel(&app).folder_world_open() {
            return Err(no("no_folder", "No folder is open."));
        }
        to_tool(&app, t, press).await?;
    }
    Ok(json!({}))
}

async fn to_tool(app: &AppHandle, t: &'static Tool, press: u64) -> Result<(), Value> {
    let until = Instant::now() + SAVE_WAIT;
    let (first, was) = {
        let mut c = core(app);
        if !c.newest(press) {
            return Ok(());
        }
        let was = c.turn(Some(t));
        c.opening = !c.drawn.contains(t.id.as_str());
        c.save = Some(Save { press, until, done: false });
        (c.opening, was)
    };
    // the first thing of all: the tool that is left puts down what it has in hand
    let left = tell_left(app, was);
    panel(app).set_tab(press, &t.id, first, None);
    tauri::async_runtime::spawn(save(app.clone(), t, press, until, left.clone()));
    if first {
        // Atlas out of the rectangle, where the app's page shows its line until the tool has drawn
        on_main(app, press, |_| {});
        // a view being made holds the main thread, for seconds on a busy computer
        left.within(HEARD_AT_A_PRESS).await;
        if !made(app, t).await {
            if still(app, press) {
                to_atlas(app, press, Some(t)).await;
            }
            return Err(no("not_made", "The tool could not be opened."));
        }
        // shown again if it was left before it drew: a hidden view draws nothing
        on_main(app, press, move |a| show_tool(a, t));
        if !still(app, press) {
            // left while it was being made: whoever turned away had no view to hide yet
            let a = app.clone();
            let _ = app.run_on_main_thread(move || {
                if on(&a).is_none_or(|o| o.id != t.id) {
                    hide_tools(&a, on(&a));
                }
            });
        }
    } else {
        // over Atlas at once: made after it, so it lies on top
        on_main(app, press, move |a| show_tool(a, t));
    }
    let making = core(app).made.get(t.id.as_str()).map(|m| m.0);
    match drawn(app, &t.label(), press, first, DRAW_LIMIT).await {
        Drawn::Yes => {}
        Drawn::Dropped => return Ok(()),
        Drawn::NotYet => {
            if let Some(making) = making {
                lost(app.clone(), t, making).await;
            }
            return Err(no("not_drawn", "The tool drew nothing."));
        }
    }
    {
        let mut c = core(app);
        if c.press != press {
            return Ok(());
        }
        c.opening = false;
        c.returning = false;
        c.drawn.insert(&t.id);
    }
    tell(app, t);
    if first {
        on_main(app, press, |_| {});
        panel(app).set_tab(press, &t.id, false, None);
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // Atlas goes on at its full pace until its save has ended or the wait has, then is hidden
        saved(&app).await;
        // at a first press too: a tool left while it was opening may have read the world long ago
        if still(&app, press) {
            look(&app, t);
        }
        on_main(&app, press, move |a| {
            hide_tools(a, Some(t));
            if let Some(v) = a.get_webview(ATLAS) {
                let _ = v.hide();
            }
        });
    });
    Ok(())
}

/// Whether the tool's view still has its window. One that closed it itself tells nobody, so it is asked at each
/// press, for something a view with no window cannot give; without one it is given up while this press is
/// still on its way, and the press then makes another as a first one does.
async fn give_up_closed(app: &AppHandle, t: &'static Tool) {
    let Some((making, true)) = core(app).made.get(t.id.as_str()).copied() else { return };
    let view = app.get_webview(&t.label());
    // a getter waits on the main thread
    let there = tauri::async_runtime::spawn_blocking(move || view.is_some_and(|v| v.bounds().is_ok())).await.unwrap_or(false);
    if !there {
        lost(app.clone(), t, making).await;
    }
}

/// `lost`: the tool that did not open, or stopped, which the row then says.
async fn to_atlas(app: &AppHandle, press: u64, lost: Option<&'static Tool>) {
    let was = {
        let mut c = core(app);
        if !c.newest(press) {
            return;
        }
        c.opening = false;
        c.save = None;
        c.turn(None)
    };
    tell_left(app, was);
    panel(app).set_tab(press, ATLAS, false, lost.map(|t| t.id.as_str()));
    on_main(app, press, |a| {
        if let Some(v) = a.get_webview(ATLAS) {
            let _ = v.show();
        }
    });
    // Atlas has drawn under the tool before the tool goes
    if drawn(app, ATLAS, press, false, ATLAS_FRAME_WAIT).await != Drawn::Dropped {
        on_main(app, press, |a| hide_tools(a, None));
    }
}

/// A tool's view that is of no use any more, its page's process ended, its window gone or nothing drawn within
/// the limit: closed and forgotten, so the next press makes another. When its tab is on, Atlas comes back,
/// and the keyboard goes to the tab to press again when the view that had it is gone: now, or once the
/// window is in front.
async fn lost(app: AppHandle, t: &'static Tool, making: u64) {
    let Some((there, back)) = core(&app).give_up(t, making) else { return };
    if there {
        close(&app, t, making);
    }
    if let Some(press) = back {
        to_atlas(&app, press, Some(t)).await;
        if still(&app, press) && !shell::focus_tab(&app, &t.id) {
            let mut c = core(&app);
            if c.press == press {
                c.owed = Some(t);
            }
        }
    }
}

/// The view of a making that ended, closed, and then its entry: until that is gone no press makes another.
fn close(app: &AppHandle, t: &'static Tool, making: u64) {
    if let Some(v) = app.get_webview(&t.label()) {
        let _ = v.close();
    }
    core(app).ended(t, making);
}

/// The tool's view, made if there is none yet; false when it could not be made.
async fn made(app: &AppHandle, t: &'static Tool) -> bool {
    loop {
        let have = core(app).made.get(t.id.as_str()).copied();
        match have {
            Some((_, true)) => return true,
            // an earlier press is making it, or a lost one is being closed
            Some((_, false)) => tokio::time::sleep(Duration::from_millis(20)).await,
            None => {
                let making = {
                    let mut c = core(app);
                    if c.made.contains_key(t.id.as_str()) {
                        continue;
                    }
                    c.makings += 1;
                    let n = c.makings;
                    c.made.insert(&t.id, (n, false));
                    // a page that is new has nothing to come back to
                    if c.on.is_some_and(|o| o.id == t.id) {
                        c.returning = false;
                    }
                    n
                };
                let a = app.clone();
                let ok = tauri::async_runtime::spawn_blocking(move || make(&a, t, making).is_ok()).await.unwrap_or(false);
                let stands = ok && core(app).stands(t, making);
                if !stands {
                    // not made, or given up while it was being made
                    close(app, t, making);
                }
                return stands;
            }
        }
    }
}

/// Outside the window, to its left: a view there is drawn, and seen by no one.
pub fn outside(width: i64) -> i32 {
    -(width as i32) - 100
}

/// Made on an empty page, and sent to the tool's own only once its rules are set: a filter set after the
/// first navigation began could miss that page's first requests.
fn make(app: &AppHandle, t: &'static Tool, making: u64) -> tauri::Result<()> {
    // the test build: a making held up for as many ms as that file holds, on the main thread, as a busy computer does
    #[cfg(feature = "test-build")]
    if let Some(ms) = crate::panel::test_file_n("OW_DESKTOP_TEST_HOLD_MAKE") {
        let _ = app.run_on_main_thread(move || std::thread::sleep(Duration::from_millis(ms)));
    }
    let window = app.get_window(WINDOW).ok_or(tauri::Error::WindowNotFound)?;
    let r = panel(app).rect();
    let view = tauri::webview::WebviewBuilder::new(t.label(), WebviewUrl::External(Url::parse("about:blank").expect("the empty page")))
        .initialization_script_for_all_frames(shell::STRIP_JS)
        .initialization_script_for_all_frames(SHUT_JS.replace(TOOL_ORIGIN_MARK, &t.origin()))
        .initialization_script(t.script())
        .disable_drag_drop_handler()
        // a browser of the tools' own, never the other two views': WebView2 raises a worker's request on any
        // view of its profile, so in a shared one a tool's worker could be heard by Atlas's view or the app's page
        .data_directory(boot().data_dir.join(t.browser()))
        .additional_browser_args(&shell::tools_browser_args(t.shows_pictures()))
        // the app's own ground until the page has drawn, never white
        .background_color(tauri::webview::Color(4, 6, 10, 255))
        .focused(false)
        .on_navigation(move |u| {
            shell::log_navigation("tool", u);
            t.is_page(u)
        })
        // no new window is ever made; an address the tool opens at a press goes out by `own_rules`
        .on_new_window(|u, _| {
            shell::log_navigation("tool-new", &u);
            NewWindowResponse::Deny
        })
        .on_download(|_, _| false)
        // a page left before it was there to be told, or loaded again while its tab is off, is told once it is
        .on_page_load(move |v, p| {
            if p.event() == PageLoadEvent::Finished {
                tell(v.app_handle(), t);
            }
        })
        // no camera, microphone, place, clipboard or notice, and never the browser's own question for one
        .on_permission_request(|_, _| PermissionResponse::Deny);
    let view = window.add_child(view, PhysicalPosition::new(outside(r.width), r.y as i32), PhysicalSize::new(r.width.max(1) as u32, r.height.max(1) as u32))?;
    #[cfg(windows)]
    if !own_rules(&view, t, making) {
        // a tool whose requests cannot be held is not opened
        let _ = view.close();
        return Err(tauri::Error::WebviewNotFound);
    }
    shell::log_navigation("tool-rules-set", &t.page());
    view.navigate(t.page())
}

/// Where a way out of a tool goes: an `http` or `https` address the tool opens at a press of the person's, and
/// never this computer's own, by name or by number.
fn link_out(address: &str, pressed: bool) -> Option<Url> {
    let u = Url::parse(address).ok().filter(|u| pressed && matches!(u.scheme(), "http" | "https"))?;
    let v4 = |a: std::net::Ipv4Addr| a.is_loopback() || a.is_unspecified();
    let here = match u.host()? {
        url::Host::Domain(d) => {
            let d = d.trim_end_matches('.').to_ascii_lowercase();
            d == "localhost" || d.ends_with(".localhost")
        }
        url::Host::Ipv4(a) => v4(a),
        url::Host::Ipv6(a) => a.is_loopback() || a.is_unspecified() || a.to_ipv4_mapped().is_some_and(v4),
    };
    (!here).then_some(u)
}

/// WebView2's own word on a new window, which Tauri's handler does not pass on: whether the person
/// started it. This one only reads it; Tauri's own refuses every new window. Nothing dropped on the
/// view from outside reaches the page. And every request but the tool's own is answered here: a
/// navigation the shell refuses is still asked of its address while WebView2 waits for the refusal
/// ("GET HTTP requests may happen, while the host is responding"), which no policy of the page's stops.
/// The mapper's request of an `https:` address goes on when WebView2 says it is for a picture, and only then.
/// Around a new window, and of a sandboxed frame's navigation, WebView2 does not ask about every request, and what
/// it does not ask about is the page's policy's to stop (`LAUNCH.md`); refusing the window at once, with no deferral,
/// does not mend that.
/// And no program of this computer is ever started: an address of another program's is cancelled where
/// WebView2 would ask the person about it.
/// A view whose page's process ended, or its browser's, is given up (`lost`); WebView2 starts its other
/// processes again by itself, and a page that only does not answer may come back.
/// False when one of the two holds could not be set. Never called on the main thread, which it waits on.
#[cfg(windows)]
fn own_rules(view: &Webview, t: &'static Tool, making: u64) -> bool {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Controller4, ICoreWebView2_18, ICoreWebView2_22, COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED, COREWEBVIEW2_WEB_RESOURCE_CONTEXT, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
    };
    use webview2_com::{LaunchingExternalUriSchemeEventHandler, NewWindowRequestedEventHandler, ProcessFailedEventHandler, WebResourceRequestedEventHandler};
    use windows_core::{w, Interface};
    let app = view.app_handle().clone();
    let (tx, held) = std::sync::mpsc::channel();
    let _ = view.with_webview(move |pv| unsafe {
        if let Ok(c) = pv.controller().cast::<ICoreWebView2Controller4>() {
            let _ = c.SetAllowExternalDrop(false);
        }
        let Ok(web) = pv.controller().CoreWebView2() else { return };
        let mut token = 0i64;
        let handler = NewWindowRequestedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut pressed = windows_core::BOOL::default();
            args.IsUserInitiated(&mut pressed)?;
            let mut uri = windows_core::PWSTR::null();
            args.Uri(&mut uri)?;
            if let Some(u) = link_out(&webview2_com::take_pwstr(uri), pressed.as_bool()) {
                shell::open_in_browser(&u);
            }
            Ok(())
        }));
        let _ = web.add_NewWindowRequested(&handler, &mut token);

        let failed = ProcessFailedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            args.ProcessFailedKind(&mut kind)?;
            if [COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED].contains(&kind) {
                // not from inside WebView2's own call: the view is closed there
                tauri::async_runtime::spawn(lost(app.clone(), t, making));
            }
            Ok(())
        }));
        let _ = web.add_ProcessFailed(&failed, &mut token);

        let launching = LaunchingExternalUriSchemeEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            args.SetCancel(true)?;
            let mut uri = windows_core::PWSTR::null();
            args.Uri(&mut uri)?;
            let mut cancelled = windows_core::BOOL::default();
            args.Cancel(&mut cancelled)?;
            if let Ok(u) = Url::parse(&webview2_com::take_pwstr(uri)) {
                shell::log_navigation(if cancelled.as_bool() { "tool-program-refused" } else { "tool-program-asked" }, &u);
            }
            Ok(())
        }));
        let no_program = web.cast::<ICoreWebView2_18>().and_then(|w| w.add_LaunchingExternalUriScheme(&launching, &mut token));

        // of the view, its frames and its workers; an older WebView2 has the first form alone
        let all_asked = match web.cast::<ICoreWebView2_22>() {
            Ok(all) => all.AddWebResourceRequestedFilterWithRequestSourceKinds(w!("*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL),
            Err(_) => web.AddWebResourceRequestedFilter(w!("*"), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL),
        };
        let env = pv.environment();
        let refuse = WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut uri = windows_core::PWSTR::null();
            // a request that cannot be read is refused with the rest: one left without an answer goes on its way
            let address = args.Request().and_then(|r| r.Uri(&mut uri)).map(|()| webview2_com::take_pwstr(uri)).unwrap_or_default();
            let mut of = COREWEBVIEW2_WEB_RESOURCE_CONTEXT::default();
            let picture = args.ResourceContext(&mut of).is_ok() && of == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE;
            let may = t.may_ask(&address, picture);
            // what WebView2 said each request of a web address was for, and what became of it, for the suite to read
            if let Some(u) = Url::parse(&address).or_else(|_| Url::parse("about:blank")).ok().filter(|u| !may || u.scheme() == "https") {
                shell::log_navigation(&format!("asked-{}-{}", of.0, if may { "let" } else { "refused" }), &u);
            }
            if !may {
                args.SetResponse(&env.CreateWebResourceResponse(None, 403, w!("Refused"), w!(""))?)?;
            }
            Ok(())
        }));
        let _ = tx.send(no_program.and(all_asked).and_then(|()| web.add_WebResourceRequested(&refuse, &mut token)).is_ok());
    });
    // no limit of its own: the main thread can be long about it (a large folder read, a busy computer), and
    // the row says Opening all the while. A view that is gone drops the sender, and that ends the wait.
    held.recv().unwrap_or(false)
}

// ---- a tool's three commands, none with an argument, and the mapper's and Tangle's one more each ----

/// Only a tool's own view, on its own page, reaches these.
fn tool_only(w: &Webview) -> FsResult<&'static Tool> {
    let refused = || FsError::not_allowed("This view has no access to a tool's commands.");
    let t = tools().iter().find(|t| t.label() == w.label()).ok_or_else(refused)?;
    match w.url() {
        Ok(u) if t.is_page(&u) => Ok(t),
        _ => Err(refused()),
    }
}

/// The folder world Atlas has open: its entry, its name, and the value of Atlas's own vault that names its folder.
pub(crate) type InAtlas = Option<(String, String, Option<String>)>;

/// The shell's own name for an entry of Atlas's, the same for as long as the app runs.
pub(crate) fn value_of(app: &AppHandle, entry: &str) -> String {
    core(app).worlds.entry(entry.into()).or_insert_with(|| format!("w-{}", crate::grants::random_hex(8))).clone()
}

/// The folder of that world, resolved from the vault entry at each asking; the store is let go before the
/// disk is asked.
pub(crate) fn place(app: &AppHandle, open: InAtlas) -> Place {
    let Some((entry, name, vault)) = open else { return Place::None };
    let world = value_of(app, &entry);
    let fsx = app.state::<crate::fsops::Fs>();
    let Some(asked) = vault.and_then(|v| fsx.asked_of_vault(&v)) else { return Place::Gone };
    match asked.on_disk() {
        Ok((folder, _, _)) => Place::At(World { world, name, folder, guard: asked.guard().clone() }),
        Err(_) => Place::Gone,
    }
}

/// How often an answer that is waited for is weighed against the world that is open by then.
const OPEN_STILL: Duration = Duration::from_millis(250);

/// What `ask` answers of the open world. When another is opened while it is waited for, that one is asked
/// about instead: a folder on a drive that never answers would keep the tool on it for ever.
async fn of_the_open<W: PartialEq, T, F: std::future::Future<Output = T>>(open: impl Fn() -> W, ask: impl Fn(&W) -> F) -> T {
    loop {
        let one = open();
        let mut answer = std::pin::pin!(ask(&one));
        loop {
            match tokio::time::timeout(OPEN_STILL, &mut answer).await {
                Ok(a) => return a,
                Err(_) if open() != one => break,
                Err(_) => {}
            }
        }
    }
}

/// What `say` makes of the open world's folder, in that folder's share of the threads that wait for a disk.
async fn of_its_folder<T: Send + 'static>(app: &AppHandle, say: impl Fn(&Place) -> T + Clone + Send + Sync + 'static) -> FsResult<T> {
    let ask = |open: &InAtlas| {
        let (open, at, say) = (open.clone(), app.clone(), say.clone());
        let vault = open.as_ref().and_then(|(_, _, vault)| vault.as_deref());
        let share = vault.and_then(|v| app.state::<crate::fsops::Fs>().share_of(v));
        crate::fsops::apart_in(share, move || Ok(say(&place(&at, open))))
    };
    of_the_open(|| panel(app).folder_world(), ask).await
}

#[tauri::command]
pub async fn tool_world(app: AppHandle, webview: Webview) -> FsResult<tauri::ipc::Response> {
    let t = tool_only(&webview)?;
    saved(&app).await;
    let again = {
        let mut c = core(&app);
        !c.handed.insert(&t.id) && c.on.is_some_and(|o| o.id == t.id)
    };
    if again {
        panel(&app).read_again();
    }
    of_its_folder(&app, answer).await.map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn tool_stamp(app: AppHandle, webview: Webview) -> FsResult<Value> {
    tool_only(&webview)?;
    saved(&app).await;
    of_its_folder(&app, stamp_of).await
}

/// The mapper's alone, by its own capability and here: the picture a Map of the open folder keeps in `media/`.
/// `world` is the value `tool_world` gave, so a page still on the world before is answered `none`, never of
/// another folder that holds the same ids.
#[tauri::command]
pub async fn tool_picture(app: AppHandle, webview: Webview, world: String, id: String) -> FsResult<tauri::ipc::Response> {
    if !tool_only(&webview)?.shows_pictures() {
        return Err(FsError::not_allowed("This view has no access to the folder's pictures."));
    }
    of_its_folder(&app, move |place: &Place| picture(place, &world, &id)).await.map(tauri::ipc::Response::new)
}

/// Tangle's alone, by its own capability and here, and only while its tab is on: one battle, which Atlas writes into the
/// open folder (`record.rs`). `world` is the value `tool_world` gave, `record` the three elements as one JSON text.
#[tauri::command]
pub async fn tool_record(app: AppHandle, webview: Webview, world: String, record: String) -> FsResult<Value> {
    let t = tool_only(&webview)?;
    if !t.is_a_game() {
        return Err(FsError::not_allowed("This view has no access to a battle's record."));
    }
    if !core(&app).is_on(t) {
        return Err(FsError::not_allowed("A record is not allowed while the tool's tab is off."));
    }
    Ok(json!({ "state": crate::record::asked(&app, world, record).await }))
}

/// `F6` in a tool: focus to the app's page, where it last was.
#[tauri::command(async)]
pub fn tool_focus_out(app: AppHandle, webview: Webview) -> FsResult<()> {
    tool_only(&webview)?;
    shell::focus_view(&app, CHROME);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: &str) -> Tool {
        serde_json::from_str::<Vec<Tool>>(include_str!("../../tools.json")).unwrap().into_iter().find(|t| t.id == id).unwrap()
    }
    fn mapper() -> Tool {
        row(MAPPER)
    }
    fn lens() -> Tool {
        row("little-lens")
    }

    #[test]
    fn a_tools_names() {
        let t = lens();
        assert_eq!((t.label().as_str(), t.title.as_str(), t.line.as_str()), ("tool-little-lens", "Little Lens", "Follow connections in this folder"));
        assert_eq!(t.origin(), if cfg!(windows) { "http://owtool-little-lens.localhost" } else { "owtool-little-lens://localhost" });
        for js in [TOOL_JS, SHUT_JS] {
            assert!(js.contains(TOOL_ORIGIN_MARK));
            assert!(!js.replace(TOOL_ORIGIN_MARK, &t.origin()).contains(TOOL_ORIGIN_MARK));
        }
        let m = mapper();
        assert_eq!((m.title.as_str(), m.line.as_str()), ("Mapper", "Look around the Maps in this folder"));
        assert_eq!((m.label().as_str(), m.origin().as_str()), ("tool-mapper", if cfg!(windows) { "http://owtool-mapper.localhost" } else { "owtool-mapper://localhost" }));
        let g = row(TANGLE);
        assert_eq!((g.title.as_str(), g.line.as_str(), g.label().as_str()), ("Tangle", "Lead a battle with the Characters in this folder", "tool-tangle"));
        for (t, pictures, records) in [(&t, "no", "no"), (&m, "yes", "no"), (&g, "no", "yes")] {
            let js = t.script();
            assert!(js.contains(&format!("PICTURES = '{pictures}' === 'yes'")) && js.contains(&format!("RECORDS = '{records}' === 'yes'")), "{}", t.id);
            assert!(js.contains(&t.origin()) && !js.contains("__OW_TOOL_"), "{}", t.id);
        }
    }

    /// What the mapper is let do beyond the others, and that nothing of it came to them.
    #[test]
    fn the_mapper_alone_has_a_policy_and_a_browser_of_its_own() {
        let (l, m) = (lens(), mapper());
        assert_eq!((l.shows_pictures(), l.policy(), l.browser()), (false, TOOL_CSP, "tools"));
        assert_eq!((m.shows_pictures(), m.policy(), m.browser()), (true, MAPPER_CSP, "tools-mapper"));
        // the one word more, and every other as it was
        assert_eq!(TOOL_CSP.replace("img-src 'self'", "img-src 'self' https:"), MAPPER_CSP);
        assert_ne!(TOOL_CSP, MAPPER_CSP);
        for missing in ["/_headers", ""] {
            assert_eq!(m.asset(missing).headers()["Content-Security-Policy"], MAPPER_CSP);
            assert_eq!(m.asset(missing).headers()["Referrer-Policy"], "no-referrer");
            assert!(l.asset(missing).headers().get("Referrer-Policy").is_none());
        }
    }

    /// Tangle's policy: its own sounds and styles in its page, for that id alone, and the browser that looks up no name.
    #[test]
    fn tangle_alone_has_its_sounds_and_styles_in_the_page() {
        let named = |id: &str| Tool { id: id.into(), title: id.into(), line: id.into() };
        let t = named("tangle");
        assert_eq!((t.shows_pictures(), t.policy(), t.browser()), (false, TANGLE_CSP, "tools"));
        assert_eq!(TOOL_CSP.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'").replace("img-src 'self'", "img-src 'self'; media-src 'self'"), TANGLE_CSP);
        assert!(t.asset("").headers().get("Referrer-Policy").is_none());
        for other in ["little-lens", "tangled", "tangle-2", "Tangle", ""] {
            assert_eq!(named(other).policy(), TOOL_CSP, "{other}");
        }
        // an address of a scheme of its own has no origin to compare: a tool is Windows only
        #[cfg(windows)]
        for address in ["https://onlyworlds.com/x.wav", "https://onlyworlds.com/x.png", "http://127.0.0.1:5557/", "http://owtool-little-lens.localhost/"] {
            assert!(!t.may_ask(address, false) && !t.may_ask(address, true), "{address}");
        }
    }

    /// Little Lens's and the mapper's, as they were before Tangle came, to the letter.
    #[test]
    fn the_first_two_tools_policies_are_what_they_were() {
        assert_eq!(lens().policy(), "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src ipc: http://ipc.localhost; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'");
        assert_eq!(mapper().policy(), "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' https:; connect-src ipc: http://ipc.localhost; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'");
    }

    /// A sound and an older font are served by their types; what the shell has no type for stops the build's tests.
    #[test]
    fn a_sound_and_a_font_have_a_type() {
        assert_eq!((crate::mime_of("sounds/horn.wav"), crate::mime_of("assets/icons.woff")), ("audio/wav", "font/woff"));
        for none in ["sounds/README.md", "x.mp3", "x"] {
            assert_eq!(crate::mime_of(none), "application/octet-stream", "{none}");
        }
    }

    /// The suite's own tool is the test build's, and no other build's: there with the mapper's rights, and only when asked for.
    #[test]
    fn the_planted_page_is_in_the_test_build_alone() {
        assert_eq!(PLANTED.is_empty(), !cfg!(feature = "test-build"));
        let rows: Vec<Tool> = serde_json::from_str(include_str!("../../tools.json")).unwrap();
        assert!(tools().iter().all(|t| rows.iter().any(|r| r.id == t.id)), "a tool nobody asked for");
        #[cfg(feature = "test-build")]
        {
            let (p, m) = (planted(), mapper());
            assert!(p.file("/").is_some() && p.file("/worker.js").is_some() && rows.iter().all(|r| r.id != p.id && r.file("/worker.js").is_none()));
            assert_eq!((p.shows_pictures(), p.policy(), p.browser()), (m.shows_pictures(), m.policy(), m.browser()));
            assert_eq!(p.asset("/").headers()["Referrer-Policy"], m.asset("/").headers()["Referrer-Policy"]);
            // and its game: what Tangle is given, and the browser that looks up no name
            let g = planted_game();
            assert!(g.file("/").is_some() && g.file("/horn.wav").is_some() && rows.iter().all(|r| r.id != g.id));
            assert_eq!((g.shows_pictures(), g.policy(), g.browser()), (false, TANGLE_CSP, "tools"));
            assert_eq!(g.asset("/horn.wav").headers()["Content-Type"], "audio/wav");
        }
    }

    /// A tool asks about a world on a drive that never answers, and another is opened: it is answered of that one.
    #[test]
    fn a_tool_is_answered_of_the_world_that_is_open_by_then() {
        let open = Arc::new(Mutex::new("silent"));
        let (tx, answered) = std::sync::mpsc::channel();
        let (at, now) = (open.clone(), move || *open.lock().unwrap());
        tauri::async_runtime::spawn(async move {
            let ask = |w: &&'static str| {
                let w = *w;
                async move { if w == "silent" { std::future::pending().await } else { w } }
            };
            tx.send(of_the_open(now, ask).await).unwrap();
        });
        assert!(answered.recv_timeout(OPEN_STILL * 3).is_err());
        *at.lock().unwrap() = "live";
        assert_eq!(answered.recv_timeout(Duration::from_secs(20)), Ok("live"));
    }

    /// The two commands that read the open world do it in its folder's share: past it, a tool that asks again
    /// and again about a silent folder would take the threads every other folder needs.
    #[test]
    fn a_tool_reads_the_open_world_in_its_folders_share() {
        let source = include_str!("tools.rs").replace("\r\n", "\n");
        let part = |from: &str| source.split(from).nth(1).unwrap().split("\n}\n").next().unwrap().to_string();
        for c in ["pub async fn tool_world(", "pub async fn tool_stamp(", "pub async fn tool_picture("] {
            assert!(part(c).contains("    of_its_folder(&app, ") && !part(c).contains("spawn_blocking"), "{c}");
        }
        assert!(part("async fn of_its_folder<").contains("apart_in(share, move"));
    }

    #[test]
    fn the_last_press_holds_in_whatever_order_they_begin() {
        let mut c = Core::default();
        for id in ["a", ATLAS, "a", ATLAS] {
            c.number(id, None);
        }
        // begun out of order: Atlas's two, then the tool's two
        let begun: Vec<(u64, bool)> = [ATLAS, ATLAS, "a", "a"].iter().map(|id| { let n = c.begin(id); (n, c.newest(n)) }).collect();
        assert_eq!(begun, [(2, true), (4, true), (1, false), (3, false)]);
        assert_eq!((c.press, c.waiting.len()), (4, 0));
        // one that was not numbered on its way is the newest
        let n = c.begin("a");
        assert!(n == 5 && c.newest(n));
    }

    /// What each tool's page is told of its tab, over the turns a person makes: off at the press that leaves it, on
    /// again only once its view has drawn, and off while the app may be about to end.
    #[test]
    fn a_tool_is_on_from_its_opening_to_the_press_that_leaves_it() {
        let (a, b): (&'static Tool, &'static Tool) = (Box::leak(Box::new(lens())), Box::leak(Box::new(mapper())));
        let is = |c: &Core| (c.is_on(a), c.is_on(b));
        let left = |t: Option<&'static Tool>| t.map(|t| t.id.as_str());
        let mut c = Core::default();
        // its first opening: on from the start, before it has drawn too
        assert_eq!(left(c.turn(Some(a))), None);
        c.made.insert(&a.id, (1, true));
        assert_eq!(is(&c), (true, false));
        // another tool's press: the first is off at once
        assert_eq!(left(c.turn(Some(b))), Some("little-lens"));
        c.made.insert(&b.id, (2, true));
        assert_eq!(is(&c), (false, true));
        // back: off until it has drawn, and pressing its tab again changes nothing of that
        assert_eq!(left(c.turn(Some(a))), Some("mapper"));
        assert_eq!(is(&c), (false, false));
        assert_eq!(left(c.turn(Some(a))), None);
        assert_eq!(is(&c), (false, false));
        c.returning = false; // drawn
        assert_eq!(is(&c), (true, false));
        assert_eq!(left(c.turn(Some(a))), None, "its own tab pressed again");
        assert_eq!(is(&c), (true, false));
        // a close gate, and the app goes on
        c.leaving = Some(1);
        assert_eq!(is(&c), (false, false));
        c.leaving = None;
        assert_eq!(is(&c), (true, false));
        // Atlas
        assert_eq!(left(c.turn(None)), Some("little-lens"));
        assert_eq!((is(&c), left(c.turn(None))), ((false, false), None));
    }

    #[test]
    fn a_write_of_atlas_is_one_of_the_worlds_by_its_name() {
        for yes in ["elements/pin/a.json", "spatial/pin/a.json", "world.json", "a.json"] {
            assert!(is_of_the_world(std::path::Path::new(yes)), "{yes}");
        }
        for no in [".atlas/index.json", ".atlas/lock", "elements/pin/.a.json", "elements/pin", "media/of/default/p.png", ""] {
            assert!(!is_of_the_world(std::path::Path::new(no)), "{no}");
        }
    }

    #[test]
    fn a_long_run_of_writes_leads_to_ever_fewer_looks_and_one_alone_to_one_at_once() {
        let mut w = Writes::default();
        let from = Instant::now();
        let ms = Duration::from_millis;
        assert_eq!(w.one_more(from), Some((ms(100), ms(1000))));
        assert_eq!(w.one_more(from), None, "one is on its way");
        // a write every 20 ms for ten minutes, each look at the longest it may wait
        let (mut now, mut looks) = (from + ms(1000), 1);
        w.looking(now);
        while now < from + ms(600_000) {
            let (rest, most) = w.one_more(now + ms(20)).unwrap();
            assert!(rest >= ms(200) && rest <= WRITES_REST_LONGEST && most >= ms(2000));
            now += ms(20) + most;
            w.looking(now);
            looks += 1;
        }
        assert!(looks < 30, "{looks} looks");
        // over, and the next one is answered as the first was
        assert_eq!(w.one_more(now + WRITES_OVER + ms(1)), Some((ms(100), ms(1000))));
    }

    #[test]
    fn a_press_that_comes_after_a_later_one_does_nothing() {
        let mut c = Core::default();
        let mut press = |id: &str, page: f64, turn: u64| {
            c.number(id, Some((page, turn)));
            let n = c.begin(id);
            c.newest(n)
        };
        // pressed as Atlas, the tool, Atlas; the last of them comes before the second
        assert!(press(ATLAS, 7.0, 1) && press(ATLAS, 7.0, 3));
        assert!(!press("a", 7.0, 2));
        assert!(press("a", 7.0, 4));
        // the page loaded anew counts from one again, and its presses hold
        assert!(press(ATLAS, 8.0, 1));
        assert_eq!((c.press, c.waiting.len()), (4, 0));
    }

    #[test]
    fn a_lost_view_is_forgotten_and_gives_way_to_atlas_only_when_nothing_else_is_pressed() {
        let t: &'static Tool = Box::leak(Box::new(lens()));
        let had = |on: Option<&'static Tool>| {
            let mut c = Core { on, press: 3, given: 3, makings: 1, ..Core::default() };
            c.made.insert(&t.id, (1, true));
            c.drawn.insert(&t.id);
            c.handed.insert(&t.id);
            c
        };
        // on, and nothing pressed: a turn of its own, newer than every press
        let mut c = had(Some(t));
        assert_eq!(c.forget(t, 1), Some(4));
        assert!(c.newest(4) && c.drawn.is_empty() && c.handed.is_empty() && c.made[t.id.as_str()] == (1, false));
        // Atlas is on: nothing turns
        assert_eq!(had(None).forget(t, 1), None);
        // a press on its way decides itself, and is not dropped
        let mut c = had(Some(t));
        c.number(ATLAS, None);
        assert_eq!(c.forget(t, 1), None);
        // and whichever tab it is on, the keyboard is no longer owed to the one that stopped
        c.owed = Some(t);
        let n = c.begin(ATLAS);
        assert!(c.newest(n) && c.owed.is_none());
    }

    #[test]
    fn a_making_is_ended_once_and_never_takes_the_next_ones_place() {
        let t: &'static Tool = Box::leak(Box::new(lens()));
        let id = t.id.as_str();
        let mut c = Core { makings: 1, ..Core::default() };
        c.made.insert(id, (1, false));
        assert!(c.stands(t, 1) && c.made[id] == (1, true));
        // found by two at once (its process ended as its two minutes did): the first alone closes it
        assert_eq!(c.give_up(t, 1), Some((true, None)));
        assert_eq!(c.give_up(t, 1), None);
        c.ended(t, 1);
        assert!(c.made.is_empty());
        // the next press's own entry: a late word of the first making takes nothing away
        c.made.insert(id, (2, false));
        c.ended(t, 1);
        assert_eq!((c.give_up(t, 1), c.made[id]), (None, (2, false)));
    }

    #[test]
    fn a_view_given_up_while_it_is_being_made_is_closed_by_its_maker() {
        let t: &'static Tool = Box::leak(Box::new(lens()));
        let id = t.id.as_str();
        let mut c = Core::default();
        c.made.insert(id, (2, false));
        // its maker is told, and until it has closed the view no other press makes one
        assert_eq!(c.give_up(t, 2), Some((false, None)));
        assert!(!c.stands(t, 2));
        assert_eq!(c.made[id], (2, false));
        c.ended(t, 2);
        assert!(c.made.is_empty());
    }

    #[test]
    fn a_command_is_taken_only_from_the_page_of_its_own_view() {
        let h = |o: &str| tauri::http::HeaderValue::from_str(o).unwrap();
        let (atlas, chrome, tool) = (h(shell::app_origin()), h(shell::window_origin()), h(&lens().origin()));
        assert!(from_its_own_page(ATLAS, Some(&atlas)) && from_its_own_page(CHROME, Some(&chrome)));
        // the channel that is the view's own carries no origin
        assert!(from_its_own_page(ATLAS, None) && from_its_own_page(CHROME, None));
        for (label, other) in [(ATLAS, &tool), (CHROME, &tool), (ATLAS, &chrome), (CHROME, &atlas), ("tool-little-lens", &atlas), ("tool-other", &tool), ("aux-1", &atlas)] {
            assert!(!from_its_own_page(label, Some(other)), "{label} {other:?}");
        }
        for bad in ["null", "", "https://example.com", "http://tauri.localhost:81", "http://tauri.localhost.example.com"] {
            assert!(!from_its_own_page(ATLAS, Some(&h(bad))), "{bad}");
        }
        // where this build carries the tool, its own page's commands are taken
        if tools().iter().any(|t| t.label() == "tool-little-lens") {
            assert!(from_its_own_page("tool-little-lens", Some(&tool)));
        }
    }

    // an address of a scheme of its own has no origin to compare: a tool is Windows only
    #[cfg(windows)]
    #[test]
    fn a_tool_stays_on_its_own_page() {
        let t = lens();
        let o = t.origin();
        for own in ["/", "/index.html", "/#/file", "/#/file/e/1?x"] {
            assert!(t.is_page(&Url::parse(&format!("{o}{own}")).unwrap()), "{own}");
        }
        for other in ["https://onlyworlds.com/", "http://tauri.localhost/", "http://owwindow.localhost/window/index.html", "about:blank", "data:text/html,x", "file:///C:/x.html", "http://owtool-little-lens.localhost.example.com/"] {
            assert!(!t.is_page(&Url::parse(other).unwrap()), "{other}");
        }
        assert!(!t.is_page(&Url::parse(&format!("{o}/assets/x.js")).unwrap()));
    }

    // an address of a scheme of its own has no origin to compare: a tool is Windows only
    #[cfg(windows)]
    #[test]
    fn a_tool_asks_for_its_own_files_and_the_shells_channel_alone() {
        let t = lens();
        let o = t.origin();
        for own in ["/", "/index.html", "/assets/x.js", "/x?y"] {
            assert!(t.may_ask(&format!("{o}{own}"), false), "{own}");
        }
        for own in ["http://ipc.localhost/tool_world", "data:image/png;base64,AA", "blob:http://owtool-little-lens.localhost/1"] {
            assert!(t.may_ask(own, false), "{own}");
        }
        for other in ["https://onlyworlds.com/", "http://onlyworlds.com/?x", "ws://onlyworlds.com/", "http://127.0.0.1:5557/", "http://tauri.localhost/index.html", "http://owwindow.localhost/window/index.html", "http://owtool-little-lens.localhost.example.com/", "http://owtool-little-lens.localhost:8080/", "http://ipc.localhost.example.com/", "http://ipc.localhost:81/", "https://ipc.localhost/", "file:///C:/x", "", "x"] {
            assert!(!t.may_ask(other, false) && !t.may_ask(other, true), "{other}");
            // the mapper: an https address, for a picture, and nothing else of these
            let m = mapper();
            assert!(!m.may_ask(other, false), "{other}");
            assert_eq!(m.may_ask(other, true), other.starts_with("https://"), "{other}");
        }
        assert!(!mapper().may_ask(&format!("{o}/index.html"), true), "another tool's files");
    }

    #[test]
    fn a_link_out_is_pressed_and_never_this_computer() {
        for ok in ["https://onlyworlds.com/a?b#c", "http://example.com/", "https://localhost.example.com/"] {
            assert_eq!(link_out(ok, true).unwrap().as_str(), ok);
            assert!(link_out(ok, false).is_none(), "{ok}, not pressed");
        }
        for here in ["http://127.0.0.1/", "http://127.0.0.1:5557/x", "https://127.8.9.1/", "http://2130706433/", "http://0x7f.1/", "http://0.0.0.0:80/", "http://[::1]/", "http://[::]:8080/", "http://[::ffff:127.0.0.1]/"] {
            assert!(link_out(here, true).is_none(), "{here}");
        }
        for other in ["http://192.0.2.7/", "http://[2001:db8::1]/", "http://127.0.0.1.example.com/"] {
            assert!(link_out(other, true).is_some(), "{other}");
        }
        for no in ["http://localhost/", "http://localhost:5557/x", "http://LOCALHOST./", "https://tauri.localhost/", "http://a.b.localhost:1/", "mailto:a@b.c", "file:///C:/Windows/win.ini", "javascript:alert(1)", "ms-settings:", "about:blank", "", "x"] {
            assert!(link_out(no, true).is_none(), "{no}");
        }
    }

    #[test]
    fn the_policy_names_no_address_but_its_own() {
        for part in TOOL_CSP.split("; ") {
            let mut words = part.split(' ');
            let name = words.next().unwrap();
            for w in words {
                assert!(["'self'", "'none'"].contains(&w) || (name == "connect-src" && ["ipc:", "http://ipc.localhost"].contains(&w)), "{name} {w}");
            }
        }
        // the four that do not fall back to default-src are named
        for p in ["base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "object-src 'none'"] {
            assert!(TOOL_CSP.contains(p));
        }
    }

    #[test]
    fn a_carried_tool_is_served_with_its_policy_and_nothing_else_is() {
        for (t, policy) in [(lens(), TOOL_CSP), (mapper(), MAPPER_CSP)] {
            served_with(t, policy);
        }
        for (p, _) in TOOL_ASSETS {
            assert_ne!(crate::mime_of(p), "application/octet-stream", "{p} has a type");
        }
    }
    fn served_with(t: Tool, policy: &str) {
        for missing in ["/_headers", "/_redirects", "/../tools.json", "/window/index.html", "", "/assets/"] {
            let r = t.asset(missing);
            assert_eq!((r.status().as_u16(), r.body().len()), (404, 0), "{missing}");
            assert_eq!(r.headers()["Content-Security-Policy"], policy);
            assert_eq!(r.headers()["Permissions-Policy"], TOOL_PERMISSIONS);
        }
        // only where the build had the tool's page: a tool with none is no tool of this build
        assert_eq!(tools().iter().any(|x| x.id == t.id), t.file("/").is_some());
        if t.file("/").is_none() {
            eprintln!("this build carries no tool: desktop/out/tools is empty");
            return;
        }
        let r = t.asset("/");
        assert_eq!((r.status().as_u16(), r.headers()["Content-Type"].to_str().unwrap()), (200, "text/html; charset=utf-8"));
        assert_eq!((r.headers()["Cache-Control"].to_str().unwrap(), r.headers()["X-Content-Type-Options"].to_str().unwrap(), r.headers()["X-DNS-Prefetch-Control"].to_str().unwrap()), ("no-store", "nosniff", "off"));
        assert_eq!(r.headers()["Permissions-Policy"], TOOL_PERMISSIONS);
        // the same file asked for as a service worker's script is not there
        let mut asks = tauri::http::HeaderMap::new();
        assert_eq!(t.served("/", &asks).status().as_u16(), 200);
        asks.insert("Service-Worker", "script".parse().unwrap());
        let r = t.served("/", &asks);
        assert_eq!((r.status().as_u16(), r.body().len()), (404, 0));
    }
}
