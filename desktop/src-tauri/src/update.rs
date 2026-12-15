//! Updates (P7, §8, §9.7). One static address is asked for the newest build;
//! a build is installed only when its signature verifies with the public key
//! compiled in (the private key is never on the host, nor in this repository);
//! an install waits for the close gate. The request carries no install id and
//! names neither machine nor person. P19 (round B): a verified update is
//! offered, Restart to update or Later, and nothing installs without that
//! press or a close of the person's own; round A's silent retry is gone.
//!
//! Shipped: one address, the release line's feed, asked when the build carries
//! the release key (`build.mjs shipped --installer --release` compiles in
//! `release/update.pub`; every other build carries none and checks nothing).
//! On unless the data folder's `settings.json` says `"updates": false`.
//! Test build: `OW_DESKTOP_UPDATE_FEED` set asks that address for
//! `latest.json` within 30 s of the start, whatever the setting says; without
//! it nothing is checked.

use crate::shell::{boot, start_gate};
use serde::Deserialize;
use std::fs;
use std::io::Write;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The shipped build's feed address: the release line's, one file replaced at each release.
const SHIPPED_ENDPOINTS: &[&str] = &["https://static.onlyworlds.com/desktop/latest.json"];

static PENDING: Mutex<Option<(Update, Vec<u8>)>> = Mutex::new(None);

#[derive(Deserialize)]
struct Settings {
    /// On unless switched off: an absent or unreadable settings file leaves it on.
    #[serde(default = "on")]
    updates: bool,
}

fn on() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Settings { updates: on() }
    }
}

fn settings() -> Settings {
    fs::read_to_string(boot().data_dir.join("settings.json")).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

pub fn log(line: &str) {
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(boot().data_dir.join("update.log")) {
        let _ = writeln!(f, "{line}");
    }
}

fn feed() -> Option<Url> {
    // the bundle job (§2d over the window): the update road is back as the port built it, now that
    // the update carries the service too
    #[cfg(feature = "test-build")]
    {
        if let Some(f) = std::env::var("OW_DESKTOP_UPDATE_FEED").ok().filter(|s| !s.is_empty()) {
            let u = if f.ends_with(".json") { f } else { format!("{}/latest.json", f.trim_end_matches('/')) };
            return Url::parse(&u).ok();
        }
        return None;
    }
    #[allow(unreachable_code)]
    {
        if !settings().updates {
            return None;
        }
        SHIPPED_ENDPOINTS.first().and_then(|u| Url::parse(u).ok())
    }
}

/// What the person said to a verified update (P19).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Said {
    /// Shown, no answer yet (or a Restart whose gate did not pass: the offer stands).
    Waiting,
    /// Later: the running version stays; the update installs at the next close, after its gate, and the app stays closed.
    Later,
}

static SAID: Mutex<Option<Said>> = Mutex::new(None);

/// What a Restart on the offer leaves said, by whether its gate started: a gate already running (a
/// close under way) starts none, and the press then counts as Later, so the close installs the
/// update; a gate that started answers for itself (`gate_answered`), and nothing changes here.
fn said_after_restart(gate_started: bool) -> Option<Said> {
    if gate_started { None } else { Some(Said::Later) }
}

pub fn start(app: &AppHandle) {
    sweep_later(app.package_info().name.clone());
    let Some(pubkey) = option_env!("OW_DESKTOP_UPDATE_PUBKEY") else { return };
    let Some(url) = feed() else { return };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio_sleep(Duration::from_secs(2)).await;
        let built = app.updater_builder().pubkey(pubkey).endpoints(vec![url.clone()]).and_then(|b| b.timeout(Duration::from_secs(20)).build());
        let updater = match built {
            Ok(u) => u,
            Err(e) => return log(&format!("updater not built: {e}")),
        };
        log(&format!("checking {url}"));
        match updater.check().await {
            Ok(Some(update)) => {
                log(&format!("offered {} (running {})", update.version, update.current_version));
                match update.download(|_, _| {}, || {}).await {
                    Ok(bytes) => {
                        log(&format!("verified {}", update.version));
                        let version = update.version.clone();
                        *PENDING.lock().unwrap() = Some((update, bytes));
                        *SAID.lock().unwrap() = Some(Said::Waiting);
                        offer(&app, &version, None);
                    }
                    Err(e) => log(&format!("refused: {e}")),
                }
            }
            Ok(None) => log("no newer build"),
            Err(e) => log(&format!("refused: {e}")),
        }
    });
}

/// The test build's own press (round B §7.6): `restart` or `later`, 5 s after the offer shows.
fn test_press() -> Option<&'static str> {
    #[cfg(feature = "test-build")]
    {
        return match std::env::var("OW_DESKTOP_UPDATE_PRESS").ok().as_deref() {
            Some("restart") => Some("restart"),
            Some("later") => Some("later"),
            _ => None,
        };
    }
    #[allow(unreachable_code)]
    None
}

/// P19: the offer, a native dialog titled "OnlyWorlds": Restart to update, or Later. It waits for
/// a press (or the test build's own, 5 s after it shows). Nothing closes the app without it.
/// Why a Restart did not restart, said before the offer again: the gate's outcome, in its own words,
/// or `NOT_INSTALLED` for an install that returned an error after the gate passed.
fn not_restarted(outcome: &str) -> &'static str {
    match outcome {
        "moving" | "moving-landing" => crate::words::UPDATE_MOVING,
        NOT_INSTALLED => crate::words::UPDATE_NOT_INSTALLED,
        _ => crate::words::UPDATE_NOT_SAVED,
    }
}

