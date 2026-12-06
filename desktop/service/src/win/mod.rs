//! Everything that is Windows' own. The rest of the program reaches it through `door.rs` and a few
//! functions; another system's door would sit beside this module.
pub mod pipe;
pub mod proc;
pub mod sec;
pub mod watch;
pub mod tray;
