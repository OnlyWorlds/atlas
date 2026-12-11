//! Off Windows (P14): a question carries the app's name. The page's `confirm()`, `alert()` and
//! `prompt()` in the `atlas` view are answered by the shell's own dialogs, never the web view's, and
//! no dialog shows the page's address. The page's call stays blocked while the dialog is up and gets
//! the person's answer, as the web's would: `confirm` true only on OK, `prompt` the typed text or
//! `null`.
//! - **macOS**: wry 0.57.4's `WKUIDelegate` class has none of WebKit's three JavaScript panel
//!   methods, so without them `confirm()` answers false and `prompt()` null with no panel at all.
//!   They are added to wry's own registered class at run time (`panels_mac.rs`), and each is answered
//!   with an `NSAlert`, run modally on the main thread; so is WebKit's private `beforeunload` panel,
//!   asked in the app's words as on Windows.
//! - **Linux**: WebKitGTK's own dialog is titled by the page's address. Its `script-dialog` signal is
//!   connected (`panels_gtk.rs`) and answered with a GTK dialog titled "OnlyWorlds", parented to the
//!   window; WebKitGTK shows none of its own.
//!
//! In the test build's hidden start no dialog is shown: it is logged and answered no (the owner's
//! ruling), as on Windows.

use tauri::{Webview, Window};

use crate::words::TITLE;

/// What the page asked: its three script dialogs, and a reload while a world lands (its
/// `beforeunload`; on macOS through WebKit's private delegate method, `panels_mac.rs`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Alert,
    Confirm,
    Prompt,
    Leave,
}

/// The person's answer: `ok` on OK (an alert's only press), and a prompt's typed text on OK.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Answer {
    pub ok: bool,
    pub text: Option<String>,
}

impl Answer {
    /// The answer that keeps the work: Cancel.
    pub fn no() -> Answer {
        Answer { ok: false, text: None }
    }
}

impl Kind {
    #[cfg_attr(not(feature = "test-build"), allow(dead_code))]
    fn name(self) -> &'static str {
        match self {
            Kind::Alert => "alert",
            Kind::Confirm => "confirm",
            Kind::Prompt => "prompt",
            Kind::Leave => "leave",
        }
    }
}

/// How many of the page's own dialogs are up (NIT-5: an update's install waits for them to end,
/// `update.rs`).
static PAGE_DIALOGS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// Whether a page's own dialog is up now.
pub fn page_dialog_open() -> bool {
    PAGE_DIALOGS.load(std::sync::atomic::Ordering::SeqCst) > 0
}

/// Held while a page's dialog is up; its drop counts it down, a panel that unwinds included.
pub(crate) struct PageDialog;

impl PageDialog {
    pub(crate) fn up() -> PageDialog {
        PAGE_DIALOGS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        PageDialog
    }
}

impl Drop for PageDialog {
    fn drop(&mut self) {
        PAGE_DIALOGS.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
    }
}

/// The hidden start shows no dialog (the owner's ruling): logged to `dialogs.log` and answered no.
fn hidden(kind: Kind, message: &str) -> bool {
    let buttons: &[&str] = match kind {
        Kind::Alert => &["OK"],
        Kind::Leave => &[crate::words::LANDING_RELOAD_YES, crate::words::CANCEL],
        _ => &["OK", "Cancel"],
    };
    crate::shell::hidden_dialog(TITLE, message, buttons)
}

/// The test build's own press of a script dialog's OK, so many ms after it shows
/// (`OW_DESKTOP_TEST_DIALOG_PRESS`): a runner proves a page's call comes back with the dialog's
/// answer. None in the shipped build.
fn test_press_ms() -> Option<u64> {
    #[cfg(feature = "test-build")]
    {
        return std::env::var("OW_DESKTOP_TEST_DIALOG_PRESS").ok().and_then(|v| v.trim().parse().ok());
    }
    #[allow(unreachable_code)]
    None
}

/// The test build writes each dialog it showed, with the title it gave it and the answer it got, to
/// `script-dialogs.log` in the data folder.
fn log_shown(_kind: Kind, _title: &str, _message: &str, _answer: &Answer) {
    #[cfg(feature = "test-build")]
    {
        use std::io::Write;
        let line = serde_json::json!({ "kind": _kind.name(), "title": _title, "message": _message, "ok": _answer.ok, "text": _answer.text });
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(crate::shell::boot().data_dir.join("script-dialogs.log")) {
            let _ = writeln!(f, "{line}");
        }
    }
}

/// The test build writes what `install` put in place to `script-dialogs.log`.
fn log_installed(_what: serde_json::Value) {
    #[cfg(feature = "test-build")]
    {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(crate::shell::boot().data_dir.join("script-dialogs.log")) {
            let _ = writeln!(f, "{}", serde_json::json!({ "installed": _what }));
        }
    }
}

#[cfg(target_os = "macos")]
#[path = "panels_mac.rs"]
mod panels;
#[cfg(target_os = "linux")]
#[path = "panels_gtk.rs"]
mod panels;

/// The `atlas` view's script dialogs answered by the shell's own, parented to the window that holds it.
pub fn install(window: &Window, atlas: &Webview) {
    panels::install(window, atlas);
    #[cfg(all(feature = "test-build", target_os = "macos"))]
    test_click(window);
}