/// The reason an offer is shown again after an install that returned an error (never a gate's word).
const NOT_INSTALLED: &str = "not-installed";

/// `held`: why the offer is shown again: the outcome of a gate that did not pass, or
/// `NOT_INSTALLED` after an install that returned an error; none for the first offer.
fn offer(app: &AppHandle, version: &str, held: Option<&str>) {
    let app = app.clone();
    let version = version.to_string();
    let why = held.map(not_restarted);
    std::thread::spawn(move || {
        let mut text = crate::words::update_offer(&version);
        if let Some(why) = why {
            text = format!("{why} {text}");
        }
        log(&format!("offer shown: {text}"));
        // the test build's own press answers only the first offer: an offer shown again (a gate
        // that held, an install that failed) waits for a person, so a failure that repeats cannot
        // loop through press, install and offer again
        let press = if why.is_none() { test_press() } else { None };
        let restart = if crate::shell::boot().hidden {
            // the hidden start shows no dialog (the owner's ruling): the offer is logged, the test press answers it
            let _ = crate::shell::hidden_dialog(crate::words::TITLE, &text, &[crate::words::UPDATE_RESTART, crate::words::UPDATE_LATER]);
            match press {
                Some(p) => {
                    std::thread::sleep(Duration::from_secs(5));
                    p == "restart"
                }
                None => return log("offer waiting: hidden start, no press"),
            }
        } else {
            crate::dialogs::choose(&app, &text, crate::words::UPDATE_RESTART, crate::words::UPDATE_LATER, press.map(|p| (p == "restart", 5000)))
        };
        if restart {
            log("pressed: restart");
            let started = start_gate(&app, "update");
            if let Some(said) = said_after_restart(started) {
                // a close is under way (its gate already runs): the Restart counts as Later, so
                // that close installs the update, or the next one if this close is held
                // said first, then logged: the log is a file append the gate's answer could pass
                *SAID.lock().unwrap() = Some(said);
                log("a close is under way: the restart counts as later");
            }
        } else {
            log("pressed: later");
            *SAID.lock().unwrap() = Some(Said::Later);
        }
    });
}

/// S4: a Restart that could not start its gate (a close's gate ran), or one whose gate ended held while
/// a close waited: it counts as Later, so the update installs at the close, after its gate.
pub fn later_at_close() {
    if PENDING.lock().unwrap().is_some() {
        *SAID.lock().unwrap() = Some(Said::Later);
        log("restart: counts as later, the update installs at the close");
    }
}

/// The close gate answered for a Restart: install only when every flush wrote; the app opens again.
/// A gate that does not pass keeps the offer and the running version, and nothing tries again by itself.
/// `outcome`: the page's word at the gate (saved, landing, moving, failed), said with the offer again.
/// An install that returns an error (a password dialog cancelled, an installer that could not
/// start) keeps the update pending, the same version and bytes, and shows the offer again with
/// its reason first, as a gate that did not pass does. On Windows a started install ends the app,
/// as before; only an install that returns an error comes back here.
pub fn gate_answered(app: &AppHandle, passed: bool, outcome: &str) {
    if passed {
        let pending = PENDING.lock().unwrap().take();
        if let Some((update, bytes)) = pending {
            log(&format!("installing {} (restart)", update.version));
            #[cfg(feature = "test-build")]
            carry_variables();
            use tauri::Manager;
            // the page's open writers let go: on Windows before the install, which ends the app
            // once its installer starts; off Windows only once the install has succeeded, just
            // before the restart (below), since an install that fails leaves the app running with
            // its window back. What a restart leaves, the journal's sweep at the next start removes
            #[cfg(windows)]
            app.state::<crate::fsops::Fs>().abandon_all();
            #[cfg(not(windows))]
            let hold = hide_for_install(app);
            // the bytes are lent, never given: an install that fails leaves them here, so the offer
            // can stand without downloading again
            let installed = update.install(&bytes);
            if let Err(e) = &installed {
                log(&format!("install failed: {e}"));
            }
            // off Windows the updater replaces the app and does not start it again (on Windows the
            // installer does): the app opens again here, as the new version. A failed install drops
            // the hold, which shows the window again and frees the gate.
            #[cfg(not(windows))]
            if installed.is_ok() {
                log("installed: restarting");
                app.state::<crate::fsops::Fs>().abandon_all();
                hold.reached();
                #[cfg(target_os = "linux")]
                close_on_exec_all();
                app.restart();
            }
            if installed.is_err() {
                // the window back and the gate free before the offer shows again
                #[cfg(not(windows))]
                drop(hold);
                let version = update.version.clone();
                *PENDING.lock().unwrap() = Some((update, bytes));
                log("waiting: the install did not finish; the offer stands");
                offer(app, &version, Some(NOT_INSTALLED));
            }
            return;
        }
        // off Windows the gate that passed was held running for the install (NIT-2): with nothing
        // to install, it is freed here
        #[cfg(not(windows))]
        {
            use std::sync::atomic::Ordering;
            use tauri::Manager;
            app.state::<crate::shell::Gate>().running.store(false, Ordering::SeqCst);
        }
        return;
    }
    log("waiting: the close gate did not pass; the offer stands");
    let version = PENDING.lock().unwrap().as_ref().map(|(u, _)| u.version.clone());
    if let Some(v) = version {
        offer(app, &v, Some(outcome));
    }
}

