//! Off Windows: the shell's dialogs (P14) are not built yet. The page's script dialogs are the web
//! view's own, and the update's offer is answered "Later" without a dialog.

use tauri::{Webview, Window};

// port leg 2: macOS answers `confirm`, `alert` and `prompt` through panels added to wry's UI
// delegate class; Linux connects WebKitGTK's `script-dialog` and answers with a GTK dialog titled
// "OnlyWorlds" (a `GtkEntry` for `prompt`). Until then the web view's own dialogs stand.
pub fn install(_window: &Window, _atlas: &Webview) {}

// port leg 2: a question with two named buttons through `rfd`, titled "OnlyWorlds", parented to the
// main window, with the test build's timed press on its own road. Until then: no dialog, and the
// answer is no.
pub fn choose(_app: &tauri::AppHandle, _text: &str, _yes: &str, _no: &str, _press: Option<(bool, u32)>) -> bool {
    false
}
