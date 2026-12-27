//! The window and what the shell does for it (§2b): where it starts, the tab
//! id, links that leave, the second window, the close gate, the folder dialog
//! and its refusals, the version line.

use crate::errors::{FsError, FsResult};
use crate::fsops::{atlas_only, Desc, Fs};
use crate::grants::GrantKind;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{AppHandle, Manager, State, Url, Webview, WebviewUrl, WebviewWindowBuilder, Wry};

const ACTION_ROUTES: [&str; 5] = ["#/open", "#/join", "#/try-demo", "#/start", "#/bring-in"];

// ---- the two origins: where Tauri serves Atlas and the app's page, on each system ----

/// Where Tauri serves a scheme of its own (tauri 2.12.7, `protocol::origin`, over http):
/// `http://<scheme>.localhost` on Windows, `<scheme>://localhost` everywhere else.
pub fn served_origin(scheme: &str, windows: bool) -> String {
    if windows {
        format!("http://{scheme}.localhost")
    } else {
        format!("{scheme}://localhost")
    }
}

/// Atlas's origin: `http://tauri.localhost` on Windows, `tauri://localhost` on macOS and Linux.
pub fn app_origin() -> &'static str {
    static O: OnceLock<String> = OnceLock::new();
    O.get_or_init(|| served_origin("tauri", cfg!(windows)))
}

/// The app's page's origin: `http://owwindow.localhost` on Windows, `owwindow://localhost` elsewhere.
pub fn window_origin() -> &'static str {
    static O: OnceLock<String> = OnceLock::new();
    O.get_or_init(|| served_origin(WINDOW_SCHEME, cfg!(windows)))
}

/// The same scheme and host as `origin`, and no port.
pub fn of_origin(u: &Url, origin: &str) -> bool {
    let Ok(o) = Url::parse(origin) else { return false };
    u.scheme() == o.scheme() && u.host_str() == o.host_str() && u.port().is_none()
}

pub fn is_app_origin(u: &Url) -> bool {
    of_origin(u, app_origin())
}

/// The bridge's scripts (`adapter.js`, `observe.js`) hold this mark where Atlas's origin goes; each
/// installs nothing on a page of another origin.
const APP_ORIGIN_MARK: &str = "__OW_APP_ORIGIN__";

/// A bridge script with Atlas's origin written in.
pub fn with_app_origin(script: &str) -> String {
    script.replace(APP_ORIGIN_MARK, app_origin())
}

/// A `blob:` address of the app's own origin (the page preview).
fn is_app_blob(u: &Url) -> bool {
    u.scheme() == "blob" && Url::parse(u.path()).map(|inner| is_app_origin(&inner)).unwrap_or(false)
}

static ONE_BY_ONE: AtomicBool = AtomicBool::new(false);
/// Test build: each file read in a call of its own, to measure reading them together against.
pub fn one_by_one() -> bool {
    ONE_BY_ONE.load(Ordering::Relaxed)
}

/// What the shell knows about this start.
pub struct Boot {
    pub data_dir: PathBuf,
    pub install_dir: PathBuf,
    pub test_grant: Option<PathBuf>,
    pub debug_port: Option<u16>,
    pub open_log_only: bool,
    /// The test build's hidden start (`OW_DESKTOP_HIDDEN=1`): every window created hidden, never shown, never focused.
    pub hidden: bool,
}

static BOOT: OnceLock<Boot> = OnceLock::new();
pub fn boot() -> &'static Boot {
    BOOT.get().expect("boot")
}

/// The boot once it is read, else `None` (a unit test never reads one): for a log line that may
/// be written from code a test runs.
#[cfg(all(target_os = "macos", feature = "test-build"))]
pub fn booted() -> Option<&'static Boot> {
    BOOT.get()
}

#[cfg(feature = "test-build")]
pub fn test_env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|s| !s.is_empty())
}

pub fn read_boot(app: &AppHandle) -> &'static Boot {
    #[allow(unused_mut)]
    let mut data_dir = app.path().app_local_data_dir().expect("local app data");
    #[allow(unused_mut)]
    let mut test_grant = None;
    #[allow(unused_mut)]
    let mut debug_port = None;
    #[allow(unused_mut)]
    let mut open_log_only = false;
    #[allow(unused_mut)]
    let mut hidden = false;
    #[cfg(feature = "test-build")]
    {
        hidden = test_env("OW_DESKTOP_HIDDEN").as_deref() == Some("1");
        if let Some(d) = test_env("OW_DESKTOP_DATA_DIR") {
            data_dir = PathBuf::from(d);
        }
        test_grant = test_env("OW_DESKTOP_TEST_GRANT").map(PathBuf::from);
        debug_port = test_env("OW_DESKTOP_DEBUG_PORT").and_then(|p| p.parse().ok());
        open_log_only = test_env("OW_DESKTOP_OPEN_LOG_ONLY").is_some();
        ONE_BY_ONE.store(test_env("OW_DESKTOP_ONE_BY_ONE").as_deref() == Some("1"), Ordering::Relaxed);
    }
    let _ = fs::create_dir_all(&data_dir);
    let data_dir = fs::canonicalize(&data_dir).unwrap_or(data_dir);
    let install_dir = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)).map(|p| fs::canonicalize(&p).unwrap_or(p)).unwrap_or_default();
    BOOT.get_or_init(|| Boot { data_dir, install_dir, test_grant, debug_port, open_log_only, hidden })
}

/// A small file of the shell's, written whole: a temp file beside it, then a rename (a kill mid-write
/// leaves the old file, never an empty one; the owner's gate, NOTE-11).
fn write_whole(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension(format!("{}.tmp", crate::grants::random_hex(4)));
    fs::write(&tmp, bytes)?;
    fs::rename(&tmp, path).inspect_err(|_| { let _ = fs::remove_file(&tmp); })
}

// ---- the tab id (§2b): the same at every start, per Windows user, in local app data ----

#[derive(Serialize, Deserialize)]
struct TabId {
    id: String,
    machine: String,
    user: String,
}

#[cfg(windows)]
fn machine_guid() -> String {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RRF_SUBKEY_WOW6464KEY};
    let key: Vec<u16> = "SOFTWARE\\Microsoft\\Cryptography\0".encode_utf16().collect();
    let val: Vec<u16> = "MachineGuid\0".encode_utf16().collect();
    let mut buf = [0u16; 128];
    let mut len = (buf.len() * 2) as u32;
    let r = unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, key.as_ptr(), val.as_ptr(), RRF_RT_REG_SZ | RRF_SUBKEY_WOW6464KEY, std::ptr::null_mut(), buf.as_mut_ptr() as *mut _, &mut len) };
    if r != 0 {
        return String::new();
    }
    String::from_utf16_lossy(&buf[..(len as usize / 2).saturating_sub(1)])
}

/// macOS: the machine's `IOPlatformUUID`, as `ioreg` prints it (the system's own program, by its
/// full path); empty when it gives none, as on a Windows machine with no id.
#[cfg(target_os = "macos")]
fn machine_guid() -> String {
    std::process::Command::new("/usr/sbin/ioreg")
        .args(["-rd1", "-c", "IOPlatformExpertDevice"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| ioreg_platform_uuid(&String::from_utf8_lossy(&o.stdout)))
        .unwrap_or_default()
}

/// Linux and the other Unix systems: `/etc/machine-id`, then `/var/lib/dbus/machine-id`; else empty.
#[cfg(all(not(windows), not(target_os = "macos")))]
fn machine_guid() -> String {
    first_machine_id(&[Path::new("/etc/machine-id"), Path::new("/var/lib/dbus/machine-id")])
}

/// The first of these files that holds an id, trimmed.
#[cfg(any(all(not(windows), not(target_os = "macos")), test))]
fn first_machine_id(files: &[&Path]) -> String {
    files.iter().filter_map(|f| fs::read_to_string(f).ok()).map(|s| s.trim().to_string()).find(|s| !s.is_empty()).unwrap_or_default()
}

/// `"IOPlatformUUID" = "…"` in what `ioreg -rd1 -c IOPlatformExpertDevice` prints.
#[cfg(any(target_os = "macos", test))]
fn ioreg_platform_uuid(text: &str) -> String {
    text.lines()
        .find_map(|l| {
            let (key, value) = l.split_once('=')?;
            (key.trim() == "\"IOPlatformUUID\"").then(|| value.trim().trim_matches('"').to_string())
        })
        .unwrap_or_default()
}

/// Who runs the app, as the system names them: `USERNAME` on Windows.
#[cfg(windows)]
fn user_name() -> String {
    std::env::var("USERNAME").unwrap_or_default()
}

/// Off Windows: `USERNAME` when it is set, else `USER`, else the user's number.
#[cfg(not(windows))]
fn user_name() -> String {
    let set = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    // SAFETY: `getuid` reads the calling process's real user id; it cannot fail.
    set("USERNAME").or_else(|| set("USER")).unwrap_or_else(|| unsafe { libc::getuid() }.to_string())
}

/// A copied data folder (another machine or user) never carries a live tab id: it is made anew there.
pub fn tab_id(data_dir: &Path) -> String {
    kept_id(data_dir, "tab-id.json", "desktop")
}

/// Atlas's per-profile id (`localStorage.atlas_browser_id`, round B §0): under the same rules as the tab id.
pub fn browser_id(data_dir: &Path) -> String {
    kept_id(data_dir, "browser-id.json", "desktop-profile")
}

fn kept_id(data_dir: &Path, file_name: &str, prefix: &str) -> String {
    let file = data_dir.join(file_name);
    let machine = machine_guid();
    let user = user_name();
    if let Ok(t) = fs::read_to_string(&file).and_then(|s| serde_json::from_str::<TabId>(&s).map_err(std::io::Error::other)) {
        if t.machine == machine && t.user == user && !t.id.is_empty() {
            return t.id;
        }
    }
    let id = format!("{prefix}-{}", crate::grants::random_hex(8));
    let _ = write_whole(&file, &serde_json::to_vec(&TabId { id: id.clone(), machine, user }).unwrap());
    id
}

// ---- where it starts (§2b) ----

fn address_file() -> PathBuf {
    boot().data_dir.join("address")
}

pub fn restore_hash() -> String {
    let h = fs::read_to_string(address_file()).unwrap_or_default();
    let h = h.trim();
    if !h.starts_with('#') {
        return String::new();
    }
    if ACTION_ROUTES.iter().any(|r| h == *r || h.starts_with(&format!("{r}/")) || h.starts_with(&format!("{r}?"))) {
        return "#/".into();
    }
    h.to_string()
}

#[tauri::command(async)]
pub fn shell_hash(webview: Webview, hash: String) -> FsResult<()> {
    atlas_only(&webview)?;
    if !(hash.is_empty() || hash.starts_with('#')) || hash.len() > 8192 {
        return Err(FsError::new("TypeError", "not an address"));
    }
    // written at once: a kill gives no close
    write_whole(&address_file(), hash.as_bytes()).map_err(|e| FsError::new("UnknownError", e.to_string()))
}

// ---- links that leave (§2b) ----

/// The person's own browser (a link out, the sign-in, P12). The test build with
/// OW_DESKTOP_OPEN_LOG_ONLY logs it instead.
pub fn open_in_browser(u: &Url) {
    open_outside(u)
}

fn open_outside(u: &Url) {
    let b = boot();
    #[cfg(feature = "test-build")]
    {
        use std::io::Write;
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(b.data_dir.join("opened.log")) {
            let _ = writeln!(f, "{}", u.as_str());
        }
    }
    if b.open_log_only {
        return;
    }
    #[cfg(windows)]
    {
        let w: Vec<u16> = u.as_str().encode_utf16().chain(std::iter::once(0)).collect();
        let verb: Vec<u16> = "open\0".encode_utf16().collect();
        unsafe {
            windows_sys::Win32::UI::Shell::ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), w.as_ptr(), std::ptr::null(), std::ptr::null(), 1);
        }
    }
    // off Windows: the system's own opener, as Windows's ShellExecuteW, and nothing told back
    #[cfg(not(windows))]
    let _ = open_with_system(u.as_str());
}