/// Off Windows `install()` writes the new app in place while this process runs, for some seconds,
/// and the window would stay live: what a person typed in them would never be saved (the gate has
/// already flushed, and the app ends after). So the window is hidden first, on the main thread, and
/// the install waits until it is; the page needs to do nothing for it, and both views go at once.
/// The gate is held running through the install, so a Quit in those seconds (the menu's, the
/// Dock's, a log-out's) starts no second gate whose exit would cut the install short. On Windows
/// the installer starts and the app ends at once, as before.
///
/// Returns the hold (NIT-1): dropped before `restart()` is reached (an install that failed, or one
/// that panicked and unwound), it shows the window again and frees the gate, so the app is never
/// left hidden with no quit. A Rust panic never unwinds in a build that ships: Linux's AppImage
/// keeps the release profile's `panic = "abort"`, and the macOS run file, built to unwind for wry's
/// catch of WebKit's exceptions, aborts on a panic by its hook (`menu_mac::abort_on_panic`). There
/// the process ends instead. The hold covers a failed install everywhere, and a panic only in the
/// Linux builds that unwind (debug and test builds).
#[cfg(not(windows))]
fn hide_for_install(app: &AppHandle) -> InstallHold<impl FnOnce()> {
    use std::sync::atomic::Ordering;
    use tauri::Manager;
    app.state::<crate::shell::Gate>().running.store(true, Ordering::SeqCst);
    let again = app.clone();
    let hold = InstallHold::new(move || show_after_failed_install(&again));
    let Some(w) = app.get_window(crate::shell::WINDOW) else { return hold };
    let (tx, rx) = std::sync::mpsc::channel();
    let hidden = app.run_on_main_thread(move || {
        let _ = tx.send(w.hide().is_ok());
    });
    let said = if hidden.is_ok() { wait_hidden(&rx, Duration::from_secs(3), crate::dialogs::page_dialog_open, &mut |line: &str| log(line)) } else { None };
    log(&format!("window hidden for the install: {}", said.map(|h| h.to_string()).unwrap_or_else(|| "no answer".into())));
    hold
}

/// NIT-5: the hide's answer, waited for. While a page's own dialog is up (its `confirm()`,
/// `alert()`, `prompt()` or leave question), the main thread is inside that dialog, and on Linux the
/// hide runs only once it ends. The install then waits for it, however long the person takes,
/// rather than go ahead under a live window: an answer given there would be lost when the app ends
/// (the gate has flushed and let go of every write already), and the app's end waits on that same
/// main thread anyway. With no page dialog up the wait stays bounded at `step`: a main thread that
/// does not answer in that time is logged, and the install goes ahead as before.
///
/// The dialog's count goes down on the main thread as the dialog ends (`PageDialog`'s drop), and
/// the hide is answered later, once that thread has returned from the dialog's call and reached the
/// queued hide. A step that ends in that gap finds no dialog and no answer; so once a dialog was
/// waited for, the hide gets one whole step more after it ends, as it would have had with no dialog.
#[cfg(not(windows))]
fn wait_hidden(rx: &std::sync::mpsc::Receiver<bool>, step: Duration, page_dialog_open: impl Fn() -> bool, log: &mut dyn FnMut(&str)) -> Option<bool> {
    use std::sync::mpsc::RecvTimeoutError;
    let mut said_waiting = false;
    let mut after_dialog = false;
    loop {
        match rx.recv_timeout(step) {
            Ok(h) => return Some(h),
            Err(RecvTimeoutError::Disconnected) => return None,
            Err(RecvTimeoutError::Timeout) if page_dialog_open() => {
                if !said_waiting {
                    log("the install waits: a page's dialog is up, and the window hides once it ends");
                    said_waiting = true;
                }
                after_dialog = false;
            }
            // the dialog has just ended: its hide, queued behind it, gets a whole step
            Err(RecvTimeoutError::Timeout) if said_waiting && !after_dialog => after_dialog = true,
            Err(RecvTimeoutError::Timeout) => return None,
        }
    }
}

/// NIT-1: what an install that never reached its end leaves behind, undone when it is dropped.
#[cfg(not(windows))]
struct InstallHold<F: FnOnce()> {
    undo: Option<F>,
}

#[cfg(not(windows))]
impl<F: FnOnce()> InstallHold<F> {
    fn new(undo: F) -> Self {
        InstallHold { undo: Some(undo) }
    }

    /// The install reached its end (the restart, or the app's own end after a close): nothing to undo.
    fn reached(mut self) {
        self.undo = None;
    }
}

#[cfg(not(windows))]
impl<F: FnOnce()> Drop for InstallHold<F> {
    fn drop(&mut self) {
        if let Some(undo) = self.undo.take() {
            undo();
        }
    }
}

