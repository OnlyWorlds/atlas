// The app's own commands need a permission each (none is allowed to a window by
// default): the main window's capability grants them, the second window none (§8).
const COMMANDS: &[&str] = &[
    "fs_child", "fs_list", "fs_stat", "fs_read", "fs_tree", "fs_remove", "fs_resolve", "fs_same",
    "fs_write_open", "fs_write", "fs_truncate", "fs_write_abort", "fs_write_close",
    "pick_folder", "pick_save_file", "vault_keep", "vault_load", "vault_drop", "shell_hash", "shell_leave",
    "reveal_folder", "signin_listen", "signin_open", "signin_next", "signin_reply", "signin_cancel",
    // job 2: the `atlas` view's two (§8.4), and the panel's, for the `chrome` view alone (§8.3)
    "window_observed", "window_focus_other",
    "panel_state", "panel_record", "panel_problems", "panel_disconnect", "panel_answer", "panel_allow_reset",
    "panel_reread", "panel_stop", "panel_start", "panel_connect", "panel_unconnect", "panel_connect_status",
    "panel_setup", "panel_show_file", "panel_focus_atlas",
];

/// The app's page (desktop/window), built into desktop/out/window by scripts/build.mjs, carried in
/// the program: every file of that folder, by its path under it. With no build there, none.
fn window_assets() {
    use std::path::{Path, PathBuf};
    let dist = std::env::var("OW_WINDOW_DIST").map(PathBuf::from).unwrap_or_else(|_| Path::new(&std::env::var("CARGO_MANIFEST_DIR").unwrap()).join("../out/window"));
    println!("cargo:rerun-if-env-changed=OW_WINDOW_DIST");
    println!("cargo:rerun-if-changed={}", dist.display());
    let mut files = vec![];
    fn walk(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(root, &p, out);
            } else {
                let rel = p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, p));
            }
        }
    }
    walk(&dist, &dist, &mut files);
    files.sort();
    let mut code = String::from("pub static WINDOW_ASSETS: &[(&str, &[u8])] = &[\n");
    for (rel, p) in &files {
        println!("cargo:rerun-if-changed={}", p.display());
        let abs = std::fs::canonicalize(p).unwrap();
        code.push_str(&format!("    ({:?}, include_bytes!({:?})),\n", rel, abs.to_string_lossy().trim_start_matches(r"\\?\")));
    }
    code.push_str("];\n");
    std::fs::write(Path::new(&std::env::var("OUT_DIR").unwrap()).join("window_assets.rs"), code).unwrap();
}

fn main() {
    println!("cargo:rerun-if-env-changed=OW_DESKTOP_UPDATE_PUBKEY");
    println!("cargo:rerun-if-changed=../bridge/adapter.js");
    println!("cargo:rerun-if-changed=../bridge/test.js");
    println!("cargo:rerun-if-changed=../bridge/strip.js");
    println!("cargo:rerun-if-changed=../bridge/observe.js");
    window_assets();
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)))
        .expect("tauri-build");
}