/// Off Windows: a link or a folder handed to the system's opener (`tauri-plugin-opener`'s
/// functions; the plugin is not registered, so no page reaches it). In an AppImage on Linux,
/// `xdg-open` is started here instead, with the AppImage's own folders taken out of its
/// environment, so the browser or file manager it starts does not load the AppImage's libraries.
#[cfg(not(windows))]
fn open_with_system(target: &str) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if let Some(appdir) = std::env::var_os("APPDIR").filter(|_| std::env::var_os("APPIMAGE").is_some()) {
        let mut cmd = std::process::Command::new("xdg-open");
        cmd.arg(target).env_clear().envs(outside_appimage(std::env::vars_os(), Path::new(&appdir)));
        cmd.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        return cmd.spawn().map(|_| ()).map_err(|e| e.to_string());
    }
    if target.contains("://") || target.starts_with("mailto:") {
        tauri_plugin_opener::open_url(target, None::<&str>).map_err(|e| e.to_string())
    } else {
        tauri_plugin_opener::open_path(target, None::<&str>).map_err(|e| e.to_string())
    }
}

/// An environment with an AppImage's own folders taken out: each entry of a list (`:` between
/// entries) that lies inside `appdir` goes, a variable left empty goes, and the AppImage's own
/// variables (`APPDIR`, `APPIMAGE`, `ARGV0`, `OWD`, and `GTK_THEME`, which its GTK hook sets for
/// the app) go. So do the GStreamer variables the AppImage's hook sets (`APPIMAGE_GST`: its plugin
/// folders, scanner and helper, which it sets whatever the person had) and the registry path the app
/// sets for itself (`GST_REGISTRY_1_0` naming the app's own folder, `main.rs`): a program the app
/// opens that uses GStreamer keeps its own plugins and registry, and never writes into the app's
/// folder. A person's other `GST_*` settings (`GST_DEBUG`, `GST_PLUGIN_FEATURE_RANK`, a registry of
/// their own) pass. Folders shown in the file manager go by D-Bus (`reveal_item_in_dir`), which
/// passes no environment.
#[cfg(any(target_os = "linux", test))]
fn outside_appimage(vars: impl Iterator<Item = (std::ffi::OsString, std::ffi::OsString)>, appdir: &Path) -> Vec<(std::ffi::OsString, std::ffi::OsString)> {
    let appdir = appdir.to_string_lossy().trim_end_matches('/').to_string();
    let inside = |entry: &str| !appdir.is_empty() && (entry == appdir || entry.starts_with(&format!("{appdir}/")));
    let apps_registry = |k: &std::ffi::OsString, v: &std::ffi::OsString| k == "GST_REGISTRY_1_0" && v.to_string_lossy().contains(APPS_GST_REGISTRY);
    vars.filter(|(k, _)| !matches!(k.to_str(), Some("APPDIR" | "APPIMAGE" | "ARGV0" | "OWD" | "GTK_THEME")))
        .filter(|(k, _)| !APPIMAGE_GST.iter().any(|n| k == n))
        .filter(|(k, v)| !apps_registry(k, v))
        .filter_map(|(k, v)| {
            let s = v.to_string_lossy().to_string();
            if !s.contains(&appdir) || appdir.is_empty() {
                return Some((k, v));
            }
            let kept: Vec<&str> = s.split(':').filter(|e| !e.is_empty() && !inside(e)).collect();
            (!kept.is_empty()).then(|| (k, std::ffi::OsString::from(kept.join(":"))))
        })
        .collect()
}

/// The GStreamer variables linuxdeploy's GStreamer hook sets for the AppImage's processes (its
/// `apprun-hooks/linuxdeploy-plugin-gstreamer.sh`, printed in the bundle job's manifest).
#[cfg(any(target_os = "linux", test))]
const APPIMAGE_GST: [&str; 5] = ["GST_REGISTRY_REUSE_PLUGIN_SCANNER", "GST_PLUGIN_SYSTEM_PATH_1_0", "GST_PLUGIN_PATH_1_0", "GST_PLUGIN_SCANNER_1_0", "GST_PTP_HELPER_1_0"];
/// The tail of the registry path the app gives GStreamer (`main.rs`, `gstreamer_registry`).
#[cfg(any(target_os = "linux", test))]
const APPS_GST_REGISTRY: &str = "/com.onlyworlds.desktop/gstreamer-1.0/";

fn leaves_for_browser(u: &Url) -> bool {
    matches!(u.scheme(), "http" | "https" | "mailto") && !is_app_origin(u)
}

/// A navigation of either window: the app's own origin stays; http, https and
/// mailto go to the person's browser; every other scheme is refused.
fn navigation_policy(u: &Url, main: bool) -> bool {
    #[cfg(feature = "test-build")]
    {
        use std::io::Write;
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(boot().data_dir.join("navigation.log")) {
            let _ = writeln!(f, "{} {}", if main { "atlas" } else { "aux" }, u.as_str());
        }
    }
    if is_app_origin(u) {
        return true;
    }
    if !main && (is_app_blob(u) || u.as_str() == "about:blank") {
        return true;
    }
    if leaves_for_browser(u) {
        open_outside(u);
    }
    false
}

static AUX: AtomicU32 = AtomicU32::new(0);

fn new_window_policy(app: &AppHandle, u: Url, features: NewWindowFeatures) -> NewWindowResponse<Wry> {
    if is_app_origin(&u) || is_app_blob(&u) {
        let label = format!("aux-{}", AUX.fetch_add(1, Ordering::Relaxed));
        let app2 = app.clone();
        let b = WebviewWindowBuilder::new(app, &label, WebviewUrl::External("about:blank".parse().unwrap()))
            .window_features(features)
            // no adapter here, and none of WebView2's own roads either (SHOULD-6)
            .initialization_script_for_all_frames(STRIP_JS)
            // the opener's own data folder: without it Tauri makes the default one (%LOCALAPPDATA%\<identifier>)
            // even though the window shares the opener's web view environment
            .data_directory(boot().data_dir.clone())
            .title("OnlyWorlds")
            .visible(!boot().hidden)
            .focused(!boot().hidden)
            .disable_drag_drop_handler()
            .on_navigation(|u| navigation_policy(u, false))
            .on_new_window(move |u, f| new_window_policy(&app2, u, f))
            .on_document_title_changed(|w, t| {
                let _ = w.set_title(&t);
            });
        return match b.build() {
            Ok(window) => NewWindowResponse::Create { window },
            Err(_) => NewWindowResponse::Deny,
        };
    }
    if leaves_for_browser(&u) {
        open_outside(&u);
    }
    NewWindowResponse::Deny
}

/// WebView2's own File System Access roads, taken off in every frame and window (SHOULD-6).
pub const STRIP_JS: &str = include_str!("../../bridge/strip.js");

/// The window's label; its two views are `chrome` (the app's page) and `atlas` (Atlas), §2b.
pub const WINDOW: &str = "onlyworlds";
/// The app's page's own origin (§2b): a scheme of the shell's own, `window_origin()`.
pub const WINDOW_SCHEME: &str = "owwindow";

/// The app's page: `http://owwindow.localhost/window/index.html` on Windows.
pub fn window_page() -> &'static str {
    static P: OnceLock<String> = OnceLock::new();
    P.get_or_init(|| format!("{}/window/index.html", window_origin()))
}

pub fn is_window_origin(u: &Url) -> bool {
    of_origin(u, window_origin())
}

/// Tauri's own defaults.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// The browser arguments Atlas's view and the app's page share, so they share one web view environment and
/// its one debugging port (§2b): the defaults, the test build's port added (P8c).
pub fn browser_args() -> String {
    #[allow(unused_mut)]
    let mut args = String::from(BROWSER_ARGS);
    #[cfg(feature = "test-build")]
    if let Some(p) = boot().debug_port {
        args.push_str(&format!(" --remote-debugging-port={p}"));
    }
    args
}

/// The tools' browser is another one, with a data folder of its own (`tools.rs`): these arguments let it
/// look up no name, so none leaves the computer in a question to a name server. The mapper's is a third
/// (`reaches_the_web`), without that rule, since it shows a Map's picture from the web. The test build's
/// ports are the next one and the one after it, `OW_DESKTOP_TEST_NET_LOG` names a file for the tools'
/// browser's own network log, and `OW_DESKTOP_TEST_FAKE_MEDIA` gives a tool a camera and a microphone of the
/// browser's own making.
pub fn tools_browser_args(reaches_the_web: bool) -> String {
    #[allow(unused_mut)]
    let mut args = tools_args(reaches_the_web);
    #[cfg(feature = "test-build")]
    {
        if let Some(p) = boot().debug_port {
            args.push_str(&format!(" --remote-debugging-port={}", p + if reaches_the_web { 2 } else { 1 }));
        }
        if let Some(f) = test_env("OW_DESKTOP_TEST_NET_LOG").filter(|_| !reaches_the_web) {
            args.push_str(&format!(" --log-net-log=\"{f}\""));
        }
        if test_env("OW_DESKTOP_TEST_FAKE_MEDIA").as_deref() == Some("1") {
            args.push_str(" --use-fake-device-for-media-stream");
        }
    }
    args
}
fn tools_args(reaches_the_web: bool) -> String {
    if reaches_the_web {
        return BROWSER_ARGS.to_string();
    }
    format!("{BROWSER_ARGS} --host-resolver-rules=\"MAP * ~NOTFOUND\"")
}