/// An install that failed off Windows: the app stays as it was, its window shown again and its
/// gate free.
#[cfg(not(windows))]
fn show_after_failed_install(app: &AppHandle) {
    use std::sync::atomic::Ordering;
    use tauri::Manager;
    app.state::<crate::shell::Gate>().running.store(false, Ordering::SeqCst);
    if let Some(w) = app.get_window(crate::shell::WINDOW) {
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// A close of the person's own, after its gate: an update put off with Later installs now, with
/// no relaunch (the installer runs without its restart argument), and the app stays closed.
/// Returns only when there is nothing to install (or the install could not start). Off Windows the
/// window is hidden for the install first, as for a Restart.
pub fn install_on_close(_app: &AppHandle) {
    if *SAID.lock().unwrap() != Some(Said::Later) {
        return;
    }
    let pending = PENDING.lock().unwrap().take();
    if let Some((update, bytes)) = pending {
        log(&format!("installing {} at the close (later, no relaunch)", update.version));
        #[cfg(not(windows))]
        let hold = hide_for_install(_app);
        let update = update.restart_after_install(false);
        // deliberately not kept or offered again on failure: the app is closing (the person closed
        // it), and the next start's check offers the update again
        if let Err(e) = update.install(bytes) {
            log(&format!("install failed: {e}"));
        }
        // the app ends next, installed or not: the person closed it
        #[cfg(not(windows))]
        hold.reached();
    }
}

/// §9.7 (test build): N+1 starts by Tauri's own relaunch "with the variables it
/// was started with". The NSIS installer starts it again as the user, with a
/// fresh environment (measured: N+1 came up in the default data folder), so N
/// hands its OW_DESKTOP_* variables over in a file in the default data folder,
/// read once by the next test-build start that has none of its own.
#[cfg(feature = "test-build")]
pub fn handoff_file() -> Option<std::path::PathBuf> {
    dirs::data_local_dir().map(|d| d.join("com.onlyworlds.desktop").join("relaunch-variables.json"))
}

#[cfg(feature = "test-build")]
fn carry_variables() {
    let vars: std::collections::BTreeMap<String, String> = std::env::vars().filter(|(k, _)| k.starts_with("OW_DESKTOP_")).collect();
    if let Some(f) = handoff_file() {
        let _ = fs::create_dir_all(f.parent().unwrap());
        let _ = fs::write(&f, serde_json::to_vec(&vars).unwrap_or_default());
    }
}

#[cfg(feature = "test-build")]
pub fn take_carried_variables() {
    if std::env::vars().any(|(k, _)| k.starts_with("OW_DESKTOP_")) {
        return;
    }
    let Some(f) = handoff_file() else { return };
    let Ok(text) = fs::read_to_string(&f) else { return };
    let _ = fs::remove_file(&f);
    if let Ok(vars) = serde_json::from_str::<std::collections::BTreeMap<String, String>>(&text) {
        for (k, v) in vars {
            if k.starts_with("OW_DESKTOP_") {
                std::env::set_var(k, v);
            }
        }
    }
}

// ---- the updater's own download, left in %TEMP% by every install (the first update read, 2026-12-10) ----
//
// tauri-plugin-updater writes the installer to `%TEMP%\<app>-<version>-updater-<6 random>\
// <app>-<version>-installer.exe` and keeps the folder: the app exits for the installer before
// the file's cleanup could run. Nothing else names a folder so, but a person can put things
// anywhere, so a folder goes only when it holds nothing but its own installer (or nothing), and
// never through a link: the file by `remove_file`, the folder by `remove_dir`, which refuses a
// folder that is not empty. A file still held (an installer still closing) stays for the next
// start. 30 s after the start, so the installer that started this app has ended; and only what
// was made before this start, so an update this run is installing right now is never touched
// (the plugin's file is open with delete sharing while it is written; the code gate's SHOULD 1).

const SWEEP_AFTER: Duration = Duration::from_secs(30);
#[cfg(windows)]
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;

fn sweep_later(app_name: String) {
    // 2 s back: file times come from a coarser clock than SystemTime's, and FAT rounds to 2 s
    let started = std::time::SystemTime::now() - Duration::from_secs(2);
    #[allow(unused_mut)]
    let mut after = SWEEP_AFTER;
    // the update pair's check (suite/shipped/update.spec.ts) reads the sweep inside a short start
    #[cfg(feature = "test-build")]
    if let Some(ms) = std::env::var("OW_DESKTOP_SWEEP_AFTER_MS").ok().and_then(|s| s.parse::<u64>().ok()) {
        after = Duration::from_millis(ms);
    }
    std::thread::spawn(move || {
        std::thread::sleep(after);
        for line in sweep_in(&std::env::temp_dir(), &app_name, started) {
            log(&line);
        }
        if let Some(line) = std::env::current_exe().ok().and_then(|exe| sweep_old_program(&exe)) {
            log(&line);
        }
    });
}

// ---- the old program an update set aside (the update lock, 2026-12-13) ----
//
// The installer renames the program to `<name>.ow-old` right before it writes the new one, and
// removes it right after (src-tauri/nsis/hooks.nsh, OW_ProgramAside): a file mapped by another
// program, a scanner's, refuses the write but not the rename. One still held then (the old process
// not yet gone) stays, and goes here, at the next start: beside this program, by its own name, a
// plain file only, never through a link (a link or a folder of that name is left as it is).
fn sweep_old_program(exe: &std::path::Path) -> Option<String> {
    let name = format!("{}.ow-old", exe.file_name()?.to_string_lossy());
    let old = exe.with_file_name(&name);
    let meta = fs::symlink_metadata(&old).ok()?;
    if is_link(&meta) || !meta.is_file() {
        return Some(format!("left {name}: not a plain file"));
    }
    Some(match fs::remove_file(&old) {
        Ok(()) => format!("removed {name} (the program an update set aside)"),
        Err(e) => format!("left {name} for the next start: {e}"),
    })
}

/// A version as the plugin writes it (a `semver::Version`): `1.2.3`, then `-pre` and `+build`.
fn is_semver(v: &str) -> bool {
    let ident = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'));
    let (rest, build) = match v.split_once('+') {
        Some((r, b)) => (r, Some(b)),
        None => (v, None),
    };
    let (core, pre) = match rest.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (rest, None),
    };
    let parts: Vec<&str> = core.split('.').collect();
    parts.len() == 3 && parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit())) && pre.is_none_or(ident) && build.is_none_or(ident)
}

