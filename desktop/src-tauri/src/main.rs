// The OnlyWorlds desktop app, rung one: Atlas at the pin in a Tauri 2 shell.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod dialogs;
// Off Windows: what the shell's Windows modules give the rest; on macOS, the app's own menu.
#[cfg(not(windows))]
#[path = "off_windows/dialogs.rs"]
mod dialogs;
#[cfg(target_os = "macos")]
#[path = "off_windows/menu_mac.rs"]
mod menu_mac;
// Linux: the window's two views in one overlay, placed as elsewhere
#[cfg(target_os = "linux")]
#[path = "off_windows/views_gtk.rs"]
mod views_gtk;
// Linux: the web's storage API, off in WebKitGTK by default, turned on in Atlas's view
#[cfg(target_os = "linux")]
#[path = "off_windows/storage_gtk.rs"]
mod storage_gtk;
mod errors;
mod folder_world;
mod fsops;
mod grants;
mod links;
mod map_picture;
mod names;
mod panel;
mod record;
mod shell;
mod signin;
mod tools;
mod update;
#[cfg(windows)]
mod winfs;
#[cfg(not(windows))]
#[path = "off_windows/winfs.rs"]
mod winfs;
#[cfg(windows)]
mod winsys;
mod words;

use std::sync::atomic::Ordering;
use tauri::{Manager, RunEvent, WindowEvent};

// The app's page (job 2, desktop/window), built by Vite into desktop/out/window and carried in the
// program: `WINDOW_ASSETS`, each file by its path under `/window/`.
include!(concat!(env!("OUT_DIR"), "/window_assets.rs"));

/// The policy of the app's page (§2k, W10): its own origin and the shell's own channel, nothing else.
const WINDOW_CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src ipc: http://ipc.localhost; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'";

/// A carried file's type, by its name.
fn mime_of(p: &str) -> &'static str {
    match p.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "wav" => "audio/wav",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// The page's own scheme: `/window/<file>` from the carried files, with its policy; nothing else.
fn window_asset(path: &str) -> tauri::http::Response<Vec<u8>> {
    let rel = path.strip_prefix("/window/").unwrap_or("");
    let found = WINDOW_ASSETS.iter().find(|(p, _)| *p == rel);
    let Some((p, bytes)) = found else {
        return tauri::http::Response::builder().status(404).header("Content-Security-Policy", WINDOW_CSP).body(Vec::new()).unwrap();
    };
    tauri::http::Response::builder()
        .status(200)
        .header("Content-Type", mime_of(p))
        .header("Content-Security-Policy", WINDOW_CSP)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "no-store")
        .body(bytes.to_vec())
        .unwrap()
}

/// The adapter (§2b), installed in the main window before Atlas's scripts run.
const ADAPTER_JS: &str = include_str!("../../bridge/adapter.js");
/// The test build's additions: the grant root for the copied specs, the root token for P5.
#[cfg(feature = "test-build")]
const TEST_JS: &str = include_str!("../../bridge/test.js");

/// Linux, the AppImage: GStreamer's registry kept in the app's own data folder. The AppImage's
/// GStreamer hook gives its own plugin folders but no registry, so GStreamer kept it in the
/// person's shared `~/.cache/gstreamer-1.0`, and each start, mounted by FUSE at a new
/// `/tmp/.mount_*`, writes it again with plugin paths no other program has: measured on two FUSE
/// starts in a row with the shared file given (the same size, a new hash and time after each), and
/// the person's own GStreamer programs then scan theirs again. The app's own file is written again
/// at each start too (measured the same way); here that touches nothing of the person's. Set here,
/// before any thread or web process starts (WebKitGTK's processes inherit it); a registry path given
/// from outside wins. Only in the AppImage: a build run from cargo's folder (the test build among
/// them) loads the system's own plugins at their fixed paths, so GStreamer's shared registry stays
/// valid between its starts and is left to GStreamer, as every other program on the system uses it.
#[cfg(target_os = "linux")]
fn gstreamer_registry() {
    if std::env::var_os("APPIMAGE").is_none() || std::env::var_os("GST_REGISTRY_1_0").is_some() || std::env::var_os("GST_REGISTRY").is_some() {
        return;
    }
    // the folder tauri's `app_local_data_dir` gives the app on Linux (shell::read_boot)
    let Some(base) = dirs::data_local_dir() else { return };
    let dir = base.join("com.onlyworlds.desktop").join("gstreamer-1.0");
    if std::fs::create_dir_all(&dir).is_ok() {
        std::env::set_var("GST_REGISTRY_1_0", dir.join(format!("registry.{}.bin", std::env::consts::ARCH)));
    }
}