/// The owner's run 1, S3: the first window fits the work area (`rcWork`) of the monitor it opens on,
/// not the screen, so the status strip is never under the taskbar. Its outer size is cut to the work
/// area (the window's own least size still holds), then it is moved inside. The test build's
/// `OW_DESKTOP_TEST_WORK_AREA` (`x,y,width,height`, device pixels) stands in for the monitor's,
/// once that monitor is read.
fn fit_to_work_area(window: &tauri::Window) {
    use tauri::{PhysicalPosition, PhysicalSize};
    #[allow(unused_mut)]
    let mut area = window.current_monitor().ok().flatten().map(|m| {
        let a = m.work_area();
        (a.position.x, a.position.y, a.size.width as i32, a.size.height as i32)
    });
    // the test build: `OW_DESKTOP_TEST_NO_MONITOR=1` stands in for a monitor read that fails (the
    // gate of leg 8, N4)
    #[cfg(feature = "test-build")]
    if test_env("OW_DESKTOP_TEST_NO_MONITOR").as_deref() == Some("1") {
        area = None;
    }
    #[cfg(feature = "test-build")]
    if let Some(v) = test_env("OW_DESKTOP_TEST_WORK_AREA") {
        let n: Vec<i32> = v.split(',').filter_map(|x| x.trim().parse().ok()).collect();
        // only in place of a monitor that was read: a failed read is not fitted (the gate of leg 8, N4)
        if n.len() == 4 && area.is_some() {
            area = Some((n[0], n[1], n[2], n[3]));
        }
    }
    let Some((ax, ay, aw, ah)) = area else { return };
    let (Ok(outer), Ok(inner)) = (window.outer_size(), window.inner_size()) else { return };
    let (ow, oh) = (outer.width as i32, outer.height as i32);
    if ow > aw || oh > ah {
        // the frame is what the outer size has over the inner; the inner size is what is set
        let (fw, fh) = (ow - inner.width as i32, oh - inner.height as i32);
        let _ = window.set_size(PhysicalSize::new((ow.min(aw) - fw).max(1) as u32, (oh.min(ah) - fh).max(1) as u32));
    }
    let (Ok(outer), Ok(pos)) = (window.outer_size(), window.outer_position()) else { return };
    let (ow, oh) = (outer.width as i32, outer.height as i32);
    let x = pos.x.max(ax).min((ax + aw - ow).max(ax));
    let y = pos.y.max(ay).min((ay + ah - oh).max(ay));
    if (x, y) != (pos.x, pos.y) {
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
}

/// The one window, with its two views: the app's page filling it, Atlas laid over the world side.
pub fn build_window(app: &AppHandle, init_script: String) -> tauri::Result<(tauri::Window, Webview)> {
    use tauri::{LogicalSize, PhysicalPosition, PhysicalSize};
    let b = boot();
    let window = tauri::window::WindowBuilder::new(app, WINDOW)
        .title("OnlyWorlds")
        .inner_size(1280.0, 860.0)
        .min_inner_size(680.0, 480.0)
        // made hidden, fitted to the work area, then shown (S3); the test build's hidden start: the
        // whole window, both views, created and rendering, never shown
        .visible(false)
        .focused(!b.hidden)
        .build()?;
    fit_to_work_area(&window);
    // read here, on the main thread, once (the flash's handle; gate 1, A-M1)
    #[cfg(windows)]
    if let Ok(h) = window.hwnd() {
        let _ = WINDOW_HWND.set(h.0 as isize);
    }
    #[cfg(not(windows))]
    let _ = APP.set(app.clone());
    let inner = window.inner_size()?;
    let scale = window.scale_factor()?;
    let r = layout(inner.width as i64, inner.height as i64, scale);
    // the app's page: the window whole, its own origin, no drag and drop, no navigation, no new window
    let chrome = tauri::webview::WebviewBuilder::new(crate::panel::CHROME, WebviewUrl::CustomProtocol(Url::parse(window_page()).unwrap()))
        .initialization_script_for_all_frames(STRIP_JS)
        .initialization_script(CHROME_JS)
        .disable_drag_drop_handler()
        .data_directory(b.data_dir.clone())
        .additional_browser_args(&browser_args())
        .zoom_hotkeys_enabled(false)
        .focused(!b.hidden)
        .on_navigation(|u| {
            log_navigation("chrome", u);
            u.as_str() == window_page()
        })
        .on_new_window(|u, _| {
            log_navigation("chrome-new", &u);
            NewWindowResponse::Deny
        });
    let chrome = window.add_child(chrome, PhysicalPosition::new(0, 0), PhysicalSize::new(inner.width, inner.height))?;
    let _ = LogicalSize::new(0.0, 0.0);
    // Atlas: the port's page, at the port's address, with everything the port's shell did for its window
    let app2 = app.clone();
    let mut wb = tauri::webview::WebviewBuilder::new(crate::panel::ATLAS, WebviewUrl::App("index.html".into()))
        // WebView2's own roads off in every frame first (SHOULD-6), then the adapter in the main frame
        .initialization_script_for_all_frames(STRIP_JS)
        .initialization_script(init_script)
        .initialization_script(with_app_origin(OBSERVE_JS))
        .disable_drag_drop_handler()
        // WebView2 keeps its profile in an EBWebView folder it makes inside this one
        .data_directory(b.data_dir.clone())
        .additional_browser_args(&browser_args())
        .focused(!b.hidden)
        .on_navigation(|u| navigation_policy(u, true))
        .on_new_window(move |u, f| new_window_policy(&app2, u, f));
    // S5 (measured: scripts/measure-downloads.mjs): a saved file lands in the
    // person's Downloads under its own name, as in Chrome, so WebView2's own
    // download is allowed as it is, in both builds. The test build logs it.
    wb = wb.on_download(|_w, _ev| {
        #[cfg(feature = "test-build")]
        {
            use std::io::Write;
            let line = match &_ev {
                tauri::webview::DownloadEvent::Requested { url, destination } => format!("requested {} -> {}", url, destination.display()),
                tauri::webview::DownloadEvent::Finished { url, path, success } => format!("finished {} -> {:?} success={}", url, path, success),
                _ => "other".into(),
            };
            if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(boot().data_dir.join("download.log")) {
                let _ = writeln!(f, "{line}");
            }
        }
        true
    });
    let atlas = window.add_child(wb, PhysicalPosition::new(r.x as i32, r.y as i32), PhysicalSize::new(r.width.max(1) as u32, r.height.max(1) as u32))?;
    // Linux: WebKitGTK leaves the web's storage API off (on only in Apple's WebKit); turned on in
    // Atlas's view here, before its first document is made (`storage_gtk.rs`)
    #[cfg(target_os = "linux")]
    crate::storage_gtk::storage_on(&atlas);
    // Linux: Tauri stacks the two views in the window's box and never applies their bounds; both
    // go into one overlay, Atlas placed by its margins (`views_gtk.rs`)
    #[cfg(target_os = "linux")]
    crate::views_gtk::overlay(app, &chrome, &atlas, crate::views_gtk::margins(&r, inner.width as i64, inner.height as i64));
    let _ = chrome;
    // fitted, now shown (S3), and Atlas focused as it was when the window was made shown
    if !b.hidden {
        let _ = window.show();
        let _ = window.set_focus();
        let _ = atlas.set_focus();
    }
    Ok((window, atlas))
}

pub fn log_navigation(_view: &str, _u: &Url) {
    #[cfg(feature = "test-build")]
    {
        use std::io::Write;
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(boot().data_dir.join("navigation.log")) {
            let _ = writeln!(f, "{} {}", _view, _u.as_str());
        }
    }
}

/// Rounded half up to a whole device pixel, once (§2b).
fn half_up(x: f64) -> i64 {
    (x + 0.5).floor() as i64
}

/// §2b: from the window's inner size in device pixels (W by H) and its scale s, the panel's width is
/// the larger of W/3 and 360·s; Atlas's rectangle is left 0, top 70·s, width W less the panel's,
/// height H less its top less 28·s. Each value rounded half up, once, here.
///
/// Off Windows there is no panel (rung one there has no service): its part folds to one line in the
/// strip at the window's foot, and Atlas takes the panel's width, the window's whole width.
pub fn layout(w: i64, h: i64, s: f64) -> crate::panel::Rect {
    layout_with(w, h, s, cfg!(windows))
}

fn layout_with(w: i64, h: i64, s: f64, panel_shown: bool) -> crate::panel::Rect {
    let third = half_up(w as f64 / 3.0);
    let min = half_up(360.0 * s);
    let panel = if panel_shown { third.max(min) } else { 0 };
    let top = half_up(70.0 * s);
    let strip = half_up(28.0 * s);
    crate::panel::Rect { x: 0, y: top, width: (w - panel).max(0), height: (h - top - strip).max(0), panel_width: panel, scale: s }
}

/// The shell places both views on every resize, maximize, restore and change of scale (§2b), and
/// gives the app's page the same numbers.
pub fn place(app: &AppHandle) {
    use tauri::{PhysicalPosition, PhysicalSize};
    let Some(window) = app.get_window(WINDOW) else { return };
    let (Ok(inner), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    // Linux: the window page's own size, the overlay's allocation, never the window's inner size,
    // which under Wayland counts the title bar and shadow GTK draws itself (`views_gtk::page_size`)
    #[cfg(target_os = "linux")]
    let inner = crate::views_gtk::page_size(scale).map(|(w, h)| tauri::PhysicalSize::new(w, h)).unwrap_or(inner);
    let r = layout(inner.width as i64, inner.height as i64, scale);
    if let Some(c) = app.get_webview(crate::panel::CHROME) {
        let _ = c.set_position(PhysicalPosition::new(0, 0));
        let _ = c.set_size(PhysicalSize::new(inner.width, inner.height));
    }
    if let Some(a) = app.get_webview(crate::panel::ATLAS) {
        // outside the window, not hidden, while a tool that is on has drawn nothing yet (`tools.rs`)
        let x = if crate::tools::atlas_out(app) { crate::tools::outside(r.width) } else { r.x as i32 };
        let _ = a.set_position(PhysicalPosition::new(x, r.y as i32));
        let _ = a.set_size(PhysicalSize::new(r.width.max(1) as u32, r.height.max(1) as u32));
        // Linux: the two calls above change nothing there (a view in a box); its margins place it
        #[cfg(target_os = "linux")]
        crate::views_gtk::place(&a, crate::views_gtk::margins(&r, inner.width as i64, inner.height as i64));
    }
    // the tools in tabs: Atlas's rectangle, whichever is shown
    for (v, out) in crate::tools::views(app) {
        let _ = v.set_position(PhysicalPosition::new(if out { crate::tools::outside(r.width) } else { r.x as i32 }, r.y as i32));
        let _ = v.set_size(PhysicalSize::new(r.width.max(1) as u32, r.height.max(1) as u32));
    }
    if let Some(p) = app.try_state::<std::sync::Arc<crate::panel::Panel>>() {
        p.set_rect(r);
        // shown and not minimized: the page is drawn (a hidden test build counts as drawn, §2c); the
        // test build's switch stands in for both, so a hidden window can be minimized and restored
        let (visible, minimized) = (window.is_visible(), window.is_minimized());
        let drawn = crate::panel::test_drawn().unwrap_or_else(|| boot().hidden || (*visible.as_ref().unwrap_or(&true) && !*minimized.as_ref().unwrap_or(&false)));
        if p.set_drawn(drawn) {
            // the test build writes each change and what the window said, so a visible run can tell
            // what flipped `drawn` (the owner's run 1 met M1 in an app never minimized)
            #[cfg(feature = "test-build")]
            {
                use std::io::Write;
                if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(boot().data_dir.join("drawn.log")) {
                    let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
                    let _ = writeln!(f, "{ms} drawn={drawn} visible={visible:?} minimized={minimized:?} switch={:?}", crate::panel::test_drawn());
                }
            }
        }
    }
}

/// The window's title (§2b): set by the shell from the bar's name, never from Atlas's page title. A
/// setter only: it posts to the main thread and never waits, and the title is never read back (a
/// getter waits on the main thread; gate 1, A-M1).
pub fn set_title(app: &AppHandle, title: &str) {
    if let Some(w) = app.get_window(WINDOW) {
        let _ = w.set_title(title);
    }
}

/// The window's own handle, read once on the main thread when the window is made, so the flash never
/// asks the window for it (a getter waits on the main thread; gate 1, A-M1).
#[cfg(windows)]
static WINDOW_HWND: std::sync::OnceLock<isize> = std::sync::OnceLock::new();

/// While a question is open and the window is not in front, its taskbar button flashes until it is (§2c).
#[cfg(windows)]
pub fn flash_for_question() {
    use windows_sys::Win32::UI::WindowsAndMessaging::{FlashWindowEx, GetForegroundWindow, FLASHWINFO, FLASHW_TIMERNOFG, FLASHW_TRAY};
    if boot().hidden {
        return;
    }
    let Some(&h) = WINDOW_HWND.get() else { return };
    let hwnd = h as windows_sys::Win32::Foundation::HWND;
    unsafe {
        if GetForegroundWindow() == hwnd {
            return;
        }
        let fi = FLASHWINFO { cbSize: std::mem::size_of::<FLASHWINFO>() as u32, hwnd, dwFlags: FLASHW_TRAY | FLASHW_TIMERNOFG, uCount: 0, dwTimeout: 0 };
        FlashWindowEx(&fi);
    }
}

/// The app, kept when the window is made, so the flash reaches its window without being handed it.
#[cfg(not(windows))]
static APP: OnceLock<AppHandle> = OnceLock::new();

/// Off Windows: the window asks for attention (the Dock's icon on macOS, the window list's mark on
/// Linux); the system ends it when the window comes forward, and does nothing when it is in front
/// already. A setter: it posts to the main thread and never waits, and nothing is read back.
#[cfg(not(windows))]
pub fn flash_for_question() {
    if boot().hidden {
        return;
    }
    if let Some(w) = APP.get().and_then(|a| a.get_window(WINDOW)) {
        let _ = w.request_user_attention(Some(tauri::UserAttentionType::Informational));
    }
}

/// `F6`: focus to the other view, to where it last was there or else its first press (§2k).
pub fn focus_view(app: &AppHandle, label: &str) {
    if let Some(v) = app.get_webview(label) {
        let _ = v.set_focus();
        let js = if label == crate::panel::CHROME { "window.__owFocusBack && window.__owFocusBack()" } else { "window.__owFocusBack && window.__owFocusBack()" };
        let _ = v.eval(js);
    }
}

/// Focus to a tool's tab in the app's page, when no view of the window has the keyboard: a person at work in
/// one is left there. False when the window is not the one in front: it is never brought there, and nothing
/// is done.
pub fn focus_tab(app: &AppHandle, tool: &str) -> bool {
    if !in_front() {
        return false;
    }
    if keyboard_in_a_view() {
        return true;
    }
    if let Some(v) = app.get_webview(crate::panel::CHROME) {
        let _ = v.set_focus();
        let _ = v.eval(format!("window.__owFocusTab && window.__owFocusTab({})", serde_json::json!(tool)));
    }
    true
}
#[cfg(windows)]
fn in_front() -> bool {
    WINDOW_HWND.get().is_some_and(|&h| unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() } as isize == h)
}
/// By the system's own word: a page goes on saying it has the focus when it has lost it.
#[cfg(windows)]
fn keyboard_in_a_view() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetGUIThreadInfo, GetWindowThreadProcessId, IsChild, GUITHREADINFO};
    let Some(&h) = WINDOW_HWND.get() else { return false };
    let window = h as windows_sys::Win32::Foundation::HWND;
    unsafe {
        let mut g: GUITHREADINFO = std::mem::zeroed();
        g.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
        GetGUIThreadInfo(GetWindowThreadProcessId(window, std::ptr::null_mut()), &mut g) != 0 && g.hwndFocus as isize != 0 && IsChild(window, g.hwndFocus) != 0
    }
}
/// Off Windows no tool has a tab.
#[cfg(not(windows))]
fn in_front() -> bool {
    false
}
#[cfg(not(windows))]
fn keyboard_in_a_view() -> bool {
    false
}