/// `<app>-<semver>-updater-<6 letters or digits>` → the version, else None.
fn updater_folder_version<'a>(name: &'a str, app_name: &str) -> Option<&'a str> {
    let rest = name.strip_prefix(app_name)?.strip_prefix('-')?;
    let (version, random) = rest.rsplit_once("-updater-")?;
    let random_ok = random.len() == 6 && random.chars().all(|c| c.is_ascii_alphanumeric());
    (is_semver(version) && random_ok).then_some(version)
}

/// Made and last changed before `start` (an unreadable time counts as not before).
fn made_before(meta: &fs::Metadata, start: std::time::SystemTime) -> bool {
    matches!((meta.created(), meta.modified()), (Ok(c), Ok(m)) if c < start && m < start)
}

fn is_link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

/// Removes the updater's leftover folders directly under `root`; returns one log line per folder
/// it touched or left.
fn sweep_in(root: &std::path::Path, app_name: &str, start: std::time::SystemTime) -> Vec<String> {
    let mut said = vec![];
    let Ok(entries) = fs::read_dir(root) else { return said };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(version) = updater_folder_version(&name, app_name) else { continue };
        let dir = entry.path();
        match fs::symlink_metadata(&dir) {
            Ok(m) if m.is_dir() && !is_link(&m) => {
                if !made_before(&m, start) {
                    said.push(format!("left {name}: made since this start"));
                    continue;
                }
            }
            _ => continue,
        }
        let ours = [format!("{app_name}-{version}-installer.exe"), format!("{app_name}-{version}-installer.msi")];
        let Ok(inside) = fs::read_dir(&dir) else { continue };
        let mut files = vec![];
        let (mut foreign, mut fresh) = (false, false);
        for e in inside.flatten() {
            let n = e.file_name().to_string_lossy().into_owned();
            match fs::symlink_metadata(e.path()) {
                Ok(m) if m.is_file() && !is_link(&m) && ours.contains(&n) => {
                    if made_before(&m, start) {
                        files.push(e.path());
                    } else {
                        fresh = true;
                    }
                }
                _ => foreign = true,
            }
        }
        if foreign {
            said.push(format!("left {name}: it holds more than the updater's installer"));
            continue;
        }
        if fresh {
            said.push(format!("left {name}: made since this start"));
            continue;
        }
        if let Some(e) = files.iter().find_map(|f| fs::remove_file(f).err()) {
            said.push(format!("left {name} for the next start: {e}"));
            continue;
        }
        match fs::remove_dir(&dir) {
            Ok(()) => said.push(format!("removed {name} (the updater's download)")),
            Err(e) => said.push(format!("left {name} for the next start: {e}")),
        }
    }
    said
}

/// Linux: every file this process holds (past stdin, stdout and stderr) closes in the program the
/// relaunch starts. The AppImage's runtime keeps the old version's mount until the last copy of the
/// pipe it hands its program is closed, and the relaunch handed that copy on: measured on the runner,
/// the new program and its own runtime both held the old runtime's pipe (`pipe:[49352]` at fd 3),
/// so the old mount, and the old AppImage it holds open, lived as long as the new version ran.
/// Called right before the relaunch, when nothing else of this process starts a program.
#[cfg(target_os = "linux")]
fn close_on_exec_all() {
    let Ok(dir) = fs::read_dir("/proc/self/fd") else { return };
    let fds: Vec<i32> = dir.filter_map(|e| e.ok()?.file_name().to_str()?.parse().ok()).filter(|&fd| fd > 2).collect();
    for fd in fds {
        // SAFETY: F_GETFD and F_SETFD on a descriptor number change only its close-on-exec flag; a
        // number already closed (read_dir's own) answers -1 and is left alone
        unsafe {
            let flags = libc::fcntl(fd, libc::F_GETFD);
            if flags >= 0 && flags & libc::FD_CLOEXEC == 0 {
                libc::fcntl(fd, libc::F_SETFD, flags | libc::FD_CLOEXEC);
            }
        }
    }
}

#[cfg(all(test, target_os = "linux"))]
mod relaunch_tests {
    /// A pipe made without close-on-exec (as the AppImage runtime's reaches its program) is marked
    /// close-on-exec; stdin, stdout and stderr are left as they are.
    #[test]
    fn every_file_past_the_three_closes_in_the_relaunched_program() {
        let mut p = [0i32; 2];
        // SAFETY: a fresh pipe into a two-int array, closed at the end
        unsafe {
            assert_eq!(libc::pipe(p.as_mut_ptr()), 0);
            assert_eq!(libc::fcntl(p[0], libc::F_GETFD) & libc::FD_CLOEXEC, 0);
            let before = libc::fcntl(2, libc::F_GETFD);
            super::close_on_exec_all();
            assert_ne!(libc::fcntl(p[0], libc::F_GETFD) & libc::FD_CLOEXEC, 0);
            assert_ne!(libc::fcntl(p[1], libc::F_GETFD) & libc::FD_CLOEXEC, 0);
            assert_eq!(libc::fcntl(2, libc::F_GETFD), before, "stderr untouched");
            libc::close(p[0]);
            libc::close(p[1]);
        }
    }
}

