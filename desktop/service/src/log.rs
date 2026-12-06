//! `service.log` in the data folder, kept under 2 MB by dropping its older half (spec §7.8).
//! A line never holds the token, an element's fields or a call's answer: tool names, world ids,
//! paths and counts only.

use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

static LOG: Mutex<Option<PathBuf>> = Mutex::new(None);
const MAX: u64 = 2 * 1024 * 1024;

pub fn init(path: PathBuf) {
    *LOG.lock().unwrap() = Some(path);
}

/// Makes the log file, when it is not there, closed to everyone but this user (its access list set
/// at creation, as the token's): a data folder that was there already may pass on a wider one
/// (gate 1, D-N1).
pub fn create_protected(path: &std::path::Path) {
    if path.exists() {
        return;
    }
    #[cfg(windows)]
    if let Ok(sid) = crate::win::sec::user_sid() {
        let _ = crate::win::sec::create_new_protected(path, &sid);
    }
}

pub fn line(msg: &str) {
    let guard = LOG.lock().unwrap();
    let Some(path) = guard.as_ref() else {
        eprintln!("{msg}");
        return;
    };
    let text = format!("{} {}\n", crate::util::now_iso(), msg.replace(['\r', '\n'], " "));
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.len() + text.len() as u64 > MAX {
            if let Ok(old) = std::fs::read(path) {
                let half = old.len() / 2;
                let cut = old[half..].iter().position(|&b| b == b'\n').map(|i| half + i + 1).unwrap_or(old.len());
                let _ = std::fs::write(path, &old[cut..]);
            }
        }
    }
    create_protected(path);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = f.write_all(text.as_bytes());
    }
}

/// A panic's message and place go to `service.log` before the program ends (`panic = "abort"`), so a
/// death like the owner's runs' O-M1 leaves a line to find; standard error still gets the default
/// text. The log's lock is only tried: a panic while it is held writes nothing rather than wait.
pub fn panic_hook() {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let msg = if let Some(s) = info.payload().downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "(no message)".to_string()
        };
        let place = info.location().map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column())).unwrap_or_else(|| "(no place)".into());
        let thread = std::thread::current().name().unwrap_or("<unnamed>").to_string();
        let text = format!("{} panic: {} at {} (thread {})\n", crate::util::now_iso(), msg.replace(['\r', '\n'], " "), place, thread);
        let path = match LOG.try_lock() {
            Ok(g) => g.clone(),
            Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner().clone(),
            Err(std::sync::TryLockError::WouldBlock) => None,
        };
        if let Some(path) = path {
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
                let _ = f.write_all(text.as_bytes());
                let _ = f.flush();
            }
        }
        default(info);
    }));
}

#[macro_export]
macro_rules! logln {
    ($($t:tt)*) => { $crate::log::line(&format!($($t)*)) };
}