/// Show the file (§2b, §7.10): the system's file manager with the file selected. The test build with
/// `OW_DESKTOP_OPEN_LOG_ONLY` writes a line holding the file's path to `opened.log` and opens nothing.
pub fn show_in_explorer(file: &Path) -> Result<(), String> {
    let shown = explorer_path(&file.to_string_lossy());
    let b = boot();
    #[cfg(feature = "test-build")]
    {
        use std::io::Write;
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(b.data_dir.join("opened.log")) {
            let _ = writeln!(f, "select {shown}");
        }
    }
    if b.open_log_only {
        return Ok(());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // by its full path in the system's Windows folder, never found by a search that starts in the
        // app's own folder (gate 1, A-N4)
        let explorer = windows_folder().ok_or_else(|| "no Windows folder".to_string())?.join("explorer.exe");
        std::process::Command::new(explorer).raw_arg(format!("/select,\"{shown}\"")).spawn().map(|_| ()).map_err(|e| e.to_string())
    }
    // off Windows: the system's file manager with the file selected (Finder on macOS; on Linux the
    // file manager's own D-Bus road, else its folder through the desktop portal)
    #[cfg(not(windows))]
    {
        let _ = shown;
        tauri_plugin_opener::reveal_item_in_dir(file).map_err(|e| e.to_string())
    }
}

/// The system's Windows folder, as the system gives it (none if it gives none).
#[cfg(windows)]
fn windows_folder() -> Option<PathBuf> {
    use windows_sys::Win32::System::SystemInformation::GetSystemWindowsDirectoryW;
    let mut buf = vec![0u16; 1024];
    let n = unsafe { GetSystemWindowsDirectoryW(buf.as_mut_ptr(), buf.len() as u32) } as usize;
    (n > 0 && n < buf.len()).then(|| PathBuf::from(String::from_utf16_lossy(&buf[..n])))
}

/// The app's page's own script in its view: nothing but the focus it gives back on `F6`.
const CHROME_JS: &str = "";
/// The shell's script in the `atlas` view (§8.4): reads the address, the registry and the vault entry
/// Atlas keeps, and tells the shell which world is open. It changes nothing of Atlas.
pub const OBSERVE_JS: &str = include_str!("../../bridge/observe.js");

// ---- the close gate (S4, §8) ----

#[derive(Default)]
pub struct Gate {
    pub allowed: AtomicBool,
    pub running: AtomicBool,
    pub purpose: Mutex<Option<&'static str>>,
    pub answered: AtomicBool,
    /// Each gate's number: an answer counts only for the gate it was given for (SHOULD-1).
    pub gen: AtomicU32,
    /// macOS: the number of the gate a `terminate:` started (0 when the running gate is another's).
    /// Only that gate replies to the `terminate:` that waits (`menu_mac.rs`), so a gate of another
    /// purpose (an update's) that fails never answers a quit it was not asked for.
    pub terminate_gen: AtomicU32,
    /// A close (the title bar's X) pressed while an update's gate runs: asked once that gate ends held.
    pub close_waiting: AtomicBool,
    /// The number of the last close gate a second close was logged for (logged once per gate).
    pub second_close_logged: AtomicU32,
}

/// A press that starts a gate while another runs (the gate's wait for a move lasts up to 5 s).
#[derive(Debug, PartialEq)]
enum SecondPress {
    /// A close while an update's gate runs: the close is asked once that gate ends, if the update
    /// does not install.
    CloseAfter,
    /// A Restart while a close's gate runs: it counts as Later, so the update installs at the close.
    InstallAtClose,
    /// A close while a close's own gate runs: the gate asks once; nothing more.
    Ignored,
}

/// What a press does when a gate already runs, and the line the shell's log keeps for it.
/// `answered`: the running gate has its answer already (off Windows a passed update gate stays
/// running through its install), so nothing would read a close that waits for it.
fn second_press(running: &str, pressed: &str, answered: bool) -> (SecondPress, &'static str) {
    match (running, pressed) {
        ("update", "close") if !answered => (SecondPress::CloseAfter, "a close while the update's gate runs: the close is asked when that gate ends, unless the update installs"),
        ("update", "close") => (SecondPress::Ignored, "a close after the update's gate has its answer: ignored, the update installs or the gate lets go"),
        (_, "update") => (SecondPress::InstallAtClose, "a Restart while the close's gate runs: it counts as Later, and the update installs when the app closes"),
        _ => (SecondPress::Ignored, "a close while the close's gate runs: ignored, the gate asks once"),
    }
}

/// The line for a close that waited on an update's gate that ended held: asked now when this
/// answer took the gate, else answered by the gate another press started in between.
fn waited_close_line(took_gate: bool) -> &'static str {
    if took_gate {
        "the update's gate ended held: the close that waited is asked now, and the update installs when the app closes"
    } else {
        "the update's gate ended held: the close that waited is answered by the gate that started meanwhile, and the update installs when the app closes"
    }
}

/// The gate's own log in the data folder (`gate.log`): a press that came while a gate ran.
fn gate_log(line: &str) {
    use std::io::Write;
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(boot().data_dir.join("gate.log")) {
        let _ = writeln!(f, "{line}");
    }
}

use crate::words;

/// Starts the close gate for `purpose`; false when a gate (or an install) already runs and this call
/// started nothing (macOS: a `terminate:` answered Later then answers no, `menu_mac.rs`).
pub fn start_gate(app: &AppHandle, purpose: &'static str) -> bool {
    start_gate_for(app, purpose, false)
}

/// macOS: the gate a `terminate:` answered Later starts (`menu_mac.rs`); its outcome is the reply.
#[cfg(target_os = "macos")]
pub fn start_terminate_gate(app: &AppHandle) -> bool {
    start_gate_for(app, "close", true)
}

fn start_gate_for(app: &AppHandle, purpose: &'static str, for_terminate: bool) -> bool {
    let gate = app.state::<Gate>();
    if gate.running.swap(true, Ordering::SeqCst) {
        // S4: the gate's wait for a move lasts up to 5 s, so a second press there is answered or logged
        if !for_terminate {
            let running = (*gate.purpose.lock().unwrap()).unwrap_or("close");
            let (what, line) = second_press(running, purpose, gate.answered.load(Ordering::SeqCst));
            match what {
                SecondPress::CloseAfter => {
                    if !gate.close_waiting.swap(true, Ordering::SeqCst) {
                        gate_log(line);
                    }
                }
                SecondPress::InstallAtClose => gate_log(line),
                SecondPress::Ignored => {
                    let gen = gate.gen.load(Ordering::SeqCst);
                    if gate.second_close_logged.swap(gen, Ordering::SeqCst) != gen {
                        gate_log(line);
                    }
                }
            }
        }
        return false;
    }
    gate.close_waiting.store(false, Ordering::SeqCst);
    *gate.purpose.lock().unwrap() = Some(purpose);
    gate.answered.store(false, Ordering::SeqCst);
    let gen = gate.gen.fetch_add(1, Ordering::SeqCst) + 1;
    // set before the page is asked: an answer that comes inline (an eval that fails) reads it
    gate.terminate_gen.store(if for_terminate { gen } else { 0 }, Ordering::SeqCst);
    // a tool whose tab is on hears that it goes off, before Atlas is asked to save
    crate::tools::leaving(app, gen);
    // the test build: an Objective-C exception thrown here, once, after `running` is held and
    // before the page is asked (`OW_DESKTOP_TEST_GATE_RAISES=1`), as one from WebKit's eval would be
    #[cfg(all(target_os = "macos", feature = "test-build"))]
    crate::menu_mac::test_raise_once();
    if let Some(w) = app.get_webview(crate::panel::ATLAS) {
        let js = format!("window.__owShell ? window.__owShell.__gate('{purpose}', {gen}) : window.__TAURI_INTERNALS__.invoke('shell_leave', {{ outcome: 'failed', gen: {gen} }})");
        if w.eval(js).is_err() {
            // Linux: the answer may ask (rfd's GTK dialog), and rfd waits for GTK's main loop, which
            // a gate started on the main thread (a window's close) would hold: so it is asked from
            // a thread of its own, never the main one
            #[cfg(target_os = "linux")]
            {
                let app2 = app.clone();
                std::thread::spawn(move || answer(&app2, "failed", gen));
            }
            #[cfg(not(target_os = "linux"))]
            answer(app, "failed", gen);
            return true;
        }
    }
    ceiling(app, gen);
    true
}

/// The ceiling (§8: 10 s): the page did not answer, so the save did not land.
fn ceiling(app: &AppHandle, gen: u32) {
    let app2 = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(11_500));
        let g = app2.state::<Gate>();
        // this gate's ceiling only: a later gate has its own (SHOULD-1)
        if g.gen.load(Ordering::SeqCst) == gen && g.running.load(Ordering::SeqCst) && !g.answered.load(Ordering::SeqCst) {
            answer(&app2, "failed", gen);
        }
    });
}

/// macOS: an Objective-C exception the shell's own code caught (an added method or a block of the
/// run loop, `menu_mac::guarded`) counts as the gate failing. The exception may have cut a gate short
/// after it held `running` and before its ceiling began (WebKit's eval throwing), so a gate that runs
/// with no answer gets its ceiling again: its own answer, or the ceiling's "failed" after 11.5 s,
/// lets `running` go. A second ceiling for a gate that has one changes nothing (each answers only an
/// unanswered gate of its own number). A gate already answered is not touched here: an exception
/// after its answer can only come from its question, which `menu_mac::ask_guarded` catches where the
/// modal runs, and `answer` lets `running` go after it (S1). One raised on a thread the shell's
/// catches never run on is out of their reach.
#[cfg(target_os = "macos")]
pub fn gate_after_exception(app: &AppHandle) -> bool {
    let gate = app.state::<Gate>();
    if !gate.running.load(Ordering::SeqCst) || gate.answered.load(Ordering::SeqCst) {
        return false;
    }
    ceiling(app, gate.gen.load(Ordering::SeqCst));
    true
}

/// The test build's hidden start shows no dialog either (the owner's ruling): it is written to
/// `dialogs.log` in the data folder and answered with the answer that keeps the work (no).
pub fn hidden_dialog(title: &str, text: &str, buttons: &[&str]) -> bool {
    if !boot().hidden {
        return false;
    }
    use std::io::Write;
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(boot().data_dir.join("dialogs.log")) {
        let _ = writeln!(f, "{}", serde_json::json!({ "title": title, "text": text, "buttons": buttons }));
    }
    true
}

/// The hidden start answers a question of the shell's with its no, the answer that keeps the work.
/// The test build answers its yes instead when `OW_DESKTOP_TEST_HIDDEN_YES=1` (a case that reads
/// what the yes does, such as Close anyway while a world moves); the shipped build never reads it.
fn hidden_says_yes() -> bool {
    #[cfg(feature = "test-build")]
    {
        test_env("OW_DESKTOP_TEST_HIDDEN_YES").as_deref() == Some("1")
    }
    #[cfg(not(feature = "test-build"))]
    {
        false
    }
}

pub fn ask(app: &AppHandle, text: &str, yes: &str, no: &str) -> bool {
    ask_in(app.get_window(WINDOW).as_ref(), text, yes, no)
}

/// A question of the shell's, titled "OnlyWorlds", parented to the window (a task dialog, its buttons named).
pub fn ask_in(parent: Option<&tauri::Window>, text: &str, yes: &str, no: &str) -> bool {
    if hidden_dialog(words::TITLE, text, &[yes, no]) {
        return hidden_says_yes();
    }
    let mut d = rfd::MessageDialog::new().set_title(words::TITLE).set_description(text).set_level(rfd::MessageLevel::Warning).set_buttons(rfd::MessageButtons::OkCancelCustom(yes.into(), no.into()));
    if let Some(p) = parent {
        d = d.set_parent(p);
    }
    // the test build: an Objective-C exception where the modal would run (`OW_DESKTOP_TEST_ASK_RAISES=1`)
    #[cfg(all(target_os = "macos", feature = "test-build"))]
    crate::menu_mac::test_raise_in_ask_once();
    // the test build: one thrown from inside the modal, once it shows (`OW_DESKTOP_TEST_ASK_RAISES_IN_MODAL=1`)
    #[cfg(all(target_os = "macos", feature = "test-build"))]
    crate::menu_mac::test_raise_in_modal_once();
    match d.show() {
        rfd::MessageDialogResult::Custom(s) => s == yes,
        rfd::MessageDialogResult::Ok | rfd::MessageDialogResult::Yes => true,
        _ => false,
    }
}