#[cfg(test)]
mod sweep_tests {
    use super::*;

    #[test]
    fn a_restart_held_by_a_move_says_so() {
        assert_eq!(not_restarted("moving"), crate::words::UPDATE_MOVING);
        assert_eq!(not_restarted("moving-landing"), crate::words::UPDATE_MOVING);
        for o in ["landing", "failed"] {
            assert_eq!(not_restarted(o), crate::words::UPDATE_NOT_SAVED);
        }
        assert!(!crate::words::UPDATE_MOVING.contains('\u{2014}'));
    }

    /// A Restart that meets a close under way (its gate already running) counts as Later; one whose
    /// gate started leaves what is said to that gate.
    #[test]
    fn a_restart_during_a_close_counts_as_later() {
        assert_eq!(said_after_restart(false), Some(Said::Later));
        assert_eq!(said_after_restart(true), None);
    }

    /// An install that returned an error: the offer again with its own reason first, never a
    /// gate's, and no word of the error's own.
    #[test]
    fn an_install_that_failed_says_so() {
        assert_eq!(not_restarted(NOT_INSTALLED), crate::words::UPDATE_NOT_INSTALLED);
        assert_eq!(crate::words::UPDATE_NOT_INSTALLED, "The update did not install, so the app did not restart.");
        for o in ["saved", "landing", "moving", "failed"] {
            assert_ne!(o, NOT_INSTALLED, "no gate's outcome reads as an install that failed");
        }
        assert!(!crate::words::UPDATE_NOT_INSTALLED.contains('\u{2014}'));
    }

    /// A start a moment after the test made its folders.
    fn now() -> std::time::SystemTime {
        std::time::SystemTime::now() + Duration::from_secs(1)
    }

