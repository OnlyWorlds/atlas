//! Linux: the page's script dialogs. WebKitGTK's own dialog blocks the page correctly but is titled by
//! the page's address. The `atlas` view's `script-dialog` signal is connected and each dialog is
//! answered with a GTK dialog titled "OnlyWorlds", parented to the window, a `GtkEntry` holding the
//! default for `prompt`; the handler returns `true`, so WebKitGTK shows none of its own. The dialog
//! runs modally inside the handler, so the page's call stays blocked until the person answers.
//! A reload while a world lands (Atlas's `beforeunload`) asks in the app's words, as on Windows.

use gtk::glib;
use gtk::prelude::*;
use tauri::{Webview, Window};
use webkit2gtk::{ScriptDialogType, WebView, WebViewExt};

use super::{Answer, Kind};
use crate::words;

/// Each of the page's dialogs answered by `answer` (the view, what it asks, its message, a prompt's
/// default), and WebKitGTK's own never shown. A `beforeunload` is asked as `Kind::Leave`.
pub fn connect<F>(view: &WebView, answer: F) -> glib::SignalHandlerId
where
    F: Fn(&WebView, Kind, &str, &str) -> Answer + 'static,
{
    view.connect_script_dialog(move |view, dialog| {
        let kind = match dialog.dialog_type() {
            ScriptDialogType::Alert => Kind::Alert,
            ScriptDialogType::Confirm => Kind::Confirm,
            ScriptDialogType::Prompt => Kind::Prompt,
            ScriptDialogType::BeforeUnloadConfirm => Kind::Leave,
            _ => return false,
        };
        let message = dialog.message().map(|s| s.to_string()).unwrap_or_default();
        let default = if kind == Kind::Prompt { dialog.prompt_get_default_text().map(|s| s.to_string()).unwrap_or_default() } else { String::new() };
        let a = answer(view, kind, &message, &default);
        match kind {
            Kind::Confirm | Kind::Leave => dialog.confirm_set_confirmed(a.ok),
            // a prompt left without text answers the page `null`
            Kind::Prompt => {
                if let (true, Some(t)) = (a.ok, a.text.as_deref()) {
                    dialog.prompt_set_text(t);
                }
            }
            Kind::Alert => {}
        }
        true
    })
}

pub fn install(_window: &Window, atlas: &Webview) {
    let _ = atlas.with_webview(|pv| {
        let view = pv.inner();
        let id = connect(&view, show);
        super::log_installed(serde_json::json!({ "signal": "script-dialog", "connected": unsafe { glib::gobject_ffi::g_signal_handler_is_connected(view.as_ptr() as *mut _, id.as_raw()) } != 0 }));
    });
}

/// One dialog, modal, parented to the view's window.
fn show(view: &WebView, kind: Kind, message: &str, default: &str) -> Answer {
    if super::hidden(kind, message) {
        return Answer::no();
    }
    let parent: Option<gtk::Window> = view.toplevel().and_then(|w| w.downcast::<gtk::Window>().ok());
    let (mtype, buttons, text) = match kind {
        Kind::Alert => (gtk::MessageType::Info, gtk::ButtonsType::Ok, message),
        Kind::Confirm | Kind::Prompt => (gtk::MessageType::Question, gtk::ButtonsType::OkCancel, message),
        Kind::Leave => (gtk::MessageType::Warning, gtk::ButtonsType::None, words::LANDING_RELOAD),
    };
    let d = gtk::MessageDialog::new(parent.as_ref(), gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT, mtype, buttons, text);
    d.set_title(words::TITLE);
    if kind == Kind::Leave {
        d.add_button(words::CANCEL, gtk::ResponseType::Cancel);
        d.add_button(words::LANDING_RELOAD_YES, gtk::ResponseType::Ok);
        d.set_default_response(gtk::ResponseType::Cancel);
    } else {
        d.set_default_response(gtk::ResponseType::Ok);
    }
    let entry = (kind == Kind::Prompt).then(|| {
        let e = gtk::Entry::new();
        e.set_text(default);
        e.set_activates_default(true);
        e.set_margin_start(12);
        e.set_margin_end(12);
        d.content_area().pack_start(&e, false, false, 6);
        e
    });
    d.show_all();
    if let Some(e) = &entry {
        e.grab_focus();
    }
    // the test build's own press of OK
    if let Some(ms) = super::test_press_ms() {
        let d2 = d.clone();
        glib::timeout_add_local_once(std::time::Duration::from_millis(ms), move || d2.response(gtk::ResponseType::Ok));
    }
    // up while it runs: an update's install waits for it to end (NIT-5, `update.rs`)
    let up = super::PageDialog::up();
    let pressed_ok = d.run() == gtk::ResponseType::Ok;
    drop(up);
    let text = if pressed_ok { entry.map(|e| e.text().to_string()) } else { None };
    let title = d.title().map(|t| t.to_string()).unwrap_or_default();
    // SAFETY: the dialog is ours, made here, and nothing holds it after this
    unsafe { d.destroy() };
    let answer = Answer { ok: pressed_ok || kind == Kind::Alert, text };
    super::log_shown(kind, &title, message, &answer);
    answer
}