/// The page's answer, or the ceiling's.
pub fn answer(app: &AppHandle, outcome: &str, gen: u32) {
    let gate = app.state::<Gate>();
    // only while a gate waits, and only for that gate: the page cannot close the app by answering unasked,
    // and an earlier gate's late answer or ceiling never answers a later gate
    if gate.gen.load(Ordering::SeqCst) != gen || !gate.running.load(Ordering::SeqCst) || gate.answered.swap(true, Ordering::SeqCst) {
        return;
    }
    let purpose = gate.purpose.lock().unwrap().unwrap_or("close");
    // macOS: the question asked inside `guarded` where its modal runs (the main thread), so an
    // Objective-C exception in it counts as keeping the work, and the rest of this answer still lets
    // `running` go (S1); elsewhere the question as it is
    #[cfg(target_os = "macos")]
    let ask = |app: &AppHandle, text: &str, yes: &str, no: &str| crate::menu_mac::ask_guarded(app, text, yes, no);
    let close = match verdict(purpose, outcome) {
        Verdict::Close => true,
        Verdict::Hold => false,
        Verdict::Ask(text, yes, no) => ask(app, text, yes, no),
    };
    // macOS: only a gate a `terminate:` started answers it (NIT-A); a gate of another purpose that
    // fails leaves the waiting quit to its own gate
    #[cfg(target_os = "macos")]
    let for_terminate = gate.terminate_gen.load(Ordering::SeqCst) == gen;
    // macOS: the person kept the work, so a quit the system asked for is answered no, before the
    // gate lets go of `running`: a `terminate:` in between is answered Cancel
    #[cfg(target_os = "macos")]
    if !close && for_terminate {
        crate::menu_mac::reply_terminate(false);
    }
    // The tool that is on has its second to hear while this gate still runs: a second X in it is then
    // ignored, and a Restart counts as Later. Freed first, either would start a gate whose exit could
    // cut an update's install short.
    if close {
        crate::tools::left(app);
    }
    // Off Windows a gate that passed stays running into what follows it, the install of an update
    // and the app's end (NIT-2): a quit in between starts no second gate whose exit would cut the
    // install short (macOS's `terminate:` reads it, `menu_mac.rs`). `gate_answered` frees it when
    // there is nothing to install; the end follows otherwise.
    #[cfg(not(windows))]
    let held = close;
    #[cfg(windows)]
    let held = false;
    if !held {
        gate.running.store(false, Ordering::SeqCst);
    }
    if purpose == "update" {
        let close_waited = gate.close_waiting.swap(false, Ordering::SeqCst);
        if close_waited && !close {
            // S4: a close pressed during the update's gate is asked now; the Restart counts as Later
            crate::update::later_at_close();
            if outcome == "failed" {
                // the page did not answer the update's gate (its ceiling, or an eval that failed):
                // the close's own question for that is asked at once, not after a second full gate
                let took = !gate.running.swap(true, Ordering::SeqCst);
                gate_log(waited_close_line(took));
                if !took {
                    return;
                }
                // a second close while it asks is the close gate's own "ignored, the gate asks once"
                *gate.purpose.lock().unwrap() = Some("close");
                let Verdict::Ask(text, yes, no) = verdict("close", "failed") else { unreachable!() };
                if ask(app, text, yes, no) {
                    close_now(app);
                } else {
                    gate.running.store(false, Ordering::SeqCst);
                    crate::tools::stays(app, gen);
                }
                return;
            }
            let took = start_gate(app, "close");
            gate_log(waited_close_line(took));
            return;
        }
        crate::update::gate_answered(app, close, outcome);
        // the app goes on: the gate held, or there was nothing to install, or it was not installed
        crate::tools::stays(app, gen);
        return;
    }
    if close {
        gate.allowed.store(true, Ordering::SeqCst);
        app.state::<Fs>().abandon_all();
        // an update put off with Later installs now, and the app stays closed (P19)
        crate::update::install_on_close(app);
        // macOS: a quit the system asked for (`terminate:`, answered Later) is answered yes, and
        // AppKit ends the app
        #[cfg(target_os = "macos")]
        if for_terminate && crate::menu_mac::reply_terminate(true) {
            return;
        }
        app.exit(0);
    } else {
        crate::tools::stays(app, gen);
    }
}

/// A close the person chose, outside a close gate of its own (the waiting close after an update's
/// gate that failed): as a passing close gate ends, an update put off with Later installed first.
fn close_now(app: &AppHandle) {
    crate::tools::left(app);
    app.state::<Gate>().allowed.store(true, Ordering::SeqCst);
    app.state::<Fs>().abandon_all();
    crate::update::install_on_close(app);
    app.exit(0);
}

#[tauri::command(async)]
pub fn shell_leave(app: AppHandle, webview: Webview, outcome: String, gen: u32) -> FsResult<()> {
    atlas_only(&webview)?;
    answer(&app, leave_outcome(&outcome), gen);
    Ok(())
}

/// The page's word on leaving, as the gate takes it: one it does not know is a save that failed.
fn leave_outcome(outcome: &str) -> &'static str {
    match outcome {
        "saved" => "saved",
        "landing" => "landing",
        "moving" => "moving",
        "moving-landing" => "moving-landing",
        _ => "failed",
    }
}

/// What a gate's outcome does: the app closes, the update's restart holds, or the person is asked
/// (the question, its yes that closes, its no that keeps the window).
#[derive(Debug, PartialEq)]
enum Verdict {
    Close,
    Hold,
    Ask(&'static str, &'static str, &'static str),
}

fn verdict(purpose: &str, outcome: &str) -> Verdict {
    match (purpose, outcome) {
        (_, "saved") => Verdict::Close,
        // a Restart waits for a gate that passes, a landing or a move included; the offer stands (P19)
        ("update", _) => Verdict::Hold,
        (_, "landing") => Verdict::Ask(words::LANDING_CLOSE, words::LANDING_CLOSE_YES, words::CANCEL),
        (_, "moving") => Verdict::Ask(words::MOVING_CLOSE, words::MOVING_CLOSE_YES, words::MOVING_WAIT),
        // a move beside another world still landing: one question for both, Close anyway drops both
        (_, "moving-landing") => Verdict::Ask(words::MOVING_LANDING_CLOSE, words::MOVING_CLOSE_YES, words::MOVING_WAIT),
        _ => Verdict::Ask(words::LOST, words::LOST_YES, words::LOST_NO),
    }
}

// ---- the folder dialog and its refusals (§2b, §9.4) ----

/// The folders Atlas's own hint names (the top of Desktop, Documents and
/// Downloads) and the app's own data and install folders (and inside them).
pub fn refused(p: &Path) -> bool {
    guard().refuses_folder(p)
}

/// MUST-1's refusals, from this start's facts: the app's data and install
/// folders (never under a grant), and the folders refused when picked exactly:
/// the home folder and the tops of Desktop, Documents and Downloads.
pub fn guard() -> crate::grants::Guard {
    let b = boot();
    let exact = exact_folders();
    let mut app = vec![b.data_dir.clone()];
    app.extend(service_folders());
    // off Windows: the app where the system put it, the `.app` on macOS and the AppImage on Linux
    #[cfg(not(windows))]
    if let Some(g) = install_guard(app.clone(), exact.clone(), unix_install()) {
        return g;
    }
    // P18: the install folder is fenced whole only when the exe runs from the installer's own folder;
    // anywhere else (a test exe in place, a bare exe in Downloads) its folder stays grantable, and
    // only an .exe, a .dll, the exe's own file or the service's three files beside it are refused.
    if runs_installed(&exact) {
        app.push(b.install_dir.clone());
        crate::grants::Guard { app, exact, beside_exe: None }
    } else {
        let exe = std::env::current_exe().ok().and_then(|e| e.file_name().map(|n| n.to_string_lossy().to_lowercase())).unwrap_or_default();
        crate::grants::Guard { app, exact, beside_exe: Some((b.install_dir.clone(), exe)) }
    }
}

/// The service's data folder (its token, its always list, its held worlds, its logs), fenced from
/// Atlas as the app's own data folder is (gate 1, A-S1): the shipped build's
/// `%LOCALAPPDATA%\OnlyWorlds\service`, the test build's `service` in the test data folder and the
/// folder `OW_SERVICE_DATA_DIR` names. Each as spelled and as it resolves on disk.
fn service_folders() -> Vec<PathBuf> {
    let mut out = vec![crate::panel::service_data_dir()];
    #[cfg(feature = "test-build")]
    out.push(boot().data_dir.join("service"));
    let resolved: Vec<PathBuf> = out.iter().filter_map(|p| fs::canonicalize(p).ok()).collect();
    out.extend(resolved);
    out
}

/// The folders refused when picked exactly: the home folder and the tops of Desktop, Documents and Downloads.
fn exact_folders() -> Vec<PathBuf> {
    on_disk_in_time(&[dirs::home_dir, dirs::desktop_dir, dirs::document_dir, dirs::download_dir], EXACT_WAIT)
}

/// How long those folders' drives are waited for. They are asked before the window is there, and Documents
/// moved to a network drive that went silent must not keep it away.
const EXACT_WAIT: Duration = Duration::from_secs(2);

/// Each folder as the disk spells it, asked on a thread of its own; as the system names it, where its drive
/// has not answered by then.
fn on_disk_in_time(folders: &[fn() -> Option<PathBuf>], wait: Duration) -> Vec<PathBuf> {
    let (tx, rx) = std::sync::mpsc::channel();
    for (i, folder) in folders.iter().copied().enumerate() {
        let tx = tx.clone();
        let _ = std::thread::Builder::new().spawn(move || {
            let Some(p) = folder() else { return };
            let _ = tx.send((i, p.clone()));
            if let Ok(c) = fs::canonicalize(crate::grants::disk(&p)) {
                let _ = tx.send((i, c));
            }
        });
    }
    drop(tx);
    let until = std::time::Instant::now() + wait;
    let mut found = vec![None; folders.len()];
    // it ends when every thread has said its last, or at its time
    while let Ok((i, p)) = rx.recv_timeout(until.saturating_duration_since(std::time::Instant::now())) {
        found[i] = Some(p);
    }
    found.into_iter().flatten().collect()
}

/// The installer's folder (P18, §7.4): `%LOCALAPPDATA%\Programs\OnlyWorlds`.
pub fn install_folder() -> Option<PathBuf> {
    dirs::data_local_dir().map(|d| d.join("Programs").join("OnlyWorlds"))
}

/// The folder the installer recorded as its install folder: its own key's default value
/// (`HKCU\Software\onlyworlds\OnlyWorlds`, `$INSTDIR`), which a person may have chosen on the
/// directory page or by `/D=` (gate 2's NOTE-R). None where there is no such key.
#[cfg(windows)]
fn recorded_install_folder() -> Option<PathBuf> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    let key: Vec<u16> = "Software\\onlyworlds\\OnlyWorlds\0".encode_utf16().collect();
    let mut buf = vec![0u16; 1024];
    let mut len = (buf.len() * 2) as u32;
    let r = unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), std::ptr::null(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr() as *mut _, &mut len) };
    if r != 0 {
        return None;
    }
    let s = String::from_utf16_lossy(&buf[..(len as usize / 2).saturating_sub(1)]);
    let s = s.trim().trim_matches('"');
    (!s.is_empty()).then(|| PathBuf::from(s))
}

/// Off Windows no installer records a folder: where the app lives is read from the bundle or
/// `$APPIMAGE` (`unix_install`), and `guard()` fences that before it asks this.
#[cfg(not(windows))]
fn recorded_install_folder() -> Option<PathBuf> {
    None
}

/// Where the app lives off Windows, as the system put it there.
#[cfg(any(not(windows), test))]
#[derive(Debug, PartialEq)]
// each system makes one of the two; the tests make both
#[cfg_attr(not(test), allow(dead_code))]
enum UnixInstall {
    /// macOS: the `.app` the program runs from, fenced whole; and where the system translocated it
    /// (a quarantined app run from where it was downloaded runs from a read-only copy), the real
    /// `.app` it was copied from too.
    Bundle { running: PathBuf, original: Option<PathBuf> },
    /// Linux: the AppImage's own file (`$APPIMAGE`), never the read-only mount the program runs
    /// from; its folder stays grantable, the file is never written, replaced or removed.
    AppImage(PathBuf),
}

#[cfg(target_os = "macos")]
fn unix_install() -> Option<UnixInstall> {
    let exe = std::env::current_exe().ok()?;
    let exe = fs::canonicalize(&exe).unwrap_or(exe);
    let running = bundle_of(&exe)?;
    let original = translocated_from(&running).ok().flatten();
    Some(UnixInstall::Bundle { running, original })
}

