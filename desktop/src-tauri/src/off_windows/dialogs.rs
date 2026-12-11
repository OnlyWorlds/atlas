//! Off Windows (P14): a question carries the app's name. The page's `confirm()`, `alert()` and
//! `prompt()` in the `atlas` view are answered by the shell's own dialogs, never the web view's, and
//! no dialog shows the page's address. The page's call stays blocked while the dialog is up and gets
//! the person's answer, as the web's would: `confirm` true only on OK, `prompt` the typed text or
//! `null`.
//! - **macOS**: wry 0.57.4's `WKUIDelegate` class has none of WebKit's three JavaScript panel
//!   methods, so without them `confirm()` answers false and `prompt()` null with no panel at all.
//!   They are added to wry's own registered class at run time (`panels_mac.rs`), and each is answered
//!   with an `NSAlert`, run modally on the main thread.
//! - **Linux**: WebKitGTK's own dialog is titled by the page's address. Its `script-dialog` signal is
//!   connected (`panels_gtk.rs`) and answered with a GTK dialog titled "OnlyWorlds", parented to the
//!   window; WebKitGTK shows none of its own.
//!
//! In the test build's hidden start no dialog is shown: it is logged and answered no (the owner's
//! ruling), as on Windows.

use tauri::{Webview, Window};

use crate::words::TITLE;

/// What the page asked: its three script dialogs, and on Linux a reload while a world lands (its
/// `beforeunload`; WebKit on macOS asks the delegate nothing for it).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Alert,
    Confirm,
    Prompt,
    #[cfg_attr(target_os = "macos", allow(dead_code))]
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
}

/// P19's offer off Windows: `rfd`'s message dialog with the two named buttons, titled "OnlyWorlds"
/// where the system shows a title (GTK does; an `NSAlert` shows none), parented to the main window.
/// True only on yes.
///
/// `press`, the test build's own answer after so many ms (Windows presses its task dialog's button
/// from a timer): `rfd`'s dialog takes no press from the program, so the test build shows none here,
/// writes the question and the press to `dialogs.log`, and answers after the same wait. `press` is
/// None in the shipped build.
pub fn choose(app: &tauri::AppHandle, text: &str, yes: &str, no: &str, press: Option<(bool, u32)>) -> bool {
    use tauri::Manager;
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