/// P19's offer on Linux (`dialogs::choose`): a GTK dialog titled "OnlyWorlds", parented to
/// `parent`, with the two named buttons and the no as its default (as Windows's task dialog).
/// Run on the main thread. True only on yes.
pub fn choose(parent: Option<&gtk::Window>, text: &str, yes: &str, no: &str) -> bool {
    run_choice(&choice_dialog(parent, text, yes, no))
}

fn choice_dialog(parent: Option<&gtk::Window>, text: &str, yes: &str, no: &str) -> gtk::MessageDialog {
    let d = gtk::MessageDialog::new(parent, gtk::DialogFlags::MODAL | gtk::DialogFlags::DESTROY_WITH_PARENT, gtk::MessageType::Info, gtk::ButtonsType::None, text);
    d.set_title(words::TITLE);
    d.add_button(no, gtk::ResponseType::Cancel);
    d.add_button(yes, gtk::ResponseType::Ok);
    d.set_default_response(gtk::ResponseType::Cancel);
    d
}

fn run_choice(d: &gtk::MessageDialog) -> bool {
    d.show_all();
    let yes = d.run() == gtk::ResponseType::Ok;
    // SAFETY: the dialog is ours, made for this question, and nothing holds it after this
    unsafe { d.destroy() };
    yes
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::rc::Rc;

    /// The page's three calls with a scripted answer in place of the person: run in a real WebKitGTK
    /// view (under a display: the runner's `xvfb-run`), each call comes back with the answer the
    /// handler gave, Cancel included, and WebKitGTK showed none of its own. Without a display it
    /// says so and checks nothing.
    ///
    /// The check runs in a child process of this test binary (`webkit_check`): WebKitGTK's teardown
    /// at the exit of a process whose GTK ran on a test thread aborts the process, so the child
    /// leaves with `_exit` once its check held, and this test reads its verdict.
    #[test]
    fn a_pages_dialogs_come_back_with_the_handlers_answer() {
        if std::env::var_os("DISPLAY").is_none() && std::env::var_os("WAYLAND_DISPLAY").is_none() {
            eprintln!("no display: the WebKitGTK check is not run here");
            return;
        }
        let out = std::process::Command::new(std::env::current_exe().expect("this test binary"))
            .args(["--exact", "dialogs::panels::tests::webkit_check", "--nocapture", "--test-threads=1"])
            .env("OW_WEBKIT_CHECK", "1")
            .output()
            .expect("the child starts");
        let said = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        assert!(out.status.success() && said.contains("WEBKIT CHECK HELD"), "the WebKitGTK check did not hold ({:?}):\n{said}", out.status);
    }

    /// The check itself, run only as `a_pages_dialogs_come_back_with_the_handlers_answer`'s child.
    #[test]
    fn webkit_check() {
        if std::env::var_os("OW_WEBKIT_CHECK").is_none() {
            return;
        }
        gtk::init().expect("GTK starts under the display");
        let win = gtk::Window::new(gtk::WindowType::Toplevel);
        let view = WebView::new();
        win.add(&view);
        win.show_all();
        let asked: Rc<RefCell<Vec<(Kind, String, String)>>> = Rc::default();
        let yes = Rc::new(RefCell::new(true));
        let (a2, y2) = (asked.clone(), yes.clone());
        let id = connect(&view, move |_v, kind, message, default| {
            a2.borrow_mut().push((kind, message.to_string(), default.to_string()));
            if *y2.borrow() {
                Answer { ok: true, text: (kind == Kind::Prompt).then(|| "typed here".to_string()) }
            } else {
                Answer::no()
            }
        });
        assert!(unsafe { glib::gobject_ffi::g_signal_handler_is_connected(view.as_ptr() as *mut _, id.as_raw()) } != 0);
        let page = "<!doctype html><script>var a = alert('Saved.'); var c = confirm('Delete it?'); var p = prompt('Name it', 'Moppetopia'); document.title = JSON.stringify([a === undefined, c, p]);</script>";
        let run = |want: &str| {
            view.load_html(page, Some("http://localhost/"));
            let until = std::time::Instant::now() + std::time::Duration::from_secs(30);
            loop {
                while gtk::events_pending() {
                    gtk::main_iteration();
                }
                if view.title().map(|t| t.to_string()).as_deref() == Some(want) {
                    break;
                }
                assert!(std::time::Instant::now() < until, "the page did not come back with {want}; its title: {:?}", view.title());
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
        };
        run(r#"[true,true,"typed here"]"#);
        *yes.borrow_mut() = false;
        run(r#"[true,false,null]"#);
        let asked = asked.borrow();
        assert_eq!(asked.len(), 6);
        assert_eq!(asked[0], (Kind::Alert, "Saved.".into(), "".into()));
        assert_eq!(asked[1], (Kind::Confirm, "Delete it?".into(), "".into()));
        assert_eq!(asked[2], (Kind::Prompt, "Name it".into(), "Moppetopia".into()));

        // the update offer (`choose`): parented to the window, titled, its two named buttons, and
        // each press answered (gate 2b, SHOULD-1: rfd's dialog took no parent)
        let d = choice_dialog(Some(&win), "OnlyWorlds 2.0 is ready.", "Restart to update", "Later");
        assert_eq!(d.transient_for().as_ref(), Some(&win), "parented to the window");
        assert_eq!(d.title().map(|t| t.to_string()).as_deref(), Some("OnlyWorlds"));
        let label = |r: gtk::ResponseType| d.widget_for_response(r).and_then(|w| w.downcast::<gtk::Button>().ok()).and_then(|b| b.label()).map(|l| l.to_string());
        assert_eq!(label(gtk::ResponseType::Ok).as_deref(), Some("Restart to update"));
        assert_eq!(label(gtk::ResponseType::Cancel).as_deref(), Some("Later"));
        unsafe { d.destroy() };
        for (press, want) in [(gtk::ResponseType::Ok, true), (gtk::ResponseType::Cancel, false), (gtk::ResponseType::DeleteEvent, false)] {
            let d = choice_dialog(Some(&win), "OnlyWorlds 2.0 is ready.", "Restart to update", "Later");
            let (d2, said) = (d.clone(), format!("{press:?}"));
            glib::timeout_add_local_once(std::time::Duration::from_millis(200), move || d2.response(press));
            assert_eq!(run_choice(&d), want, "{said}");
        }
        println!("WEBKIT CHECK HELD");
        use std::io::Write;
        let _ = std::io::stdout().flush();
        // SAFETY: the process ends here, its check held; nothing of it is read after
        unsafe { libc::_exit(0) };
    }
}