/// App Translocation (macOS): where the system runs a quarantined app from a read-only copy, the
/// path of the real `.app` it was copied from, which is what a page must never reach (its folder,
/// often Downloads, may be granted). Asked of the Security framework
/// (`SecTranslocateIsTranslocatedURL`, `SecTranslocateCreateOriginalPathForURL`), looked up at run
/// time so a system without them starts all the same. `Ok(None)`: not translocated; `Err`: the
/// framework could not be asked, and only the running copy is fenced.
#[cfg(target_os = "macos")]
fn translocated_from(bundle: &Path) -> Result<Option<PathBuf>, &'static str> {
    use std::ffi::{c_void, OsStr};
    use std::os::unix::ffi::OsStrExt;
    type Cf = *const c_void;
    type IsTranslocated = unsafe extern "C" fn(Cf, *mut bool, *mut Cf) -> u8;
    type OriginalPath = unsafe extern "C" fn(Cf, *mut Cf) -> Cf;
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFURLCreateFromFileSystemRepresentation(alloc: Cf, buffer: *const u8, len: isize, is_dir: u8) -> Cf;
        fn CFURLGetFileSystemRepresentation(url: Cf, resolve: u8, buffer: *mut u8, max: isize) -> u8;
        fn CFRelease(cf: Cf);
    }
    // SAFETY: the two functions are looked up by name in the system's own framework and called with
    // the types SecTranslocate.h declares; each CF object made here is released once.
    unsafe {
        let lib = libc::dlopen(c"/System/Library/Frameworks/Security.framework/Security".as_ptr(), libc::RTLD_LAZY);
        if lib.is_null() {
            return Err("the Security framework did not load");
        }
        let (is, orig) = (libc::dlsym(lib, c"SecTranslocateIsTranslocatedURL".as_ptr()), libc::dlsym(lib, c"SecTranslocateCreateOriginalPathForURL".as_ptr()));
        if is.is_null() || orig.is_null() {
            return Err("the Security framework has no translocation functions");
        }
        let (is, orig) = (std::mem::transmute::<*mut c_void, IsTranslocated>(is), std::mem::transmute::<*mut c_void, OriginalPath>(orig));
        let bytes = bundle.as_os_str().as_bytes();
        let url = CFURLCreateFromFileSystemRepresentation(std::ptr::null(), bytes.as_ptr(), bytes.len() as isize, 1);
        if url.is_null() {
            return Err("the path could not be made a URL");
        }
        let mut translocated = false;
        let asked = is(url, &mut translocated, std::ptr::null_mut()) != 0;
        let out = if !asked {
            Err("the system did not say whether the app is translocated")
        } else if !translocated {
            Ok(None)
        } else {
            let o = orig(url, std::ptr::null_mut());
            if o.is_null() {
                Err("the system gave no original path")
            } else {
                let mut buf = vec![0u8; 4096];
                let got = CFURLGetFileSystemRepresentation(o, 1, buf.as_mut_ptr(), buf.len() as isize) != 0;
                CFRelease(o);
                let n = buf.iter().position(|b| *b == 0).unwrap_or(0);
                if got && n > 0 {
                    Ok(Some(PathBuf::from(OsStr::from_bytes(&buf[..n]))))
                } else {
                    Err("the original path could not be read")
                }
            }
        };
        CFRelease(url);
        out
    }
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn unix_install() -> Option<UnixInstall> {
    let f = appimage_file(std::env::var_os("APPIMAGE"))?;
    Some(UnixInstall::AppImage(fs::canonicalize(&f).unwrap_or(f)))
}

/// The `.app` a program runs from: `<name>.app/Contents/MacOS/<program>`.
#[cfg(any(target_os = "macos", test))]
fn bundle_of(exe: &Path) -> Option<PathBuf> {
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    let app = contents.parent()?;
    let fits = macos.file_name()? == "MacOS" && contents.file_name()? == "Contents" && app.extension()? == "app";
    fits.then(|| app.to_path_buf())
}

/// `$APPIMAGE`, when it names a file by its full path.
#[cfg(any(all(not(windows), not(target_os = "macos")), test))]
fn appimage_file(v: Option<std::ffi::OsString>) -> Option<PathBuf> {
    let p = PathBuf::from(v.filter(|s| !s.is_empty())?);
    (p.is_absolute() && p.file_name().is_some()).then_some(p)
}

/// The guard for an app the system put somewhere (None: none found, and `guard()` goes on as on
/// Windows): a bundle joins the app's own folders; an AppImage's file is fenced as the exe is
/// when it runs outside the installer's folder (P18).
#[cfg(any(not(windows), test))]
fn install_guard(mut app: Vec<PathBuf>, exact: Vec<PathBuf>, install: Option<UnixInstall>) -> Option<crate::grants::Guard> {
    match install? {
        UnixInstall::Bundle { running, original } => {
            // the real `.app` where the system runs a translocated copy, and the copy it runs
            app.extend(original);
            app.push(running);
            Some(crate::grants::Guard { app, exact, beside_exe: None })
        }
        UnixInstall::AppImage(file) => {
            let (dir, name) = (file.parent()?.to_path_buf(), file.file_name()?.to_string_lossy().to_string());
            Some(crate::grants::Guard { app, exact, beside_exe: Some((dir, name)) })
        }
    }
}

/// Whether this exe runs from the installer's folder: the one its own key records (a folder the
/// person chose), or, where there is none, the default (gate 2's NOTE-R).
fn runs_installed(exact: &[PathBuf]) -> bool {
    let b = boot();
    let canon = |p: PathBuf| fs::canonicalize(&p).unwrap_or(p);
    fenced_whole(&b.install_dir, recorded_install_folder().map(canon).as_deref(), install_folder().map(canon).as_deref(), exact)
}

/// The rule of `runs_installed`, apart from this machine's facts: whether the exe's folder is
/// fenced whole, given the folder the installer recorded, the default, and `guard()`'s exact folders.
/// The recorded folder is fenced whole only when it is not a drive root and neither is nor holds one
/// of the exact folders (gate 3's NOTE-Y): a person who installs into their home folder, Documents or
/// `D:\` keeps it grantable, with the `beside_exe` refusal, as for an exe run elsewhere (P18).
fn fenced_whole(exe_dir: &Path, recorded: Option<&Path>, default: Option<&Path>, exact: &[PathBuf]) -> bool {
    use crate::grants::{is_root, same_path, within};
    let recorded = recorded.filter(|r| !is_root(r) && !exact.iter().any(|e| within(r, e)));
    [recorded, default].into_iter().flatten().any(|p| same_path(p, exe_dir))
}

fn folder_desc(fsx: &Fs, path: PathBuf, test: bool) -> FsResult<Desc> {
    let name = path.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| path.to_string_lossy().to_string());
    let token = fsx.store.lock().unwrap().add_grant(path, GrantKind::Directory, test)?;
    Ok(Desc { token, name, kind: "directory" })
}

fn known_folder(name: &str) -> Option<PathBuf> {
    match name {
        "desktop" => dirs::desktop_dir(),
        "documents" => dirs::document_dir(),
        "downloads" => dirs::download_dir(),
        "music" => dirs::audio_dir(),
        "pictures" => dirs::picture_dir(),
        "videos" => dirs::video_dir(),
        _ => None,
    }
}

/// The folder picker. `start_in` is a well-known folder's name or `start_in_token`
/// a handle the adapter made; `id` is not taken (said in the report).
#[tauri::command(async)]
pub fn pick_folder(app: AppHandle, webview: Webview, fsx: State<'_, Fs>, start_in: Option<String>, start_in_token: Option<String>) -> FsResult<Desc> {
    atlas_only(&webview)?;
    let b = boot();
    if let Some(g) = b.test_grant.as_ref() {
        // §9.4: the test grant passes the dialog's refusals, and no dialog opens
        let c = fs::canonicalize(g).map_err(|_| FsError::abort())?;
        if !c.is_dir() || refused(&c) {
            return Err(FsError::abort());
        }
        return folder_desc(&fsx, c, true);
    }
    let mut start = start_in.as_deref().and_then(known_folder);
    if let Some(t) = start_in_token.as_deref() {
        if let Ok((p, _, _)) = fsx.asked(t).and_then(|a| a.on_disk()) {
            start = Some(if p.is_dir() { p } else { p.parent().map(Path::to_path_buf).unwrap_or(p) });
        }
    }
    let mut d = rfd::FileDialog::new().set_title("Select folder");
    if let Some(s) = start {
        d = d.set_directory(s);
    }
    if let Some(w) = app.get_window(WINDOW) {
        d = d.set_parent(&w);
    }
    let picked = d.pick_folder().ok_or_else(FsError::abort)?;
    let c = fs::canonicalize(&picked).map_err(|_| FsError::abort())?;
    if refused(&c) && hidden_dialog(words::TITLE, words::REFUSED_FOLDER, &["OK"]) {
        return Err(FsError::abort());
    }
    if refused(&c) {
        let mut m = rfd::MessageDialog::new().set_title(words::TITLE).set_description(words::REFUSED_FOLDER).set_level(rfd::MessageLevel::Info).set_buttons(rfd::MessageButtons::Ok);
        if let Some(w) = app.get_window(WINDOW) {
            m = m.set_parent(&w);
        }
        m.show();
        return Err(FsError::abort());
    }
    folder_desc(&fsx, c, false)
}

/// The save picker: a grant of that one file (§8). With a test grant set it
/// answers as a cancel and opens no dialog (§9.4). P20: a file inside the app's
/// own folders (or beside its exe, P18) is refused before anything is written.
/// The test build's `OW_DESKTOP_SAVE_TO` answers that path as if the person chose
/// it, through the same refusals, and opens no dialog (round B §7.7).
#[tauri::command(async)]
pub fn pick_save_file(app: AppHandle, webview: Webview, fsx: State<'_, Fs>, suggested_name: Option<String>, filter_name: Option<String>, filter_exts: Option<String>) -> FsResult<Desc> {
    atlas_only(&webview)?;
    #[allow(unused_mut)]
    let mut chosen: Option<PathBuf> = None;
    #[cfg(feature = "test-build")]
    {
        chosen = test_env("OW_DESKTOP_SAVE_TO").map(PathBuf::from).filter(|p| p.is_absolute());
    }
    let picked = match chosen {
        Some(p) => p,
        None => {
            if boot().test_grant.is_some() {
                return Err(FsError::abort());
            }
            let mut d = rfd::FileDialog::new();
            if let Some(n) = suggested_name.filter(|n| crate::names::valid_child_name(n)) {
                d = d.set_file_name(n);
            }
            if let Some(exts) = filter_exts {
                let list: Vec<String> = exts.split(',').map(|s| s.trim().trim_start_matches('.').to_string()).filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric())).collect();
                if !list.is_empty() {
                    d = d.add_filter(filter_name.unwrap_or_else(|| "Files".into()), &list);
                }
            }
            if let Some(w) = app.get_window(WINDOW) {
                d = d.set_parent(&w);
            }
            d.save_file().ok_or_else(FsError::abort)?
        }
    };
    // P20: refused before anything is written, the folder resolved on disk (links and case included)
    let name = picked.file_name().map(|s| s.to_string_lossy().to_string()).filter(|n| crate::names::valid_child_name(n)).ok_or_else(FsError::abort)?;
    let parent = picked.parent().and_then(|p| fs::canonicalize(p).ok()).ok_or_else(FsError::abort)?;
    let chosen = parent.join(&name);
    // an existing file, or a link that came with the folder: refused by where it leads as by its own name, and one that
    // leads to another computer isn't asked about. One that is not there yet has the place it will be made at
    let c = match crate::links::road(&parent, &chosen) {
        Ok(c) => c,
        Err(crate::links::Stopped::Missing { road, .. }) => crate::links::to_be(&road).map_err(|_| FsError::abort())?,
        Err(_) => return Err(FsError::abort()),
    };
    if save_refused(&chosen) || save_refused(&c) {
        return Err(FsError::abort());
    }
    if fs::symlink_metadata(&chosen).is_err() {
        fs::write(&c, b"").map_err(|e| crate::errors::map_io(crate::errors::Op::Create, &e))?;
    }
    let name = c.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let token = fsx.store.lock().unwrap().add_grant(c, GrantKind::File, false)?;
    Ok(Desc { token, name, kind: "file" })
}

/// A file no save may name: inside the app's own folders, or beside its exe (P18, P20).
fn save_refused(p: &Path) -> bool {
    let g = guard();
    p.parent().map(|d| g.touches_app(d)).unwrap_or(true) || g.refuses_file(p)
}


