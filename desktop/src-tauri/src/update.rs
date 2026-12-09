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

pub fn start(app: &AppHandle) {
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
                        offer(&app, &version, false);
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
fn offer(app: &AppHandle, version: &str, after_failed_gate: bool) {
    let app = app.clone();
    let version = version.to_string();
    std::thread::spawn(move || {
        let mut text = crate::words::update_offer(&version);
        if after_failed_gate {
            text = format!("{} {}", crate::words::UPDATE_NOT_SAVED, text);
        }
        log(&format!("offer shown: {text}"));
        let press = test_press();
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
            start_gate(&app, "update");
        } else {
            log("pressed: later");
            *SAID.lock().unwrap() = Some(Said::Later);
        }
    });
}

/// The close gate answered for a Restart: install only when every flush wrote; the app opens again.
/// A gate that does not pass keeps the offer and the running version, and nothing tries again by itself.
pub fn gate_answered(app: &AppHandle, passed: bool) {
    if passed {
        let pending = PENDING.lock().unwrap().take();
        if let Some((update, bytes)) = pending {
            log(&format!("installing {} (restart)", update.version));
            #[cfg(feature = "test-build")]
            carry_variables();
            use tauri::Manager;
            app.state::<crate::fsops::Fs>().abandon_all();
            if let Err(e) = update.install(bytes) {
                log(&format!("install failed: {e}"));
            }
        }
        return;
    }
    log("waiting: the close gate did not pass; the offer stands");
    let version = PENDING.lock().unwrap().as_ref().map(|(u, _)| u.version.clone());
    if let Some(v) = version {
        offer(app, &v, true);
    }
}

/// A close of the person's own, after its gate: an update put off with Later installs now, with
/// no relaunch (the installer runs without its restart argument), and the app stays closed.
/// Returns only when there is nothing to install (or the install could not start).
pub fn install_on_close() {
    if *SAID.lock().unwrap() != Some(Said::Later) {
        return;
    }
    let pending = PENDING.lock().unwrap().take();
    if let Some((update, bytes)) = pending {
        log(&format!("installing {} at the close (later, no relaunch)", update.version));
        let update = update.restart_after_install(false);
        if let Err(e) = update.install(bytes) {
            log(&format!("install failed: {e}"));
        }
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

async fn tokio_sleep(d: Duration) {
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
        std::thread::sleep(d);
        let _ = tx.send(());
    });
    let _ = tauri::async_runtime::spawn_blocking(move || rx.recv()).await;
}
