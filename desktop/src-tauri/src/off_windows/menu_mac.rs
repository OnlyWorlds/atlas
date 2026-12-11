//! macOS: the app's own menu, so Quit goes through the close gate. Tauri's default menu quits with
//! `terminate:`, which tao answers in `applicationWillTerminate` (it has no
//! `applicationShouldTerminate:`), so the app ended with no gate and staged writes were lost. Here
//! Quit (Cmd+Q) asks the main window to close, and that close runs the gate as a click on the
//! window's close button does (`main.rs`, `CloseRequested`; `shell::start_gate`).
//!
//! Every other quit sends `terminate:` straight to the application: the Dock's Quit, Cmd+Tab then Q,
//! a log-out, restart or shut-down, AppleScript's `quit` and Activity Monitor's Quit. tao's
//! application delegate has no `applicationShouldTerminate:`, so `terminate:` ended the app with no
//! gate. The method is added to tao's delegate class at run time (`class_addMethod`, as the script
//! panels are added to wry's): it answers Cancel and quits through the gate the same way. The gate's
//! own exit goes through tao's `stop:`, never `terminate:`, so it does not come back here; once the
//! gate let the window close, `terminate:` is answered Now. A log-out the app cancelled this way has
//! to be asked again once the app has quit (macOS says the app interrupted it).
//!
//! The menu: the app menu (About, Services, Hide, Hide Others, Show All, Quit), Edit (Undo, Redo,
//! Cut, Copy, Paste, Select All, so the text keys keep working in both views) and Window (Minimize,
//! Zoom, Close Window; a Close Window of the main window runs the gate too).

use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager};

/// The Quit item's id.
pub const QUIT: &str = "ow-quit";

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let info = app.package_info();
    let name = info.name.clone();
    let about = AboutMetadata { name: Some(name.clone()), version: Some(info.version.to_string()), ..Default::default() };
    let quit = MenuItem::with_id(app, QUIT, format!("Quit {name}"), true, Some("CmdOrCtrl+Q"))?;
    let app_menu = Submenu::with_items(
        app,
        &name,
        true,
        &[
            &PredefinedMenuItem::about(app, None, Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    let menu = Menu::with_items(app, &[&app_menu, &edit, &window])?;
    app.set_menu(menu)?;
    let _ = window.set_as_windows_menu_for_nsapp();
    app.on_menu_event(|app, event| {
        if event.id().as_ref() == QUIT {
            quit_through_gate(app);
        }
    });
    let _ = APP.set(app.clone());
    let added = add_should_terminate();
    test_log(&format!("should-terminate added={added:?}"));
    #[cfg(feature = "test-build")]
    test_quit_key(app);
    #[cfg(feature = "test-build")]
    test_terminate(app);
    Ok(())
}

/// The app, for `applicationShouldTerminate:` (a C function, with no state of its own).
static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

/// NSApplicationTerminateReply's two answers used here.
const TERMINATE_CANCEL: usize = 0;
const TERMINATE_NOW: usize = 1;

/// `applicationShouldTerminate:`: a quit that reached the application (`terminate:`) goes through
/// the gate. Before the gate let the window close: Cancel, and the window is asked to close, which
/// runs the gate (or joins the gate already running). After: Now.
unsafe extern "C-unwind" fn should_terminate(_this: *mut objc2::runtime::AnyObject, _cmd: objc2::runtime::Sel, _sender: *mut objc2::runtime::AnyObject) -> usize {
    let Some(app) = APP.get() else { return TERMINATE_NOW };
    let gate = app.state::<crate::shell::Gate>();
    // a gate or an update's install is under way (the install holds `running` after the gate let
    // the window close, so `allowed` alone would end the process mid-install): Cancel, start nothing
    if gate.running.load(std::sync::atomic::Ordering::SeqCst) {
        test_log("should-terminate: cancel, a gate or an install is under way");
        return TERMINATE_CANCEL;
    }
    if gate.allowed.load(std::sync::atomic::Ordering::SeqCst) {
        test_log("should-terminate: now (the gate let the window close)");
        return TERMINATE_NOW;
    }
    test_log("should-terminate: cancel, through the gate");
    quit_through_gate(app);
    TERMINATE_CANCEL
}

/// Adds `applicationShouldTerminate:` to the class of the application's delegate (tao's) where it
/// lacks one. Some(true): added; Some(false): the class has one already (never replaced); None: no
/// delegate yet.
fn add_should_terminate() -> Option<bool> {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Imp, Sel};
    use objc2::{msg_send, sel, MainThreadMarker};
    use objc2_app_kit::NSApplication;
    let mtm = MainThreadMarker::new()?;
    let nsapp = NSApplication::sharedApplication(mtm);
    let delegate: Option<Retained<AnyObject>> = unsafe { msg_send![&*nsapp, delegate] };
    let cls = delegate?.class() as *const objc2::runtime::AnyClass as *mut objc2::runtime::AnyClass;
    type ShouldFn = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> usize;
    // SAFETY: the function has the signature the type encoding names (an NSUInteger; self, _cmd,
    // the application)
    let imp = unsafe { std::mem::transmute::<ShouldFn, Imp>(should_terminate as ShouldFn) };
    Some(unsafe { objc2::ffi::class_addMethod(cls, sel!(applicationShouldTerminate:), imp, c"Q@:@".as_ptr()) }.as_bool())
}

/// The test build writes how a quit went to `menu.log`.
fn test_log(_line: &str) {
    #[cfg(feature = "test-build")]
    {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(crate::shell::boot().data_dir.join("menu.log")) {
            let _ = writeln!(f, "{_line}");
        }
    }
}

/// The test build: `terminate:` sent to the application so many ms after the start
/// (`OW_DESKTOP_TEST_TERMINATE_MS`), as the Dock's Quit, a log-out or AppleScript's `quit` sends it.
#[cfg(feature = "test-build")]
fn test_terminate(app: &AppHandle) {
    let Some(ms) = std::env::var("OW_DESKTOP_TEST_TERMINATE_MS").ok().and_then(|v| v.trim().parse::<u64>().ok()) else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(ms));
        let _ = app.run_on_main_thread(|| {
            use objc2::MainThreadMarker;
            use objc2_app_kit::NSApplication;
            let Some(mtm) = MainThreadMarker::new() else { return };
            test_log("terminate: sent");
            NSApplication::sharedApplication(mtm).terminate(None);
        });
    });
}

