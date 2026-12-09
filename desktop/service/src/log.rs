//! `service.log` in the data folder, kept under 2 MB by dropping its older half (spec §7.8).
//! A line never holds the token, an element's fields or a call's answer: tool names, world ids,
//! paths and counts only.

use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

static LOG: Mutex<Option<PathBuf>> = Mutex::new(None);
/// The thread that holds `LOG` while it writes a line (0: none), so a panic on that very thread
/// writes its line without waiting on a lock it holds itself.
static HOLDER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// The log's path, kept apart from its lock for that one case.
static PATH: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

fn this_thread() -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    std::thread::current().id().hash(&mut h);
    h.finish() | 1
}
const MAX: u64 = 2 * 1024 * 1024;

pub fn init(path: PathBuf) {
    let _ = PATH.set(path.clone());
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
    let guard = LOG.lock().unwrap_or_else(|p| p.into_inner());
    HOLDER.store(this_thread(), std::sync::atomic::Ordering::SeqCst);
    let _held = Held;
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
/// text. The line is written whole under the log's lock, waiting for a line another thread is
/// writing at that moment (job 2's §2j); a panic on the thread that holds the lock (inside a line of
/// its own) writes without it, since waiting there would never end.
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
        let write = |path: &std::path::Path| {
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
                let _ = f.write_all(text.as_bytes());
                let _ = f.flush();
            }
        };
        if HOLDER.load(std::sync::atomic::Ordering::SeqCst) == this_thread() {
            if let Some(path) = PATH.get() {
                write(path);
            }
        } else {
            let guard = LOG.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(path) = guard.as_ref() {
                write(path);
            }
        }
        default(info);
    }));
}

#[macro_export]
macro_rules! logln {
    ($($t:tt)*) => { $crate::log::line(&format!($($t)*)) };
}

/// Clears `HOLDER` when a line is written (or its writing unwinds).
struct Held;
impl Drop for Held {
    fn drop(&mut self) {
        HOLDER.store(0, std::sync::atomic::Ordering::SeqCst);
    }
}