// ---- the vault (S1) ----

#[tauri::command(async)]
pub fn vault_keep(webview: Webview, fsx: State<'_, Fs>, token: String) -> FsResult<String> {
    atlas_only(&webview)?;
    fsx.store.lock().unwrap().keep(&token)
}

#[tauri::command]
pub async fn vault_load(webview: Webview, token: String) -> FsResult<Option<Desc>> {
    atlas_only(&webview)?;
    crate::fsops::from_vault(webview, token).await
}

#[tauri::command(async)]
pub fn vault_drop(webview: Webview, fsx: State<'_, Fs>, token: String) -> FsResult<()> {
    atlas_only(&webview)?;
    fsx.store.lock().unwrap().drop_token(&token)
}

/// §2c: one line, `version <x.y.z>`, on every start, shipped and test alike.
pub fn write_version_line(version: &str) {
    if let Ok(f) = std::env::var("OW_DESKTOP_VERSION_FILE") {
        if !f.is_empty() {
            let _ = fs::write(f, format!("version {version}\n"));
        }
    }
}

// ---- Show folder (P16): Explorer at a folder inside a grant, named by a token, never a path ----

#[tauri::command(async)]
pub fn reveal_folder(webview: Webview, fsx: State<'_, Fs>, token: String) -> FsResult<()> {
    atlas_only(&webview)?;
    let p = {
        let asked = fsx.asked(&token)?;
        let (p, gk, is_root) = asked.on_disk()?;
        if gk == GrantKind::File && is_root {
            return Err(FsError::type_mismatch());
        }
        if !p.is_dir() {
            return Err(FsError::type_mismatch());
        }
        // Explorer reads a name by rules of its own (`evil.` is `evil` to it): one it would read as another's is refused
        if asked.guard().touches_app(&p) || asked.guard().holds_app(&p) || !crate::names::read_alike(&p) {
            return Err(FsError::outside());
        }
        p
    };
    let shown = explorer_path(&p.to_string_lossy());
    let b = boot();
    #[cfg(feature = "test-build")]
    {
        use std::io::Write;
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(b.data_dir.join("opened.log")) {
            let _ = writeln!(f, "explore {shown}");
        }
    }
    if b.open_log_only {
        return Ok(());
    }
    #[cfg(windows)]
    {
        let w: Vec<u16> = shown.encode_utf16().chain(std::iter::once(0)).collect();
        let verb: Vec<u16> = "explore\0".encode_utf16().collect();
        let r = unsafe { windows_sys::Win32::UI::Shell::ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), w.as_ptr(), std::ptr::null(), std::ptr::null(), 1) };
        if (r as isize) <= 32 {
            return Err(FsError::new("NotAllowedError", "Explorer did not open the folder."));
        }
        Ok(())
    }
    // off Windows: the folder opened in the system's file manager, a refusal worded as Windows's
    #[cfg(not(windows))]
    {
        open_with_system(&shown).map_err(|_| FsError::new("NotAllowedError", "The file manager did not open the folder."))
    }
}

/// The path Explorer is handed for a folder the disk resolved (verbatim, `\\?\…`).
/// A path the disk resolved (`\?\…`), written as people and other programs write it.
pub fn plain_path(verbatim: &str) -> String {
    explorer_path(verbatim)
}

