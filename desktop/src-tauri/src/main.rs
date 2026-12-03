// The OnlyWorlds desktop app, rung one: Atlas at the pin in a Tauri 2 shell.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod dialogs;
mod errors;
mod fsops;
mod grants;
mod names;
mod shell;
mod signin;
mod update;
mod winfs;
mod words;

use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::Mutex;
use tauri::{Manager, RunEvent, WindowEvent};

/// The adapter (§2b), installed in the main window before Atlas's scripts run.
const ADAPTER_JS: &str = include_str!("../../bridge/adapter.js");
/// The test build's additions: the grant root for the copied specs, the root token for P5.
#[cfg(feature = "test-build")]
const TEST_JS: &str = include_str!("../../bridge/test.js");

fn main() {
    // A second launch, started by the person, holds the foreground right: it
    // lets the first instance take the foreground before it hands over and
    // exits (Windows refuses the foreground to a background process otherwise).
    unsafe {
        windows_sys::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow(windows_sys::Win32::UI::WindowsAndMessaging::ASFW_ANY);
    }
    #[cfg(feature = "test-build")]
    update::take_carried_variables();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // a second launch brings the first window forward (§2b)
            if shell::boot().hidden {
                return;
            }
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_always_on_top(true);
                let _ = w.set_focus();
                let _ = w.set_always_on_top(false);
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(shell::Gate::default())
        .invoke_handler(tauri::generate_handler![
            fsops::fs_child,
            fsops::fs_list,
            fsops::fs_stat,
            fsops::fs_read,
            fsops::fs_tree,
            fsops::fs_remove,
            fsops::fs_resolve,
            fsops::fs_same,
            fsops::fs_write_open,
            fsops::fs_write,
            fsops::fs_truncate,
            fsops::fs_write_abort,
            fsops::fs_write_close,
            shell::pick_folder,
            shell::pick_save_file,
            shell::vault_keep,
            shell::vault_load,
            shell::vault_drop,
            shell::shell_hash,
            shell::shell_leave,
            shell::reveal_folder,
            signin::signin_listen,
            signin::signin_open,
            signin::signin_next,
            signin::signin_reply,
            signin::signin_cancel
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let b = shell::read_boot(&handle);
            shell::write_version_line(&app.package_info().version.to_string());
            #[allow(unused_mut)]
            let mut store = grants::Store::open(b.data_dir.clone(), shell::guard());
            // the test grant is known from the start (a stored token under it rebuilds), once it passes the refusals
            if let Some(g) = b.test_grant.as_ref().and_then(|g| std::fs::canonicalize(g).ok()) {
                if g.is_dir() && !shell::refused(&g) {
                    let _ = store.add_grant(g, grants::GrantKind::Directory, true);
                }
            }
            let journal = grants::StagingJournal::new(&b.data_dir);
            journal.sweep();
            app.manage(fsops::Fs { store: Mutex::new(store), writers: Mutex::new(HashMap::new()), journal });
            let boot_json = serde_json::json!({
                "tabId": shell::tab_id(&b.data_dir),
                "browserId": shell::browser_id(&b.data_dir),
                "restoreHash": shell::restore_hash(),
                "oneTrip": shell::one_trip(),
            });
            #[cfg(feature = "test-build")]
            let adapter = ADAPTER_JS.replace("/*__OW_TEST__*/", TEST_JS);
            #[cfg(not(feature = "test-build"))]
            let adapter = ADAPTER_JS;
            let script = format!("window.__owBoot = {boot_json};\n{adapter}");
            let main = shell::build_main(&handle, script)?;
            dialogs::install(&main);
            update::start(&handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() != "main" {
                    return;
                }
                let app = window.app_handle();
                if !app.state::<shell::Gate>().allowed.load(Ordering::SeqCst) {
                    api.prevent_close();
                    shell::start_gate(app, "close");
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("the app could not start");
    app.run(|app, event| {
        if let RunEvent::Exit = event {
            app.state::<fsops::Fs>().abandon_all();
        }
    });
}
