//! The shell's own sentences (round B §2b): the app's words, kept beside the
//! shell's code, listed in the report with W's. Every dialog is titled
//! "OnlyWorlds" (§7.5). Round A's "Leave site?" was Chrome's words; "site" is
//! a browser word (P11), so the app says what closing does instead. Each
//! sentence is a draft for the owner to rule.

/// Every dialog's title.
pub const TITLE: &str = "OnlyWorlds";

/// A close while a world is still landing (Atlas's `beforeunload`).
pub const LANDING_CLOSE: &str = "A world is still being saved inside the app. Close the app anyway? Changes that you made may not be saved.";
pub const LANDING_CLOSE_YES: &str = "Close";
/// A reload (F5) while a world is still landing.
pub const LANDING_RELOAD: &str = "A world is still being saved inside the app. Reload anyway? Changes that you made may not be saved.";
pub const LANDING_RELOAD_YES: &str = "Reload";
pub const CANCEL: &str = "Cancel";

/// A close while a world is still moving into its folder (Atlas's move, before its commit), once the
/// gate has waited a few seconds for it. Closing now: the next start undoes the move.
pub const MOVING_CLOSE: &str = "A world is still moving into its folder. Wait to let it finish, then close again. If you close now, the move is undone the next time the app opens.";
pub const MOVING_CLOSE_YES: &str = "Close anyway";
pub const MOVING_WAIT: &str = "Wait";
/// The same close while another world is also still landing (a world file or a download opened
/// first, still being saved inside the app): Close anyway drops both, and the question says so.
pub const MOVING_LANDING_CLOSE: &str = "A world is still moving into its folder, and another world is still being saved inside the app. Wait to let them finish, then close again. If you close now, the move is undone the next time the app opens, and changes that you made to the other world may not be saved.";

/// The close gate's lost-changes question (round A §8's sentence).
pub const LOST: &str = "Your last changes did not save. Keep the window open, or close and lose them.";
pub const LOST_YES: &str = "Close and lose them";
pub const LOST_NO: &str = "Keep the window open";

/// A folder the picker refuses (the app's own folders, the top of a drive, home, Desktop, Documents, Downloads).
pub const REFUSED_FOLDER: &str = "Can't open this folder. It holds system or app files and can't be opened here. Choose a folder inside it, or another folder.";

/// P19: a verified update, offered.
pub fn update_offer(version: &str) -> String {
    format!("OnlyWorlds {version} is ready. Restart the app to update it now, or later: then it updates the next time you close the app.")
}
pub const UPDATE_RESTART: &str = "Restart to update";
pub const UPDATE_LATER: &str = "Later";
/// P19: a Restart whose close gate did not pass: the offer stands.
pub const UPDATE_NOT_SAVED: &str = "Your last changes did not save yet, so the app did not restart.";
/// P19: a Restart held by a world still moving into its folder: the offer stands, and nothing restarts
/// by itself, so the person restarts once the move is done.
pub const UPDATE_MOVING: &str = "A world is still moving into its folder, so the app did not restart. Once it has moved, restart to update.";
/// P19: a Restart whose install returned an error (a password dialog cancelled, an installer that
/// could not start): the offer stands. No cause is read from the error's own text.
pub const UPDATE_NOT_INSTALLED: &str = "The update did not install, so the app did not restart.";