fn explorer_path(verbatim: &str) -> String {
    // a mapped drive or a share comes back as \\?\UNC\server\share\…: Explorer takes \\server\share\…
    if let Some(rest) = verbatim.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    verbatim.strip_prefix(r"\\?\").unwrap_or(verbatim).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Documents on a drive that never answers: the start goes on, with that folder as the system names it.
    #[test]
    fn the_start_does_not_wait_for_a_silent_documents_folder() {
        use crate::grants::dead_drive;
        let _mine = dead_drive::mine();
        fn silent() -> Option<PathBuf> {
            Some(std::env::temp_dir().join("ow-shell-test-silent").join("Documents"))
        }
        fn here() -> Option<PathBuf> {
            Some(std::env::temp_dir().join("."))
        }
        dead_drive::set(silent());
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || tx.send(on_disk_in_time(&[silent, || None, here], Duration::from_millis(500))));
        let found = rx.recv_timeout(Duration::from_secs(20));
        dead_drive::set(None);
        assert_eq!(found.expect("it waited for the drive"), [silent().unwrap(), fs::canonicalize(std::env::temp_dir()).unwrap()]);
    }

    #[test]
    fn the_tools_browser_has_the_shells_arguments_and_looks_up_no_name() {
        assert_eq!(tools_args(false), format!("{BROWSER_ARGS} --host-resolver-rules=\"MAP * ~NOTFOUND\""));
        // the mapper's: the shell's arguments, and that rule left out
        assert_eq!(tools_args(true), BROWSER_ARGS);
    }

    #[test]
    fn origins_follow_tauris_rule_on_each_system() {
        // the rule, both forms, on every system
        assert_eq!(served_origin("tauri", true), "http://tauri.localhost");
        assert_eq!(served_origin("tauri", false), "tauri://localhost");
        assert_eq!(served_origin(WINDOW_SCHEME, true), "http://owwindow.localhost");
        assert_eq!(served_origin(WINDOW_SCHEME, false), "owwindow://localhost");
        // this system's strings: Windows's are the ones the shell always used
        #[cfg(windows)]
        {
            assert_eq!(app_origin(), "http://tauri.localhost");
            assert_eq!(window_origin(), "http://owwindow.localhost");
            assert_eq!(window_page(), "http://owwindow.localhost/window/index.html");
        }
        #[cfg(not(windows))]
        {
            assert_eq!(app_origin(), "tauri://localhost");
            assert_eq!(window_origin(), "owwindow://localhost");
            assert_eq!(window_page(), "owwindow://localhost/window/index.html");
        }
        // the page's address reads back as itself (the chrome view's navigation compares strings)
        assert_eq!(Url::parse(window_page()).unwrap().as_str(), window_page());
    }

    #[test]
    fn only_this_systems_origin_is_the_apps() {
        let url = |s: &str| Url::parse(s).unwrap();
        assert!(is_app_origin(&url(&format!("{}/index.html#/w/x", app_origin()))));
        assert!(is_window_origin(&url(window_page())));
        assert!(!is_app_origin(&url(window_page())), "the app's page is not Atlas");
        assert!(!is_window_origin(&url(&format!("{}/index.html", app_origin()))), "Atlas is not the app's page");
        // the other system's form, a port, another host: never the app's
        let other = served_origin("tauri", !cfg!(windows));
        assert!(!is_app_origin(&url(&format!("{other}/index.html"))), "{other}");
        assert!(!is_app_origin(&url("http://tauri.localhost:8080/")));
        assert!(!is_app_origin(&url("tauri://localhost:8080/")));
        assert!(!is_app_origin(&url("https://tauri.localhost/")));
        assert!(!is_app_origin(&url("http://evil.example/")));
        // the page preview's blob address of the app's own origin
        assert!(is_app_blob(&url(&format!("blob:{}/0b0c", app_origin()))));
        assert!(!is_app_blob(&url("blob:http://evil.example/0b0c")));
    }

    #[test]
    fn the_bridge_scripts_get_this_systems_origin() {
        for script in [OBSERVE_JS, include_str!("../../bridge/adapter.js")] {
            assert!(script.contains(APP_ORIGIN_MARK), "the mark is in the script");
            let s = with_app_origin(script);
            assert!(!s.contains(APP_ORIGIN_MARK));
            assert!(s.contains(&format!("new URL('{}')", app_origin())), "{}", app_origin());
        }
    }

    #[test]
    fn machine_ids_off_windows() {
        let ioreg = "+-o J314sAP  <class IOPlatformExpertDevice, id 0x100000254>\n    {\n      \"IOPlatformSerialNumber\" = \"XYZ\"\n      \"IOPlatformUUID\" = \"1A2B3C4D-0000-1111-2222-333344445555\"\n    }\n";
        assert_eq!(ioreg_platform_uuid(ioreg), "1A2B3C4D-0000-1111-2222-333344445555");
        assert_eq!(ioreg_platform_uuid("nothing here"), "");
        let d = std::env::temp_dir().join(format!("ow-machine-id-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let (etc, dbus, missing) = (d.join("etc-machine-id"), d.join("dbus-machine-id"), d.join("none"));
        fs::write(&dbus, "dbus0123\n").unwrap();
        // the first file missing or empty, the second read
        assert_eq!(first_machine_id(&[&missing, &dbus]), "dbus0123");
        fs::write(&etc, "\n").unwrap();
        assert_eq!(first_machine_id(&[&etc, &dbus]), "dbus0123");
        fs::write(&etc, "etc4567\n").unwrap();
        assert_eq!(first_machine_id(&[&etc, &dbus]), "etc4567");
        assert_eq!(first_machine_id(&[&missing]), "");
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn the_user_is_named() {
        // every system names who runs the app; off Windows `USER` stands in for `USERNAME`
        #[cfg(not(windows))]
        assert!(!user_name().is_empty());
        #[cfg(windows)]
        assert_eq!(user_name(), std::env::var("USERNAME").unwrap_or_default());
    }

    #[test]
    fn an_appimages_folders_leave_the_opener_environment() {
        use std::ffi::OsString;
        let o = |s: &str| OsString::from(s);
        let vars = vec![
            (o("PATH"), o("/tmp/.mount_OnlyWo/usr/bin:/usr/local/bin:/usr/bin")),
            (o("LD_LIBRARY_PATH"), o("/tmp/.mount_OnlyWo/usr/lib")),
            (o("XDG_DATA_DIRS"), o("/tmp/.mount_OnlyWo/usr/share:/usr/share")),
            (o("GSETTINGS_SCHEMA_DIR"), o("/tmp/.mount_OnlyWo/usr/share/glib-2.0/schemas")),
            (o("APPDIR"), o("/tmp/.mount_OnlyWo")),
            (o("APPIMAGE"), o("/home/ana/OnlyWorlds.AppImage")),
            (o("HOME"), o("/home/ana")),
            // a folder whose name starts as the mount's does is not inside it
            (o("NOTES"), o("/tmp/.mount_OnlyWorlds-notes")),
            // GStreamer's from the AppImage's hook and the app, and the hook's theme (not all of them paths inside the mount)
            (o("GST_REGISTRY_1_0"), o("/home/ana/.local/share/com.onlyworlds.desktop/gstreamer-1.0/registry.x86_64.bin")),
            (o("GST_REGISTRY_REUSE_PLUGIN_SCANNER"), o("no")),
            (o("GST_PLUGIN_SYSTEM_PATH_1_0"), o("/tmp/.mount_OnlyWo/usr/lib/gstreamer-1.0")),
            (o("GTK_THEME"), o("Adwaita:light")),
            // a name that only holds GST_ further in is the person's
            (o("MY_GST_NOTE"), o("kept")),
            // a person's own GStreamer settings pass
            (o("GST_DEBUG"), o("2")),
            (o("GST_PLUGIN_FEATURE_RANK"), o("vah264dec:MAX")),
        ];
        let out = outside_appimage(vars.into_iter(), Path::new("/tmp/.mount_OnlyWo"));
        let get = |k: &str| out.iter().find(|(n, _)| n == k).map(|(_, v)| v.to_string_lossy().to_string());
        assert_eq!(get("PATH").as_deref(), Some("/usr/local/bin:/usr/bin"));
        assert_eq!(get("XDG_DATA_DIRS").as_deref(), Some("/usr/share"));
        assert_eq!(get("HOME").as_deref(), Some("/home/ana"));
        assert_eq!(get("NOTES").as_deref(), Some("/tmp/.mount_OnlyWorlds-notes"));
        assert_eq!(get("MY_GST_NOTE").as_deref(), Some("kept"));
        assert_eq!(get("GST_DEBUG").as_deref(), Some("2"));
        assert_eq!(get("GST_PLUGIN_FEATURE_RANK").as_deref(), Some("vah264dec:MAX"));
        // a registry of the person's own (not the app's folder) passes too
        let own = outside_appimage(vec![(o("GST_REGISTRY_1_0"), o("/home/ana/.cache/my-registry.bin"))].into_iter(), Path::new("/tmp/.mount_OnlyWo"));
        assert_eq!(own, vec![(o("GST_REGISTRY_1_0"), o("/home/ana/.cache/my-registry.bin"))]);
        for gone in ["LD_LIBRARY_PATH", "GSETTINGS_SCHEMA_DIR", "APPDIR", "APPIMAGE", "GST_REGISTRY_1_0", "GST_REGISTRY_REUSE_PLUGIN_SCANNER", "GST_PLUGIN_SYSTEM_PATH_1_0", "GTK_THEME"] {
            assert_eq!(get(gone), None, "{gone}");
        }
    }

    /// macOS: the Security framework is asked whether the app is translocated, and a bundle that is
    /// not (a folder of this test's own) is answered as not, so only that bundle is fenced.
    #[cfg(target_os = "macos")]
    #[test]
    fn translocation_is_asked_of_the_system() {
        let top = std::env::temp_dir().join(format!("ow-transloc-{}", std::process::id()));
        let d = top.join("OnlyWorlds.app");
        fs::create_dir_all(d.join("Contents").join("MacOS")).unwrap();
        let d = fs::canonicalize(&d).unwrap();
        assert_eq!(translocated_from(&d), Ok(None));
        let _ = fs::remove_dir_all(&top);
    }

    #[test]
    fn where_the_app_lives_off_windows() {
        let exe = Path::new("/Applications/OnlyWorlds.app/Contents/MacOS/onlyworlds-desktop");
        assert_eq!(bundle_of(exe), Some(PathBuf::from("/Applications/OnlyWorlds.app")));
        assert_eq!(bundle_of(Path::new("/Users/ana/target/debug/onlyworlds-desktop")), None);
        assert_eq!(bundle_of(Path::new("/Applications/OnlyWorlds/Contents/MacOS/onlyworlds-desktop")), None);
        // $APPIMAGE: a file by its full path, never a relative or empty one
        let full = std::env::temp_dir().join("OnlyWorlds.AppImage");
        assert_eq!(appimage_file(Some(full.clone().into_os_string())), Some(full));
        assert_eq!(appimage_file(Some("OnlyWorlds.AppImage".into())), None);
        assert_eq!(appimage_file(Some("".into())), None);
        assert_eq!(appimage_file(None), None);
    }

    #[test]
    fn the_fence_covers_the_bundle_whole_and_the_appimages_file() {
        let root = std::env::temp_dir().join("ow-fence-test");
        let data = root.join("data");
        let apps = root.join("Applications");
        // a bundle: fenced whole, a folder holding it is never granted
        let bundle = apps.join("OnlyWorlds.app");
        let g = install_guard(vec![data.clone()], vec![], Some(UnixInstall::Bundle { running: bundle.clone(), original: None })).unwrap();
        assert!(g.touches_app(&bundle.join("Contents").join("Info.plist")));
        assert!(g.refuses_file(&bundle.join("Contents").join("MacOS").join("onlyworlds-desktop")));
        assert!(g.refuses_folder(&apps), "a folder holding the bundle");
        assert!(!g.refuses_folder(&root.join("Worlds")));
        // translocated: the real `.app` in Downloads is fenced whole, and so is the read-only copy
        // the system runs; Downloads' other folders stay grantable
        let real = root.join("Downloads").join("OnlyWorlds.app");
        let copy = root.join("AppTranslocation").join("D1").join("d").join("OnlyWorlds.app");
        let g = install_guard(vec![data.clone()], vec![], Some(UnixInstall::Bundle { running: copy.clone(), original: Some(real.clone()) })).unwrap();
        assert!(g.refuses_file(&real.join("Contents").join("MacOS").join("onlyworlds-desktop")));
        assert!(g.touches_app(&real.join("Contents").join("Info.plist")));
        assert!(g.refuses_folder(&root.join("Downloads")), "a folder holding the real bundle");
        assert!(g.touches_app(&copy.join("Contents")));
        assert!(!g.refuses_folder(&root.join("Downloads").join("Worlds")));
        // an AppImage: its file never written, replaced or removed; its folder stays grantable
        let downloads = root.join("Downloads");
        let image = downloads.join("OnlyWorlds.AppImage");
        let g = install_guard(vec![data.clone()], vec![], Some(UnixInstall::AppImage(image.clone()))).unwrap();
        assert!(g.refuses_file(&image));
        assert!(g.guards_beside_exe(&image));
        assert!(g.holds_exe(&downloads));
        assert!(!g.refuses_folder(&downloads), "the AppImage's folder stays grantable");
        assert!(!g.refuses_file(&downloads.join("notes.json")));
        // none found: the guard goes on as on Windows
        assert!(install_guard(vec![data], vec![], None).is_none());
    }

    /// Gate 3's NOTE-Y on Unix paths: the same rule (the drive root is `/`).
    #[cfg(not(windows))]
    #[test]
    fn a_recorded_install_folder_is_fenced_whole_only_where_it_holds_nothing_shared_unix() {
        let home = PathBuf::from("/home/ana");
        let exact = vec![home.clone(), home.join("Desktop"), home.join("Documents"), home.join("Downloads")];
        let default = PathBuf::from("/home/ana/.local/share/Programs/OnlyWorlds");
        let fenced = |exe_dir: &str, recorded: &str| fenced_whole(Path::new(exe_dir), Some(Path::new(recorded)), Some(&default), &exact);
        assert!(fenced("/home/ana/.local/share/Programs/OnlyWorlds", "/home/ana/.local/share/Programs/OnlyWorlds"));
        assert!(fenced("/opt/OnlyWorlds", "/opt/OnlyWorlds"));
        assert!(!fenced("/home/ana", "/home/ana"), "the home folder fenced whole");
        assert!(!fenced("/home/ana/Documents", "/home/ana/Documents"), "Documents fenced whole");
        assert!(!fenced("/home", "/home"), "a folder holding the home folder fenced whole");
        assert!(!fenced("/", "/"), "the root fenced whole");
        assert!(!fenced("/home/ana/Downloads", "/opt/OnlyWorlds"));
    }

    /// Gate 3's NOTE-Y: a recorded install folder is fenced whole only when it is not a drive root
    /// and neither is nor holds one of the exact folders; otherwise the exe's folder stays grantable.
    #[cfg(windows)]
    #[test]
    fn a_recorded_install_folder_is_fenced_whole_only_where_it_holds_nothing_shared() {
        let home = PathBuf::from(r"C:\Users\Ana");
        let exact = vec![home.clone(), home.join("Desktop"), home.join("Documents"), home.join("Downloads")];
        let default = PathBuf::from(r"C:\Users\Ana\AppData\Local\Programs\OnlyWorlds");
        let fenced = |exe_dir: &str, recorded: &str| fenced_whole(Path::new(exe_dir), Some(Path::new(recorded)), Some(&default), &exact);
        // the default, and a folder of the person's own choosing that holds nothing shared: fenced whole
        assert!(fenced(r"C:\Users\Ana\AppData\Local\Programs\OnlyWorlds", r"C:\Users\Ana\AppData\Local\Programs\OnlyWorlds"));
        assert!(fenced(r"D:\Apps\OnlyWorlds", r"D:\Apps\OnlyWorlds"));
        // the home folder, Documents, a folder that holds the home folder, a drive root: the exe's folder stays grantable
        assert!(!fenced(r"C:\Users\Ana", r"C:\Users\Ana"), "the home folder fenced whole");
        assert!(!fenced(r"C:\Users\Ana\Documents", r"C:\Users\Ana\Documents"), "Documents fenced whole");
        assert!(!fenced(r"C:\Users", r"C:\Users"), "a folder holding the home folder fenced whole");
        assert!(!fenced(r"D:\", r"D:\"), "a drive root fenced whole");
        // an exe run elsewhere is never fenced whole
        assert!(!fenced(r"C:\Users\Ana\Downloads", r"D:\Apps\OnlyWorlds"));
    }

    #[test]
    fn explorer_path_of_a_local_folder_and_a_share() {
        assert_eq!(explorer_path(r"\\?\C:\Worlds\Ana"), r"C:\Worlds\Ana");
        // a mapped drive or a share resolves to \\?\UNC\server\share\… (the gate's SHOULD-3)
        assert_eq!(explorer_path(r"\\?\UNC\server\share\Worlds\Ana"), r"\\server\share\Worlds\Ana");
        assert_eq!(explorer_path(r"C:\Worlds\Ana"), r"C:\Worlds\Ana");
    }

    /// §2b's split on Windows (the panel the larger of a third and 360·s), and off Windows no panel:
    /// Atlas the window's whole width, its top and the strip as on Windows.
    #[test]
    fn the_split_with_the_panel_and_without_it() {
        let r = layout_with(1280, 860, 1.0, true);
        assert_eq!((r.x, r.y, r.width, r.height, r.panel_width), (0, 70, 853, 762, 427));
        let r = layout_with(900, 700, 1.5, true);
        assert_eq!((r.width, r.height, r.panel_width), (360, 553, 540));
        let r = layout_with(1280, 860, 1.0, false);
        assert_eq!((r.x, r.y, r.width, r.height, r.panel_width), (0, 70, 1280, 762, 0));
        let r = layout_with(900, 700, 1.5, false);
        assert_eq!((r.y, r.width, r.height, r.panel_width), (105, 900, 553, 0));
        let here = layout(1280, 860, 1.0);
        assert_eq!(here.panel_width, if cfg!(windows) { 427 } else { 0 });
    }

    #[test]
    fn the_pages_word_on_leaving_and_what_the_gate_does_with_it() {
        // the page's words the gate knows; any other is a save that failed
        for w in ["saved", "landing", "moving", "moving-landing"] {
            assert_eq!(leave_outcome(w), w);
        }
        assert_eq!(leave_outcome("timeout"), "failed");
        assert_eq!(leave_outcome(""), "failed");
        // a close: saved closes, a landing and a move each ask in their own words, a failure asks LOST
        assert_eq!(verdict("close", "saved"), Verdict::Close);
        assert_eq!(verdict("close", "landing"), Verdict::Ask(words::LANDING_CLOSE, words::LANDING_CLOSE_YES, words::CANCEL));
        assert_eq!(verdict("close", "moving"), Verdict::Ask(words::MOVING_CLOSE, words::MOVING_CLOSE_YES, words::MOVING_WAIT));
        assert_eq!(verdict("close", "moving-landing"), Verdict::Ask(words::MOVING_LANDING_CLOSE, words::MOVING_CLOSE_YES, words::MOVING_WAIT));
        assert_eq!(verdict("close", "failed"), Verdict::Ask(words::LOST, words::LOST_YES, words::LOST_NO));
        // an update's restart closes only on saved: a landing and a move hold it, never ask
        assert_eq!(verdict("update", "saved"), Verdict::Close);
        for o in ["landing", "moving", "moving-landing", "failed"] {
            assert_eq!(verdict("update", o), Verdict::Hold);
        }
        // the move's words carry no em-dash, and say what closing now does
        for w in [words::MOVING_CLOSE, words::MOVING_LANDING_CLOSE, words::MOVING_CLOSE_YES, words::MOVING_WAIT] {
            assert!(!w.contains('\u{2014}'), "{w}");
        }
        assert!(words::MOVING_CLOSE.contains("undone"));
        assert!(words::MOVING_LANDING_CLOSE.contains("undone") && words::MOVING_LANDING_CLOSE.contains("other world"));
    }

    #[test]
    fn a_second_press_during_a_gate_is_answered_or_logged() {
        // an X during an update's gate: asked when it ends
        assert_eq!(second_press("update", "close", false).0, SecondPress::CloseAfter);
        // ... but not once that gate has its answer (a passed update installing off Windows)
        assert_eq!(second_press("update", "close", true).0, SecondPress::Ignored);
        // a Restart during a close's gate: Later, installed at the close
        assert_eq!(second_press("close", "update", false).0, SecondPress::InstallAtClose);
        // an X during a close's own gate: ignored, as before
        assert_eq!(second_press("close", "close", false).0, SecondPress::Ignored);
        for (r, p, a) in [("update", "close", false), ("update", "close", true), ("close", "update", false), ("close", "close", false)] {
            let line = second_press(r, p, a).1;
            assert!(!line.is_empty() && !line.contains('\u{2014}'), "{line}");
        }
    }

    #[test]
    fn a_close_that_waited_is_logged_as_what_happened() {
        assert!(waited_close_line(true).contains("is asked now"));
        assert!(waited_close_line(false).contains("answered by the gate that started meanwhile"));
        assert!(!waited_close_line(false).contains("asked now"));
    }

    #[test]
    fn the_hidden_start_keeps_the_work_unless_the_test_build_is_told_yes() {
        // the variable is not set in this process: every build answers no
        assert!(std::env::var("OW_DESKTOP_TEST_HIDDEN_YES").is_err());
        assert!(!hidden_says_yes());
    }
}
