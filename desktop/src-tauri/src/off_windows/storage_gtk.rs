//! Linux: the web's storage API turned on in Atlas's view. WebKitGTK builds the Storage API
//! (`navigator.storage`) and the origin private file system (`getDirectory`, `createWritable`) but
//! leaves them off outside Apple's ports: `StorageAPIEnabled`, `FileSystemEnabled`,
//! `AccessHandleEnabled` and `FileSystemWritableStreamEnabled` default to true only under
//! `PLATFORM(COCOA)` (WebKit's `UnifiedWebPreferences.yaml`, all "stable" or "mature"). Measured on
//! the runner (WebKitGTK 2.50.4, Ubuntu 22.04): with them off, `navigator.storage` is undefined for
//! every origin, `http://127.0.0.1` included, while localStorage and IndexedDB work; so Atlas found
//! no browser storage ("absent", which its landing words as a window that refuses it), and offered
//! no Explore and no tour. The origin itself is not refused: `tauri://localhost` is a secure origin
//! of its own there, not opaque and not local.
//!
//! They are turned on through WebKitGTK's feature API (`webkit_settings_set_feature_enabled`, 2.42
//! and later) on this one view's settings, once, as the view is made: Tauri runs `with_webview` on
//! the main thread at once there, before GTK's loop turns, so the first document is made with them.
//! The API's functions are looked up at run time, never linked: on a WebKitGTK older than 2.42
//! nothing is turned on, and Atlas says as it does in a browser that browser storage is not there.

use std::ffi::{c_char, c_int, c_void, CStr};
use tauri::Webview;

/// The features Atlas's browser storage reads, by the identifiers WebKitGTK's feature list gives
/// (the preference's name less its `Enabled`, read on the runner): the Storage API and its estimate
/// (`navigator.storage`, `estimate()`), the file system (`getDirectory`), and a file's writer
/// (`createWritable` asks for both of the last two).
pub const STORAGE_FEATURES: [&str; 5] = ["StorageAPI", "StorageAPIEstimate", "FileSystem", "AccessHandle", "FileSystemWritableStream"];

/// What came of one feature: on before, on after; or not in this WebKitGTK's list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Turned {
    Was { before: bool, after: bool },
    Missing,
}

/// WebKitGTK's feature API, its functions found in the running process (none: older than 2.42).
struct Api {
    all: unsafe extern "C" fn() -> *mut c_void,
    len: unsafe extern "C" fn(*mut c_void) -> usize,
    get: unsafe extern "C" fn(*mut c_void, usize) -> *mut c_void,
    id: unsafe extern "C" fn(*mut c_void) -> *const c_char,
    enabled: unsafe extern "C" fn(*mut c_void, *mut c_void) -> c_int,
    set: unsafe extern "C" fn(*mut c_void, *mut c_void, c_int),
    unref: unsafe extern "C" fn(*mut c_void),
}

fn api() -> Option<Api> {
    fn find(name: &CStr) -> Option<*mut c_void> {
        // SAFETY: a lookup by name in the libraries already loaded (WebKitGTK is, by the view)
        let p = unsafe { libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()) };
        (!p.is_null()).then_some(p)
    }
    // SAFETY: each symbol is WebKitGTK's own function of the signature its header gives
    // (webkit/WebKitFeature.h, webkit/WebKitSettings.h)
    unsafe {
        Some(Api {
            all: std::mem::transmute::<*mut c_void, unsafe extern "C" fn() -> *mut c_void>(find(c"webkit_settings_get_all_features")?),
            len: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*mut c_void) -> usize>(find(c"webkit_feature_list_get_length")?),
            get: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*mut c_void, usize) -> *mut c_void>(find(c"webkit_feature_list_get")?),
            id: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*mut c_void) -> *const c_char>(find(c"webkit_feature_get_identifier")?),
            enabled: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*mut c_void, *mut c_void) -> c_int>(find(c"webkit_settings_get_feature_enabled")?),
            set: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*mut c_void, *mut c_void, c_int)>(find(c"webkit_settings_set_feature_enabled")?),
            unref: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*mut c_void)>(find(c"webkit_feature_list_unref")?),
        })
    }
}

