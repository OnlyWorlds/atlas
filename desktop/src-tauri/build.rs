// The app's own commands need a permission each (none is allowed to a window by
// default): the main window's capability grants them, the second window none (§8).
const COMMANDS: &[&str] = &[
    "fs_child", "fs_list", "fs_stat", "fs_read", "fs_tree", "fs_remove", "fs_resolve", "fs_same",
    "fs_write_open", "fs_write", "fs_truncate", "fs_write_abort", "fs_write_close",
    "pick_folder", "pick_save_file", "vault_keep", "vault_load", "vault_drop", "shell_hash", "shell_leave",
    "reveal_folder", "signin_listen", "signin_open", "signin_next", "signin_reply", "signin_cancel",
];

fn main() {
    println!("cargo:rerun-if-env-changed=OW_DESKTOP_UPDATE_PUBKEY");
    println!("cargo:rerun-if-changed=../bridge/adapter.js");
    println!("cargo:rerun-if-changed=../bridge/test.js");
    println!("cargo:rerun-if-changed=../bridge/strip.js");
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)))
        .expect("tauri-build");
}