fn main() {
    // Linux: GStreamer's registry out of the person's shared cache (first: no thread runs yet)
    #[cfg(target_os = "linux")]
    gstreamer_registry();
    // macOS: a Rust panic aborts, though the run file unwinds for wry's catch of WebKit's exceptions
    #[cfg(target_os = "macos")]
    menu_mac::abort_on_panic();
    // A second launch, started by the person, holds the foreground right: it
    // lets the first instance take the foreground before it hands over and
    // exits (Windows refuses the foreground to a background process otherwise).
    #[cfg(windows)]
    unsafe {
        windows_sys::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow(windows_sys::Win32::UI::WindowsAndMessaging::ASFW_ANY);
    }
    #[cfg(feature = "test-build")]
    update::take_carried_variables();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // a second launch brings the first window forward (§2b)
            if shell::boot().hidden {
                return;
            }
            if let Some(w) = app.get_window(shell::WINDOW) {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_always_on_top(true);
                let _ = w.set_focus();
                let _ = w.set_always_on_top(false);
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_uri_scheme_protocol(shell::WINDOW_SCHEME, |_ctx, req| window_asset(req.uri().path()))
        .manage(shell::Gate::default())
        .manage(record::Records::default())
        .manage(tools::Tabs::default());
    // each tool in a tab at an origin of its own
    let app = tools::serve(builder)
        .invoke_handler(tools::in_order(tauri::generate_handler![
            fsops::fs_child,
            fsops::fs_list,
            fsops::fs_stat,
            fsops::fs_read,
            fsops::fs_read_many,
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
            signin::signin_cancel,
            panel::window_observed,
            panel::window_focus_other,
            panel::panel_state,
            panel::panel_record,
            panel::panel_problems,
            panel::panel_disconnect,
            panel::panel_answer,
            panel::panel_allow_reset,
            panel::panel_reread,
            panel::panel_stop,
            panel::panel_start,
            panel::panel_connect,
            panel::panel_unconnect,
            panel::panel_connect_status,
            panel::panel_setup,
            panel::panel_show_file,
            panel::panel_focus_atlas,
            tools::panel_tab,
            tools::tool_world,
            tools::tool_stamp,
            tools::tool_picture,
            tools::tool_record,
            tools::tool_focus_out
        ]))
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
            // what a kill left is cleared apart from the start: a drive that never answers holds up that thread alone
            let left = journal.left();
            if !left.is_empty() {
                let journal = journal.clone();
                let _ = std::thread::Builder::new().spawn(move || journal.sweep(&left));
            }
            app.manage(fsops::Fs::new(store, journal));
            let boot_json = serde_json::json!({
                "tabId": shell::tab_id(&b.data_dir),
                "browserId": shell::browser_id(&b.data_dir),
                "restoreHash": shell::restore_hash(),
                "oneByOne": shell::one_by_one(),
            });
            #[cfg(feature = "test-build")]
            let adapter = shell::with_app_origin(&ADAPTER_JS.replace("/*__OW_TEST__*/", TEST_JS));
            #[cfg(not(feature = "test-build"))]
            let adapter = shell::with_app_origin(ADAPTER_JS);
            let script = format!("window.__owBoot = {boot_json};\n{adapter}");
            let the_panel = panel::Panel::new(handle.clone());
            app.manage(the_panel.clone());
            let (window, atlas) = shell::build_window(&handle, script)?;
            dialogs::install(&window, &atlas);
            // macOS: the app's own menu, whose Quit goes through the close gate
            #[cfg(target_os = "macos")]
            menu_mac::install(&handle)?;
            shell::place(&handle);
            // the bundle job (§2d over the window): the update check and offer, where the port ran them
            update::start(&handle);
            // the test build: the offer's dialog alone, for the suite to read (OW_DESKTOP_TEST_OFFER)
            #[cfg(all(windows, feature = "test-build"))]
            dialogs::test_offer(&handle);
            // Atlas is shown first; then the shell looks for the service (§2c)
            the_panel.spawn();
            #[cfg(feature = "test-build")]
            panel::watch_test_drawn(the_panel.clone());
            #[cfg(feature = "test-build")]
            tools::watch_test_press(&handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            // the window that holds the `atlas` view: its close goes through the port's gate
            if window.label() != shell::WINDOW {
                return;
            }
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    let app = window.app_handle();
                    if !app.state::<shell::Gate>().allowed.load(Ordering::SeqCst) {
                        api.prevent_close();
                        shell::start_gate(app, "close");
                    }
                }
                WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } | WindowEvent::Moved(_) | WindowEvent::Focused(_) => {
                    shell::place(window.app_handle());
                    if let WindowEvent::Focused(true) = event {
                        tools::came_to_front(window.app_handle());
                    }
                }
                _ => {}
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