    fn root(tag: &str) -> std::path::PathBuf {
        let r = std::env::temp_dir().join(format!("ow-sweep-test-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&r);
        fs::create_dir_all(&r).unwrap();
        r
    }

    #[test]
    fn names() {
        assert_eq!(updater_folder_version("OnlyWorlds-1.125.71-updater-decn6q", "OnlyWorlds"), Some("1.125.71"));
        assert_eq!(updater_folder_version("OnlyWorlds-1.2.0-beta.1-updater-AB12cd", "OnlyWorlds"), Some("1.2.0-beta.1"));
        for n in [
            "OnlyWorlds-1.125.71-updater-decn6",
            "OnlyWorlds-1.125.71-updater-decn6q7",
            "OnlyWorlds-1.125.71-updater-dec.6q",
            "OnlyWorlds--updater-decn6q",
            "OnlyWorlds-my notes-updater-decn6q",
            "OnlyWorldsX-1.0.0-updater-decn6q",
            "Other-1.0.0-updater-decn6q",
            "OnlyWorlds-1.0.0-installer.exe",
            // the code gate's SHOULD 2: names the old match took
            "OnlyWorlds-Foo-2.0.0-updater-abc123",
            "OnlyWorlds-test-1.125.52-updater-abcdef",
            "OnlyWorlds-my-backup-updater-backup",
            "OnlyWorlds-notes-updater-drafts",
            "OnlyWorlds-1.125-updater-abc123",
            "OnlyWorlds-1.125.71.2-updater-abc123",
            "OnlyWorlds-1.125.71--updater-abc123",
            "OnlyWorlds-1..71-updater-abc123",
        ] {
            assert_eq!(updater_folder_version(n, "OnlyWorlds"), None, "{n}");
        }
    }

    #[test]
    fn removes_only_the_updaters_own() {
        let r = root("own");
        let a = r.join("OnlyWorlds-1.125.71-updater-decn6q");
        fs::create_dir(&a).unwrap();
        fs::write(a.join("OnlyWorlds-1.125.71-installer.exe"), b"x").unwrap();
        let empty = r.join("OnlyWorlds-1.125.70-updater-zzzzzz");
        fs::create_dir(&empty).unwrap();
        // a person's file beside the installer: the folder stays whole
        let mixed = r.join("OnlyWorlds-1.125.72-updater-abc123");
        fs::create_dir(&mixed).unwrap();
        fs::write(mixed.join("OnlyWorlds-1.125.72-installer.exe"), b"x").unwrap();
        fs::write(mixed.join("notes.txt"), b"mine").unwrap();
        // another version's installer name inside: not this folder's own
        let other = r.join("OnlyWorlds-1.125.73-updater-abc124");
        fs::create_dir(&other).unwrap();
        fs::write(other.join("OnlyWorlds-1.125.70-installer.exe"), b"x").unwrap();
        // a sub-folder: stays
        let nested = r.join("OnlyWorlds-1.125.74-updater-abc125");
        fs::create_dir_all(nested.join("OnlyWorlds-1.125.74-installer.exe")).unwrap();
        // a name that does not fit: never read
        let near = r.join("OnlyWorlds-1.125.71-updater-decn6qq");
        fs::create_dir(&near).unwrap();
        fs::write(near.join("OnlyWorlds-1.125.71-installer.exe"), b"x").unwrap();

        let said = sweep_in(&r, "OnlyWorlds", now());
        assert!(!a.exists() && !empty.exists(), "{said:?}");
        assert!(mixed.join("notes.txt").exists() && mixed.join("OnlyWorlds-1.125.72-installer.exe").exists());
        assert!(other.join("OnlyWorlds-1.125.70-installer.exe").exists());
        assert!(nested.join("OnlyWorlds-1.125.74-installer.exe").is_dir());
        assert!(near.join("OnlyWorlds-1.125.71-installer.exe").exists());
        assert_eq!(said.iter().filter(|l| l.starts_with("removed")).count(), 2, "{said:?}");
        fs::remove_dir_all(&r).unwrap();
    }

    #[test]
    fn what_this_run_is_installing_stays() {
        // the code gate's SHOULD 1: an update this run downloads and installs is made after its start
        let r = root("since");
        let started = std::time::SystemTime::now() - Duration::from_secs(60);
        let a = r.join("OnlyWorlds-1.125.71-updater-decn6q");
        fs::create_dir(&a).unwrap();
        fs::write(a.join("OnlyWorlds-1.125.71-installer.exe"), b"x").unwrap();
        let said = sweep_in(&r, "OnlyWorlds", started);
        assert!(a.join("OnlyWorlds-1.125.71-installer.exe").exists(), "{said:?}");
        assert_eq!(said, vec!["left OnlyWorlds-1.125.71-updater-decn6q: made since this start".to_string()]);
        fs::remove_dir_all(&r).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_held_installer_stays_for_the_next_start() {
        let r = root("held");
        let a = r.join("OnlyWorlds-1.125.71-updater-decn6q");
        fs::create_dir(&a).unwrap();
        let exe = a.join("OnlyWorlds-1.125.71-installer.exe");
        fs::write(&exe, b"x").unwrap();
        {
            // held open without delete sharing, as a running installer is
            use std::os::windows::fs::OpenOptionsExt;
            let _held = fs::OpenOptions::new().read(true).share_mode(0x1).open(&exe).unwrap();
            let said = sweep_in(&r, "OnlyWorlds", now());
            assert!(exe.exists(), "{said:?}");
            assert!(said[0].starts_with("left"), "{said:?}");
        }
        sweep_in(&r, "OnlyWorlds", now());
        assert!(!a.exists());
        fs::remove_dir_all(&r).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn never_through_a_junction() {
        let r = root("link");
        let target = r.join("target");
        fs::create_dir(&target).unwrap();
        fs::write(target.join("OnlyWorlds-1.125.71-installer.exe"), b"keep").unwrap();
        let link = r.join("OnlyWorlds-1.125.71-updater-decn6q");
        let made = std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(&link).arg(&target).output().unwrap();
        assert!(made.status.success(), "{made:?}");
        let said = sweep_in(&r, "OnlyWorlds", now());
        assert!(target.join("OnlyWorlds-1.125.71-installer.exe").exists(), "{said:?}");
        assert!(said.is_empty(), "{said:?}");
        // the junction itself, removed as a link (rmdir on a junction never enters it)
        fs::remove_dir(&link).unwrap();
        fs::remove_dir_all(&r).unwrap();
    }

    #[test]
    fn the_set_aside_program_goes_at_the_next_start() {
        let r = root("old");
        let exe = r.join("OnlyWorlds.exe");
        fs::write(&exe, b"new").unwrap();
        assert_eq!(sweep_old_program(&exe), None, "nothing set aside: nothing said");
        fs::write(r.join("OnlyWorlds.exe.ow-old"), b"old").unwrap();
        let said = sweep_old_program(&exe).unwrap();
        assert_eq!(said, "removed OnlyWorlds.exe.ow-old (the program an update set aside)");
        assert!(!r.join("OnlyWorlds.exe.ow-old").exists() && exe.exists());
        // another name is never touched
        fs::write(r.join("Other.exe.ow-old"), b"x").unwrap();
        assert_eq!(sweep_old_program(&exe), None);
        assert!(r.join("Other.exe.ow-old").exists());
        // a folder of that name stays
        fs::create_dir(r.join("OnlyWorlds.exe.ow-old")).unwrap();
        fs::write(r.join("OnlyWorlds.exe.ow-old").join("keep.txt"), b"keep").unwrap();
        assert_eq!(sweep_old_program(&exe).unwrap(), "left OnlyWorlds.exe.ow-old: not a plain file");
        assert!(r.join("OnlyWorlds.exe.ow-old").join("keep.txt").exists());
        fs::remove_dir_all(&r).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn the_set_aside_program_never_through_a_link() {
        let r = root("oldlink");
        let exe = r.join("OnlyWorlds.exe");
        let target = r.join("target");
        fs::create_dir(&target).unwrap();
        fs::write(target.join("keep.txt"), b"keep").unwrap();
        let link = r.join("OnlyWorlds.exe.ow-old");
        let made = std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(&link).arg(&target).output().unwrap();
        assert!(made.status.success(), "{made:?}");
        assert_eq!(sweep_old_program(&exe).unwrap(), "left OnlyWorlds.exe.ow-old: not a plain file");
        assert!(target.join("keep.txt").exists() && link.exists());
        fs::remove_dir(&link).unwrap();
        fs::remove_dir_all(&r).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn a_held_set_aside_program_stays_for_the_next_start() {
        let r = root("oldheld");
        let exe = r.join("OnlyWorlds.exe");
        let old = r.join("OnlyWorlds.exe.ow-old");
        fs::write(&old, b"old").unwrap();
        {
            // held open without delete sharing
            use std::os::windows::fs::OpenOptionsExt;
            let _held = fs::OpenOptions::new().read(true).share_mode(0x1).open(&old).unwrap();
            let said = sweep_old_program(&exe).unwrap();
            assert!(said.starts_with("left OnlyWorlds.exe.ow-old for the next start"), "{said}");
            assert!(old.exists());
        }
        assert!(sweep_old_program(&exe).unwrap().starts_with("removed"));
        fs::remove_dir_all(&r).unwrap();
    }
}

/// The install off Windows: its hold (NIT-1) and its wait for the hide (NIT-5).
#[cfg(all(test, not(windows)))]
mod install_tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Arc;

    /// An install that unwinds (a panic in the updater) drops its hold, which undoes the hide: the
    /// window shown again and the gate freed. One that failed drops it the same way.
    #[test]
    fn a_panicking_install_undoes_its_hold() {
        let undone = Arc::new(AtomicUsize::new(0));
        let u = undone.clone();
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
            let _hold = InstallHold::new(move || {
                u.fetch_add(1, Ordering::SeqCst);
            });
            panic!("the updater panicked");
        }));
        assert!(r.is_err());
        assert_eq!(undone.load(Ordering::SeqCst), 1);
        let u = undone.clone();
        drop(InstallHold::new(move || {
            u.fetch_add(1, Ordering::SeqCst);
        }));
        assert_eq!(undone.load(Ordering::SeqCst), 2);
    }

    /// An install that reached its end (the restart, or the app's end after a close) undoes nothing.
    #[test]
    fn an_install_that_reached_its_end_keeps_its_hold() {
        let undone = Arc::new(AtomicBool::new(false));
        let u = undone.clone();
        let hold = InstallHold::new(move || u.store(true, Ordering::SeqCst));
        hold.reached();
        assert!(!undone.load(Ordering::SeqCst));
    }

    /// NIT-5: with no page dialog up, a hide that does not answer in one step lets the install go
    /// ahead (None); while a page's dialog is up the install waits, past the step, for the hide
    /// that comes once the dialog ends; a hide answered at once is taken at once. In the order the
    /// app has (the dialog's count down first, the hide's answer after), a hide answered within a
    /// step of the dialog's end is taken, wherever that end falls against the waiter's steps.
    #[test]
    fn the_install_waits_for_a_page_dialog_and_only_for_one() {
        let step = Duration::from_millis(50);
        let mut lines = Vec::new();

        let (_tx, rx) = std::sync::mpsc::channel::<bool>();
        assert_eq!(wait_hidden(&rx, step, || false, &mut |l: &str| lines.push(l.to_string())), None);
        assert!(lines.is_empty());

        let (tx, rx) = std::sync::mpsc::channel::<bool>();
        tx.send(true).unwrap();
        assert_eq!(wait_hidden(&rx, step, || false, &mut |l: &str| lines.push(l.to_string())), Some(true));

        // the dialog ends at 400 ms and its hide answers some time after, under a step: at each
        // offset against the waiter's steps (the gap a loaded machine can stretch). A step of 250 ms
        // here (the app's is 3 s) leaves a runner's late sleeps room under it
        let step = Duration::from_millis(250);
        for gap in [0u64, 30, 90, 150] {
            let open = Arc::new(AtomicBool::new(true));
            let (tx, rx) = std::sync::mpsc::channel::<bool>();
            let o = open.clone();
            let started = std::time::Instant::now();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(400));
                o.store(false, Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(gap));
                let _ = tx.send(true);
            });
            let o = open.clone();
            let mut said = Vec::new();
            assert_eq!(wait_hidden(&rx, step, move || o.load(Ordering::SeqCst), &mut |l: &str| said.push(l.to_string())), Some(true), "gap {gap} ms");
            assert!(started.elapsed() >= Duration::from_millis(400));
            assert_eq!(said.len(), 1, "said once: {said:?}");
        }