/// Quit: the main window is asked to close (its `CloseRequested` runs the gate, which ends the app
/// once the page's writes have landed or the person chose to lose them). With no main window there
/// is nothing staged, and the app ends.
pub fn quit_through_gate(app: &AppHandle) {
    match app.get_window(crate::shell::WINDOW) {
        Some(w) => {
            let _ = w.close();
        }
        None => app.exit(0),
    }
}

/// The test build: Cmd+Q pressed on the main menu so many ms after the start
/// (`OW_DESKTOP_TEST_QUIT_KEY_MS`), as the keyboard's would be: a key-down event handed to the
/// menu's `performKeyEquivalent:`. Whether the menu took it is written to `menu.log`.
#[cfg(feature = "test-build")]
fn test_quit_key(app: &AppHandle) {
    let Some(ms) = std::env::var("OW_DESKTOP_TEST_QUIT_KEY_MS").ok().and_then(|v| v.trim().parse::<u64>().ok()) else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(ms));
        let _ = app.run_on_main_thread(|| {
            let handled = press_cmd_q();
            use std::io::Write;
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(crate::shell::boot().data_dir.join("menu.log")) {
                let _ = writeln!(f, "cmd-q handled={handled}");
            }
        });
    });
}

#[cfg(feature = "test-build")]
fn press_cmd_q() -> bool {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSEvent, NSEventModifierFlags, NSEventType};
    use objc2_foundation::{NSPoint, NSString};
    let Some(mtm) = MainThreadMarker::new() else { return false };
    let Some(menu) = NSApplication::sharedApplication(mtm).mainMenu() else { return false };
    let q = NSString::from_str("q");
    let event = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
        NSEventType::KeyDown,
        NSPoint::new(0.0, 0.0),
        NSEventModifierFlags::Command,
        0.0,
        0,
        None,
        &q,
        &q,
        false,
        12, // kVK_ANSI_Q
    );
    match event {
        Some(e) => menu.performKeyEquivalent(&e),
        None => false,
    }
}