/// Turns `names` on in `view`'s own settings: each one's state before and after, in order. Err when
/// this WebKitGTK has no feature API (older than 2.42) or the view no settings.
pub fn turn_on(view: &webkit2gtk::WebView, names: &[&str]) -> Result<Vec<(String, Turned)>, String> {
    use gtk::glib::object::ObjectType;
    use webkit2gtk::WebViewExt;
    let api = api().ok_or("this WebKitGTK has no feature API (2.42 or later has it)")?;
    let settings = WebViewExt::settings(view).ok_or("the view has no settings")?;
    let s = settings.as_ptr() as *mut c_void;
    let mut out: Vec<(String, Turned)> = names.iter().map(|n| (n.to_string(), Turned::Missing)).collect();
    // SAFETY: the list is WebKitGTK's (a new reference, let go below); each feature lives as long as it
    unsafe {
        let list = (api.all)();
        if list.is_null() {
            return Err("WebKitGTK gave no feature list".into());
        }
        for i in 0..(api.len)(list) {
            // the feature asked of only once it is known to be there
            let f = (api.get)(list, i);
            if f.is_null() {
                continue;
            }
            let id = (api.id)(f);
            if id.is_null() {
                continue;
            }
            let id = CStr::from_ptr(id).to_string_lossy();
            if let Some(slot) = out.iter_mut().find(|(n, _)| *n == id) {
                let before = (api.enabled)(s, f) != 0;
                if !before {
                    (api.set)(s, f, 1);
                }
                slot.1 = Turned::Was { before, after: (api.enabled)(s, f) != 0 };
            }
        }
        (api.unref)(list);
    }
    Ok(out)
}

/// Atlas's view, as it is made (`shell::build_window`): its browser storage turned on. What happened
/// is written to stderr when it is not the whole set turned on.
pub fn storage_on(atlas: &Webview) {
    let _ = atlas.with_webview(|p| match turn_on(&p.inner(), &STORAGE_FEATURES) {
        Ok(got) => {
            if got.iter().any(|(_, t)| !matches!(t, Turned::Was { after: true, .. })) {
                eprintln!("browser storage: not every feature is on in Atlas's view: {got:?}");
            }
        }
        Err(why) => eprintln!("browser storage stays off in Atlas's view: {why}"),
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The switch on real views (WebKitGTK's, under the job's virtual display), run in a child of
    /// this test binary so GTK starts on that child's one test thread.
    #[test]
    fn the_storage_features_turn_on_in_one_view() {
        if std::env::var_os("DISPLAY").is_none() && std::env::var_os("WAYLAND_DISPLAY").is_none() {
            eprintln!("no display: the GTK check is not run here");
            return;
        }
        let out = std::process::Command::new(std::env::current_exe().expect("this test binary"))
            .args(["--exact", "storage_gtk::tests::storage_check", "--nocapture", "--test-threads=1"])
            .env("OW_STORAGE_CHECK", "1")
            .output()
            .expect("the child starts");
        let said = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        assert!(out.status.success() && said.contains("STORAGE CHECK HELD"), "the storage check did not hold ({:?}): {said}", out.status);
    }

    /// The check itself, run only as the test above's child: two views of one page; in the one the
    /// switch turned on (before its page loads, as the shell does), the page finds
    /// `navigator.storage.getDirectory` and a file handle's `createWritable`; in the other, left as
    /// WebKitGTK makes it, `navigator.storage` is undefined. A second turn finds each already on.
    #[test]
    fn storage_check() {
        use gtk::prelude::*;
        use webkit2gtk::{WebView, WebViewExt};
        if std::env::var_os("OW_STORAGE_CHECK").is_none() {
            return;
        }
        gtk::init().expect("GTK starts under the display");
        let page = "<!doctype html><script>document.title = 'SEEN ' + [typeof navigator.storage, typeof (navigator.storage && navigator.storage.getDirectory), typeof (window.FileSystemFileHandle && FileSystemFileHandle.prototype.createWritable)].join(',')</script>";
        let seen = |view: &WebView| -> String {
            view.load_html(page, Some("http://127.0.0.1/"));
            let until = std::time::Instant::now() + std::time::Duration::from_secs(20);
            loop {
                while gtk::events_pending() {
                    gtk::main_iteration();
                }
                if let Some(t) = view.title().filter(|t| t.starts_with("SEEN ")) {
                    return t.to_string();
                }
                assert!(std::time::Instant::now() < until, "the page never said what it found");
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
        };
        let window = gtk::Window::new(gtk::WindowType::Toplevel);
        let vbox = gtk::Box::new(gtk::Orientation::Vertical, 0);
        window.add(&vbox);
        let on = WebView::new();
        let off = WebView::new();
        vbox.pack_start(&on, true, true, 0);
        vbox.pack_start(&off, true, true, 0);
        window.show_all();
        let got = turn_on(&on, &STORAGE_FEATURES).expect("this WebKitGTK has the feature API");
        eprintln!("turned: {got:?}");
        assert!(got.iter().all(|(_, t)| matches!(t, Turned::Was { before: false, after: true })), "each feature was off and is on: {got:?}");
        assert_eq!(seen(&on), "SEEN object,function,function", "the view turned on");
        assert_eq!(seen(&off), "SEEN undefined,undefined,undefined", "the view left as it was");
        let again = turn_on(&on, &STORAGE_FEATURES).expect("again");
        assert!(again.iter().all(|(_, t)| matches!(t, Turned::Was { before: true, after: true })), "a second turn finds each on: {again:?}");
        println!("STORAGE CHECK HELD");
    }
}