/// The test build (`OW_DESKTOP_TEST_LEAVE_CLICK=1`): once the page has said it is ready for it (its
/// address ends in `&ready=click`), one click of the mouse in the middle of the window, as a
/// person's: WebKit asks before a page unloads only after the person has used the page, so the
/// runner's page can then reload itself with a `beforeunload` that asks (`port-run/probe.js`).
/// macOS: a mouse-down and -up handed to the window (`sendEvent:`). On Linux the runner clicks
/// through the X server itself (`xdotool`, `port-run/run.sh`): GDK's own test click is sent to the
/// top window, which never hands it to the web view.
#[cfg(all(feature = "test-build", target_os = "macos"))]
fn test_click(window: &Window) {
    use tauri::Manager;
    if std::env::var("OW_DESKTOP_TEST_LEAVE_CLICK").ok().as_deref() != Some("1") {
        return;
    }
    let app = window.app_handle().clone();
    std::thread::spawn(move || {
        let address = crate::shell::boot().data_dir.join("address");
        for _ in 0..600 {
            if std::fs::read_to_string(&address).map(|a| a.contains("&ready=click")).unwrap_or(false) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
        let app2 = app.clone();
        let _ = app.run_on_main_thread(move || {
            let clicked = app2.get_window(crate::shell::WINDOW).map(|w| click_middle(&w)).unwrap_or(false);
            log_installed(serde_json::json!({ "test_click": clicked }));
        });
    });
}

#[cfg(all(feature = "test-build", target_os = "macos"))]
fn click_middle(window: &Window) -> bool {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSEvent, NSEventModifierFlags, NSEventType, NSWindow};
    use objc2_foundation::NSPoint;
    let Some(mtm) = MainThreadMarker::new() else { return false };
    let Ok(ns) = window.ns_window() else { return false };
    // SAFETY: tauri's own NSWindow for this window, alive while the window is
    let Some(w) = (unsafe { (ns as *const NSWindow).as_ref() }) else { return false };
    let nsapp = NSApplication::sharedApplication(mtm);
    #[allow(deprecated)]
    let _: () = nsapp.activateIgnoringOtherApps(true);
    w.makeKeyAndOrderFront(None);
    let Some(view) = w.contentView() else { return false };
    let f = view.frame();
    let at = NSPoint::new(f.size.width / 2.0, f.size.height / 2.0);
    let mut sent = 0;
    for t in [NSEventType::LeftMouseDown, NSEventType::LeftMouseUp] {
        let e = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(t, at, NSEventModifierFlags::empty(), 0.0, w.windowNumber(), None, 0, 1, 1.0);
        if let Some(e) = e {
            w.sendEvent(&e);
            sent += 1;
        }
    }
    sent == 2
}

/// P19's offer off Windows, with the two named buttons. True only on yes.
/// - **macOS**: `rfd`'s message dialog, an `NSAlert`: "OnlyWorlds" (its title) shows as the alert's
///   bold heading and the offer as the text under it; the alert shows no title bar. Parented to the
///   main window.
/// - **Linux**: a GTK dialog of the shell's own (`panels_gtk::choose`), built and run on the main
///   thread, titled "OnlyWorlds" and parented to the main window (rfd's GTK dialog takes no parent);
///   its default is the no, as Windows's task dialog's.
///
/// `press`, the test build's own answer after so many ms (Windows presses its task dialog's button
/// from a timer): the test build shows none here, writes the question and the press to
/// `dialogs.log`, and answers after the same wait. `press` is None in the shipped build.
pub fn choose(app: &tauri::AppHandle, text: &str, yes: &str, no: &str, press: Option<(bool, u32)>) -> bool {
    if crate::shell::hidden_dialog(TITLE, text, &[yes, no]) {
        return false;
    }
    if let Some((answer, ms)) = press {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(crate::shell::boot().data_dir.join("dialogs.log")) {
            let _ = writeln!(f, "{}", serde_json::json!({ "title": TITLE, "text": text, "buttons": [yes, no], "pressed": if answer { yes } else { no } }));
        }
        std::thread::sleep(std::time::Duration::from_millis(ms as u64));
        return answer;
    }
    choose_shown(app, text, yes, no)
}

#[cfg(target_os = "macos")]
fn choose_shown(app: &tauri::AppHandle, text: &str, yes: &str, no: &str) -> bool {
    use tauri::Manager;
    let mut d = rfd::MessageDialog::new().set_title(TITLE).set_description(text).set_level(rfd::MessageLevel::Info).set_buttons(rfd::MessageButtons::OkCancelCustom(yes.into(), no.into()));
    if let Some(w) = app.get_window(crate::shell::WINDOW) {
        d = d.set_parent(&w);
    }
    match d.show() {
        rfd::MessageDialogResult::Custom(s) => s == yes,
        rfd::MessageDialogResult::Ok | rfd::MessageDialogResult::Yes => true,
        _ => false,
    }
}

/// Linux: on the main thread, parented to the main window. Asked from another thread (the offer's),
/// the dialog runs on the main thread and this waits for its answer.
#[cfg(target_os = "linux")]
fn choose_shown(app: &tauri::AppHandle, text: &str, yes: &str, no: &str) -> bool {
    use tauri::Manager;
    let show = {
        let app = app.clone();
        let (text, yes, no) = (text.to_string(), yes.to_string(), no.to_string());
        move || {
            use gtk::prelude::*;
            let parent = app.get_window(crate::shell::WINDOW).and_then(|w| w.gtk_window().ok());
            panels::choose(parent.as_ref().map(|w| w.upcast_ref::<gtk::Window>()), &text, &yes, &no)
        }
    };
    if gtk::is_initialized_main_thread() {
        return show();
    }
    let (tx, rx) = std::sync::mpsc::channel();
    if app.run_on_main_thread(move || {
        let _ = tx.send(show());
    })
    .is_err()
    {
        return false;
    }
    rx.recv().unwrap_or(false)
}
