//! macOS: the app's own menu, so Quit goes through the close gate. Tauri's default menu quits with
//! `terminate:`, which tao answers in `applicationWillTerminate` (it has no
//! `applicationShouldTerminate:`), so the app ended with no gate and staged writes were lost. Here
//! Quit (Cmd+Q) asks the main window to close, and that close runs the gate as a click on the
//! window's close button does (`main.rs`, `CloseRequested`; `shell::start_gate`).
//!
//! Known gap: the Dock's Quit (and a log-out or restart's) still sends `terminate:` straight to the
//! application and bypasses the gate; tao gives the app no way to answer it.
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
    #[cfg(feature = "test-build")]
    test_quit_key(app);
    Ok(())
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