        // a dialog waited for (still open when a step ended: the wait says so), then ended, and a
        // hide that never answers: the install goes ahead, a step after the dialog ends, never
        // waiting on for good. The dialog ends only once the wait has said it waits for it, so the
        // path runs however late a loaded runner starts either thread; the wait runs on a thread of
        // its own so a wait that never ends fails here, in 5 s
        let open = Arc::new(AtomicBool::new(true));
        let (waits_tx, waits_rx) = std::sync::mpsc::channel::<()>();
        let o = open.clone();
        std::thread::spawn(move || {
            let _ = waits_rx.recv_timeout(Duration::from_secs(5));
            o.store(false, Ordering::SeqCst);
        });
        let (done_tx, done_rx) = std::sync::mpsc::channel();
        let o = open.clone();
        std::thread::spawn(move || {
            let (_tx, rx) = std::sync::mpsc::channel::<bool>();
            let mut said = 0;
            let got = wait_hidden(&rx, step, move || o.load(Ordering::SeqCst), &mut |_: &str| {
                said += 1;
                let _ = waits_tx.send(());
            });
            let _ = done_tx.send((got, said));
        });
        let (got, said) = done_rx.recv_timeout(Duration::from_secs(5)).expect("the wait after the dialog ended came to an end");
        assert_eq!(got, None);
        assert_eq!(said, 1, "the dialog was waited for (said once) before it ended");

        // the main thread gone (its sender dropped): no answer, at once
        let (tx, rx) = std::sync::mpsc::channel::<bool>();
        drop(tx);
        assert_eq!(wait_hidden(&rx, step, || true, &mut |_: &str| {}), None);
    }
}

async fn tokio_sleep(d: Duration) {
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
        std::thread::sleep(d);
        let _ = tx.send(());
    });
    let _ = tauri::async_runtime::spawn_blocking(move || rx.recv()).await;
}
